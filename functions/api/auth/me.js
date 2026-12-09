import {
  getAuthenticatedSession,
  jsonResponse,
  sanitizeChapter,
  sanitizeShuffle,
} from '../../../server/auth.js';

export async function onRequestGet({ request, env }) {
  if (!env?.DB || !env?.SESSION_SECRET) {
    return jsonResponse({ user: null, configured: false });
  }

  const session = await getAuthenticatedSession(request, env);
  if (!session) {
    return jsonResponse({ user: null, configured: true });
  }

  try {
    const row = await env.DB.prepare(
      'SELECT user_id, email, name, avatar_url, learned_mask, chapter, shuffle FROM user_progress WHERE user_id = ?'
    )
      .bind(session.sub)
      .first();

    if (!row) {
      return jsonResponse({
        user: {
          id: session.sub,
          email: session.email,
          name: session.name,
          avatarUrl: session.avatarUrl || '',
        },
        progress: {
          learnedMask: '',
          chapter: 0,
          shuffle: false,
        },
      });
    }

    return jsonResponse({
      user: {
        id: row.user_id,
        email: row.email,
        name: row.name || session.name,
        avatarUrl: row.avatar_url || session.avatarUrl || '',
      },
      progress: {
        learnedMask: row.learned_mask || '',
        chapter: sanitizeChapter(row.chapter),
        shuffle: Boolean(sanitizeShuffle(row.shuffle)),
      },
    });
  } catch (err) {
    console.error(JSON.stringify({ event: 'auth_me_db_error', message: err.message }));
    return jsonResponse({ error: 'Failed to load user progress.' }, 500);
  }
}
