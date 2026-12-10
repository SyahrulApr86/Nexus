import {
  facets as facetsOf,
  GROUP_COLOR_NAMES,
  GROUP_COLORS,
  MAX_GROUPS,
  RANGES,
  type GraphGroup,
  type GroupColor,
  type LabelMode,
} from "@nexus/core/graph";
import { Minus, Plus, Trash2 } from "lucide-react-native";
import { useMemo, useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from "react-native";
import { IconButton } from "@/components/icon-button";
import { Section } from "@/components/settings-row";
import { Text } from "@/components/text";
import { useData } from "@/data/provider";
import { resetGraphSettings, useGraphSettings } from "@/graph/settings";
import { useGraphData } from "@/graph/use-graph";
import { haptic } from "@/lib/haptics";
import { canvasPresets } from "@/theme/canvas-colors";
import { fonts, radius, space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

/**
 * Graph settings, the web graph's panel as a sheet: filters, groups, display and forces. Changes
 * apply to the graph behind the sheet at once and are kept per vault on this phone.
 */
export default function GraphSettingsSheet() {
  const { vault } = useData();
  const { colors } = useTheme();
  const graph = useGraphData();
  const [s, patch] = useGraphSettings(vault);
  const facets = useMemo(() => (graph.data ? facetsOf(graph.data.nodes) : { tags: [], folders: [] }), [graph.data]);

  return (
    <ScrollView style={{ backgroundColor: colors.raised }} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <Section title="Filters">
        <View style={styles.pad}>
          <Text variant="label" tone="slate" nativeID="graph-search-label">
            Search
          </Text>
          <TextInput
            value={s.search}
            onChangeText={(search) => patch({ search })}
            placeholder="name, #tag, path:Folder, -exclude"
            accessibilityLabel="Search the graph"
            accessibilityHint="Keeps the notes that match. Use #tag, path: or a minus sign to exclude."
            autoCapitalize="none"
            autoCorrect={false}
            clearButtonMode="while-editing"
            placeholderTextColor={colors.fog}
            selectionColor={colors.accent}
            style={[styles.input, { color: colors.text, borderColor: colors.controlEdge, backgroundColor: colors.sheet }]}
          />
        </View>
        <Toggle label="Attachments" hint="Images and files that notes embed" value={s.showAttachments} onChange={(v) => patch({ showAttachments: v })} />
        <Toggle label="Existing notes only" hint="Hide links to notes not created yet" value={s.existingOnly} onChange={(v) => patch({ existingOnly: v })} />
        <Toggle label="Orphans" hint="Notes with no links" value={s.showOrphans} onChange={(v) => patch({ showOrphans: v })} last={!facets.tags.length && !facets.folders.length} />
        {facets.tags.length ? <Chips title="Tags" all={facets.tags} chosen={s.tags} prefix="#" onChange={(tags) => patch({ tags })} /> : null}
        {facets.folders.length ? <Chips title="Folders" all={facets.folders} chosen={s.folders} onChange={(folders) => patch({ folders })} /> : null}
      </Section>
      <ResetLink label="Reset filters" onPress={() => resetGraphSettings(vault, "filters")} />

      <Section title="Groups" footer="Colour the notes that match a search. The first group that matches wins.">
        {s.groups.map((g, i) => (
          <GroupRow
            key={g.id}
            group={g}
            index={i}
            onChange={(next) => patch({ groups: s.groups.map((x) => (x.id === g.id ? next : x)) })}
            onRemove={() => patch({ groups: s.groups.filter((x) => x.id !== g.id) })}
          />
        ))}
        <Pressable
          disabled={s.groups.length >= MAX_GROUPS}
          onPress={() => {
            haptic.tap();
            const used = new Set(s.groups.map((g) => g.color));
            const color = GROUP_COLORS.find((c) => !used.has(c)) ?? GROUP_COLORS[s.groups.length % GROUP_COLORS.length];
            patch({ groups: [...s.groups, { id: `g${Date.now().toString(36)}`, query: "", color }] });
          }}
          accessibilityRole="button"
          accessibilityState={{ disabled: s.groups.length >= MAX_GROUPS }}
          style={({ pressed }) => [styles.addRow, pressed && { backgroundColor: colors.active }, s.groups.length >= MAX_GROUPS && { opacity: 0.5 }]}
        >
          <Text tone="accentInk" variant="bodyMedium">
            {s.groups.length >= MAX_GROUPS ? `Up to ${MAX_GROUPS} groups` : "New group"}
          </Text>
        </Pressable>
      </Section>

      <Section title="Display">
        <Toggle label="Size by links" hint="Notes with more links are drawn larger" value={s.sizeByLinks} onChange={(v) => patch({ sizeByLinks: v })} />
        <Stepper label="Link thickness" value={s.linkWidth} range={RANGES.linkWidth} format={(v) => `${v} pt`} onChange={(linkWidth) => patch({ linkWidth })} />
        <Choice<LabelMode>
          label="Names"
          value={s.labels}
          options={[
            { id: "always", name: "Always" },
            { id: "zoom", name: "Zoomed in" },
            { id: "hover", name: "On hold" },
          ]}
          onChange={(labels) => patch({ labels })}
        />
      </Section>
      <ResetLink label="Reset display" onPress={() => resetGraphSettings(vault, "display")} />

      <Section title="Forces">
        <Stepper label="Centre pull" value={s.centre} range={RANGES.centre} format={(v) => v.toFixed(2)} onChange={(centre) => patch({ centre })} />
        <Stepper label="Repel" value={s.repel} range={RANGES.repel} format={(v) => String(v)} onChange={(repel) => patch({ repel })} />
        <Stepper label="Link length" value={s.linkDistance} range={RANGES.linkDistance} format={(v) => String(v)} onChange={(linkDistance) => patch({ linkDistance })} last />
      </Section>
      <ResetLink label="Reset forces" onPress={() => resetGraphSettings(vault, "forces")} />
    </ScrollView>
  );
}

function Row({ children, last }: { children: ReactNode; last?: boolean }) {
  const { colors } = useTheme();
  return <View style={[styles.row, !last && { borderBottomColor: colors.rule, borderBottomWidth: StyleSheet.hairlineWidth }]}>{children}</View>;
}

function Toggle({ label, hint, value, onChange, last }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void; last?: boolean }) {
  const { colors } = useTheme();
  return (
    <Row last={last}>
      <View style={styles.flex}>
        <Text>{label}</Text>
        {hint ? (
          <Text variant="meta" tone="fog">
            {hint}
          </Text>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        accessibilityLabel={label}
        accessibilityHint={hint}
        trackColor={{ true: colors.accent, false: colors.mist }}
        thumbColor={colors.text}
        ios_backgroundColor={colors.mist}
      />
    </Row>
  );
}

/** A value with − and + buttons; one adjustable control to screen readers (swipe up or down). */
function Stepper({
  label,
  value,
  range,
  format,
  onChange,
  last,
}: {
  label: string;
  value: number;
  range: { min: number; max: number; step: number };
  format: (v: number) => string;
  onChange: (v: number) => void;
  last?: boolean;
}) {
  const round = (v: number) => Math.round(v / range.step) * range.step;
  const set = (v: number) => onChange(Number(round(Math.min(range.max, Math.max(range.min, v))).toFixed(4)));
  // Larger ranges move several steps per press, so a phone does not need 50 taps.
  const big = (range.max - range.min) / range.step > 20 ? range.step * 5 : range.step;
  return (
    <Row last={last}>
      <View
        style={styles.flex}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ text: format(value) }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(e) => set(value + (e.nativeEvent.actionName === "increment" ? big : -big))}
      >
        <Text>{label}</Text>
        <Text variant="meta" tone="fog">
          {format(value)}
        </Text>
      </View>
      <View style={styles.stepper} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <IconButton label={`Less ${label.toLowerCase()}`} icon={Minus} disabled={value <= range.min} onPress={() => set(value - big)} />
        <IconButton label={`More ${label.toLowerCase()}`} icon={Plus} disabled={value >= range.max} onPress={() => set(value + big)} />
      </View>
    </Row>
  );
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; name: string }[]; onChange: (v: T) => void }) {
  const { colors } = useTheme();
  return (
    <Row last>
      <Text style={styles.flex}>{label}</Text>
      <View style={[styles.segment, { borderColor: colors.controlEdge }]} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map((o) => (
          <Pressable
            key={o.id}
            onPress={() => onChange(o.id)}
            accessibilityRole="radio"
            accessibilityState={{ checked: value === o.id }}
            style={[styles.segmentItem, value === o.id && { backgroundColor: colors.accentWash }]}
          >
            <Text variant="label" tone={value === o.id ? "accentInk" : "slate"}>
              {o.name}
            </Text>
          </Pressable>
        ))}
      </View>
    </Row>
  );
}

function Chips({ title, all, chosen, prefix = "", onChange }: { title: string; all: string[]; chosen: string[]; prefix?: string; onChange: (v: string[]) => void }) {
  const { colors } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? all : all.slice(0, 24);
  const set = new Set(chosen.map((c) => c.toLowerCase()));
  return (
    <View style={[styles.pad, { borderTopColor: colors.rule, borderTopWidth: StyleSheet.hairlineWidth }]}>
      <Text variant="label" tone="slate">
        {title}
        {chosen.length ? ` · ${chosen.length} chosen` : " · all"}
      </Text>
      <View style={styles.chips}>
        {shown.map((t) => {
          const on = set.has(t.toLowerCase());
          return (
            <Pressable
              key={t}
              onPress={() => onChange(on ? chosen.filter((c) => c.toLowerCase() !== t.toLowerCase()) : [...chosen, t])}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              accessibilityLabel={`${prefix}${t}`}
              style={[styles.chip, { borderColor: on ? colors.accentLine : colors.controlEdge, backgroundColor: on ? colors.accentWash : "transparent" }]}
            >
              <Text variant="label" tone={on ? "accentInk" : "slate"} numberOfLines={1}>
                {prefix}
                {t}
              </Text>
            </Pressable>
          );
        })}
        {all.length > shown.length ? (
          <Pressable onPress={() => setExpanded(true)} accessibilityRole="button" style={styles.chipMore}>
            <Text variant="label" tone="accentInk">
              {all.length - shown.length} more
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function GroupRow({ group, index, onChange, onRemove }: { group: GraphGroup; index: number; onChange: (g: GraphGroup) => void; onRemove: () => void }) {
  const { colors, scheme } = useTheme();
  const presets = canvasPresets(scheme);
  return (
    <View style={[styles.pad, { borderBottomColor: colors.rule, borderBottomWidth: StyleSheet.hairlineWidth }]}>
      <View style={styles.groupHead}>
        <TextInput
          value={group.query}
          onChangeText={(query) => onChange({ ...group, query })}
          placeholder="#tag or path:Folder"
          accessibilityLabel={`Group ${index + 1} search`}
          autoCapitalize="none"
          autoCorrect={false}
          placeholderTextColor={colors.fog}
          selectionColor={colors.accent}
          style={[styles.input, styles.flex, { color: colors.text, borderColor: colors.controlEdge, backgroundColor: colors.sheet }]}
        />
        <IconButton label={`Remove group ${index + 1}`} icon={Trash2} tone="negative" onPress={onRemove} />
      </View>
      <View style={styles.swatches} accessibilityRole="radiogroup" accessibilityLabel={`Group ${index + 1} colour`}>
        {GROUP_COLORS.map((c: GroupColor) => (
          <Pressable
            key={c}
            onPress={() => onChange({ ...group, color: c })}
            accessibilityRole="radio"
            accessibilityLabel={GROUP_COLOR_NAMES[c]}
            accessibilityState={{ checked: group.color === c }}
            style={[styles.swatchHit, group.color === c && { borderColor: colors.text }]}
          >
            <View style={[styles.swatch, { backgroundColor: presets[String(c) as "1"].edge }]} />
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function ResetLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      accessibilityRole="button"
      style={styles.reset}
    >
      <Text variant="label" tone="accentInk">
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  body: { padding: space[4], gap: space[3], paddingBottom: space[12] },
  pad: { padding: space[4], gap: space[2] },
  flex: { flex: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: space[3], minHeight: touch.row, paddingHorizontal: space[4], paddingVertical: space[2] },
  input: { minHeight: touch.min, paddingHorizontal: space[3], borderRadius: radius.control, borderWidth: 1, fontFamily: fonts.ui, fontSize: 16 },
  stepper: { flexDirection: "row" },
  segment: { flexDirection: "row", borderWidth: 1, borderRadius: radius.control, overflow: "hidden" },
  segmentItem: { minHeight: 36, paddingHorizontal: space[2], justifyContent: "center" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space[2] },
  chip: { minHeight: 36, maxWidth: 220, paddingHorizontal: space[3], borderWidth: 1, borderRadius: radius.control, justifyContent: "center" },
  chipMore: { minHeight: 36, paddingHorizontal: space[2], justifyContent: "center" },
  groupHead: { flexDirection: "row", alignItems: "center", gap: space[2] },
  swatches: { flexDirection: "row", gap: space[2] },
  swatchHit: { width: touch.min, height: touch.min, borderRadius: touch.min / 2, borderWidth: 2, borderColor: "transparent", alignItems: "center", justifyContent: "center" },
  swatch: { width: 24, height: 24, borderRadius: 12 },
  addRow: { minHeight: touch.row, paddingHorizontal: space[4], justifyContent: "center" },
  reset: { alignSelf: "flex-end", minHeight: touch.min, justifyContent: "center", paddingHorizontal: space[2] },
});
