/**
 * MessageBody — a message body, drawn as STRUCTURED React Native text (0.12.0).
 *
 * Why it lives flat at `src/` and not under `src/ui/`: every component in this codebase sits flat at
 * `src/` (`Avatar.tsx`, `ConnectivityBanner.tsx`, `ConnectivityContext.tsx`). `DESIGN-0.12.0.md`
 * predicted `src/ui/MessageBody.tsx`; that directory has never existed. Logic stays in
 * `src/logic/`, so the plan module is `src/logic/markdown.ts` and this is the painter.
 *
 * It takes a STRING and owns nothing else: no network, no state beyond a code block's copy
 * confirmation, and no colour that is not already in `styles`/theme. Blocks come from
 * `parseBlocks` (cached, §7), so a live turn repaints without re-parsing.
 *
 * The structure is the thing to keep straight while editing:
 *   * the ROOT is a `View`, because a block-level grid or code scroller cannot live inside a `Text`;
 *   * inline runs are NESTED `Text` — the same primitive Telegram uses, and it is native;
 *   * a `View` is NEVER nested inside a `Text` (Android does not honour it).
 *
 * What this batch deliberately does NOT do: syntax colouring (code is monochrome — the user's pick;
 * the node is already `{t:'code', lang}`, so a later batch swaps this one renderer and re-tokenizes
 * nothing), typeset math (`$x$` stays as typed), and any remote-image policy (`![alt](url)` draws
 * its alt text — this app has no image policy and inventing one mid-formatting-batch is how a
 * formatting release becomes a privacy review).
 */

import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
} from 'react-native';

import { t } from './i18n';
import { log } from './logging';
import { parseBlocks, type BlockNode, type InlineNode } from './logic/markdown';
import { extractPreviews } from './logic/previews';
import { PreviewBlock } from './PreviewBlock';
import { imageFallbackNote, planImage } from './logic/imageData';
import { colors, font, radius, space } from './theme';
import { scalePx, type TextScaleStep } from './textScale';
import { useTextScale } from './SettingsContext';

/** The tallest an inline image may be — fixed, so a tall picture cannot push the composer away. */
const IMAGE_MAX_HEIGHT = 240;

/** Menlo on iOS, the platform monospace on Android. */
const MONO = Platform.select({ ios: 'Menlo', android: 'monospace' });
/** The body size the ramps below are derived from. */
const BODY = font.body;
/** Heading sizes: 1.35×/1.2×/1.1×/1.0× the body, per §5. */
const HEADING_SIZE: Record<number, number> = {
  1: Math.round(BODY * 1.35),
  2: Math.round(BODY * 1.2),
  3: Math.round(BODY * 1.1),
  4: BODY,
  5: BODY,
  6: BODY,
};
/** The bullet/number column: fixed, so wrapped lines hang instead of sliding under the marker. */
const MARKER_WIDTH = 22;
/** A table column is a fixed 140dp — over the 96dp floor, and fixed so a long cell WRAPS inside its
 *  column instead of widening the grid (which is what keeps the horizontal scroll predictable). */

/** The sheet a block is painted with — built once per scale by `makeStyles` and threaded down. */
type Sheet = ReturnType<typeof makeStyles>;

type Props = {
  text: string;
  /** §7.3: while a turn is in flight the LAST block is painted as raw text, never parsed. */
  streaming?: boolean;
  selectable?: boolean;
  /** The bubble's own text style. Applied to every prose leaf, so nothing about the bubble changes. */
  style?: StyleProp<TextStyle>;
};

export function MessageBody(props: Props): React.ReactElement | null {
  const { text, streaming, selectable, style } = props;
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);

  /**
   * 0.41.0 — `::preview{file="…"}` lines are the desktop's HTML widgets: pulled out of the markdown
   * (the prose never prints them) and each file rendered in a frame under the words.
   */
  const { text: prose, files } = useMemo(() => extractPreviews(text), [text]);
  const blocks = useMemo(() => parseBlocks(prose, streaming === true), [prose, streaming]);

  if (!blocks.length && !files.length) {
    // Nothing to draw: return no element rather than an empty one, so the bubble's own `gap: 4`
    // does not grow a phantom slot where an empty `<Text>` used to sit.
    return null;
  }

  return (
    <View>
      {blocks.map((block, index) => renderBlock(block, `b${index}`, style, styles, scale, selectable))}
      {files.map((file, index) => (
        <PreviewBlock key={`pv-${index}`} file={file} />
      ))}
    </View>
  );
}

// ── inline ──────────────────────────────────────────────────────────────────────────────────────

function openUrl(href: string): void {
  // An OS intent, and therefore device-only: what IS asserted here is that the plan carries the href
  // and that this handler is wired to it (§14.3).
  void Linking.openURL(href);
}

function renderInline(
  nodes: InlineNode[],
  keyPrefix: string,
  styles: Sheet,
  selectable?: boolean,
): React.ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;

    switch (node.t) {
      case 'text':
        return node.v;
      case 'break':
        // A hard break, or a soft break in prose (§4.1): a real newline inside the parent Text.
        return <Text key={key}>{'\n'}</Text>;
      case 'strong':
        return (
          <Text key={key} style={styles.strong}>
            {renderInline(node.c, key, styles, selectable)}
          </Text>
        );
      case 'em':
        return (
          <Text key={key} style={styles.em}>
            {renderInline(node.c, key, styles, selectable)}
          </Text>
        );
      case 'strike':
        return (
          <Text key={key} style={styles.strike}>
            {renderInline(node.c, key, styles, selectable)}
          </Text>
        );
      case 'code':
        return (
          <Text key={key} style={styles.inlineCode}>
            {node.v}
          </Text>
        );
      case 'link':
        return (
          <Text
            key={key}
            style={styles.link}
            accessibilityRole="link"
            onPress={node.href ? () => openUrl(node.href) : undefined}
          >
            {renderInline(node.c, key, styles, selectable)}
          </Text>
        );
      case 'image':
        /**
         * 0.16.0 W6 — inline images keep drawing their ALT TEXT.
         *
         * A `View`/`Image` cannot be nested inside a `Text` on Android (the file's own rule), so the
         * renderable case is handled at BLOCK level by `renderBlock`'s paragraph branch; anything that
         * reaches this switch is text inside a sentence, and alt text is the honest thing to draw.
         */
        return node.alt ? <Text key={key}>{node.alt}</Text> : null;
      default:
        return null;
    }
  });
}

/** A run of inline nodes as ONE leaf Text — the shape every prose block shares. */
function inlineLeaf(
  nodes: InlineNode[],
  key: string,
  style: StyleProp<TextStyle>,
  extra: StyleProp<TextStyle>,
  styles: Sheet,
  selectable?: boolean,
): React.ReactElement {
  return (
    <Text key={key} style={[style, extra]} selectable={selectable}>
      {renderInline(nodes, key, styles, selectable)}
    </Text>
  );
}

// ── blocks ──────────────────────────────────────────────────────────────────────────────────────

function renderBlock(
  block: BlockNode,
  key: string,
  style: StyleProp<TextStyle>,
  styles: Sheet,
  scale: TextScaleStep,
  selectable?: boolean,
): React.ReactElement {
  switch (block.t) {
    case 'p': {
      /**
       * 0.40.0 — an image is drawn wherever it is, not only in a paragraph that is nothing else:
       * every `![alt](src)` in the prose is pulled out of the text and painted under the words it
       * came with. The policy is still `src/logic/imageData.ts` (data: decode capped at 4 MiB, and
       * now an http(s) URL is a picture too — the app fetches it itself).
       */
      const hasImage = block.c.some((node) => node.t === 'image');
      if (hasImage) {
        const images = block.c.filter((node): node is { t: 'image'; src: string; alt: string } => node.t === 'image');
        const words = block.c.filter((node) => node.t !== 'image');
        const hasText = words.some((node) => (node.t === 'text' ? node.v.trim().length > 0 : true));
        return (
          <View key={key}>
            {hasText ? inlineLeaf(words, key, style, styles.paragraph, styles, selectable) : null}
            <View style={styles.imageRow}>
              {images.map((node, index) => (
                <ImageBlock key={`${key}-${index}`} src={node.src} alt={node.alt} />
              ))}
            </View>
          </View>
        );
      }
      return inlineLeaf(block.c, key, style, styles.paragraph, styles, selectable);
    }

    case 'h':
      return inlineLeaf(block.c, key, style, [styles.heading, { fontSize: scalePx(scale, HEADING_SIZE[block.depth]) }], styles, selectable);

    case 'hr':
      return <View key={key} style={styles.hr} />;

    case 'quote':
      return (
        <View key={key} style={styles.quote}>
          {block.c.map((child, index) => renderBlock(child, `${key}-${index}`, style, styles, scale, selectable))}
        </View>
      );

    case 'ul':
    case 'ol':
      return (
        <View key={key} style={styles.list}>
          {block.items.map((item, index) => (
            <View key={`${key}-${index}`} style={styles.listRow}>
              <Text style={[style, styles.marker]} selectable={selectable}>
                {block.t === 'ul' ? '•' : `${(block.start ?? 1) + index}.`}
              </Text>
              <View style={styles.listBody}>
                {item.map((child, childIndex) => renderBlock(child, `${key}-${index}-${childIndex}`, style, styles, scale, selectable))}
              </View>
            </View>
          ))}
        </View>
      );

    case 'code':
      return <CodeBlock key={key} lang={block.lang} value={block.v} />;

    case 'table':
      return <TableView key={key} align={block.align} head={block.head} rows={block.rows} style={style} selectable={selectable} />;

    default:
      return <View key={key} />;
  }
}

// ── T2: a fenced code block — monospace, no wrap, a language label and a copy button ────────────

function CodeBlock(props: { lang: string; value: string }): React.ReactElement {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const copy = useCallback(() => {
    void Clipboard.setStringAsync(props.value).then(() => {
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      // ONE shot, not a poll: the confirmation goes away by itself. Cleared on unmount.
      timer.current = setTimeout(() => setCopied(false), 1600);
    });
  }, [props.value]);

  return (
    <View style={styles.codeBlock}>
      <View style={styles.codeHead}>
        {/* An unlabelled fence keeps the header (and the copy button) with no language. */}
        <Text style={styles.codeLang}>{props.lang}</Text>
        <Pressable
          onPress={copy}
          accessibilityRole="button"
          accessibilityLabel={t.thread.copyCode}
          hitSlop={space.sm}
        >
          <Text style={styles.codeCopy}>{copied ? t.thread.copiedCode : t.thread.copyCode}</Text>
        </Pressable>
      </View>
      {/* `horizontal` + no numberOfLines: a long line SCROLLS. It must never wrap and never widen
          the bubble — the scroller is what gives it a bounded width to overflow. */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <Text style={styles.codeText} selectable>
          {props.value}
        </Text>
      </ScrollView>
    </View>
  );
}

// ── T3: a GFM table — 0.40.0: it takes the FULL width of the bubble (no sideways scroll) ────────

const ALIGN: Record<string, TextStyle['textAlign']> = { l: 'left', c: 'center', r: 'right' };

/** The words of one cell (for the width weights only; nothing else reads it). */
function inlineTextOf(nodes: InlineNode[]): string {
  let out = '';
  for (const node of nodes ?? []) {
    if (!node) continue;
    if (node.t === 'text' || node.t === 'code') out += node.v;
    else if (node.t === 'image') out += node.alt;
    else if ('c' in node) out += inlineTextOf(node.c);
  }
  return out;
}

function TableView(props: {
  align: (('l' | 'c' | 'r') | null)[];
  head: InlineNode[][];
  rows: InlineNode[][][];
  style: StyleProp<TextStyle>;
  selectable?: boolean;
}): React.ReactElement {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const { align, head, rows, style } = props;
  const grid: InlineNode[][][] = [head, ...rows];
  const columns = grid.reduce((max, cells) => Math.max(max, cells.length), 0);
  // 0.40.0 — every column FLEXES to the bubble's full width; the share it gets follows how much
  // text it carries (clamped), the cells wrap, and nothing scrolls sideways any more. The old grid
  // was 140 dp per column inside a horizontal ScrollView — on the iPad's split pane that left the
  // table hugging the left edge and scrolling for a column that had the room to wrap.
  const weights = Array.from({ length: columns }, (_value, column) => {
    let longest = 4;
    for (const cells of grid) longest = Math.max(longest, inlineTextOf(cells[column] ?? []).length);
    return Math.min(48, Math.max(6, longest));
  });

  return (
    <View style={styles.table}>
      {grid.map((cells, rowIndex) => (
        <View key={`row-${rowIndex}`} style={[styles.tr, rowIndex < grid.length - 1 ? styles.trLine : null]}>
          {Array.from({ length: columns }, (_value, columnIndex) => (
            <View
              key={`cell-${rowIndex}-${columnIndex}`}
              style={[
                styles.td,
                { flexGrow: weights[columnIndex], flexBasis: 0 },
                columnIndex < columns - 1 ? styles.tdLine : null,
              ]}
            >
              <Text
                style={[style, styles.tdText, { textAlign: ALIGN[align[columnIndex] ?? 'l'] ?? 'left' }, rowIndex === 0 ? styles.th : null]}
                selectable={props.selectable}
              >
                {renderInline(cells[columnIndex] ?? [], `row-${rowIndex}-${columnIndex}`, styles, props.selectable)}
              </Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

function ImageBlock(props: { src: string; alt: string }): React.ReactElement {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const plan = useMemo(() => planImage(props.src, props.alt), [props.alt, props.src]);
  useEffect(() => {
    if (!plan.ok) log.warn('ui', imageFallbackNote(props.alt, plan));
  }, [plan, props.alt]);
  if (plan.ok) {
    return (
      <Image
        source={{ uri: plan.uri }}
        style={styles.image}
        resizeMode="contain"
        accessibilityLabel={props.alt || undefined}
        accessibilityIgnoresInvertColors
      />
    );
  }
  return <Text style={styles.imageAlt}>{props.alt}</Text>;
}

// ── styles ──────────────────────────────────────────────────────────────────────────────────────

const makeStyles = (scale: TextScaleStep) =>
  StyleSheet.create({
  paragraph: { marginTop: space.xs },
  heading: { fontWeight: '700', marginTop: space.sm },
  strong: { fontWeight: '700' },
  em: { fontStyle: 'italic' },
  strike: { textDecorationLine: 'line-through' },
  inlineCode: {
    fontFamily: MONO,
    fontSize: scalePx(scale, BODY * 0.9),
    backgroundColor: colors.border,
    paddingHorizontal: 4,
    borderRadius: 2,
  },
  link: { color: colors.accent, textDecorationLine: 'underline' },

  hr: { height: 1, backgroundColor: colors.border, marginVertical: space.sm },

  quote: {
    borderLeftWidth: 3,
    borderLeftColor: colors.border,
    paddingLeft: space.sm,
    marginTop: space.xs,
  },

  list: { marginTop: space.xs },
  listRow: { flexDirection: 'row' },
  marker: { width: MARKER_WIDTH, color: colors.muted },
  /**
   * 0.14.3 — `flexShrink`, NOT `flex: 1`.
   *
   * `flex: 1` is shorthand for `flex-grow: 1, flex-shrink: 1, flex-basis: 0%`, and a 0% basis inside a
   * bubble whose width is CONTENT-driven (`maxWidth: '86%'`, no width) means the text contributes no
   * intrinsic width at all: the row's width collapses to the marker's own 22 dp, and the paragraph wraps
   * one character per line. Measured on the Pixel 8, 2026-10-18 — a user message that happened to be a
   * markdown list (`• I feel like we've been here before`) painted as a vertical ribbon one letter wide.
   *
   * `flexShrink: 1` keeps the text's intrinsic width in the computation and still shrinks it when the
   * bubble reaches its cap — which is what the hang-indent marker column was always meant to do.
   */
  listBody: { flexShrink: 1, minWidth: 0 },

  codeBlock: {
    marginTop: space.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    backgroundColor: colors.bg,
    overflow: 'hidden',
  },
  codeHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  codeLang: { color: colors.faint, fontSize: scalePx(scale, font.small) },
  codeCopy: { color: colors.accent, fontSize: scalePx(scale, font.small) },
  codeText: { fontFamily: MONO, fontSize: scalePx(scale, font.small + 1), lineHeight: scalePx(scale, 19), color: colors.text, padding: space.sm },

  // 0.40.0 — the table is a full-width grid: columns flex (weights computed per table), cells wrap.
  table: {
    marginTop: space.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    overflow: 'hidden',
    alignSelf: 'stretch',
  },
  tr: { flexDirection: 'row', alignItems: 'stretch' },
  trLine: { borderBottomWidth: 1, borderBottomColor: colors.border },
  td: {
    flexShrink: 1,
    minWidth: 0,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    justifyContent: 'center',
  },
  tdLine: { borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.border },
  tdText: { flexShrink: 1 },
  th: { fontWeight: '700' },

  /** 0.16.0 W6 — the image policy's own two paints. */
  imageRow: { marginTop: space.xs, gap: space.xs },
  image: {
    width: '100%',
    height: IMAGE_MAX_HEIGHT,
    borderRadius: radius.sm,
    backgroundColor: colors.bg,
  },
  imageAlt: { color: colors.muted, fontStyle: 'italic' },
});
