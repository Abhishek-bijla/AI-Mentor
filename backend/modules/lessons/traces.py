"""Lessons drawn from declarative panels (code, stack, table, graph, curve). A new topic needs a calculation here and no
new interface code: controls come from `controls()` and pictures from the panels each step returns."""
from __future__ import annotations

from collections import deque

from .base import EN, Grade, InputError, Subject, Suspect, fmt, number_or_none, pick, whole


def one_of(value, options, name):
    if value not in options:
        raise InputError(f"Choose one of the listed options for {name}.")
    return value


def step(sid, title, text, alt, panels, predict=None, simple=None, deep=None):
    return {"id": sid, "title": title, "text": {"simple": simple or text, "normal": text, "deep": f"{text}\n\n{deep}" if deep else text},
            "alt": alt, "visual": {"panels": panels}, "predict": predict}


def ask_number(answer, prompt):
    return {"kind": "number", "answer": answer, "prompt": prompt}


def need(response, name, lang):
    v = number_or_none(response.get(name))
    if v is None:
        raise InputError(pick(lang, "Fill in every number first.", "Pehle saare numbers bharo."))
    return v


class Recursion(Subject):
    id, title, concept = "rec.callstack", "Each call waits for a smaller one", "Recursion and the call stack"
    objective = "Follow the calls down to the base case and the values back up."
    field_name, renderer = "Algorithms", "panels"
    keywords = ("recursion", "recursive", "call stack", "base case", "factorial", "fibonacci")
    CODE = {
        "factorial": ("def f(n):", "    if n == 0: return 1", "    return n * f(n - 1)"),
        "sum": ("def f(n):", "    if n == 0: return 0", "    return n + f(n - 1)"),
        "fibonacci": ("def f(n):", "    if n < 2: return n", "    return f(n - 1) + f(n - 2)"),
    }

    def controls(self, p):
        return [{"name": "fn", "label": "Function", "kind": "choice", "options": list(self.CODE)},
                {"name": "n", "label": "n", "kind": "number", "min": 0, "max": 6, "step": 1}]

    def defaults(self): return {"fn": "factorial", "n": 3}

    def clean(self, raw):
        fn = one_of(raw.get("fn"), self.CODE, "the function")
        return {"fn": fn, "n": whole(raw.get("n"), "n", 0, 5 if fn == "fibonacci" else 6)}

    def trace(self, p):
        """Every call and return in order: (kind, n, value, stack), where stack lists the waiting calls, newest last."""
        ev, stack = [], []

        def f(n):
            stack.append(n)
            base = n < 2 if p["fn"] == "fibonacci" else n == 0
            ev.append(("call", n, base, list(stack)))
            out = (n if p["fn"] == "fibonacci" else 1 if p["fn"] == "factorial" else 0) if base else \
                f(n - 1) + f(n - 2) if p["fn"] == "fibonacci" else n * f(n - 1) if p["fn"] == "factorial" else n + f(n - 1)
            ev.append(("return", n, out, list(stack)))
            stack.pop()
            return out
        return f(p["n"]), ev

    def build(self, p, lang=EN):
        result, ev = self.trace(p)
        out = []
        for k, (kind, n, x, stack) in enumerate(ev):
            code = {"type": "code", "lines": list(self.CODE[p["fn"]]), "now": 1 if kind == "return" and self._base(p, n) else 2 if kind == "return" or not x else 1}
            frames = [{"text": f"f({m})" + (pick(lang, f" returns {x}", f" {x} return karta hai") if kind == "return" and i == len(stack) - 1 else
                                            "" if i == len(stack) - 1 else pick(lang, " is waiting", " wait kar raha hai")),
                       "state": "now" if i == len(stack) - 1 else ""} for i, m in enumerate(stack)][::-1]
            panel = {"type": "stack", "title": pick(lang, "Call stack, newest on top", "Call stack, naya call upar"), "items": frames}
            if kind == "call":
                title = pick(lang, f"Call f({n})", f"f({n}) call hua")
                text = pick(lang, f"f({n}) is the base case, so it can answer without another call." if x else f"f({n}) cannot finish yet. It waits while a smaller call runs.",
                            f"f({n}) base case hai, isliye bina naye call ke answer deta hai." if x else f"f({n}) abhi khatam nahi ho sakta. Chhote call ka wait karta hai.")
                pred = None
            else:
                title = pick(lang, f"f({n}) returns {x}", f"f({n}) se {x} aaya") if self._base(p, n) else pick(lang, f"f({n}) can finish", f"f({n}) khatam ho sakta hai")
                how = self._how(p, n)
                text = pick(lang, f"{how} = {x}. This value goes back to the call that was waiting." if len(stack) > 1 else f"{how} = {x}. This is the final answer.",
                            f"{how} = {x}. Yeh value wait kar rahe call ko milti hai." if len(stack) > 1 else f"{how} = {x}. Yahi final answer hai.")
                pred = None if self._base(p, n) else ask_number(x, pick(lang, f"What does f({n}) return?", f"f({n}) kya return karega?"))
            deep = pick(lang, f"The stack holds {len(stack)} call{'s' if len(stack) != 1 else ''} now. Without a base case it would keep growing until Python stops with RecursionError.",
                        f"Abhi stack mein {len(stack)} call hain. Base case na ho toh stack badhta rahega aur Python RecursionError dega.")
            out.append(step(f"{kind} {k + 1}", title, text, f"{title}. Stack: {', '.join(f['text'] for f in frames)}.", [code, panel], pred, deep=deep))
        return out

    @staticmethod
    def _base(p, n): return n < 2 if p["fn"] == "fibonacci" else n == 0

    def _how(self, p, n):
        if self._base(p, n):
            return f"f({n})"
        v = lambda m: self.trace({**p, "n": m})[0]  # noqa: E731
        return {"factorial": f"{n} × {v(n - 1)}", "sum": f"{n} + {v(n - 1)}"}.get(p["fn"]) or f"{v(n - 1)} + {v(n - 2)}"

    def opening(self, lang):
        return pick(lang, "A recursive function calls itself on a smaller input. Each call waits on the stack until the smaller answer comes back.",
                    "Recursive function khud ko chhote input par call karta hai. Har call stack par wait karta hai jab tak chhota answer wapas na aaye.")

    def exam(self, lang):
        return pick(lang, "Recursion solves a problem by calling the same function on a smaller input. The base case ends the calls, and each waiting call then finishes with the value returned to it.",
                    "Recursion mein function khud ko chhote input par call karta hai. Base case calls ko rokta hai, phir har waiting call mili hui value se poora hota hai.")

    def question(self, p, lang):
        return {"prompt": pick(lang, f"What does f({p['n']}) return, and how many calls to f are made in total, counting the first?",
                               f"f({p['n']}) kya return karega, aur pehle call ko ginkar f ke total kitne calls honge?"), "code": "\n".join(self.CODE[p["fn"]]),
                "fields": [{"name": "value", "kind": "number", "label": pick(lang, "Return value", "Return value")},
                           {"name": "calls", "kind": "number", "label": pick(lang, "Total calls", "Total calls")}]}

    def answer(self, p):
        r, ev = self.trace(p)
        return r, sum(e[0] == "call" for e in ev)

    def grade(self, p, response, lang):
        got = need(response, "value", lang), need(response, "calls", lang)
        want = self.answer(p)
        if got == want:
            return Grade(True, pick(lang, f"Yes. f({p['n']}) = {want[0]}, after {want[1]} calls.", f"Sahi. f({p['n']}) = {want[0]}, total {want[1]} calls."))
        right = pick(lang, "The return value is right.", "Return value sahi hai.") if got[0] == want[0] else pick(lang, "The number of calls is right.", "Calls ki ginti sahi hai.") if got[1] == want[1] else ""
        fits = []
        if got[1] == want[1] - 1:
            fits.append(Suspect("base_call", pick(lang, "Did you leave out the base case call, or the first call?", "Kya base case wala ya pehla call ginna reh gaya?"),
                                pick(lang, "Every use of f counts, including the first call and each base case.", "f ka har use ginta hai, pehla call aur base case bhi.")))
        if got[0] != want[0] and got[0] == 0 and p["fn"] == "factorial":
            fits.append(Suspect("base_zero", pick(lang, "Did you take f(0) as 0?", "Kya tumne f(0) ko 0 maana?"),
                                pick(lang, "Read the base case line again. Here f(0) returns 1.", "Base case line dobara padho. Yahan f(0) se 1 aata hai.")))
        elif got[0] != want[0] and p["n"] and got[0] == self.answer({**p, "n": p["n"] - 1})[0]:
            fits.append(Suspect("stopped_early", pick(lang, "Did you stop before the first call used its own n?", "Kya pehle call ka apna n use karna reh gaya?"),
                                pick(lang, f"The last thing to finish is f({p['n']}) itself.", f"Sabse aakhir mein f({p['n']}) khud khatam hota hai.")))
        return Grade(False, right, suspects=fits, ask="" if fits else pick(lang, "What does your base case return, and which call receives it?", "Base case kya return karta hai, aur woh value kis call ko milti hai?"))

    def hints(self, p, lang):
        r, calls = self.answer(p)
        return [pick(lang, "Which input stops the calls?", "Kaunsa input calls ko rokta hai?"),
                pick(lang, "Rule: write the calls going down until the base case, then fill in the values coming back up.", "Rule: base case tak calls neeche likho, phir values upar bharo."),
                pick(lang, f"The last line to work out is f({p['n']}) = {self._how(p, p['n'])}." if p["n"] else "f(0) is already the base case.", f"Aakhri line hai f({p['n']}) = {self._how(p, p['n'])}."),
                pick(lang, f"Full solution: f({p['n']}) = {self._how(p, p['n'])} = {r}. There are {calls} calls in total.", f"Poora solution: f({p['n']}) = {self._how(p, p['n'])} = {r}. Total {calls} calls hain.")]

    def fresh(self, rng, first):
        fn = "factorial" if first else rng.choice(list(self.CODE))
        return {"fn": fn, "n": 4 if first else rng.randint(2, 5 if fn == "fibonacci" else 6)}

    def context(self, p, i):
        r, calls = self.answer(p)
        return "Program:\n" + "\n".join(self.CODE[p["fn"]]) + f"\nComputed: f({p['n']}) = {r} with {calls} calls. The learner is looking at: {self.build(p)[i]['alt']}"


class Traversal(Subject):
    id, title, concept = "graph.traversal", "What the queue decides", "Graph traversal"
    objective = "Use the queue or stack to find the next vertex."
    field_name, renderer = "Algorithms", "panels"
    keywords = ("breadth-first", "breadth first", "depth-first", "depth first", "bfs", "dfs", "graph traversal")
    POS = {"A": (40, 90), "B": (130, 35), "C": (130, 145), "D": (230, 35), "E": (230, 145), "F": (320, 90)}
    PAIRS = ("A-B", "A-C", "B-C", "B-D", "C-E", "B-E", "C-D", "D-E", "D-F", "E-F")

    def controls(self, p):
        return [{"name": "method", "label": "Method", "kind": "choice", "options": ["BFS", "DFS"]},
                {"name": "start", "label": "Start", "kind": "choice", "options": list(self.POS)},
                {"name": "edges", "label": "Edges", "kind": "multi", "options": list(self.PAIRS)}]

    def defaults(self): return {"method": "BFS", "start": "A", "edges": ["A-B", "A-C", "B-D", "C-E", "D-F"]}

    def clean(self, raw):
        e = raw.get("edges")
        if not isinstance(e, list) or not e or any(x not in self.PAIRS for x in e):
            raise InputError("Choose at least one edge.")
        return {"method": one_of(raw.get("method"), ("BFS", "DFS"), "the method"), "start": one_of(raw.get("start"), self.POS, "the start"),
                "edges": [x for x in self.PAIRS if x in e]}

    @staticmethod
    def near(p, v):
        return sorted({b if a == v else a for a, b in (e.split("-") for e in p["edges"]) if v in (a, b)})

    def run(self, p):
        """(visit order, waiting list after each visit, parent of each vertex, distance in edges)"""
        s, waits, order = p["start"], [], []
        if p["method"] == "BFS":
            parent, dist, q = {s: None}, {s: 0}, deque([s])
            while q:
                v = q.popleft()
                order.append(v)
                for w in self.near(p, v):
                    if w not in parent:
                        parent[w], dist[w] = v, dist[v] + 1
                        q.append(w)
                waits.append(list(q))
            return order, waits, parent, dist
        parent, st, dist = {s: None}, [(s, None)], {}
        while st:
            v, by = st.pop()
            if v in order:
                continue
            order.append(v)
            parent[v] = by
            st += [(w, v) for w in reversed(self.near(p, v)) if w not in order]
            waits.append([w for w, _ in reversed(st) if w not in order])
        return order, waits, parent, dist

    def build(self, p, lang=EN):
        order, waits, parent, dist = self.run(p)
        bfs, out = p["method"] == "BFS", []
        store = "Queue" if bfs else "Stack"
        for k, v in enumerate(order):
            done, wait = order[:k], waits[k]
            nodes = [{"id": n, "x": x, "y": y, "state": "now" if n == v else "done" if n in done else "wait" if n in wait else ""} for n, (x, y) in self.POS.items()]
            used = {frozenset((n, parent[n])) for n in order[:k + 1] if parent.get(n)}
            panels = [{"type": "graph", "nodes": nodes, "edges": [{"a": e[0], "b": e[2], "used": frozenset((e[0], e[2])) in used} for e in p["edges"]]},
                      {"type": "stack", "title": pick(lang, f"{store}, next to leave first", f"{store}, sabse pehle niklne wala upar"),
                       "items": [{"text": w, "state": "now" if i == 0 else ""} for i, w in enumerate(wait)], "empty": pick(lang, "Empty", "Khaali")},
                      {"type": "stack", "title": pick(lang, "Visited so far", "Ab tak visit hue"), "items": [{"text": " → ".join(order[:k + 1]), "state": ""}]}]
            new = [w for w in wait if w not in (waits[k - 1] if k else [])]
            title = pick(lang, f"Visit {v}", f"{v} visit karo")
            text = pick(lang, (f"{v} leaves the {store.lower()}. " + (f"Its new neighbours {', '.join(new)} go in." if new else "It adds no new neighbour.")) +
                        (f" {v} is {dist[v]} edge{'s' if dist[v] != 1 else ''} from {p['start']}." if bfs else ""),
                        (f"{v} {store.lower()} se nikla. " + (f"Naye neighbours {', '.join(new)} andar gaye." if new else "Koi naya neighbour nahi aaya.")) +
                        (f" {p['start']} se {v} ki doori {dist[v]} edge hai." if bfs else ""))
            deep = pick(lang, "A queue serves the oldest vertex first, so all vertices one edge away are finished before any vertex two edges away. That is why BFS finds the fewest edges in an unweighted graph." if bfs else
                        "A stack serves the newest vertex first, so DFS follows one path as far as it can before turning back. The order says nothing about shortest paths.",
                        "Queue sabse purane vertex ko pehle nikaalti hai, isliye 1 edge door wale vertices 2 edge walon se pehle khatam hote hain. Isi se BFS unweighted graph mein sabse kam edges deta hai." if bfs else
                        "Stack sabse naye vertex ko pehle nikaalta hai, isliye DFS ek raaste par jitna ho sake aage jaata hai. Is order se shortest path pata nahi chalta.")
            pred = {"kind": "text", "answer": v, "prompt": pick(lang, "Which vertex is visited now?", "Ab kaunsa vertex visit hoga?")} if k else None
            out.append(step(f"visit {k + 1}", title, text, f"Visiting {v}. {store}: {', '.join(wait) or 'empty'}. Visited: {', '.join(order[:k + 1])}.", panels, pred, deep=deep)
                       | {"hidden_title": pick(lang, f"Visit number {k + 1}", f"Visit number {k + 1}")})
        return out

    def opening(self, lang):
        return pick(lang, "Traversal order depends on one thing: which waiting vertex leaves first. A queue gives BFS, and a stack gives DFS.",
                    "Traversal order ek hi cheez par depend karta hai: kaunsa waiting vertex pehle nikle. Queue se BFS, stack se DFS.")

    def exam(self, lang):
        return pick(lang, "BFS visits vertices level by level using a queue and gives shortest paths by edge count in an unweighted graph. DFS uses a stack or recursion and goes deep first. Both take O(V + E).",
                    "BFS queue se level by level visit karta hai aur unweighted graph mein sabse kam edges wala path deta hai. DFS stack ya recursion se pehle gehraai mein jaata hai. Dono O(V + E) hain.")

    def question(self, p, lang):
        return {"prompt": pick(lang, f"The graph has edges {', '.join(p['edges'])}. Run {p['method']} from {p['start']}, taking neighbours in alphabetical order. In what order are the vertices visited?",
                               f"Graph ke edges {', '.join(p['edges'])} hain. {p['start']} se {p['method']} chalao, neighbours alphabetical order mein lo. Vertices kis order mein visit honge?"),
                "fields": [{"name": "order", "kind": "text", "label": pick(lang, "Visit order", "Visit order"), "placeholder": "A B C"}]}

    def grade(self, p, response, lang):
        got = [c for c in str(response.get("order") or "").upper() if c.isalpha()]
        if not got:
            raise InputError(pick(lang, "Enter the vertices in order, such as A B C.", "Vertices order mein likho, jaise A B C."))
        want = self.run(p)[0]
        if got == want:
            return Grade(True, pick(lang, f"Yes. The order is {' '.join(want)}.", f"Sahi. Order {' '.join(want)} hai."))
        n = next((i for i, (a, b) in enumerate(zip(got, want)) if a != b), min(len(got), len(want)))
        right = pick(lang, f"The first {n} {'vertex is' if n == 1 else 'vertices are'} right.", f"Pehle {n} vertices sahi hain.") if n else ""
        other = self.run({**p, "method": "DFS" if p["method"] == "BFS" else "BFS"})[0]
        fits = [Suspect("other_method", pick(lang, "Did you go deep along one path first?" if p["method"] == "BFS" else "Did you finish a whole level first?",
                                             "Kya tum pehle ek path par gehraai mein gaye?" if p["method"] == "BFS" else "Kya tumne pehle poora level khatam kiya?"),
                        pick(lang, "BFS uses a queue: the vertex that has waited longest goes next." if p["method"] == "BFS" else "DFS uses a stack: the newest waiting vertex goes next.",
                             "BFS mein queue hoti hai: jo sabse zyada der se wait kar raha hai woh pehle." if p["method"] == "BFS" else "DFS mein stack hota hai: sabse naya vertex pehle."))] if got == other else []
        change = pick(lang, "Each vertex is visited once.", "Har vertex ek hi baar visit hota hai.") if len(set(got)) < len(got) else ""
        return Grade(False, right, change, suspects=fits, ask="" if fits or change else pick(lang, f"After {got[n - 1] if n else p['start']}, what is waiting, and which one leaves first?",
                                                                                          f"{got[n - 1] if n else p['start']} ke baad kaun wait kar raha hai, aur pehle kaun niklega?"))

    def hints(self, p, lang):
        order, waits, *_ = self.run(p)
        store = "queue" if p["method"] == "BFS" else "stack"
        return [pick(lang, f"Which vertices are next to {p['start']}?", f"{p['start']} ke paas kaunse vertices hain?"),
                pick(lang, f"Rule: {p['method']} keeps a {store}. Write it down after every visit.", f"Rule: {p['method']} mein {store} hota hai. Har visit ke baad use likho."),
                pick(lang, f"After visiting {p['start']}, the {store} holds {', '.join(waits[0]) or 'nothing'}, with the next to leave first.", f"{p['start']} ke baad {store} mein {', '.join(waits[0]) or 'kuch nahi'} hai, pehla niklne wala pehle."),
                pick(lang, f"Full solution: {' '.join(order)}. The {store} after each visit is " + "; ".join(",".join(w) or "empty" for w in waits) + ".",
                     f"Poora solution: {' '.join(order)}. Har visit ke baad {store}: " + "; ".join(",".join(w) or "khaali" for w in waits) + ".")]

    def fresh(self, rng, first):
        if first:
            return {"method": "BFS", "start": "A", "edges": ["A-B", "A-C", "B-D", "B-E", "C-E", "E-F"]}
        while True:
            p = self.clean({"method": rng.choice(["BFS", "DFS"]), "start": rng.choice("ABCDEF"), "edges": rng.sample(self.PAIRS, rng.randint(5, 7))})
            a, b = self.run(p)[0], self.run({**p, "method": "DFS" if p["method"] == "BFS" else "BFS"})[0]
            if len(a) >= 5 and a != b:  # the two methods must be distinguishable
                return p

    def context(self, p, i):
        order, _, _, dist = self.run(p)
        return (f"Undirected graph with edges {', '.join(p['edges'])}. {p['method']} from {p['start']}, neighbours in alphabetical order, visits {' '.join(order)}."
                f"{' Distances in edges: ' + str(dist) + '.' if dist else ''} The learner is looking at: {self.build(p)[i]['alt']}")


class Pipeline(Subject):
    id, title, concept = "cpu.pipeline", "Where a pipeline has to wait", "CPU pipelines"
    objective = "Find the stalls and count the cycles."
    field_name, renderer = "Computer architecture", "panels"
    keywords = ("pipeline", "data hazard", "forwarding", "stall cycle")
    KINDS = {"independent": "needs nothing", "after add": "uses the add before it", "after load": "uses the load before it"}
    STAGES = ("IF", "ID", "EX", "MEM", "WB")

    def controls(self, p):
        return [{"name": "forwarding", "label": "Forwarding", "kind": "choice", "options": ["on", "off"]},
                {"name": "count", "label": "Instructions", "kind": "number", "min": 1, "max": 6, "step": 1},
                *({"name": f"i{k}", "label": f"I{k}", "kind": "choice", "options": list(self.KINDS)} for k in range(2, p["count"] + 1))]

    def defaults(self): return self.clean({"forwarding": "off", "count": 4, "i2": "after add", "i3": "independent", "i4": "independent"})

    def clean(self, raw):
        n = whole(raw.get("count"), "The number of instructions", 1, 6)
        return {"forwarding": one_of(raw.get("forwarding"), ("on", "off"), "forwarding"), "count": n,
                **{f"i{k}": one_of(raw.get(f"i{k}") or "independent", self.KINDS, f"I{k}") for k in range(2, n + 1)}}

    @staticmethod
    def stall(p, k):
        d = p.get(f"i{k}", "independent")
        return 0 if d == "independent" else 2 if p["forwarding"] == "off" else int(d == "after load")

    def schedule(self, p):
        """For each instruction, the cycle of every stage plus the cycles it waits in."""
        rows, prev_id = [], 1
        for k in range(1, p["count"] + 1):
            fetch, wait = prev_id, self.stall(p, k)
            decode = fetch + 1 + wait
            rows.append({"IF": fetch, "wait": list(range(fetch + 1, decode)), "ID": decode, "EX": decode + 1, "MEM": decode + 2, "WB": decode + 3})
            prev_id = decode
        return rows

    def build(self, p, lang=EN):
        rows, out = self.schedule(p), []
        last = rows[-1]["WB"]
        for k in range(1, p["count"] + 1):
            body = []
            for i, r in enumerate(rows, 1):
                at = {r[s]: s for s in self.STAGES} | {c: "wait" for c in r["wait"]}
                body.append({"head": f"I{i}", "cells": [at.get(c, "") if i <= k else "" for c in range(1, last + 1)],
                             "marks": [("skip" if at.get(c) == "wait" else "now" if i == k else "") if c in at and i <= k else "" for c in range(1, last + 1)]})
            d, w, r = p.get(f"i{k}", "independent"), self.stall(p, k), rows[k - 1]
            why = pick(lang, "It needs no earlier result, so it follows one cycle behind." if d == "independent" and k > 1 else "It enters an empty pipeline." if k == 1 else
                       f"It {self.KINDS[d]}. " + (f"The value is not ready, so it waits {w} cycle{'s' if w != 1 else ''} before ID." if w else "Forwarding passes the value straight to EX, so it does not wait."),
                       "Ise pehle ka koi result nahi chahiye, isliye ek cycle peeche chalta hai." if d == "independent" and k > 1 else "Pipeline khaali hai." if k == 1 else
                       f"Ise I{k-1} ka result chahiye. " + (f"Value ready nahi hai, isliye ID se pehle {w} cycle wait." if w else "Forwarding value seedha EX ko deta hai, wait nahi."))
            text = why + pick(lang, f" I{k} finishes in cycle {r['WB']}.", f" I{k} cycle {r['WB']} mein khatam hota hai.")
            deep = pick(lang, "Model used here: five stages, registers written in the first half of WB and read in the second half of ID, and dependencies only on the instruction just before. "
                              f"Total cycles = 5 + ({p['count']} − 1) + stalls = {last}.",
                        f"Yahan ka model: 5 stages, WB ke pehle half mein write aur ID ke doosre half mein read, dependency sirf theek pehle wale instruction par. Total = 5 + ({p['count']} − 1) + stalls = {last}.")
            out.append(step(f"I{k}", pick(lang, f"Add instruction {k}", f"Instruction {k} jodo"), text, f"I{k}: {', '.join(f'{s} in cycle {r[s]}' for s in self.STAGES)}; waits {w}.",
                            [{"type": "table", "caption": pick(lang, "Stage of each instruction in each clock cycle", "Har clock cycle mein instruction ka stage"), "corner": pick(lang, "Cycle", "Cycle"),
                              "columns": [str(c) for c in range(1, last + 1)], "rows": body}],
                            None if k == 1 else ask_number(r["WB"], pick(lang, f"In which cycle does I{k} finish?", f"I{k} kis cycle mein khatam hoga?")), deep=deep))
        return out

    def opening(self, lang):
        return pick(lang, "A pipeline starts a new instruction every cycle, unless one needs a value that is not ready.",
                    "Pipeline har cycle mein naya instruction shuru karti hai, jab tak kisi ko aisi value na chahiye jo ready nahi hai.")

    def exam(self, lang):
        return pick(lang, "An ideal k-stage pipeline finishes n instructions in k + n − 1 cycles. Data hazards add stall cycles. Forwarding removes most of them, but a load followed at once by its use still costs one stall.",
                    "Ideal k-stage pipeline n instructions ko k + n − 1 cycles mein karti hai. Data hazards stall cycles jodte hain. Forwarding zyadatar hata deta hai, par load ke turant baad use par 1 stall rehta hai.")

    def question(self, p, lang):
        its = "; ".join(f"I{k} {self.KINDS[p[f'i{k}']]}" for k in range(2, p["count"] + 1))
        return {"prompt": pick(lang, f"A 5-stage pipeline runs {p['count']} instructions with forwarding {p['forwarding']}. {its}. How many cycles does it take in total?",
                               f"5-stage pipeline {p['count']} instructions chalati hai, forwarding {p['forwarding']} hai. {its}. Total kitne cycles lagenge?"),
                "fields": [{"name": "cycles", "kind": "number", "label": pick(lang, "Total cycles", "Total cycles")}]}

    def grade(self, p, response, lang):
        got, n = need(response, "cycles", lang), p["count"]
        stalls = [self.stall(p, k) for k in range(2, n + 1)]
        want = 5 + n - 1 + sum(stalls)
        if got == want:
            return Grade(True, pick(lang, f"Yes. 5 + {n - 1} + {sum(stalls)} stalls = {want}.", f"Sahi. 5 + {n - 1} + {sum(stalls)} stalls = {want}."))
        other = 4 + n + sum(self.stall({**p, "forwarding": "on" if p["forwarding"] == "off" else "off"}, k) for k in range(2, n + 1))
        fits = []
        if got == 5 * n:
            fits.append(Suspect("no_overlap", pick(lang, "Did you let each instruction finish before the next one started?", "Kya ek instruction khatam hone ke baad doosra shuru kiya?"),
                                pick(lang, "Instructions overlap. After the first, each normally adds one cycle.", "Instructions overlap karte hain. Pehle ke baad har ek aam taur par 1 cycle jodta hai.")))
        if got == n + 4 != want:
            fits.append(Suspect("no_stalls", pick(lang, "Did you count no waiting at all?", "Kya tumne koi wait nahi gina?"),
                                pick(lang, "Check each instruction that uses the one before it. Is the value ready in time?", "Jo instruction pehle wale ko use karta hai use dekho. Value time par ready hai?")))
        elif got == other != want:
            fits.append(Suspect("forwarding", pick(lang, "Did you count stalls as if forwarding were the other way?", "Kya tumne forwarding ulta maankar stalls gine?"),
                                pick(lang, f"Forwarding is {p['forwarding']} here. " + ("Only a use right after a load waits, for 1 cycle." if p["forwarding"] == "on" else "Every use of the instruction before waits 2 cycles."),
                                     f"Yahan forwarding {p['forwarding']} hai. " + ("Sirf load ke turant baad 1 cycle wait hota hai." if p["forwarding"] == "on" else "Pehle wale instruction ka har use 2 cycle wait karta hai."))))
        return Grade(False, suspects=fits, ask="" if fits else pick(lang, "How many cycles does each instruction wait? List them one by one.", "Har instruction kitne cycles wait karta hai? Ek-ek karke likho."))

    def hints(self, p, lang):
        n = p["count"]
        stalls = [self.stall(p, k) for k in range(2, n + 1)]
        return [pick(lang, "Which instructions need a value from the one just before them?", "Kaunse instructions ko theek pehle wale ki value chahiye?"),
                pick(lang, "Rule: total = 5 + (n − 1) + stalls. Without forwarding, using the previous result costs 2 stalls. With it, only a use right after a load costs 1.",
                     "Rule: total = 5 + (n − 1) + stalls. Forwarding na ho toh pichhle result ka use 2 stalls leta hai. Ho toh sirf load ke baad 1."),
                pick(lang, f"Without any waiting this takes 5 + {n - 1} = {n + 4} cycles. Now add the stalls.", f"Bina wait ke 5 + {n - 1} = {n + 4} cycles. Ab stalls jodo."),
                pick(lang, "Full solution: stalls are ", "Poora solution: stalls hain ") + ", ".join(f"I{k + 2}: {s}" for k, s in enumerate(stalls)) + f". 5 + {n - 1} + {sum(stalls)} = {n + 4 + sum(stalls)}."]

    def fresh(self, rng, first):
        if first:
            return self.clean({"forwarding": "off", "count": 3, "i2": "after add", "i3": "after add"})
        while True:
            n = rng.randint(3, 6)
            p = self.clean({"forwarding": rng.choice(["on", "off"]), "count": n, **{f"i{k}": rng.choice(list(self.KINDS)) for k in range(2, n + 1)}})
            if sum(self.stall(p, k) for k in range(2, n + 1)) and 5 * n != n + 4 + sum(self.stall(p, k) for k in range(2, n + 1)):
                return p

    def context(self, p, i):
        rows = self.schedule(p)
        its = "; ".join(f"I{k} {self.KINDS[p[f'i{k}']]}" for k in range(2, p["count"] + 1))
        return (f"Classic 5-stage pipeline, forwarding {p['forwarding']}, {p['count']} instructions. {its}. Registers are written in the first half of WB and read in the second half of ID.\n"
                f"Computed schedule: {rows}. Total cycles {rows[-1]['WB']}. The learner is looking at I{i + 1}.")


class Joins(Subject):
    id, title, concept = "db.joins", "Which rows survive a join", "Database joins"
    objective = "Predict the rows an inner join and a left join return."
    field_name, renderer = "Databases", "panels"
    keywords = ("inner join", "left join", "sql join", "database join", "outer join")
    NAMES = {1: "Asha", 2: "Bilal", 3: "Chen", 4: "Divya", 5: "Esha"}
    SUBJ = ("Maths", "Physics", "DBMS", "OS", "Networks")

    def controls(self, p):
        return [{"name": "kind", "label": "Join", "kind": "choice", "options": ["inner", "left"]},
                {"name": "left", "label": "Student ids", "kind": "text", "hint": "Up to 5 different ids from 1 to 5"},
                {"name": "right", "label": "Ids in marks", "kind": "text", "hint": "Up to 5 ids from 1 to 5, repeats allowed"}]

    def defaults(self): return {"kind": "inner", "left": "1, 2, 3", "right": "1, 1, 3"}

    def clean(self, raw):
        def ids(v, name, unique):
            xs = [x for x in str(v or "").replace(",", " ").split() if x]
            if not xs or len(xs) > 5 or any(x not in "12345" or len(x) > 1 for x in xs) or (unique and len(set(xs)) < len(xs)):
                raise InputError(f"{name}: use up to 5 numbers from 1 to 5" + (", each once." if unique else "."))
            return ", ".join(xs)
        return {"kind": one_of(raw.get("kind"), ("inner", "left"), "the join"), "left": ids(raw.get("left"), "Student ids", True), "right": ids(raw.get("right"), "Ids in marks", False)}

    @staticmethod
    def ids(p): return [int(x) for x in p["left"].split(", ")], [int(x) for x in p["right"].split(", ")]

    def rows(self, p, upto=None):
        left, right = self.ids(p)
        out = []
        for i in left[:upto]:
            hit = [j for j, r in enumerate(right) if r == i]
            out += [(self.NAMES[i], self.SUBJ[j]) for j in hit] or ([(self.NAMES[i], "NULL")] if p["kind"] == "left" else [])
        return out

    def build(self, p, lang=EN):
        left, right = self.ids(p)
        out = []
        for k, i in enumerate(left):
            hit = [j for j, r in enumerate(right) if r == i]
            made, before = self.rows(p, k + 1), len(self.rows(p, k))
            t = [{"type": "table", "caption": "students", "corner": "", "columns": ["id", "name"],
                  "rows": [{"head": "", "cells": [str(x), self.NAMES[x]], "marks": ["now", "now"] if a == k else ["", ""]} for a, x in enumerate(left)]},
                 {"type": "table", "caption": "marks", "corner": "", "columns": ["sid", "subject"],
                  "rows": [{"head": "", "cells": [str(x), self.SUBJ[b]], "marks": ["take", "take"] if b in hit else ["", ""]} for b, x in enumerate(right)]},
                 {"type": "table", "caption": pick(lang, "Result so far", "Ab tak ka result"), "corner": "", "columns": ["name", "subject"],
                  "rows": [{"head": "", "cells": list(r), "marks": ["now", "now"] if n >= before else ["", ""]} for n, r in enumerate(made)]}]
            name, n = self.NAMES[i], len(hit)
            text = pick(lang, f"id {i} matches {n} row{'s' if n != 1 else ''} in marks. " + (f"Each match becomes one result row, so {name} appears {n} time{'s' if n != 1 else ''}." if n else
                        f"A left join keeps {name} once, with NULL for the missing subject." if p["kind"] == "left" else f"An inner join drops {name}."),
                        f"id {i} marks ki {n} row se match hota hai. " + (f"Har match ek result row banata hai, isliye {name} {n} baar aata hai." if n else
                        f"Left join {name} ko ek baar rakhta hai, subject NULL." if p["kind"] == "left" else f"Inner join {name} ko hata deta hai."))
            deep = pick(lang, f"SELECT name, subject FROM students {p['kind'].upper()} JOIN marks ON students.id = marks.sid. Rows of marks whose sid has no student never appear in either of these joins.",
                        f"SELECT name, subject FROM students {p['kind'].upper()} JOIN marks ON students.id = marks.sid. marks ki jin rows ka student nahi hai, woh in dono joins mein nahi aati.")
            out.append(step(f"row {k + 1}", pick(lang, f"Match {name}, id {i}", f"{name}, id {i} match karo"), text, f"{name} (id {i}) matches {n} rows. Result has {len(made)} rows.", t,
                            None if k == 0 else ask_number(len(made) - before, pick(lang, f"How many result rows does {name} produce?", f"{name} se kitni result rows banengi?")), deep=deep))
        return out

    def opening(self, lang):
        return pick(lang, "A join takes each row on the left and looks for every matching row on the right. One match gives one result row.",
                    "Join left ki har row leta hai aur right mein har matching row dhoondta hai. Ek match se ek result row banti hai.")

    def exam(self, lang):
        return pick(lang, "An inner join returns only pairs of rows that satisfy the join condition. A left join also returns every unmatched left row once, with NULL in the right-hand columns.",
                    "Inner join sirf woh row pairs deta hai jo condition poori karte hain. Left join har unmatched left row bhi ek baar deta hai, right columns mein NULL ke saath.")

    def question(self, p, lang):
        return {"prompt": pick(lang, f"students has ids {p['left']}. marks has sid values {p['right']}. They are joined on id = sid. How many rows does each join return?",
                               f"students mein ids {p['left']} hain. marks mein sid {p['right']} hain. Join id = sid par hai. Har join kitni rows dega?"),
                "fields": [{"name": "inner", "kind": "number", "label": "INNER JOIN rows"}, {"name": "left", "kind": "number", "label": "LEFT JOIN rows"}]}

    def counts(self, p): return len(self.rows({**p, "kind": "inner"})), len(self.rows({**p, "kind": "left"}))

    def grade(self, p, response, lang):
        got, want = (need(response, "inner", lang), need(response, "left", lang)), self.counts(p)
        left, right = self.ids(p)
        lone = want[1] - want[0]
        if got == want:
            return Grade(True, pick(lang, f"Yes. {want[0]} matches, and the left join adds {lone} unmatched student{'s' if lone != 1 else ''}.", f"Sahi. {want[0]} matches, aur left join {lone} unmatched student jodta hai."))
        right_part = pick(lang, "The inner join count is right.", "Inner join ki ginti sahi hai.") if got[0] == want[0] else pick(lang, "The left join count is right.", "Left join ki ginti sahi hai.") if got[1] == want[1] else ""
        fits = []
        distinct = len(set(left) & set(right))
        if got[0] == distinct != want[0]:
            fits.append(Suspect("one_match", pick(lang, "Did you count each student at most once?", "Kya tumne har student ko ek hi baar gina?"),
                                pick(lang, "Every matching row in marks makes its own result row.", "marks ki har matching row apni result row banati hai.")))
        if got[1] == len(left) != want[1]:
            fits.append(Suspect("left_size", pick(lang, "Did you assume a left join returns as many rows as the left table?", "Kya tumne maana ki left join mein left table jitni rows hoti hain?"),
                                pick(lang, "Unmatched students add one row each, but a student with two matches adds two.", "Unmatched student ek row deta hai, par do match wala student do rows deta hai.")))
        if got == want[::-1]:
            fits.append(Suspect("swapped", pick(lang, "Did you mix up the two joins?", "Kya dono joins ulte ho gaye?"), pick(lang, "The left join is the one that keeps unmatched students.", "Left join unmatched students ko rakhta hai.")))
        return Grade(False, right_part, suspects=fits, ask="" if fits else pick(lang, "Which student ids have no row in marks?", "Kaunse student ids ki marks mein koi row nahi hai?"))

    def hints(self, p, lang):
        left, right = self.ids(p)
        per = ", ".join(f"id {i}: {right.count(i)}" for i in left)
        a, b = self.counts(p)
        return [pick(lang, "For the first student, how many rows in marks have the same id?", "Pehle student ke liye marks mein same id ki kitni rows hain?"),
                pick(lang, "Rule: add the matches for every student. The left join then adds one row for each student with no match.", "Rule: har student ke matches jodo. Left join mein bina match wale har student ki ek row aur."),
                pick(lang, f"Matches for id {left[0]}: {right.count(left[0])}. Continue with the others.", f"id {left[0]} ke matches: {right.count(left[0])}. Baaki bhi karo."),
                pick(lang, f"Full solution: matches are {per}. Inner join: {a} rows. Left join: {b} rows.", f"Poora solution: matches {per}. Inner join: {a} rows. Left join: {b} rows.")]

    def fresh(self, rng, first):
        if first:
            return {"kind": "inner", "left": "1, 2, 4", "right": "2, 2, 5"}
        while True:
            p = self.clean({"kind": "inner", "left": " ".join(map(str, sorted(rng.sample(range(1, 6), rng.randint(3, 4))))), "right": " ".join(str(rng.randint(1, 5)) for _ in range(rng.randint(3, 5)))})
            left, right = self.ids(p)
            a, b = self.counts(p)
            if a != b and a and len(set(left) & set(right)) != a and b != len(left):
                return p

    def context(self, p, i):
        a, b = self.counts(p)
        return (f"students ids {p['left']}; marks sid values {p['right']}; join on id = sid. The learner views a {p['kind']} join. Computed rows: {self.rows(p)}. "
                f"Inner join gives {a} rows, left join {b}. The learner is looking at: {self.build(p)[i]['alt']}")


class Descent(Subject):
    id, title, concept = "ml.descent", "Step size decides everything", "Gradient descent"
    objective = "Work out the next step and say whether it helps."
    field_name, renderer = "Machine learning", "panels"
    keywords = ("gradient descent", "learning rate")
    STEPS = 6

    def controls(self, p):
        return [{"name": "x0", "label": "Start x", "kind": "number", "min": -5, "max": 5, "step": 0.5},
                {"name": "lr", "label": "Learning rate", "kind": "range", "min": 0, "max": 1.2, "step": 0.05},
                {"name": "c", "label": "Minimum at", "kind": "number", "min": -3, "max": 3, "step": 1}]

    def defaults(self): return {"x0": 4.0, "lr": 0.1, "c": 0}

    def clean(self, raw):
        x, lr = number_or_none(raw.get("x0")), number_or_none(raw.get("lr"))
        if x is None or abs(x) > 5 or x * 2 != int(x * 2):
            raise InputError("The start must be a multiple of 0.5 between -5 and 5.")
        if lr is None or not 0 <= lr <= 1.2:
            raise InputError("The learning rate must be between 0 and 1.2.")
        return {"x0": x + 0.0, "lr": round(lr, 2), "c": whole(raw.get("c"), "The minimum", -3, 3)}

    def path(self, p):
        xs = [p["x0"]]
        for _ in range(self.STEPS):
            xs.append(round(xs[-1] - p["lr"] * 2 * (xs[-1] - p["c"]), 6) + 0.0)
        return xs

    @staticmethod
    def f_text(c): return "x²" if not c else f"(x − {c})²" if c > 0 else f"(x + {-c})²"

    def verdict(self, p, lang):
        r = abs(1 - 2 * p["lr"])
        if p["x0"] == p["c"]:
            return pick(lang, "The start is already the minimum, so the gradient is 0 and nothing moves.", "Start hi minimum hai, gradient 0 hai, isliye kuch nahi hilta.")
        if not p["lr"]:
            return pick(lang, "A learning rate of 0 never moves.", "Learning rate 0 ho toh kabhi nahi hilta.")
        if r == 0:
            return pick(lang, "At 0.5 this curve is solved in one step. Real problems are rarely this neat.", "0.5 par yeh curve ek step mein solve ho jaata hai. Asli problems itne seedhe nahi hote.")
        if r < 1:
            return pick(lang, f"Each step multiplies the distance to the minimum by {fmt(r)}, so it closes in" + (", jumping from side to side." if p["lr"] > .5 else "."),
                        f"Har step minimum ki doori ko {fmt(r)} se multiply karta hai, isliye paas aata hai" + (", dono taraf jump karte hue." if p["lr"] > .5 else "."))
        return pick(lang, "The distance never shrinks. It jumps between two points for ever." if abs(r - 1) < 1e-9 else f"Each step multiplies the distance by {fmt(r)}, so it overshoots further every time.",
                    "Doori kam nahi hoti. Do points ke beech jump karta rehta hai." if abs(r - 1) < 1e-9 else f"Har step doori ko {fmt(r)} se multiply karta hai, isliye har baar aur door jaata hai.")

    def build(self, p, lang=EN):
        xs, c, out = self.path(p), p["c"], []
        for k, x in enumerate(xs):
            panels = [{"type": "curve", "c": c, "points": xs[:k + 1], "label": f"f(x) = {self.f_text(c)}"},
                      {"type": "table", "caption": pick(lang, "The same steps as numbers", "Wahi steps numbers mein"), "corner": "step", "columns": ["x", "gradient", "f(x)"],
                       "rows": [{"head": str(i), "cells": [fmt(v), fmt(round(2 * (v - c), 4)), fmt(round((v - c) ** 2, 4))], "marks": ["now" if i == k else ""] * 3} for i, v in enumerate(xs[:k + 1])]}]
            if k == 0:
                text = pick(lang, f"Start at x = {fmt(x)}. The slope there is 2 × ({fmt(x)} − {c}) = {fmt(2 * (x - c))}.", f"x = {fmt(x)} se shuru. Wahan slope 2 × ({fmt(x)} − {c}) = {fmt(2 * (x - c))} hai.")
                out.append(step("start", pick(lang, "Read the slope", "Slope dekho"), text, text, panels, deep=self.verdict(p, lang)))
                continue
            o = xs[k - 1]
            text = f"x = {fmt(o)} − {fmt(p['lr'])} × {fmt(round(2 * (o - c), 4))} = {fmt(x)}. "
            near = abs(x - c) < abs(o - c)
            text += pick(lang, "This is the minimum." if x == c else "It is closer to the minimum." if near else "It is no closer to the minimum.",
                         "Yahi minimum hai." if x == c else "Minimum ke paas aaya." if near else "Minimum ke paas nahi aaya.")
            out.append(step(f"step {k}", pick(lang, f"Step {k}: move against the slope", f"Step {k}: slope ke ulta chalo"), text, f"Step {k}: x is {fmt(x)}.", panels,
                            ask_number(round(x, 4), pick(lang, "What is the next x? Four decimals are enough.", "Agla x kya hai? Chaar decimal kaafi hain.")), deep=self.verdict(p, lang)))
        return out

    def opening(self, lang):
        return pick(lang, "Gradient descent steps against the slope. The learning rate decides whether the steps settle, crawl or fly apart.",
                    "Gradient descent slope ke ulta chalta hai. Learning rate decide karta hai ki steps settle honge, dheere chalenge ya door bhaagenge.")

    def exam(self, lang):
        return pick(lang, "Gradient descent minimises a function by repeating x ← x − η f′(x), where η is the learning rate. A small η converges slowly, and an η that is too large overshoots and can diverge.",
                    "Gradient descent x ← x − η f′(x) baar-baar karke function minimise karta hai, η learning rate hai. Chhota η dheere converge karta hai, bahut bada η overshoot karke diverge ho sakta hai.")

    def question(self, p, lang):
        return {"prompt": pick(lang, f"f(x) = {self.f_text(p['c'])}, starting at x = {fmt(p['x0'])} with learning rate {fmt(p['lr'])}. What is x after one step, and after two steps?",
                               f"f(x) = {self.f_text(p['c'])}, start x = {fmt(p['x0'])}, learning rate {fmt(p['lr'])}. Ek step ke baad x kya hai, aur do steps ke baad?"),
                "fields": [{"name": "one", "kind": "number", "label": pick(lang, "x after one step", "Ek step ke baad x")}, {"name": "two", "kind": "number", "label": pick(lang, "x after two steps", "Do steps ke baad x")}]}

    def grade(self, p, response, lang):
        got, xs = (need(response, "one", lang), need(response, "two", lang)), self.path(p)
        near = lambda a, b: abs(a - b) <= 0.0051  # noqa: E731  answers rounded to two decimals are fine
        if near(got[0], xs[1]) and near(got[1], xs[2]):
            return Grade(True, pick(lang, f"Yes, {fmt(xs[1])} and then {fmt(xs[2])}. ", f"Sahi, {fmt(xs[1])} phir {fmt(xs[2])}. ") + self.verdict(p, lang))
        if near(got[0], xs[1]):
            return Grade(False, pick(lang, "The first step is right.", "Pehla step sahi hai."), ask=pick(lang, "Which x did you use for the slope in the second step?", "Doosre step mein slope ke liye kaunsa x use kiya?"))
        x, c, lr = p["x0"], p["c"], p["lr"]
        fits = []
        for sid, wrong, en, hi, say, say_hi in (
                ("uphill", x + lr * 2 * (x - c), "Did you add the step instead of subtracting it?", "Kya step ghatane ki jagah joda?", "Subtract the slope, because it points uphill.", "Slope ko ghatao, kyunki woh upar ki taraf hota hai."),
                ("no_two", x - lr * (x - c), "Did you use x as the slope, without the 2?", "Kya slope mein 2 lagana reh gaya?", "The derivative of a square brings down a 2.", "Square ke derivative mein 2 aata hai."),
                ("no_rate", x - 2 * (x - c), "Did you leave out the learning rate?", "Kya learning rate lagana reh gaya?", "Multiply the slope by the learning rate before you subtract.", "Ghatane se pehle slope ko learning rate se multiply karo.")):
            if near(got[0], wrong):
                fits.append(Suspect(sid, pick(lang, en, hi), pick(lang, say, say_hi)))
        return Grade(False, suspects=fits, ask="" if fits else pick(lang, f"What slope did you get at x = {fmt(x)}?", f"x = {fmt(x)} par slope kitna nikla?"))

    def hints(self, p, lang):
        xs, c = self.path(p), p["c"]
        g = fmt(2 * (xs[0] - c))
        return [pick(lang, f"Is the curve going up or down at x = {fmt(xs[0])}?", f"x = {fmt(xs[0])} par curve upar jaa raha hai ya neeche?"),
                pick(lang, "Rule: new x = x − learning rate × slope, and the slope here is 2(x − minimum).", "Rule: naya x = x − learning rate × slope, yahan slope 2(x − minimum) hai."),
                pick(lang, f"The first slope is {g}. Multiply it by {fmt(p['lr'])} and subtract.", f"Pehla slope {g} hai. {fmt(p['lr'])} se multiply karke ghatao."),
                pick(lang, "Full solution: ", "Poora solution: ") + f"{fmt(xs[0])} − {fmt(p['lr'])} × {g} = {fmt(xs[1])}; {fmt(xs[1])} − {fmt(p['lr'])} × {fmt(round(2 * (xs[1] - c), 4))} = {fmt(xs[2])}."]

    def fresh(self, rng, first):
        if first:
            return {"x0": 3.0, "lr": 0.25, "c": 1}
        while True:
            p = {"x0": float(rng.randint(-5, 5)), "lr": rng.choice([0.1, 0.2, 0.25, 0.4, 0.75, 1.0]), "c": rng.randint(-3, 3)}
            if abs(p["x0"] - p["c"]) >= 2:
                return p

    def context(self, p, i):
        xs = self.path(p)
        return (f"f(x) = {self.f_text(p['c'])}, gradient 2(x - {p['c']}), learning rate {p['lr']}. Computed x values: {[float(fmt(x)) for x in xs]}. {self.verdict(p, EN)} "
                f"The learner is looking at step {i}, where x = {fmt(xs[i])}.")
