"""Finding chapters, and deciding where the learner stands from stored answers only."""
from modules.study.chapters import split, stand_alone, standing, verdict

BODY = "Plain text about the topic of this page.\n" * 5


def book(marks: dict[int, str], total: int) -> dict[int, str]:
    return {p: marks.get(p, "") + "\n" + BODY for p in range(1, total + 1)}


def test_named_chapters_survive_contents_running_heads_and_mentions():
    contents = "Contents\nChapter 1 Arrays ..... 3\nChapter 2 Lists ..... 7\nChapter 3 Trees ..... 11"
    marks = {1: contents, 3: "Chapter 1 Arrays", 4: "Chapter 1 Arrays", 5: BODY * 2 + "\nChapter 3 Trees\nChapter 3 shows how trees grow", 7: "CHAPTER II\nLists", 8: "Chapter 2 Lists", 11: "Chapter 3: Trees"}
    by, found = split("b.pdf", book(marks, 14), 14)
    assert by == "headings"
    assert found == [("Chapter 1: Arrays", 3, 6), ("Chapter 2: Lists", 7, 10), ("Chapter 3: Trees", 11, 14)]


def test_text_before_the_first_chapter_is_kept_when_it_is_long():
    _, found = split("b.pdf", book({9: "Unit 1 Cells", 15: "Unit 2 Genes"}, 20), 20)
    assert found[0] == ("Opening pages", 1, 8) and found[-1] == ("Unit 2: Genes", 15, 20)


def test_markdown_ignores_code_comments_and_joins_short_chapters():
    texts = {1: "# Loops\ntext\n```\n# not a heading\n```\n# Lists\ntext", 2: "more", 3: "# Dicts\ntext"}
    assert split("n.md", texts, 3) == ("headings", [("Loops · Lists", 1, 2), ("Dicts", 3, 3)])


def test_numbered_list_is_not_a_chapter_but_numbered_sections_are():
    steps = {2: "1. Open the file", 5: "2. Read the file", 7: "3. Close the file"}
    assert split("b.pdf", book(steps, 13), 13)[0] == "pages"
    real = {2: "1 Introduction\n1.1 Why Trees", 6: "2 Search\n2.1 Depth First", 9: "3 Sorting\n3.1 Merge Sort"}
    assert split("b.pdf", book(real, 13), 13)[1] == [("1 Introduction", 2, 5), ("2 Search", 6, 8), ("3 Sorting", 9, 13)]


def test_page_ranges_cover_every_page_once():
    for total in (1, 2, 13, 80, 81, 299, 1000, 3000):
        by, found = split("b.pdf", {1: BODY}, total)
        assert by == "pages" and [p for _, a, b in found for p in range(a, b + 1)] == list(range(1, total + 1))
    assert split("b.pdf", {1: BODY}, 13)[1] == [("Pages 1 to 6", 1, 6), ("Pages 7 to 13", 7, 13)]


def check(day: int, right: int, wrong: int, helped=False, disputed=0):
    qs = [{"choice": 0, "answer_index": 0}] * right + [{"choice": 1, "answer_index": 0}] * wrong + [{"choice": 1, "answer_index": 0, "disputed": True}] * disputed
    return {"state": {"questions": qs}, "started_at": f"2026-01-{day:02d}T10:00:00Z", "finished_at": f"2026-01-{day:02d}T10:20:00Z", "helped": helped}


def test_one_mistake_is_never_weak_and_few_questions_are_never_good():
    assert [verdict(5, 5), verdict(5, 4), verdict(4, 4)] == ["good"] * 3
    assert [verdict(1, 0), verdict(3, 3), verdict(4, 3), verdict(0, 0)] == ["unsure"] * 4
    assert [verdict(5, 3), verdict(2, 0)] == ["weak"] * 2


def test_strong_needs_a_later_check_without_help():
    level = lambda *c: standing(list(c))["level"]  # noqa: E731
    assert standing([]) == {"level": "new", "due_at": None, "due": False}
    assert level(check(1, 5, 0)) == "good"
    assert level(check(1, 5, 0), check(2, 5, 0)) == "good"  # too early
    assert level(check(1, 5, 0), check(5, 5, 0, helped=True)) == "good"
    assert level(check(1, 5, 0), check(5, 4, 1)) == "strong"
    assert level(check(1, 2, 3), check(4, 5, 0)) == "strong"
    assert level(check(1, 5, 0), check(5, 5, 0), check(6, 1, 4)) == "weak"
    assert level(check(1, 5, 0), check(5, 3, 0, disputed=2)) == "unsure"  # disputing the misses can't make it strong
    early = standing([check(1, 5, 0), check(3, 5, 0)])
    assert early["due_at"] == "2026-01-04T10:20:00Z"  # an early repeat doesn't push the date away


def test_questions_do_not_mention_a_passage_the_learner_cannot_see():
    assert stand_alone("According to the passage, what is a leaf?") == "What is a leaf?"
    assert stand_alone("In a binary tree, what is a leaf?") == "In a binary tree, what is a leaf?"
