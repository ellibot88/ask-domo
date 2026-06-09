import { generateText } from './domoService';
import { DatasetMeta, FilesetMeta } from '../types';

export type Route = 'data' | 'doc' | 'chat';

const DATA_HINTS = /how many|how much|total|sum|average|count|trend|compare|revenue|sales|top|bottom|highest|lowest|by region|by month|growth|\d{4}|quarter|ytd|per |breakdown/i;
const DOC_HINTS = /policy|policies|how to|what is|define|definition|document|guide|sla|agreement|contract|onboarding|refund/i;

/**
 * Cheap classifier — decides data / doc / chat from the QUESTION ALONE.
 * Crucially does NOT need the dataset catalog, so generic/chat questions never
 * trigger a full dataset enumeration.
 */
export async function classify(question: string, hasDatasets: boolean, hasFilesets: boolean): Promise<Route> {
  const prompt = `Classify how to answer the user's question. Respond with STRICT JSON only: {"route":"data"|"doc"|"chat"}.
- "data": needs numbers, totals, trends, rankings, or filtering from a business dataset.
- "doc": about policies, definitions, how-to, or written knowledge from documents${hasFilesets ? '' : ' (NOT available — never choose this)'}.
- "chat": greetings, small talk, or general questions needing no data or documents.

Question: "${question.replace(/"/g, "'")}"`;

  try {
    const raw = await generateText(prompt);
    const m = raw.match(/\{[\s\S]*\}/);
    if (m) {
      let r = JSON.parse(m[0]).route as Route;
      if (r === 'doc' && !hasFilesets) r = hasDatasets ? 'data' : 'chat';
      if (r === 'data' && !hasDatasets) r = hasFilesets ? 'doc' : 'chat';
      if (r === 'data' || r === 'doc' || r === 'chat') return r;
    }
  } catch (e) {
    console.warn('classify failed, using heuristic', e);
  }

  if (DOC_HINTS.test(question) && !DATA_HINTS.test(question) && hasFilesets) return 'doc';
  if (DATA_HINTS.test(question) && hasDatasets) return 'data';
  return 'chat';
}

/** Pick the best dataset for a data question. Only called once we know it's a data question. */
export async function pickDataset(question: string, datasets: DatasetMeta[]): Promise<DatasetMeta | null> {
  if (!datasets.length) return null;
  if (datasets.length === 1) return datasets[0];

  const list = datasets.map((d, i) => `${i + 1}. ${d.name}`).join('\n');
  const prompt = `Pick the single best dataset to answer the question. Respond with STRICT JSON only: {"index": <1-based index>}.

Datasets:
${list}

Question: "${question.replace(/"/g, "'")}"`;

  try {
    const raw = await generateText(prompt);
    const m = raw.match(/\{[\s\S]*\}/);
    if (m) {
      const idx = JSON.parse(m[0]).index;
      const d = typeof idx === 'number' ? datasets[idx - 1] : null;
      if (d) return d;
    }
  } catch (e) {
    console.warn('pickDataset failed, using keyword match', e);
  }

  const q = question.toLowerCase();
  return datasets.find((d) => q.includes(d.name.toLowerCase())) || datasets[0];
}

/** Pick the best document library for a doc question. Only called once we know it's a doc question. */
export async function pickFileset(question: string, filesets: FilesetMeta[]): Promise<FilesetMeta | null> {
  if (!filesets.length) return null;
  if (filesets.length === 1) return filesets[0];

  const list = filesets.map((f, i) => `${i + 1}. ${f.name}`).join('\n');
  const prompt = `Pick the single best document library to answer the question. Respond with STRICT JSON only: {"index": <1-based index>}.

Document libraries:
${list}

Question: "${question.replace(/"/g, "'")}"`;

  try {
    const raw = await generateText(prompt);
    const m = raw.match(/\{[\s\S]*\}/);
    if (m) {
      const idx = JSON.parse(m[0]).index;
      const f = typeof idx === 'number' ? filesets[idx - 1] : null;
      if (f) return f;
    }
  } catch (e) {
    console.warn('pickFileset failed, using keyword match', e);
  }

  const q = question.toLowerCase();
  return filesets.find((f) => q.includes(f.name.toLowerCase())) || filesets[0];
}
