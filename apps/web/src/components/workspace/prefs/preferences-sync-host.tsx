"use client";

import { useEffect } from "react";
import { api } from "../api";
import { attachmentSettingsStore } from "../attachments/context";
import { dailyPrefsStore } from "../calendar/daily-prefs";
import { templatePrefsStore } from "../templates-settings";
import { startPreferenceSync } from "./prefs-sync";

/** Runs the preference sync while the workspace is open (prefs-sync.ts). Renders nothing. */
export function PreferencesSyncHost() {
  useEffect(
    () =>
      startPreferenceSync(
        { get: api.preferences, patch: api.patchPreferences },
        { daily: dailyPrefsStore, templates: templatePrefsStore, attachments: attachmentSettingsStore },
      ),
    [],
  );
  return null;
}
