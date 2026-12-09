import { buildSessionSetCookie, jsonResponse } from '../../../server/auth.js';

export async function onRequestPost({ request }) {
  return jsonResponse(
    { ok: true },
    200,
    { 'Set-Cookie': buildSessionSetCookie('', request, true) }
  );
}
