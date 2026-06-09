import { generateText, textToSql, listFilesets, queryFileset, extractSearchTerm } from './domoService';
import { listDatasets, searchDatasets, getSchema, runSql } from './discoveryService';
import { classify, pickDataset, pickFileset } from './aiRouter';
import { Answer, DataAnswer, DocAnswer, ChatAnswer, DatasetsAnswer, DatasetMeta, FilesetMeta, Suggestion } from '../types';

export interface AskResult {
  answer: Answer;
  route: string;
  datasetUsed?: string;
  sql?: string;
  latencyMs: number;
}

// Cache discovery results for the session; refresh on New chat if desired.
// Separate caches: filesets are cheap (one in-sandbox call); datasets are
// expensive (loops every page) so we only load them when a DATA question needs them.
let dsCache: DatasetMeta[] | null = null;
let fsCache: FilesetMeta[] | null = null;

async function getFilesetsCached(): Promise<FilesetMeta[]> {
  if (!fsCache) fsCache = await listFilesets().catch(() => []);
  return fsCache;
}
async function getDatasetsCached(): Promise<DatasetMeta[]> {
  if (!dsCache) dsCache = await listDatasets().catch(() => []);
  return dsCache;
}

export function resetDiscoveryCache(): void {
  dsCache = null;
  fsCache = null;
}

function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

export async function ask(question: string, datasetScope?: DatasetMeta[], filesetScope?: FilesetMeta[]): Promise<AskResult> {
  const start = Date.now();

  // Explicit dataset scope (user-selected pills) bypasses the AI router.
  // Citation chip still shows (question set), but no "switch" chips — the user already chose.
  if (datasetScope && datasetScope.length) {
    const d = datasetScope[0];
    const answer = await answerFromData(question, d.id, d.name);
    return { answer: { ...answer, question }, route: 'data', datasetUsed: answer.dataset, sql: answer.sql, latencyMs: Date.now() - start };
  }

  // Explicit fileset/document scope -> RAG over the selected fileset.
  if (filesetScope && filesetScope.length) {
    const f = filesetScope[0];
    const answer = await answerFromDocs(question, f);
    return { answer: { ...answer, question }, route: 'doc', datasetUsed: answer.fileset, latencyMs: Date.now() - start };
  }

  // Classify FIRST (question-only, cheap) — do NOT enumerate datasets yet.
  const filesets = await getFilesetsCached();             // one cheap in-sandbox call
  const route = await classify(question, true, filesets.length > 0);

  if (route === 'doc' && filesets.length) {
    // Auto-pick the most relevant library (was blindly filesets[0]); offer the rest as alternates.
    const chosen = (await pickFileset(question, filesets)) || filesets[0];
    const alternates = filesets.filter((f) => f.id !== chosen.id).slice(0, 3);
    const answer = await answerFromDocs(question, chosen);
    return { answer: { ...answer, question, autoSelected: true, alternates }, route: 'doc', datasetUsed: answer.fileset, latencyMs: Date.now() - start };
  }

  if (route === 'data') {
    // Find candidate datasets via the proper product SEARCH endpoint. Distill the question
    // to a concise term and match dataset NAMES (wildcard); fall back to a relevance query.
    // (Never feed the whole sentence to the search — that matches nothing.)
    const term = await extractSearchTerm(question).catch(() => '');
    let candidates = term ? await searchDatasets({ nameContains: term, count: 12 }) : [];
    if (!candidates.length) candidates = await searchDatasets({ query: term || question, count: 12 });
    const found = candidates.slice(0, 5);
    if (!found.length) {
      // Nothing matched — keep the helpful empty-state prose (points at the picker).
      const answer = await datasetsFound(question, found);
      return { answer, route: 'data', datasetUsed: '', latencyMs: Date.now() - start };
    }
    const best = (await pickDataset(question, found)) || found[0];
    const alternates = found.filter((d) => d.id !== best.id).slice(0, 3);
    try {
      const answer = await answerFromData(question, best.id, best.name);
      return { answer: { ...answer, question, autoSelected: true, alternates }, route: 'data', datasetUsed: answer.dataset, sql: answer.sql, latencyMs: Date.now() - start };
    } catch {
      // Schema/SQL failure -> degrade to the picker so the user can choose manually.
      const answer = await datasetsFound(question, found);
      return { answer, route: 'data', datasetUsed: found.map((d) => d.name).join(', '), latencyMs: Date.now() - start };
    }
  }

  const chat = await answerFromChat(question);
  return { answer: chat, route: 'chat', latencyMs: Date.now() - start };
}

async function answerFromData(question: string, datasetId: string, datasetName: string): Promise<DataAnswer> {
  const t0 = Date.now();
  const columns = await getSchema(datasetId);
  if (!columns.length) throw new Error(`No schema available for dataset ${datasetName}`);

  const sql = await textToSql(question, columns);
  if (!sql) throw new Error('Could not generate a SQL query for that question.');

  const { columns: outCols, rows } = await runSql(datasetId, sql);

  const preview = JSON.stringify({ columns: outCols, rows: rows.slice(0, 50) });
  const prose = await generateText(
    `The user asked: "${question}"\n\nA SQL query against "${datasetName}" returned:\n${preview}\n\nAnswer the question in clear, conversational prose. Lead with the headline number, add the key breakdown, and note anything notable. Do not restate the raw table.`
  );

  return {
    kind: 'data',
    prose,
    dataset: datasetName,
    datasetId,
    sql,
    columns: outCols,
    rows,
    rowCount: rows.length,
    elapsedMs: Date.now() - t0,
  };
}

async function answerFromDocs(question: string, fileset: FilesetMeta): Promise<DocAnswer> {
  const t0 = Date.now();
  const matches = await queryFileset(fileset.id, question, 4);

  const context = matches
    .map((m, i) => `[${i + 1}] (${baseName(m.metadata.path)})\n${m.content.text}`)
    .join('\n\n---\n\n');

  const prose = matches.length
    ? await generateText(
        `Answer the user's question using ONLY the documentation excerpts below. If the answer is not present, say so.\n\nDOCUMENTATION:\n${context}\n\nQUESTION: ${question}`
      )
    : await generateText(
        `I searched the document library "${fileset.name}" but found nothing relevant to: "${question}". Briefly say no matching documents were found and suggest rephrasing.`
      );

  const seen = new Set<string>();
  const sources = matches
    .map((m) => ({ file: baseName(m.metadata.path), snippet: (m.content.text || '').slice(0, 180).trim(), fileId: m.metadata.fileId }))
    .filter((s) => (seen.has(s.file) ? false : (seen.add(s.file), true)));

  return { kind: 'doc', prose, sources, fileset: fileset.name, filesetId: fileset.id, elapsedMs: Date.now() - t0 };
}

/**
 * Generate 4 starter questions grounded in THIS instance's datasets + document
 * libraries (and the user's name) — replaces the generic mockup placeholders.
 *
 * Each question is tied back to the exact source (dataset or fileset) the LLM
 * authored it from, so clicking the suggestion scopes straight to that source
 * instead of re-running a fragile relevance search that may not re-find it.
 */
export async function generateSuggestions(
  datasets: DatasetMeta[],
  filesets: FilesetMeta[],
  firstName: string
): Promise<Suggestion[]> {
  const ds = datasets.slice(0, 18);
  const fs = filesets.slice(0, 10);
  const dsList = ds.map((d, i) => `${i + 1}. ${d.name}`).join('\n') || '(none)';
  const fsList = fs.map((f, i) => `${i + 1}. ${f.name}`).join('\n') || '(none)';
  const prompt =
    `Suggest 4 short starter questions for ${firstName} in their Domo workspace, grounded in the data actually available.\n\n` +
    `DATASETS (referenced by "ds" number):\n${dsList}\n\n` +
    `DOCUMENT LIBRARIES (referenced by "doc" number):\n${fsList}\n\n` +
    `Rules:\n- Each question under 60 characters, natural and specific to its source.\n` +
    `- Favor analytical questions (totals, trends, top-N, comparisons) for datasets.\n` +
    `- Include exactly ONE document question only if document libraries exist (use "doc").\n` +
    `- Every question MUST cite the one source it is about: "ds" (1-based dataset number) OR "doc" (1-based library number).\n` +
    `- Return ONLY a JSON array of 4 objects like {"q":"...","ds":3} or {"q":"...","doc":1}. No preamble, no numbering.`;

  const raw = await generateText(prompt);
  const m = raw.match(/\[[\s\S]*\]/);
  if (m) {
    const arr = JSON.parse(m[0]);
    if (Array.isArray(arr)) {
      const out: Suggestion[] = [];
      for (const x of arr) {
        const text = (x && typeof x.q === 'string') ? x.q.trim() : '';
        if (!text) continue;
        const dsIdx = Number(x.ds);
        const docIdx = Number(x.doc);
        const dataset = Number.isInteger(dsIdx) && ds[dsIdx - 1] ? ds[dsIdx - 1] : undefined;
        const fileset = Number.isInteger(docIdx) && fs[docIdx - 1] ? fs[docIdx - 1] : undefined;
        out.push({ text, dataset, fileset: dataset ? undefined : fileset });
        if (out.length === 4) break;
      }
      if (out.length) return out;
    }
  }
  throw new Error('No suggestions generated');
}

async function datasetsFound(question: string, datasets: DatasetMeta[]): Promise<DatasetsAnswer> {
  const t0 = Date.now();
  if (!datasets.length) {
    return {
      kind: 'datasets', question, datasets: [], elapsedMs: Date.now() - t0,
      prose: "I couldn't find a dataset matching that. Try different keywords, or open the data-source picker (database icon) to browse all datasets.",
    };
  }
  const list = datasets.map((d, i) => `${i + 1}. ${d.name}${d.description ? ` — ${d.description.slice(0, 140)}` : ''}`).join('\n');
  let prose: string;
  try {
    prose = await generateText(
      `The user asked: "${question}". I searched the data catalog and found these candidate datasets:\n${list}\n\n` +
      `Reply in ONE short sentence: say you found a few relevant datasets and to click one below to analyze it. No preamble, no bullet list.`
    );
  } catch {
    prose = `I found ${datasets.length} dataset${datasets.length > 1 ? 's' : ''} that may answer this — click one below to analyze it.`;
  }
  return { kind: 'datasets', question, datasets, prose, elapsedMs: Date.now() - t0 };
}

async function answerFromChat(question: string): Promise<ChatAnswer> {
  const t0 = Date.now();
  const prose = await generateText(
    question,
    'You are Ask Domo, a concise, helpful analytics assistant. If the user seems to want data or documents you do not have access to, say what they could ask instead.'
  );
  return { kind: 'chat', prose, elapsedMs: Date.now() - t0 };
}
