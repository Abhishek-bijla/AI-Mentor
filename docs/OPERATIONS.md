# Running, checking and repairing MentorOS

Everything here works offline. Commands are for PowerShell in the project folder.

## Start and stop
```powershell
powershell -NoProfile -ExecutionPolicy RemoteSigned -File scripts\start.ps1
```
Press Ctrl+C in that window to stop. The app then ends a running answer (the text so far is saved), copies the write-ahead log into the
database and closes it. After 12 seconds the script stops it by force, which is also safe: everything the app said was saved stays saved.

After changing the interface, build it again: `cd apps\desktop; npm run build`. That also writes the compressed copies the server sends.

## Is it working?
| Address | Token | Meaning |
|---|---|---|
| `/api/live` | no | The process answers |
| `/api/ready` | no | The database can be written, its layout is current and there is disk space. 503 when not |
| `/api/health` | no | The same plus the model and `alerts` (`backup_failed`, `disk_low`), shown as a banner in the app |
| `/api/diagnostics` | yes | Usual and 95th percentile time per action, errors, failed renders, last backup. Shown under Settings, Health |

There is no outside uptime monitor, because the app is private to this computer. The page asks for the health every 15 seconds and shows a banner when it fails.

## Files it writes about itself
All in `data\logs`, each limited in size. They hold action names, times, status codes and request numbers. They never hold questions, answers, notes, search words or the token.
- `events.jsonl`: starts, stops, backups, restores, changes, slow or failed requests, and the parts of each answer.
- `traces.jsonl`: OpenTelemetry spans. Exporting them to another address is switched off in code, also when the usual `OTEL_…` variables are set.
- Errors are counted in the database table `app_errors` by kind and place.

## Backups
- One automatic copy an hour while the app is open, the last 24 kept. **Settings, Data, Back up now** makes one by hand.
- Each copy is opened and checked after it is written. A copy that can't be read back is deleted and reported.
- **Restore** checks the chosen copy, saves the current data as `mentoros-before-restore-….db`, then replaces it. If anything fails, the current data is put back.
- Books' original files are in `data\documents` and are not inside the database copies.

## Try a new version without risk
```powershell
powershell -NoProfile -ExecutionPolicy RemoteSigned -File scripts\staging.ps1
```
This starts the app on port 8790 with a copy of your data and the test model (`-RealModel` for the real one). The copy is deleted when you stop.

## Database changes
They are listed in order in `backend/app/db.py` and numbered in the table `schema_version`. Before the first start with a newer layout the app writes
`data\backups\mentoros-before-upgrade-v….db`. Each step runs in one transaction. If it fails, the old layout stays and the app doesn't start.

| Version | Adds |
|---|---|
| 3 | Lessons, evidence, page numbers |
| 4 | Notes, flashcards, exams, study plan |
| 5 | Indexes, undo for notes and cards, error counts, failed renders |

They only add. The versions of the app from before 3, 4 and 5 were tried on a copy upgraded to 5 and still open it.

## Go back
Close the app and copy the project folder first, because this replaces changed files.
```powershell
git restore --source=refs/backup/pre-hardening --worktree -- .
```
Saved points, oldest first: `pre-rebuild` (before the rebuild), `pre-hardening` (rebuild finished), `hardening-backend`, `hardening-done`, `evaluation-fixes`, `pre-voice`,
`voice-and-calls`, `learner-record` (before the study tools), `premium-tools`. List them with `git for-each-ref refs/backup`.

Then build the interface in `apps\desktop` with `npx vite build; node scripts\precompress.mjs`. Don't use `npm run build` here: files newer than the saved point stay in the folder,
and its type check would stop on them.
To bring back data as well, use Restore with the copy made before the upgrade. `sh scripts/checkpoint.sh <name> "<message>"` saves a new point without touching the branch.

## Switches
Settings, Features turns parts on or off. For one run: `$env:MENTOROS_FLAGS = "lab_3d=off,tutor_call=off"`.

| Variable | Default | Use |
|---|---|---|
| `MENTOROS_PORT` | 8765 | Port on 127.0.0.1 |
| `MENTOROS_DATA_DIR` | `data` | Where everything is kept |
| `MENTOROS_LLM` | `ollama` | `fixture` for the test model |
| `MENTOROS_OLLAMA_URL` | `http://127.0.0.1:11434` | Must be on this computer |
| `MENTOROS_MODEL` | `gpt-oss:20b` | Model tag |
| `MENTOROS_FIRST_TOKEN_TIMEOUT`, `MENTOROS_TOTAL_TIMEOUT` | 300, 900 | Seconds to wait for the model |
| `MENTOROS_AUTOBACKUP_SECONDS` | 3600 | 0 switches automatic copies off |
| `MENTOROS_RATE_LIMIT` | on | `off` for speed tests only |
| `MENTOROS_FLAGS` | empty | Feature switches for one run |
| `MENTOROS_LOG` | `warning` | Detail in the console |

There are no passwords or keys to configure. The access token is made on the first start and kept in `data\.token`.

## Limits
| Kind | Per minute | At once |
|---|---|---|
| Reading | 2400 | 1200 |
| Saving | 600 | 300 |
| Voice | 240 | 120 |
| Import, backup, export, render, quiz | 40 | 20 |
| Questions to the tutor | 30 | 15, of which 1 is answered and 3 wait |

Beyond them the answer is 429 with `Retry-After`. The page waits and tries again by itself where that is safe.

## Tests and measurements
```powershell
.venv\Scripts\python.exe -m pytest tests\unit tests\integration tests\windows -q
Push-Location apps\desktop; npm run typecheck; npm run lint; npx vitest run; npm run check:contract; npm run build; npm run check:offline; Pop-Location
Push-Location tests\e2e; npx playwright test --trace off; Pop-Location
.venv\Scripts\python.exe tests\perf\bench.py --out reports\hardening\after.json
.venv\Scripts\python.exe tests\perf\stress.py --out reports\hardening\stress.json
```
