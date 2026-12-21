import * as THREE from "three";

export type IntegralKind = "area" | "volume";

export function integrand(x: number, y = 0) {
  return 1 + (x * x + y * y) / 4;
}

export function integralValues(kind: IntegralKind, xMax: number, yMax: number, samples: number) {
  const dx = xMax / samples;
  const dy = yMax / samples;
  let sum = 0;
  for (let i = 0; i < samples; i++) {
    const x = (i + 0.5) * dx;
    if (kind === "area") {
      sum += integrand(x) * dx;
      continue;
    }
    for (let j = 0; j < samples; j++) sum += integrand(x, (j + 0.5) * dy) * dx * dy;
  }
  const area = xMax + xMax ** 3 / 12;
  const exact = kind === "area" ? area : yMax * area + xMax * yMax ** 3 / 12;
  return { sum, exact };
}

export function disposeObjects(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  root.traverse((object) => {
    const drawable = object as THREE.Mesh;
    if (drawable.geometry) geometries.add(drawable.geometry);
    if (Array.isArray(drawable.material)) drawable.material.forEach((material) => materials.add(material));
    else if (drawable.material) materials.add(drawable.material);
    if (object instanceof THREE.InstancedMesh) object.dispose();
  });
  geometries.forEach((geometry) => geometry.dispose());
  materials.forEach((material) => material.dispose());
}

export function buildIntegral(kind: IntegralKind, xMax: number, yMax: number, samples: number) {
  const group = new THREE.Group();
  const dx = xMax / samples;
  const dy = yMax / samples;
  const color = new THREE.Color();
  // Math coordinates are (x, y, height). Height is the renderer's up axis.
  const origin = new THREE.Vector3(-1.5, 0, 1.5);
  const depth = kind === "area" ? 0.13 : dy;
  const rows = kind === "area" ? 1 : samples;
  const cells = new THREE.InstancedMesh(
    new THREE.BoxGeometry(),
    new THREE.MeshStandardMaterial({ roughness: 0.64, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }),
    samples * rows,
  );
  const model = new THREE.Object3D();
  const edges = new THREE.EdgesGeometry(cells.geometry);
  const points = edges.getAttribute("position");
  const wire: number[] = [];
  for (let i = 0; i < samples; i++) {
    for (let j = 0; j < rows; j++) {
      const x = (i + 0.5) * dx;
      const y = kind === "area" ? 0 : (j + 0.5) * dy;
      const h = integrand(x, y);
      model.scale.set(dx, h, depth);
      model.position.set(origin.x + x, h / 2, origin.z - y);
      model.updateMatrix();
      const index = i * rows + j;
      cells.setMatrixAt(index, model.matrix);
      cells.setColorAt(index, color.setHSL(0.59 - 0.16 * (h - 1) / 4.5, 0.75, 0.49));
      for (let p = 0; p < points.count; p++) {
        wire.push(model.position.x + points.getX(p) * dx, model.position.y + points.getY(p) * h, model.position.z + points.getZ(p) * depth);
      }
    }
  }
  edges.dispose();
  const wireGeometry = new THREE.BufferGeometry();
  wireGeometry.setAttribute("position", new THREE.Float32BufferAttribute(wire, 3));
  group.add(cells, new THREE.LineSegments(wireGeometry, new THREE.LineBasicMaterial({ color: 0x13344c })));

  // Sample the true curve or surface independently of the midpoint columns.
  const curveMaterial = new THREE.LineBasicMaterial({ color: 0xffcb79 });
  const lines: number[] = [];
  const segments = 48;
  const addCurve = (point: (t: number) => [number, number]) => {
    for (let i = 0; i <= segments; i++) {
      const [x, y] = point(i / segments);
      const frontOffset = kind === "area" ? 0.075 : 0;
      const p = [origin.x + x, integrand(x, y), origin.z - y + frontOffset];
      lines.push(...p);
      if (i > 0 && i < segments) lines.push(...p);
    }
  };
  if (kind === "area") addCurve((t) => [xMax * t, 0]);
  else {
    for (let i = 0; i <= 8; i++) {
      addCurve((t) => [xMax * t, yMax * i / 8]);
      addCurve((t) => [xMax * i / 8, yMax * t]);
    }
  }
  const curve = new THREE.BufferGeometry();
  curve.setAttribute("position", new THREE.Float32BufferAttribute(lines, 3));
  group.add(new THREE.LineSegments(curve, curveMaterial));

  const axisLength = 3.35;
  const axes: [THREE.Vector3, number, number][] = [
    [new THREE.Vector3(1, 0, 0), axisLength, 0xf87171],
    [new THREE.Vector3(0, 1, 0), kind === "area" ? 3.55 : 5.8, 0x86efac],
  ];
  if (kind === "volume") axes.push([new THREE.Vector3(0, 0, -1), axisLength, 0xa5b4fc]);
  for (const [direction, length, axisColor] of axes) {
    group.add(new THREE.ArrowHelper(direction, origin, length, axisColor, 0.15, 0.09));
  }
  return group;
}

export const gearTeeth = { driver: 20, driven: 40 } as const;
export const gearRatio = gearTeeth.driven / gearTeeth.driver;

export function gearPose(driverAngle: number) {
  return {
    driver: driverAngle,
    driven: Math.PI - Math.PI / gearTeeth.driven - driverAngle / gearRatio,
  };
}
