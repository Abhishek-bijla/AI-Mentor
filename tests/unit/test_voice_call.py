import re

import pytest
from modules.tutor.pipeline import book_page
from modules.voice.kokoro import _LANGUAGE_MARK

GUIDE = {"id": "g", "title": "LLM-Study-Guide", "pages": 13}
OS = {"id": "o", "title": "Operating Systems", "pages": 40}


@pytest.mark.parametrize("said, last, page", [
    ("Teach me that LLM PDF that I sent to you.", None, ("g", 1)),
    ("Teach me page 1", None, ("o", 1)),
    ("Teach me page 3 of the LLM guide", None, ("g", 3)),
    ("next page please", ("g", 3), ("g", 4)),
    ("अगला पेज पढ़ाओ", ("g", 3), ("g", 4)),
    ("मैंने जो PDF भेजा है वो सिखाओ", None, ("o", 1)),
    ("maine jo LLM pdf bheja wo samjhao", None, ("g", 1)),
    ("explain the operating systems book", ("g", 3), ("o", 1)),
])
def test_the_page_the_learner_means(said, last, page):
    got = book_page(said, [OS, GUIDE], last)
    assert got and (got.document["id"], got.page) == page


@pytest.mark.parametrize("said", ["What is a PDF file?", "Explain recursion", "How do I open a file in Python?", "What is demand paging?",
                                  "explain how a document database works", "The page table has 4 entries, why?"])
def test_ordinary_questions_do_not_open_a_book(said):
    assert book_page(said, [OS, GUIDE]) is None


def test_a_follow_up_in_a_call_stays_on_the_page():
    assert book_page("what does that mean?", [OS, GUIDE], ("g", 3), stay=True).page == 3
    assert book_page("what does that mean?", [OS, GUIDE], ("g", 3)) is None
    assert book_page("teach me the pdf I sent", []) is None


def test_language_marks_are_not_read_out():
    assert re.sub(r"\s+", " ", _LANGUAGE_MARK.sub("", "ˈaːɟ (en)məʃˈiːn(hi) hˌəm")) == "ˈaːɟ məʃˈiːn hˌəm"
