import { memo } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "@/components/text";
import { fonts, space } from "@/theme/tokens";

/**
 * Markdown, read-only and light, for canvas cards and assistant replies: headings, list items,
 * quotes, tasks, code fences and paragraphs, with **bold**, *italic*, `code`, ==highlight==,
 * [[links]] and [label](url) marked inline. Enough to read at a glance; a full note opens in the
 * editor. The parent clips it where space is fixed.
 */
export const MarkdownLite = memo(function MarkdownLite({
  text,
  maxLines = 60,
  onLink,
  onUrl,
}: {
  text: string;
  maxLines?: number;
  /** [[wikilink]] pressed (assistant replies); cards leave links inert. */
  onLink?: (target: string) => void;
  /** [label](https://…) pressed. */
  onUrl?: (url: string) => void;
}) {
  const L = { onLink, onUrl };
  const lines = text.replace(/\r\n?/g, "\n").split("\n").slice(0, maxLines);
  // Which lines sit inside a ``` fence, worked out before rendering.
  const inFence: boolean[] = [];
  lines.reduce((open, raw, i) => {
    const marker = /^\s*```/.test(raw);
    inFence[i] = open && !marker;
    return marker ? !open : open;
  }, false);
  return (
    <View style={styles.wrap}>
      {lines.map((raw, i) => {
        if (/^\s*```/.test(raw)) return null;
        if (inFence[i])
          return (
            <Text key={i} variant="code" tone="slate" style={styles.code}>
              {raw || " "}
            </Text>
          );
        const h = /^(#{1,6})\s+(.*)$/.exec(raw);
        if (h)
          return (
            <Text key={i} variant={h[1].length <= 2 ? "heading" : "bodyMedium"} style={styles.heading}>
              <Inline text={h[2]} {...L} />
            </Text>
          );
        const task = /^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(raw);
        if (task)
          return (
            <Text key={i} variant="note" style={styles.note}>
              {task[1] === " " ? "☐ " : "☑ "}
              <Inline text={task[2]} {...L} />
            </Text>
          );
        const li = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/.exec(raw);
        if (li)
          return (
            <Text key={i} variant="note" style={[styles.note, { paddingLeft: Math.min(4, li[1].length / 2) * space[3] }]}>
              {"•  "}
              <Inline text={li[2]} {...L} />
            </Text>
          );
        const q = /^>\s?(.*)$/.exec(raw);
        if (q)
          return (
            <Text key={i} variant="note" tone="slate" style={[styles.note, styles.quote]}>
              <Inline text={q[1]} {...L} />
            </Text>
          );
        if (!raw.trim()) return <View key={i} style={styles.gap} />;
        return (
          <Text key={i} variant="note" style={styles.note}>
            <Inline text={raw} {...L} />
          </Text>
        );
      })}
    </View>
  );
});

/** Inline marks: [[link|alias]], [label](url), **bold**, *italic* or _italic_, `code`, ==highlight==. */
function Inline({ text, onLink, onUrl }: { text: string; onLink?: (target: string) => void; onUrl?: (url: string) => void }) {
  const parts: React.ReactNode[] = [];
  const re = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|\*\*([^*]+)\*\*|`([^`]+)`|==([^=]+)==|(?:\*|_)([^*_\s][^*_]*)(?:\*|_)|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    if (m[1]) {
      const target = m[1].split("#")[0].trim();
      parts.push(
        <Text key={k++} variant="note" tone="accentInk" onPress={onLink ? () => onLink(target) : undefined} accessibilityRole={onLink ? "link" : undefined}>
          {m[2] ?? m[1]}
        </Text>,
      );
    } else if (m[7]) {
      const url = m[8];
      parts.push(
        <Text key={k++} variant="note" tone="accentInk" style={styles.underline} onPress={onUrl ? () => onUrl(url) : undefined} accessibilityRole={onUrl ? "link" : undefined}>
          {m[7]}
        </Text>,
      );
    }
    else if (m[3]) parts.push(<Text key={k++} variant="note" style={styles.bold}>{m[3]}</Text>);
    else if (m[4]) parts.push(<Text key={k++} variant="code" tone="slate">{m[4]}</Text>);
    else if (m[5]) parts.push(<Text key={k++} variant="note" tone="markInk">{m[5]}</Text>);
    else if (m[6]) parts.push(<Text key={k++} variant="note" style={styles.italic}>{m[6]}</Text>);
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

const styles = StyleSheet.create({
  wrap: { gap: 2 },
  note: { fontSize: 15, lineHeight: 23 },
  heading: { marginTop: 2 },
  code: { fontSize: 12, lineHeight: 17 },
  quote: { paddingLeft: space[2] },
  gap: { height: space[2] },
  bold: { fontFamily: fonts.noteSemiBold },
  italic: { fontFamily: fonts.noteItalic },
  underline: { textDecorationLine: "underline" },
});
