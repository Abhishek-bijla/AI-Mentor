# Visualization engine (contract 1.4 / 1.5)

Ask in **Visualize** (e.g. "binary search", "pendulum 2 m from 60 degrees", "CPU kaise kaam karta hai", "DC motor").
MentorOS picks a template, computes every frame, and plays it with narration, questions, sliders and export.

## How a request flows
```
prompt ─▶ router ─▶ template + validated params ─▶ deterministic builder ─▶ frames + steps ─▶ SQLite cache ─▶ UI player
            │  clear keyword ("pendulum")  → instant keyword route
            │  ambiguous or has numbers    → GPT-OSS 20B returns {template, params} (strict JSON schema, names only)
            │  model unavailable/invalid   → keyword route;  no match → "text" fallback (no made-up pictures)
```
- **The LLM never writes code or frames.** It only picks a template name and parameters. Every parameter is clamped and validated
  (`templates.validate_params`), and formulas go through a whitelist AST evaluator (`sims.compile_expr`).
- **Accuracy labels:** *Computed* means frames come from running the algorithm or solving the equations. *Illustrative* means simplified
  shapes (3D models), although their motion is still computed (e.g. slider-crank kinematics).
- **Cache:** identical template + params + quality returns the saved visualization, so it works offline and reopens instantly.

## Templates
| Template | Engine | What's computed |
|---|---|---|
| binary_search, bubble/insertion/selection_sort | array | the real algorithm on your values; every frame is a permutation of the input |
| stack, queue, linked_list, bst | structure | the real data-structure operations; BST layout from the actual tree |
| function_plot | plot | y = f(x) sampled with a safe evaluator; roots and extremes marked; sliders a, b, c |
| projectile | physics | exact kinematics; energy (per kg) conserved; v, vx, vy, g vectors |
| pendulum | physics | RK4 solution of θ'' = −(g/L)sinθ − cθ'; period check; energy bars |
| cpu_cycle | cpu | a tiny CPU actually executes the program (fetch/decode/execute) |
| neural_forward | neural | every weighted sum and activation of a 2-3-1 network |
| dc_motor, piston_engine, human_eye | model3d | labeled detailed parts, exploded/cross-section views; spinning rotor; exact piston/rod/crank/valve motion |
| *(from a wrong attempt)* | trace | MiniPy traces of your code vs a correct solution (shown only after you've solved it) |

## Player
Play/pause/step/speed, a scrubber, captions plus read-aloud narration (Hindi/English voices), quiz pauses (no XP),
**Ask while watching** (pause, ask the friend tutor, resume), sliders → recompute, export **.webm** video and
**.glb** 3D models, and 3D orbit/zoom/click-labels/exploded/cross-section.

## Blender (optional, real renders)
- Install Blender 4.x/5.x, or set `MENTOROS_BLENDER` to `blender.exe`. Detected automatically in `Program Files\Blender Foundation`.
- `POST /api/viz/{id}/render {quality, kind: png|mp4}` runs **one trusted template** (`backend/modules/viz/blender_scene.py`)
  with the validated parts spec: `blender --background --factory-startup --python blender_scene.py -- spec.json out`.
  No LLM text is passed to Blender as code.
- Quality: low = Workbench (seconds); medium/high = Eevee with bevels, smooth shading, studio lights, soft ground shadows.
- **Laptop-friendly:** renders queue in the background at below-normal priority with half the CPU threads. They wait while GPT-OSS
  is generating or memory is under 2.5 GB, have timeouts and Cancel, and can't block the UI.
- Verified in Claude's workspace with Blender 5.3.1 (bpy): PNG + MP4 jobs, progress, cancel. **Windows Blender is not yet
  verified** (Codex task).

## Not included (honest list)
- **Manim:** needs LaTeX/Cairo installs; the math and algorithm animations here are computed natively instead.
- **Plotly:** the plots are native canvas, so there's no 3 MB library and no CDN.
- **PyBullet:** projectile and pendulum use exact formulas/RK4, which is more accurate than a general engine for these cases. Rigid-body
  collisions are not covered yet.
- **Speech-to-text for prompts:** not yet (typed prompts; read-aloud works in English/Hindi).
- **Free-form 3D models of any topic:** only curated models. An AI-invented 3D model could be wrong, so instead the app says
  it can't animate that topic and offers an explanation.

## Caption language (contract 1.6)
Computed captions are written in English by the templates. The player's **Captions** menu can switch to Hinglish or
Hindi: `POST /api/viz/{id}/translate` asks GPT-OSS to translate captions, narration and questions, then **verifies** the
result (same number of steps and options, the same numbers in every field). A translation that changes or drops a
number is rejected (503 `translation_unavailable`) and the English captions stay. Accepted translations are cached
per language and shown with an **AI-translated** badge; frames, answers and computed values never change.

## Cinematic direction for 3D models (presentation only)
Computed motion (rotation, piston stroke) is never changed. While a 3D story plays:
- **Moves:** explode/assemble eases in and out, pulls back ~7% before it goes, lands slightly past and settles.
  Parts that travel further leave and land later (the "tail settles late"). `viz/cinematic.ts`.
- **Light:** one spotlight on each step's hero part (its `focus`, else the first caption part). The other lights dim
  to 40% (at least twice as dark). When the step changes, the light moves first.
- **Camera ("Director camera"):** opens wide on the whole model and moves closer step by step, framing the parts the
  step mentions. It moves only when the hero changes and arrives 0.35 s after the light. Dragging the view hands
  control to the learner; tick "Director camera" to give it back. Off when "reduce motion" is set.
- **Sound effects:** short synthesized sounds (no audio files) on the frame each part lands, matched to its material
  (metal clink, glass ping, soft thud). Only the 4 furthest-travelling parts sound, and there is silence for the
  8 frames before the final (payoff) step. Toggle: "Sound effects". `viz/sfx.ts`.
