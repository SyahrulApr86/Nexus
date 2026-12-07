import { PROP_TYPES, type PropType } from "@nexus/core/markdown";
import { readTemplatePrefs, setTemplatePrefs } from "./template-prefs";

/**
 * The type the person picked per property name (Obsidian's types.json, the web app's
 * propertyTypes preference): readProperties applies it when the value fits.
 */
export function readPropertyTypes(): Record<string, PropType> {
  const raw = readTemplatePrefs().propertyTypes;
  return Object.fromEntries(Object.entries(raw).filter(([, t]) => PROP_TYPES.includes(t)));
}

export function setPropertyType(key: string, type: PropType) {
  setTemplatePrefs({ propertyTypes: { ...readTemplatePrefs().propertyTypes, [key]: type } });
}
