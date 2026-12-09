import {
  getAuthenticatedSession,
  isValidMask,
  jsonResponse,
  sanitizeChapter,
  sanitizeShuffle,
} from '../../server/auth.js';

const MAX_BODY_BYTES = 4096;

export async function onRequestPut({ request, env }) {
  if (!env?.DB || !env?.SESSION_SECRET) {
    return jsonResponse({ error: 'Database not configured.' }, 503);
  }

  const session = await getAuthenticatedSession(request, env);
  if (!session) {
    return jsonResponse({ error: 'Unauthorized.' }, 401);
  }

  let body;
  try {
    const len = Number(request.headers.get('Content-Length') || 0);
    if (len > MAX_BODY_BYTES) return jsonResponse({ error: 'Payload too large.' }, 413);
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return jsonResponse({ error: 'Payload too large.' }, 413);
    body = JSON.parse(text);
  } catch {
    return jsonResponse({ error: 'Invalid JSON body.' }, 400);
  }

  if (!isValidMask(body.learnedMask)) {
    return jsonResponse({ error: 'Invalid learnedMask format.' }, 400);
  }

  const learnedMask = body.learnedMask;
  const chapter = sanitizeChapter(body.chapter);
  const shuffle = sanitizeShuffle(body.shuffle);
  const now = Date.now();

  try {
    await env.DB.prepare(
      `INSERT INTO user_progress
         (user_id, email, name, avatar_url, learned_mask, chapter, shuffle, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         learned_mask = excluded.learned_mask,
         chapter      = excluded.chapter,
         shuffle      = excluded.shuffle,
         updated_at   = excluded.updated_at`
    )
      .bind(
        session.sub,
        session.email || '',
        session.name || '',
        session.avatarUrl || '',
        learnedMask,
        chapter,
        shuffle,
        now
      )
      .run();

    return jsonResponse({ ok: true, updatedAt: now });
  } catch (err) {
    console.error(JSON.stringify({ event: 'progress_put_error', message: err.message }));
    return jsonResponse({ error: 'Failed to save progress.' }, 500);
  }
}

export async function onRequestDelete({ request, env }) {
  if (!env?.DB || !env?.SESSION_SECRET) {
    return jsonResponse({ error: 'Database not configured.' }, 503);
  }

  const session = await getAuthenticatedSession(request, env);
  if (!session) {
    return jsonResponse({ error: 'Unauthorized.' }, 401);
  }

  try {
    await env.DB.prepare(
      'UPDATE user_progress SET learned_mask = ?, updated_at = ? WHERE user_id = ?'
    )
      .bind('', Date.now(), session.sub)
      .run();

    return jsonResponse({ ok: true });
  } catch (err) {
    console.error(JSON.stringify({ event: 'progress_delete_error', message: err.message }));
    return jsonResponse({ error: 'Failed to reset progress.' }, 500);
  }
}
