import { merge3 } from "@nexus/core/merge3";
import { rejoinText } from "@nexus/editor/collab/mode";
import { ApiError } from "@/api/client";
import type { NoteDetail } from "@/api/types";
import type { ConflictChoice } from "./conflicts";
import type { Base, SaveResult } from "./save";

export type SaveState = "saved" | "unsaved" | "saving" | "queued" | "offline" | "conflict" | "error" | "signed-out" | "live";

/** Why the note left live collaboration (@nexus/editor/collab/session's LeaveReason). */
export type LeaveReason = "graceful" | "dropped" | "signed-out" | "deleted" | "too-large" | "refused" | (string & {});

export type SessionDeps = {
  save: (id: string, content: string, base: Base) => Promise<SaveResult>;
  /** Puts text into the editor (after a merge or "use the other version"). */
  setDoc: (text: string) => void;
  onState: (s: SaveState) => void;
  onMerged: () => void;
  /** A same-line conflict: show the compare sheet; `resolve` settles it. */
  onConflict: (theirs: Base, resolve: (c: ConflictChoice) => void) => void;
  onSaved: (b: Base) => void;
  /** The server's current note, for taking the text back from live collaboration. */
  fetchNote?: (id: string) => Promise<Base>;
};

/** After a graceful collab leave: how often, and how many times, to look for the service's write. */
export const GRACEFUL_POLL_MS = 1500;
export const GRACEFUL_POLLS = 8;

export const AUTOSAVE_MS = 800;

/**
 * Autosave for one open note, with the web workspace's rules: every save names the version it
 * was based on; a version from elsewhere (409, or a live event while typing) merges line by line
 * when it can and otherwise waits for the user; unsaved text is never dropped (offline the
 * local-first repository keeps it in the SQLite outbox and answers "queued"; the base stays the
 * server version until the outbox has sent it). Plain TypeScript, no React, so it is unit tested.
 */
export class NoteSession {
  private base: Base;
  private mine: string;
  private dirty = false;
  private conflicted = false;
  private inFlight: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private live = false;
  /** Set while the text comes back from live collaboration: saves wait until the base is known. */
  private baseReady: Promise<void> | null = null;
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
   * attachments sheet, a template): shown in the editor and saved like typing. Offline the save
   * comes back "queued" from the local-first repository; live, the editor's change goes into the
   * shared document and the collaboration service saves it, so nothing goes over REST.
   */
  edit(text: string) {
    if (text === this.mine) return;
    this.deps.setDoc(text);
    this.change(text);
  }

  get isLive() {
    return this.live;
  }

  private set(s: SaveState) {
    this.state = s;
    this.deps.onState(s);
  }

  change(text: string) {
    if (text === this.mine) return;
    this.mine = text;
    // Live: the collaboration service has the text and saves it; nothing goes over REST.
    if (this.live) return;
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
    if (!this.dirty || this.conflicted || this.live) return;
    if (this.baseReady) {
      await this.baseReady;
      return this.saveNow();
    }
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
        if (r.status === "queued") {
          // On the device, not on the server yet: the base does not move.
          this.dirty = this.mine !== sent;
          this.set(this.dirty ? "unsaved" : "queued");
          if (this.dirty) this.schedule();
          return;
        }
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
    // Live, the shared document already carries every change; leaving takes the server copy again.
    if (this.live || this.baseReady) return;
    if (note.updatedAt === this.base.updatedAt || this.inFlight) return;
    const theirs = { content: note.content, updatedAt: note.updatedAt };
    if (note.content === this.mine) {
      // The server now has this very text (the outbox sent it, or another device typed the same).
      this.base = theirs;
      this.dirty = false;
      this.deps.onSaved(theirs);
      if (this.state === "queued" || this.state === "offline" || this.state === "unsaved") this.set("saved");
      return;
    }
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

  /**
   * An edit from this device that the outbox could not merge while syncing: the server held it
   * as a conflict. Show the user's text and ask, as for a conflict while typing.
   */
  restoreConflict(mine: string, theirs: Base) {
    if (this.conflicted) return;
    this.mine = mine;
    this.dirty = true;
    this.deps.setDoc(mine);
    this.conflict(theirs);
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

  /*
   * Live collaboration (the web workspace's collab host, apps/web/src/components/workspace/store.tsx):
   * while the note is live, the collab service holds and saves the text; on leaving, the text comes
   * back to REST autosave with a base that matches what the server really has.
   */

  /** The editor's collab session wants to go live: the server text and this device's newest text, or null to stay on REST. */
  async enterLive(): Promise<{ server: string; local: string } | null> {
    // Edits waiting in the offline outbox go through REST first (the web's hasQueuedEdits rule):
    // seeding the shared document from them would drop them. The note goes live on a later try.
    if (this.disposed || this.conflicted || this.state === "queued") return null;
    this.live = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    // A save in flight finishes first, so the service starts from what the server has.
    await this.baseReady?.catch(() => undefined);
    await this.inFlight;
    if (this.conflicted || this.disposed) {
      this.live = false;
      return null;
    }
    this.dirty = false;
    this.set("live");
    return { server: this.base.content, local: this.mine };
  }

  /**
   * The note left live mode. `text` is what the shared document held; `confirmed` the text the
   * service is known to have (for a dropped socket, the base to merge server-only edits from).
   */
  leaveLive(text: string, reason: LeaveReason, confirmed?: string) {
    if (!this.live) return;
    this.live = false;
    this.mine = text;
    if (this.disposed) return;
    const fetchNote = this.deps.fetchNote;
    if (reason === "graceful") {
      // The service has every change and writes it within seconds: poll until it has, then that is the base.
      this.base = { content: text, updatedAt: this.base.updatedAt };
      this.set("saved");
      if (!fetchNote) return;
      this.baseReady = (async () => {
        for (let i = 0; i < GRACEFUL_POLLS; i++) {
          await new Promise((r) => setTimeout(r, GRACEFUL_POLL_MS));
          if (this.live || this.disposed) return;
          const fresh = await fetchNote(this.id).catch(() => null);
          if (fresh && fresh.content === text) {
            this.base = { content: fresh.content, updatedAt: fresh.updatedAt };
            this.deps.onSaved(this.base);
            return;
          }
        }
      })().finally(() => {
        this.baseReady = null;
        if (this.dirty) this.schedule();
      });
      return;
    }
    this.dirty = true;
    if (reason === "signed-out" || reason === "deleted") {
      // The REST save answers 401 or 404, and the usual signed-out or deleted flow shows.
      void this.saveNow();
      return;
    }
    // Dropped: the server may hold edits this device never received. Merge from the last text the
    // service confirmed; edits that overlap save against the old base and get the 409 compare.
    this.set("unsaved");
    if (!fetchNote) return this.schedule();
    this.baseReady = fetchNote(this.id)
      .catch(() => null)
      .then((fresh) => {
        if (this.live || this.disposed || !fresh) return;
        const now = this.mine;
        const merged = rejoinText(confirmed, now, fresh.content);
        if (merged === null) return;
        this.base = { content: fresh.content, updatedAt: fresh.updatedAt };
        if (merged !== now) {
          this.mine = merged;
          this.deps.setDoc(merged);
          this.deps.onMerged();
        }
        this.dirty = merged !== fresh.content;
        if (!this.dirty) {
          this.deps.onSaved(this.base);
          this.set("saved");
        }
      })
      .finally(() => {
        this.baseReady = null;
        if (this.dirty) this.schedule();
      });
  }

  /** Leaving the note: save what is pending, then stop scheduling. */
  async dispose() {
    await this.saveNow();
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
  }
}
