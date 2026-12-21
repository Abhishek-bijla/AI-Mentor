"""Computed animations for algorithms and data structures. Every frame is produced by actually running the
algorithm step by step, so the picture is exactly what the code does (accuracy = "computed")."""
from __future__ import annotations

from typing import Any

Frames = list[dict[str, Any]]
Steps = list[dict[str, Any]]


def _parse_ints(text: str | int | float, default: list[int], lo: int = -999, hi: int = 999, max_n: int = 16) -> list[int]:
    out: list[int] = []
    for tok in str(text).replace(";", ",").replace(" ", ",").split(","):
        tok = tok.strip()
        if not tok:
            continue
        try:
            v = int(float(tok))
        except ValueError:
            continue
        out.append(max(lo, min(hi, v)))
        if len(out) >= max_n:
            break
    return out or list(default)


def _af(array, pointers=None, highlight=None, sorted_=None, found=None, compare=None) -> dict:
    f = {"array": list(array), "pointers": dict(pointers or {}), "highlight": list(highlight or []),
         "sorted": list(sorted_ or [])}
    if found is not None:
        f["found"] = found
    if compare is not None:
        f["compare"] = list(compare)
    return f


# ------------------------------------------------------------------ array algorithms
def binary_search(params: dict) -> tuple[dict, Frames, Steps]:
    arr = sorted(_parse_ints(params.get("values", ""), [3, 8, 12, 17, 23, 31, 42, 56, 64, 77]))
    target = int(params.get("target", 42))
    frames: Frames = []
    steps: Steps = []

    def step(caption: str, narration: str, frame: dict, question: dict | None = None):
        steps.append({"frame": len(frames), "caption": caption, "narration": narration, **({"question": question} if question else {})})
        frames.append(frame)

    lo, hi = 0, len(arr) - 1
    step("A sorted list", f"We have a sorted list of {len(arr)} numbers and we're looking for {target}. Because it's sorted, "
         "we can throw away half the list with every comparison.", _af(arr, {"lo": lo, "hi": hi}))
    rounds = 0
    while lo <= hi:
        rounds += 1
        mid = (lo + hi) // 2
        q = None
        if rounds == 1 and arr[mid] != target:
            q = {"prompt": f"The middle value is {arr[mid]} and we want {target}. Which half do we keep?",
                 "options": ["Left half", "Right half"], "answer_index": 1 if arr[mid] < target else 0,
                 "explanation": f"{target} is {'bigger' if arr[mid] < target else 'smaller'} than {arr[mid]}, so it can "
                                f"only be in the {'right' if arr[mid] < target else 'left'} half."}
        step(f"Check the middle: index {mid}", f"Middle index is ({lo} + {hi}) // 2 = {mid}, value {arr[mid]}.",
             _af(arr, {"lo": lo, "mid": mid, "hi": hi}, [mid], compare=[mid, mid]), q)
        if arr[mid] == target:
            step("Found it!", f"{arr[mid]} equals {target}. Found at index {mid} after {rounds} comparison"
                 f"{'s' if rounds > 1 else ''}. A plain left-to-right scan could need up to {len(arr)}.",
                 _af(arr, {"mid": mid}, [mid], found=mid))
            return {"target": target}, frames, steps
        if arr[mid] < target:
            lo = mid + 1
            step("Go right", f"{arr[mid]} is smaller than {target}, so everything left of it is too small. lo moves to {lo}.",
                 _af(arr, {"lo": lo, "hi": hi}, list(range(lo, hi + 1))))
        else:
            hi = mid - 1
            step("Go left", f"{arr[mid]} is bigger than {target}, so everything right of it is too big. hi moves to {hi}.",
                 _af(arr, {"lo": lo, "hi": hi}, list(range(lo, hi + 1))))
    step("Not in the list", f"lo passed hi, so {target} is not in the list. We needed only {rounds} comparisons to be sure.",
         _af(arr, {"lo": lo, "hi": hi}))
    return {"target": target}, frames, steps


def bubble_sort(params: dict) -> tuple[dict, Frames, Steps]:
    arr = _parse_ints(params.get("values", ""), [29, 10, 14, 37, 13, 5, 22])[:12]
    frames: Frames = [_af(arr)]
    steps: Steps = [{"frame": 0, "caption": "Unsorted list", "narration": "Bubble sort compares neighbours and swaps them if "
                     "they are in the wrong order. After each pass, the biggest remaining number bubbles to the end."}]
    n = len(arr)
    done: list[int] = []
    comparisons = swaps = 0
    for p in range(n - 1):
        swapped = False
        steps.append({"frame": len(frames), "caption": f"Pass {p + 1}", "narration": f"Pass {p + 1} starts."})
        for i in range(n - 1 - p):
            comparisons += 1
            frames.append(_af(arr, {"i": i, "i+1": i + 1}, [i, i + 1], done, compare=[i, i + 1]))
            if arr[i] > arr[i + 1]:
                arr[i], arr[i + 1] = arr[i + 1], arr[i]
                swaps += 1
                swapped = True
                frames.append(_af(arr, {"i": i, "i+1": i + 1}, [i, i + 1], done))
        done = list(range(n - 1 - p, n))
        frames.append(_af(arr, {}, [], done))
        if not swapped:
            steps.append({"frame": len(frames) - 1, "caption": "No swaps: sorted early",
                          "narration": "A whole pass without any swap means the list is already sorted, so we stop early."})
            break
    done = list(range(n))
    frames.append(_af(arr, {}, [], done))
    steps.append({"frame": len(frames) - 1, "caption": "Sorted!",
                  "narration": f"Done: {comparisons} comparisons and {swaps} swaps. Bubble sort is simple but slow on big "
                               "lists, because it can need about n squared comparisons.",
                  "question": {"prompt": "After the first pass of bubble sort, which number is guaranteed to be in its final place?",
                               "options": ["The smallest", "The largest", "The middle one", "None"], "answer_index": 1,
                               "explanation": "Each pass carries the largest remaining number to the end of the unsorted part."}})
    return {}, frames, steps


def insertion_sort(params: dict) -> tuple[dict, Frames, Steps]:
    arr = _parse_ints(params.get("values", ""), [12, 11, 13, 5, 6, 3])[:12]
    frames: Frames = [_af(arr, {}, [], [0])]
    steps: Steps = [{"frame": 0, "caption": "Start", "narration": "Insertion sort works like sorting playing cards in your hand: "
                     "take the next card and slide it left until it fits."}]
    for i in range(1, len(arr)):
        key = arr[i]
        steps.append({"frame": len(frames), "caption": f"Insert {key}", "narration": f"Take {key} and slide it left past "
                      "bigger numbers."})
        frames.append(_af(arr, {"key": i}, [i], list(range(i))))
        j = i
        while j > 0 and arr[j - 1] > arr[j]:  # swap the card left past each bigger one
            frames.append(_af(arr, {"key": j, "j": j - 1}, [j - 1, j], list(range(i + 1)), compare=[j - 1, j]))
            arr[j - 1], arr[j] = arr[j], arr[j - 1]
            j -= 1
            frames.append(_af(arr, {"key": j}, [j], list(range(i + 1))))
        frames.append(_af(arr, {"placed": j}, [j], list(range(i + 1))))
    steps.append({"frame": len(frames) - 1, "caption": "Sorted!", "narration": "Every card is in place. Insertion sort is fast "
                  "when the list is already nearly sorted."})
    return {}, frames, steps


def selection_sort(params: dict) -> tuple[dict, Frames, Steps]:
    arr = _parse_ints(params.get("values", ""), [64, 25, 12, 22, 11])[:12]
    frames: Frames = [_af(arr)]
    steps: Steps = [{"frame": 0, "caption": "Start", "narration": "Selection sort finds the smallest remaining number and "
                     "swaps it to the front, one position at a time."}]
    n = len(arr)
    for i in range(n - 1):
        m = i
        steps.append({"frame": len(frames), "caption": f"Find the smallest from index {i}",
                      "narration": f"Scan from index {i} to the end for the smallest value."})
        for j in range(i + 1, n):
            frames.append(_af(arr, {"min": m, "j": j}, [m, j], list(range(i)), compare=[m, j]))
            if arr[j] < arr[m]:
                m = j
        arr[i], arr[m] = arr[m], arr[i]
        frames.append(_af(arr, {"i": i}, [i], list(range(i + 1))))
    frames.append(_af(arr, {}, [], list(range(n))))
    steps.append({"frame": len(frames) - 1, "caption": "Sorted!", "narration": "All numbers are in order."})
    return {}, frames, steps


# ------------------------------------------------------------------ data structures (graph frames)
def _gf(nodes, edges, note=None) -> dict:
    f = {"nodes": nodes, "edges": edges}
    if note:
        f["note"] = note
    return f


def stack(params: dict) -> tuple[dict, Frames, Steps]:
    ops = str(params.get("operations", "push 5, push 8, push 2, pop, push 7, pop")).split(",")[:14]
    items: list[str] = []
    frames: Frames = []
    steps: Steps = []

    def draw(hl_top=False, note=None):
        n = max(len(items), 1)
        nodes = [{"id": f"s{i}", "label": v, "x": 0.5, "y": 0.9 - i * (0.7 / max(n, 6)),
                  **({"highlight": True} if hl_top and i == len(items) - 1 else {})} for i, v in enumerate(items)]
        if items:
            nodes.append({"id": "top", "label": "TOP", "x": 0.8, "y": nodes[-1]["y"]})
        edges = [{"from": "top", "to": nodes[-2]["id"] if len(nodes) > 1 else "top"}] if items else []
        return _gf(nodes, edges, note)

    frames.append(draw(note="empty stack"))
    steps.append({"frame": 0, "caption": "A stack: Last In, First Out",
                  "narration": "A stack is like a pile of plates. You can only add or remove from the top."})
    for op in ops:
        op = op.strip().lower()
        if op.startswith("push"):
            val = op[4:].strip() or "?"
            items.append(val[:6])
            steps.append({"frame": len(frames), "caption": f"push {val}", "narration": f"Push {val}: it goes on top."})
            frames.append(draw(True, f"pushed {val}"))
        elif op.startswith("pop"):
            if not items:
                steps.append({"frame": len(frames), "caption": "pop on empty stack!",
                              "narration": "Popping an empty stack is an error, called stack underflow."})
                frames.append(draw(note="underflow!"))
                continue
            val = items.pop()
            steps.append({"frame": len(frames), "caption": f"pop → {val}", "narration": f"Pop removes the top item, {val}."})
            frames.append(draw(True, f"popped {val}"))
    steps.append({"frame": len(frames) - 1, "caption": "Done", "narration": "Notice the last thing pushed is always the "
                  "first thing popped.", "question": {
                      "prompt": "You push A, then B, then C. What does pop return?", "options": ["A", "B", "C"],
                      "answer_index": 2, "explanation": "Last in, first out: C was pushed last."}})
    return {}, frames, steps


def queue(params: dict) -> tuple[dict, Frames, Steps]:
    ops = str(params.get("operations", "enqueue A, enqueue B, enqueue C, dequeue, enqueue D, dequeue")).split(",")[:14]
    items: list[str] = []
    frames: Frames = []
    steps: Steps = []

    def draw(hl=None, note=None):
        n = max(len(items), 1)
        nodes = [{"id": f"q{i}", "label": v, "x": 0.15 + i * (0.7 / max(n - 1, 5)), "y": 0.5,
                  **({"highlight": True} if hl == i else {})} for i, v in enumerate(items)]
        edges = [{"from": f"q{i}", "to": f"q{i + 1}"} for i in range(len(items) - 1)]
        if items:
            nodes += [{"id": "front", "label": "FRONT", "x": nodes[0]["x"], "y": 0.25},
                      {"id": "rear", "label": "REAR", "x": nodes[-1]["x"], "y": 0.75}]
            edges += [{"from": "front", "to": "q0"}, {"from": "rear", "to": f"q{len(items) - 1}"}]
        return _gf(nodes, edges, note)

    frames.append(draw(note="empty queue"))
    steps.append({"frame": 0, "caption": "A queue: First In, First Out",
                  "narration": "A queue is like the line at a ticket counter: join at the rear, leave from the front."})
    for op in ops:
        op = op.strip().lower()
        if op.startswith("enqueue"):
            val = op[7:].strip().upper() or "?"
            items.append(val[:6])
            steps.append({"frame": len(frames), "caption": f"enqueue {val}", "narration": f"{val} joins at the rear."})
            frames.append(draw(len(items) - 1, f"enqueued {val}"))
        elif op.startswith("dequeue"):
            if not items:
                steps.append({"frame": len(frames), "caption": "dequeue on empty queue!",
                              "narration": "There's nobody in line, so dequeue fails (underflow)."})
                frames.append(draw(note="underflow!"))
                continue
            val = items.pop(0)
            steps.append({"frame": len(frames), "caption": f"dequeue → {val}", "narration": f"{val} leaves from the front."})
            frames.append(draw(0 if items else None, f"dequeued {val}"))
    steps.append({"frame": len(frames) - 1, "caption": "Done", "narration": "Whoever came first is served first."})
    return {}, frames, steps


def linked_list(params: dict) -> tuple[dict, Frames, Steps]:
    vals = [str(v) for v in _parse_ints(params.get("values", ""), [4, 9, 15])][:7]
    insert = int(params.get("insert", 12))
    frames: Frames = []
    steps: Steps = []

    def draw(lst, hl=None, note=None, extra=None):
        n = len(lst)
        nodes = [{"id": f"n{i}", "label": v, "x": 0.1 + i * (0.75 / max(n - 1, 4)), "y": 0.5,
                  **({"highlight": True} if hl == i else {})} for i, v in enumerate(lst)]
        nodes.append({"id": "null", "label": "None", "x": min(0.95, 0.1 + n * (0.75 / max(n - 1, 4))), "y": 0.5})
        nodes.append({"id": "head", "label": "head", "x": 0.1, "y": 0.2})
        edges = [{"from": f"n{i}", "to": f"n{i + 1}", "label": "next"} for i in range(n - 1)]
        edges.append({"from": f"n{n - 1}" if n else "head", "to": "null", "label": "next" if n else ""})
        edges.append({"from": "head", "to": "n0" if n else "null"})
        if extra:
            nodes.append(extra[0])
            edges.extend(extra[1])
        return _gf(nodes, edges, note)

    frames.append(draw(vals))
    steps.append({"frame": 0, "caption": "A linked list", "narration": "Each node holds a value and an arrow, called next, to "
                  "the following node. The list is reached from head and ends at None."})
    for i in range(len(vals)):
        steps.append({"frame": len(frames), "caption": f"Visit node {i}", "narration": f"Following next pointers: {vals[i]}."})
        frames.append(draw(vals, i))
    # insert in sorted position (if list sorted) else at end
    pos = next((i for i, v in enumerate(vals) if int(v) > insert), len(vals))
    new = {"id": "new", "label": str(insert), "x": 0.1 + max(pos - 0.5, 0) * (0.75 / max(len(vals) - 1, 4)), "y": 0.8,
           "highlight": True}
    links = [{"from": "new", "to": f"n{pos}" if pos < len(vals) else "null", "label": "next"}]
    steps.append({"frame": len(frames), "caption": f"Insert {insert}: point new node to the next one",
                  "narration": f"To insert {insert}, first point the new node's next at the node after it. Do this first so "
                               "we don't lose the rest of the list."})
    frames.append(draw(vals, None, "step 1: new.next = following node", (new, links)))
    vals2 = vals[:pos] + [str(insert)] + vals[pos:]
    steps.append({"frame": len(frames), "caption": "Then relink the previous node",
                  "narration": "Then change the previous node's next to the new node. No shifting of other elements is needed.",
                  "question": {"prompt": "Why do we set new.next before changing prev.next?",
                               "options": ["It's faster", "Otherwise we'd lose the link to the rest of the list",
                                           "Python requires it"], "answer_index": 1,
                               "explanation": "If prev.next is overwritten first, nothing points to the rest of the list anymore."}})
    frames.append(draw(vals2, pos, f"inserted {insert} at position {pos}"))
    return {}, frames, steps


def bst(params: dict) -> tuple[dict, Frames, Steps]:
    vals = _parse_ints(params.get("values", ""), [50, 30, 70, 20, 40, 60, 80])[:12]
    find = int(params.get("find", 60))
    tree: dict[int, tuple[int | None, int | None]] = {}
    root: int | None = None
    frames: Frames = []
    steps: Steps = []

    def layout(hl: set[int] | None = None, note=None) -> dict:
        nodes, edges, pos = [], [], {}

        def place(v, depth, lo, hi):
            if v is None:
                return
            x = (lo + hi) / 2
            pos[v] = (x, 0.1 + depth * 0.2)
            left, right = tree[v]
            place(left, depth + 1, lo, x)
            place(right, depth + 1, x, hi)
        place(root, 0, 0.0, 1.0)
        for v, (x, y) in pos.items():
            nodes.append({"id": f"v{v}", "label": str(v), "x": round(x, 4), "y": round(min(y, 0.95), 4),
                          **({"highlight": True} if hl and v in hl else {})})
            for c in tree[v]:
                if c is not None:
                    edges.append({"from": f"v{v}", "to": f"v{c}"})
        return _gf(nodes, edges, note)

    steps.append({"frame": 0, "caption": "Binary search tree rule", "narration": "In a binary search tree, everything in the "
                  "left subtree is smaller, and everything in the right subtree is bigger."})
    frames.append(layout(note="empty tree"))
    for v in vals:
        if v in tree:
            continue
        path = []
        if root is None:
            root = v
            tree[v] = (None, None)
        else:
            cur = root
            while True:
                path.append(cur)
                left, right = tree[cur]
                if v < cur:
                    if left is None:
                        tree[cur] = (v, right)
                        break
                    cur = left
                else:
                    if right is None:
                        tree[cur] = (left, v)
                        break
                    cur = right
            tree[v] = (None, None)
        steps.append({"frame": len(frames), "caption": f"Insert {v}",
                      "narration": f"Insert {v}: " + (" then ".join(f"{'left' if v < p else 'right'} of {p}" for p in path)
                                                      if path else "it becomes the root.")})
        frames.append(layout(set(path) | {v}, f"inserted {v}"))
    # search
    cur, path = root, []
    steps.append({"frame": len(frames), "caption": f"Search for {find}", "narration": f"Now search for {find}. At each node "
                  "we go left if it's smaller, right if it's bigger."})
    found = False
    while cur is not None:
        path.append(cur)
        frames.append(layout(set(path), f"visiting {cur}"))
        if cur == find:
            found = True
            break
        cur = tree[cur][0] if find < cur else tree[cur][1]
    steps.append({"frame": len(frames) - 1, "caption": "Found!" if found else "Not found",
                  "narration": (f"Found {find} in {len(path)} steps" if found else f"{find} isn't in the tree; checked {len(path)} "
                                "nodes") + ". In a balanced tree that's about log2 of n steps."})
    return {}, frames, steps
