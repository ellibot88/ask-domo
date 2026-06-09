import domo from 'ryuu.js';
import { CurrentUser } from '../types';

const FALLBACK: CurrentUser = { id: '', displayName: 'there', firstName: 'there' };

function firstNameOf(displayName: string): string {
  const n = (displayName || '').trim().split(/\s+/)[0];
  return n || 'there';
}

function toUser(id: string, body: any): CurrentUser | null {
  const name = body?.displayName || body?.name || body?.fullName || body?.userName;
  if (!name) return null;
  return { id, displayName: name, firstName: firstNameOf(name), avatarKey: body?.avatarKey };
}

/**
 * Resolve the signed-in user (greeting + avatar + question log).
 * Primary path matches the TodoBoardApp pattern: domo.env.userId -> /domo/users/v1/{id}
 * which returns displayName + avatarKey (the Domo avatar image URL).
 */
export async function getCurrentUser(): Promise<CurrentUser> {
  // 1) env.userId -> full user record (has avatarKey)
  try {
    const userId = (domo as any).env?.userId;
    if (userId) {
      const res: any = await domo.get(`/domo/users/v1/${userId}`);
      const u = toUser(String(userId), res?.body ?? res);
      if (u) return u;
    }
  } catch { /* try next */ }

  // 2) users/me
  try {
    const me: any = await domo.get('/domo/users/v1/me');
    const u = toUser(String((me?.body ?? me)?.id ?? ''), me?.body ?? me);
    if (u) return u;
  } catch { /* try next */ }

  // 3) environment endpoint (no avatar)
  try {
    const env: any = await domo.get('/domo/environment/v1/');
    const body = env?.body ?? env;
    const name = body?.userName || body?.displayName;
    if (name) return { id: String(body.userId ?? ''), displayName: name, firstName: firstNameOf(name) };
  } catch { /* fall through */ }

  return FALLBACK;
}
