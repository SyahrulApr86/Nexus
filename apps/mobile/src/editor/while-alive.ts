import { useEffect, useState } from "react";

const never = new Promise<never>(() => undefined);

/**
 * The editor's native actions, made safe to finish after the screen is gone. expo's DOM wrapper
 * sends every action's result back with injectJavaScript, and once the WebView is torn down that
 * call fails as an unhandled rejection ("DomWebView.injectJavaScript has been rejected … Unable to
 * find the view"). So an action that settles after `alive` turned false never settles at all:
 * nothing is sent, and nobody is waiting for the answer anyway.
 */
export function whileAlive<T extends object>(props: T, alive: { readonly current: boolean }): T {
  const out = { ...props } as Record<string, unknown>;
  for (const [k, v] of Object.entries(props)) {
    if (typeof v !== "function") continue;
    const fn = v as (...a: unknown[]) => unknown;
    out[k] = (...a: unknown[]) => {
      const r = fn(...a);
      if (!(r instanceof Promise)) return r;
      return r.then(
        (x) => (alive.current ? x : never),
        (e) => (alive.current ? Promise.reject(e) : never),
      );
    };
  }
  return out as T;
}


/** whileAlive for a component: the actions stop settling once it unmounts. */
export function useWhileAlive<T extends object>(props: T): T {
  const [alive] = useState(() => ({ current: true }));
  useEffect(
    () => () => {
      alive.current = false;
    },
    [alive],
  );
  return whileAlive(props, alive);
}
