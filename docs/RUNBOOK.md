# Runbook (Windows)

## First time (needs internet once)
```powershell
cd "C:\Users\abhis\Videos\learning agent"
powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Voice -Dev
```
This installs the Python venv + pinned deps, builds the UI, configures Ollama for local-only use, pulls `gpt-oss:20b` (~14 GB) and installs the Piper voices.
If you changed Ollama env vars: quit Ollama from the tray and reopen it.

## Every day
```powershell
powershell -ExecutionPolicy Bypass -File scripts\start.ps1
```
Opens http://127.0.0.1:8765. Close the window to stop. `-Fixture` runs a labelled demo without the model.

## Verify (release gate)
```powershell
powershell -ExecutionPolicy Bypass -File scripts\verify.ps1            # online
# then disconnect Wi-Fi and:
powershell -ExecutionPolicy Bypass -File scripts\verify.ps1 -Offline
```
Reports go to `reports\`. The release is only "done" when `verification-offline.md` is all PASS.

## Troubleshooting
| Symptom | Fix |
|---|---|
| Red banner "Ollama is not running" | Open the Ollama app (or `ollama serve`). |
| "Model not installed" | `ollama pull gpt-oss:20b` |
| `model_oom` / very slow | Close other apps; Settings → context 2048; check `reports\benchmark.md`. |
| First answer takes minutes | The model is loading (~13 GB). Later answers are faster. |
| Port 8765 busy | `scripts\start.ps1 -Port 8766` |
| Reset everything | Settings → Data → Delete all data (back up first). |

## Health, logs, staging, rollback
See [OPERATIONS.md](OPERATIONS.md).

## Backup / restore
Settings → Data → Back up now. Backups are in `data\backups\`. Restore from the same screen.
