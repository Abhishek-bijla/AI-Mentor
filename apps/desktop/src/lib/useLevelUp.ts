import { useEffect, useRef } from "react";
import { useToast } from "../components/Toast";
import { useCompanion } from "../components/Companion";

export function levelUpText(level: number): string {
  return `🎉 Level up! You reached level ${level}. Lovely work — keep going at your own pace.`;
}

/** Celebration toast + surprised companion whenever `level` goes up after the first value is known. */
export function useLevelUp(level: number | undefined): void {
  const toast = useToast();
  const { react, line } = useCompanion();
  const prev = useRef<number | undefined>(undefined);
  const latest = useRef({ react, line });
  latest.current = { react, line };
  useEffect(() => {
    if (level == null) return;
    if (prev.current != null && level > prev.current) {
      toast(levelUpText(level), "celebrate");
      const { react: r, line: l } = latest.current;
      r("surprised", l("levelup", level));
    }
    prev.current = level;
  }, [level, toast]);
}
