import { COPY_FRAG, FOG_FRAG, FULLSCREEN_VERT, TEMPORAL_FRAG } from './shaders';

export interface CameraState {
  position: [number, number, number];
  right: [number, number, number];
  up: [number, number, number];
  forward: [number, number, number];
  viewProj: Float32Array;
  invViewProj: Float32Array;
  tanHalfFov: number;
}

export interface RendererOptions {
  resolutionScale?: number;
  maxDistance?: number;
  temporalBlend?: number;
  steps?: number;
}

interface RenderTarget {
  framebuffer: WebGLFramebuffer;
  texture: WebGLTexture;
  width: number;
  height: number;
}

type UniformMap = Record<string, WebGLUniformLocation | null>;

export class FogRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly fogProgram: WebGLProgram;
  private readonly temporalProgram: WebGLProgram;
  private readonly copyProgram: WebGLProgram;
  private readonly fogUniforms: UniformMap;
  private readonly temporalUniforms: UniformMap;
  private readonly copyUniforms: UniformMap;
  private readonly vao: WebGLVertexArrayObject;
  private readonly maxDistance: number;
  private readonly temporalBlend: number;
  private readonly steps: number;
  private readonly resolutionScale: number;
  private readonly useFloatTargets: boolean;

  private fogTarget: RenderTarget | null = null;
  private historyTargets: [RenderTarget, RenderTarget] | null = null;
  private historyIndex = 0;
  private historyValid = false;
  private prevViewProj: Float32Array | null = null;
  private canvasWidth = 1;
  private canvasHeight = 1;

  constructor(canvas: HTMLCanvasElement, options: RendererOptions = {}) {
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      depth: false,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      throw new Error('WebGL2 is required for volumetric-gl');
    }

    this.gl = gl;
    this.resolutionScale = options.resolutionScale ?? 0.75;
    this.maxDistance = options.maxDistance ?? 36;
    this.temporalBlend = options.temporalBlend ?? 0.12;
    this.steps = options.steps ?? 64;
    this.useFloatTargets = gl.getExtension('EXT_color_buffer_float') !== null;

    this.fogProgram = createProgram(gl, FULLSCREEN_VERT, FOG_FRAG);
    this.temporalProgram = createProgram(gl, FULLSCREEN_VERT, TEMPORAL_FRAG);
    this.copyProgram = createProgram(gl, FULLSCREEN_VERT, COPY_FRAG);
    this.fogUniforms = collectUniforms(gl, this.fogProgram);
    this.temporalUniforms = collectUniforms(gl, this.temporalProgram);
    this.copyUniforms = collectUniforms(gl, this.copyProgram);
    this.vao = createFullscreenTriangle(gl);

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
  }

  resize(cssWidth: number, cssHeight: number, pixelRatio = 1): void {
    const gl = this.gl;
    const canvas = gl.canvas as HTMLCanvasElement;
    const width = Math.max(1, Math.floor(cssWidth * pixelRatio));
    const height = Math.max(1, Math.floor(cssHeight * pixelRatio));
    if (width === this.canvasWidth && height === this.canvasHeight && this.fogTarget) {
      return;
    }

    this.canvasWidth = width;
    this.canvasHeight = height;
    canvas.width = width;
    canvas.height = height;

    this.destroyTargets();

    const targetWidth = Math.max(1, Math.floor(width * this.resolutionScale));
    const targetHeight = Math.max(1, Math.floor(height * this.resolutionScale));
    this.fogTarget = createRenderTarget(gl, targetWidth, targetHeight, this.useFloatTargets);
    this.historyTargets = [
      createRenderTarget(gl, targetWidth, targetHeight, this.useFloatTargets),
      createRenderTarget(gl, targetWidth, targetHeight, this.useFloatTargets),
    ];
    this.historyIndex = 0;
    this.historyValid = false;
    this.prevViewProj = null;
  }

  render(timeSeconds: number, camera: CameraState): void {
    const gl = this.gl;
    if (!this.fogTarget || !this.historyTargets) {
      throw new Error('Call resize() before render()');
    }

    const fog = this.fogTarget;
    const history = this.historyTargets;

    // 1. Raymarch the fog volume into the current-frame target.
    gl.bindFramebuffer(gl.FRAMEBUFFER, fog.framebuffer);
    gl.viewport(0, 0, fog.width, fog.height);
    gl.useProgram(this.fogProgram);
    gl.uniform2f(this.fogUniforms.u_res!, fog.width, fog.height);
    gl.uniform1f(this.fogUniforms.u_time!, timeSeconds);
    gl.uniform3f(this.fogUniforms.u_camPos!, ...camera.position);
    gl.uniform3f(this.fogUniforms.u_camRight!, ...camera.right);
    gl.uniform3f(this.fogUniforms.u_camUp!, ...camera.up);
    gl.uniform3f(this.fogUniforms.u_camForward!, ...camera.forward);
    gl.uniform1f(this.fogUniforms.u_tanHalfFov!, camera.tanHalfFov);
    gl.uniform1f(this.fogUniforms.u_maxDistance!, this.maxDistance);
    gl.uniform1i(this.fogUniforms.u_steps!, this.steps);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 2. Resolve against reprojected history into the other ping-pong target.
    const readHistory = history[this.historyIndex];
    const writeHistory = history[1 - this.historyIndex];
    gl.bindFramebuffer(gl.FRAMEBUFFER, writeHistory.framebuffer);
    gl.viewport(0, 0, writeHistory.width, writeHistory.height);
    gl.useProgram(this.temporalProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, fog.texture);
    gl.uniform1i(this.temporalUniforms.u_current!, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, readHistory.texture);
    gl.uniform1i(this.temporalUniforms.u_history!, 1);
    gl.uniform2f(this.temporalUniforms.u_res!, writeHistory.width, writeHistory.height);
    gl.uniformMatrix4fv(this.temporalUniforms.u_invViewProj!, false, camera.invViewProj);
    gl.uniformMatrix4fv(
      this.temporalUniforms.u_prevViewProj!,
      false,
      this.historyValid && this.prevViewProj ? this.prevViewProj : camera.viewProj,
    );
    gl.uniform3f(this.temporalUniforms.u_camPos!, ...camera.position);
    gl.uniform1f(this.temporalUniforms.u_blend!, this.historyValid ? this.temporalBlend : 1);
    gl.uniform1f(this.temporalUniforms.u_maxDistance!, this.maxDistance);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    this.historyIndex = 1 - this.historyIndex;
    this.historyValid = true;
    this.prevViewProj = new Float32Array(camera.viewProj);

    // 3. Tonemap the resolved history target to the canvas.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvasWidth, this.canvasHeight);
    gl.useProgram(this.copyProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, history[this.historyIndex].texture);
    gl.uniform1i(this.copyUniforms.u_tex!, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  dispose(): void {
    const gl = this.gl;
    this.destroyTargets();
    gl.deleteProgram(this.fogProgram);
    gl.deleteProgram(this.temporalProgram);
    gl.deleteProgram(this.copyProgram);
    gl.deleteVertexArray(this.vao);
  }

  private destroyTargets(): void {
    if (this.fogTarget) {
      destroyRenderTarget(this.gl, this.fogTarget);
    }
    if (this.historyTargets) {
      destroyRenderTarget(this.gl, this.historyTargets[0]);
      destroyRenderTarget(this.gl, this.historyTargets[1]);
    }
    this.fogTarget = null;
    this.historyTargets = null;
  }
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error('Failed to create shader');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? 'unknown compile error';
    gl.deleteShader(shader);
    throw new Error(`Shader compile failed: ${log}`);
  }
  return shader;
}

function createProgram(
  gl: WebGL2RenderingContext,
  vertexSource: string,
  fragmentSource: string,
): WebGLProgram {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  if (!program) {
    throw new Error('Failed to create program');
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? 'unknown link error';
    gl.deleteProgram(program);
    throw new Error(`Program link failed: ${log}`);
  }
  return program;
}

function collectUniforms(gl: WebGL2RenderingContext, program: WebGLProgram): UniformMap {
  const uniforms: UniformMap = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i);
    if (!info) {
      continue;
    }
    const name = info.name.replace(/\[0\]$/, '');
    uniforms[name] = gl.getUniformLocation(program, name);
  }
  return uniforms;
}

function createFullscreenTriangle(gl: WebGL2RenderingContext): WebGLVertexArrayObject {
  const vao = gl.createVertexArray();
  if (!vao) {
    throw new Error('Failed to create vertex array');
  }
  const buffer = gl.createBuffer();
  if (!buffer) {
    throw new Error('Failed to create vertex buffer');
  }
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  return vao;
}

function createRenderTarget(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  useFloatTargets: boolean,
): RenderTarget {
  const internalFormat = useFloatTargets ? gl.RGBA16F : gl.RGBA8;
  const pixelType = useFloatTargets ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;

  const texture = gl.createTexture();
  if (!texture) {
    throw new Error('Failed to create render texture');
  }
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, gl.RGBA, pixelType, null);

  const framebuffer = gl.createFramebuffer();
  if (!framebuffer) {
    throw new Error('Failed to create framebuffer');
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (status !== gl.FRAMEBUFFER_COMPLETE) {
    throw new Error(`Render target is incomplete: 0x${status.toString(16)}`);
  }
  return { framebuffer, texture, width, height };
}

function destroyRenderTarget(gl: WebGL2RenderingContext, target: RenderTarget): void {
  gl.deleteFramebuffer(target.framebuffer);
  gl.deleteTexture(target.texture);
}
