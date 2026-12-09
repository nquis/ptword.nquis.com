import { jsonResponse } from '../../server/auth.js';

export async function onRequestGet({ env }) {
  const googleClientId = env?.GOOGLE_CLIENT_ID || null;
  const dbReady = Boolean(env?.DB);
  const authReady = Boolean(googleClientId && env?.SESSION_SECRET && dbReady);

  return jsonResponse({
    googleClientId: authReady ? googleClientId : null,
    configured: authReady,
  });
}
