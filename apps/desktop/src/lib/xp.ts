/** XP / level math. Contract: threshold for level L = 100*L*(L-1)/2. */
export function levelThreshold(level: number): number {
  return (100 * level * (level - 1)) / 2;
}

export interface XpBar {
  inLevel: number; // XP earned since the level floor
  span: number; // XP between floor and next level
  remaining: number; // XP still needed
  fraction: number; // 0..1
}

export function xpBar(xpTotal: number, floor: number, next: number): XpBar {
  const span = Math.max(0, next - floor);
  const inLevel = Math.max(0, Math.min(span, xpTotal - floor));
  const fraction = span > 0 ? inLevel / span : 1;
  return { inLevel, span, remaining: Math.max(0, next - xpTotal), fraction };
}
