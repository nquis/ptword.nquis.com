import {
  buildSessionSetCookie,
  isValidMask,
  jsonResponse,
  mergeBitmasks,
  sanitizeChapter,
  sanitizeShuffle,
  signSessionToken,
  verifyGoogleIdToken,
} from '../../../server/auth.js';

const MAX_BODY_BYTES = 16384;

async function readBoundedJson(request) {
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > MAX_BODY_BYTES) throw new Error('Payload too large');
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new Error('Payload too large');
  return JSON.parse(text);
}

export async function onRequestPost({ request, env }) {
  if (!env?.DB || !env?.GOOGLE_CLIENT_ID || !env?.SESSION_SECRET) {
    return jsonResponse({ error: 'Server auth or database is not configured yet.' }, 503);
  }

  let body;
  try {
    body = await readBoundedJson(request);
  } catch {
    return jsonResponse({ error: 'Invalid JSON body.' }, 400);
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
    const existing = await env.DB.prepare(
      'SELECT learned_mask, chapter, shuffle FROM user_progress WHERE user_id = ?'
    )
      .bind(googleUser.sub)
      .first();

    let finalMask;
    let finalChapter;
    let finalShuffle;

    if (existing) {
      // Lossless bitwise OR merge: keep everything learned in DB + anything newly learned as guest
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
