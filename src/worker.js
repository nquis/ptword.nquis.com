import {
  buildSessionSetCookie,
  getAuthenticatedSession,
  isValidMask,
  jsonResponse,
  mergeBitmasks,
  sanitizeChapter,
  sanitizeShuffle,
  signSessionToken,
  verifyGoogleIdToken,
} from '../server/auth.js';

const MAX_AUTH_BODY_BYTES = 16384;
const MAX_PROGRESS_BODY_BYTES = 4096;

let schemaReadyPromise = null;

/**
 * Ensures the D1 `user_progress` table exists (idempotent, runs once per isolate).
 */
function ensureSchema(db) {
  if (!schemaReadyPromise) {
    schemaReadyPromise = db
      .prepare(
        `CREATE TABLE IF NOT EXISTS user_progress (
          user_id      TEXT PRIMARY KEY,
          email        TEXT NOT NULL,
          name         TEXT,
          avatar_url   TEXT,
          learned_mask TEXT NOT NULL DEFAULT '',
          chapter      INTEGER NOT NULL DEFAULT 0,
          shuffle      INTEGER NOT NULL DEFAULT 0,
          updated_at   INTEGER NOT NULL
        )`
      )
      .run()
      .catch((err) => {
        schemaReadyPromise = null;
        throw err;
      });
  }
  return schemaReadyPromise;
}

async function readBoundedJson(request, maxBytes) {
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > maxBytes) {
    const err = new Error('Payload too large');
    err.status = 413;
    throw err;
  }
  const text = await request.text();
  if (text.length > maxBytes) {
    const err = new Error('Payload too large');
    err.status = 413;
    throw err;
  }
  try {
    return JSON.parse(text);
  } catch {
    const err = new Error('Invalid JSON body');
    err.status = 400;
    throw err;
  }
}

function handleConfig(env) {
  const googleClientId = typeof env?.GOOGLE_CLIENT_ID === 'string' ? env.GOOGLE_CLIENT_ID.trim() : '';
  const hasGoogleClientId = Boolean(googleClientId);
  const hasSessionSecret = Boolean(typeof env?.SESSION_SECRET === 'string' && env.SESSION_SECRET.trim());
  const hasDb = Boolean(env?.DB);
  const authReady = hasGoogleClientId && hasSessionSecret && hasDb;
  return jsonResponse({
    googleClientId: authReady ? googleClientId : null,
    configured: authReady,
    checks: {
      googleClientId: hasGoogleClientId,
      sessionSecret: hasSessionSecret,
      db: hasDb,
    },
  });
}

async function handleAuthGoogle(request, env) {
  if (!env?.DB || !env?.GOOGLE_CLIENT_ID || !env?.SESSION_SECRET) {
    return jsonResponse({ error: 'Server auth or database is not configured yet.' }, 503);
  }

  let body;
  try {
    body = await readBoundedJson(request, MAX_AUTH_BODY_BYTES);
  } catch (err) {
    return jsonResponse({ error: err.message }, err.status || 400);
  }

  let googleUser;
  try {
    googleUser = await verifyGoogleIdToken(body.credential, env.GOOGLE_CLIENT_ID);
  } catch (err) {
    console.error(JSON.stringify({ event: 'google_auth_failed', reason: err.message }));
    return jsonResponse({ error: 'Google token verification failed.' }, 401);
  }

  const guestMask = isValidMask(body.guestMask) ? body.guestMask : '';
  const guestChapter = sanitizeChapter(body.guestChapter);
  const guestShuffle = sanitizeShuffle(body.guestShuffle);
  const now = Date.now();

  try {
    await ensureSchema(env.DB);
    const existing = await env.DB.prepare(
      'SELECT learned_mask, chapter, shuffle FROM user_progress WHERE user_id = ?'
    )
      .bind(googleUser.sub)
      .first();

    let finalMask;
    let finalChapter;
    let finalShuffle;

    if (existing) {
      finalMask = mergeBitmasks(existing.learned_mask || '', guestMask);
      finalChapter = sanitizeChapter(existing.chapter);
      finalShuffle = sanitizeShuffle(existing.shuffle);

      await env.DB.prepare(
        `UPDATE user_progress
           SET email = ?, name = ?, avatar_url = ?, learned_mask = ?, updated_at = ?
         WHERE user_id = ?`
      )
        .bind(
          googleUser.email,
          googleUser.name,
          googleUser.avatarUrl,
          finalMask,
          now,
          googleUser.sub
        )
        .run();
    } else {
      finalMask = mergeBitmasks('', guestMask);
      finalChapter = guestChapter;
      finalShuffle = guestShuffle;

      await env.DB.prepare(
        `INSERT INTO user_progress
           (user_id, email, name, avatar_url, learned_mask, chapter, shuffle, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          googleUser.sub,
          googleUser.email,
          googleUser.name,
          googleUser.avatarUrl,
          finalMask,
          finalChapter,
          finalShuffle,
          now
        )
        .run();
    }

    const sessionToken = await signSessionToken(
      {
        sub: googleUser.sub,
        email: googleUser.email,
        name: googleUser.name,
        avatarUrl: googleUser.avatarUrl,
      },
      env.SESSION_SECRET
    );

    return jsonResponse(
      {
        user: {
          id: googleUser.sub,
          email: googleUser.email,
          name: googleUser.name,
          avatarUrl: googleUser.avatarUrl,
        },
        progress: {
          learnedMask: finalMask,
          chapter: finalChapter,
          shuffle: Boolean(finalShuffle),
        },
        mergedFromGuest: Boolean(guestMask),
      },
      200,
      { 'Set-Cookie': buildSessionSetCookie(sessionToken, request, false) }
    );
  } catch (err) {
    console.error(JSON.stringify({ event: 'google_auth_db_error', message: err.message }));
    return jsonResponse({ error: 'Database error while signing in.' }, 500);
  }
}

async function handleAuthMe(request, env) {
  if (!env?.DB || !env?.SESSION_SECRET) {
    return jsonResponse({ user: null, configured: false });
  }

  const session = await getAuthenticatedSession(request, env);
  if (!session) {
    return jsonResponse({ user: null, configured: true });
  }

  try {
    await ensureSchema(env.DB);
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

function handleAuthLogout(request) {
  return jsonResponse(
    { ok: true },
    200,
    { 'Set-Cookie': buildSessionSetCookie('', request, true) }
  );
}

async function handleProgressPut(request, env) {
  if (!env?.DB || !env?.SESSION_SECRET) {
    return jsonResponse({ error: 'Database not configured.' }, 503);
  }

  const session = await getAuthenticatedSession(request, env);
  if (!session) {
    return jsonResponse({ error: 'Unauthorized.' }, 401);
  }

  let body;
  try {
    body = await readBoundedJson(request, MAX_PROGRESS_BODY_BYTES);
  } catch (err) {
    return jsonResponse({ error: err.message }, err.status || 400);
  }

  if (!isValidMask(body.learnedMask)) {
    return jsonResponse({ error: 'Invalid learnedMask format.' }, 400);
  }

  const learnedMask = body.learnedMask;
  const chapter = sanitizeChapter(body.chapter);
  const shuffle = sanitizeShuffle(body.shuffle);
  const now = Date.now();

  try {
    await ensureSchema(env.DB);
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

async function handleProgressDelete(request, env) {
  if (!env?.DB || !env?.SESSION_SECRET) {
    return jsonResponse({ error: 'Database not configured.' }, 503);
  }

  const session = await getAuthenticatedSession(request, env);
  if (!session) {
    return jsonResponse({ error: 'Unauthorized.' }, 401);
  }

  try {
    await ensureSchema(env.DB);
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    if (path === '/api/config' && method === 'GET') {
      return handleConfig(env);
    }
    if (path === '/api/auth/google' && method === 'POST') {
      return handleAuthGoogle(request, env);
    }
    if (path === '/api/auth/me' && method === 'GET') {
      return handleAuthMe(request, env);
    }
    if (path === '/api/auth/logout' && method === 'POST') {
      return handleAuthLogout(request);
    }
    if (path === '/api/progress' && method === 'PUT') {
      return handleProgressPut(request, env);
    }
    if (path === '/api/progress' && method === 'DELETE') {
      return handleProgressDelete(request, env);
    }
    if (path.startsWith('/api/')) {
      return jsonResponse({ error: 'Not found' }, 404);
    }

    if (env?.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response('Static assets binding missing', { status: 500 });
  },
};
