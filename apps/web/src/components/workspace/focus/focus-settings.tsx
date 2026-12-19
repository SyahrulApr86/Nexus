"use client";

/** Settings rows for focus mode and typewriter mode. Both are kept on this device. */

import type { ReactNode } from "react";
import { setFocusPrefs, useFocusPrefs } from "./focus-prefs";

type RowComponent = (props: { title: string; description?: string; children: ReactNode }) => ReactNode;

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg px-2 py-1.5 hover:bg-hover">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 size-4 accent-[var(--accent)]" />
      <span>
        <span className="block">{label}</span>
        <span className="block text-[12px] text-faint">{hint}</span>
      </span>
    </label>
  );
}

export function FocusSettings({ Row }: { Row: RowComponent }) {
  const prefs = useFocusPrefs();
  return (
    <><Row title="Note width" description="Adjust the width of notes in editing and reading views on this device.">
      <div className="w-52 max-w-full">
        <div className="flex items-center justify-between gap-4 text-[13px]">
          <label htmlFor="note-width">Maximum width</label>
          <output htmlFor="note-width" className="tabular text-muted">{prefs.fullWidth ? "Full width" : `${prefs.noteWidth} rem`}</output>
        </div>
        <input id="note-width" type="range" min="46" max="140" step="2" value={prefs.noteWidth} disabled={prefs.fullWidth}
          onChange={(e) => setFocusPrefs({ noteWidth: Number(e.target.value) })}
          className="mt-3 w-full accent-[var(--accent)] disabled:opacity-40" />
        <label className="mt-2 flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={prefs.fullWidth} onChange={(e) => setFocusPrefs({ fullWidth: e.target.checked })} className="size-4 accent-[var(--accent)]" />
          Use full width
        </label>
        <button type="button" onClick={() => setFocusPrefs({ noteWidth: 46, fullWidth: false })} className="mt-3 text-[13px] text-accent-ink hover:underline">Reset width</button>
      </div>
    </Row>
    <Row title="Writing" description="Focus mode hides everything but the note; Escape brings it all back. Both stay on this device.">
      <div className="flex flex-col gap-1">
        <Toggle
          checked={prefs.focus}
          onChange={(focus) => setFocusPrefs({ focus })}
          label="Focus mode"
          hint="No rail, sidebars, tabs or status bar"
        />
        <Toggle
          checked={prefs.typewriter}
          onChange={(typewriter) => setFocusPrefs({ typewriter })}
          label="Typewriter mode"
          hint="The line you are typing stays in the middle"
        />
      </div>
    </Row></>
  );
}
