import { useCallback, useState } from "react";
import { safeLocalStorage } from "../app/theme/theme";

/** A boolean UI preference persisted in localStorage (non-sensitive only). */
export function usePersistentBoolean(key: string, initial: boolean) {
  const [value, setValue] = useState<boolean>(() => {
    try {
      const stored = safeLocalStorage()?.getItem(key);
      return stored === null || stored === undefined ? initial : stored === "true";
    } catch {
      return initial;
    }
  });

  const update = useCallback(
    (next: boolean | ((previous: boolean) => boolean)) => {
      setValue((previous) => {
        const resolved = typeof next === "function" ? next(previous) : next;
        try {
          safeLocalStorage()?.setItem(key, String(resolved));
        } catch {
          // Preference simply won't survive a reload.
        }
        return resolved;
      });
    },
    [key],
  );

  return [value, update] as const;
}
