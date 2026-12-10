import { useSyncExternalStore } from "react";

/** One message for the user about something that happened in the background (the outbox replay). */
export type Notice = { id: number; message: string };

/**
 * Background notices waiting to be shown, oldest first. The outbox reports what it had to change
 * while replaying edits made offline (a renamed folder, a rename that no longer applied); these
 * used to go to the console only. A tiny external store so the toast reads it with
 * useSyncExternalStore; identical messages already waiting are not queued twice.
 */
export class NoticeStore {
  private queue: Notice[] = [];
  private next = 1;
  private listeners = new Set<() => void>();

  /** The notice on screen now, or null. */
  current = (): Notice | null => this.queue[0] ?? null;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  push(message: string) {
    if (this.queue.some((n) => n.message === message)) return;
    this.queue = [...this.queue, { id: this.next++, message }];
    this.emit();
  }

  /** Hide the given notice (by id, so a late timer never hides the one after it). */
  dismiss(id: number) {
    if (this.queue[0]?.id !== id) return;
    this.queue = this.queue.slice(1);
    this.emit();
  }

  private emit() {
    this.listeners.forEach((l) => l());
  }
}

export const notices = new NoticeStore();

export function useNotice(store: NoticeStore = notices): Notice | null {
  return useSyncExternalStore(store.subscribe, store.current, store.current);
}
