# License inventory (W-3)

MentorOS runs only on this laptop. It uses no paid services or paid APIs and sends no telemetry.
Versions are the pinned ones; licences come from each package's own metadata (checked 2026-12-21).

## Backend runtime (`backend/requirements.txt`)
| Package | Version | Licence |
|---|---|---|
| fastapi | 0.168.3 | MIT |
| starlette | 1.11.2 | BSD-3-Clause |
| uvicorn | 0.58.0 | BSD-3-Clause |
| httpx | 0.28.1 | BSD-3-Clause |
| opentelemetry-api, -sdk | 1.46.2 | Apache-2.0 |
| opentelemetry-semantic-conventions | 0.67b2 | Apache-2.0 |
| pydantic | 2.11.7 | MIT |
| python-multipart | 0.0.37 | Apache-2.0 |
| pypdf | 7.2.0 | BSD-3-Clause |

## Optional speech-to-text (`backend/requirements-voice.txt`)
| Package | Version | Licence |
|---|---|---|
| faster-whisper | 1.2.1 | MIT |
| ctranslate2 | 4.9.4 | MIT |
| onnxruntime | 1.32.0 | MIT |
| tokenizers | 0.23.3 | Apache-2.0 |
| av (PyAV) | 18.1.1 | BSD-3-Clause; its wheels bundle FFmpeg libraries (LGPL) |

## Desktop UI (production dependencies, `apps/desktop/package.json`)
| Package | Version | Licence |
|---|---|---|
| react | 18.3.1 | MIT |
| react-dom | 18.3.1 | MIT |
| katex | 0.19.1 | MIT |
| three | 0.187.0 | MIT |
| @pixiv/three-vrm | 3.6.1 | MIT |
| @fontsource/atkinson-hyperlegible | 5.3.1 | OFL-1.1 (font bundled locally) |

Dev-only tools (Vite, Vitest, ESLint, TypeScript, Playwright, pytest) are used to build and test MentorOS and are not
shipped with it. All of them use permissive licences (MIT / Apache-2.0).

## Separate programs and models (installed by `scripts/install.ps1`, run as separate processes)
| Component | Licence | Note |
|---|---|---|
| Ollama | MIT | local model server on 127.0.0.1 |
| gpt-oss:20b weights | Apache-2.0 | OpenAI open-weight model |
| Piper TTS (`piper.exe`) | MIT (rhasspy/piper) | the newer `piper1-gpl` fork is GPL-3.0; only run as a separate program |
| Piper voices (`data/voices/*.onnx`) | varies per voice | check each voice's `MODEL_CARD`/`.onnx.json` before redistributing |
| Whisper model weights (`Systran/faster-whisper-*`) | MIT | converted OpenAI Whisper weights |
| Blender (optional renders) | GPL-2.0-or-later | started as a separate program with our trusted `blender_scene.py`; not linked |

## Summary
Everything MentorOS ships or links is permissively licensed (MIT / BSD / Apache-2.0). GPL programs (Blender, and
Piper if the GPL fork is installed) run only as separate executables. For personal use nothing needs to be done.
Redistributing an installer that bundles Blender or the GPL Piper fork would need their source offers. Voices keep
their own terms.
