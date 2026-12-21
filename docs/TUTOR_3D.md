# The 3D tutor

## Tutor from a JPEG

Open **Settings → Character Studio → Photo tutor** and choose a `.jpg` or
`.jpeg` up to 20 MB. Click the center of the character's mouth, adjust the
mouth width, then choose **Save mouth position**. Set the studio preview to
**Speaking** to check the placement. Calls use the same portrait and animate it
with the selected voice. Turn off **Use photo in tutor calls** to switch back
to the 3D tutor and keep your photo settings.

The portrait is animated in 2D. New imports keep the exact JPEG file, including
its original resolution and aspect ratio. Mouth movement follows the tutor's
voice and is strongest around the lips and lower jaw. Adjust **Mouth movement**
for the expression in your image. Reimport the source JPEG to restore the
original file if you imported it in an earlier version.

## Built-in tutor (no setup)
A procedural anime-style character, customised in **Settings → Character studio** (hair, eyes, skin, outfit,
accessories; "anime" or "manhwa" style). Rendering: cel (toon) shading with ink outlines.
- **Lip-sync:** with Piper voices, the mouth follows the real loudness of the voice (Web Audio analyser on the
  local audio). With browser voices, which expose no audio, it uses a natural syllable rhythm.
- **Expressions by state:** listening (head tilt, brows up), thinking (looks up and aside, one brow raised),
  speaking (lip-sync), idle (gentle sway, breathing, blinking, small eye glances).
- **Hologram status ring:** blue idle · green listening · amber thinking · cyan speaking (pulses with the voice).
- Use **Preview** in the Character studio to see each state. Respects "reduce motion".

## Your own 3D model (VRM)
Settings → Character studio → **Your own 3D model (VRM)**. Make a character in the free VRoid Studio and export
it as `.vrm` (VRM 0.x or 1.0, ≤ 100 MB). Only use a model you made or have the rights to use.

To replace Aiko with your own character, upload the VRM, enter the character's name, and choose
**Save character**. If you have a photo tutor enabled, turn off **Use photo in tutor calls** so the
3D model appears. Use the **Speaking** preview to check lip-sync before starting a call.

- Stored privately in `data/avatar/` and removed by "Delete all my data".
- The backend accepts only a self-contained binary glTF 2.0 with a VRM extension. Every texture and buffer must
  be embedded, so loading it never touches the network or other files.
- The tutor gets lip-sync (`aa`/`oh` visemes), blinking, eye contact with glances, breathing, idle sway,
  expressions by state (happy / relaxed / surprised), a relaxed standing pose instead of the T-pose, and the same
  hologram ring.
- If the model can't be shown (no WebGL, damaged file), the built-in tutor is used instead.

Library: `@pixiv/three-vrm` 3.6.1 (MIT), loaded lazily only when a model is installed.
