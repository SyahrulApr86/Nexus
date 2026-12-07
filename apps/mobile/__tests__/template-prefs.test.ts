const mockStore = new Map<string, string>();
jest.mock("@/lib/prefs", () => ({
  prefs: {
    get: (k: string) => mockStore.get(k) ?? null,
    set: (k: string, v: string | null) => (v === null ? mockStore.delete(k) : mockStore.set(k, v)),
  },
}));

import { readAttachmentSettings, setAttachmentSettings } from "@/lib/attachment-settings";
import { readPropertyTypes, setPropertyType } from "@/lib/property-types";
import { DEFAULT_TEMPLATE_PREFS, readTemplatePrefs, setTemplatePrefs } from "@/lib/template-prefs";

beforeEach(() => mockStore.clear());

it("starts from the web app's template defaults and keeps what is set", () => {
  expect(readTemplatePrefs()).toEqual(DEFAULT_TEMPLATE_PREFS);
  setTemplatePrefs({ folder: "Tpl" });
  expect(readTemplatePrefs().folder).toBe("Tpl");
  expect(JSON.parse(mockStore.get("nexus-templates")!).folder).toBe("Tpl");
});

it("keeps property types inside the template preferences and drops unknown types", () => {
  setPropertyType("due", "date");
  mockStore.set("nexus-templates", JSON.stringify({ ...JSON.parse(mockStore.get("nexus-templates")!), propertyTypes: { due: "date", odd: "colour" } }));
  expect(readPropertyTypes()).toEqual({ due: "date" });
});

it("reads malformed attachment settings as the defaults and saves the link format", () => {
  mockStore.set("nexus-attachments", "{not json");
  expect(readAttachmentSettings().linkFormat).toBe("wiki");
  setAttachmentSettings({ linkFormat: "markdown" });
  expect(readAttachmentSettings()).toMatchObject({ linkFormat: "markdown", folder: "Attachments", location: "folder" });
});
