# Chapter check: design

31 December 2026. The owner asked for the best choice to be made for them ("do best choice improve everything"), so approach B was picked by Claude, not by the owner. Everything under "My calls" can be changed.

## Why
MentorOS teaches from the learner's own books but can't say which chapter they are weak in. Every book quiz counts towards one general skill.

## What the learner sees
Library, a book, **Chapters**: each chapter with where they stand. **Check me** asks about five questions, then shows the pages behind the mistakes. **Teach me these pages** explains only those. A few days later the chapter asks for a second check with new questions.

    Chapter 3: Trees    Weak, missed p. 41, p. 44   [Teach me these pages] [Check again]
    Chapter 4: Graphs   Not checked yet             [Check me]

## Goals
- Say honestly where the learner stands in each chapter, and lead them back to the right pages.
- Change nothing that is already stored.

## Not goals
- No XP. The answer keys are written by the model and are estimates, so they can't earn verified XP or unlock anything.
- No change to the old Quiz me, the Python track or the study plan.

## Approaches
- **A. Count the existing quiz per page.** Small, but shows results without a later check, so a lucky guess looks like knowledge.
- **B. Chapter check with a later re-check.** Chosen. Reuses the import, the grounded questions and Teach me. Costs a migration that only adds.
- **C. A study plan built from the book.** Most useful in the end, but it needs B's results first.

## Rules
| After a check | Result |
|---|---|
| Two or more wrong | Weak, check again in 2 days |
| At least four counted and 80% right | Good so far, check again in 3 days |
| The same, on or after that day, without help | Strong, check again in 21 days |
| Anything else (one mistake in a short check, too few questions) | Not sure yet, check again in 2 days |

Help means that the learner asked the tutor something, or opened or searched the book, while the check was open. The server notices this itself. "I don't know" counts as a miss.

## My calls
- Chapters come from "Chapter 3" style headings, then Markdown headings, then numbered sections. If none are found, equal page ranges. Every name can be changed.
- Questions are written one at a time, so the first appears early and the next is written while the learner answers.
- The right answers leave the server only when the check is finished.
- "This question is wrong" takes a question out of the count. It can't turn a failed check into Strong by itself, because at least four questions must remain.
- A stopped check leaves no trace.

## Undo
The code can be put back from `refs/backup/pre-chapter-check`. Migration 6 only adds two tables, which older code ignores, and the profile is copied to `data/backups` before it runs.
