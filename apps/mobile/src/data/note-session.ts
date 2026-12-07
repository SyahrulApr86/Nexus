import { merge3 } from "@nexus/core/merge3";
import { ApiError } from "@/api/client";
import type { NoteDetail } from "@/api/types";
import type { ConflictChoice } from "./conflicts";
import type { Base, SaveResult } from "./save";

export type SaveState = "saved" | "unsaved" | "saving" | "offline" | "conflict" | "error" | "signed-out";

export type SessionDeps = {
  save: (id: string, content: string, base: Base) => Promise<SaveResult>;
  /** Puts text into the editor (after a merge or "use the other version"). */
  setDoc: (text: string) => void;
  onState: (s: SaveState) => void;
  onMerged: () => void;
  /** A same-line conflict: show the compare sheet; `resolve` settles it. */
  onConflict: (theirs: Base, resolve: (c: ConflictChoice) => void) => void;
  onSaved: (b: Base) => void;
};

export const AUTOSAVE_MS = 800;

/**
 * Autosave for one open note, with the web workspace's rules: every save names the version it
 * was based on; a version from elsewhere (409, or a live event while typing) merges line by line
 * when it can and otherwise waits for the user; unsaved text is never dropped (offline it waits
 * for the connection; phase 3 queues it in SQLite). Plain TypeScript, no React, so it is unit tested.
 */
export class NoteSession {
  private base: Base;
  private mine: string;
  private dirty = false;
  private conflicted = false;
  private inFlight: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  state: SaveState = "saved";

  constructor(
    readonly id: string,
    note: Pick<NoteDetail, "content" | "updatedAt">,
    public deps: SessionDeps,
  ) {
    this.base = { content: note.content, updatedAt: note.updatedAt };
    this.mine = note.content;
  }

  /** Swaps callbacks (a new API client, a remounted editor) without losing unsaved text. */
  update(deps: Partial<SessionDeps>) {
    this.deps = { ...this.deps, ...deps };
  }

  get text() {
    return this.mine;
  }

  /** The server version the text is based on (sent as baseUpdatedAt). */
  get baseUpdatedAt() {
    return this.base.updatedAt;
  }

  /**
   * A change made outside the editor (a property edited in its sheet, an embed inserted from the
   * attachments sheet): shown in the editor and saved like typing.
   */
  edit(text: string) {
    if (text === this.mine) return;
    this.deps.setDoc(text);
    this.change(text);
  }

  private set(s: SaveState) {
    this.state = s;
    this.deps.onState(s);
  }

  change(text: string) {
    if (text === this.mine) return;
    this.mine = text;
    this.dirty = true;
    if (this.conflicted) return;
    this.set("unsaved");
    this.schedule();
  }

  private schedule() {
    if (this.disposed) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.saveNow(), AUTOSAVE_MS);
  }

  async saveNow(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.dirty || this.conflicted) return;
    if (this.inFlight) {
      await this.inFlight;
      return this.saveNow();
    }
    const sent = this.mine;
    const from = this.base;
    this.set("saving");
    this.inFlight = (async () => {
      try {
        const r = await this.deps.save(this.id, sent, from);
        if (r.status === "conflict") return this.conflict(r.theirs);
        let now = this.mine;
        if (r.status === "merged") {
          // Typing that happened during the save goes on top of the merged text.
          now = now === sent ? r.content : (merge3(sent, now, r.content) ?? now);
          this.mine = now;
          this.deps.setDoc(now);
          this.deps.onMerged();
        }
        this.base = { content: r.content, updatedAt: r.updatedAt };
        this.deps.onSaved(this.base);
        this.dirty = now !== r.content;
        this.set(this.dirty ? "unsaved" : "saved");
        if (this.dirty) this.schedule();
      } catch (e) {
        const status = e instanceof ApiError ? e.status : -1;
        this.set(status === 0 ? "offline" : status === 401 ? "signed-out" : "error");
      }
    })();
    try {
      await this.inFlight;
    } finally {
      this.inFlight = null;
    }
  }

  /** The server's note changed (a live event refetched it) while this note is open. */
  remote(note: Pick<NoteDetail, "content" | "updatedAt">) {
    if (note.updatedAt === this.base.updatedAt || this.inFlight) return;
    const theirs = { content: note.content, updatedAt: note.updatedAt };
    if (note.content === this.base.content) {
      this.base = theirs;
      return;
    }
    if (!this.dirty) {
      this.base = theirs;
      this.mine = theirs.content;
      this.deps.setDoc(theirs.content);
      return;
    }
    if (this.conflicted) return;
    const merged = merge3(this.base.content, this.mine, theirs.content);
    if (merged === null) return this.conflict(theirs);
    this.base = theirs;
    this.mine = merged;
    this.deps.setDoc(merged);
    this.deps.onMerged();
    this.schedule();
  }

  private conflict(theirs: Base) {
    this.conflicted = true;
    this.set("conflict");
    this.deps.onConflict(theirs, (choice) => this.resolve(theirs, choice));
  }

  private resolve(theirs: Base, choice: ConflictChoice) {
    this.conflicted = false;
    if (choice.keep === "theirs") {
      this.base = theirs;
      this.mine = theirs.content;
      this.dirty = false;
      this.deps.setDoc(theirs.content);
      this.deps.onSaved(theirs);
      this.set("saved");
      return;
    }
    if (choice.keep === "combined") {
      this.mine = choice.content;
      this.deps.setDoc(choice.content);
    }
    // The user has seen the other version: save on top of it.
    this.base = theirs;
    this.dirty = true;
    void this.saveNow();
  }

  /** Leaving the note: save what is pending, then stop scheduling. */
  async dispose() {
    await this.saveNow();
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
  }
}
