"""Put two or more evaluation runs side by side and write blind samples for a person to judge.

  python tests/eval/compare.py --before reports/rebuild/eval-dev-before.json ... --after reports/rebuild/eval-dev.json ... --scores reports/rebuild/scores.json

Every answer is checked again with the current checks, so runs made with older checks stay comparable. scores.json holds the
reader's marks: {"before": {"C01": [c, r, cl, d, e, "note"]}, "after": {...}}, each 0 to 2 for correctness, relevance, clarity,
appropriate depth and evidence handling. An answer with a correctness of 0 or an invented reference fails whatever its total."""
from __future__ import annotations

import argparse
import json
import random
import statistics
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tests.eval.run_eval import check  # noqa: E402

HERE = Path(__file__).resolve().parent
PARTS = ("correctness", "relevance", "clarity", "depth", "evidence")


def load(paths: list[Path], cases: dict) -> dict:
    rows = {}
    for p in paths:
        for r in json.loads(p.read_text(encoding="utf-8"))["cases"]:
            r["failed_checks"] = check(cases[r["id"]], r["text"], r["citations"], r["error"])
            rows[r["id"]] = r
    return rows


def median(rows, key):
    v = [r[key] for r in rows if r.get(key)]
    return round(statistics.median(v), 1) if v else None


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--before", type=Path, nargs="+", required=True)
    ap.add_argument("--after", type=Path, nargs="+", required=True)
    ap.add_argument("--scores", type=Path)
    ap.add_argument("--samples", type=Path, help="write blind samples here (and the key next to it)")
    ap.add_argument("--ids", default="", help="cases to use as samples")
    a = ap.parse_args()
    cases = {c["id"]: c for c in json.loads((HERE / "cases.json").read_text(encoding="utf-8"))}
    runs = {"before": load(a.before, cases), "after": load(a.after, cases)}
    marks = json.loads(a.scores.read_text(encoding="utf-8")) if a.scores else {}
    for split in (False, True):
        ids = [i for i in cases if cases[i]["held"] == split and i in runs["before"] and i in runs["after"]]
        if not ids:
            continue
        print(f"\n### {'Unseen questions' if split else 'Questions used while improving'} ({len(ids)})\n")
        print("| | Before | After |\n|---|---|---|")
        line = lambda name, f: print(f"| {name} | {f('before')} | {f('after')} |")  # noqa: E731
        pick = lambda run: [runs[run][i] for i in ids]  # noqa: E731
        line("Passed the automatic checks", lambda x: f"{sum(not r['failed_checks'] for r in pick(x))} of {len(ids)}")
        if marks:
            got = lambda x: {i: marks[x][i] for i in ids if i in marks[x]}  # noqa: E731
            line("Passed my reading", lambda x: f"{sum(m[0] > 0 and 'invented' not in m[5] for m in got(x).values())} of {len(got(x))}")
            line("Mean total out of 10", lambda x: round(statistics.mean(sum(m[:5]) for m in got(x).values()), 1))
            for k, part in enumerate(PARTS):
                line(f"Mean {part}, 0 to 2", lambda x, k=k: round(statistics.mean(m[k] for m in got(x).values()), 2))
        known = [i for i in ids if cases[i]["check"]["pages"]]
        line("Right page among the passages", lambda x: f"{sum(bool(set(cases[i]['check']['pages']) & {c['page'] for c in runs[x][i]['citations']}) for i in known)} of {len(known)}")
        line("Median seconds to the first word", lambda x: median(pick(x), "first_text_s"))
        line("Median seconds to the end", lambda x: median(pick(x), "total_s"))
        line("Median words", lambda x: median(pick(x), "words"))
        for run in ("before", "after"):
            print(f"\nFailures, {run}:")
            for i in ids:
                bad = list(runs[run][i]["failed_checks"])
                m = marks.get(run, {}).get(i)
                if m and (m[0] == 0 or "invented" in m[5]):
                    bad.append("my reading: " + m[5])
                if bad:
                    print(f"- {i} “{cases[i]['turns'][-1].splitlines()[0]}”: {'; '.join(bad)}")
    if a.samples:
        rng, key = random.Random(7), {}
        out = ["# Which answer teaches better?", "", "Each question has two answers, A and B, in random order. Choose one before you open the key.", ""]
        for i in a.ids.split(","):
            order = ["before", "after"]
            rng.shuffle(order)
            key[i] = dict(zip("AB", order))
            out += [f"## {i}", "", *[f"**Question:** {q}" for q in cases[i]["turns"]], "", f"*Expected: {cases[i]['expect']}*", ""]
            for letter, run in zip("AB", order):
                out += [f"### Answer {letter}", "", runs[run][i]["text"].strip() or "(no answer)", ""]
        a.samples.write_text("\n".join(out), encoding="utf-8")
        a.samples.with_name(a.samples.stem + "-key.json").write_text(json.dumps(key, indent=1), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
