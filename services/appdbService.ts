import domo from 'ryuu.js';
import { ChatThread, Message, QuestionLogEntry } from '../types';

/**
 * AppDB persistence via raw REST (consistent with the app's domo.post spine).
 * Two collections (must also exist in manifest.collections AND be wired to the
 * card in the Domo UI — custom-app-gotchas #4):
 *   - ChatThreads : one document per conversation (messages stored as JSON)
 *   - QuestionLog : one document per asked question (flat, for analytics)
 *
 * NOTE: collection PATH uses the collection NAME, not a UUID (gotchas #17).
 */
const THREADS = 'ChatThreads';
const QLOG = 'QuestionLog';

const docsPath = (collection: string) => `/domo/datastores/v1/collections/${collection}/documents`;

interface RawDoc<T> {
  id: string;
  content: T;
  updatedOn?: string;
  createdOn?: string;
}

interface ThreadDoc {
  title: string;
  createdAt: string;
  updatedAt: string;
  userId: string;
  messagesJson: string;
}

// ---------------- Threads ----------------

/**
 * List conversations for the current user only (per-user history). Tries a
 * server-side AppDB query by userId; falls back to fetch-all + client filter.
 */
export async function listThreads(userId?: string): Promise<ChatThread[]> {
  try {
    const res: any = await domo.get(docsPath(THREADS));
    const raw: RawDoc<ThreadDoc>[] = res?.body ?? res ?? [];
    const docs = Array.isArray(raw) ? raw : [];
    const uid = userId != null ? String(userId) : '';
    return docs
      .filter((d) => !uid || String(d?.content?.userId ?? '') === uid)   // per-user, string-compared
      .map((d) => parseThread(d))
      .filter((t): t is ChatThread => !!t)
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  } catch (e) {
    console.error('listThreads failed', e);
    return [];
  }
}

function parseThread(doc: RawDoc<ThreadDoc>): ChatThread | null {
  const c = doc.content;
  if (!c) return null;
  let messages: Message[] = [];
  try {
    messages = JSON.parse(c.messagesJson || '[]');
  } catch {
    messages = [];
  }
  return {
    id: doc.id,
    title: c.title || 'Untitled',
    createdAt: c.createdAt || doc.createdOn || new Date().toISOString(),
    updatedAt: c.updatedAt || doc.updatedOn || new Date().toISOString(),
    messages,
  };
}

/** Create or update a thread; returns the persisted thread (with id). */
export async function saveThread(thread: ChatThread, userId: string): Promise<ChatThread> {
  const content: ThreadDoc = {
    title: thread.title,
    createdAt: thread.createdAt,
    updatedAt: new Date().toISOString(),
    userId,
    messagesJson: JSON.stringify(thread.messages),
  };
  try {
    if (thread.id) {
      await domo.put(`${docsPath(THREADS)}/${thread.id}`, { content });
      return { ...thread, updatedAt: content.updatedAt };
    }
    const res: any = await domo.post(docsPath(THREADS), { content });
    const created = res?.body ?? res;
    return { ...thread, id: created?.id, updatedAt: content.updatedAt };
  } catch (e) {
    console.error('saveThread failed', e);
    return thread; // non-fatal: keep working in-memory
  }
}

// ---------------- Question log ----------------

export async function logQuestion(entry: QuestionLogEntry): Promise<void> {
  try {
    await domo.post(docsPath(QLOG), { content: entry });
  } catch (e) {
    console.error('logQuestion failed', e); // analytics logging must never break chat
  }
}
