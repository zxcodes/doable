import type { OrbUniforms } from "./orb-motion";
import { ORB_FRAGMENT, ORB_VERTEX } from "./orb-shader";

/** Geometry and cost of one orb size (the mock's big and mini views). */
export type OrbGeometry = {
  /** The sphere's radius as a share of the canvas half-width. */
  radius: number;
  /** Flame feature scale: a smaller orb gets bigger features. */
  scale: number;
  steps: number;
  swell: number;
};

const UNIFORMS = [
  "uRes",
  "uR",
  "uScale",
  "uSteps",
  "uFlow",
  "uSpin",
  "uTwist",
  "uEnergy",
  "uExtent",
  "uSwell",
  "uLight",
  "uC0",
  "uC1",
  "uC2",
  "uGlow",
  "uGlowTail",
  "uInk",
  "uInkA",
  "uBands",
] as const;

type Gl = WebGLRenderingContext | WebGL2RenderingContext;

function compile(gl: Gl, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  return null;
}

/** One WebGL orb on one canvas: a full-screen triangle running the flame shader. */
export class OrbRenderer {
  /** 1 at full resolution; drops to 0.75 when the GPU cannot hold the frame rate. */
  quality = 1;

  private constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly gl: Gl,
    private readonly program: WebGLProgram,
    private readonly shaders: readonly WebGLShader[],
    private readonly buffer: WebGLBuffer,
    private readonly locations: ReadonlyMap<string, WebGLUniformLocation | null>,
    private readonly geometry: OrbGeometry,
  ) {}

  /** Null when the browser has no WebGL or the shader does not compile. */
  static create(canvas: HTMLCanvasElement, geometry: OrbGeometry) {
    const attributes: WebGLContextAttributes = {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
    };
    const gl: Gl | null =
      canvas.getContext("webgl2", attributes) ?? canvas.getContext("webgl", attributes);
    if (!gl) return null;
    const vertex = compile(gl, gl.VERTEX_SHADER, ORB_VERTEX);
    const fragment = compile(gl, gl.FRAGMENT_SHADER, ORB_FRAGMENT);
    const program = gl.createProgram();
    const buffer = gl.createBuffer();
    const release = () => {
      if (vertex) gl.deleteShader(vertex);
      if (fragment) gl.deleteShader(fragment);
      gl.deleteProgram(program);
      gl.deleteBuffer(buffer);
      // The context itself too: a canvas that cannot draw should not hold one of the few slots.
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
    if (!vertex || !fragment || !program || !buffer) {
      release();
      return null;
    }
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      release();
      return null;
    }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "a");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    gl.disable(gl.BLEND);
    const locations = new Map(UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)]));
    return new OrbRenderer(canvas, gl, program, [vertex, fragment], buffer, locations, geometry);
  }

  /** Matches the backing store to the canvas's CSS size at the device pixel ratio (at most 2). */
  resize() {
    const ratio = Math.min(globalThis.devicePixelRatio || 1, 2) * this.quality;
    const size = Math.max(1, Math.round(this.canvas.clientWidth * ratio));
    if (this.canvas.width !== size) {
      this.canvas.width = size;
      this.canvas.height = size;
    }
    this.gl.viewport(0, 0, size, size);
  }

  draw(u: OrbUniforms) {
    const { gl, geometry: g } = this;
    const at = (name: (typeof UNIFORMS)[number]) => this.locations.get(name) ?? null;
    gl.uniform2f(at("uRes"), this.canvas.width, this.canvas.height);
    gl.uniform1f(at("uR"), g.radius);
    gl.uniform1f(at("uScale"), g.scale);
    gl.uniform1f(at("uSteps"), Math.max(12, Math.round(g.steps * (this.quality < 1 ? 0.8 : 1))));
    gl.uniform1f(at("uFlow"), u.flow);
    gl.uniform1f(at("uSpin"), u.spin);
    gl.uniform1f(at("uTwist"), u.twist);
    gl.uniform1f(at("uEnergy"), u.energy);
    gl.uniform1f(at("uExtent"), u.extent);
    gl.uniform1f(at("uSwell"), u.swell * g.swell);
    gl.uniform1f(at("uLight"), u.light);
    gl.uniform3fv(at("uC0"), u.c0);
    gl.uniform3fv(at("uC1"), u.c1);
    gl.uniform3fv(at("uC2"), u.c2);
    gl.uniform3fv(at("uGlow"), u.glow);
    gl.uniform3fv(at("uGlowTail"), u.glowTail);
    gl.uniform3fv(at("uInk"), u.ink);
    gl.uniform1f(at("uInkA"), u.inkAlpha);
    gl.uniform3fv(at("uBands"), u.bands);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** The browser took the context away (or it was freed); nothing it draws shows. */
  lost() {
    return this.gl.isContextLost();
  }

  /** Frees the GPU objects and the context itself, so remounting never leaks contexts. */
  dispose() {
    const { gl } = this;
    for (const shader of this.shaders) {
      gl.detachShader(this.program, shader);
      gl.deleteShader(shader);
    }
    gl.deleteProgram(this.program);
    gl.deleteBuffer(this.buffer);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

/**
 * Lowers the resolution after three consecutive seconds under 45 fps (the mock's rule). Returns
 * whether the renderer should resize.
 */
export class FrameRateGuard {
  private frames = 0;
  private since = 0;
  private slowSeconds = 0;

  reset() {
    this.frames = 0;
    this.since = 0;
    this.slowSeconds = 0;
  }

  tick(timestamp: number, renderer: OrbRenderer) {
    if (!this.since) {
      this.since = timestamp;
      return false;
    }
    this.frames++;
    if (timestamp - this.since < 1000) return false;
    const fps = (this.frames * 1000) / (timestamp - this.since);
    this.frames = 0;
    this.since = timestamp;
    this.slowSeconds = fps < 45 ? this.slowSeconds + 1 : 0;
    if (this.slowSeconds < 3 || renderer.quality < 1) return false;
    this.slowSeconds = 0;
    renderer.quality = 0.75;
    return true;
  }
}
