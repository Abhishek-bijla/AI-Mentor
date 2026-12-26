"""0/1 knapsack: the table, its two source cells, and the wrong rules that explain common wrong answers."""
from __future__ import annotations

from typing import Any

from .base import EN, Grade, InputError, Subject, Suspect, number_or_none, pick, whole

NAMES = "ABCDEF"
MAX_CAP = 12


def tables(items: list[dict], cap: int, same_row: bool = False) -> list[list[int]]:
    """D[i][c] = best value from the first i items at capacity at most c. `same_row` reproduces the illegal rule that
    reads the current row, which lets one item be used repeatedly."""
    d = [[0] * (cap + 1)]
    for it in items:
        prev, row = d[-1], []
        for c in range(cap + 1):
            best = prev[c]
            if it["w"] <= c:
                best = max(best, it["v"] + (row if same_row else prev)[c - it["w"]])
            row.append(best)
        d.append(row)
    return d


def chosen(items: list[dict], i: int, c: int, same_row: bool = False) -> tuple[list[int], int]:
    """Items behind D[i][c] (with repeats under the illegal rule) and the capacity left over."""
    d = tables(items, c, same_row)
    out: list[int] = []
    while i > 0:
        it = items[i - 1]
        if d[i][c] == d[i - 1][c]:
            i -= 1
        else:
            out.append(i - 1)
            c -= it["w"]
            if not same_row:
                i -= 1
    return out[::-1], c


def names(idx: list[int]) -> str:
    return " + ".join(NAMES[i] for i in idx) if idx else "nothing"


class Knapsack(Subject):
    id = "dp.knapsack01"
    title = "Choosing between take and skip"
    concept = "0/1 knapsack"
    objective = "Pick the correct source cell when an item could fit twice."
    field_name = "Algorithms"
    keywords = ("0/1 knapsack", "knapsack", "previous row", "dynamic programming table", "take or skip")
    renderer = "dp-table"

    def defaults(self):
        return {"items": [{"w": 2, "v": 3}, {"w": 3, "v": 4}], "capacity": 5, "rule": "previous"}

    def clean(self, raw):
        items = raw.get("items")
        if not isinstance(items, list) or not 1 <= len(items) <= len(NAMES):
            raise InputError(f"Use between 1 and {len(NAMES)} items.")
        out = []
        for i, it in enumerate(items):
            if not isinstance(it, dict):
                raise InputError("Each item needs a weight and a value.")
            out.append({"w": whole(it.get("w"), f"Weight of {NAMES[i]}", 1, MAX_CAP),
                        "v": whole(it.get("v"), f"Value of {NAMES[i]}", 0, 99)})
        rule = raw.get("rule", "previous")
        if rule not in ("previous", "same"):
            raise InputError("Unknown rule.")
        return {"items": out, "capacity": whole(raw.get("capacity"), "Capacity", 0, MAX_CAP), "rule": rule}

    def key(self, inputs):
        return super().key({"items": inputs["items"], "capacity": inputs["capacity"]})

    def start_step(self, inputs):
        return len(inputs["items"]) * (inputs["capacity"] + 1) - 1

    def build(self, inputs, lang=EN):
        items, cap, same = inputs["items"], inputs["capacity"], inputs.get("rule") == "same"
        d, right = tables(items, cap, same), tables(items, cap)
        rows = ["None"] + [", ".join(NAMES[:k]) for k in range(1, len(items) + 1)]
        steps = []
        for i in range(1, len(items) + 1):
            w, v, n = items[i - 1]["w"], items[i - 1]["v"], NAMES[i - 1]
            for c in range(cap + 1):
                skip, fits = d[i - 1][c], w <= c
                src = [i if same else i - 1, c - w] if fits else None
                rest = d[src[0]][src[1]] if src else None
                take = v + rest if fits else None
                best = d[i][c]
                win = "skip" if not fits or skip > take else "tie" if skip == take else "take"
                sel, left = chosen(items, i, c, same)
                visual: dict[str, Any] = {
                    "table": d, "rows": rows, "cell": [i, c], "rule": "same" if same else "previous", "item": n,
                    "skip": {"from": [i - 1, c], "value": skip},
                    "take": {"from": src, "value": take, "gain": v, "rest": rest, "enabled": fits,
                             "why": None if fits else pick(lang, f"{n} weighs {w}, but only {c} capacity is available.",
                                                           f"{n} ka weight {w} hai, par capacity sirf {c} hai.")},
                    "winner": win, "best": best, "selected": [NAMES[k] for k in sel], "left": left,
                    "items": [{"name": NAMES[k], **it} for k, it in enumerate(items)],
                    "correct": right[i][c],
                }
                steps.append({"id": f"D[{i},{c}]",
                              "title": pick(lang, f"Best value with {rows[i]} at capacity {c}",
                                            f"{rows[i]} ke saath capacity {c} par best value"),
                              "text": self._text(lang, i, c, w, v, n, skip, take, rest, best, win, same, right[i][c],
                                                 sel, left),
                              "predict": {"kind": "number", "answer": best,
                                          "prompt": pick(lang, "Which is larger: skip or take? Enter the value this cell keeps.",
                                                         "Skip bada hai ya take? Is cell ki value likho.")},
                              "alt": self._alt(i, c, skip, take, best, win, n, w),
                              "visual": visual})
        return steps

    @staticmethod
    def _alt(i, c, skip, take, best, win, n, w):
        if take is None:
            return f"D[{i},{c}] is {best}. Taking {n} is not possible because its weight {w} is more than {c}."
        return (f"D[{i},{c}] compares skipping {n}, which gives {skip}, with taking {n}, which gives {take}. "
                f"It keeps {best}{chr(32) + '(a tie)' if win == 'tie' else ' by skipping' if win == 'skip' else ' by taking'}.")

    @staticmethod
    def _text(lang, i, c, w, v, n, skip, take, rest, best, win, same, right, sel, left):
        if same:
            twice = len(sel) != len(set(sel))
            s = pick(lang, f"This table reads the same row on purpose. The same row may already contain {n}.",
                     f"Yahan jaan-boojhkar same row padhi hai. Same row mein {n} pehle se ho sakta hai.")
            if twice:
                s += pick(lang, f" Here {names(sel)} was used, so one item is counted more than once. "
                                f"The value shown is {best}; the legal value is {right}.",
                          f" Yahan {names(sel)} use hua, yaani ek item baar-baar count ho gaya. "
                          f"Dikh raha hai {best}, sahi value {right} hai.")
            else:
                s += pick(lang, " No item repeats in this cell, so the mistake stays hidden here. Try a larger capacity.",
                          " Is cell mein koi item repeat nahi hua, isliye galti dikhti nahi. Capacity badhakar dekho.")
            return {"simple": s, "normal": s, "deep": s}
        if take is None:
            s = pick(lang, f"{n} weighs {w}, which is more than {c}, so it cannot be taken. Copy {skip} from the row above.",
                     f"{n} ka weight {w} hai, jo {c} se zyada hai, isliye le nahi sakte. Upar wali row se {skip} copy karo.")
            return {"simple": s, "normal": s, "deep": s + pick(
                lang, f" Formally, D[{i},{c}] = D[{i-1},{c}] whenever the weight is greater than the capacity.",
                f" Formally, jab weight capacity se zyada ho, tab D[{i},{c}] = D[{i-1},{c}].")}
        rule = pick(lang, f"The previous row contains only the earlier items. Once you take {n}, the remaining space must "
                          f"be filled without using {n} again.",
                    f"Previous row ka matlab hai ki {n} abhi available nahi hai. {n} lene ke baad bachi hui jagah "
                    f"{n} ko dobara use kiye bina bharni hai.")
        calc = pick(lang, f"Skip {n}: D[{i-1},{c}] = {skip}. Take {n}: {v} + D[{i-1},{c-w}] = {v} + {rest} = {take}.",
                    f"{n} ko skip karo: D[{i-1},{c}] = {skip}. {n} ko lo: {v} + D[{i-1},{c-w}] = {v} + {rest} = {take}.")
        keep = {"tie": pick(lang, f"Both give {best}, so either choice is fine.", f"Dono se {best} milta hai, koi bhi chalega."),
                "skip": pick(lang, f"Skipping is better, so keep {best}.", f"Skip karna behtar hai, isliye {best} rakho."),
                "take": pick(lang, f"Taking is better, so keep {best}.", f"Take karna behtar hai, isliye {best} rakho.")}[win]
        deep = pick(lang, f"Why this is enough: an optimal choice for D[{i},{c}] either leaves {n} out or includes it once. "
                          f"If it includes {n}, the other items weigh at most {c-w} and come from the first {i-1}, and they "
                          f"must themselves be optimal. The chosen items here are {names(sel)}, with {left} capacity left. "
                          "Every cell costs constant time, so the table takes O(nW).",
                    f"Yeh kaafi kyun hai: D[{i},{c}] ka optimal answer ya toh {n} ke bina hai, ya {n} ek baar hai. {n} ho, "
                    f"toh baaki items ka weight {c-w} tak hai, woh pehle {i-1} items se aate hain aur khud optimal hone "
                    f"chahiye. Yahan chuna gaya: {names(sel)}, bachi capacity {left}. Har cell constant time leta hai, "
                    "isliye table O(nW) hai.")
        return {"simple": f"{rule} {keep}", "normal": f"{rule}\n\n{calc} {keep}", "deep": f"{rule}\n\n{calc} {keep}\n\n{deep}"}

    def opening(self, lang):
        return pick(lang, "Each cell asks one question: is it better to skip this item, or take it and fill the space that is left?",
                    "Har cell ek hi sawaal poochta hai: item ko skip karein, ya lekar bachi hui jagah bharein?")

    def exam(self, lang):
        return pick(lang,
                    "In 0/1 knapsack each item is used at most once. D[i,c] = max(D[i-1,c], v_i + D[i-1,c-w_i]) when w_i ≤ c, "
                    "otherwise D[i,c] = D[i-1,c]. Row i-1 is used because it excludes item i, which prevents taking it twice.",
                    "0/1 knapsack mein har item zyada se zyada ek baar use hota hai. w_i ≤ c ho toh D[i,c] = max(D[i-1,c], "
                    "v_i + D[i-1,c-w_i]), warna D[i,c] = D[i-1,c]. Row i-1 mein item i nahi hota, isliye item do baar nahi aata.")

    def question(self, inputs, lang):
        its = "; ".join(f"{NAMES[k]} weighs {it['w']} and gives {it['v']}" for k, it in enumerate(inputs["items"]))
        its_hi = "; ".join(f"{NAMES[k]} ka weight {it['w']}, value {it['v']}" for k, it in enumerate(inputs["items"]))
        cap = inputs["capacity"]
        return {"prompt": pick(lang, f"{its}. Capacity is {cap}, and each item can be used once. What is the best total value?",
                               f"{its_hi}. Capacity {cap} hai aur har item ek hi baar use ho sakta hai. Best total value kya hai?"),
                "fields": [{"name": "value", "kind": "number", "label": pick(lang, "Best value", "Best value")},
                           {"name": "picked", "kind": "multi", "optional": True,
                            "label": pick(lang, "Items you took (optional)", "Kaunse items liye (optional)"),
                            "options": list(NAMES[:len(inputs["items"])])}]}

    def grade(self, inputs, response, lang):
        items, cap = inputs["items"], inputs["capacity"]
        best = tables(items, cap)[-1][cap]
        value = number_or_none(response.get("value"))
        picked = [NAMES.index(p) for p in response.get("picked") or [] if p in NAMES[:len(items)]]
        if value is None:
            raise InputError(pick(lang, "Enter a number first.", "Pehle ek number likho."))
        over = Suspect("overweight", pick(lang, "Did you add the values without checking the total weight?",
                                          "Kya tumne total weight check kiye bina values jod di?"),
                       pick(lang, f"Add the weights as well. Together they must stay within {cap}.",
                            f"Weights bhi jodo. Unka total {cap} ke andar rehna chahiye."))
        reuse = Suspect("reused_item", pick(lang, "Did you use the same item more than once?",
                                            "Kya tumne ek hi item ek se zyada baar use kiya?"),
                        pick(lang, "Each item is available once. After taking it, fill the space from the previous row.",
                             "Har item ek hi baar milta hai. Lene ke baad bachi jagah previous row se bharo."))
        skipped = Suspect("ignored_last", pick(lang, "Did you stop before considering the last item?",
                                               "Kya tumne last item consider nahi kiya?"),
                          pick(lang, "Compare again after adding the last item as a possible choice.",
                               "Last item ko bhi option maankar dobara compare karo."))
        if picked:
            wt, val = sum(items[k]["w"] for k in picked), sum(items[k]["v"] for k in picked)
            if wt > cap:
                return Grade(False, pick(lang, f"The values of {names(picked)} do add to {val}.", f"{names(picked)} ki values ka total {val} sahi hai.")
                             if val == value else "", pick(lang, f"Their weights add to {wt}, which is more than {cap}.",
                                                          f"Lekin weights ka total {wt} hai, jo {cap} se zyada hai."), known=over)
            if val != value:
                if value == best:  # right number, working does not produce it
                    return Grade(False, pick(lang, "The value is right.", "Value sahi hai."), pick(
                        lang, f"But {names(picked)} gives {val}. Which items really give {best}?",
                        f"Lekin {names(picked)} se {val} milta hai. {best} kin items se aata hai?"))
                if any(value == val + items[k]["v"] for k in picked):
                    return Grade(False, pick(lang, f"{names(picked)} does fit.", f"{names(picked)} fit hota hai."),
                                 pick(lang, f"Taken once each, that is {val}, not {int(value)}.", f"Ek-ek baar lene par {val} hota hai, {int(value)} nahi."),
                                 suspects=[reuse])
                return Grade(False, pick(lang, f"{names(picked)} does fit.", f"{names(picked)} fit hota hai."),
                             pick(lang, f"Add the values again: {names(picked)} gives {val}.", f"Values dobara jodo: {names(picked)} se {val} milta hai."),
                             known=Suspect("arithmetic", "", pick(lang, "Recheck the addition.", "Addition dobara check karo.")))
            if val < best:
                return Grade(False, pick(lang, f"{names(picked)} fits and is worth {val}.", f"{names(picked)} fit hota hai aur value {val} hai."),
                             pick(lang, "Another set that also fits is worth more.", "Ek aur set bhi fit hota hai jiski value zyada hai."),
                             known=Suspect("not_compared", "", pick(lang, "Compare skip and take for the last item.", "Last item ke liye skip aur take compare karo.")))
        if value == best:
            sel, left = chosen(items, len(items), cap)
            return Grade(True, pick(lang, f"Yes. {names(sel)} gives {best}, with {left} capacity left.",
                                    f"Sahi. {names(sel)} se {best} milta hai, capacity {left} bachti hai."))
        same = tables(items, cap, True)[-1][cap]
        total = sum(it["v"] for it in items)
        fits = []
        if value == same != best:
            fits.append(reuse)
        if value == total and sum(it["w"] for it in items) > cap:
            fits.append(over)
        if len(items) > 1 and value == tables(items[:-1], cap)[-1][cap]:
            fits.append(skipped)
        return Grade(False, suspects=fits, ask="" if fits else pick(
            lang, "Which items did you take, and what do they weigh together?",
            "Tumne kaunse items liye, aur unka total weight kitna hai?"))

    def hints(self, inputs, lang):
        items, cap = inputs["items"], inputs["capacity"]
        i = len(items)
        it, n = items[-1], NAMES[i - 1]
        d = tables(items, cap)
        sel, left = chosen(items, i, cap)
        fits = it["w"] <= cap
        room = cap - it["w"]
        one = (pick(lang, f"Skipping {n} gives D[{i-1},{cap}] = {d[i-1][cap]}. Now work out the take option: {it['v']} + D[{i-1},{room}].",
                    f"{n} skip karne par D[{i-1},{cap}] = {d[i-1][cap]}. Ab take nikaalo: {it['v']} + D[{i-1},{room}].") if fits else
               pick(lang, f"{n} does not fit, so the answer is D[{i-1},{cap}]. Work with the earlier items only.",
                    f"{n} fit nahi hota, isliye answer D[{i-1},{cap}] hai. Sirf pehle wale items dekho."))
        return [
            pick(lang, f"If you take {n}, how much capacity is left, and which items may still use it?",
                 f"Agar {n} liya, toh kitni capacity bachegi, aur usmein kaunse items aa sakte hain?"),
            pick(lang, "Rule: compare skipping the item with taking it once. The rest comes from the previous row, which "
                       "does not contain that item.", "Rule: skip ko ek baar take karne se compare karo. Baaki value previous "
                       "row se aati hai, jismein woh item nahi hota."),
            one,
            pick(lang, f"Full solution: choose {names(sel)}. Weight used is {cap-left} of {cap}, and the value is {d[i][cap]}. "
                       "Any set with a higher value is too heavy or uses an item twice.",
                 f"Poora solution: {names(sel)} chuno. {cap} mein se {cap-left} weight use hua, value {d[i][cap]} hai. "
                 "Isse zyada value wala set ya toh bhaari hai ya item repeat karta hai."),
        ]

    def fresh(self, rng, first):
        if first:
            return {"items": [{"w": 2, "v": 5}, {"w": 3, "v": 6}], "capacity": 4, "rule": "previous"}
        while True:
            items = [{"w": rng.randint(1, 5), "v": rng.randint(2, 9)} for _ in range(rng.choice([2, 3, 3]))]
            cap = rng.randint(4, 8)
            best, same = tables(items, cap)[-1][cap], tables(items, cap, True)[-1][cap]
            total = sum(it["v"] for it in items)
            # Keep only cases where reusing an item or ignoring weight gives a different, distinguishable answer.
            if sum(it["w"] for it in items) > cap and len({best, same, total}) == 3:
                return {"items": items, "capacity": cap, "rule": "previous"}

    def context(self, inputs, step):
        steps = self.build(inputs)
        s = steps[step]
        v = s["visual"]
        its = ", ".join(f"{i['name']}(weight {i['w']}, value {i['v']})" for i in v["items"])
        table = "\n".join(f"{r}: {row}" for r, row in zip(v["rows"], v["table"]))
        return (f"Items: {its}. Capacity {inputs['capacity']}. D[i,c] is the best value from the first i items at capacity "
                f"at most c.{' The table deliberately uses the WRONG same-row rule.' if v['rule'] == 'same' else ''}\n"
                f"Computed table, capacities 0 to {inputs['capacity']}:\n{table}\nThe learner is looking at {s['id']}. {s['alt']}")
