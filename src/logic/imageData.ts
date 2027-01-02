/**
 * 0.16.0 W6 — the ONLY image policy this app has (pure: no React Native, no network).
 *
 * `src/MessageBody.tsx` has said since 0.12.0 that there is no image policy and `![alt](url)` draws
 * its alt text. That was right for a formatting batch; it is wrong for one specific case that now
 * arrives on the wire: an image the agent GENERATED is returned as a `data:` URL
 * (`image.generate` -> `{available, success, image_data}` — `contracts/config_free_tier_control.py:590-605`),
 * and refusing to paint it means the phone cannot show the picture the agent just made.
 *
 * The narrowest rule that fixes that and nothing else:
 *
 *   * ONLY `data:image/<png|jpeg|webp>;base64,…` is ever decoded;
 *   * the decoded payload is capped at 4 MiB — a data URL is memory on a phone, and a 20 MB base64
 *     string is a crash waiting for a scroll;
 *   * everything else — `http(s)`, relative paths, `file:` — keeps drawing its alt text exactly as
 *     before. No network fetch is added, so this release cannot leak a request to a third party.
 *
 * A malformed payload is a REASON, never a throw: the renderer degrades to the alt text and logs one
 * line. `atob` is deliberately not used (it throws, and its behaviour for padded input differs
 * between Hermes and Node); the decoder here is arithmetic.
 */

/** 4 MiB of DECODED bytes. */
export const IMAGE_MAX_BYTES = 4 * 1024 * 1024;

/** Only these three. `svg` is markup, not an image, and `data:text/html` is never a picture. */
export const IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp'] as const;

export type ImageMime = (typeof IMAGE_MIMES)[number];

export type ImagePlan =
  | { ok: true; uri: string; mime: ImageMime | null; bytes: number | null; alt: string; remote?: true }
  | {
      ok: false;
      reason: 'not-data-url' | 'bad-mime' | 'bad-base64' | 'empty' | 'too-large' | 'bad-url';
      bytes: number;
    };

const DATA_URL = /^data:([a-z0-9.+/-]+);base64,([A-Za-z0-9+/=\s]+)$/i;

/**
 * Decoded byte count from a base64 string WITHOUT decoding it.
 *
 * `4 * ceil(len/3)` minus padding is exact for well-formed input; a length ≡ 1 (mod 4) is impossible
 * base64 and is reported by `isBase64`.
 */
export function base64Bytes(payload: string): number {
  const clean = String(payload ?? '').replace(/\s+/g, '');
  if (!clean) return 0;
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

/** Structural base64 check: alphabet, no stray padding, length a multiple of 4 (mod padding). */
export function isBase64(payload: string): boolean {
  const clean = String(payload ?? '').replace(/\s+/g, '');
  if (!clean) return false;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) return false;
  if (clean.length % 4 !== 0) return false;
  // `=` only at the end, and never more than two.
  const body = clean.replace(/=+$/, '');
  return !body.includes('=') && clean.length - body.length <= 2;
}

/** Everything a renderer needs to know about one `![alt](src)`. Never throws. */
const REMOTE_URL = /^https?:\/\/[^\s]+$/i;

export function planImage(src: string, alt = ''): ImagePlan {
  const url = String(src ?? '').trim();
  /**
   * 0.40.0 — an http(s) image is a picture now. The desktop pane paints remote markdown images and
   * the phone dropped them to alt text; the app fetches it itself (the gateway is not involved).
   * Still refused: relative paths, file:, and anything that is neither a URL nor a data: payload.
   */
  if (REMOTE_URL.test(url)) {
    return { ok: true, uri: url, mime: null, bytes: null, alt: String(alt ?? ''), remote: true };
  }
  if (!url.toLowerCase().startsWith('data:')) return { ok: false, reason: 'not-data-url', bytes: 0 };
  const match = DATA_URL.exec(url);
  if (!match) {
    // A `data:` URL that is not `;base64` (percent-encoded SVG, say) is outside this policy.
    return { ok: false, reason: 'bad-base64', bytes: 0 };
  }
  const mime = match[1].toLowerCase();
  if (!(IMAGE_MIMES as readonly string[]).includes(mime)) return { ok: false, reason: 'bad-mime', bytes: 0 };
  const payload = match[2];
  const bytes = base64Bytes(payload);
  if (!isBase64(payload)) return { ok: false, reason: 'bad-base64', bytes };
  if (bytes === 0) return { ok: false, reason: 'empty', bytes: 0 };
  if (bytes > IMAGE_MAX_BYTES) return { ok: false, reason: 'too-large', bytes };
  return { ok: true, uri: url, mime: mime as ImageMime, bytes, alt: String(alt ?? '') };
}

/** The one log line a degraded image produces — kept here so the renderer has nothing to format. */
export function imageFallbackNote(alt: string, plan: ImagePlan): string {
  const reason = plan.ok ? 'rendered' : plan.reason;
  const size = plan.ok ? plan.bytes : plan.bytes;
  return `image ${alt ? `"${alt}" ` : ''}→ alt text (${reason}, ${size} bytes)`;
}
