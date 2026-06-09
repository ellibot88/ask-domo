// ===================== Domain types =====================

export enum Sender {
  User = 'user',
  Assistant = 'assistant',
}

export type AnswerKind = 'data' | 'doc' | 'chat' | 'error';

export interface DataAnswer {
  kind: 'data';
  prose: string;
  dataset: string;        // display name of the dataset used
  datasetId: string;
  sql: string;            // generated SQL (FROM table)
  columns: string[];
  rows: Array<Array<string | number>>;
  rowCount: number;
  elapsedMs: number;
  question?: string;            // original question, for re-running on an alternate dataset
  autoSelected?: boolean;       // true when the dataset was AI-picked (no user-attached pill)
  alternates?: DatasetMeta[];   // runner-up datasets the search surfaced (pick excluded)
}

export interface DocSource {
  file: string;
  page?: string;
  snippet?: string;
  fileId?: string;        // for linking to the file
}

export interface DocAnswer {
  kind: 'doc';
  prose: string;
  sources: DocSource[];
  fileset: string;        // display name of the fileset used
  filesetId?: string;     // for linking to the file/fileset
  elapsedMs: number;
  question?: string;            // original question, for re-running on an alternate library
  autoSelected?: boolean;       // true when the library was AI-picked (no user-attached pill)
  alternates?: FilesetMeta[];   // other document libraries the picker considered
}

export interface ChatAnswer {
  kind: 'chat';
  prose: string;
  elapsedMs: number;
}

export interface DatasetsAnswer {
  kind: 'datasets';
  prose: string;
  datasets: DatasetMeta[];   // relevant datasets the assistant found
  question: string;          // original question, for one-click analyze
  elapsedMs: number;
}

export interface ErrorAnswer {
  kind: 'error';
  message: string;
}

export type Answer = DataAnswer | DocAnswer | ChatAnswer | ErrorAnswer | DatasetsAnswer;

export interface Message {
  id: string;
  sender: Sender;
  text?: string;          // populated for user messages
  answer?: Answer;        // populated for assistant messages
  datasets?: DatasetMeta[];   // sources the user attached to this question (display-only pills)
  filesets?: FilesetMeta[];
  timestamp: string;      // ISO string
}

export interface ChatThread {
  id?: string;            // AppDB document id (undefined until persisted)
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: Message[];
}

// ===================== Discovery / data =====================

export interface DatasetMeta {
  id: string;
  name: string;
  rowCount?: number;
  description?: string;
}

export interface SchemaColumn {
  name: string;
  type: string;
}

export interface FilesetMeta {
  id: string;
  name: string;
}

// A starter question grounded in a real source. `dataset`/`fileset` are the
// source the LLM authored the question from, so clicking it scopes straight to
// that source (no fragile re-search). Plain-text suggestions fall back to the router.
export interface Suggestion {
  text: string;
  dataset?: DatasetMeta;
  fileset?: FilesetMeta;
}

export interface RouteResult {
  route: 'data' | 'doc' | 'chat';
  datasetId?: string;
  datasetName?: string;
  filesetId?: string;
}

// ===================== Identity / logging =====================

export interface CurrentUser {
  id: string;
  displayName: string;
  firstName: string;
  avatarKey?: string;   // Domo avatar image URL (from /domo/users/v1/{id})
}

export interface QuestionLogEntry {
  userId: string;
  userName: string;
  text: string;
  route: string;          // data | doc | chat | error
  datasetUsed?: string;
  sql?: string;
  latencyMs: number;
  threadId?: string;
  timestamp: string;      // ISO string
}
