# Release checklist (W-3)

Tick each line with its evidence. A release is ready only when every line is ticked.

| # | Check | How | Evidence | Status |
|---|---|---|---|---|
| 1 | Backend tests pass on Windows | `scripts\verify.ps1` | reports/verification.md and latest Windows pytest (130 passed, 1 platform skip) | ✅ |
| 2 | UI gates (lint, typecheck, test, build, offline, contract) | `npm run ...` in apps/desktop | Claude + Codex runs | ✅ |
| 3 | Chrome E2E against the real backend | `tests/e2e` | 6/6 on Windows | ✅ |
| 4 | Real GPT-OSS workflows: lesson, feedback, XP, chat, cancel, citation, quiz | smoke_real.py | reports/smoke-all.json, 17/17 | ✅ |
| 5 | Restart: progress, chat and documents persist | verify.ps1 | reports/smoke-persist-check.json | ✅ |
| 6 | API on loopback only, 0 remote connections | verify.ps1 | reports/verification.md | ✅ |
| 7 | Backup → restore round trip; hourly auto-backup; schema-1 recovery | tests/windows | test_local_backup.py, test_profile_upgrade.py | ✅ |
| 8 | Security audit findings resolved | — | reports/security-audit.md (Resolution) | ✅ |
| 9 | Dependency audit clean (pip-audit, npm audit) | — | security-audit.md | ✅ |
| 10 | Licence inventory | — | docs/LICENSES.md | ✅ |
| 11 | Voice: Piper English + Hindi voices speak | Settings → Voice → Test | Codex W-4 (Pratham Hindi) | ✅ |
| 12 | Visualizations: Blender PNG/MP4, WebGL 3D, exports | Visualize screen | reports/windows-visualization.md | ✅ |
| 13 | **Offline gate: everything works with Wi-Fi, Ethernet and VPN off** | Scheduled Windows checkpoint | reports/verification-offline.md: 11/11 gates, 17/17 GPT-OSS workflows, 10/10 restart checks, zero remote connections. Recovered from the successful worker log and its exit record. | ✅ |
| 14 | Local speech-to-text accepts English and Hindi recordings | install.ps1 -Voice, then Chat microphone | reports/windows-release-acceptance.md (local model and synthetic audio; misses on some Hindi words) | ✅ |
| 15 | Caption translation (Hindi/Hinglish) with real GPT-OSS | Visualize → Captions | reports/windows-visualization.md, both languages with GPT-OSS | ✅ |

## How to run the offline gate (step 13)

1. Turn Wi-Fi off, unplug Ethernet, and disconnect any active VPN.
2. While this Windows account is signed in, **MentorOS Quota and Windows Checkpoint** checks within five minutes and starts the verification. Keep networking off while the real GPT-OSS workflow runs.
3. Keep networking off until a freshly updated `reports/verification-offline.md` shows **11 / 11 gates passed** for the scheduled run. Allow up to five minutes for the worker to start and about five more for the real model to finish on this laptop. Reopen the report to see its latest contents. The scheduled worker then updates this checklist and the task board using the passing report.

If the task is disabled, run `powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File scripts/verify.ps1 -Offline -SkipBenchmark` from the project folder while disconnected. The benchmark already has a separate Windows report. The verifier checks network state at both ends of the run. Manual results are saved in `reports/verification-offline-manual.md` and `reports/offline-manual/`.
