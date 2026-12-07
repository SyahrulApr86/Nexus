import type { AttachmentLocation, LinkFormat } from "@nexus/core/preferences";
import { Section } from "@/components/settings-row";
import { RadioRows, SettingsPage, SwitchRow, TextRow } from "@/components/settings-controls";
import { usePatchPreferences, usePreferences } from "@/data/preferences";
import { notify } from "@/lib/confirm";

const FORMATS: { id: LinkFormat; label: string; hint: string }[] = [
  { id: "wiki", label: "Wikilink", hint: "![[photo.png]]" },
  { id: "markdown", label: "Markdown", hint: "![photo](photo.png)" },
];

const LOCATIONS: { id: AttachmentLocation; label: string }[] = [
  { id: "folder", label: "In a folder" },
  { id: "note", label: "Next to the note" },
  { id: "root", label: "At the vault root" },
];

/** Attachments and link format. Shared with the web app's Settings → Files. */
export default function FileSettings() {
  const { attachments } = usePreferences();
  const patch = usePatchPreferences();
  const set = (a: Partial<typeof attachments>) =>
    patch.mutate({ attachments: a }, { onError: (e) => notify("Couldn’t save the setting", e.message) });

  return (
    <SettingsPage keyboard>
      <Section title="Link format" footer="How a new image or file is embedded when you add it to a note.">
        <RadioRows options={FORMATS} value={attachments.linkFormat} onChange={(linkFormat) => set({ linkFormat })} />
      </Section>

      <Section title="New attachments go">
        <RadioRows options={LOCATIONS} value={attachments.location} onChange={(location) => set({ location })} />
      </Section>

      {attachments.location === "folder" ? (
        <Section title="Attachment folder">
          <TextRow label="Folder" value={attachments.folder} placeholder="Attachments" onCommit={(folder) => set({ folder })} last />
        </Section>
      ) : null}

      <Section title="File list" footer="These settings follow your account: the web app and your other devices use them too.">
        <SwitchRow label="Show attachments" hint="List images and files next to notes" value={attachments.show} onChange={(show) => set({ show })} last />
      </Section>
    </SettingsPage>
  );
}
