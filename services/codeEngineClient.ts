import domo from 'ryuu.js';

/**
 * Recursively unwrap Code Engine `{ response: {...} }` envelopes (can be nested).
 * See custom-app-gotchas #16.
 */
function unwrap(value: unknown): any {
  let current: any = value;
  let depth = 0;
  while (current && typeof current === 'object' && 'response' in current && depth < 6) {
    current = current.response;
    depth += 1;
  }
  return current;
}

/**
 * Invoke a Code Engine function mapped in manifest.packagesMapping by its alias.
 * Pattern: domo.post('/domo/codeengine/v2/packages/{alias}', params)
 *
 * The ask-domo-catalog package exposes three function aliases:
 *   - listDatasets  { query?, limit? }            -> { datasets: DatasetMeta[] }
 *   - getSchema     { datasetId }                 -> { columns: SchemaColumn[] }
 *   - runSql        { datasetId, sql }            -> { columns: string[], rows: any[][] }
 */
export async function invokeCE<T = any>(alias: string, params: Record<string, unknown>): Promise<T> {
  const res: any = await domo.post(`/domo/codeengine/v2/packages/${alias}`, params);
  const body = res?.body ?? res?.data ?? res;
  return unwrap(body) as T;
}
