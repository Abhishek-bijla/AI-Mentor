# MentorOS: your private AI study buddy ("learning agent")

An offline AI tutor that runs entirely on this laptop with **GPT-OSS 20B**. It teaches step by step and talks with you naturally
in **English, Hindi or Hinglish**. It checks your work fairly and rewards real progress with **XP, levels, skill ranks and quests**.
Your anime-style tutor character reacts as you learn.

## Start it
```powershell
powershell -NoProfile -ExecutionPolicy RemoteSigned -File scripts\start.ps1
```
Your browser opens **http://127.0.0.1:8765**. The first answer takes about 20–40 s while the model loads, then it's faster.
Close the window to stop.

Run these commands from the repository root. For first-time setup, run `scripts\install.ps1 -Voice` to prepare Python, the UI, local Ollama, Piper, and Whisper.

## What you can do
- **Learn**: a Python skill tree (variables → recursion). Each skill has a lesson with an analogy, a worked example and exercises.
  Your code runs in a safe sandbox (MiniPy), and the tutor diagnoses mistakes (syntax, logic, a forgotten `return`, repeated errors).
- **Tutor chat**: ask anything, in any language mix ("loop kaise kaam karta hai?"). Roles: Friend, Teacher, Examiner, Planner, Coach…
- **Library → Teach me**: import your book (PDF/TXT/MD). The tutor teaches it page by page with page citations, and quizzes you
  with questions it must quote from your book.
- **Library → Chapters**: a short check for each chapter of your own book. It shows the pages behind your mistakes, teaches those pages, and asks new
  questions a few days later. A chapter counts as strong only when you pass that later check without help. The AI writes the questions, so checks earn no XP.
- **Study plan**: an exam date and chapters from your books, or typed topics, become a dated plan. Longer and weak chapters get more time.
- **Tools**: explain simply, solve step by step, summarise, compare, exam answers, memory tricks, Hindi and English, teach it back,
  flashcard maker, calculator, graph plotter and focus timer. Answers can be read aloud, copied or saved as notes. Tools earn no XP.
- **Reviews**: spaced recall after 1, 3, 7 and 14 days (+100 XP each time you remember).
- **Progress**: where you stand in each chapter, whether you remember more than at the first check, level, XP, quests, error patterns, and speed (compared fairly; never an IQ guess).
- **Settings**: language, voice (Piper neural voices incl. Hindi, presets like *Calm friend* / *Cheerful anime-style*),
  your character (name, personality, hair, eyes, outfit), backups/export/delete.

## Fair XP (can't be farmed)
Easy/medium/hard verified solve: 25/75/150 (half if you used hints) · fixing your own mistake: +30 · delayed recall: +100.
XP counts only for answers the app actually checks, and each reward is counted only once.

## Your data
Everything stays in `data\` on this laptop. There's no cloud, no telemetry, and the API is loopback-only. Automatic hourly backups go to
`data\backups\` (the last 24 are kept). Export or delete everything from Settings.

## Development

- `docs/OPERATIONS.md`: health, logs, backups, trying a new version on a copy, going back.
- See `docs/` for architecture, privacy, voice setup, and Windows packaging.
- Run `scripts/verify.ps1` for the release checks. Use `scripts/verify.ps1 -Offline` with the network disconnected for offline verification.
