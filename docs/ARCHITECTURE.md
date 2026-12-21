# MentorOS architecture

```
Browser UI (React+TS, apps/desktop/dist)  ──HTTP 127.0.0.1:8765──▶  FastAPI orchestrator (backend/app/main.py)
   Learn · Tutor chat · Teach-from-book                              ├─ security: Host + Origin checks, local token
   Reviews · Library · Progress · Settings                          ├─ GenerationQueue: ONE generation at a time, cancel
   Anime tutor character · voice                                    ├─ modules/llm   → Ollama /api/chat (loopback) | Fixture
                                                                    ├─ modules/tutor → roles+persona prompts, grading,
                                                                    │                  diagnosis, feedback, practice
                                                                    ├─ modules/minipy→ sandboxed Python-subset interpreter
                                                                    ├─ modules/game  → XP ledger, levels, mastery, reviews,
                                                                    │                  quests, speed analytics
                                                                    ├─ modules/rag   → PDF/TXT/MD import, FTS5 BM25, pages
                                                                    ├─ modules/voice → Piper TTS (optional)
                                                                    └─ SQLite data/mentoros.db (WAL, explicit migrations)
Ollama (gpt-oss:20b, OLLAMA_NO_CLOUD=1, MAX_LOADED_MODELS=1, NUM_PARALLEL=1, ctx 4096)
```

## Request path for a learner attempt
1. UI sends `POST /api/learning/attempts` (answer + duration).
2. **Deterministic grading** (`modules/tutor/grading.py`): code runs in MiniPy against the exercise's tests; output-prediction compared line-by-line; MCQ/short answer by key. **The LLM is never asked for a score.**
3. Diagnosis: syntax / runtime / logic / concept / inefficiency (step count vs reference) / prerequisite (error type maps to an ancestor skill) / repeated (same category ≥3× recently → also saved as a learner memory item).
4. In one DB transaction: attempt row, error event, **XP via `INSERT OR IGNORE` on UNIQUE(user, event_key)** (`solve:<id>`, `selfcorrect:<id>`, `retention:<review>`), mastery evidence, review scheduling.
5. Optional `POST /attempts/{id}/feedback`: GPT-OSS (analyst role + character persona) gets the authoritative grade and must return JSON `{summary, misconception, next_step, encouragement}`, validated with Pydantic, retried once, else a deterministic fallback labelled `source: "fallback"`.

## Game rules (plan p.4)
| Event | XP |
|---|---|
| Verified easy / medium / hard solve (unaided) | 25 / 75 / 150 |
| Same, with hints (aided) | half |
| Fixed your own mistake without hints | +30 |
| Delayed recall (spaced review passed when due) | +100 |
| Generated practice, document quizzes | 0 (practice only, labelled) |

- Level L reached at `100·L·(L−1)/2` XP.
- **Proficient** = 3 distinct lesson exercises passed on the *first* attempt, *no hints*, score ≥ 0.8. Proficient prerequisites unlock a skill.
- **Mastered** = proficient + a passed delayed review.
- Reviews: 1 → 3 → 7 → 14 → 30 days; a failed review resets to 1 day; reviews only count when due.
- Speed stats compare unaided attempts of the same skill+difficulty, only shown when accuracy ≥ 80 %. No IQ inference, ever.

## MiniPy (safe code runner)
Pure AST walker (`ast.parse`, never `exec/eval/compile`). Whitelisted nodes, builtins and str/list/dict methods only; no imports, attribute access, dunders, classes, files or network. Caps: 200k steps, 2 s, 60-deep recursion, 20k chars of output, 200k-element collections, 4096-bit integers. Native Python execution is **disabled** (`/api/tools/run` with `python_native` → 403) because no isolated VM is available. A subprocess with a timeout is not a sandbox.

## Retrieval
Pages are chunked (~900 chars, 150 overlap) with stable IDs `<sha256(file)[:16]>:<page>:<idx>` and indexed in SQLite FTS5 (porter stemming, BM25). Citations carry document, page and snippet. Teach-from-book stitches a page's chunks and gives the full page to the model as source [1]. Quiz questions are accepted only if their `evidence` sentence appears verbatim in the source chunk.
*Deviation from plan:* vector embeddings/FAISS are not used yet. A second embedding model would compete with gpt-oss:20b for memory on unconfirmed hardware. They can be added behind `Library.search` later.

## Tutor roles + character
One model. Roles (teacher, analyst, examiner, planner, memory, coach, **friend**) are system-prompt variations sharing context. The customizable **anime-style character** (name, personality, look) adds a persona block. It never overrides accuracy or honesty.
