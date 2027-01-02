/**
 * 0.41.0 — the chat's `::preview{file="…"}` widgets, as pure text arithmetic (no React Native).
 *
 * The desktop app's chat renders a self-contained HTML page written on the host (the agent's
 * `desktop_preview` / an inline widget) as a live frame beside the words; the directive that
 * points at it is one line of the message text:  ::preview{file="/abs/path.html"}
 *
 * Here the line is pulled OUT of the markdown (so the prose does not print the directive) and the
 * file paths are returned in order — the screen renders one frame per path. Rules, deliberately
 * narrow:
 *   - only a line whose WHOLE trimmed content is the directive counts (a mention in a sentence
 *     stays text);
 *   - a line inside a fenced code block is an example, never a widget;
 *   - the file must be an absolute path ending in .html / .htm (anything else is left as text —
 *     this is an HTML widget, not a file proxy);
 *   - duplicates keep their first position.
 */

export const PREVIEW_DIRECTIVE = /^::preview\{file="([^"]+)"\}$/;

export type ExtractedPreviews = {
  /** The text with every directive line removed (the prose that remains). */
  text: string;
  /** The widget files, in the order they were written. */
  files: string[];
};

function isHtmlPath(file: string): boolean {
  return /^\/[^\0]*\.html?$/i.test(file) && !/\.\.(\/|$)/.test(file);
}

export function extractPreviews(input: string): ExtractedPreviews {
  const source = String(input ?? '');
  if (!source.includes('::preview')) return { text: source, files: [] };
  const files: string[] = [];
  const kept: string[] = [];
  let inFence = false;
  let fenceMarker = '';
  for (const rawLine of source.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    const fence = /^\s*(```+|~~~+)/.exec(line);
    if (fence) {
      const marker = fence[1][0];
      if (!inFence) {
        inFence = true;
        fenceMarker = marker;
      } else if (marker === fenceMarker) {
        inFence = false;
      }
      kept.push(rawLine);
      continue;
    }
    if (!inFence) {
      const match = PREVIEW_DIRECTIVE.exec(line.trim());
      if (match) {
        const file = match[1];
        if (isHtmlPath(file)) {
          if (!files.includes(file)) files.push(file);
          continue;
        }
      }
    }
    kept.push(rawLine);
  }
  return { text: kept.join('\n').replace(/\n{3,}/g, '\n\n'), files };
}

/** The basename of a preview path — the frame's title. */
export function previewName(file: string): string {
  const parts = String(file ?? '').split('/');
  return parts[parts.length - 1] || String(file ?? '');
}

/** `data:text/html;base64,…` → the UTF-8 text. Never throws: a bad payload is null. */
export function decodeDataUrlText(url: string): string | null {
  const value = String(url ?? '');
  if (!/^data:[^,]*(;base64)?,/i.test(value)) return null;
  const comma = value.indexOf(',');
  const meta = value.slice(0, comma);
  const body = value.slice(comma + 1);
  try {
    if (!/;base64/i.test(meta)) return decodeURIComponent(body);
    const binary = atob(body);
    // UTF-8 decode by hand: Hermes ships no TextDecoder on every build, and the page may hold any
    // language. Invalid bytes fall back to themselves (never a throw).
    let out = '';
    let index = 0;
    while (index < binary.length) {
      const first = binary.charCodeAt(index++);
      if (first < 0x80) {
        out += String.fromCharCode(first);
        continue;
      }
      let needed = 0;
      let code = 0;
      if (first >= 0xf0 && first <= 0xf7) {
        needed = 3;
        code = first & 0x07;
      } else if (first >= 0xe0) {
        needed = 2;
        code = first & 0x0f;
      } else if (first >= 0xc0) {
        needed = 1;
        code = first & 0x1f;
      } else {
        out += String.fromCharCode(first);
        continue;
      }
      if (index + needed > binary.length) {
        out += String.fromCharCode(first);
        continue;
      }
      let valid = true;
      for (let step = 0; step < needed; step += 1) {
        const next = binary.charCodeAt(index + step);
        if ((next & 0xc0) !== 0x80) {
          valid = false;
          break;
        }
        code = (code << 6) | (next & 0x3f);
      }
      if (!valid) {
        out += String.fromCharCode(first);
        continue;
      }
      index += needed;
      out += String.fromCodePoint(code);
    }
    return out;
  } catch {
    return null;
  }
}
