/**
 * 0.34.0 — colour arithmetic for the group boxes and folder faces.
 *
 * The desktop pane writes colours as CSS strings: session groups carry `hsl(30 68% 58%)`, a
 * sections backdrop is one of the desk's swatch strings. React Native's colour parser is narrower
 * than the browser's (modern space-separated `hsl(H S% L%)` is not safe), so every colour crossing
 * into a style is converted here to `rgb()` / `rgba()` numbers, with the pane's own soft fills:
 *
 *   group box   background soft(colour, .22)   outline colour itself  (desk: profileColorSoft(color,22))
 *   folder face background soft(colour, .22)   outline soft(colour,.65) when open
 */

type Rgb = { r: number; g: number; b: number };

const HSL = /^hsla?\(\s*(-?[\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%(?:\s*[,/]\s*[\d.]+%?)?\s*\)$/i;
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const RGB = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*[\d.]+)?\s*\)$/i;

function hslToRgb(h: number, s: number, l: number): Rgb {
  const hh = ((h % 360) + 360) % 360 / 360;
  const ss = Math.min(Math.max(s, 0), 100) / 100;
  const ll = Math.min(Math.max(l, 0), 100) / 100;
  if (ss === 0) {
    const v = Math.round(ll * 255);
    return { r: v, g: v, b: v };
  }
  const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss;
  const p = 2 * ll - q;
  const channel = (t: number): number => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return {
    r: Math.round(channel(hh + 1 / 3) * 255),
    g: Math.round(channel(hh) * 255),
    b: Math.round(channel(hh - 1 / 3) * 255),
  };
}

/** Any of the desk's colour strings → rgb parts, or null when it is not a colour we can read. */
export function parseRgb(colour: string | null | undefined): Rgb | null {
  const text = String(colour ?? '').trim();
  if (!text) return null;
  const hsl = HSL.exec(text);
  if (hsl) return hslToRgb(Number(hsl[1]), Number(hsl[2]), Number(hsl[3]));
  const hex = HEX.exec(text);
  if (hex) {
    const body = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1];
    return { r: parseInt(body.slice(0, 2), 16), g: parseInt(body.slice(2, 4), 16), b: parseInt(body.slice(4, 6), 16) };
  }
  const rgb = RGB.exec(text);
  if (rgb) return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) };
  return null;
}

/** The opaque colour as a React-Native-safe `#rrggbb`, or null. */
export function solidColour(colour: string | null | undefined): string | null {
  const rgb = parseRgb(colour);
  if (!rgb) return null;
  const hex = (v: number) => Math.min(255, Math.max(0, v)).toString(16).padStart(2, '0');
  return `#${hex(rgb.r)}${hex(rgb.g)}${hex(rgb.b)}`;
}

/** The same colour at `alpha` (0..1) as `rgba(...)`, or null. */
export function softColour(colour: string | null | undefined, alpha = 0.22): string | null {
  const rgb = parseRgb(colour);
  if (!rgb) return null;
  const a = Math.min(1, Math.max(0, alpha));
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${a})`;
}
