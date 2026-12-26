"""Python object references: the fixed three-statement program is performed on real lists, and the picture is read off
the resulting object identities. No learner code runs here."""
from __future__ import annotations

import ast
import copy

from .base import EN, Grade, InputError, Subject, Suspect, pick, whole

MAKE = {"alias": ("a", lambda a: a), "shallow": ("a.copy()", lambda a: a.copy()),
        "deep": ("copy.deepcopy(a)", copy.deepcopy)}


class References(Subject):
    id = "py.references"
    title = "Two names, one inner list"
    concept = "Python copies and shared objects"
    objective = "Predict which list changes after a copy."
    field_name = "Python"
    keywords = ("shallow copy", "deep copy", "copy list python", "changing b changed a", "a.copy()", "list aliasing",
                "python reference", "mutation")
    renderer = "object-graph"

    def defaults(self):
        return {"a": [[0], [1]], "copy": "shallow", "op": "append", "index": 0, "value": 9}

    def clean(self, raw):
        a = raw.get("a")
        if not isinstance(a, list) or not 1 <= len(a) <= 4:
            raise InputError("Use between 1 and 4 inner lists.")
        rows = []
        for r in a:
            if not isinstance(r, list) or len(r) > 4:
                raise InputError("Each inner list can hold up to 4 numbers.")
            rows.append([whole(x, "Each number", -99, 99) for x in r])
        if raw.get("copy") not in MAKE or raw.get("op") not in ("append", "assign"):
            raise InputError("Choose one of the listed options.")
        return {"a": rows, "copy": raw["copy"], "op": raw["op"],
                "index": whole(raw.get("index"), "Position", 0, len(rows) - 1), "value": whole(raw.get("value"), "New number", -99, 99)}

    def code(self, p) -> list[str]:
        i, v = p["index"], p["value"]
        return [*(["import copy"] if p["copy"] == "deep" else []), f"a = {p['a']}", f"b = {MAKE[p['copy']][0]}",
                f"b[{i}].append({v})" if p["op"] == "append" else f"b[{i}] = [{v}]"]

    def run(self, p):
        """Snapshots after each statement: (a, b) plus an identity graph."""
        a = [list(r) for r in p["a"]]
        ids: dict[int, str] = {}
        keep = [a]

        def label(obj, kind):
            if id(obj) not in ids:
                keep.append(obj)  # an id stays unique only while the object is alive
                ids[id(obj)] = f"{kind}{sum(1 for x in ids.values() if x.startswith(kind)) + 1}"
            return ids[id(obj)]

        def snap(names):
            outers = {}
            inner = {}
            for obj in names.values():
                slots = []
                for r in obj:
                    k = label(r, "inner")
                    inner[k] = list(r)
                    slots.append(k)
                outers[label(obj, "outer")] = slots
            return {"names": {n: label(o, "outer") for n, o in names.items()}, "outer": outers, "inner": inner}

        shots = [snap({"a": a})]
        b = MAKE[p["copy"]][1](a)
        shots.append(snap({"a": a, "b": b}))
        if p["op"] == "append":
            b[p["index"]].append(p["value"])
        else:
            b[p["index"]] = [p["value"]]
        shots.append(snap({"a": a, "b": b}))
        return a, b, shots

    def build(self, p, lang=EN):
        a, b, shots = self.run(p)
        i, code = p["index"], self.code(p)
        off = 1 if p["copy"] == "deep" else 0
        shared = [k for k, slots in enumerate(zip(*[shots[1]["outer"][shots[1]["names"][n]] for n in "ab"])) if slots[0] == slots[1]]
        t1 = pick(lang, f"a is one outer list. Its {len(p['a'])} slots point to inner lists; they do not hold the numbers themselves.",
                  f"a ek outer list hai. Uske {len(p['a'])} slots inner lists ko point karte hain, numbers khud slot mein nahi hain.")
        t2 = {"alias": pick(lang, "b = a copies nothing. Both names point to the same outer list.",
                            "b = a se kuch copy nahi hota. Dono names ek hi outer list ko point karte hain."),
              "shallow": pick(lang, "a.copy() makes a new outer list, but its slots point to the same inner lists.",
                              "a.copy() nayi outer list banata hai, par slots unhi inner lists ko point karte hain."),
              "deep": pick(lang, "copy.deepcopy(a) copies the outer list and every inner list, so nothing is shared.",
                           "copy.deepcopy(a) outer aur saari inner lists copy karta hai, isliye kuch bhi shared nahi hai.")}[p["copy"]]
        changed = a != p["a"]
        if p["op"] == "append":
            t3 = pick(lang, f"append changes the inner list itself. a[{i}] is now {a[i]}"
                            + (" because a and b share that inner list." if changed else " because b has its own inner list."),
                      f"append us inner list ko hi badal deta hai. Ab a[{i}] = {a[i]}"
                      + (", kyunki a aur b wahi inner list share karte hain." if changed else ", kyunki b ki apni inner list hai."))
        else:
            t3 = pick(lang, f"b[{i}] = [{p['value']}] points one slot of b at a new list. The old inner list is untouched, "
                            + (f"but a and b are the same outer list, so a[{i}] is {a[i]}." if p["copy"] == "alias" else f"so a[{i}] is still {a[i]}."),
                      f"b[{i}] = [{p['value']}] b ke ek slot ko nayi list par point karta hai. Purani inner list waisi hi hai, "
                      + (f"par a aur b ek hi outer list hain, isliye a[{i}] = {a[i]}." if p["copy"] == "alias" else f"isliye a[{i}] abhi bhi {a[i]} hai."))
        deep = [pick(lang, " You can check identity with `is`: two names for the same object give True.",
                     " Identity `is` se check karo: ek hi object ke do names par True aata hai."),
                pick(lang, f" Shared positions here: {shared or 'none'}. Use a deep copy when nested mutable data must change "
                           "independently. It costs more time and memory, so a shallow copy is fine when inner values are never mutated.",
                     f" Yahan shared positions: {shared or 'koi nahi'}. Jab nested mutable data alag-alag badalna ho, tab deep copy lo. "
                     "Usmein time aur memory zyada lagti hai, isliye inner values mutate na hoti hon toh shallow copy kaafi hai."),
                pick(lang, " Mutation (append, sort, x[0] = 1) changes an object. Assignment to a name or slot changes what it points to.",
                     " Mutation (append, sort, x[0] = 1) object ko badalta hai. Assignment sirf yeh badalta hai ki slot kise point karta hai.")]
        out = []
        for k, t in enumerate((t1, t2, t3)):
            shot = shots[k]
            alt = "; ".join(f"{n} points to {o}, whose slots point to " + ", ".join(f"{s} {shot['inner'][s]}" for s in shot["outer"][o])
                            for n, o in shot["names"].items())
            out.append({"id": f"line {k + 1}", "title": pick(lang, ["Create a", "Copy into b", "Change b"][k], ["a banao", "b mein copy", "b badlo"][k]),
                        "text": {"simple": t, "normal": t, "deep": t + deep[k]}, "alt": alt + ".",
                        "predict": None if k < 2 else {"kind": "text", "answer": str(a[i]), "prompt": pick(
                            lang, f"What is a[{i}] now?", f"Ab a[{i}] kya hai?")},
                        "visual": {**shot, "code": code, "line": k + off, "shared": shared if k else []}})
        return out

    def opening(self, lang):
        return pick(lang, "b changed a because copy() copied the outer list only. Both outer lists still point to the same inner lists.",
                    "b badalne se a isliye badla kyunki copy() ne sirf outer list copy ki. Dono outer lists unhi inner lists ko point karti hain.")

    def exam(self, lang):
        return pick(lang, "A shallow copy creates a new outer object but shares the nested objects, so mutating a nested object is "
                          "visible through both. A deep copy also copies the nested objects, so the two structures are independent.",
                    "Shallow copy naya outer object banati hai par nested objects share karti hai, isliye nested mutation dono mein "
                    "dikhta hai. Deep copy nested objects bhi copy karti hai, isliye dono independent hote hain.")

    def question(self, p, lang):
        return {"prompt": pick(lang, f"After this program runs, what is a[{p['index']}]?", f"Yeh program chalne ke baad a[{p['index']}] kya hai?"),
                "code": "\n".join(self.code(p)),
                "fields": [{"name": "value", "kind": "text", "label": f"a[{p['index']}]", "placeholder": "[0, 1]"}]}

    def grade(self, p, response, lang):
        try:
            got = ast.literal_eval(str(response.get("value", ""))[:200].strip())
            assert isinstance(got, list)
        except (ValueError, SyntaxError, AssertionError, MemoryError, RecursionError):
            raise InputError(pick(lang, "Write a list, for example [0, 1].", "Ek list likho, jaise [0, 1]."))
        a, b, _ = self.run(p)
        i, v, before = p["index"], p["value"], p["a"][p["index"]]
        if got == a[i]:
            return Grade(True, self.build(p, lang)[2]["text"]["simple"])
        copied = Suspect("copy_was_deep", pick(lang, "Did you expect b to have its own inner lists after the copy?",
                                               "Kya tumhe laga ki copy ke baad b ki apni inner lists hain?"),
                         pick(lang, "Only the outer list is new. Follow the arrow from each slot to see which inner list it reaches.",
                              "Sirf outer list nayi hai. Har slot ka arrow follow karke dekho woh kis inner list tak jaata hai."))
        slot = Suspect("assignment_mutates", pick(lang, "Did you expect assigning a slot of b to change a too?",
                                                  "Kya tumhe laga ki b ke slot mein assign karne se a bhi badlega?"),
                       pick(lang, "Assigning a slot redirects that one arrow. It does not edit the old inner list.",
                            "Slot mein assign karna sirf woh ek arrow badalta hai, purani inner list edit nahi hoti."))
        repl = Suspect("append_replaces", pick(lang, "Did you treat append as replacing the list?", "Kya tumne append ko replace samjha?"),
                       pick(lang, "append adds to the end and keeps what was there.", "append end mein jodta hai, purani values rehti hain."))
        fits = []
        if got == before:
            fits.append(copied)
        if p["op"] == "assign" and got == [v] or (p["copy"] == "deep" and got == b[i]):
            fits.append(slot if p["op"] == "assign" else Suspect("deep_shares", pick(
                lang, "Did you expect the deep copy to share inner lists?", "Kya tumhe laga ki deep copy inner lists share karti hai?"),
                pick(lang, "A deep copy makes new inner lists too.", "Deep copy inner lists bhi nayi banati hai.")))
        if p["op"] == "append" and got == [v]:
            fits.append(repl)
        return Grade(False, suspects=fits, ask="" if fits else pick(
            lang, "Which inner list does each name reach at that position?", "Us position par dono names kis inner list tak pahunchte hain?"))

    def hints(self, p, lang):
        steps = self.build(p, lang)
        a, _, _ = self.run(p)
        return [pick(lang, "After line 2, how many inner lists exist in total?", "Line 2 ke baad total kitni inner lists hain?"),
                pick(lang, "Rule: changing an object is seen through every name that reaches it. Assigning a slot only moves one arrow.",
                     "Rule: object badle toh usse point karne wala har name change dekhta hai. Slot assign karna sirf ek arrow badalta hai."),
                steps[1]["text"]["simple"],
                pick(lang, f"Full solution: a[{p['index']}] is {a[p['index']]}. ", f"Poora solution: a[{p['index']}] = {a[p['index']]}. ") + steps[2]["text"]["simple"]]

    def fresh(self, rng, first):
        if first:  # contrast: same copy, assignment instead of mutation
            return {"a": [[0], [1]], "copy": "shallow", "op": "assign", "index": 0, "value": 7}
        n = rng.randint(2, 3)
        return {"a": [[rng.randint(0, 9) for _ in range(rng.randint(1, 2))] for _ in range(n)],
                "copy": rng.choice(["shallow", "shallow", "deep", "alias"]), "op": rng.choice(["append", "assign"]),
                "index": rng.randrange(n), "value": rng.randint(10, 30)}

    def context(self, p, step):
        s = self.build(p)[step]
        return "Program:\n" + "\n".join(self.code(p)) + f"\nComputed object graph after {s['id']}: {s['alt']}"
