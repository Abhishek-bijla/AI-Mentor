/** Hand-made Visualization fixtures, one per engine, for tests and offline UI development. */
import type {
  ArrayFrame, CpuFrame, GraphFrame, Model3dFrame, Model3dScene, NeuralFrame, PhysicsFrame, PlotFrame, TraceFrame, Visualization, VizEngine,
} from "../../api/contract";

const base = (id: string, engine: VizEngine, template: string, title: string): Omit<Visualization, "scene" | "frames" | "steps"> => ({
  id, template, title, topic: title.toLowerCase(), engine, accuracy: engine === "model3d" ? "illustrative" : "computed",
  accuracy_note: engine === "model3d" ? "Simplified illustrative model" : "Frames computed by running the algorithm",
  router: "keywords", quality: "medium", params: {}, param_schema: [], fps: 2, created_at: "2026-12-21T10:00:00Z", renders: [],
});

const arrayFrames: ArrayFrame[] = [
  { array: [2, 5, 8, 12, 16, 23, 38], pointers: { lo: 0, hi: 6, mid: 3 }, highlight: [3], sorted: [], compare: [3, 3] },
  { array: [2, 5, 8, 12, 16, 23, 38], pointers: { lo: 4, hi: 6, mid: 5 }, highlight: [5], sorted: [] },
  { array: [2, 5, 8, 12, 16, 23, 38], pointers: { lo: 4, hi: 6, mid: 5 }, highlight: [], sorted: [], found: 5 },
];
export const VIZ_ARRAY: Visualization = {
  ...base("viz_a1", "array", "binary_search", "Binary search for 23"),
  params: { target: 23, size: 7 },
  param_schema: [
    { name: "target", label: "Target", kind: "number", min: 0, max: 50, step: 1, default: 23 },
    { name: "order", label: "Order", kind: "choice", choices: ["asc", "desc"], default: "asc" },
  ],
  scene: {},
  frames: arrayFrames,
  steps: [
    { frame: 0, caption: "Check the middle element 12.", narration: "We start in the middle. 12 is smaller than 23." },
    { frame: 1, caption: "Search the right half.", narration: "So 23 must be on the right side.",
      question: { prompt: "Which half do we search next?", options: ["Left half", "Right half"], answer_index: 1, explanation: "23 > 12, so it can only be to the right." } },
    { frame: 2, caption: "Found 23 at index 5!", narration: "Found it at index five." },
  ],
};

const graphFrames: GraphFrame[] = [
  { nodes: [{ id: "a", label: "8", x: 0.5, y: 0 }, { id: "b", label: "3", x: 0.25, y: 0.5 }], edges: [{ from: "a", to: "b", label: "L" }], note: "Insert 3" },
  { nodes: [{ id: "a", label: "8", x: 0.5, y: 0 }, { id: "b", label: "3", x: 0.25, y: 0.5 }, { id: "c", label: "10", x: 0.75, y: 0.5, highlight: true }],
    edges: [{ from: "a", to: "b" }, { from: "a", to: "c" }], note: "Insert 10" },
];
export const VIZ_STRUCTURE: Visualization = {
  ...base("viz_s1", "structure", "bst_insert", "BST insert"), scene: {}, frames: graphFrames,
  steps: [{ frame: 0, caption: "3 goes left of 8.", narration: "Three is smaller, so it goes left." }, { frame: 1, caption: "10 goes right.", narration: "Ten is bigger, so right." }],
};

const pts = (k: number): [number, number][] => Array.from({ length: 21 }, (_, i) => [i - 10, (k * (i - 10) * (i - 10)) / 10]);
const plotFrames: PlotFrame[] = [{ series: [{ label: "y = x²/10", points: pts(1) }], markers: [{ x: 0, y: 0, label: "vertex" }] }, { series: [{ label: "y = 2x²/10", points: pts(2) }] }];
export const VIZ_PLOT: Visualization = {
  ...base("viz_p1", "plot", "function_plot", "Parabola"), scene: { x_range: [-10, 10], y_range: [-2, 20], expressions: ["x**2/10"] },
  params: { a: 1 }, param_schema: [{ name: "a", label: "a", kind: "number", min: 0, max: 5, step: 0.5, default: 1 }],
  frames: plotFrames, steps: [{ frame: 0, caption: "A parabola.", narration: "This is a parabola." }],
};

const G = 9.81;
const physFrames: PhysicsFrame[] = Array.from({ length: 13 }, (_, i) => {
  const t = i * 0.12;
  const vx = 8, vy = 8 - G * t;
  const x = vx * t, y = Math.max(0, 8 * t - 0.5 * G * t * t);
  const ke = 0.5 * (vx * vx + vy * vy), pe = G * y;
  return {
    t, bodies: [{ id: "ball", x, y, vx, vy }],
    trail: Array.from({ length: i + 1 }, (_, k) => [vx * k * 0.12, Math.max(0, 8 * k * 0.12 - 0.5 * G * (k * 0.12) ** 2)] as [number, number]),
    readouts: { x, y, vx, vy },
    energy: { kinetic: ke, potential: pe, total: ke + pe },
    vectors: [
      { body: "ball", dx: vx, dy: vy, label: "v", kind: "velocity" },
      { body: "ball", dx: vx, dy: 0, label: "vx", kind: "component" },
      { body: "ball", dx: 0, dy: vy, label: "vy", kind: "component" },
      { body: "ball", dx: 0, dy: -1, label: "mg", kind: "force" },
    ],
  };
});
export const VIZ_PHYSICS: Visualization = {
  ...base("viz_ph1", "physics", "projectile", "Projectile at 45°"), scene: { kind: "projectile", bounds: { xmin: 0, xmax: 14, ymin: 0, ymax: 5 }, units: "m" },
  params: { angle: 45, speed: 11.3 }, fps: 8,
  frames: physFrames, steps: [{ frame: 0, caption: "Launch at 45°.", narration: "The ball is launched." }, { frame: 6, caption: "Top of the flight: vy = 0.", narration: "At the top the vertical speed is zero." }],
};

const L = 2;
const pendFrames: PhysicsFrame[] = Array.from({ length: 16 }, (_, i) => {
  const t = i * 0.1;
  const th = 0.5 * Math.cos(Math.sqrt(G / L) * t);
  const x = L * Math.sin(th), y = 2.5 - L * Math.cos(th);
  // Energy per kg, exactly conserved (no damping): E = g·L·(1 − cos θ0).
  const pe = G * (y - 0.5);
  const ke = Math.max(0, G * L * (1 - Math.cos(0.5)) - pe);
  const w = -Math.sign(Math.sin(Math.sqrt(G / L) * t)) * Math.sqrt(2 * ke) / L;
  return {
    t, bodies: [{ id: "bob", x, y }], readouts: { "θ°": (th * 180) / Math.PI, "ω": w },
    energy: { kinetic: ke, potential: pe, total: ke + pe },
    vectors: [{ body: "bob", dx: L * w * Math.cos(th), dy: L * w * Math.sin(th), label: "v", kind: "velocity" }, { body: "bob", dx: 0, dy: -0.8, label: "mg", kind: "force" }],
  };
});
export const VIZ_PENDULUM: Visualization = {
  ...base("viz_pd1", "physics", "pendulum", "Simple pendulum"), scene: { kind: "pendulum", bounds: { xmin: -2, xmax: 2, ymin: 0, ymax: 2.6 }, pivot: [0, 2.5], units: "m" },
  fps: 10, frames: pendFrames, steps: [{ frame: 0, caption: "Released from 28.6°.", narration: "We release the bob." }],
};

const cpuFrames: CpuFrame[] = [
  { phase: "fetch", pc: 0, ir: "", registers: { A: 0, B: 0 }, memory: [5, 7, 0, 0], flags: { Z: false }, active: ["pc", "mem:0"], output: [] },
  { phase: "decode", pc: 0, ir: "LOAD A, [0]", registers: { A: 0, B: 0 }, memory: [5, 7, 0, 0], flags: { Z: false }, active: ["ir"], output: [] },
  { phase: "execute", pc: 1, ir: "LOAD A, [0]", registers: { A: 5, B: 0 }, memory: [5, 7, 0, 0], flags: { Z: false }, active: ["reg:A", "alu"], output: [5] },
];
export const VIZ_CPU: Visualization = {
  ...base("viz_c1", "cpu", "cpu_cycle", "How a CPU runs code"), scene: { program: [{ addr: 0, text: "LOAD A, [0]" }, { addr: 1, text: "ADD A, [1]" }, { addr: 2, text: "OUT A" }], memory_size: 4 },
  frames: cpuFrames, steps: [{ frame: 0, caption: "Fetch", narration: "Fetch the instruction." }, { frame: 1, caption: "Decode", narration: "Decode it." }, { frame: 2, caption: "Execute", narration: "Execute it." }],
};

const neuralFrames: NeuralFrame[] = [
  { activations: [[1, 0.5], [null], [null]], active: null },
  { activations: [[1, 0.5], [0.73], [null]], active: [1, 0], z: 1, formula: "z = 0.8·1 + 0.4·0.5 + 0 = 1.0 → σ(z) = 0.73" },
];
export const VIZ_NEURAL: Visualization = {
  ...base("viz_n1", "neural", "forward_pass", "Forward pass"), scene: { layers: [2, 1, 1], weights: [[[0.8, 0.4]], [[1.2]]], biases: [[0], [0]], activation: "sigmoid", input: [1, 0.5] },
  frames: neuralFrames, steps: [{ frame: 0, caption: "Inputs.", narration: "These are the inputs." }, { frame: 1, caption: "Hidden neuron.", narration: "Weighted sum then sigmoid." }],
};

const model3dScene: Model3dScene = {
  camera: [4.5, 3, 6], cross_section_axis: "x", environment: "studio",
  parts: [
    { id: "base", name: "Base plate", description: "Holds the motor steady.", shape: "box", size: [3.2, 0.25, 2.2], position: [0, -1.25, 0], rotation: [0, 0, 0], color: "#4a5563", explode: [0, -0.8, 0], smooth: true, material: { metalness: 0.2, roughness: 0.5 } },
    { id: "stator", name: "Stator (magnets)", description: "Permanent magnets that make a steady magnetic field.", shape: "cylinder", size: [1.1, 2], position: [0, 0, 0], rotation: [Math.PI / 2, 0, 0], color: "#8899aa", explode: [0, 0, -1.5], material: { metalness: 0.8, roughness: 0.35, opacity: 0.45 } },
    { id: "rotor", name: "Rotor (armature)", description: "Coil that spins when current flows.", shape: "cylinder", size: [0.7, 1.8], position: [0, 0, 0], rotation: [Math.PI / 2, 0, 0], color: "#c87533", explode: [0, 0, 0], material: { metalness: 0.9, roughness: 0.3 } },
    { id: "shaft", name: "Shaft", description: "Turns with the rotor and drives the load.", shape: "cylinder", size: [0.12, 3.2], position: [0, 0, 0.6], rotation: [Math.PI / 2, 0, 0], color: "#d0d4da", explode: [0, 0, 1], material: { metalness: 1, roughness: 0.2 }, attached_to: "rotor" },
    { id: "brush", name: "Brushes", description: "Carry current to the commutator.", shape: "box", size: [0.3, 0.3, 0.5], position: [0, 0.95, 1.1], rotation: [0, 0, 0], color: "#333333", explode: [0, 1, 1], smooth: true },
    { id: "led", name: "Power LED", description: "Glows when current flows.", shape: "sphere", size: [0.12], position: [1.3, -1.05, 0.8], rotation: [0, 0, 0], color: "#22c55e", explode: [0.6, -0.6, 0.4], material: { emissive: "#22c55e" } },
  ],
};
const model3dFrames: Model3dFrame[] = Array.from({ length: 12 }, (_, i) => ({
  focus: i < 6 ? null : "rotor",
  exploded: i < 8 ? 0 : (i - 7) / 4,
  cut: null,
  transforms: { rotor: { rotation: [0, 0, (i * Math.PI) / 6] } },
  caption_parts: i < 4 ? ["rotor", "shaft"] : ["brush", "stator"],
}));
export const VIZ_MODEL3D: Visualization = {
  ...base("viz_m1", "model3d", "dc_motor", "DC motor"), scene: model3dScene as unknown as Record<string, unknown>, frames: model3dFrames, fps: 6,
  steps: [{ frame: 0, caption: "The rotor spins inside the magnets.", narration: "Here is a DC motor." }, { frame: 6, caption: "Focus on the rotor.", narration: "The rotor spins." }, { frame: 8, caption: "Exploded view.", narration: "Now we pull the parts apart." }],
};

const traceFrames: TraceFrame[] = [
  { left: { line: 1, vars: { n: "3" }, output: "" }, right: { line: 1, vars: { n: "3" }, output: "" }, diverged: false },
  { left: { line: 2, vars: { n: "3", total: "0" }, output: "" }, right: { line: 2, vars: { n: "3", total: "1" }, output: "" }, diverged: true },
];
export const VIZ_TRACE: Visualization = {
  ...base("viz_t1", "trace", "trace_compare", "Your code vs reference"),
  scene: { left_title: "Your code", right_title: "Reference", left_code: "def f(n):\n    total = 0\n    return total", right_code: "def f(n):\n    total = 1\n    return total", call: "f(3)" },
  frames: traceFrames, steps: [{ frame: 0, caption: "Both start.", narration: "Both start the same." }, { frame: 1, caption: "total differs here.", narration: "Here total differs." }],
};

export const VIZ_TEXT: Visualization = {
  ...base("viz_x1", "text", "text", "How photosynthesis works"), scene: {}, frames: [], fallback_reason: "No matching template",
  steps: [{ frame: 0, caption: "Light is absorbed.", narration: "Leaves absorb light." }, { frame: 1, caption: "Sugar is made.", narration: "Plants make sugar." }],
};

export const ALL_VIZ: Visualization[] = [VIZ_ARRAY, VIZ_STRUCTURE, VIZ_PLOT, VIZ_PHYSICS, VIZ_PENDULUM, VIZ_CPU, VIZ_NEURAL, VIZ_MODEL3D, VIZ_TRACE, VIZ_TEXT];
