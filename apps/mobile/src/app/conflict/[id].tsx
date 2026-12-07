import { hunksOf, revertHunks, rowsOf, type Row } from "@nexus/core/diff";
import * as Clipboard from "expo-clipboard";
import { router, useLocalSearchParams } from "expo-router";
import { CheckCircle2 } from "lucide-react-native";
import { useMemo, useState } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/states";
import { Text } from "@/components/text";
import { useConflict } from "@/data/conflicts";
import { haptic } from "@/lib/haptics";
import { space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

/**
 * Both versions of a note that changed on this phone and somewhere else on the same lines: the
 * other version's lines and this phone's lines, word changes marked, with a choice per change
 * ("Use theirs here") or for the whole note. The web app's compare dialog, in the inline layout.
 */
export default function ConflictSheet() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const entry = useConflict(id);
  const [mine] = useState(() => entry?.mine() ?? "");
  const [picked, setPicked] = useState<number[]>([]);

  const theirs = entry?.theirs.content ?? "";
  const rows = useMemo(() => rowsOf(theirs, mine), [theirs, mine]);
  const hunkCount = useMemo(() => hunksOf(theirs, mine).length, [theirs, mine]);

  if (!entry)
    return <EmptyState icon={CheckCircle2} title="Nothing to compare" body="This note has no unsettled changes." action={{ label: "Close", onPress: () => router.back() }} />;

  const finish = (fn: () => void) => {
    haptic.success();
    fn();
    router.back();
  };
  const toggle = (h: number) => setPicked((p) => (p.includes(h) ? p.filter((x) => x !== h) : [...p, h]));
  const firstRowOfHunk = new Set<number>();
  const seen = new Set<number>();
  rows.forEach((r, i) => {
    if ((r.kind === "del" || r.kind === "add") && !seen.has(r.hunk)) {
      seen.add(r.hunk);
      firstRowOfHunk.add(i);
    }
  });

  return (
    <SafeAreaView edges={["bottom"]} style={[styles.root, { backgroundColor: colors.raised }]}>
      <View style={[styles.legend, { borderBottomColor: colors.hairline }]}>
        <Text tone="slate" style={styles.lede}>
          “{entry.name}” changed somewhere else while you were editing it here.
        </Text>
        <View style={styles.keys}>
          <Key color={colors.highlight} label="Other version" />
          <Key color={colors.accentWash} label="This phone" />
        </View>
      </View>
      <FlatList
        data={rows}
        keyExtractor={(_, i) => String(i)}
        renderItem={({ item, index }) => (
          <DiffRow row={item} hunkStart={firstRowOfHunk.has(index)} usingTheirs={"hunk" in item && picked.includes(item.hunk)} onToggle={toggle} />
        )}
        contentContainerStyle={styles.list}
      />
      <View style={[styles.actions, { borderTopColor: colors.hairline, backgroundColor: colors.raised }]}>
        {picked.length ? (
          <Button
            label={`Save with ${picked.length} of ${hunkCount} from the other version`}
            variant="primary"
            onPress={() => finish(() => entry.resolve({ keep: "combined", content: revertHunks(theirs, mine, picked) }))}
          />
        ) : (
          <Button label="Keep my version" variant="primary" onPress={() => finish(() => entry.resolve({ keep: "mine" }))} />
        )}
        <View style={styles.row2}>
          <View style={styles.flex}>
            <Button label="Use the other version" onPress={() => finish(() => entry.resolve({ keep: "theirs" }))} />
          </View>
          <View style={styles.flex}>
            <Button
              label="Copy my text"
              variant="text"
              onPress={async () => {
                await Clipboard.setStringAsync(mine);
                haptic.tap();
              }}
            />
          </View>
        </View>
      </View>
    </SafeAreaView>
  );
}

function Key({ color, label }: { color: string; label: string }) {
  return (
    <View style={styles.key}>
      <View style={[styles.swatch, { backgroundColor: color }]} />
      <Text variant="meta" tone="slate">
        {label}
      </Text>
    </View>
  );
}

function DiffRow({ row, hunkStart, usingTheirs, onToggle }: { row: Row; hunkStart: boolean; usingTheirs: boolean; onToggle: (h: number) => void }) {
  const { colors } = useTheme();
  if (row.kind === "gap")
    return (
      <Text variant="meta" tone="fog" style={styles.gap}>
        {row.count} unchanged {row.count === 1 ? "line" : "lines"}
      </Text>
    );
  if (row.kind === "same")
    return (
      <Text variant="code" tone="slate" style={styles.line}>
        {row.text || " "}
      </Text>
    );
  const theirs = row.kind === "del";
  const bg = theirs ? colors.highlight : colors.accentWash;
  const dim = theirs ? !usingTheirs : usingTheirs;
  return (
    <View>
      {hunkStart ? (
        <Pressable
          onPress={() => onToggle(row.hunk)}
          accessibilityRole="switch"
          accessibilityState={{ checked: usingTheirs }}
          accessibilityLabel="Use the other version for this change"
          style={[styles.hunkBar, { borderTopColor: colors.hairline }]}
        >
          <Text variant="label" tone="accentInk">
            {usingTheirs ? "Using the other version here · Undo" : "Use the other version here"}
          </Text>
        </Pressable>
      ) : null}
      <Text
        variant="code"
        style={[styles.line, { backgroundColor: bg, opacity: dim ? 0.55 : 1 }]}
        accessibilityLabel={`${theirs ? "Other version" : "This phone"}: ${row.text || "empty line"}`}
      >
        {row.segments.map((s, i) => (
          <Text key={i} variant="code" style={s.changed ? { textDecorationLine: "underline", fontFamily: undefined } : undefined}>
            {s.text}
          </Text>
        ))}
        {row.text ? "" : " "}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  legend: { padding: space[4], gap: space[3], borderBottomWidth: StyleSheet.hairlineWidth },
  lede: {},
  keys: { flexDirection: "row", gap: space[4] },
  key: { flexDirection: "row", alignItems: "center", gap: space[2] },
  swatch: { width: 12, height: 12, borderRadius: 2 },
  list: { paddingVertical: space[2] },
  line: { paddingHorizontal: space[4], paddingVertical: 2, fontSize: 13, lineHeight: 19 },
  gap: { paddingHorizontal: space[4], paddingVertical: space[2] },
  hunkBar: { minHeight: touch.min, justifyContent: "center", paddingHorizontal: space[4], borderTopWidth: StyleSheet.hairlineWidth, marginTop: space[2] },
  actions: { padding: space[4], gap: space[2], borderTopWidth: StyleSheet.hairlineWidth },
  row2: { flexDirection: "row", gap: space[2] },
});
