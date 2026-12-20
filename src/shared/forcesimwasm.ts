/**
 * The graph's physics in WebAssembly (native/forcesim, Rust): the same
 * simulation as `ForceSim` (shared/forcesim.ts), step for step on the
 * same f64 values, so it gives the same positions to the bit; about
 * twice as fast or more per tick on big graphs (scripts/bench-graph.ts).
 *
 * The view loads `forcesim.wasm` once (`loadForceWasm`, beside its
 * index.html; electrobun.config.ts copies it there) and then makes its
 * simulations with `makeForceSim`, which falls back to `ForceSim` when
 * the module is missing or did not load: nothing else changes.
 *
 * Arrays (positions, velocities, the held flags) live in the module's
 * memory; `x`, `y`, `vx`, `vy` and `fixed` are views of them, made anew
 * whenever the memory has grown (which detaches the old ones), so read
 * them from the sim each time rather than keeping them.
 */
import { DEFAULT_FORCES, ForceSim, prepareLinks, startPositions, type ForceParams, type SimLink, type SimOptions, type Simulation } from "./forcesim";
import { isAppPage } from "./viewurl";

/** The file's name, beside the view's index.html (and in native/ in the source tree). */
export const FORCE_WASM_FILE = "forcesim.wasm";

interface Exports {
  memory: WebAssembly.Memory;
  sim_new(n: number, m: number, seed: number): number;
  sim_free(sim: number): void;
  sim_array(sim: number, which: number): number;
  sim_tick(sim: number, alpha: number, centre: number, repel: number, link: number, distance: number, theta: number, velocityDecay: number): void;
}

let wasm: Exports | null = null;
let loading: Promise<boolean> | null = null;

/** Whether the module is loaded. */
export function forceWasmReady(): boolean {
  return !!wasm;
}

/**
 * Loads the module from `bytes`, or else fetches `forcesim.wasm` beside
 * the page. True once loaded; false (and the script sim is used) when it
 * cannot be: no file, no WebAssembly, not inside the app.
 */
export function loadForceWasm(bytes?: BufferSource): Promise<boolean> {
  if (wasm) return Promise.resolve(true);
  if (loading && !bytes) return loading;
  loading = (async () => {
    try {
      if (typeof WebAssembly !== "object") return false;
      let source = bytes;
      if (!source) {
        // Only inside the app (views://, or the Tauri app's own origin): a test's page (http://localhost/) has nothing to fetch.
        if (typeof fetch !== "function" || typeof location === "undefined" || !isAppPage()) return false;
        const response = await fetch(new URL(FORCE_WASM_FILE, location.href).href);
        if (!response.ok) return false;
        source = await response.arrayBuffer();
      }
      const instance = await WebAssembly.instantiate(await WebAssembly.compile(source), {});
      const exports = instance.exports as unknown as Exports;
      if (typeof exports.sim_new !== "function" || !(exports.memory instanceof WebAssembly.Memory)) return false;
      wasm = exports;
      return true;
    } catch {
      return false;
    }
  })();
  return loading;
}

/** Forgets the module (tests). */
export function unloadForceWasm(): void {
  wasm = null;
  loading = null;
}

const freed = typeof FinalizationRegistry === "function" ? new FinalizationRegistry<{ exports: Exports; ptr: number }>(({ exports, ptr }) => exports.sim_free(ptr)) : null;

export class WasmForceSim implements Simulation {
  readonly n: number;
  readonly linkCount: number;
  params: ForceParams;
  theta: number;
  alpha = 1;
  alphaMin = 0.001;
  alphaDecay = 1 - Math.pow(0.001, 1 / 300);
  alphaTarget = 0;
  velocityDecay = 0.4;
  private ptr: number;
  private buffer: ArrayBuffer | null = null;
  private views!: { x: Float64Array; y: Float64Array; vx: Float64Array; vy: Float64Array; fixed: Uint8Array };
  private readonly token = {};

  constructor(
    private readonly exports: Exports,
    n: number,
    links: SimLink[],
    options: SimOptions = {},
  ) {
    this.n = n;
    this.params = { ...DEFAULT_FORCES, ...options.params };
    this.theta = options.theta ?? 0.9;
    const prepared = prepareLinks(n, links);
    const m = prepared.ls.length;
    this.linkCount = m;
    this.ptr = exports.sim_new(n, m, (options.seed ?? 1) >>> 0);
    freed?.register(this, { exports, ptr: this.ptr }, this.token);
    startPositions(n, options, this.x, this.y);
    const mem = exports.memory.buffer;
    new Int32Array(mem, exports.sim_array(this.ptr, 5), m).set(prepared.ls);
    new Int32Array(mem, exports.sim_array(this.ptr, 6), m).set(prepared.lt);
    new Float64Array(mem, exports.sim_array(this.ptr, 7), m).set(prepared.lrest);
    new Float64Array(mem, exports.sim_array(this.ptr, 8), m).set(prepared.lstrength);
    new Float64Array(mem, exports.sim_array(this.ptr, 9), m).set(prepared.lbias);
  }

  /** The arrays' views, made anew when the memory has grown. */
  private get live() {
    const buffer = this.exports.memory.buffer;
    if (buffer !== this.buffer) {
      if (!this.ptr) throw new Error("this simulation was freed");
      const { exports, ptr, n } = this;
      this.views = {
        x: new Float64Array(buffer, exports.sim_array(ptr, 0), n),
        y: new Float64Array(buffer, exports.sim_array(ptr, 1), n),
        vx: new Float64Array(buffer, exports.sim_array(ptr, 2), n),
        vy: new Float64Array(buffer, exports.sim_array(ptr, 3), n),
        fixed: new Uint8Array(buffer, exports.sim_array(ptr, 4), n),
      };
      this.buffer = buffer;
    }
    return this.views;
  }

  get x(): Float64Array {
    return this.live.x;
  }
  get y(): Float64Array {
    return this.live.y;
  }
  get vx(): Float64Array {
    return this.live.vx;
  }
  get vy(): Float64Array {
    return this.live.vy;
  }
  get fixed(): Uint8Array {
    return this.live.fixed;
  }

  get settled(): boolean {
    return this.alpha < this.alphaMin && this.alphaTarget < this.alphaMin;
  }

  reheat(alpha = 0.3): void {
    this.alpha = Math.max(this.alpha, alpha);
  }

  tick(): void {
    if (!this.ptr) return;
    this.alpha += (this.alphaTarget - this.alpha) * this.alphaDecay;
    const { centre, repel, link, distance } = this.params;
    // The sliders' scaling (`repel * 30`, `centre * 0.1`) happens in Rust, as in the script.
    this.exports.sim_tick(this.ptr, this.alpha, centre, repel, link, distance, this.theta, this.velocityDecay);
  }

  settle(maxTicks = 600): number {
    let ticks = 0;
    while (!this.settled && ticks < maxTicks) {
      this.tick();
      ticks += 1;
    }
    return ticks;
  }

  energy(): number {
    const { vx, vy } = this.live;
    let e = 0;
    for (let i = 0; i < this.n; i += 1) e += vx[i]! * vx[i]! + vy[i]! * vy[i]!;
    return e;
  }

  /** Gives its memory back now (else when it is collected). */
  free(): void {
    if (!this.ptr) return;
    freed?.unregister(this.token);
    this.exports.sim_free(this.ptr);
    this.ptr = 0;
    this.buffer = null;
  }
}

/** A simulation: in WebAssembly when the module is loaded, else the script's. Same positions either way. */
export function makeForceSim(n: number, links: SimLink[], options: SimOptions = {}): Simulation & { free?(): void } {
  return wasm ? new WasmForceSim(wasm, n, links, options) : new ForceSim(n, links, options);
}
