/* Runs twinax_sim.py inside Pyodide so the hosted page needs no server. */
importScripts("https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js");

let py = null;
let simulate = null;

async function boot() {
  postMessage({ type: "status", text: "Loading Python runtime" });
  py = await loadPyodide();
  postMessage({ type: "status", text: "Loading NumPy" });
  await py.loadPackage("numpy");
  postMessage({ type: "status", text: "Loading simulator" });
  const src = await (await fetch("twinax_sim.py")).text();
  py.FS.writeFile("twinax_sim.py", src);
  py.runPython("import sys; sys.path.insert(0, '.'); import twinax_sim");
  simulate = py.globals.get("twinax_sim").simulate_json;
  postMessage({ type: "ready" });
}

const ready = boot().catch((e) => postMessage({ type: "error", text: String(e) }));

onmessage = async (ev) => {
  await ready;
  const { id, params } = ev.data;
  try {
    const t0 = performance.now();
    const json = simulate(JSON.stringify(params));
    postMessage({ type: "result", id, json, ms: performance.now() - t0 });
  } catch (e) {
    postMessage({ type: "error", id, text: String(e) });
  }
};
