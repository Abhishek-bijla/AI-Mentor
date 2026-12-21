import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import transmissionUrl from "./assets/spur-transmission.glb?url";
import { buildIntegral, disposeObjects, gearPose, gearRatio, gearTeeth, integralValues, type IntegralKind } from "./labGeometry";

type Experiment = IntegralKind | "gears";
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 });

export default function Lab3d() {
  const [kind, setKind] = useState<Experiment>("area");
  const [xMax, setXMax] = useState(2);
  const [yMax, setYMax] = useState(2);
  const [samples, setSamples] = useState(6);
  const [rpm, setRpm] = useState(12);
  const [running, setRunning] = useState(false);
  const [reversed, setReversed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [modelState, setModelState] = useState<"loading" | "ready" | "failed">("loading");

  const hostRef = useRef<HTMLDivElement>(null);
  const resetRef = useRef<(() => void) | null>(null);
  const redrawRef = useRef<(() => void) | null>(null);
  const integral = useMemo(() => ({ xMax, yMax, samples }), [xMax, yMax, samples]);
  const live = useRef({ integral, rpm, running, reversed });
  live.current = { integral, rpm, running, reversed };
  const values = integralValues(kind === "area" ? "area" : "volume", xMax, yMax, samples);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    } catch {
      setFailed(true);
      return;
    }

    renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.setClearColor(0x172133);
    const canvas = renderer.domElement;
    canvas.tabIndex = 0;
    canvas.setAttribute("aria-label", "Interactive 3D view. Arrow keys pan the camera.");
    host.appendChild(canvas);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 80);
    const controls = new OrbitControls(camera, canvas);
    controls.minDistance = 3;
    controls.maxDistance = 22;
    controls.listenToKeyEvents(canvas);
    if (kind === "gears") {
      camera.position.set(3.7, 2.7, 9.8);
      controls.target.set(0, -0.1, -0.3);
    } else if (kind === "area") {
      camera.position.set(4.3, 3.4, 8);
      controls.target.set(0, 1.15, 1.25);
    } else {
      camera.position.set(7.6, 6.5, 8.8);
      controls.target.set(0, 2.05, 0);
    }
    controls.update();
    controls.saveState();

    let environment: THREE.WebGLRenderTarget | undefined;
    if (kind === "gears") {
      const room = new RoomEnvironment();
      const pmrem = new THREE.PMREMGenerator(renderer);
      try {
        environment = pmrem.fromScene(room, 0.04);
        scene.environment = environment.texture;
        scene.environmentIntensity = 0.85;
      } catch {
        // Directional and hemisphere lights still illuminate the scene.
      } finally {
        room.dispose();
        pmrem.dispose();
      }
    } else {
      const grid = new THREE.GridHelper(7, 14, 0x57728e, 0x2f4159);
      grid.position.y = -0.012;
      scene.add(grid);
    }
    scene.add(new THREE.HemisphereLight(0xf4f7ff, 0x526078, kind === "gears" ? 0.8 : 1.6));
    const key = new THREE.DirectionalLight(0xffeed7, 2.7);
    key.position.set(2, 7, 5);
    const rim = new THREE.DirectionalLight(0xa9ceff, 1.7);
    rim.position.set(-5, 1, 3);
    scene.add(key, rim);

    let driver: THREE.Object3D | undefined;
    let driven: THREE.Object3D | undefined;
    let disposed = false;
    let math: THREE.Group | undefined;
    let lastIntegral: typeof integral | undefined;
    let angle = 0;
    let lastTime: number | undefined;
    let pending = 0;
    let contextLost = false;

    if (kind === "gears") {
      renderer.shadowMap.enabled = true;
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.normalBias = 0.025;
      key.shadow.bias = -0.0005;
      Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, far: 20 });
      key.shadow.camera.updateProjectionMatrix();
      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(160, 160),
        new THREE.MeshStandardMaterial({ color: 0x273343, roughness: 0.9 }),
      );
      floor.rotation.x = -Math.PI / 2;
      floor.position.y = -2.575;
      floor.receiveShadow = true;
      scene.fog = new THREE.Fog(0x172133, 16, 48);
      scene.add(floor);
      void new GLTFLoader().loadAsync(transmissionUrl).then(({ scene: model }) => {
        const driverRotor = model.getObjectByName("Driver_Rotor");
        const drivenRotor = model.getObjectByName("Driven_Rotor");
        if (disposed || !driverRotor || !drivenRotor) {
          disposeObjects(model);
          if (!disposed) setModelState("failed");
          return;
        }
        model.traverse((object) => {
          if (object instanceof THREE.Mesh) {
            object.castShadow = true;
            object.receiveShadow = true;
          }
        });
        driver = driverRotor;
        driven = drivenRotor;
        scene.add(model);
        setModelState("ready");
        schedule();
      }).catch(() => {
        if (!disposed) setModelState("failed");
      });
    }

    function schedule() {
      if (!pending && !contextLost) pending = requestAnimationFrame(render);
    }

    function render(time: number) {
      pending = 0;
      if (contextLost) return;
      const current = live.current;
      if (kind === "gears") {
        if (current.running && lastTime !== undefined) {
          const elapsed = Math.min((time - lastTime) / 1000, 0.1);
          const radians = elapsed * current.rpm * (2 * Math.PI / 60);
          angle = (angle + (current.reversed ? -radians : radians)) % (2 * Math.PI * gearRatio);
        }
        if (driver && driven) {
          const pose = gearPose(angle);
          driver.rotation.z = pose.driver;
          driven.rotation.z = pose.driven;
        }
        lastTime = current.running ? time : undefined;
        if (current.running) schedule();
      } else if (current.integral !== lastIntegral) {
        if (math) {
          scene.remove(math);
          disposeObjects(math);
        }
        const { xMax, yMax, samples } = current.integral;
        math = buildIntegral(kind, xMax, yMax, samples);
        scene.add(math);
        lastIntegral = current.integral;
      }
      renderer.render(scene, camera);
    }

    const lost = (event: Event) => {
      event.preventDefault();
      contextLost = true;
      setFailed(true);
      setRunning(false);
    };
    const restored = () => {
      contextLost = false;
      setFailed(false);
      schedule();
    };
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", restored);
    const resize = () => {
      const width = host.clientWidth;
      const height = host.clientHeight;
      if (!width || !height) return;
      camera.aspect = width / height;
      if (kind === "gears") camera.zoom = Math.min(1, camera.aspect / 1.05);
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
      schedule();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    controls.addEventListener("change", schedule);
    resize();
    resetRef.current = () => {
      angle = 0;
      lastTime = undefined;
      controls.reset();
      schedule();
    };
    redrawRef.current = schedule;
    return () => {
      disposed = true;
      redrawRef.current = null;
      resetRef.current = null;
      cancelAnimationFrame(pending);
      observer.disconnect();
      controls.removeEventListener("change", schedule);
      controls.dispose();
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
      disposeObjects(scene);
      key.shadow.dispose();
      environment?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
  }, [kind]);

  useEffect(() => {
    redrawRef.current?.();
  }, [integral, rpm, running, reversed]);

  const openExperiment = (experiment: Experiment) => {
    if (experiment === kind) return;
    setFailed(false);
    setModelState("loading");
    setRunning(false);
    setKind(experiment);
  };

  return (
    <div className="lab-3d" data-testid="visualize-lab">
      <div className="viz-controls" role="group" aria-label="3D experiments">
        <button type="button" aria-pressed={kind === "area"} onClick={() => openExperiment("area")}>Definite integral</button>
        <button type="button" aria-pressed={kind === "volume"} onClick={() => openExperiment("volume")}>Double integral</button>
        <button type="button" aria-pressed={kind === "gears"} onClick={() => openExperiment("gears")}>Spur gears</button>
      </div>
      <div className="viz-3d">
        <div>
          <div className="lab-3d-host" ref={hostRef} hidden={failed} data-testid="lab-3d-viewport" />
          {failed && <p role="status">The 3D view needs WebGL 2. The controls and calculated values are still available.</p>}
          {!failed && kind === "gears" && modelState === "loading" && <p role="status">Loading the gear transmission…</p>}
          {!failed && kind === "gears" && modelState === "failed" && <p role="status">The gear model could not load. You can still calculate the driven speed.</p>}
          {!failed && <p className="muted">Drag to orbit, scroll to zoom, or focus the view and use the arrow keys to pan.</p>}
        </div>
        <div className="viz-3d-side">
          {kind === "gears" ? (
            <>
              <h4>Spur gear transmission</h4>
              <p>Bronze drives steel. The driven gear turns in the opposite direction at half the speed.</p>
              <label>Driver speed <input aria-label="Driver speed" type="range" min="1" max="48" step="1" value={rpm} onChange={(event) => setRpm(event.currentTarget.valueAsNumber)} /> {rpm} rpm</label>
              <p data-testid="lab-gear-output">Driven speed <strong>{number.format(rpm / gearRatio)} rpm</strong></p>
              <p>Ratio <strong>{gearRatio}:1</strong> · {gearTeeth.driver} and {gearTeeth.driven} teeth</p>
              <div className="viz-controls">
                <button type="button" disabled={failed || modelState !== "ready"} onClick={() => setRunning(!running)}>{running ? "Pause gears" : "Run gears"}</button>
                <button type="button" aria-pressed={reversed} onClick={() => setReversed(!reversed)}>Reverse</button>
              </div>
            </>
          ) : (
            <>
              <h4>{kind === "area" ? "Area under a curve" : "Volume under a surface"}</h4>
              <p>{kind === "area" ? "f(x) = 1 + x²/4" : "f(x, y) = 1 + (x² + y²)/4"}</p>
              <p>Gold shows the true {kind === "area" ? "curve. Blue rectangles sample it at their midpoints." : "surface. Blue columns sample it at cell midpoints."}</p>
              <p className="muted">Red x · Green height{kind === "volume" ? " · Purple y" : ""}</p>
              <label>Upper x bound <input aria-label="Upper x bound" type="range" min="0.5" max="3" step="0.25" value={xMax} onChange={(event) => setXMax(event.currentTarget.valueAsNumber)} /> {xMax}</label>
              {kind === "volume" && <label>Upper y bound <input aria-label="Upper y bound" type="range" min="0.5" max="3" step="0.25" value={yMax} onChange={(event) => setYMax(event.currentTarget.valueAsNumber)} /> {yMax}</label>}
              <label>Subdivisions <input aria-label="Subdivisions" type="range" min="1" max="24" step="1" value={samples} onChange={(event) => setSamples(event.currentTarget.valueAsNumber)} /> {samples}{kind === "volume" ? " per axis" : ""}</label>
              <dl className="lab-3d-values" aria-label="Integral results">
                <div><dt>Exact {kind}</dt><dd data-testid="lab-exact">{number.format(values.exact)}</dd></div>
                <div><dt>Midpoint estimate</dt><dd data-testid="lab-estimate">{number.format(values.sum)}</dd></div>
                <div><dt>Absolute error</dt><dd>{number.format(Math.abs(values.exact - values.sum))}</dd></div>
              </dl>
            </>
          )}
          <button type="button" disabled={failed} onClick={() => resetRef.current?.()}>Reset view</button>
        </div>
      </div>
    </div>
  );
}

