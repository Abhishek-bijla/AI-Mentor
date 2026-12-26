# Voice

MentorOS reads answers aloud **offline**. Piper and the Windows voices are described here, the optional Kokoro voices below them:

1. **Piper (recommended, clearer)**: a neural TTS that runs locally. Install with
   `powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Voice -SkipModel`
   This downloads `piper.exe` into `data\piper\` and these voices into `data\voices\`:
   - `en_US-lessac-medium` (calm, clear)
   - `en_US-amy-medium` (bright)
   - `en_US-ryan-high` (warm male)
   - `en_GB-alba-medium` (soft British)
   - `hi_IN-pratham-medium` (Hindi)

   More voices: https://huggingface.co/rhasspy/piper-voices. Put the `.onnx` file **and** its `.onnx.json` in `data\voices\`. Check each voice's model card for its license.
2. **Windows built-in voices**: used automatically if neither Kokoro nor Piper is installed. Only voices that work offline (`localService`) are used. Add more in Windows Settings → Time & language → Speech.

For expressive English speech, run `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/install-expressive-voice.ps1` once. This verifies and installs the Kokoro model and voice pack locally. In **Settings → Voice**, select **Kokoro (expressive English)**, select a voice, test it, and save. For Hindi, use an installed Piper or Windows voice. Kokoro weights: [model card](https://huggingface.co/hexgrad/Kokoro-82M), [ONNX release](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.1).

**Character presets** (Settings → Voice) change speed and pitch of any voice: Calm friend, Cheerful anime-style, Wise mentor, Storyteller, Energetic coach, Robot, or Custom. Pitch only works with the Windows voices; Piper supports speed.

MentorOS doesn't clone or imitate specific real people or copyrighted characters' voices.

Talking to the tutor (speech-to-text) is optional and runs offline with faster-whisper. See the next section.

## Speaking to the tutor (speech-to-text, contract 1.7)
The **🎤 Speak** button in Chat records your voice and writes it into the message box, so you can check it before you
send it. It runs offline with faster-whisper on the CPU (int8), and it understands English, Hindi and Hinglish
(Settings → Language sets the hint; "auto"/Hinglish lets the model detect it).
- Install once (needs internet only at install time): `pip install -r backend/requirements-voice.txt`, then put a
  CTranslate2 Whisper model in `data/models/whisper/small/` (`model.bin`, `config.json`, `tokenizer.json`,
  `vocabulary.*`), e.g. from `Systran/faster-whisper-small`. `MENTOROS_WHISPER_MODEL=base` picks another folder.
- The model is opened with `local_files_only=True` and `HF_HUB_OFFLINE=1`: nothing is downloaded at runtime.
- Recordings are written to `data/tmp`, transcribed, and deleted immediately. They are never stored or sent anywhere.
- Limits: about 2 minutes / 15 MB per recording, one transcription at a time. Without the package or model, the button
  is hidden and `/api/health` reports `voice_stt: "not_available"`.

## Sound quality (all engines)
Every clip from `/api/voice/speak` (Piper and Kokoro) is cleaned before playback (`backend/modules/voice/mastering.py`):
DC offset and low rumble removed, dead air trimmed (short natural lead-in/tail kept), loudness levelled to about
-16 dBFS speech level (±12 dB max), soft peak limiter at -1.5 dBFS, and 6/12 ms fades so sentence chunks never click.
Uses numpy when installed (it comes with Kokoro), otherwise a pure-Python path. The response carries
`X-MentorOS-Audio: mastered`.

In the app, voices play through a clarity chain for laptop speakers (`voiceChain` in `lib/voice.ts`):
85 Hz low-cut → +1 dB warmth at 220 Hz → +2.5 dB presence at 3.2 kHz → +2 dB above 7 kHz → gentle compressor (3:1, -22 dB).
Read-aloud gets it too, not only calls.

## Lip-sync
`lib/lipsync.ts` reads the live voice spectrum (1024-point FFT) during calls and turns it into the five VRM mouth
shapes, comparing formant bands in dB: high vs low F1 → jaw opening ("aa"), upper F2 vs mid → spread ("ee"/"ih")
or rounded ("oo"/"oh"), 4–9 kHz hiss → teeth together ("s"/"sh"), quiet → lips closed (m/b/p, pauses). Lips open
fast and close a little slower, so nothing flickers. Used by the built-in 3D tutor (mouth height + width), your VRM
model (aa/ih/ou/ee/oh expressions) and the photo tutor (jaw + lip spread/round). Tested on synthesized vowels.
Browser voices expose no audio, so they fall back to a natural talking rhythm.

## Faster voice calls (contract 1.9)
- **Speak while thinking:** the call no longer waits for the whole answer. `lib/speechChunks.ts` cuts the streaming
  reply into speakable chunks (first sentence as soon as it ends, then a few sentences at a time; unfinished code
  blocks are held back), and a speaker queue voices them while GPT-OSS keeps writing.
- **Timings:** after each turn the call panel shows where the wait went: transcribe, the model's first word, voice
  synthesis, and the total from the end of your speech (including the 0.76 s the recorder waits to be sure you
  stopped). The last 20 turns are kept in memory (`useTutorCall().timingHistory`).
- **Warm-up:** ~15 s after start, Whisper and Kokoro are loaded once in the background, only if ≥3.5 GB / ≥2.5 GB
  RAM is free, so the first turn doesn't pay the load time. State in `GET /api/voice/stt` → `warm_up`.
  `MENTOROS_VOICE_WARMUP=0` turns it off; `MENTOROS_VOICE_WARMUP_DELAY` changes the delay.
- **Hindi Kokoro voices** (Alpha, Beta, Omega, Psi) are listed only when present in the local voices pack; Hindi
  sentences then use a Hindi Kokoro voice, otherwise Piper Pratham as before.

## Calls and spoken lessons (2026-12-27)

- **Calls speak from the first sentence**, while the rest is still being written (`liveSpeech` in `apps/desktop/src/lib/voice.ts`).
  The next piece of sound is made while the current one plays.
- **Chat, Teach me and the study tools show the whole text first**, then read it from the top. The opening sound is prepared while the text is written.
  In chat, "Speak answers" turns this off and is remembered.
- **The reading bar** shows the sentence being read, with pause, stop and speed (0.9 to 1.5 times, 1.15 at first, remembered in the browser).
  The sentence is also marked in the answer when the browser supports it and the sentence is found (`lib/readAlong.ts`). Calls have their own controls.
- **A call greets first**, so you hear at once that the sound works. If the answer takes more than 2.5 s the tutor says it is thinking.
  "Let me talk" stops the tutor and listens again.
- **Answers in a call are short and spoken** (`voice: true` on `/api/chat/stream`): two to four sentences, no lists or tables. Hinglish is
  answered in Devanagari, because the Hindi voice can only pronounce Hindi in its own script. English words inside it stay English.
- **"Teach me the PDF I sent", "page 3" and "next page"** open that page of your document, in calls and in typed chat.
- **`POST /api/chat/prepare`** lets the model read its fixed instructions while you are still talking, or once you click into the chat box. It stores nothing.
- **The microphone level follows the room**, so a quiet microphone still counts as speech. It never needs more than the old fixed level.
- **Default voice**: Kokoro when it is installed and no voice was chosen. English then uses **Aiko**, a mix made on this laptop of 60% Heart and 40% Bella
  (`BLENDS` in `backend/modules/voice/kokoro.py`). It is listed only when both are in the voice pack. Measured pitch: `kokoro-heart` 203 Hz, `kokoro-michael` 122 Hz.

Measured on the HP EliteBook 845 G11 with gpt-oss:20b, context 4096, one call per row, question "Teach me that LLM PDF that I sent to you".
The time is from the end of the learner's speech to the first words of the answer. Single calls vary, so read these as rough.

| Model runs on | Before early reading | With early reading |
|---|---|---|
| Processor (default) | 43.6 s | 30.9 s |
| Built-in graphics (`OLLAMA_IGPU_ENABLE=1`, not turned on) | 21.6 s | 19.1 s |

The tests used a recorded question fed into the browser's microphone. Speaker loudness and echo in a real room are not measured.
