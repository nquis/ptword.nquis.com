/**
 * Zero-dependency Web Crypto auth, session cookie, and bitmask helpers
 * for Cloudflare Pages Functions (ptword.nquis.com).
 */

export const SESSION_COOKIE_NAME = 'ptword_session';
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const VALID_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);
const MASK_REGEX = /^[A-Za-z0-9_-]{0,44}$/;

/* ==================== RESPONSE & COOKIE HELPERS ==================== */

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      ...extraHeaders,
    },
  });
}

export function isValidMask(mask) {
  return typeof mask === 'string' && MASK_REGEX.test(mask);
}

export function sanitizeChapter(ch) {
  const n = Number(ch);
  return Number.isInteger(n) && n >= 0 && n <= 12 ? n : 0;
}

export function sanitizeShuffle(val) {
  return val === true || val === 1 || val === '1' ? 1 : 0;
}

/* ==================== BASE64URL & BITMASK MERGE ==================== */

export function base64UrlToBytes(str) {
  if (!str) return new Uint8Array(0);
  let b64 = str.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Lossless bitwise OR merge of two 240-bit (30-byte) Base64url learned masks.
 */
export function mergeBitmasks(maskA, maskB) {
  const a = isValidMask(maskA) ? base64UrlToBytes(maskA) : new Uint8Array(0);
  const b = isValidMask(maskB) ? base64UrlToBytes(maskB) : new Uint8Array(0);
  const len = Math.max(a.length, b.length, 30);
  const merged = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    merged[i] = (i < a.length ? a[i] : 0) | (i < b.length ? b[i] : 0);
  }
  return bytesToBase64Url(merged);
}

/* ==================== HMAC-SHA256 SESSION COOKIE ==================== */

async function importHmacKey(secret) {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function signSessionToken(payload, secret) {
  const body = {
    ...payload,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };
  const encoded = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(body)));
  const key = await importHmacKey(secret);
  const sig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encoded))
  );
  return `${encoded}.${bytesToBase64Url(sig)}`;
}

export async function verifySessionToken(token, secret) {
  if (!token || typeof token !== 'string' || !secret) return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const encoded = token.slice(0, dot);
  const sigStr = token.slice(dot + 1);
  if (!encoded || !sigStr) return null;

  try {
    const key = await importHmacKey(secret);
    const sigBytes = base64UrlToBytes(sigStr);
    // crypto.subtle.verify performs constant-time signature comparison
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes,
      new TextEncoder().encode(encoded)
    );
    if (!valid) return null;

    const json = new TextDecoder().decode(base64UrlToBytes(encoded));
    const payload = JSON.parse(json);
    const now = Math.floor(Date.now() / 1000);
    if (!payload.sub || typeof payload.exp !== 'number' || payload.exp < now) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function getCookieValue(request, name) {
  const cookieHeader = request.headers.get('Cookie');
  if (!cookieHeader) return null;
  const prefix = `${name}=`;
  const parts = cookieHeader.split(/;\s*/);
  for (const part of parts) {
    if (part.startsWith(prefix)) {
      return decodeURIComponent(part.slice(prefix.length));
    }
  }
  return null;
}

export function buildSessionSetCookie(token, request, clear = false) {
  const url = new URL(request.url);
  const isHttps = url.protocol === 'https:';
  const attrs = [
    `${SESSION_COOKIE_NAME}=${clear ? '' : encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${clear ? 0 : SESSION_TTL_SECONDS}`,
  ];
  if (isHttps) attrs.push('Secure');
  return attrs.join('; ');
}

export async function getAuthenticatedSession(request, env) {
  if (!env?.SESSION_SECRET) return null;
  const token = getCookieValue(request, SESSION_COOKIE_NAME);
  if (!token) return null;
  return verifySessionToken(token, env.SESSION_SECRET);
}

/* ==================== GOOGLE ID TOKEN (RS256 JWKS) VERIFIER ==================== */

async function fetchGoogleJwks() {
  const res = await fetch(GOOGLE_JWKS_URL, {
    cf: { cacheTtl: 3600, cacheEverything: true },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch Google JWKS: HTTP ${res.status}`);
  }
  const data = await res.json();
  return Array.isArray(data?.keys) ? data.keys : [];
}

/**
 * Cryptographically verifies a Google Identity Services ID token (JWT RS256).
 * Checks signature against Google JWKS, `aud`, `iss`, and `exp`.
 */
export async function verifyGoogleIdToken(idToken, expectedClientId) {
  if (!idToken || typeof idToken !== 'string') {
    throw new Error('Missing credential');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(new TextDecoder().decode(base64UrlToBytes(headerB64)));
  const payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(payloadB64)));

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported JWT algorithm');
  }

  const now = Math.floor(Date.now() / 1000);
  if (!VALID_ISSUERS.has(payload.iss)) {
    throw new Error('Invalid token issuer');
  }
  if (payload.aud !== expectedClientId) {
    throw new Error('Token audience mismatch');
  }
  if (typeof payload.exp !== 'number' || payload.exp < now - 60) {
    throw new Error('Token expired');
  }
  if (!payload.sub || !payload.email) {
    throw new Error('Token missing required user claims');
  }

  const keys = await fetchGoogleJwks();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    throw new Error('Signing key not found in Google JWKS');
  }

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const sigBytes = base64UrlToBytes(sigB64);
  const verified = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    sigBytes,
    signingInput
  );

  if (!verified) {
    throw new Error('Invalid Google JWT signature');
  }

  return {
    sub: String(payload.sub),
    email: String(payload.email),
    name: payload.name ? String(payload.name) : String(payload.email).split('@')[0],
    avatarUrl: payload.picture ? String(payload.picture) : '',
  };
}
