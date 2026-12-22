/**
 * GPU frame readback for the export: a WebGPU compute shader turns the composed
 * canvas into NV12 (BT.709, limited range) and a small ring of buffers is read
 * back while the next frames are already being drawn.
 *
 * getImageData() makes the GPU and the CPU wait for each other on every frame and
 * returns RGBA; here nothing waits, 62% fewer bytes go down the pipe, and FFmpeg
 * no longer converts RGBA → YUV on the CPU.
 */
const SHADER = /* wgsl */ `
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> dst: array<u32>;
const LUMA = vec3f(0.2126, 0.7152, 0.0722);

fn px(x: i32, y: i32) -> vec3f {
  let m = vec2i(textureDimensions(src)) - 1;
  return textureLoad(src, clamp(vec2i(x, y), vec2i(0), m), 0).rgb;
}
fn byte(v: f32) -> u32 { return u32(clamp(floor(v + 0.5), 0.0, 255.0)); }
fn luma(c: vec3f) -> u32 { return byte(16.0 + 219.0 * dot(c, LUMA)); }
fn luma4(x: i32, y: i32) -> u32 {
  return luma(px(x, y)) | (luma(px(x + 1, y)) << 8u) | (luma(px(x + 2, y)) << 16u) | (luma(px(x + 3, y)) << 24u);
}
// chroma sits on the left pixel of each pair (the H.264/HEVC default): 1-2-1 across, average down
fn row(x: i32, y: i32) -> vec3f { return (px(x - 1, y) + 2.0 * px(x, y) + px(x + 1, y)) * 0.25; }
fn chroma(x: i32, y: i32) -> u32 {
  let c = (row(x, y) + row(x, y + 1)) * 0.5;
  let l = dot(c, LUMA);
  return byte(128.0 + 224.0 * (c.b - l) / 1.8556) | (byte(128.0 + 224.0 * (c.r - l) / 1.5748) << 8u);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(src);
  let words = (size.x + 3u) / 4u;
  if (id.x >= words || id.y * 2u >= size.y) { return; }
  let x = i32(id.x * 4u);
  let y = i32(id.y * 2u);
  dst[id.y * 2u * words + id.x] = luma4(x, y);
  dst[(id.y * 2u + 1u) * words + id.x] = luma4(x, y + 1);
  dst[(size.y + id.y) * words + id.x] = chroma(x, y) | (chroma(x + 2, y) << 16u);
}`;

/** Thrown when the GPU path stops working mid-export (driver reset…): the caller starts over without it. */
export class GpuReadbackError extends Error {}

interface Slot { texture: GPUTexture; storage: GPUBuffer; read: GPUBuffer; bind: GPUBindGroup; out: Uint8Array; done: Promise<void> }

const RING = 4;

export class Nv12Readback {
  private slots: Slot[] = [];
  private i = 0;
  private last: Promise<void> = Promise.resolve();
  private stride: number;

  private constructor(private device: GPUDevice, private pipeline: GPUComputePipeline, private W: number, private H: number) {
    this.stride = Math.ceil(W / 4) * 4;
    const size = this.stride * H * 1.5;
    for (let k = 0; k < RING; k++) {
      const texture = device.createTexture({ size: [W, H], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
      const storage = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
      const read = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      const bind = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: texture.createView() }, { binding: 1, resource: { buffer: storage } }] });
      this.slots.push({ texture, storage, read, bind, out: new Uint8Array(W * H * 1.5), done: Promise.resolve() });
    }
  }

  /** Null when WebGPU is missing, is only a software renderer, or cannot take this size. */
  static async create(W: number, H: number): Promise<Nv12Readback | null> {
    if (W % 2 || H % 2 || !navigator.gpu) return null;
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter || adapter.info.isFallbackAdapter) return null;
    if (Math.max(W, H) > adapter.limits.maxTextureDimension2D) return null;
    const device = await adapter.requestDevice();
    const module = device.createShaderModule({ code: SHADER });
    device.pushErrorScope('validation');
    device.pushErrorScope('out-of-memory');
    const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } });
    const r = new Nv12Readback(device, pipeline, W, H);
    const bad = (await device.popErrorScope()) ?? (await device.popErrorScope());
    if (bad) { r.close(); return null; }
    return r;
  }

  /**
   * Queue the canvas as the next frame and hand its NV12 bytes to `write`, in
   * order. Resolves as soon as there is room for one more frame. The bytes are
   * only valid until the promise returned by `write` settles.
   */
  async push(canvas: OffscreenCanvas, write: (nv12: Uint8Array) => Promise<void>): Promise<void> {
    const s = this.slots[this.i++ % RING];
    await s.done;
    this.device.queue.copyExternalImageToTexture({ source: canvas }, { texture: s.texture }, [this.W, this.H]);
    const enc = this.device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, s.bind);
    pass.dispatchWorkgroups(Math.ceil(this.W / 32), Math.ceil(this.H / 16));
    pass.end();
    enc.copyBufferToBuffer(s.storage, 0, s.read, 0, s.read.size);
    this.device.queue.submit([enc.finish()]);
    const mapped = s.read.mapAsync(GPUMapMode.READ).catch((e: Error) => { throw new GpuReadbackError(e.message); });
    const before = this.last;
    s.done = (async () => {
      // both awaited together so that a failure of either is always handled
      await Promise.all([before, mapped]);
      this.unpack(new Uint8Array(s.read.getMappedRange()), s.out);
      s.read.unmap();
      await write(s.out);
    })();
    s.done.catch(() => { /* reported by the next push() or flush() */ });
    this.last = s.done;
  }

  private unpack(from: Uint8Array, to: Uint8Array): void {
    if (this.stride === this.W) { to.set(from); return; }
    for (let y = 0; y < this.H * 1.5; y++) to.set(from.subarray(y * this.stride, y * this.stride + this.W), y * this.W);
  }

  /** Wait until every queued frame was written. */
  flush(): Promise<void> { return this.last; }

  close(): void { this.device.destroy(); }
}
