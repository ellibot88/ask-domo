import { invokeCE } from './codeEngineClient';
import { DatasetMeta, SchemaColumn } from '../types';

/**
 * Instance-wide dataset discovery + execution via the ask-domo-catalog Code
 * Engine package.
 *
 * NOTE: the CE runtime wraps a function's return under its output-parameter
 * name, so responses come back double-nested:
 *   listDatasets -> { datasets: { datasets: [...] } }
 *   getSchema    -> { columns:  { columns:  [...] } }
 *   runSql       -> { result:   { columns, rows } }
 * The helpers below dig through that wrapping defensively.
 */

function digArray(obj: any, key: string): any[] {
  let cur = obj;
  for (let i = 0; i < 5 && cur != null; i++) {
    if (Array.isArray(cur)) return cur;
    if (typeof cur !== 'object') break;
    if (Array.isArray(cur[key])) return cur[key];
    if (cur[key] != null) { cur = cur[key]; continue; }
    const keys = Object.keys(cur);
    if (keys.length === 1) { cur = cur[keys[0]]; continue; }
    break;
  }
  return [];
}

function digObject(obj: any, untilKey: string): any {
  let cur = obj;
  for (let i = 0; i < 5 && cur && typeof cur === 'object'; i++) {
    if (untilKey in cur) return cur;
    if (cur.result && typeof cur.result === 'object') { cur = cur.result; continue; }
    const keys = Object.keys(cur);
    if (keys.length === 1 && cur[keys[0]] && typeof cur[keys[0]] === 'object') { cur = cur[keys[0]]; continue; }
    break;
  }
  return cur || {};
}

const mapDs = (d: any): DatasetMeta => ({ id: d.id, name: d.name, rowCount: d.rowCount, description: d.description });

/** Default browse page: the newest datasets (created-desc), one CE call. */
export async function listDatasets(): Promise<DatasetMeta[]> {
  try {
    const r = await invokeCE('listDatasets', {});
    return digArray(r, 'datasets').map(mapDs);
  } catch (e) {
    console.error('listDatasets failed', e);
    return [];
  }
}

/**
 * One page of the browse list, created-date desc, via CE listDatasets(limit, offset).
 * Used for infinite-scroll in the picker so a huge catalog is paged in (200 at a time)
 * instead of loaded all at once (which timed out CE on large instances).
 */
export async function listDatasetsPage(limit: number, offset: number): Promise<DatasetMeta[]> {
  try {
    const r = await invokeCE('listDatasets', { limit, offset });
    return digArray(r, 'datasets').map(mapDs);
  } catch (e) {
    console.error('listDatasetsPage failed', e);
    return [];
  }
}

export interface DatasetSearchOpts {
  query?: string;         // relevance term (defaults to "*" server-side)
  nameContains?: string;  // wildcard match against the dataset name (name_sort)
  count?: number;
  offset?: number;
  sortField?: string;     // e.g. "card_count" for a usage-ranked sort
  sortOrder?: string;     // "DESC" | "ASC"
}

/**
 * Dataset search via the product search endpoint (`/api/data/ui/v3/datasources/search`),
 * wrapped by the `searchDatasets` CE function. Exposes the real search surface — a name
 * wildcard filter and an explicit field sort — instead of shoving a whole sentence into
 * the relevance term.
 */
export async function searchDatasets(opts: DatasetSearchOpts): Promise<DatasetMeta[]> {
  try {
    const r = await invokeCE('searchDatasets', opts as Record<string, unknown>);
    return digArray(r, 'datasets').map(mapDs);
  } catch (e) {
    console.error('searchDatasets failed', e);
    return [];
  }
}

export async function getSchema(datasetId: string): Promise<SchemaColumn[]> {
  const r = await invokeCE('getSchema', { datasetId });
  return digArray(r, 'columns').map((c: any) => ({ name: c.name, type: c.type }));
}

export async function runSql(
  datasetId: string,
  sql: string
): Promise<{ columns: string[]; rows: Array<Array<string | number>> }> {
  const r = await invokeCE('runSql', { datasetId, sql });
  const res = digObject(r, 'rows');
  return { columns: res?.columns ?? [], rows: res?.rows ?? [] };
}
