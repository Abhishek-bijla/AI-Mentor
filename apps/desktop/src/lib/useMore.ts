import { useState } from "react";

/** Show a long list in parts. */
export function useMore<T>(items: T[] | undefined, step = 60) {
  const [n, setN] = useState(step);
  const all = items ?? [];
  return { shown: all.slice(0, n), rest: Math.max(0, all.length - n), more: () => setN((x) => x + step) };
}
