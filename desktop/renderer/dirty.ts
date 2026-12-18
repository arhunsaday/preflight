import { useEffect } from "react";

// Forms holding a change that is not applied yet. Navigation and closing the
// window ask before throwing such a change away.
const dirty = new Set<symbol>();
let prompt: ((proceed: () => void) => void) | null = null;

export const isDirty = () => dirty.size > 0;

/** Mark the calling component as holding an unapplied change while `value`. */
export function useDirty(value: boolean) {
  useEffect(() => {
    if (!value) return;
    const id = Symbol();
    dirty.add(id);
    return () => {
      dirty.delete(id);
    };
  }, [value]);
}

/** The app shell shows the confirmation; there is one shell. */
export function setDiscardPrompt(fn: typeof prompt) {
  prompt = fn;
}

/** Run `proceed` now, or after the person agrees to discard their changes. */
export function guarded(proceed: () => void) {
  if (!dirty.size || !prompt) return proceed();
  prompt(() => {
    dirty.clear();
    proceed();
  });
}
