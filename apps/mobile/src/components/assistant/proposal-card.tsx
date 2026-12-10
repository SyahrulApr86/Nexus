import { rowsOf, stats } from "@nexus/core/diff";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { Proposal } from "@/api/ai";
import { Button } from "@/components/button";
import { DiffRow } from "@/components/diff-row";
import { Text } from "@/components/text";
import { radius, space } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

const TITLE: Record<string, string> = {
  create_note: "New note",
  update_note: "Edit",
  append_to_note: "Addition",
  move_note: "Move",
};

const STATUS: Record<Proposal["status"], string> = {
  pending: "Waiting for you",
  applied: "Applied",
  discarded: "Discarded",
  conflict: "Not applied: the note changed",
};

const MAX_ROWS = 60;

/**
 * A change the assistant proposed, as the web's proposal card: a line diff (the compare sheet's
 * rows, with + and −) and Apply or Discard. Nothing is written until Apply, and Apply writes
 * exactly what is shown, only if the note is unchanged since.
 */
export function ProposalCard({
  proposal,
  onApply,
  onDiscard,
  onOpen,
}: {
  proposal: Proposal;
  onApply: () => Promise<void>;
  onDiscard: () => Promise<void>;
  onOpen?: () => void;
}) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState<"apply" | "discard" | null>(null);
  const [expanded, setExpanded] = useState(false);
  const isMove = proposal.tool === "move_note";
  const rows = useMemo(() => (isMove ? [] : rowsOf(proposal.before, proposal.after)), [isMove, proposal.before, proposal.after]);
  const s = useMemo(() => stats(rows), [rows]);
  const shown = expanded ? rows : rows.slice(0, MAX_ROWS);
  const pending = proposal.status === "pending";
  const run = async (kind: "apply" | "discard") => {
    setBusy(kind);
    try {
      await (kind === "apply" ? onApply() : onDiscard());
    } finally {
      setBusy(null);
    }
  };
  const title = TITLE[proposal.tool] ?? "Change";
  return (
    <View
      style={[styles.card, { borderColor: pending ? colors.accentLine : colors.hairline, backgroundColor: colors.sheet }]}
      accessibilityLabel={`Proposed change: ${title} ${proposal.path}`}
    >
      <View style={styles.head}>
        <Text variant="label">{title}</Text>
        <Text variant="meta" tone="slate" numberOfLines={1} style={styles.flex}>
          {isMove ? `${proposal.path} → ${proposal.newPath}` : proposal.path}
        </Text>
        {!isMove ? (
          <Text variant="meta" tone="fog" accessibilityLabel={`${s.added} lines added, ${s.removed} removed`}>
            +{s.added} −{s.removed}
          </Text>
        ) : null}
      </View>
      {!isMove ? (
        <View style={[styles.diff, { borderColor: colors.hairline }]} accessibilityRole="list" accessibilityLabel="Changes">
          {shown.map((r, i) => (
            <DiffRow key={i} row={r} sign labels={{ old: "Removed", new: "Added" }} />
          ))}
          {rows.length > MAX_ROWS && !expanded ? (
            <Pressable onPress={() => setExpanded(true)} accessibilityRole="button" style={styles.more}>
              <Text variant="label" tone="accentInk">
                Show all {rows.length} lines
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <View style={styles.foot}>
        {pending ? (
          <>
            <Button label={busy === "apply" ? "Applying…" : "Apply"} variant="primary" busy={busy === "apply"} disabled={!!busy} onPress={() => void run("apply")} />
            <Button label="Discard" disabled={!!busy} onPress={() => void run("discard")} />
          </>
        ) : (
          <Text variant="meta" tone={proposal.status === "conflict" ? "negative" : "slate"} accessibilityLiveRegion="polite" style={styles.flex}>
            {STATUS[proposal.status]}
          </Text>
        )}
        {proposal.status === "applied" && onOpen ? <Button label="Open note" variant="text" onPress={onOpen} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: radius.panel, overflow: "hidden" },
  head: { flexDirection: "row", alignItems: "center", gap: space[2], paddingHorizontal: space[3], paddingTop: space[3] },
  flex: { flex: 1 },
  diff: { marginTop: space[2], borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: space[1] },
  more: { minHeight: 40, justifyContent: "center", paddingHorizontal: space[4] },
  foot: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space[2], padding: space[3] },
});
