/**
 * PKCE (RFC 7636) for the native dashboard sign-in.
 *
 * The verifier is random, the challenge is `base64url(sha256(verifier))` with no padding, and the
 * authorize URL is the gateway's `/auth/native/authorize` exactly as measured on the live server.
 *
 * `expo-crypto` is loaded lazily, for the same reason `src/storage.ts` loads secure-store lazily: the
 * Node test runner cannot import the React Native module graph. On a phone the native implementation
 * does the digest; off a phone the WebCrypto implementation is used, so the RFC 7636 vector below can
 * be exercised by `npm test` without a device. `Buffer` is never used — a small local hex→base64url
 * encoder is the device-safe path.
 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const VERIFIER_BYTES = 32;
/** RFC 7636 requires 43..128 characters. The brief asks for 64 (two alphabet chars per byte). */
const VERIFIER_LENGTH = 64;

type ExpoCrypto = {
  getRandomBytes?: (count: number) => Uint8Array;
  getRandomBytesAsync?: (count: number) => Promise<Uint8Array>;
  digestStringAsync?: (algorithm: string, data: string, options?: { encoding?: string }) => Promise<string>;
};

function loadExpoCrypto(): ExpoCrypto | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('expo-crypto') as ExpoCrypto;
    return mod && typeof mod === 'object' ? mod : null;
  } catch {
    return null;
  }
}

function randomBytes(count: number): Uint8Array {
  const expo = loadExpoCrypto();
  if (expo && typeof expo.getRandomBytes === 'function') {
    try {
      return expo.getRandomBytes(count);
    } catch {
      /* fall through to WebCrypto */
    }
  }
  const web = (globalThis as { crypto?: { getRandomValues?: (array: Uint8Array) => Uint8Array } }).crypto;
  if (web && typeof web.getRandomValues === 'function') {
    const bytes = new Uint8Array(count);
    web.getRandomValues(bytes);
    return bytes;
  }
  throw new Error('no cryptographically secure random source is available');
}

/**
 * 64 characters from 32 random bytes, using only the RFC 7636 verifier alphabet.
 *
 * Each byte is spread over two alphabet characters (its top six bits, then the remaining two plus its
 * top four), which keeps the requested length and alphabet without a `Buffer` or a base64 dependency.
 */
export function makeVerifier(): string {
  const bytes = randomBytes(VERIFIER_BYTES);
  let out = '';
  for (const byte of bytes) {
    out += ALPHABET[byte >> 2];
    out += ALPHABET[((byte & 0x03) << 4) | (byte >> 4)];
  }
  return out.slice(0, VERIFIER_LENGTH);
}

/** Hex digest → unpadded base64url. Exported so the encoder itself can be pinned by the suite. */
export function base64UrlFromHex(hex: string): string {
  const clean = hex.trim().toLowerCase();
  if (!clean || clean.length % 2 !== 0 || /[^0-9a-f]/.test(clean)) {
    throw new Error('invalid SHA-256 hex digest');
  }
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i += 2) bytes.push(parseInt(clean.slice(i, i + 2), 16));

  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    out += BASE64URL[b0 >> 2];
    out += BASE64URL[((b0 & 0x03) << 4) | (b1 === undefined ? 0 : b1 >> 4)];
    if (b1 === undefined) break;
    out += BASE64URL[((b1 & 0x0f) << 2) | (b2 === undefined ? 0 : b2 >> 6)];
    if (b2 === undefined) break;
    out += BASE64URL[b2 & 0x3f];
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

async function sha256Hex(data: string): Promise<string> {
  const expo = loadExpoCrypto();
  if (expo && typeof expo.digestStringAsync === 'function') {
    try {
      return await expo.digestStringAsync('SHA-256', data);
    } catch {
      /* off-device fallback below */
    }
  }
  const subtle = (globalThis as { crypto?: { subtle?: SubtleCrypto } }).crypto?.subtle;
  if (subtle && typeof TextEncoder !== 'undefined') {
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(data));
    return bytesToHex(new Uint8Array(digest));
  }
  throw new Error('no SHA-256 implementation is available');
}

/** `base64url(sha256(verifier))`, no padding — the S256 code challenge. */
export async function challengeFor(verifier: string): Promise<string> {
  return base64UrlFromHex(await sha256Hex(verifier));
}

export type AuthorizeOptions = {
  challenge: string;
  state: string;
  redirectUri: string;
  provider?: string;
};

/**
 * `GET {base}/auth/native/authorize?...` — the exact parameter order and encoding the gateway sees.
 * A custom scheme is rejected by the server, so `redirectUri` is the loopback URL the native listener
 * handed us.
 */
export function authorizeUrl(baseUrl: string, options: AuthorizeOptions): string {
  const base = baseUrl.trim().replace(/\/+$/, '');
  const params = [
    `code_challenge=${encodeURIComponent(options.challenge)}`,
    'code_challenge_method=S256',
    `redirect_uri=${encodeURIComponent(options.redirectUri)}`,
    `state=${encodeURIComponent(options.state)}`,
  ];
  if (options.provider) params.push(`provider=${encodeURIComponent(options.provider)}`);
  return `${base}/auth/native/authorize?${params.join('&')}`;
}
