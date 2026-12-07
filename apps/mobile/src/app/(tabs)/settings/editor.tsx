import { formatDate } from "@nexus/core/templates";
import type { ShowProperties } from "@nexus/core/preferences";
import { Section } from "@/components/settings-row";
import { RadioRows, SettingsPage, SwitchRow, TextRow } from "@/components/settings-controls";
import { usePatchPreferences, usePreferences } from "@/data/preferences";
import { notify } from "@/lib/confirm";

const SHOW: { id: ShowProperties; label: string; hint: string }[] = [
  { id: "visible", label: "As a form", hint: "Properties" },
  { id: "source", label: "As YAML source", hint: "---" },
  { id: "hidden", label: "Hidden", hint: "" },
];

/** Templates and properties. Shared with the web app's Settings → Editor. */
export default function EditorSettings() {
  const { templates } = usePreferences();
  const patch = usePatchPreferences();
  const set = (t: Partial<typeof templates>) =>
    patch.mutate({ templates: t }, { onError: (e) => notify("Couldn’t save the setting", e.message) });
  const now = new Date();

  return (
    <SettingsPage keyboard>
      <Section title="Templates" footer="Notes in this folder are offered as templates. {{title}}, {{date}} and {{time}} are filled in when one is used.">
        <TextRow label="Template folder" value={templates.folder} placeholder="Templates" onCommit={(folder) => set({ folder })} />
        <TextRow
          label="Date format"
          value={templates.dateFormat}
          placeholder="YYYY-MM-DD"
          hint={`{{date}} today: ${formatDate(now, templates.dateFormat || "YYYY-MM-DD")}`}
          onCommit={(dateFormat) => set({ dateFormat })}
        />
        <TextRow
          label="Time format"
          value={templates.timeFormat}
          placeholder="HH:mm"
          hint={`{{time}} now: ${formatDate(now, templates.timeFormat || "HH:mm")}`}
          onCommit={(timeFormat) => set({ timeFormat })}
          last
        />
      </Section>

      <Section title="Properties in notes">
        <RadioRows options={SHOW} value={templates.showProperties} onChange={(showProperties) => set({ showProperties })} />
      </Section>
      <Section title="Properties block" footer="These settings follow your account: the web app and your other devices use them too.">
        <SwitchRow
          label="Start folded"
          hint="Show only the properties header until you open it"
          value={templates.propertiesCollapsed}
          onChange={(propertiesCollapsed) => set({ propertiesCollapsed })}
          last
        />
      </Section>
    </SettingsPage>
  );
}
