import {
  cross,
  invert,
  lookAt,
  multiply,
  normalize,
  perspective,
  subtract,
  type Vec3,
} from './math';
import { FogRenderer, type CameraState } from './renderer';

const canvas = document.getElementById('viewport');
if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error('Canvas #viewport not found');
}

const renderer = new FogRenderer(canvas, {
  resolutionScale: 0.75,
  steps: 64,
  temporalBlend: 0.12,
  maxDistance: 36,
});

const orbit = {
  yaw: 0.7,
  pitch: 0.28,
  distance: 8.5,
  target: [0, 1.2, 0] as Vec3,
};

const FOV_Y = (50 * Math.PI) / 180;
const NEAR = 0.1;
const FAR = 120;

function updateCamera(): CameraState {
  const cosPitch = Math.cos(orbit.pitch);
  const position: Vec3 = [
    orbit.target[0] + orbit.distance * cosPitch * Math.sin(orbit.yaw),
    orbit.target[1] + orbit.distance * Math.sin(orbit.pitch),
    orbit.target[2] + orbit.distance * cosPitch * Math.cos(orbit.yaw),
  ];

  const worldUp: Vec3 = [0, 1, 0];
  const forward = normalize(subtract(orbit.target, position));
  const right = normalize(cross(forward, worldUp));
  const up = cross(right, forward);

  const aspect = canvas.clientWidth / Math.max(canvas.clientHeight, 1);
  const view = lookAt(position, orbit.target, worldUp);
  const projection = perspective(FOV_Y, aspect, NEAR, FAR);
  const viewProj = multiply(projection, view);

  return {
    position,
    right,
    up,
    forward,
    viewProj,
    invViewProj: invert(viewProj),
    tanHalfFov: Math.tan(FOV_Y / 2),
  };
}

let dragging = false;
let lastX = 0;
let lastY = 0;

canvas.addEventListener('pointerdown', (event) => {
  dragging = true;
  lastX = event.clientX;
  lastY = event.clientY;
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener('pointermove', (event) => {
  if (!dragging) {
    return;
  }
  const dx = event.clientX - lastX;
  const dy = event.clientY - lastY;
  lastX = event.clientX;
  lastY = event.clientY;
  orbit.yaw -= dx * 0.006;
  orbit.pitch = Math.max(-0.25, Math.min(1.15, orbit.pitch + dy * 0.006));
});

function endDrag(event: PointerEvent): void {
  if (!dragging) {
    return;
  }
  dragging = false;
  if (canvas.hasPointerCapture(event.pointerId)) {
    canvas.releasePointerCapture(event.pointerId);
  }
}

canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

canvas.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault();
    orbit.distance = Math.max(3.5, Math.min(16, orbit.distance * Math.exp(event.deltaY * 0.001)));
  },
  { passive: false },
);

function resizeToDisplay(): void {
  const rect = canvas.getBoundingClientRect();
  renderer.resize(rect.width, rect.height, Math.min(window.devicePixelRatio || 1, 2));
}

window.addEventListener('resize', resizeToDisplay);
resizeToDisplay();

const start = performance.now();
function frame(now: number): void {
  const elapsed = (now - start) / 1000;
  renderer.render(elapsed, updateCamera());
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
