/** Marks the sentence being read inside the answer on the page. The text itself is never changed. */
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "");

/** Where `spoken` is inside `root`, ignoring spaces, punctuation and formatting. */
export function findSpoken(root: Element, spoken: string): Range | null {
  const want = plain(spoken);
  if (want.length < 3) return null;
  const places: [Text, number][] = [];
  let all = "";
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const node = walk.currentNode as Text;
    for (let i = 0; i < node.data.length; i++) {
      const c = plain(node.data[i]);
      if (c) { all += c; for (let k = 0; k < c.length; k++) places.push([node, i]); }
    }
  }
  let at = all.indexOf(want), size = want.length;
  if (at < 0 && size > 24) { at = all.indexOf(want.slice(0, 24)); size = 24; } // a formula later in the sentence is spoken differently
  if (at < 0) return null;
  const range = document.createRange();
  range.setStart(...places[at]);
  const [last, i] = places[at + size - 1];
  range.setEnd(last, i + 1);
  return range;
}

export function markReading(spoken: string): void {
  if (typeof CSS === "undefined" || !("highlights" in CSS)) return;
  CSS.highlights.delete("reading");
  if (!spoken) return;
  const answers = [...document.querySelectorAll("main .md")].reverse();
  for (const a of answers) {
    const range = findSpoken(a, spoken);
    if (!range) continue;
    CSS.highlights.set("reading", new Highlight(range));
    const box = range.getBoundingClientRect(), main = document.querySelector("main")!.getBoundingClientRect();
    if (box.bottom > main.bottom - 140 || box.top < main.top) range.startContainer.parentElement?.scrollIntoView({ block: "center", behavior: "smooth" });
    return;
  }
}
