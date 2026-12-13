import { useState } from "react";

/**
 * Returns `value`, or while it is undefined (a list reloading without its previous
 * data) the last defined value seen for the same `resetKey`. Changing `resetKey`
 * drops the remembered value, so one view never shows another view's figures.
 * Values are compared by content: responses build a new object on every read.
 */
export function useLastDefined<T>(value: T | undefined, resetKey: string): T | undefined {
  const [last, setLast] = useState<{ key: string; value: T | undefined }>({ key: resetKey, value });
  const changed =
    last.key !== resetKey ||
    (value !== undefined && JSON.stringify(value) !== JSON.stringify(last.value));
  // Adjusting state while rendering is React's pattern for state derived from props.
  if (changed) setLast({ key: resetKey, value });
  if (value !== undefined) return value;
  return last.key === resetKey ? last.value : undefined;
}
