import { invert, lookAt, multiply, ortho, type Mat4, type Vec3 } from './math';
import type { MeshData } from './mesh';

/**
 * Hand-written WebGL 1 renderer (owner, 2026-11-29: no new dependencies).
 * One lit shader: a hemisphere light (sky above, ground bounce below) plus a
 * key light from the sun, fog in the distance, and soft shadows from a shadow
 * map (depth packed into RGBA, so it works on every WebGL 1 device). Marks on
 * the board use the same shader unlit and see-through.
 */
export interface GpuMesh { pos: WebGLBuffer; nrm: WebGLBuffer; col: WebGLBuffer; count: number }

export interface Draw {
  mesh: GpuMesh;
  model: Mat4;
  /** Multiplies the mesh colours (1,1,1 = as built). */
  tint?: Vec3;
  /** Below 1: see-through, drawn after everything solid. */
  alpha?: number;
  /** Not lit or fogged: marks, glows, target dots. */
  unlit?: boolean;
  /** Glows a little by itself (lava, neon). */
  emissive?: number;
  /** Casts a shadow (default true for solid things). */
  shadow?: boolean;
}

export interface Lighting {
  sky: Vec3;
  ground: Vec3;
  sun: Vec3;
  sunColor: Vec3;
  fog: Vec3;
  fogNear: number;
  fogFar: number;
  clear: Vec3;
}

export interface View { view: Mat4; proj: Mat4; eye: Vec3 }

const VS = `
attribute vec3 aPos; attribute vec3 aNrm; attribute vec3 aCol;
uniform mat4 uModel; uniform mat4 uVP; uniform mat4 uLightVP;
varying vec3 vN; varying vec3 vC; varying vec3 vW; varying vec4 vL;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vW = w.xyz; vN = (uModel * vec4(aNrm, 0.0)).xyz; vC = aCol; vL = uLightVP * w;
  gl_Position = uVP * w;
}`;

const FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec3 vN; varying vec3 vC; varying vec3 vW; varying vec4 vL;
uniform vec3 uSky; uniform vec3 uGround; uniform vec3 uSun; uniform vec3 uSunCol;
uniform vec3 uFog; uniform float uFogNear; uniform float uFogFar; uniform vec3 uEye;
uniform vec3 uTint; uniform float uAlpha; uniform float uUnlit; uniform float uEmissive;
uniform sampler2D uShadow; uniform float uShadowOn; uniform float uTexel;
float unpack(vec4 c) { return dot(c, vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0)); }
float lit(vec2 uv, float d) { return d - 0.006 > unpack(texture2D(uShadow, uv)) ? 0.0 : 1.0; }
float shadow() {
  if (uShadowOn < 0.5) return 1.0;
  vec3 p = vL.xyz / vL.w * 0.5 + 0.5;
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
  float s = lit(p.xy + vec2(-uTexel, -uTexel), p.z) + lit(p.xy + vec2(uTexel, -uTexel), p.z)
          + lit(p.xy + vec2(-uTexel, uTexel), p.z) + lit(p.xy + vec2(uTexel, uTexel), p.z);
  return s * 0.25;
}
void main() {
  vec3 base = vC * uTint;
  if (uUnlit > 0.5) { gl_FragColor = vec4(base, uAlpha); return; }
  // Shapes are drawn from both sides; turn the normal to face the camera.
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  vec3 hemi = mix(uGround, uSky, n.y * 0.5 + 0.5);
  float d = max(dot(n, uSun), 0.0);
  // Three soft steps of sunlight: a toy, painted look rather than plastic.
  d = smoothstep(0.0, 0.18, d) * 0.55 + d * 0.45;
  vec3 col = base * (hemi * 0.62 + uSunCol * d * 0.58 * (0.35 + 0.65 * shadow())) + base * uEmissive;
  float f = smoothstep(uFogNear, uFogFar, distance(vW, uEye));
  gl_FragColor = vec4(mix(col, uFog, f), uAlpha);
}`;

const DVS = `
attribute vec3 aPos; uniform mat4 uModel; uniform mat4 uLightVP;
void main() { gl_Position = uLightVP * uModel * vec4(aPos, 1.0); }`;
const DFS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
vec4 pack(float d) {
  vec4 e = fract(d * vec4(1.0, 255.0, 65025.0, 16581375.0));
  return e - e.yzww * vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
}
void main() { gl_FragColor = pack(gl_FragCoord.z); }`;

function compile(gl: WebGLRenderingContext, vs: string, fs: string): WebGLProgram {
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
  return p;
}

/**
 * Can this device draw 3D? (Old phones and some locked-down browsers cannot.)
 * Asked once: every test makes a WebGL context, and browsers only allow a few.
 */
let webglOk: boolean | null = null;
export function webglAvailable(): boolean {
  if (webglOk !== null) return webglOk;
  try {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl') || c.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    webglOk = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { webglOk = false; }
  return webglOk;
}

export class Renderer {
  readonly gl: WebGLRenderingContext;
  private main: WebGLProgram;
  private depth: WebGLProgram;
  private u: Record<string, WebGLUniformLocation | null> = {};
  private du: Record<string, WebGLUniformLocation | null> = {};
  private shadowFb: WebGLFramebuffer | null = null;
  private shadowTex: WebGLTexture | null = null;
  readonly shadowSize: number;

  constructor(readonly canvas: HTMLCanvasElement, shadowSize: number) {
    const gl = (canvas.getContext('webgl', { antialias: true, alpha: false, preserveDrawingBuffer: false })
      || canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (!gl) throw new Error('no WebGL');
    this.gl = gl;
    this.shadowSize = shadowSize;
    this.main = compile(gl, VS, FS);
    this.depth = compile(gl, DVS, DFS);
    for (const n of ['uModel', 'uVP', 'uLightVP', 'uSky', 'uGround', 'uSun', 'uSunCol', 'uFog', 'uFogNear', 'uFogFar', 'uEye', 'uTint', 'uAlpha', 'uUnlit', 'uEmissive', 'uShadow', 'uShadowOn', 'uTexel']) this.u[n] = gl.getUniformLocation(this.main, n);
    for (const n of ['uModel', 'uLightVP']) this.du[n] = gl.getUniformLocation(this.depth, n);
    if (shadowSize > 0) {
      this.shadowTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, shadowSize, shadowSize, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      const rb = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, shadowSize, shadowSize);
      this.shadowFb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.shadowTex, 0);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
  }

  upload(m: MeshData): GpuMesh {
    const gl = this.gl;
    const buf = (data: Float32Array) => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      return b;
    };
    return { pos: buf(m.position), nrm: buf(m.normal), col: buf(m.color), count: m.count };
  }

  free(m: GpuMesh) {
    this.gl.deleteBuffer(m.pos); this.gl.deleteBuffer(m.nrm); this.gl.deleteBuffer(m.col);
  }

  /** Light's view of the scene: an orthographic box round the board and its world. */
  static lightMatrix(sun: Vec3, radius: number, c: Vec3 = [0, 0, 0]): Mat4 {
    const eye: Vec3 = [c[0] + sun[0] * radius * 2, c[1] + sun[1] * radius * 2, c[2] + sun[2] * radius * 2];
    return multiply(ortho(-radius, radius, -radius, radius, 0.1, radius * 4), lookAt(eye, c, [0, 1, 0]));
  }

  /** Draw a frame. Shadows cover `shadowRadius` round `shadowCentre` (the board, or the hero in the town). */
  render(draws: Draw[], v: View, light: Lighting, shadowRadius: number, shadowCentre: Vec3 = [0, 0, 0]) {
    const gl = this.gl;
    const lightVP = Renderer.lightMatrix(light.sun, shadowRadius, shadowCentre);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    // Blending is left on by the last frame's see-through pass: the depth pass must not blend.
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    // 1. Shadow map.
    const casting = draws.filter((d) => d.shadow !== false && !d.unlit && (d.alpha ?? 1) >= 1);
    if (this.shadowFb) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFb);
      gl.viewport(0, 0, this.shadowSize, this.shadowSize);
      gl.clearColor(1, 1, 1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(this.depth);
      gl.uniformMatrix4fv(this.du.uLightVP, false, lightVP);
      const loc = gl.getAttribLocation(this.depth, 'aPos');
      // Only the position array: arrays left on from the last frame would point at the wrong buffers.
      for (let i = 0; i < 4; i++) gl.disableVertexAttribArray(i);
      gl.enableVertexAttribArray(loc);
      for (const d of casting) {
        gl.uniformMatrix4fv(this.du.uModel, false, d.model);
        gl.bindBuffer(gl.ARRAY_BUFFER, d.mesh.pos);
        gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLES, 0, d.mesh.count);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    // 2. The scene.
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(light.clear[0], light.clear[1], light.clear[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.main);
    const u = this.u;
    gl.uniformMatrix4fv(u.uVP, false, multiply(v.proj, v.view));
    gl.uniformMatrix4fv(u.uLightVP, false, lightVP);
    gl.uniform3fv(u.uSky, light.sky); gl.uniform3fv(u.uGround, light.ground);
    gl.uniform3fv(u.uSun, light.sun); gl.uniform3fv(u.uSunCol, light.sunColor);
    gl.uniform3fv(u.uFog, light.fog); gl.uniform1f(u.uFogNear, light.fogNear); gl.uniform1f(u.uFogFar, light.fogFar);
    gl.uniform3fv(u.uEye, v.eye);
    gl.uniform1f(u.uShadowOn, this.shadowFb ? 1 : 0);
    gl.uniform1f(u.uTexel, this.shadowSize ? 1 / this.shadowSize : 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.uniform1i(u.uShadow, 0);
    const aPos = gl.getAttribLocation(this.main, 'aPos'), aNrm = gl.getAttribLocation(this.main, 'aNrm'), aCol = gl.getAttribLocation(this.main, 'aCol');
    for (const l of [aPos, aNrm, aCol]) gl.enableVertexAttribArray(l);
    const draw = (d: Draw) => {
      gl.uniformMatrix4fv(u.uModel, false, d.model);
      gl.uniform3fv(u.uTint, d.tint ?? [1, 1, 1]);
      gl.uniform1f(u.uAlpha, d.alpha ?? 1);
      gl.uniform1f(u.uUnlit, d.unlit ? 1 : 0);
      gl.uniform1f(u.uEmissive, d.emissive ?? 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, d.mesh.pos); gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, d.mesh.nrm); gl.vertexAttribPointer(aNrm, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, d.mesh.col); gl.vertexAttribPointer(aCol, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, d.mesh.count);
    };
    gl.disable(gl.BLEND);
    for (const d of draws) if ((d.alpha ?? 1) >= 1 && !d.unlit) draw(d);
    // Marks lie on the board: drawn after, blended, without writing depth.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    for (const d of draws) if ((d.alpha ?? 1) < 1 || d.unlit) draw(d);
    gl.depthMask(true);
  }
}

export { invert };
