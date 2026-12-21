import { useEffect, useRef, useState, type RefObject } from "react";
import { usePortraitUrl, type Portrait } from "../lib/portrait";
import type { Visemes } from "../lib/lipsync";

export function PortraitTutor({ portrait, speaking, speechLevel, visemes }: {
  portrait: Portrait;
  speaking: boolean;
  speechLevel?: RefObject<number | null>;
  /** Mouth shapes from the live voice: open drives the jaw, ee/ih spread the lips, ou/oh round them. */
  visemes?: RefObject<Visemes | null>;
}) {
  const url = usePortraitUrl(portrait.image);
  const picture = useRef<HTMLImageElement>(null);
  const patch = useRef<HTMLCanvasElement>(null);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const { width, height } = dimensions;
  const { x, y, width: mouthWidth, movement = 65 } = portrait.mouth;
  const centerX = Math.round(width * x / 100);
  const centerY = Math.round(height * y / 100);
  const radius = width * mouthWidth / 200;
  const halfWidth = Math.floor(Math.min(radius * 1.2, centerX, width - centerX));
  const above = Math.floor(Math.min(radius * 0.5, centerY));
  const below = Math.floor(Math.min(radius * 0.92, height - centerY));
  const left = centerX - halfWidth;
  const top = centerY - above;
  const regionWidth = 2 * halfWidth;
  const regionHeight = above + below;
  const scale = Math.min(1, 384 / Math.max(1, regionWidth, regionHeight));

  useEffect(() => {
    const overlay = patch.current;
    const image = picture.current;
    if (!speaking || !url || !overlay || !image || !image.complete) return;
    const ctx = overlay.getContext("2d");
    if (!ctx || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const w = overlay.width;
    const h = overlay.height;
    ctx.drawImage(image, left, top, regionWidth, regionHeight, 0, 0, w, h);
    const source = ctx.getImageData(0, 0, w, h).data;
    const output = ctx.createImageData(w, h);
    const center = above * (h - 1) / regionHeight;
    const strength = h * 0.24 * movement / 100;
    const across = Float32Array.from({ length: w }, (_, col) => Math.sin(Math.PI * col / (w - 1)) ** 2);
    const down = Float32Array.from({ length: h }, (_, row) => {
      if (row <= center) {
        const t = row / center;
        return -0.3 * Math.sin(Math.PI * t) * t;
      }
      const t = (row - center) / (h - 1 - center);
      return Math.sin(Math.PI * t) * (1 - 0.55 * t);
    });
    let frame = 0;
    let level = 0;
    let spread = 0;
    let last = -Infinity;
    const paint = (now: number) => {
      frame = requestAnimationFrame(paint);
      if (now - last < 1000 / 30) return;
      last = now;
      const v = visemes?.current;
      const target = v ? v.open : speechLevel?.current ?? (0.37 + 0.18 * Math.sin(now / 75));
      const voiced = v ? Math.min(1, v.aa + 0.8 * v.oh + 0.6 * v.ou + 0.45 * v.ee + 0.35 * v.ih) : Math.max(0, Math.min(1, (target - 0.04) / 0.96));
      level += (voiced - level) * (voiced > level ? 0.66 : 0.36);
      // Lip width: positive spreads ("ee"), negative rounds ("oo"/"oh"); corners stay anchored.
      const wantSpread = v ? 0.12 * v.ee + 0.05 * v.ih - 0.16 * v.ou - 0.08 * v.oh : 0;
      spread += (wantSpread - spread) * 0.4;
      if (level < 0.01) {
        ctx.clearRect(0, 0, w, h);
        return;
      }
      // Keep the mouth corners and outer face in place. The lower lip and jaw move farther than the upper lip.
      for (let row = 0; row < h; row++) {
        const displacement = down[row] * strength * level;
        const rowSpread = spread * Math.abs(down[row]) * 1.6; // strongest at the lips, none at the edges
        const cx = (w - 1) / 2;
        for (let col = 0; col < w; col++) {
          const fromY = Math.max(0, Math.min(h - 1, row - displacement * across[col]));
          const wholeY = Math.floor(fromY);
          const mix = fromY - wholeY;
          const sx = Math.max(0, Math.min(w - 1, Math.round(cx + (col - cx) / (1 + rowSpread * across[col]))));
          const first = 4 * (wholeY * w + sx);
          const second = Math.min(first + 4 * w, 4 * ((h - 1) * w + sx));
          const dest = 4 * (row * w + col);
          for (let channel = 0; channel < 3; channel++) {
            output.data[dest + channel] = source[first + channel] * (1 - mix) + source[second + channel] * mix;
          }
          output.data[dest + 3] = 255;
        }
      }
      ctx.putImageData(output, 0, 0);
    };
    frame = requestAnimationFrame(paint);
    return () => {
      cancelAnimationFrame(frame);
      ctx.clearRect(0, 0, w, h);
    };
  }, [above, left, movement, regionHeight, regionWidth, speaking, speechLevel, visemes, top, url]);

  if (!url) return null;
  return (
    <div className="portrait-tutor" data-speaking={speaking}
      style={width && height ? { width: `min(100%, ${width}px, ${24 * width / height}rem)` } : undefined}>
      <img ref={picture} src={url} alt="Your photo tutor" draggable={false}
        onLoad={(event) => setDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} />
      {speaking && movement > 0 && halfWidth >= 2 && above >= 2 && below >= 2 ? (
        <canvas ref={patch} aria-hidden="true" width={Math.max(2, Math.round(regionWidth * scale))}
          height={Math.max(3, Math.round(regionHeight * scale))}
          style={{ left: `${100 * left / width}%`, top: `${100 * top / height}%`,
            width: `${100 * regionWidth / width}%`, height: `${100 * regionHeight / height}%` }} />
      ) : null}
    </div>
  );
}
