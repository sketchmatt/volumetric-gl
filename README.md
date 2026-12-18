# volumetric-gl

A small WebGL2 volumetric fog demo with temporal reprojection. It raymarches an animated noise-based fog volume at reduced internal resolution, reconstructs a representative depth per pixel, and reprojects the previous frame's result with neighborhood clamping to keep the image stable at low step counts.

Live demo: https://sketchmatt.github.io/volumetric-gl/ (placeholder until the first Pages deploy)

## Why

Raymarching volumetric fog is expensive, and lowering the step count introduces visible banding and jitter. Instead of raising sample counts, this demo spends a little work on a temporal resolve pass:

- A jittered interleaved-gradient noise offset rotates per pixel each frame.
- The fog pass stores RGB plus average normalized depth in alpha.
- The temporal pass reconstructs the world point from that depth, reprojects it with the previous view-projection matrix, clamps the history to the current 3x3 neighborhood, and blends.
- Internal rendering runs at 0.75x resolution by default and is upscaled with a filmic curve and dithering.

## Install

Requires Node.js 18+ and a browser with WebGL2.

```sh
npm install
```

## Usage

```sh
npm run dev
```

Open the printed URL. Drag to orbit the camera and use the mouse wheel to dolly in and out.

```sh
npm run build
npm run preview
```

## Layout

- `index.html` — canvas host and module entry.
- `src/main.ts` — orbit camera controls and render loop.
- `src/renderer.ts` — WebGL2 programs, render targets, temporal ping-pong resolve.
- `src/shaders.ts` — GLSL ES 3.00 sources for raymarch, temporal resolve, and display.
- `src/math.ts` — minimal column-major mat4/vec3 helpers.

## Performance notes

- 64 raymarch steps at 0.75 internal resolution is the default; step size is derived from `maxDistance / steps`.
- Early-outs on transmittance below 0.01 skip the remaining march once the ray is fully occluded.
- RGBA16F targets are used when `EXT_color_buffer_float` is available, falling back to RGBA8 otherwise.
- Temporal blend defaults to 0.12: lower values are smoother but ghost more during fast camera moves.
- History is reset on resize so reprojection never samples a stale target.

## License

MIT © 2026 Mira Kovac
