import { useQueryClient } from "@tanstack/react-query";
import { addMonths, dailyIndex, dayKey, monthGrid, sameDay, weekStartDay } from "@nexus/core/daily";
import { DEFAULT_DATE_FORMAT } from "@nexus/core/templates";
import { router } from "expo-router";
import { ChevronLeft, ChevronRight } from "lucide-react-native";
import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Button } from "@/components/button";
import { Icon } from "@/components/icon";
import { Text } from "@/components/text";
import { useTree } from "@/data/hooks";
import { keys } from "@/data/keys";
import { usePreferences } from "@/data/preferences";
import { useData } from "@/data/provider";
import { notify } from "@/lib/confirm";
import { openDaily } from "@/lib/daily";
import { haptic } from "@/lib/haptics";
import { radius, space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

const monthLabel = new Intl.DateTimeFormat("en", { month: "long", year: "numeric" });
const dayName = new Intl.DateTimeFormat("en", { weekday: "short" });
const fullDay = new Intl.DateTimeFormat("en", { weekday: "long", month: "long", day: "numeric", year: "numeric" });

/**
 * The calendar from the web app's right panel, as a sheet: a month of days, a dot on days that have
 * a daily note, and a tap opens (or creates) that day's note in the synced folder and format.
 */
export default function CalendarSheet() {
  const { colors } = useTheme();
  const { api, vault } = useData();
  const qc = useQueryClient();
  const tree = useTree();
  const { daily, templates } = usePreferences();
  const [month, setMonth] = useState(() => new Date());
  const [opening, setOpening] = useState<string | null>(null);
  const today = new Date();

  const firstDay = weekStartDay(daily.weekStart);
  const weeks = useMemo(() => monthGrid(month, firstDay), [month, firstDay]);
  const index = useMemo(
    () => dailyIndex(tree.data?.notes ?? [], { folder: daily.folder, format: daily.format.trim() || DEFAULT_DATE_FORMAT }),
    [tree.data, daily.folder, daily.format],
  );

  const open = async (day: Date) => {
    if (opening) return;
    haptic.tap();
    setOpening(dayKey(day));
    try {
      const r = await openDaily(
        { resolve: (p) => api.resolve(p, true), read: async (id) => (await api.get(id)).content, save: (id, text) => api.save(id, text) },
        { day, daily, templates, notes: tree.data?.notes ?? [] },
      );
      if (r.created) void qc.invalidateQueries({ queryKey: keys.tree(vault) });
      if (r.problem) notify(r.problem);
      router.dismiss();
      router.push({ pathname: "/note/[id]", params: { id: r.id } });
    } catch (e) {
      notify("Couldn’t open the daily note", (e as Error).message);
    } finally {
      setOpening(null);
    }
  };

  return (
    <ScrollView style={{ backgroundColor: colors.raised }} contentContainerStyle={styles.content}>
      <View style={styles.head}>
        <Pressable
          onPress={() => setMonth((m) => addMonths(m, -1))}
          accessibilityRole="button"
          accessibilityLabel="Previous month"
          hitSlop={6}
          style={styles.nav}
        >
          <Icon icon={ChevronLeft} tone="slate" />
        </Pressable>
        <Text variant="heading" accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.month}>
          {monthLabel.format(month)}
        </Text>
        <Pressable onPress={() => setMonth((m) => addMonths(m, 1))} accessibilityRole="button" accessibilityLabel="Next month" hitSlop={6} style={styles.nav}>
          <Icon icon={ChevronRight} tone="slate" />
        </Pressable>
      </View>

      <View style={styles.week} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {weeks[0].map((d) => (
          <Text key={d.getDay()} variant="meta" tone="fog" style={styles.weekday}>
            {dayName.format(d)}
          </Text>
        ))}
      </View>

      {weeks.map((week) => (
        <View key={dayKey(week[0])} style={styles.week}>
          {week.map((d) => {
            const inMonth = d.getMonth() === month.getMonth();
            const has = index.has(dayKey(d));
            const isToday = sameDay(d, today);
            const busy = opening === dayKey(d);
            return (
              <Pressable
                key={dayKey(d)}
                onPress={() => void open(d)}
                accessibilityRole="button"
                accessibilityLabel={`${fullDay.format(d)}${has ? ", has a daily note" : ""}${isToday ? ", today" : ""}`}
                accessibilityHint={has ? "Opens the note" : "Creates the note"}
                style={({ pressed }) => [
                  styles.day,
                  isToday && { borderColor: colors.accentLine },
                  pressed && { backgroundColor: colors.active },
                ]}
              >
                {busy ? (
                  <ActivityIndicator size="small" color={colors.slate} />
                ) : (
                  <Text variant="body" tone={inMonth ? "text" : "fog"} style={[styles.num, isToday && { color: colors.accentInk }]}>
                    {d.getDate()}
                  </Text>
                )}
                <View style={[styles.dot, { backgroundColor: has ? colors.accentLine : "transparent" }]} />
              </Pressable>
            );
          })}
        </View>
      ))}

      <View style={styles.actions}>
        <Button label="Today" onPress={() => setMonth(new Date())} variant="text" />
        <Button label="Daily note settings" onPress={() => (router.dismiss(), router.push("/settings/daily"))} variant="text" />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space[4], gap: space[1] },
  head: { flexDirection: "row", alignItems: "center", marginBottom: space[2] },
  nav: { width: touch.min, height: touch.min, alignItems: "center", justifyContent: "center" },
  month: { flex: 1, textAlign: "center" },
  week: { flexDirection: "row" },
  weekday: { flex: 1, textAlign: "center", paddingVertical: space[1] },
  day: {
    flex: 1,
    minHeight: touch.min + 4,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.panel,
    borderWidth: 1,
    borderColor: "transparent",
    gap: 2,
  },
  num: { fontVariant: ["tabular-nums"] },
  dot: { width: 4, height: 4, borderRadius: 2 },
  actions: { flexDirection: "row", justifyContent: "space-between", marginTop: space[3] },
});
