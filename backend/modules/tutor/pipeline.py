"""Everything between the learner's question and the model, and between the model and the page.

Question → intent (what kind of answer) → budget (what fits) → model → checks (references, step links, cut-offs)."""
from __future__ import annotations

import re
from dataclasses import dataclass, field

THINK_ALLOWANCE = {"low": 500, "medium": 1400, "high": 2600}  # reasoning tokens count against num_predict
ACTIVE_PROBLEM = "ACTIVE PROBLEM (computed by the app and correct):"
CUT_OFF = "\n\n*(cut off at the length limit)*"
STOPPED = "\n\n*(stopped)*"


@dataclass(frozen=True)
class Intent:
    kind: str
    note: str
    answer_tokens: int
    language: str | None = None   # only when the message asks for one
    follow_up: bool = False


_MARKS = re.compile(r"\b(\d{1,2}|two|three|five|ten)\s*-?\s*marks?\b", re.I)
_WORD_N = {"two": 2, "three": 3, "five": 5, "ten": 10}
_LANG = re.compile(r"\b(?:in|into)\s+(hinglish|hindi|english)\b|\b(hinglish|hindi|english)\s+(?:me|mein|main)\b", re.I)
_POINTS_BACK = re.compile(r"\b(this|that|it|its|these|those|same|above|again|isko|isse|usko|yeh|ye|woh|wo|iska|uska)\b", re.I)
_FILLER = set(
    "a about above according after again all am an and answer any are as ask at be because been before book by can chapter could "
    "define describe did difference do does each example explain find follow for from further gets give go had has have he help her "
    "here him his how i if in into is it its just know let like look make marks may me mean means more much my need no not notes of "
    "on one only or our out page please point problem question really say says section see she should show simple simply so some "
    "step still such take teach tell than that the their them then there these they think this those to topic two up us use used "
    "using very want was way we were what when where which while who why will with work works would write you your zero "
    "aur batao bhi hai hain ho hota hoti hum isko ise iska jo ka kaise kar karo karta karte ke ki ko kya kyu kyun kyunki mein "
    "main me mera mujhe nahi nahin pe par phir samjhao se tha thi toh to usko uska woh wo yeh ye yahan matlab wala wali "
    "english hindi hinglish documents cite".split())


def content_terms(text: str) -> list[str]:
    """Words that carry the topic, in order, without question and filler words in English or Hinglish."""
    out: list[str] = []
    for w in re.findall(r"[^\W_][\w+#]*", text.lower()):
        if len(w) > 1 and w not in _FILLER and not w.isdigit() and w not in out:
            out.append(w)
    return out[:16]


def classify(message: str, has_history: bool = False) -> Intent:
    m = " ".join(message.split())
    low = m.lower()
    lang = None
    if (hit := _LANG.search(low)):
        lang = hit.group(1) or hit.group(2)
    terms = content_terms(m)
    follow = has_history and (len(terms) <= 1 or (len(terms) <= 3 and bool(_POINTS_BACK.search(low))))
    keep = " Keep the same example, numbers and notation as before." if follow else ""

    def intent(kind: str, note: str, tokens: int) -> Intent:
        return Intent(kind, note + keep, tokens, lang, follow)

    if (hit := _MARKS.search(low)):
        n = int(_WORD_N.get(hit.group(1), 0) or hit.group(1))
        words = "35 to 60" if n <= 2 else "60 to 100" if n <= 4 else "130 to 200" if n <= 7 else "280 to 400"
        return intent("exam", f"This is a {n}-mark university exam answer. Write {words} words: definition first, then the points "
                              "that earn marks. Write the finished answer as it would stand on the paper, not advice about what to mention, "
                              "with a tiny example if the topic has code. No greeting, no quiz and no closing question.", 160 if n <= 2 else 280 if n <= 4 else 480 if n <= 7 else 900)
    if re.fullmatch(r"(hi+|hello|hey|namaste|thanks?|thank you|ok(ay)?|kaise ho|good (morning|evening|night))[\s!.?]*", low):
        return Intent("chat", "Reply in one or two friendly sentences.", 120, lang, False)
    if re.search(r"\b(code|program|function|script|loop|test)\b.*\b(fail|error|wrong|crash|bug|not work|doesn'?t work|nahi chal)|traceback|\berror:", low):
        return intent("debug", "Give the first failing input or line, the incorrect assumption behind it, and the smallest repair. If "
                               "no code or error is visible, ask for exactly that and stop.", 600)
    if re.search(r"\b(full|complete|entire|poora|pura) (solution|answer|working|code)\b|\bsolve (it|this) (completely|fully)\b", low):
        return intent("solution", "Give the full solution with definitions, assumptions, calculations and a check.", 1300)
    if re.search(r"\bteach me\b|\bfrom (zero|scratch|the beginning)\b|\bsikhao\b|\bshuru se\b", low):
        return intent("teach", "Teach only the first meaningful step now. Work one small example, then invite the learner to predict "
                               "the next step and stop.", 600)
    if re.search(r"\b(go deeper|in (depth|detail)|detailed|derive|prove|proof|vistaar)\b", low):
        return intent("deep", "Go into why the method works, including assumptions and a check. Use short sections.", 1300)
    if re.search(r"\b(simplify|simpler|eli5|easy words|aasan)\b", low):
        return intent("simplify", "Say it again more simply, using a different representation.", 400)
    if re.match(r"(what('?s| is| are)|define|kya (hai|hota)|meaning of)\b", low) and len(terms) <= 4 or re.search(r"\bkya (hai|hota hai)\??$", low):
        return intent("define", "Give a one or two sentence definition and one tiny example. Stop there.", 300)
    if re.match(r"(why|kyun|kyu)\b", low) or re.search(r"\b(kyun|kyu)\b", low):
        return intent("why", "State the reason in the first sentence. Then show it on one small case.", 600)
    return intent("explain", "Answer in the first few lines, then add only what helps.", 700)


# ---------------- "teach me the PDF I sent" ----------------
_BOOK = r"(?:pdf|book|e-?book|guide|kitaa?b|textbook|पीडीएफ़?|पीडीऍफ|किताब|बुक|गाइड)"
_FILE = r"(?:" + _BOOK[3:-1] + r"|document|doc|file|notes|डॉक्यूमेंट|फ़ाइल|फाइल|नोट्स)"
_PAGE_NO = re.compile(r"(?:\b(?:page|pg)|पेज|पन्ना)\s*(?:no\.?|number|नंबर)?\s*(\d{1,4})", re.I)
_PAGE_WORD = re.compile(r"\b(first|next|previous|last|pehla|agla|pichhla)\s+page\b|(पहला|पहले|अगला|अगले|पिछला|पिछले)\s+(?:पेज|पन्ना|पन्ने)", re.I)
_SHARED = re.compile(r"\b(?:i|maine|main ne)\b.{0,30}\b(?:sent|send|shared|share|uploaded|upload|added|gave|bheja|bheji|diya|di)\b|मैंने|मैने", re.I)
_TEACHING = re.compile(r"\b(?:teach|explain|read|start|begin|open|summari[sz]e|sikhao|samjhao|padhao|shuru|batao)\b|सिखा|समझा|पढ़ा|पढ़ा|शुरू|बता", re.I)
_THAT_BOOK = re.compile(r"\b(?:this|that|the|my|your|is|us|mera|meri|wo|woh|ye|yeh)\b(?:\W+\w+){0,3}\W+" + _BOOK + r"\b|(?:इस|उस|मेरी|मेरा|वो|वह|यह|ये)\s.{0,20}" + _BOOK, re.I)
_NEXT = {"next": 1, "agla": 1, "अगला": 1, "अगले": 1, "previous": -1, "pichhla": -1, "पिछला": -1, "पिछले": -1}


@dataclass(frozen=True)
class BookPage:
    document: dict
    page: int


def book_page(message: str, books: list[dict], last: tuple[str, int] | None = None, stay: bool = False) -> BookPage | None:
    """The page the learner means by "teach me the PDF I sent" or "next page". `books` are newest first, `last` is the page of
    the previous answer, and `stay` keeps a follow-up question on that page."""
    if not books:
        return None
    ids = {b["id"]: b for b in books}
    current = last if last and last[0] in ids else None
    number, word = _PAGE_NO.search(message), _PAGE_WORD.search(message)
    names_book = re.search(_FILE, message, re.I) and _SHARED.search(message) or _TEACHING.search(message) and _THAT_BOOK.search(message)
    if not (names_book or word or number and (current or _TEACHING.search(message) or re.search(_FILE, message, re.I))):
        return BookPage(ids[current[0]], current[1]) if stay and current else None
    words = set(content_terms(message))
    def shared_words(b: dict) -> int:
        return len(words & set(content_terms(re.sub(r"[-_.]+", " ", b["title"]))))
    best = max(books, key=shared_words)
    if not shared_words(best) and current:
        best = ids[current[0]]
    here = current[1] if current and current[0] == best["id"] else None
    if number:
        return BookPage(best, max(1, int(number.group(1))))
    if word:
        w = (word.group(1) or word.group(2)).lower()
        if w == "last":
            return BookPage(best, best["pages"])
        return BookPage(best, max(1, (here or (0 if _NEXT.get(w) == 1 else 1)) + _NEXT[w]) if w in _NEXT else 1)
    return BookPage(best, here or 1)


# ---------------- context budget ----------------
def tokens(text: str) -> int:
    """Deliberately high estimate: overestimating drops an old turn, underestimating silently loses instructions."""
    wide = sum(1 for ch in text if ord(ch) > 0x2AF)
    return int((len(text) - wide) / 3.3 + wide * 0.8) + 4


@dataclass
class Prompt:
    messages: list[dict[str, str]]
    num_predict: int
    sources: int               # how many ranked passages fitted
    dropped_turns: int
    estimate: int


class TooLong(Exception):
    pass


def clean_history(content: str) -> str:
    for mark in (CUT_OFF, STOPPED):
        content = content.replace(mark, "")
    return content.strip()


def assemble(core: str, question: str, history: list[dict[str, str]], num_ctx: int, answer_tokens: int, think: str,
             lesson: str = "", sources: list[str] | None = None, source_head: str = "",
             tail: str = "", lesson_head: str = ACTIVE_PROBLEM) -> Prompt:
    """Fill the context in order of importance: policy, the current question, the active problem, passages by rank, then
    the newest turns. `history` is oldest first; `tail` closes the system prompt."""
    want = answer_tokens + THINK_ALLOWANCE.get(think, 500)
    fixed = tokens(core) + tokens(tail) + tokens(question) + 40
    room = num_ctx - fixed
    reserve = min(want, max(room - (tokens(lesson) if lesson else 0), 0))
    if room < 450:
        raise TooLong
    reserve = max(reserve, min(room, 450))
    left = room - reserve
    parts = [core]
    if lesson and lesson_head != ACTIVE_PROBLEM:  # a record that is too long loses its longest lines, never all of it
        lines = lesson.split("\n")
        while len(lines) > 3 and tokens("\n".join(lines)) > left:
            lines.pop(max(range(1, len(lines) - 1), key=lambda i: len(lines[i])))
        lesson = "\n".join(lines)
    if lesson and tokens(lesson) <= left:
        parts.append(lesson_head + "\n" + lesson)
        left -= tokens(lesson) + 12
    kept: list[str] = []
    if sources:
        head = tokens(source_head)
        for s in sources:
            if tokens(s) + (0 if kept else head) > left:
                if not kept and left - head > 160:  # the best passage is worth a trimmed copy
                    kept.append(s[:int((left - head - 20) * 3)] + "…\nSOURCE>>>")
                    left = 0
                break
            left -= tokens(s) + (0 if kept else head)
            kept.append(s)
        if kept:
            parts.append(source_head + "\n\n" + "\n\n".join(kept))
    if tail:
        parts.append(tail)
    turns: list[dict[str, str]] = []
    for t in reversed(history):
        body = clean_history(t["content"])
        if not body:
            continue
        cost = tokens(body)
        if cost > left:
            break
        left -= cost
        turns.append({"role": t["role"], "content": body})
    turns.reverse()
    while turns and turns[0]["role"] == "assistant":
        turns.pop(0)
    msgs = [{"role": "system", "content": "\n\n".join(parts)}, *turns, {"role": "user", "content": question}]
    return Prompt(msgs, reserve, len(kept), len(history) - len(turns), sum(tokens(m["content"]) for m in msgs))


# ---------------- output checks ----------------
_CODE = re.compile(r"```.*?(?:```|\Z)|`[^`\n]*`", re.S)
_REF = re.compile(r"(?:\s|(?<![\w\])\s]))\[(\d{1,2})\](?![\w(\[])")
_OWN_REF = re.compile(r"\s?【(\d{1,2})[^】]{0,40}】")  # how GPT-OSS was trained to write [1]
_PAGE = re.compile(r"\b(?:pages?|pp?\.)\s*(\d{1,4})\b", re.I)


@dataclass
class Checked:
    text: str
    used: list[int] = field(default_factory=list)
    removed: list[int] = field(default_factory=list)
    unknown_pages: list[int] = field(default_factory=list)


def plain_references(text: str, keep: bool = True) -> str:
    return _OWN_REF.sub(r" [\1]" if keep else "", text)


def check_references(text: str, allowed: int, pages: set[str] | None = None) -> Checked:
    """Remove source numbers that were never supplied and report page numbers that no supplied passage has."""
    text = plain_references(text)
    used: list[int] = []
    removed: list[int] = []

    def fix(m: re.Match) -> str:
        n = int(m.group(1))
        if 1 <= n <= allowed:
            if n not in used:
                used.append(n)
            return m.group(0)
        if n not in removed:
            removed.append(n)
        return ""

    out, at = [], 0
    for code in _CODE.finditer(text):  # list literals such as [9] in code are not references
        out += [_REF.sub(fix, text[at:code.start()]), code.group(0)]
        at = code.end()
    out.append(_REF.sub(fix, text[at:]))
    prose = _CODE.sub(" ", text)
    unknown = sorted({int(p) for p in _PAGE.findall(prose) if p not in (pages or set())})
    return Checked("".join(out), used, removed, unknown)


class StepLinks:
    """Turns an optional `[[show:ID]]` marker into a checked action while text is streaming. A malformed or unknown marker
    is dropped after one normalising attempt; the surrounding text is always kept."""
    HOLD = 60

    def __init__(self, allowed: list[str]):
        self._allowed = {self._norm(a): i for i, a in enumerate(allowed)}
        self._buf = ""
        self.step: int | None = None

    @staticmethod
    def _norm(s: str) -> str:
        return re.sub(r"[\s_]+", "", s).lower()

    def push(self, chunk: str) -> str:
        self._buf += chunk
        out = ""
        while self._buf:
            start = self._buf.find("[[")
            if start < 0:
                keep = 1 if self._buf.endswith("[") else 0
                cut = len(self._buf) - keep
                out, self._buf = out + self._buf[:cut], self._buf[cut:]
                break
            out, self._buf = out + self._buf[:start], self._buf[start:]
            if len(self._buf) >= 7 and not self._buf.lower().startswith("[[show:"):
                out, self._buf = out + "[[", self._buf[2:]  # ordinary nested list
                continue
            m = re.match(r"\[\[show:([^\[\]]{0,40}(?:\[[^\[\]]{0,20}\])?)\]\]", self._buf, re.S | re.I)
            if m:
                self.step = self._allowed.get(self._norm(m.group(1)), self.step)
                self._buf = self._buf[m.end():]
                continue
            if len(self._buf) > self.HOLD:
                self._buf = self._buf[7:]  # never closed: drop the marker, keep what follows
                continue
            break
        return out

    def flush(self) -> str:
        rest, self._buf = self._buf, ""
        return "" if rest.lower().startswith("[[show") else rest
