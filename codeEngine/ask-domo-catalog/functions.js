/*
 * ask-domo-catalog — Code Engine package powering instance-wide DATASET access
 * for the Ask Domo custom app. The sandboxed app cannot enumerate or query
 * arbitrary datasets; these functions run server-side via
 * require('codeengine').sendRequest (auto-authenticated).
 *
 * IMPORTANT: sendRequest is ASYNC — every call MUST be awaited, and the result
 * is normalized with parseBody (it can be a JSON string or a {body} wrapper).
 *
 * Endpoints (verified on domo-elliott-leonard):
 *   - GET  /api/data/v3/datasources?limit=&offset=   -> { dataSources: [...] }
 *   - GET  /api/query/v1/datasources/{id}/schema/indexed -> { tables: [{columns}] }
 *   - POST /api/query/v1/execute/{id}  { sql }        -> { columns, rows }
 *
 * Three functions in one package; map each by alias in manifest.packagesMapping.
 */

const codeengine = require('codeengine');

function parseBody(res) {
  if (res == null) return null;
  const raw = (res && res.body !== undefined) ? res.body : res;
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch (e) { return raw; }
  }
  return raw;
}

// listDatasets(query?, limit?, offset?) -> { datasets: [{id,name,rowCount,description}] }
//  - No query (BROWSE): the `limit` most-recently-created datasets (default 200),
//    sorted create_date DESC, in ONE search call.
//  - With query (SEARCH): one relevance-ranked search call (count = limit, default 50).
async function listDatasets(query, limit, offset) {
  function extract(data) {
    return (data && data.dataSources) ? data.dataSources
         : (data && data.datasources) ? data.datasources
         : (Array.isArray(data) ? data : []);
  }
  function mapds(d) { return { id: d.id || d.dataSourceId, name: d.name, rowCount: d.rowCount, description: d.description || '' }; }

  // SEARCH: one relevance-ranked call (no looping the whole catalog).
  if (query) {
    const count = limit && Number(limit) > 0 ? Number(limit) : 50;
    const body = {
      entities: ['DATASET'], filters: [], combineResults: true,
      query: String(query), count: count, offset: 0,
      sort: { isRelevance: true, fieldSorts: [] }
    };
    const res = await codeengine.sendRequest('POST', '/api/data/ui/v3/datasources/search', body);
    return { datasets: extract(parseBody(res)).map(mapds) };
  }

  // BROWSE: the most-recently-created datasets in ONE call via the product search
  // endpoint, sorted server-side by create_date DESC. Looping the whole catalog
  // (e.g. ~3,200 datasets on everydayhealth => 60+ serial GETs => ~140s => CE
  // execution timeout => the app's dataset load never resolves => the recommendations
  // spinner hangs forever) is the failure this replaces. Cap at `limit` newest (200).
  const browseCount = limit && Number(limit) > 0 ? Number(limit) : 200;
  const browseBody = {
    entities: ['DATASET'], filters: [], combineResults: true,
    query: '*', count: browseCount, offset: offset ? Number(offset) : 0,
    sort: { isRelevance: false, fieldSorts: [{ field: 'create_date', sortOrder: 'DESC' }] }
  };
  const browseRes = await codeengine.sendRequest('POST', '/api/data/ui/v3/datasources/search', browseBody);
  return { datasets: extract(parseBody(browseRes)).map(mapds) };
}

// searchDatasets(query?, nameContains?, count?, offset?, sortField?, sortOrder?)
//   -> { datasets: [{id,name,rowCount,description,cardCount}] }
// Proper wrapper around the product dataset SEARCH endpoint. Unlike listDatasets'
// naive query mode, this exposes the real search surface: a name wildcard filter
// and an explicit field sort (e.g. card_count DESC). `query` defaults to "*", so a
// natural-language sentence is never shoved into the relevance term.
async function searchDatasets(query, nameContains, count, offset, sortField, sortOrder) {
  function extract(data) {
    return (data && data.dataSources) ? data.dataSources
         : (data && data.datasources) ? data.datasources
         : (Array.isArray(data) ? data : []);
  }
  function mapds(d) {
    return { id: d.id || d.dataSourceId, name: d.name, rowCount: d.rowCount, description: d.description || '', cardCount: d.cardCount || d.card_count || 0 };
  }

  const filters = [];
  if (nameContains) {
    filters.push({ field: 'name_sort', filterType: 'wildcard', query: '*' + String(nameContains) + '*' });
  }
  const hasFieldSort = !!sortField;
  const body = {
    entities: ['DATASET'],
    filters: filters,
    combineResults: true,
    query: (query && String(query).trim()) ? String(query).trim() : '*',
    count: (count && Number(count) > 0) ? Number(count) : 30,
    offset: offset ? Number(offset) : 0,
    sort: hasFieldSort
      ? { isRelevance: false, fieldSorts: [{ field: String(sortField), sortOrder: sortOrder || 'DESC' }] }
      : { isRelevance: true, fieldSorts: [] }
  };
  const res = await codeengine.sendRequest('POST', '/api/data/ui/v3/datasources/search', body);
  return { datasets: extract(parseBody(res)).map(mapds) };
}

// getSchema(datasetId) -> { columns: [{name,type}] }
async function getSchema(datasetId) {
  const res = await codeengine.sendRequest('GET', '/api/query/v1/datasources/' + datasetId + '/schema/indexed');
  const data = parseBody(res);
  const tables = (data && data.tables) || [];
  const cols = (tables[0] && tables[0].columns) || [];
  return { columns: cols.map(function (c) { return { name: c.name, type: c.type }; }) };
}

// runSql(datasetId, sql) -> { columns: [...], rows: [[...]] }
async function runSql(datasetId, sql) {
  const res = await codeengine.sendRequest('POST', '/api/query/v1/execute/' + datasetId, { sql: sql });
  const data = parseBody(res);
  return { columns: (data && data.columns) || [], rows: (data && data.rows) || [] };
}

module.exports = { listDatasets: listDatasets, searchDatasets: searchDatasets, getSchema: getSchema, runSql: runSql };
