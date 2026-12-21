"""Curated Python track. Every code exercise has a reference solution and every predict_output
exercise's answer is computed by MiniPy at load time, so the answer key is verified, not hand-typed.

Exercise fields:
  id, title, kind (code|predict_output|mcq|short_answer), difficulty (easy|medium|hard), prompt, hints[]
  code:            starter_code, function_name, tests [(args_tuple, expected)], solution
  predict_output:  code
  mcq:             options, answer_index
  short_answer:    accepted [strings]
  flags:           transfer=True (unaided transfer problem), review=True (held back for spaced review)
"""

SKILLS = [
    # ------------------------------------------------------------------ basics
    {
        "id": "py.basics", "name": "Variables & Printing", "domain": "python", "requires": [],
        "description": "Store values in named boxes and show them on screen.",
        "lesson": {
            "title": "Variables are labelled boxes",
            "analogy": "A **variable** is like a labelled box on a shelf. `age = 19` puts the number 19 into a box "
                       "labelled `age`. Later you can look inside the box (`print(age)`) or replace what's inside "
                       "(`age = 20`). The box keeps only the *latest* thing you put in.",
            "explanation": "- `=` means **store**, not *equals*. The right side is worked out first, then stored.\n"
                           "- `print(x)` shows a value. `print(a, b)` puts a space between them.\n"
                           "- Numbers: `+ - * /`. `//` is whole-number division, `%` is the remainder.\n"
                           "- Text (a **string**) goes in quotes: `\"hello\"`. `\"3\" + \"4\"` is `\"34\"`, "
                           "but `3 + 4` is `7`.",
            "worked_example": {
                "code": "apples = 5\napples = apples + 2\nprint(\"Apples:\", apples)\nprint(17 // 5, 17 % 5)",
                "walkthrough": "Line 1 stores 5. Line 2 reads 5, adds 2 and stores 7 back in the same box. "
                               "Line 3 prints `Apples: 7`. Line 4: 17 split into groups of 5 is 3 groups, with "
                               "2 left over, so it prints `3 2`.",
            },
        },
        "exercises": [
            {"id": "py.basics.e1", "title": "Reassigning a box", "kind": "predict_output", "difficulty": "easy",
             "prompt": "What does this program print?",
             "code": "x = 4\nx = x * 3\nprint(x)",
             "hints": ["Work line by line. What is in `x` after line 1?",
                       "Line 2 reads the old value, multiplies by 3, and stores the result back in `x`."]},
            {"id": "py.basics.e2", "title": "Remainder", "kind": "mcq", "difficulty": "easy",
             "prompt": "What is the value of `23 % 5`?",
             "options": ["4", "3", "4.6", "5"], "answer_index": 1,
             "hints": ["`%` gives the remainder after division.", "5 goes into 23 four times (20). What's left?"]},
            {"id": "py.basics.e3", "title": "Seconds to minutes", "kind": "code", "difficulty": "medium",
             "prompt": "Write `to_minutes(seconds)` that returns a string like `\"2m 5s\"` for 125 seconds.",
             "starter_code": "def to_minutes(seconds):\n    # use // and %\n    pass\n",
             "function_name": "to_minutes",
             "tests": [((125,), "2m 5s"), ((60,), "1m 0s"), ((59,), "0m 59s"), ((3600,), "60m 0s")],
             "solution": "def to_minutes(seconds):\n    return str(seconds // 60) + \"m \" + str(seconds % 60) + \"s\"\n",
             "hints": ["Minutes = whole groups of 60 → `seconds // 60`.",
                       "Leftover seconds → `seconds % 60`.",
                       "Turn numbers into text with `str(...)` and join pieces with `+`."]},
            {"id": "py.basics.e4", "title": "Text vs numbers", "kind": "predict_output", "difficulty": "medium",
             "prompt": "What does this print? Write each line exactly.",
             "code": "a = \"3\"\nb = \"4\"\nprint(a + b)\nprint(int(a) + int(b))",
             "hints": ["Quotes make a string. Adding strings glues them together.",
                       "`int(...)` turns text into a number."]},
            {"id": "py.basics.e5", "title": "Swap two values", "kind": "code", "difficulty": "hard",
             "transfer": True,
             "prompt": "Write `swap_pair(a, b)` that returns the tuple `(b, a)`. Then think: how would you swap "
                       "two variables without a third box?",
             "starter_code": "def swap_pair(a, b):\n    pass\n", "function_name": "swap_pair",
             "tests": [((1, 2), (2, 1)), (("x", "y"), ("y", "x")), ((0, 0), (0, 0))],
             "solution": "def swap_pair(a, b):\n    a, b = b, a\n    return (a, b)\n",
             "hints": ["Python can assign two boxes at once: `a, b = b, a`.", "Return them as `(a, b)`."]},
            {"id": "py.basics.r1", "title": "Review: integer division", "kind": "predict_output",
             "difficulty": "easy", "review": True, "prompt": "What does this print?",
             "code": "n = 29\nprint(n // 10, n % 10)",
             "hints": ["`//` gives whole groups of 10, `%` gives what's left."]},
            {"id": "py.basics.r2", "title": "Review: total cost", "kind": "code", "difficulty": "medium",
             "review": True, "prompt": "Write `total_cost(price, qty)` that returns price × qty.",
             "starter_code": "def total_cost(price, qty):\n    pass\n", "function_name": "total_cost",
             "tests": [((10, 3), 30), ((0, 5), 0), ((7, 1), 7)],
             "solution": "def total_cost(price, qty):\n    return price * qty\n",
             "hints": ["Use `*` and `return`."]},
        ],
    },
    # ------------------------------------------------------------------ conditionals
    {
        "id": "py.conditionals", "name": "Decisions (if / else)", "domain": "python", "requires": ["py.basics"],
        "description": "Make the program choose what to do.",
        "lesson": {
            "title": "if/else is a fork in the road",
            "analogy": "Think of a railway junction. The train (your program) reaches a switch: **if** the signal "
                       "is green it goes left, **else** it goes right. `elif` adds more tracks, checked top to "
                       "bottom, and only the **first** matching track is taken.",
            "explanation": "- Comparisons give `True`/`False`: `==` (equal), `!=`, `<`, `<=`, `>`, `>=`.\n"
                           "- `=` stores, `==` compares. Mixing them up is the most common beginner error.\n"
                           "- Indentation (4 spaces) shows which lines belong to the branch.\n"
                           "- Combine conditions with `and`, `or`, `not`.",
            "worked_example": {
                "code": "marks = 72\nif marks >= 90:\n    grade = \"A\"\nelif marks >= 70:\n    grade = \"B\"\n"
                        "else:\n    grade = \"C\"\nprint(grade)",
                "walkthrough": "72 >= 90 is False, so skip. 72 >= 70 is True, so take this track: grade = \"B\". "
                               "The else is skipped because a track was already taken. It prints `B`.",
            },
        },
        "exercises": [
            {"id": "py.conditionals.e1", "title": "First match wins", "kind": "predict_output", "difficulty": "easy",
             "prompt": "What does this print?",
             "code": "t = 35\nif t > 30:\n    print(\"hot\")\nelif t > 20:\n    print(\"warm\")\nelse:\n    print(\"cool\")",
             "hints": ["Check conditions from top to bottom.", "Once a branch runs, the rest are skipped."]},
            {"id": "py.conditionals.e2", "title": "Even or odd", "kind": "code", "difficulty": "easy",
             "prompt": "Write `parity(n)` returning `\"even\"` or `\"odd\"`.",
             "starter_code": "def parity(n):\n    pass\n", "function_name": "parity",
             "tests": [((4,), "even"), ((7,), "odd"), ((0,), "even"), ((-3,), "odd")],
             "solution": "def parity(n):\n    if n % 2 == 0:\n        return \"even\"\n    return \"odd\"\n",
             "hints": ["Even numbers have remainder 0 when divided by 2.", "`n % 2 == 0` is True for even n."]},
            {"id": "py.conditionals.e3", "title": "= vs ==", "kind": "mcq", "difficulty": "easy",
             "prompt": "Which line correctly checks whether `x` is 5?",
             "options": ["if x = 5:", "if x == 5:", "if x === 5:", "if (x) 5:"], "answer_index": 1,
             "hints": ["One `=` stores a value. Comparing needs two."]},
            {"id": "py.conditionals.e4", "title": "Leap year", "kind": "code", "difficulty": "hard",
             "prompt": "Write `is_leap(year)`: divisible by 4, except centuries, unless divisible by 400.",
             "starter_code": "def is_leap(year):\n    pass\n", "function_name": "is_leap",
             "tests": [((2024,), True), ((1900,), False), ((2000,), True), ((2023,), False)],
             "solution": "def is_leap(year):\n    if year % 400 == 0:\n        return True\n    if year % 100 == 0:\n"
                         "        return False\n    return year % 4 == 0\n",
             "hints": ["Check the most specific rule first (400).", "Then centuries (100) → not leap.",
                       "Otherwise: divisible by 4?"]},
            {"id": "py.conditionals.e5", "title": "Ticket price", "kind": "code", "difficulty": "medium",
             "transfer": True,
             "prompt": "Write `ticket(age)`: under 5 → 0, 5–17 → 50, 60 and over → 70, otherwise 100.",
             "starter_code": "def ticket(age):\n    pass\n", "function_name": "ticket",
             "tests": [((3,), 0), ((5,), 50), ((17,), 50), ((18,), 100), ((60,), 70), ((45,), 100)],
             "solution": "def ticket(age):\n    if age < 5:\n        return 0\n    elif age <= 17:\n        return 50\n"
                         "    elif age >= 60:\n        return 70\n    return 100\n",
             "hints": ["Order your checks from youngest upward.", "Watch the edges: is 17 included? Is 60?"]},
            {"id": "py.conditionals.r1", "title": "Review: max of two", "kind": "code", "difficulty": "easy",
             "review": True, "prompt": "Write `bigger(a, b)` without using `max`.",
             "starter_code": "def bigger(a, b):\n    pass\n", "function_name": "bigger",
             "tests": [((3, 9), 9), ((9, 3), 9), ((4, 4), 4)],
             "solution": "def bigger(a, b):\n    if a > b:\n        return a\n    return b\n",
             "hints": ["Compare with `>` and return the right one."]},
            {"id": "py.conditionals.r2", "title": "Review: and/or", "kind": "predict_output", "difficulty": "medium",
             "review": True, "prompt": "What does this print?",
             "code": "a = 5\nb = 0\nprint(a > 3 and b > 3)\nprint(a > 3 or b > 3)",
             "hints": ["`and` needs both True; `or` needs at least one."]},
        ],
    },
    # ------------------------------------------------------------------ loops
    {
        "id": "py.loops", "name": "Loops", "domain": "python", "requires": ["py.conditionals"],
        "description": "Repeat work without copy-pasting.",
        "lesson": {
            "title": "Loops are a playlist on repeat",
            "analogy": "A `for` loop is like a playlist: it plays each song (item) one at a time, in order, then "
                       "stops. A `while` loop is like 'keep playing **while** the party is on'. It checks the "
                       "condition before every song, and if the condition never becomes false, it never stops.",
            "explanation": "- `for i in range(5):` gives i = 0,1,2,3,4 (5 is **not** included).\n"
                           "- `range(a, b)` goes from a up to b−1; `range(a, b, step)` jumps by step.\n"
                           "- An **accumulator** collects a result: start `total = 0`, then add inside the loop.\n"
                           "- `break` leaves the loop early; `continue` skips to the next round.",
            "worked_example": {
                "code": "total = 0\nfor n in range(1, 4):\n    total = total + n\nprint(total)",
                "walkthrough": "range(1, 4) gives 1, 2, 3. total goes 0 → 1 → 3 → 6. It prints `6`. Use "
                               "**Run (MiniPy)** with trace on to watch `total` change step by step.",
            },
        },
        "exercises": [
            {"id": "py.loops.e1", "title": "range stops early", "kind": "predict_output", "difficulty": "easy",
             "prompt": "What does this print?",
             "code": "for i in range(2, 6):\n    print(i)",
             "hints": ["range(2, 6) starts at 2.", "The end number (6) is not included."]},
            {"id": "py.loops.e2", "title": "Sum to n", "kind": "code", "difficulty": "easy",
             "prompt": "Write `sum_to(n)` that returns 1 + 2 + … + n using a loop.",
             "starter_code": "def sum_to(n):\n    total = 0\n    # loop here\n    return total\n",
             "function_name": "sum_to",
             "tests": [((1,), 1), ((4,), 10), ((10,), 55), ((0,), 0)],
             "solution": "def sum_to(n):\n    total = 0\n    for i in range(1, n + 1):\n        total += i\n    return total\n",
             "hints": ["You need numbers 1..n. range's end is exclusive.", "Use `range(1, n + 1)`.",
                       "Inside the loop: `total = total + i`."]},
            {"id": "py.loops.e3", "title": "Count vowels", "kind": "code", "difficulty": "medium",
             "prompt": "Write `count_vowels(word)` that counts a, e, i, o, u (lowercase).",
             "starter_code": "def count_vowels(word):\n    pass\n", "function_name": "count_vowels",
             "tests": [(("banana",), 3), (("sky",), 0), (("education",), 5), (("",), 0)],
             "solution": "def count_vowels(word):\n    c = 0\n    for ch in word:\n        if ch in \"aeiou\":\n"
                         "            c += 1\n    return c\n",
             "hints": ["A for loop can walk through each letter of a string.",
                       "`ch in \"aeiou\"` checks whether a letter is a vowel.", "Keep a counter that starts at 0."]},
            {"id": "py.loops.e4", "title": "While countdown", "kind": "predict_output", "difficulty": "medium",
             "prompt": "What does this print?",
             "code": "n = 10\nwhile n > 0:\n    print(n)\n    n = n - 4",
             "hints": ["Check the condition before each round.", "n goes 10 → 6 → 2 → ?"]},
            {"id": "py.loops.e5", "title": "First multiple", "kind": "code", "difficulty": "hard", "transfer": True,
             "prompt": "Write `first_multiple(start, k)` that returns the first number ≥ start divisible by k.",
             "starter_code": "def first_multiple(start, k):\n    pass\n", "function_name": "first_multiple",
             "tests": [((10, 3), 12), ((12, 3), 12), ((1, 7), 7), ((50, 25), 50)],
             "solution": "def first_multiple(start, k):\n    n = start\n    while n % k != 0:\n        n += 1\n    return n\n",
             "hints": ["Start at `start` and move up one at a time.", "Stop when `n % k == 0`.",
                       "A while loop fits: you don't know how many steps you'll need."]},
            {"id": "py.loops.r1", "title": "Review: product", "kind": "code", "difficulty": "medium",
             "review": True, "prompt": "Write `factorial(n)` with a loop (factorial(0) = 1).",
             "starter_code": "def factorial(n):\n    pass\n", "function_name": "factorial",
             "tests": [((0,), 1), ((1,), 1), ((5,), 120), ((6,), 720)],
             "solution": "def factorial(n):\n    p = 1\n    for i in range(2, n + 1):\n        p *= i\n    return p\n",
             "hints": ["An accumulator for multiplication starts at 1, not 0."]},
            {"id": "py.loops.r2", "title": "Review: step", "kind": "predict_output", "difficulty": "easy",
             "review": True, "prompt": "What does this print?", "code": "for i in range(0, 10, 3):\n    print(i)",
             "hints": ["The third number in range is the jump size."]},
        ],
    },
    # ------------------------------------------------------------------ strings
    {
        "id": "py.strings", "name": "Strings", "domain": "python", "requires": ["py.basics"],
        "description": "Work with text: index, slice, and transform it.",
        "lesson": {
            "title": "A string is a row of lettered tiles",
            "analogy": "Picture Scrabble tiles in a row, numbered from **0**. `word[0]` is the first tile. "
                       "Negative numbers count from the end: `word[-1]` is the last tile. A **slice** "
                       "`word[1:4]` picks up tiles 1, 2 and 3 (it stops *before* 4).",
            "explanation": "- `len(s)` is the number of tiles.\n- `s.upper()`, `s.lower()`, `s.strip()`, "
                           "`s.replace(a, b)` make **new** strings; the original never changes.\n"
                           "- `s.split()` breaks text into a list of words; `\"-\".join(list)` glues them back.\n"
                           "- f-strings: `f\"Hi {name}\"` puts values into text.",
            "worked_example": {
                "code": "w = \"python\"\nprint(w[0], w[-1])\nprint(w[1:4])\nprint(w.upper())",
                "walkthrough": "Tiles: p0 y1 t2 h3 o4 n5. w[0] is `p`, w[-1] is `n`. w[1:4] takes tiles 1–3: "
                               "`yth`. upper() gives `PYTHON`.",
            },
        },
        "exercises": [
            {"id": "py.strings.e1", "title": "Index and slice", "kind": "predict_output", "difficulty": "easy",
             "prompt": "What does this print?", "code": "s = \"KIIT Bhubaneswar\"\nprint(s[0:4])\nprint(s[-3:])",
             "hints": ["Slices stop before the end index.", "`s[-3:]` means the last 3 characters."]},
            {"id": "py.strings.e2", "title": "Reverse a word", "kind": "code", "difficulty": "easy",
             "prompt": "Write `reverse(s)` that returns the string backwards.",
             "starter_code": "def reverse(s):\n    pass\n", "function_name": "reverse",
             "tests": [(("abc",), "cba"), (("racecar",), "racecar"), (("",), "")],
             "solution": "def reverse(s):\n    return s[::-1]\n",
             "hints": ["A slice can have a step: `s[::step]`.", "A step of -1 walks backwards."]},
            {"id": "py.strings.e3", "title": "Palindrome check", "kind": "code", "difficulty": "medium",
             "prompt": "Write `is_palindrome(s)`, ignoring case and spaces. \"Never odd or even\" → True.",
             "starter_code": "def is_palindrome(s):\n    pass\n", "function_name": "is_palindrome",
             "tests": [(("Never odd or even",), True), (("hello",), False), (("A",), True), (("Ab ba",), True)],
             "solution": "def is_palindrome(s):\n    t = s.lower().replace(\" \", \"\")\n    return t == t[::-1]\n",
             "hints": ["Clean first: lower() and remove spaces with replace(\" \", \"\").",
                       "Then compare the cleaned text with its reverse."]},
            {"id": "py.strings.e4", "title": "Strings don't change", "kind": "mcq", "difficulty": "medium",
             "prompt": "After `s = \"hi\"` and then `s.upper()`, what is `s`?",
             "options": ["\"HI\"", "\"hi\"", "an error", "None"], "answer_index": 1,
             "hints": ["String methods return a new string.", "Nothing was stored back into s."]},
            {"id": "py.strings.e5", "title": "Initials", "kind": "code", "difficulty": "hard", "transfer": True,
             "prompt": "Write `initials(name)`: \"abhishek kumar bijla\" → \"A.K.B.\"",
             "starter_code": "def initials(name):\n    pass\n", "function_name": "initials",
             "tests": [(("abhishek kumar bijla",), "A.K.B."), (("ada lovelace",), "A.L."), (("guido",), "G.")],
             "solution": "def initials(name):\n    out = \"\"\n    for part in name.split():\n"
                         "        out += part[0].upper() + \".\"\n    return out\n",
             "hints": ["`name.split()` gives a list of words.", "Take `[0]` of each word and upper() it.",
                       "Build the answer with `+=`."]},
            {"id": "py.strings.r1", "title": "Review: word count", "kind": "code", "difficulty": "easy",
             "review": True, "prompt": "Write `word_count(text)` returning how many words are in text.",
             "starter_code": "def word_count(text):\n    pass\n", "function_name": "word_count",
             "tests": [(("hello world",), 2), (("  spaced   out  ",), 2), (("",), 0)],
             "solution": "def word_count(text):\n    return len(text.split())\n",
             "hints": ["split() with no argument handles extra spaces."]},
            {"id": "py.strings.r2", "title": "Review: f-string", "kind": "predict_output", "difficulty": "medium",
             "review": True, "prompt": "What does this print?",
             "code": "name = \"Ravi\"\nscore = 7\nprint(f\"{name} scored {score * 10}%\")",
             "hints": ["Expressions inside { } are evaluated."]},
        ],
    },
    # ------------------------------------------------------------------ lists
    {
        "id": "py.lists", "name": "Lists", "domain": "python", "requires": ["py.loops"],
        "description": "Keep many values in order and process them.",
        "lesson": {
            "title": "A list is a train of carriages",
            "analogy": "A list is a train. Each carriage holds one value and has a number starting at 0. You can "
                       "attach a carriage at the end (`append`), unhook one (`pop`), or swap what's inside a "
                       "carriage (`nums[2] = 9`). Unlike strings, lists **can** be changed in place.",
            "explanation": "- Create: `nums = [3, 1, 4]`. Length: `len(nums)`.\n- Loop: `for x in nums:`.\n"
                           "- Useful: `append`, `pop`, `sorted(nums)` (new list), `nums.sort()` (in place), "
                           "`sum`, `min`, `max`.\n- List comprehension: `[x * 2 for x in nums if x > 1]`.",
            "worked_example": {
                "code": "nums = [3, 1, 4]\nnums.append(1)\nnums[0] = 10\nprint(nums, len(nums))\n"
                        "print([n * n for n in nums if n > 1])",
                "walkthrough": "After append: [3, 1, 4, 1]. nums[0] = 10 → [10, 1, 4, 1], length 4. The "
                               "comprehension keeps values > 1 (10, 4) and squares them: [100, 16].",
            },
        },
        "exercises": [
            {"id": "py.lists.e1", "title": "Append and index", "kind": "predict_output", "difficulty": "easy",
             "prompt": "What does this print?", "code": "a = [5, 6]\na.append(7)\nprint(a[-1], len(a))",
             "hints": ["append adds to the end.", "-1 is the last item."]},
            {"id": "py.lists.e2", "title": "Average", "kind": "code", "difficulty": "easy",
             "prompt": "Write `average(nums)` returning the mean. Return 0 for an empty list.",
             "starter_code": "def average(nums):\n    pass\n", "function_name": "average",
             "tests": [(([2, 4, 6],), 4.0), (([5],), 5.0), (([],), 0)],
             "solution": "def average(nums):\n    if len(nums) == 0:\n        return 0\n    return sum(nums) / len(nums)\n",
             "hints": ["Average = sum ÷ count.", "Dividing by zero crashes. Handle the empty list first."]},
            {"id": "py.lists.e3", "title": "Largest without max", "kind": "code", "difficulty": "medium",
             "prompt": "Write `largest(nums)` without using max(). Assume nums is not empty.",
             "starter_code": "def largest(nums):\n    pass\n", "function_name": "largest",
             "tests": [(([3, 9, 2],), 9), (([-5, -2, -8],), -2), (([7],), 7)],
             "solution": "def largest(nums):\n    best = nums[0]\n    for n in nums:\n        if n > best:\n"
                         "            best = n\n    return best\n",
             "hints": ["Keep a 'best so far'. What should it start as?",
                       "Starting at 0 fails for all-negative lists. Start with nums[0]."]},
            {"id": "py.lists.e4", "title": "Remove duplicates", "kind": "code", "difficulty": "hard",
             "prompt": "Write `unique(items)` keeping the first occurrence of each value, in order.",
             "starter_code": "def unique(items):\n    pass\n", "function_name": "unique",
             "tests": [(([1, 2, 1, 3, 2],), [1, 2, 3]), ((["a", "a"],), ["a"]), (([],), [])],
             "solution": "def unique(items):\n    out = []\n    for x in items:\n        if x not in out:\n"
                         "            out.append(x)\n    return out\n",
             "hints": ["Build a new list `out`.", "Only append x if `x not in out`."]},
            {"id": "py.lists.e5", "title": "Evens squared", "kind": "code", "difficulty": "medium", "transfer": True,
             "prompt": "Write `even_squares(nums)` returning the squares of the even numbers, in order.",
             "starter_code": "def even_squares(nums):\n    pass\n", "function_name": "even_squares",
             "tests": [(([1, 2, 3, 4],), [4, 16]), (([5, 7],), []), (([0, -2],), [0, 4])],
             "solution": "def even_squares(nums):\n    return [n * n for n in nums if n % 2 == 0]\n",
             "hints": ["Filter, then transform.", "A list comprehension does both in one line."]},
            {"id": "py.lists.r1", "title": "Review: count above", "kind": "code", "difficulty": "easy",
             "review": True, "prompt": "Write `count_above(nums, limit)`.",
             "starter_code": "def count_above(nums, limit):\n    pass\n", "function_name": "count_above",
             "tests": [(([1, 5, 9], 4), 2), (([], 0), 0), (([3, 3], 3), 0)],
             "solution": "def count_above(nums, limit):\n    c = 0\n    for n in nums:\n        if n > limit:\n"
                         "            c += 1\n    return c\n",
             "hints": ["Counter + loop + if."]},
            {"id": "py.lists.r2", "title": "Review: sorted vs sort", "kind": "predict_output", "difficulty": "medium",
             "review": True, "prompt": "What does this print?",
             "code": "a = [3, 1, 2]\nb = sorted(a)\nprint(a)\na.sort()\nprint(a, b)",
             "hints": ["sorted() makes a new list; .sort() changes the list itself."]},
        ],
    },
    # ------------------------------------------------------------------ functions
    {
        "id": "py.functions", "name": "Functions", "domain": "python", "requires": ["py.loops"],
        "description": "Package steps into reusable, named machines.",
        "lesson": {
            "title": "A function is a vending machine",
            "analogy": "A function is like a vending machine. You put something in (the **arguments**), it does "
                       "its job inside, and it hands something back (the **return value**). `print` only shows "
                       "something on the machine's screen. It doesn't hand you anything. A function with no "
                       "`return` hands back `None`.",
            "explanation": "- Define: `def area(w, h):` then an indented body.\n"
                           "- `return` hands a value back **and stops** the function immediately.\n"
                           "- Variables made inside a function are local; they vanish when it ends.\n"
                           "- Default values: `def greet(name, polite=True):`.",
            "worked_example": {
                "code": "def area(w, h):\n    return w * h\n\nx = area(3, 4)\nprint(x + 1)",
                "walkthrough": "Calling area(3, 4) sets w=3, h=4, returns 12. x is 12, so it prints `13`.",
            },
        },
        "exercises": [
            {"id": "py.functions.e1", "title": "print vs return", "kind": "predict_output", "difficulty": "easy",
             "prompt": "What does this print? (Two lines.)",
             "code": "def f(x):\n    print(x * 2)\n\nresult = f(5)\nprint(result)",
             "hints": ["f prints something, but does it return anything?", "No return means None."]},
            {"id": "py.functions.e2", "title": "Clamp", "kind": "code", "difficulty": "easy",
             "prompt": "Write `clamp(x, lo, hi)` that keeps x within [lo, hi].",
             "starter_code": "def clamp(x, lo, hi):\n    pass\n", "function_name": "clamp",
             "tests": [((5, 0, 10), 5), ((-3, 0, 10), 0), ((99, 0, 10), 10)],
             "solution": "def clamp(x, lo, hi):\n    if x < lo:\n        return lo\n    if x > hi:\n        return hi\n    return x\n",
             "hints": ["Too small → return lo.", "Too big → return hi.", "Otherwise return x."]},
            {"id": "py.functions.e3", "title": "Return stops early", "kind": "mcq", "difficulty": "medium",
             "prompt": "`def g():\\n    return 1\\n    return 2` — what does `g()` return?",
             "options": ["1", "2", "[1, 2]", "an error"], "answer_index": 0,
             "hints": ["return ends the function immediately."]},
            {"id": "py.functions.e4", "title": "Is prime", "kind": "code", "difficulty": "hard",
             "prompt": "Write `is_prime(n)`. Numbers below 2 are not prime. Only test divisors up to √n.",
             "starter_code": "def is_prime(n):\n    pass\n", "function_name": "is_prime",
             "tests": [((2,), True), ((1,), False), ((15,), False), ((97,), True), ((0,), False), ((49,), False)],
             "solution": "def is_prime(n):\n    if n < 2:\n        return False\n    d = 2\n    while d * d <= n:\n"
                         "        if n % d == 0:\n            return False\n        d += 1\n    return True\n",
             "hints": ["Handle n < 2 first.", "Try divisors d = 2, 3, … while d * d <= n.",
                       "If any divides n evenly, return False straight away."]},
            {"id": "py.functions.e5", "title": "Compose", "kind": "code", "difficulty": "medium", "transfer": True,
             "prompt": "Given `double(x)` and `inc(x)`, write `double_then_inc(x)` that uses both. "
                       "Define all three functions.",
             "starter_code": "def double(x):\n    return x * 2\n\ndef inc(x):\n    return x + 1\n\n"
                             "def double_then_inc(x):\n    pass\n",
             "function_name": "double_then_inc",
             "tests": [((3,), 7), ((0,), 1), ((-1,), -1)],
             "solution": "def double(x):\n    return x * 2\n\ndef inc(x):\n    return x + 1\n\n"
                         "def double_then_inc(x):\n    return inc(double(x))\n",
             "hints": ["The output of one function can be the input of another.", "inc(double(x))"]},
            {"id": "py.functions.r1", "title": "Review: default argument", "kind": "predict_output",
             "difficulty": "medium", "review": True, "prompt": "What does this print?",
             "code": "def greet(name, punct=\"!\"):\n    return \"Hi \" + name + punct\n\nprint(greet(\"Asha\"))\n"
                     "print(greet(\"Asha\", \"?\"))",
             "hints": ["If you don't pass punct, the default is used."]},
            {"id": "py.functions.r2", "title": "Review: absolute difference", "kind": "code", "difficulty": "easy",
             "review": True, "prompt": "Write `distance(a, b)` returning how far apart a and b are.",
             "starter_code": "def distance(a, b):\n    pass\n", "function_name": "distance",
             "tests": [((3, 8), 5), ((8, 3), 5), ((4, 4), 0)],
             "solution": "def distance(a, b):\n    return abs(a - b)\n", "hints": ["abs() removes the sign."]},
        ],
    },
    # ------------------------------------------------------------------ dicts
    {
        "id": "py.dicts", "name": "Dictionaries", "domain": "python", "requires": ["py.lists", "py.functions"],
        "description": "Look things up by name instead of position.",
        "lesson": {
            "title": "A dictionary is a phone book",
            "analogy": "A dictionary is a phone book: you look up a **key** (a name) to find its **value** (a "
                       "number). You don't care where on the page it is; you just ask by name. Keys are unique. "
                       "Writing the same name again replaces the old number.",
            "explanation": "- `ages = {\"asha\": 20, \"ravi\": 19}`; read `ages[\"asha\"]`; add `ages[\"meera\"] = 21`.\n"
                           "- Missing key with `[]` → KeyError. Use `ages.get(\"x\", 0)` for a safe default.\n"
                           "- Loop: `for name in ages:` (keys) or `for name, age in ages.items():`.\n"
                           "- Counting pattern: `counts[w] = counts.get(w, 0) + 1`.",
            "worked_example": {
                "code": "counts = {}\nfor w in [\"a\", \"b\", \"a\"]:\n    counts[w] = counts.get(w, 0) + 1\nprint(counts)",
                "walkthrough": "First 'a': get returns 0, store 1. 'b': store 1. Second 'a': get returns 1, store 2. "
                               "Prints `{'a': 2, 'b': 1}`.",
            },
        },
        "exercises": [
            {"id": "py.dicts.e1", "title": "Lookup and update", "kind": "predict_output", "difficulty": "easy",
             "prompt": "What does this print?",
             "code": "stock = {\"pen\": 3, \"book\": 1}\nstock[\"pen\"] = stock[\"pen\"] - 1\nstock[\"bag\"] = 5\n"
                     "print(stock[\"pen\"], len(stock))",
             "hints": ["Updating an existing key replaces its value.", "Assigning a new key adds an entry."]},
            {"id": "py.dicts.e2", "title": "Word frequencies", "kind": "code", "difficulty": "medium",
             "prompt": "Write `word_freq(text)` returning a dict of word → count (words split on spaces).",
             "starter_code": "def word_freq(text):\n    pass\n", "function_name": "word_freq",
             "tests": [(("to be or not to be",), {"to": 2, "be": 2, "or": 1, "not": 1}), (("",), {})],
             "solution": "def word_freq(text):\n    counts = {}\n    for w in text.split():\n"
                         "        counts[w] = counts.get(w, 0) + 1\n    return counts\n",
             "hints": ["Start with an empty dict.", "Use the counting pattern with .get(w, 0)."]},
            {"id": "py.dicts.e3", "title": "Safe lookup", "kind": "mcq", "difficulty": "easy",
             "prompt": "`d = {\"a\": 1}`. Which expression gives 0 instead of crashing for a missing key?",
             "options": ["d[\"z\"]", "d.get(\"z\", 0)", "d(\"z\")", "d.find(\"z\")"], "answer_index": 1,
             "hints": ["One of these has a 'default' argument."]},
            {"id": "py.dicts.e4", "title": "Invert a dict", "kind": "code", "difficulty": "hard",
             "prompt": "Write `invert(d)` that swaps keys and values. Assume the values are unique.",
             "starter_code": "def invert(d):\n    pass\n", "function_name": "invert",
             "tests": [(({"a": 1, "b": 2},), {1: "a", 2: "b"}), (({},), {})],
             "solution": "def invert(d):\n    out = {}\n    for k, v in d.items():\n        out[v] = k\n    return out\n",
             "hints": ["Loop with .items() to get both key and value.", "In the new dict, the value becomes the key."]},
            {"id": "py.dicts.e5", "title": "Top scorer", "kind": "code", "difficulty": "hard", "transfer": True,
             "prompt": "Write `top_scorer(scores)` returning the name with the highest score.",
             "starter_code": "def top_scorer(scores):\n    pass\n", "function_name": "top_scorer",
             "tests": [(({"asha": 80, "ravi": 95, "meera": 90},), "ravi"), (({"solo": 1},), "solo")],
             "solution": "def top_scorer(scores):\n    best = None\n    for name, s in scores.items():\n"
                         "        if best is None or s > scores[best]:\n            best = name\n    return best\n",
             "hints": ["It's the 'largest' pattern from Lists, but you track a name.",
                       "Compare scores[best] to the current score."]},
            {"id": "py.dicts.r1", "title": "Review: total stock", "kind": "code", "difficulty": "easy",
             "review": True, "prompt": "Write `total_items(stock)` summing all values.",
             "starter_code": "def total_items(stock):\n    pass\n", "function_name": "total_items",
             "tests": [(({"a": 2, "b": 3},), 5), (({},), 0)],
             "solution": "def total_items(stock):\n    return sum(stock.values())\n", "hints": [".values() gives the numbers."]},
            {"id": "py.dicts.r2", "title": "Review: items loop", "kind": "predict_output", "difficulty": "medium",
             "review": True, "prompt": "What does this print?",
             "code": "d = {\"x\": 1, \"y\": 2}\nfor k, v in d.items():\n    print(k * v)",
             "hints": ["A string times a number repeats the string."]},
        ],
    },
    # ------------------------------------------------------------------ debugging
    {
        "id": "py.debugging", "name": "Debugging", "domain": "python", "requires": ["py.functions"],
        "description": "Read error messages and find the line that's wrong.",
        "lesson": {
            "title": "Errors are clues, not insults",
            "analogy": "A bug is like a detective case. The error message is the first clue: it names the **type** "
                       "of problem and the **line** where Python noticed it. The real cause is often on that line "
                       "or a little earlier. Trace the values like a detective retracing steps.",
            "explanation": "- **SyntaxError**: Python can't read the code (missing `:`, bad indentation).\n"
                           "- **NameError**: a misspelled or undefined variable.\n"
                           "- **TypeError**: wrong kind of value, e.g. `\"3\" + 4`.\n"
                           "- **IndexError**: list position doesn't exist. **KeyError**: dict key missing.\n"
                           "- **Logic bug**: no crash, wrong answer. Trace with small inputs, and check the "
                           "*edges* (0, 1, empty, last item).",
            "worked_example": {
                "code": "nums = [4, 8]\ntotal = 0\nfor i in range(len(nums)):\n    total += nums[i]\nprint(total)",
                "walkthrough": "A common bug is `range(len(nums) + 1)`, which asks for nums[2] and raises IndexError. "
                               "range(len(nums)) gives exactly the valid positions 0 and 1.",
            },
        },
        "exercises": [
            {"id": "py.debugging.e1", "title": "Name the error", "kind": "mcq", "difficulty": "easy",
             "prompt": "What error does `print(\"Age: \" + 20)` raise?",
             "options": ["SyntaxError", "NameError", "TypeError", "IndexError"], "answer_index": 2,
             "hints": ["You're adding text and a number.", "Wrong *kind* of value → ?Error."]},
            {"id": "py.debugging.e2", "title": "Fix the off-by-one", "kind": "code", "difficulty": "medium",
             "prompt": "This should return the sum of the first n odd numbers (1 + 3 + 5 …) but it's wrong. Fix it.",
             "starter_code": "def sum_odds(n):\n    total = 0\n    for i in range(1, n):\n        total += 2 * i - 1\n"
                             "    return total\n",
             "function_name": "sum_odds", "tests": [((1,), 1), ((3,), 9), ((5,), 25), ((0,), 0)],
             "solution": "def sum_odds(n):\n    total = 0\n    for i in range(1, n + 1):\n        total += 2 * i - 1\n"
                         "    return total\n",
             "hints": ["Try n = 1 by hand. How many times does the loop run?", "range's end is exclusive."]},
            {"id": "py.debugging.e3", "title": "Fix the starting value", "kind": "code", "difficulty": "medium",
             "prompt": "`smallest` is wrong for some inputs. Find and fix the bug.",
             "starter_code": "def smallest(nums):\n    best = 0\n    for n in nums:\n        if n < best:\n"
                             "            best = n\n    return best\n",
             "function_name": "smallest", "tests": [(([3, 1, 2],), 1), (([-1, -5],), -5), (([9],), 9)],
             "solution": "def smallest(nums):\n    best = nums[0]\n    for n in nums:\n        if n < best:\n"
                         "            best = n\n    return best\n",
             "hints": ["Test with [3, 1, 2]. What does it return?", "Starting at 0 is smaller than every positive number."]},
            {"id": "py.debugging.e4", "title": "Which line?", "kind": "short_answer", "difficulty": "easy",
             "prompt": "Which line number has the bug?\n\n```\n1  def area(r):\n2      pi = 3.14\n"
                       "3      return pi * radius * radius\n```",
             "accepted": ["3", "line 3"],
             "hints": ["Which variable name isn't defined?", "The parameter is called r."]},
            {"id": "py.debugging.e5", "title": "Fix the early return", "kind": "code", "difficulty": "hard",
             "transfer": True,
             "prompt": "`all_positive` should be True only if every number is > 0. It's returning too early. Fix it.",
             "starter_code": "def all_positive(nums):\n    for n in nums:\n        if n > 0:\n            return True\n"
                             "        else:\n            return False\n",
             "function_name": "all_positive",
             "tests": [(([1, 2, 3],), True), (([1, -2, 3],), False), (([],), True), (([5, 0],), False)],
             "solution": "def all_positive(nums):\n    for n in nums:\n        if n <= 0:\n            return False\n"
                         "    return True\n",
             "hints": ["The loop stops after the very first number. Why?",
                       "You can only say True after checking *every* number.",
                       "Return False as soon as you find a bad one; return True after the loop."]},
            {"id": "py.debugging.r1", "title": "Review: KeyError", "kind": "mcq", "difficulty": "easy", "review": True,
             "prompt": "`d = {\"a\": 1}; d[\"b\"]` raises…", "options": ["IndexError", "KeyError", "TypeError", "nothing"],
             "answer_index": 1, "hints": ["Missing dictionary key."]},
            {"id": "py.debugging.r2", "title": "Review: fix the count", "kind": "code", "difficulty": "medium",
             "review": True, "prompt": "Fix `count_x` so it counts every 'x'.",
             "starter_code": "def count_x(s):\n    c = 0\n    for ch in s:\n        if ch == \"x\":\n            c = 1\n    return c\n",
             "function_name": "count_x", "tests": [(("xx",), 2), (("axbx",), 2), (("",), 0)],
             "solution": "def count_x(s):\n    c = 0\n    for ch in s:\n        if ch == \"x\":\n            c += 1\n    return c\n",
             "hints": ["`c = 1` sets the counter; it doesn't increase it."]},
        ],
    },
    # ------------------------------------------------------------------ recursion
    {
        "id": "py.recursion", "name": "Recursion", "domain": "python", "requires": ["py.functions"],
        "description": "Solve a problem by solving a smaller copy of it.",
        "lesson": {
            "title": "Recursion is Russian nesting dolls",
            "analogy": "Open a nesting doll and there's a smaller doll inside, until you reach the tiny solid one "
                       "that doesn't open. That tiny doll is the **base case**. A recursive function opens a "
                       "smaller version of the same problem, and every call must get closer to the base case, "
                       "or it never stops.",
            "explanation": "- Two parts: **base case** (answer directly) and **recursive case** (call yourself "
                           "on a smaller input).\n- Example: `fact(n) = n * fact(n - 1)`, with `fact(0) = 1`.\n"
                           "- Missing or unreachable base case → infinite recursion (MiniPy stops at 60 calls).",
            "worked_example": {
                "code": "def fact(n):\n    if n == 0:\n        return 1\n    return n * fact(n - 1)\n\nprint(fact(4))",
                "walkthrough": "fact(4) = 4 × fact(3) = 4 × 3 × fact(2) = 4 × 3 × 2 × fact(1) = 4 × 3 × 2 × 1 × "
                               "fact(0) = 24.",
            },
        },
        "exercises": [
            {"id": "py.recursion.e1", "title": "Trace a recursion", "kind": "predict_output", "difficulty": "easy",
             "prompt": "What does this print?",
             "code": "def count(n):\n    if n == 0:\n        return\n    print(n)\n    count(n - 1)\n\ncount(3)",
             "hints": ["Each call prints, then calls with n − 1.", "When n reaches 0 it stops."]},
            {"id": "py.recursion.e2", "title": "Recursive sum", "kind": "code", "difficulty": "medium",
             "prompt": "Write `rsum(nums)` recursively: sum of an empty list is 0.",
             "starter_code": "def rsum(nums):\n    pass\n", "function_name": "rsum",
             "tests": [(([],), 0), (([5],), 5), (([1, 2, 3, 4],), 10)],
             "solution": "def rsum(nums):\n    if len(nums) == 0:\n        return 0\n    return nums[0] + rsum(nums[1:])\n",
             "hints": ["Base case: empty list.", "First item + sum of the rest (`nums[1:]`)."]},
            {"id": "py.recursion.e3", "title": "Base case", "kind": "mcq", "difficulty": "easy",
             "prompt": "What happens if a recursive function has no base case?",
             "options": ["It returns None", "It runs forever / hits the recursion limit", "It returns 0",
                         "Python adds one automatically"], "answer_index": 1,
             "hints": ["What would ever stop it?"]},
            {"id": "py.recursion.e4", "title": "Power", "kind": "code", "difficulty": "hard",
             "prompt": "Write `power(b, e)` recursively for e ≥ 0, without `**`.",
             "starter_code": "def power(b, e):\n    pass\n", "function_name": "power",
             "tests": [((2, 0), 1), ((2, 10), 1024), ((3, 3), 27), ((5, 1), 5)],
             "solution": "def power(b, e):\n    if e == 0:\n        return 1\n    return b * power(b, e - 1)\n",
             "hints": ["Anything to the power 0 is 1.", "b^e = b × b^(e−1)."]},
            {"id": "py.recursion.e5", "title": "Count digits", "kind": "code", "difficulty": "medium", "transfer": True,
             "prompt": "Write `digits(n)` recursively: how many digits a non-negative integer has (digits(0) = 1).",
             "starter_code": "def digits(n):\n    pass\n", "function_name": "digits",
             "tests": [((0,), 1), ((7,), 1), ((42,), 2), ((12345,), 5)],
             "solution": "def digits(n):\n    if n < 10:\n        return 1\n    return 1 + digits(n // 10)\n",
             "hints": ["A single-digit number is the base case.", "`n // 10` drops the last digit."]},
            {"id": "py.recursion.r1", "title": "Review: fibonacci", "kind": "code", "difficulty": "hard", "review": True,
             "prompt": "Write `fib(n)`: fib(0)=0, fib(1)=1, fib(n)=fib(n-1)+fib(n-2).",
             "starter_code": "def fib(n):\n    pass\n", "function_name": "fib",
             "tests": [((0,), 0), ((1,), 1), ((7,), 13), ((10,), 55)],
             "solution": "def fib(n):\n    if n < 2:\n        return n\n    return fib(n - 1) + fib(n - 2)\n",
             "hints": ["Two base cases: 0 and 1."]},
            {"id": "py.recursion.r2", "title": "Review: trace", "kind": "predict_output", "difficulty": "medium",
             "review": True, "prompt": "What does this print?",
             "code": "def f(n):\n    if n <= 1:\n        return 1\n    return n + f(n - 2)\n\nprint(f(6))",
             "hints": ["f(6) = 6 + f(4) = …"]},
        ],
    },
    # ------------------------------------------------------------------ reading (textbook learning)
    {
        "id": "read.comprehension", "name": "Textbook Learning", "domain": "reading", "requires": [],
        "description": "Learn from your own books: import them in the Library, ask questions with page citations, "
                       "and quiz yourself.",
        "lesson": {
            "title": "Active reading beats re-reading",
            "analogy": "Reading a chapter twice is like watching someone else lift weights. Testing yourself is "
                       "lifting them yourself. **Retrieval practice** (answering questions from memory) and "
                       "**spacing** (reviewing after 1, 3, 7, 14 days) build memory that lasts.",
            "explanation": "1. Import your book in **Library**.\n2. Skim the headings, then read one section.\n"
                           "3. Close the book and explain it in your own words to the Tutor.\n"
                           "4. Use **Quiz me** and check the cited page for anything you missed.\n"
                           "5. Come back for reviews when they're due.",
            "worked_example": {"code": "", "walkthrough": "Ask the tutor: 'Using my documents, explain section 2.3 "
                                                          "simply and cite pages.' Then answer a quiz without looking."},
        },
        "exercises": [
            {"id": "read.comprehension.e1", "title": "Best study method", "kind": "mcq", "difficulty": "easy",
             "prompt": "Which builds the strongest long-term memory?",
             "options": ["Re-reading the chapter", "Highlighting everything", "Testing yourself from memory",
                         "Reading faster"], "answer_index": 2,
             "hints": ["Think about lifting the weights yourself."]},
            {"id": "read.comprehension.e2", "title": "Spacing", "kind": "mcq", "difficulty": "easy",
             "prompt": "Which review schedule follows spaced repetition?",
             "options": ["5 times tonight", "After 1, 3, 7 and 14 days", "Only the night before the exam",
                         "Never review"], "answer_index": 1, "hints": ["Gaps that grow."]},
            {"id": "read.comprehension.e3", "title": "Check the source", "kind": "mcq", "difficulty": "medium",
             "prompt": "The tutor gives an answer with a page citation that doesn't match your memory. "
                       "What should you do?",
             "options": ["Trust the tutor", "Open the cited page and check", "Ignore both", "Delete the book"],
             "answer_index": 1, "hints": ["AI can be wrong. The book is the source."]},
            {"id": "read.comprehension.r1", "title": "Review: retrieval", "kind": "short_answer", "difficulty": "easy",
             "review": True, "prompt": "One word: answering questions from memory is called ____ practice.",
             "accepted": ["retrieval"], "hints": ["You 'retrieve' it from memory."]},
        ],
    },
]
