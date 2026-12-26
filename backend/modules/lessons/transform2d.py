"""2x2 matrices as motion of the plane."""
from __future__ import annotations

from .base import EN, Grade, InputError, Subject, Suspect, fmt, number_or_none, pick


def _half(value, name, lim):
    v = number_or_none(value)
    if v is None or abs(v) > lim or v * 2 != int(v * 2):
        raise InputError(f"{name} must be a multiple of 0.5 between -{lim} and {lim}.")
    return v + 0.0


class Transform2D(Subject):
    id = "la.transform2d"
    title = "A matrix moves the plane"
    concept = "2D linear transformations"
    objective = "Connect the rows, the moving vector and the determinant."
    field_name = "Linear algebra"
    keywords = ("matrix transformation", "linear transformation", "determinant", "matrix vector", "horizontal scale", "2x2 matrix")
    renderer = "transform-grid"

    def defaults(self):
        return {"m": [[2.0, 0.0], [0.0, 1.0]], "v": [1.0, 2.0]}

    def clean(self, raw):
        try:
            (a, b), (c, d) = raw["m"]
            x, y = raw["v"]
        except (KeyError, TypeError, ValueError):
            raise InputError("Enter a 2 by 2 matrix and a vector with 2 numbers.")
        return {"m": [[_half(a, "Each matrix entry", 3), _half(b, "Each matrix entry", 3)],
                      [_half(c, "Each matrix entry", 3), _half(d, "Each matrix entry", 3)]],
                "v": [_half(x, "Each coordinate", 5), _half(y, "Each coordinate", 5)]}

    @staticmethod
    def compute(p):
        (a, b), (c, d) = p["m"]
        x, y = p["v"]
        return a * x + b * y + 0.0, c * x + d * y + 0.0, a * d - b * c + 0.0

    def build(self, p, lang=EN):
        (a, b), (c, d) = p["m"]
        x, y = p["v"]
        X, Y, det = self.compute(p)
        f = fmt
        fixed = "both" if X == x and Y == y else "x" if X == x else "y" if Y == y else "neither"
        rank0 = not any((a, b, c, d))
        flat = (pick(lang, "Every point lands on the origin, so the plane collapses to one point." if rank0 else
                     "The two column arrows now lie on one line, so every point of the plane lands on that line. Area becomes 0 "
                     "and the original point cannot be recovered.",
                     "Har point origin par aa jaata hai, poora plane ek point ban jaata hai." if rank0 else
                     "Dono column arrows ab ek hi line par hain, isliye poora plane usi line par gir jaata hai. Area 0 ho jaata hai "
                     "aur original point wapas nahi mil sakta."))
        det_t = pick(lang, f"The determinant is {f(a)}×{f(d)} − {f(b)}×{f(c)} = {f(det)}. ", f"Determinant {f(a)}×{f(d)} − {f(b)}×{f(c)} = {f(det)} hai. ")
        det_t += flat if det == 0 else pick(
            lang, f"The unit square's area is multiplied by {f(abs(det))}" + (", and the plane is flipped over." if det < 0 else "."),
            f"Unit square ka area {f(abs(det))} guna ho jaata hai" + (", aur plane palat jaata hai." if det < 0 else "."))
        rows = [
            ("start", pick(lang, "Start with the vector", "Vector se shuru karo"),
             pick(lang, f"The vector starts at ({f(x)}, {f(y)}). The first column of the matrix says where (1, 0) goes, and the second says where (0, 1) goes.",
                  f"Vector ({f(x)}, {f(y)}) par hai. Matrix ka pehla column batata hai (1, 0) kahan jaata hai, doosra column (0, 1) ke liye."),
             {"kind": "choice", "options": ["x", "y", "both", "neither"], "answer": fixed,
              "prompt": pick(lang, "Which coordinate of this vector will stay fixed?", "Is vector ka kaunsa coordinate same rahega?")}),
            ("row 1", pick(lang, "Row 1 gives the new x", "Row 1 se naya x"),
             f"x′ = {f(a)}×{f(x)} + {f(b)}×{f(y)} = {f(X)}", {"kind": "number", "answer": X, "prompt": pick(lang, "What is the new x?", "Naya x kya hai?")}),
            ("row 2", pick(lang, "Row 2 gives the new y", "Row 2 se naya y"),
             f"y′ = {f(c)}×{f(x)} + {f(d)}×{f(y)} = {f(Y)}", {"kind": "number", "answer": Y, "prompt": pick(lang, "What is the new y?", "Naya y kya hai?")}),
            ("determinant", pick(lang, "The determinant measures area", "Determinant area batata hai"), det_t,
             {"kind": "number", "answer": det, "prompt": pick(lang, "What is the determinant?", "Determinant kya hai?")}),
        ]
        deep = pick(lang, "The result is a combination of columns: ", "Result columns ka combination hai: ") + \
            f"{f(x)}·({f(a)}, {f(c)}) + {f(y)}·({f(b)}, {f(d)}) = ({f(X)}, {f(Y)})."
        out = []
        for k, (sid, title, text, pred) in enumerate(rows):
            out.append({"id": sid, "title": title, "text": {"simple": text, "normal": text, "deep": f"{text}\n\n{deep}"},
                        "predict": pred,
                        "alt": f"({f(x)}, {f(y)}) moves to ({f(X)}, {f(Y)}). (1, 0) goes to ({f(a)}, {f(c)}) and (0, 1) goes to ({f(b)}, {f(d)}). Determinant {f(det)}.",
                        "visual": {"m": p["m"], "v": p["v"], "image": [X, Y], "det": det, "focus": sid, "progress": 0 if k == 0 else 1,
                                   "fixed": fixed, "collapsed": det == 0,
                                   "points": [{"name": n, "from": q, "to": [a * q[0] + b * q[1] + 0.0, c * q[0] + d * q[1] + 0.0]}
                                              for n, q in (("(1, 0)", [1.0, 0.0]), ("(0, 1)", [0.0, 1.0]), ("(1, 1)", [1.0, 1.0]), ("vector", p["v"]))]}})
        return out

    def opening(self, lang):
        return pick(lang, "Each row of the matrix computes one new coordinate. Change a number and watch the whole grid move with it.",
                    "Matrix ki har row ek naya coordinate nikaalti hai. Number badlo aur poora grid move hote dekho.")

    def exam(self, lang):
        return pick(lang, "A 2×2 matrix A maps (x, y) to A(x, y)ᵀ, and its columns are the images of (1, 0) and (0, 1). |det A| is the "
                          "area scale factor; a negative sign means a flip, and det A = 0 means the plane collapses and A has no inverse.",
                    "2×2 matrix A, (x, y) ko A(x, y)ᵀ par le jaata hai, aur columns (1, 0) aur (0, 1) ki images hain. |det A| area ka scale "
                    "factor hai; negative ka matlab flip, aur det A = 0 ka matlab plane collapse aur inverse nahi.")

    def question(self, p, lang):
        (a, b), (c, d) = p["m"]
        f = fmt
        return {"prompt": pick(lang, f"The matrix has rows [{f(a)}, {f(b)}] and [{f(c)}, {f(d)}]. Where does ({f(p['v'][0])}, {f(p['v'][1])}) go, and what is the determinant?",
                               f"Matrix ki rows [{f(a)}, {f(b)}] aur [{f(c)}, {f(d)}] hain. ({f(p['v'][0])}, {f(p['v'][1])}) kahan jaayega, aur determinant kya hai?"),
                "fields": [{"name": "x", "kind": "number", "label": "New x"}, {"name": "y", "kind": "number", "label": "New y"},
                           {"name": "det", "kind": "number", "label": "Determinant"}]}

    def grade(self, p, response, lang):
        got = [number_or_none(response.get(k)) for k in ("x", "y", "det")]
        if None in got:
            raise InputError(pick(lang, "Fill in all three numbers.", "Teeno numbers bharo."))
        want = list(self.compute(p))
        if got == want:
            return Grade(True, pick(lang, "Yes. ", "Sahi. ") + self.build(p, lang)[3]["text"]["simple"])
        ok = [n for n, g, w in zip(("x", "y", "determinant"), got, want) if g == w]
        right = pick(lang, f"Correct: {', '.join(ok)}.", f"Sahi: {', '.join(ok)}.") if ok else ""
        (a, b), (c, d) = p["m"]
        x, y = p["v"]
        fits = []
        if got[:2] != want[:2] and got[:2] == [a * x + c * y, b * x + d * y]:
            fits.append(Suspect("used_columns", pick(lang, "Did you go down the columns instead of along the rows?", "Kya tumne rows ki jagah columns use kiye?"),
                                pick(lang, "Each new coordinate uses one full row.", "Har naya coordinate ek poori row use karta hai.")))
        if got[:2] != want[:2] and [abs(g) for g in got[:2]] == [abs(w) for w in want[:2]]:
            fits.append(Suspect("lost_sign", pick(lang, "Did a minus sign get lost?", "Kya koi minus sign chhoot gaya?"),
                                pick(lang, "A negative entry flips that direction, so keep its sign.", "Negative entry direction palat deti hai, sign rakho.")))
        if got[2] != want[2]:
            if got[2] == a + d:
                fits.append(Suspect("det_added", pick(lang, "Did you add the diagonal entries?", "Kya tumne diagonal entries jod di?"),
                                    pick(lang, "Multiply along the diagonals, then subtract: ad − bc.", "Diagonals par multiply karke subtract karo: ad − bc.")))
            elif got[2] == -want[2]:
                fits.append(Suspect("det_sign", pick(lang, "Did you drop the sign of the determinant?", "Kya determinant ka sign chhoot gaya?"),
                                    pick(lang, "The sign shows whether the plane is flipped.", "Sign batata hai ki plane flip hua ya nahi.")))
        wrong = [n for n in ("x", "y", "determinant") if n not in ok]
        return Grade(False, right, suspects=fits, ask="" if fits else pick(
            lang, f"Write out the products you used for {wrong[0]}. Which row did they come from?",
            f"{wrong[0]} ke liye kaunse products use kiye? Woh kis row se aaye?"))

    def hints(self, p, lang):
        s = self.build(p, lang)
        X, Y, det = self.compute(p)
        return [pick(lang, "Which row of the matrix decides the new x?", "Naya x kaunsi row decide karti hai?"),
                pick(lang, "Rule: multiply along a row and add. The determinant is ad − bc.", "Rule: row ke saath multiply karke jodo. Determinant ad − bc hai."),
                s[1]["text"]["simple"],
                f"{s[1]['text']['simple']}. {s[2]['text']['simple']}. {s[3]['text']['simple']}"]

    def fresh(self, rng, first):
        if first:
            return {"m": [[-2.0, 0.0], [0.0, 1.0]], "v": [3.0, 1.0]}
        while True:
            m = [[float(rng.randint(-3, 3)) for _ in range(2)] for _ in range(2)]
            v = [float(rng.choice([-3, -2, -1, 1, 2, 3])) for _ in range(2)]
            if m[0][1] != m[1][0] and any(m[0]) and any(m[1]):
                return {"m": m, "v": v}

    def context(self, p, step):
        s = self.build(p)
        return (f"Matrix rows {p['m'][0]} and {p['m'][1]}, vector {p['v']}. Computed: {s[1]['text']['simple']}; "
                f"{s[2]['text']['simple']}; {s[3]['text']['simple']} The learner is on the step: {s[step]['title']}.")
