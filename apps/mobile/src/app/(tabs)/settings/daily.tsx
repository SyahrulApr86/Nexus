import type { WeekStart } from "@nexus/core/daily";
import { findByPath, templatesIn } from "@nexus/core/templates";
import { useMemo } from "react";
import { Section, SettingsRow } from "@/components/settings-row";
import { RadioRows, SettingsPage, TextRow } from "@/components/settings-controls";
import { useTree } from "@/data/hooks";
import { usePatchPreferences, usePreferences } from "@/data/preferences";
import { notify } from "@/lib/confirm";
import { dailyPath } from "@/lib/daily";

const WEEK: { id: WeekStart; label: string }[] = [
  { id: "locale", label: "Region default" },
  { id: "monday", label: "Monday" },
  { id: "sunday", label: "Sunday" },
  { id: "saturday", label: "Saturday" },
];

/** Daily notes: folder, name format, first day of the week and the template. Shared with the web app. */
export default function DailySettings() {
  const { daily, templates } = usePreferences();
  const patch = usePatchPreferences();
  const tree = useTree();
  const fail = (e: Error) => notify("Couldn’t save the setting", e.message);

  const choices = useMemo(() => templatesIn(tree.data?.notes ?? [], templates.folder), [tree.data, templates.folder]);
  const current = templates.dailyTemplate.trim() ? findByPath(tree.data?.notes ?? [], templates.dailyTemplate) : undefined;
  const missing = !!templates.dailyTemplate.trim() && !current && !!tree.data;

  return (
    <SettingsPage keyboard>
      <Section title="Where daily notes go" footer={`Today’s note: ${dailyPath(new Date(), daily)}`}>
        <TextRow
          label="Folder"
          value={daily.folder}
          placeholder="Vault root"
          onCommit={(folder) => patch.mutate({ daily: { folder } }, { onError: fail })}
        />
        <TextRow
          label="Name format"
          value={daily.format}
          placeholder="YYYY-MM-DD"
          hint="Moment-style tokens: YYYY, MM, DD, dddd, MMM… A slash makes subfolders."
          onCommit={(format) => patch.mutate({ daily: { format } }, { onError: fail })}
          last
        />
      </Section>

      <Section title="Week starts on">
        <RadioRows options={WEEK} value={daily.weekStart} onChange={(weekStart) => patch.mutate({ daily: { weekStart } }, { onError: fail })} />
      </Section>

      <Section
        title="Template for new daily notes"
        footer={
          missing
            ? `“${templates.dailyTemplate}” isn’t in this vault. Pick another template or none.`
            : choices.length
              ? "A new daily note starts from this template."
              : `No notes in “${templates.folder || "Templates"}” yet. Add one there to use it as a template.`
        }
      >
        <SettingsRow
          label="None"
          role="radio"
          checked={!templates.dailyTemplate.trim()}
          onPress={() => patch.mutate({ templates: { dailyTemplate: "" } }, { onError: fail })}
          last={!choices.length}
        />
        {choices.map((n, i) => (
          <SettingsRow
            key={n.id}
            label={n.path.slice(templates.folder.replace(/^\/+|\/+$/g, "").length + 1) || n.name}
            role="radio"
            checked={current?.id === n.id}
            onPress={() => patch.mutate({ templates: { dailyTemplate: n.path } }, { onError: fail })}
            last={i === choices.length - 1}
          />
        ))}
      </Section>
    </SettingsPage>
  );
}
