/**
 * The graph's costs measured in the real webview (WebKitGTK), not in
 * Bun: the physics in script and in WebAssembly (the shipped
 * forcesim.wasm, fetched as the view fetches it), what a canvas frame
 * of many dots and lines costs drawn one by one or in batches, and
 * whether WebGL and Web Workers are there. Numbers go to the log
 * (`t.log`); the checks are only that the WebAssembly physics loads and
 * gives the script's positions.
 */
import { ForceSim, type SimLink, type Simulation } from "../../shared/forcesim";
import { forceWasmReady, loadForceWasm, makeForceSim } from "../../shared/forcesimwasm";
import { scenario } from "../harness";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function graph(n: number): SimLink[] {
  let a = 7;
  const rand = () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
  const links: SimLink[] = [];
  for (let i = 1; i < n; i += 1) {
    links.push({ source: i, target: Math.floor(rand() * i) });
    if (rand() < 0.6) links.push({ source: i, target: Math.floor(rand() * Math.min(n, 20)) });
  }
  return links;
}

function perTick(sim: Simulation, ticks: number): number {
  const t = performance.now();
  for (let i = 0; i < ticks; i += 1) sim.tick();
  return (performance.now() - t) / ticks;
}

/** Waits until the canvas has really drawn (reading a pixel flushes the queue). */
function flush(ctx: CanvasRenderingContext2D): void {
  ctx.getImageData(0, 0, 1, 1);
}

scenario("Graph performance: physics in script and WebAssembly, canvas frames, WebGL and workers (measured in the webview)", async (t) => {
  const loaded = await loadForceWasm();
  t.log(`WebAssembly: ${typeof WebAssembly === "object" ? "yes" : "no"}; forcesim.wasm loaded: ${loaded}`);
  t.expect(loaded && forceWasmReady(), "the shipped forcesim.wasm loads in the view");

  // Same positions: a short run, both ways.
  const links = graph(800);
  const ts = new ForceSim(800, links, { seed: 1 });
  const wasm = makeForceSim(800, links, { seed: 1 });
  for (let i = 0; i < 50; i += 1) {
    ts.tick();
    wasm.tick();
  }
  let same = true;
  for (let i = 0; i < 800; i += 1) if (ts.x[i] !== wasm.x[i] || ts.y[i] !== wasm.y[i]) same = false;
  t.expect(same, "the WebAssembly physics gives the script's positions in the webview");
  wasm.free?.();

  for (const n of [500, 5000, 20000, 100000]) {
    const l = graph(n);
    const ticks = n >= 100000 ? 5 : n >= 20000 ? 15 : 60;
    const a = new ForceSim(n, l, { seed: 1 });
    a.tick();
    const tsMs = perTick(a, ticks);
    const b = makeForceSim(n, l, { seed: 1 });
    b.tick();
    const wasmMs = perTick(b, ticks);
    b.free?.();
    t.log(`physics ${n} nodes, ${l.length} links: script ${tsMs.toFixed(2)} ms/tick, wasm ${wasmMs.toFixed(2)} ms/tick (×${(tsMs / wasmMs).toFixed(2)})`);
    await sleep(50);
  }

  // Canvas: a frame of n dots and their lines.
  const canvas = document.createElement("canvas");
  canvas.width = 1600;
  canvas.height = 1000;
  canvas.style.cssText = "position:fixed;left:0;top:0;width:800px;height:500px;opacity:0.01;pointer-events:none";
  document.body.append(canvas);
  const ctx = canvas.getContext("2d")!;
  for (const n of [5000, 20000, 100000]) {
    const xs = new Float64Array(n);
    const ys = new Float64Array(n);
    for (let i = 0; i < n; i += 1) {
      xs[i] = (i * 7919) % 1600;
      ys[i] = (i * 104729) % 1000;
    }
    const colours = ["#4a7", "#a47", "#47a", "#aa4", "#7a4", "#a74"];
    const time = (draw: () => void) => {
      draw();
      flush(ctx);
      const t0 = performance.now();
      for (let r = 0; r < 3; r += 1) {
        draw();
        flush(ctx);
      }
      return (performance.now() - t0) / 3;
    };
    const oneByOne = time(() => {
      ctx.clearRect(0, 0, 1600, 1000);
      for (let i = 0; i < n; i += 1) {
        ctx.fillStyle = colours[i % 6]!;
        ctx.beginPath();
        ctx.arc(xs[i]!, ys[i]!, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    const batched = time(() => {
      ctx.clearRect(0, 0, 1600, 1000);
      for (let c = 0; c < 6; c += 1) {
        ctx.fillStyle = colours[c]!;
        ctx.beginPath();
        for (let i = c; i < n; i += 6) {
          ctx.moveTo(xs[i]! + 3, ys[i]!);
          ctx.arc(xs[i]!, ys[i]!, 3, 0, Math.PI * 2);
        }
        ctx.fill();
      }
    });
    const squares = time(() => {
      ctx.clearRect(0, 0, 1600, 1000);
      for (let c = 0; c < 6; c += 1) {
        ctx.fillStyle = colours[c]!;
        for (let i = c; i < n; i += 6) ctx.fillRect(xs[i]! - 1, ys[i]! - 1, 2, 2);
      }
    });
    const lines = time(() => {
      ctx.clearRect(0, 0, 1600, 1000);
      ctx.strokeStyle = "#888";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 1; i < n; i += 1) {
        ctx.moveTo(xs[i]!, ys[i]!);
        ctx.lineTo(xs[(i * 31) % i]!, ys[(i * 31) % i]!);
      }
      ctx.stroke();
    });
    const labels = time(() => {
      ctx.clearRect(0, 0, 1600, 1000);
      ctx.font = "11px sans-serif";
      for (let i = 0; i < Math.min(n, 2000); i += 1) ctx.fillText(`Note ${i}`, xs[i]!, ys[i]!);
    });
    t.log(`canvas ${n}: dots one by one ${oneByOne.toFixed(1)} ms, dots batched by colour ${batched.toFixed(1)} ms, 2 px squares ${squares.toFixed(1)} ms, ${n - 1} lines in one path ${lines.toFixed(1)} ms, 2000 labels ${labels.toFixed(1)} ms`);
    await sleep(50);
  }
  canvas.remove();

  const gl = document.createElement("canvas");
  const webgl2 = !!gl.getContext("webgl2");
  const webgl = webgl2 || !!document.createElement("canvas").getContext("webgl");
  t.log(`WebGL: ${webgl ? "yes" : "no"}${webgl2 ? " (WebGL 2)" : ""}`);

  let worker = "no";
  try {
    const url = URL.createObjectURL(new Blob(["onmessage = (e) => postMessage(e.data * 2)"], { type: "text/javascript" }));
    const w = new Worker(url);
    const answer = await Promise.race([new Promise((resolve) => (w.onmessage = (e) => resolve(e.data))), sleep(2000).then(() => "timeout")]);
    worker = answer === 42 ? "yes" : `no (${String(answer)})`;
    w.terminate();
    URL.revokeObjectURL(url);
  } catch (error) {
    worker = `no (${error instanceof Error ? error.message : String(error)})`;
  }
  t.log(`Web Workers (blob URL): ${worker}`);
});
