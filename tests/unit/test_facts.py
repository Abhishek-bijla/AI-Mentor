"""Facts the app works out for the model. A wrong fact is worse than none, so unclear messages must give none."""
import itertools
import random

import pytest

from modules.tutor.facts import code_in, known


@pytest.mark.parametrize("message,part", [
    ("An item weighs 2 and has value 3. The capacity is 4 and each item can be used once. What is the best value?", "The best value is 3, taking (weight 2, value 3), total weight 2."),
    ("0/1 knapsack: weights 2, 3, 4, 5 with values 3, 4, 5, 6 and capacity 5. Which items?", "The best value is 7, taking (weight 2, value 3) and (weight 3, value 4), total weight 5."),
    ("Capacity is 4 and one item weighs 2 with value 3. In 0/1 knapsack I took it twice, so I got 6.", "The best value is 3"),
    ("0/1 knapsack with weights = [2, 3], values = [3, 4], capacity = 1", "The best value is 0: no item fits."),
    ("What does this print?\n\na = [[0], [1]]\nb = a.copy()\nb[0].append(9)\nprint(a)", "[[0, 9], [1]]"),
    ("Why?\n```python\nx = [1]\ny = x\ny.append(2)\nprint(x)\n```", "[1, 2]"),
    ("def f(n):\n    return 1 if n == 0 else n * f(n - 1)\n\nprint(f(4))\nWhat is printed?", "24"),
])
def test_known_results(message, part):
    assert part in known(message)


@pytest.mark.parametrize("message", [
    "What is 0/1 knapsack?", "0/1 knapsack: weights 2, 3 and values 3, capacity 5",            # one value is missing
    "Unbounded knapsack: weights 2, 3, values 3, 4, capacity 5", "Weights 2, 3, values 3, 4, capacity 5, items can be repeated once",
    "0/1 knapsack: weights 2.5, 3 values 3, 4 capacity 5", "Weights 2, 3, values 3, 4, capacity 5. Best value?",  # not said to be 0/1
    "0/1 knapsack weights 2, 3, values 3, 4, capacity 5.5",
    "import os\nprint(os.getcwd())", "while True:\n    print(1)", "a = 1\nb = 2", "print the list for me", "x = 1\nprint(y)",
])
def test_unclear_messages_give_no_fact(message):
    assert known(message) == ""


def test_a_changed_capacity_uses_the_earlier_numbers():
    first = "0/1 knapsack: weights 2 and 3, values 3 and 4, capacity 5. What is the best value?"
    assert "The best value is 4, taking (weight 3, value 4)" in known("What if the capacity is 4?", [first])
    assert known("What if the capacity is 4?") == ""


def test_same_as_trying_every_choice():
    rng = random.Random(4)
    for _ in range(200):
        n, cap = rng.randint(1, 6), rng.randint(1, 20)
        w, v = [rng.randint(1, 9) for _ in range(n)], [rng.randint(0, 20) for _ in range(n)]
        best = max(sum(v[i] for i in c) for r in range(n + 1) for c in itertools.combinations(range(n), r) if sum(w[i] for i in c) <= cap)
        assert f"The best value is {best}" in known(f"0/1 knapsack weights {', '.join(map(str, w))}; values {', '.join(map(str, v))}; capacity {cap}")


def test_prose_is_not_code():
    assert code_in("hello\nthere") == ""
