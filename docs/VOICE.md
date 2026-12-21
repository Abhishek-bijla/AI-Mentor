# Voice

MentorOS reads answers aloud **offline**. Two engines:

1. **Piper (recommended, clearer)**: a neural TTS that runs locally. Install with
   `powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Voice -SkipModel`
   This downloads `piper.exe` into `data\piper\` and these voices into `data\voices\`:
   - `en_US-lessac-medium` (calm, clear; default)
   - `en_US-amy-medium` (bright)
   - `en_US-ryan-high` (warm male)
   - `en_GB-alba-medium` (soft British)
   - `hi_IN-pratham-medium` (Hindi)

   More voices: https://huggingface.co/rhasspy/piper-voices. Put the `.onnx` file **and** its `.onnx.json` in `data\voices\`. Check each voice's model card for its license.
2. **Windows built-in voices**: used automatically if Piper isn't installed. Only voices that work offline (`localService`) are used. Add more in Windows Settings → Time & language → Speech.

For expressive English speech, run `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/install-expressive-voice.ps1` once. This verifies and installs the Kokoro model and voice pack locally. In **Settings → Voice**, select **Kokoro (expressive English)**, select a voice, test it, and save. For Hindi, use an installed Piper or Windows voice. Kokoro weights: [model card](https://huggingface.co/hexgrad/Kokoro-82M), [ONNX release](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.1).

**Character presets** (Settings → Voice) change speed and pitch of any voice: Calm friend, Cheerful anime-style, Wise mentor, Storyteller, Energetic coach, Robot, or Custom. Pitch only works with the Windows voices; Piper supports speed.

MentorOS doesn't clone or imitate specific real people or copyrighted characters' voices.

Speech-to-text (talking to the tutor) is **not available yet**; type instead. It's planned with faster-whisper once the hardware benchmark shows there's room next to GPT-OSS 20B.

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
-19 dBFS speech level (±12 dB max), soft peak limiter at -1.5 dBFS, and 6/12 ms fades so sentence chunks never click.
Uses numpy when installed (it comes with Kokoro), otherwise a pure-Python path. The response carries
`X-MentorOS-Audio: mastered`.

In the app, voices play through a clarity chain for laptop speakers (`voiceChain` in `lib/voice.ts`):
85 Hz low-cut → +1 dB warmth at 220 Hz → +2.5 dB presence at 3.2 kHz → gentle compressor (3:1, -22 dB).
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
