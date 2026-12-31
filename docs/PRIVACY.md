# Privacy & safety boundaries

- **Everything stays on this laptop**: documents, chats, progress, vectors/indexes, voices. Data lives in `data/` (git-ignored).
- **No cloud inference.** The backend only talks to Ollama at `127.0.0.1:11434` (enforced in `Config`: non-loopback URLs are rejected). Setup sets `OLLAMA_NO_CLOUD=1`. Signing in to Ollama is not needed and doesn't change this. Use the local `gpt-oss:20b` tag, never a `-cloud` tag.
- **No telemetry, CDN or remote fonts.** The UI build is checked (`npm run check:offline`); the backend sends a strict Content-Security-Policy (`connect-src 'self'`).
- **API bound to 127.0.0.1**, Host-header check (DNS-rebinding protection), Origin allow-list, and a random local token (`data/.token`) required on every `/api` call except `/api/health`, `/api/live` and `/api/ready`.
- **Uploads**: only .pdf/.txt/.md, ≤ 5 GB (5,000,000,000 bytes), stored under a content hash. The full TXT or Markdown file is retained, with the first 5,000,000 characters indexed for search and tutoring. PDF parsing limits still apply. Deleting a document removes its file, chunks and index entries.
- **Your controls** (Settings → Data): export everything as JSON, back up / restore the database, delete all data. Memory items can be viewed and deleted.
- **Photo tutor**: the image and mouth position are stored in this app's browser profile. They are excluded from database backups and JSON exports. Remove the image in Character Studio or use "Delete all my data" in the same profile.
- **Screen capture**: not implemented (off).
- **Code**: learner code only runs in MiniPy (see ARCHITECTURE.md). Native execution is disabled.
- Logs and traces (`data/logs`) never contain the token, questions, answers, notes, search words or document text. They stay on this laptop; sending traces elsewhere is switched off in code.
- **Microphone (optional):** speech-to-text runs on this laptop (faster-whisper). The microphone is used only while the 🎤 button is recording; the recording is deleted right after it is turned into text and is never uploaded or kept.

## Local deployment and storage

MentorOS is a single-user Windows application. Keep its API and Ollama on loopback. The token is delivered to the browser by the local UI, so putting that UI behind a reverse proxy, port forward or tunnel would expose the same learner profile to remote visitors. Public hosting would need separate user authentication, per-user authorization and storage, HTTPS, and a deployment security review.

API responses, including streamed chat and exports, use `Cache-Control: no-store`. The UI build and private data must use separate directories. Before sending chat or document excerpts, the Ollama bridge checks that the selected model has local model metadata and no upstream host or model. Keep Ollama's own cloud setting disabled as well.

The learner profile and hourly ZIP archives contain private records. They are ordinary files, with no application-level encryption. Windows account permissions control access, and system-drive encryption can protect them at rest. The hourly ZIP is for personal recovery and also contains the Git metadata and uncommitted files. Keep it out of release packages, cloud-sync locations and shared folders. Releasing a clean Windows source bundle requires a separate export from a reviewed source tree.

Deleting app data does not remove copies you previously exported or the separate hourly ZIP archives.

## Questions about your own learning (2026-12-27)

When you ask "how am I doing?" or press "Analyse my learning", the app reads your lessons, exercises, mistakes, cards, notes, exams, plan, chapter checks,
book titles and chat titles from its database and gives a short summary to the model on this laptop (`backend/modules/tutor/overview.py`).
The app works out every number, strength, weak spot and next step; the model only words them. Nothing is sent to another computer.
