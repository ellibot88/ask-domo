import domo from 'ryuu.js';
import { SchemaColumn } from '../types';

/** Default model for all AI calls (per ai-service-layer skill). */
export const DEFAULT_MODEL = 'domo.domo_ai.domogpt-large-v2.2:anthropic';

interface AiResponse {
  output?: string;
  choices?: Array<{ output: string }>;
}

function extractOutput(res: any): string {
  const body = res?.data ?? res?.body ?? res;
  const out = body?.output ?? body?.choices?.[0]?.output;
  return typeof out === 'string' ? out.trim() : '';
}

/**
 * Free-form text generation. `system` is an optional system instruction; the
 * literal `${input}` placeholder is substituted server-side with `input`.
 */
export async function generateText(input: string, system?: string): Promise<string> {
  const body: Record<string, unknown> = { input, model: DEFAULT_MODEL };
  if (system) {
    // single-quoted so ${input} stays a literal placeholder for Domo to fill
    body.promptTemplate = { template: system + '\n\n${input}' };
  }
  const res = await domo.post('/domo/ai/v1/text/generation', body);
  const out = extractOutput(res);
  if (!out) throw new Error('AI returned no usable output');
  return out;
}

const SQL_SYSTEM = `You are a SQL expert generating a single read-only query.
Rules:
1. Use column names EXACTLY as provided in the schema (preserve underscores and casing).
2. The table is named "table" — always write FROM table.
3. Use aliases for aggregations/calculations.
4. Only the columns and filters needed to answer the question.
5. No comments or backticks.
6. Output the query inside <SQL></SQL> tags, nothing else.`;

const SQL_TEMPLATE = `<schema dataSource="\${dataSourceName}">
\${dataSourceSchemas}
</schema>
Generate one SQL query (FROM table) to answer:
<question>\${input}</question>`;

/**
 * Natural-language -> SQL grounded on a single dataset's schema.
 * The generated SQL addresses the dataset as `table` so it can be executed
 * through the Code Engine runSql proxy (POST /api/query/v1/execute/{id}).
 */
export async function textToSql(question: string, columns: SchemaColumn[]): Promise<string> {
  const payload = {
    input: question,
    model: DEFAULT_MODEL,
    system: SQL_SYSTEM,
    promptTemplate: { template: SQL_TEMPLATE },
    dataSourceSchemas: [
      {
        dataSourceName: 'table',
        description: `Dataset with ${columns.length} columns; use names exactly as given.`,
        columns,
      },
    ],
  };
  const res: any = await domo.post('/domo/ai/v1/text/sql', payload);
  let sql: string = res?.output ?? res?.choices?.[0]?.output ?? res?.data?.output ?? '';
  const m = sql.match(/<SQL>([\s\S]*?)<\/SQL>/i);
  if (m) sql = m[1];
  return sql.trim();
}

/**
 * Distill a natural-language question into ONE concise search term (a noun or short
 * phrase) for matching dataset names — so we never feed a whole sentence into the
 * dataset search (which matches nothing). e.g. "What's the most popular card?" -> "card".
 */
export async function extractSearchTerm(question: string): Promise<string> {
  try {
    const raw = await generateText(
      `Extract ONE short search keyword (a single noun or a 2-word phrase) from the question, suitable for finding a dataset by name. ` +
      `Reply with ONLY the keyword — no quotes, punctuation, or explanation.\n\nQuestion: "${question.replace(/"/g, "'")}"`
    );
    return (raw || '').split('\n')[0].replace(/["'.]/g, '').trim().split(/\s+/).slice(0, 2).join(' ');
  } catch {
    return '';
  }
}

// ===================== Fileset RAG (in-sandbox, no Code Engine) =====================

export interface RagMatch {
  content: { text: string; type?: string };
  metadata: { fileId?: string; path: string };
  score?: number;
}

/** List AI-enabled filesets the viewer can see (instance-wide, from the sandbox). */
export async function listFilesets(): Promise<Array<{ id: string; name: string }>> {
  try {
    const body = {
      fieldSort: [{ field: 'name', order: 'ASC' }],
      filters: [{ field: 'ai_enabled', value: [true], operator: 'EQUALS' }],
    };
    const res: any = await domo.post('/domo/files/v1/filesets/search', body);
    const sets = res?.fileSets || res?.filesets || [];
    return sets.map((f: any) => ({ id: f.id, name: f.name || f.displayName || 'Untitled fileset' }));
  } catch (e) {
    console.error('listFilesets failed', e);
    return [];
  }
}

/** Semantic search within a fileset. */
export async function queryFileset(filesetId: string, query: string, topK = 4): Promise<RagMatch[]> {
  const res: any = await domo.post(`/domo/files/v1/filesets/${filesetId}/query`, {
    query,
    directoryPath: '',
    topK,
  });
  return (res?.matches || []) as RagMatch[];
}
