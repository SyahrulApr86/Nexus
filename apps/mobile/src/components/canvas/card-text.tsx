import { memo } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "@/components/text";
import { fonts, space } from "@/theme/tokens";

/**
 * A card's markdown, read-only: headings, list items, quotes, tasks and paragraphs, with
 * **bold**, *italic*, `code` and [[links]] marked inline. Enough to read a card at a glance; the
 * editor sheet shows the source. Clipped to the card by its parent.
 */
export const CardMarkdown = memo(function CardMarkdown({ text, maxLines = 60 }: { text: string; maxLines?: number }) {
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
              <Inline text={h[2]} />
            </Text>
          );
        const task = /^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(raw);
        if (task)
          return (
            <Text key={i} variant="note" style={styles.note}>
              {task[1] === " " ? "☐ " : "☑ "}
              <Inline text={task[2]} />
            </Text>
          );
        const li = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/.exec(raw);
        if (li)
          return (
            <Text key={i} variant="note" style={[styles.note, { paddingLeft: Math.min(4, li[1].length / 2) * space[3] }]}>
              {"•  "}
              <Inline text={li[2]} />
            </Text>
          );
        const q = /^>\s?(.*)$/.exec(raw);
        if (q)
          return (
            <Text key={i} variant="note" tone="slate" style={[styles.note, styles.quote]}>
              <Inline text={q[1]} />
            </Text>
          );
        if (!raw.trim()) return <View key={i} style={styles.gap} />;
        return (
          <Text key={i} variant="note" style={styles.note}>
            <Inline text={raw} />
          </Text>
        );
      })}
    </View>
  );
});

/** Inline marks: [[link|alias]], **bold**, *italic* or _italic_, `code`, ==highlight==. */
function Inline({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  const re = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|\*\*([^*]+)\*\*|`([^`]+)`|==([^=]+)==|(?:\*|_)([^*_]+)(?:\*|_)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    if (m[1]) parts.push(<Text key={k++} variant="note" tone="accentInk">{m[2] ?? m[1]}</Text>);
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
});
