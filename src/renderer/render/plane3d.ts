/**
 * GPU pass of the 3D camera (WebGL2): places the flat, already composed screen
 * in space, with camera motion blur and depth of field. Each output pixel is
 * traced back to the screen, so there are no polygons and edges are smooth.
 */
import { applyMat, type Mat3 } from '@core/camera/pose3d';
import { clamp } from '@core/math/easing';

/** Instants of the shutter (at most); each one is also one sample of the lens blur. Not a multiple of 7: see the shader. */
export const SUBFRAMES = 24;
const MAX_CONTENT = 4096;
const STEP = 256;

/** Part of the screen that is drawn flat: from (u0, v0), at pw × ph px for the whole screen. */
export interface ContentBox { canvas: OffscreenCanvas; g: OffscreenCanvasRenderingContext2D; u0: number; v0: number; pw: number; ph: number }

let content: { canvas: OffscreenCanvas; g: OffscreenCanvasRenderingContext2D } | null = null;

/** Only what the camera sees is drawn, so close-ups keep a sharp cursor and text without a huge texture. */
export function contentBox(inv: readonly Mat3[], W: number, H: number, planeW: number, planeH: number): ContentBox {
  let u0 = 1; let v0 = 1; let u1 = 0; let v1 = 0;
  // margin: blur reaches past the frame
  const m = Math.max(W, H) * 0.04;
  for (const i of [0, (inv.length - 1) >> 1, inv.length - 1]) {
    for (const [x, y] of [[-m, -m], [W + m, -m], [-m, H + m], [W + m, H + m]]) {
      const p = applyMat(inv[i], x, y);
      if (!p) { u0 = v0 = 0; u1 = v1 = 1; break; } // horizon in the frame: anything may be visible
      u0 = Math.min(u0, p.x); u1 = Math.max(u1, p.x); v0 = Math.min(v0, p.y); v1 = Math.max(v1, p.y);
    }
  }
  u0 = clamp(u0, 0, 1); v0 = clamp(v0, 0, 1); u1 = clamp(u1, u0, 1); v1 = clamp(v1, v0, 1);
  const w = Math.max(1, (u1 - u0) * planeW); const h = Math.max(1, (v1 - v0) * planeH);
  // the near side is magnified: a little more than one texel per pixel
  const k = Math.min(1.3, MAX_CONTENT / w, MAX_CONTENT / h);
  // sizes in steps, so the canvas and the texture are rarely reallocated
  const cw = Math.min(MAX_CONTENT, Math.ceil((w * k) / STEP) * STEP); const ch = Math.min(MAX_CONTENT, Math.ceil((h * k) / STEP) * STEP);
  if (!content) { const canvas = new OffscreenCanvas(cw, ch); content = { canvas, g: canvas.getContext('2d', { alpha: false })! }; }
  if (content.canvas.width !== cw) content.canvas.width = cw;
  if (content.canvas.height !== ch) content.canvas.height = ch;
  return { ...content, u0, v0, pw: planeW * k, ph: planeH * k };
}

const VERT = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
uniform int N;               // samples in use
uniform sampler2D tex;
uniform mat3 inv[${SUBFRAMES + 1}];     // canvas px -> screen 0..1; z = 1 / depth
uniform vec2 size;           // canvas px
uniform vec2 plane;          // whole screen, px
uniform vec4 box;            // texture = (uv - box.xy) * box.zw
uniform float radius;
uniform float depthBlur;     // px of blur radius per unit of depth
uniform vec3 shadow;         // opacity, blur, offset y (plane px)
out vec4 color;

float edge(vec2 p) {         // signed distance to the rounded screen, plane px
  vec2 h = plane * 0.5;
  vec2 q = abs(p - h) - h + radius;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
}
vec2 at(mat3 m, vec2 p) { vec3 q = m * vec3(p, 1.0); return q.xy / q.z; }

void main() {
  vec2 p = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
  vec3 c = inv[N] * vec3(p, 1.0);
  vec2 uv = c.xy / c.z;
  vec2 dx = at(inv[N], p + vec2(1.0, 0.0)) - uv;
  vec2 dy = at(inv[N], p + vec2(0.0, 1.0)) - uv;
  float px = max(length(dx * plane), length(dy * plane));       // plane px per output px
  float blur = c.z <= 0.0 ? 0.0 : min(max(abs(1.0 / c.z - 1.0) - 0.06, 0.0) * depthBlur, size.y * 0.03);
  float travel = length((at(inv[N - 1], p) - at(inv[0], p)) * plane) / px;

  int taps = blur < 0.35 && travel < 0.5 ? 1 : N;
  // each sample covers the gap to the next one, so few of them still look continuous
  float spread = taps == 1 ? 1.0 : max(1.0, max(blur * 0.45, travel / float(N) * 1.2));
  vec2 gx = dx * box.zw * spread; vec2 gy = dy * box.zw * spread;
  vec3 sum = vec3(0.0); float cover = 0.0; float dark = 0.0;
  for (int i = 0; i < taps; i++) {
    // instants in shuffled order: time and distance from the lens centre stay unrelated
    mat3 m = taps == 1 ? inv[N] : inv[(i * 7) % N];
    float a = float(i) * 2.39996323;
    vec2 lens = taps == 1 ? vec2(0.0) : vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / float(N)) * blur;
    vec3 q = m * vec3(p + lens, 1.0);
    if (q.z <= 0.0) continue;   // behind the camera
    vec2 s = q.xy / q.z;
    float in_ = clamp(0.5 - edge(s * plane) / px, 0.0, 1.0);
    if (in_ > 0.0) { sum += textureGrad(tex, (clamp(s, 0.0, 1.0) - box.xy) * box.zw, gx, gy).rgb * in_; cover += in_; }
    if (shadow.x > 0.0) dark += (1.0 - in_) * shadow.x * (1.0 - smoothstep(-shadow.y, shadow.y, edge(s * plane - vec2(0.0, shadow.z))));
  }
  float n = float(taps);
  color = vec4(sum / n, (cover + dark) / n);
}`;

export interface PlaneDraw {
  W: number; H: number;
  /** Up to SUBFRAMES instants across the shutter + the exact one. */
  inv: readonly Mat3[];
  box: ContentBox;
  planeW: number; planeH: number;
  radius: number;
  depthBlur: number;
  shadow: { opacity: number; blur: number; offsetY: number } | null;
}

interface Gpu { canvas: OffscreenCanvas; gl: WebGL2RenderingContext; loc: Record<string, WebGLUniformLocation | null>; tw: number; th: number }
let gpu: Gpu | null = null;

function create(): Gpu {
  const canvas = new OffscreenCanvas(2, 2);
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false });
  if (!gl) throw new Error('A câmera 3D precisa de WebGL 2, que não está disponível neste computador. Desligue a câmera 3D para continuar.');
  const prog = gl.createProgram()!;
  for (const [type, code] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, code); gl.compileShader(s); gl.attachShader(prog, s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`Câmera 3D: ${gl.getShaderInfoLog(s)}`);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`Câmera 3D: ${gl.getProgramInfoLog(prog)}`);
  gl.useProgram(prog);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  const loc = Object.fromEntries(['N', 'inv', 'size', 'plane', 'box', 'radius', 'depthBlur', 'shadow'].map((n) => [n, gl.getUniformLocation(prog, n)]));
  return { canvas, gl, loc, tw: 0, th: 0 };
}

/** Draws the plane over transparency. The returned canvas is reused: copy it before the next call. */
export function drawPlane(d: PlaneDraw): OffscreenCanvas {
  gpu ??= create();
  const { canvas, gl, loc } = gpu;
  const src = d.box.canvas;
  if (canvas.width !== d.W || canvas.height !== d.H) { canvas.width = d.W; canvas.height = d.H; }
  gl.viewport(0, 0, d.W, d.H);
  if (gpu.tw !== src.width || gpu.th !== src.height) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src); gpu.tw = src.width; gpu.th = src.height; } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, src);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.uniform1i(loc.N, d.inv.length - 1);
  gl.uniformMatrix3fv(loc.inv, true, d.inv.flat());
  gl.uniform2f(loc.size, d.W, d.H);
  gl.uniform2f(loc.plane, d.planeW, d.planeH);
  gl.uniform4f(loc.box, d.box.u0, d.box.v0, d.box.pw / src.width, d.box.ph / src.height);
  gl.uniform1f(loc.radius, d.radius);
  gl.uniform1f(loc.depthBlur, d.depthBlur);
  gl.uniform3f(loc.shadow, d.shadow?.opacity ?? 0, d.shadow?.blur ?? 1, d.shadow?.offsetY ?? 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  // a lost context draws nothing: an export must stop instead of saving empty frames
  if (gl.isContextLost()) { gpu = null; throw new Error('A placa de vídeo reiniciou durante a câmera 3D. Tente de novo.'); }
  return canvas;
}
