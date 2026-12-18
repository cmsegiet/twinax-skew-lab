/* Twinax Skew Lab — UI layer. All physics lives in twinax_sim.py. */
(() => {
  const CSS = getComputedStyle(document.documentElement);
  const col = (v) => CSS.getPropertyValue(v).trim();
  const C = { p: col("--c-p"), n: col("--c-n"), d: col("--c-d"), ref: col("--c-ref"), mc: col("--c-mc"), acc: col("--accent"), grid: "#20272e", tick: "#7d8994" };

  // ------------------------------------------------------------ controls
  const PRIMARY = [
    { key: "pitch_mm", label: "Pitch period Λ", min: 1, max: 30, step: 0.1, val: 6, unit: "mm", fmt: 1,
      hint: "Period of the extrusion, twist or wrap variation" },
    { key: "dk_amp_pct", label: "Dk variation amplitude", min: 0, max: 5, step: 0.05, val: 1.5, unit: "% pk", fmt: 2,
      hint: "Peak periodic deviation of the leg's effective Dk" },
    { key: "length_m", label: "Cable length", min: 0.25, max: 5, step: 0.01, val: 2, unit: "m", fmt: 2 },
  ];
  const SECONDARY = [
    { key: "leg_phase_deg", label: "N-leg phase offset", min: 0, max: 180, step: 5, val: 180, unit: "°", fmt: 0,
      hint: "180° moves dielectric from one leg to the other; 0° is in-phase" },
    { key: "jitter_pct", label: "Pitch irregularity", min: 0, max: 10, step: 0.1, val: 0, unit: "% rms", fmt: 1,
      hint: "Block-to-block pitch variation, which smears the Bragg nulls" },
    { key: "harm_pct", label: "Profile harmonics", min: 0, max: 100, step: 5, val: 0, unit: "%", fmt: 0,
      hint: "2nd and 3rd harmonic content, which adds nulls at 2f_B and 3f_B" },
    { key: "z_amp_pct", label: "Geometric Z ripple", min: -3, max: 3, step: 0.05, val: 0.5, unit: "% pk", fmt: 2,
      hint: "Positive: a thicker wall raises Z where Dk rises, partly cancelling the Dk-induced Z dip (½·Dk%). Negative: adds to it." },
    { key: "dk_imb_pct", label: "Static Dk imbalance", min: 0, max: 1, step: 0.01, val: 0, unit: "%", fmt: 2,
      hint: "Constant P/N difference, which gives linear skew per metre" },
    { key: "eps_mean", label: "Mean effective Dk", min: 1.3, max: 2.3, step: 0.01, val: 1.65, unit: "", fmt: 2 },
    { key: "loss_db_m_1g", label: "Conductor loss @1 GHz", min: 0.2, max: 1.4, step: 0.01, val: 0.55, unit: "dB/m", fmt: 2,
      hint: "Per leg, scaling as √f; roughly 0.4 for 26 AWG and 0.7 for 32 AWG" },
    { key: "rise_ps", label: "Stimulus rise time", min: 5, max: 40, step: 1, val: 12, unit: "ps", fmt: 0 },
  ];
  const ALL = [...PRIMARY, ...SECONDARY];
  const state = Object.fromEntries(ALL.map((c) => [c.key, c.val]));

  function buildControls(host, list, primary) {
    for (const c of list) {
      const wrap = document.createElement("div");
      wrap.className = "ctl" + (primary ? " primary" : "");
      const id = "s-" + c.key;
      wrap.innerHTML = `<div class="row"><label for="${id}">${c.label}</label><span class="val" id="v-${c.key}"></span></div>
        <input type="range" id="${id}" min="${c.min}" max="${c.max}" step="${c.step}" value="${c.val}">
        ${c.hint ? `<div class="hint">${c.hint}</div>` : ""}`;
      host.appendChild(wrap);
      const inp = wrap.querySelector("input");
      inp.addEventListener("input", () => { state[c.key] = parseFloat(inp.value); showVal(c); schedule(); });
      showVal(c);
    }
  }
  function showVal(c) {
    document.getElementById("v-" + c.key).textContent = Number(state[c.key]).toFixed(c.fmt) + (c.unit ? " " + c.unit : "");
  }
  function setAll(vals) {
    for (const c of ALL) {
      state[c.key] = vals[c.key] ?? c.val;
      document.getElementById("s-" + c.key).value = state[c.key];
      showVal(c);
    }
    schedule(0);
  }
  buildControls(document.getElementById("primary"), PRIMARY, true);
  buildControls(document.getElementById("secondary"), SECONDARY, false);

  const PRESETS = [
    { name: "Eccentric extrusion", v: {} },
    { name: "Static Dk imbalance", v: { dk_imb_pct: 0.4, dk_amp_pct: 1.0 } },
    { name: "Pitch jitter 4%", v: { jitter_pct: 4 } },
    { name: "Long pitch + harmonics", v: { pitch_mm: 18, harm_pct: 70, dk_amp_pct: 2, z_amp_pct: -0.5 } },
    { name: "In-phase variation", v: { leg_phase_deg: 0 } },
    { name: "Short pitch (2 mm)", v: { pitch_mm: 2, dk_amp_pct: 3 } },
  ];
  const ph = document.getElementById("presets");
  for (const p of PRESETS) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = p.name;
    b.addEventListener("click", () => setAll(p.v));
    ph.appendChild(b);
  }

  // ------------------------------------------------------------ charts
  Chart.defaults.font.family = "'JetBrains Mono', monospace";
  Chart.defaults.font.size = 11;
  Chart.defaults.color = C.tick;

  const vmarks = {
    id: "vmarks",
    afterDatasetsDraw(chart, _a, opts) {
      const marks = opts.marks || [];
      const { ctx, chartArea: a, scales: { x } } = chart;
      ctx.save();
      ctx.font = "11px 'JetBrains Mono', monospace";
      for (const m of marks) {
        if (m.x == null || m.x < x.min || m.x > x.max) continue;
        const px = x.getPixelForValue(m.x);
        ctx.strokeStyle = m.color; ctx.globalAlpha = 0.75; ctx.setLineDash([3, 4]); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(px, a.top); ctx.lineTo(px, a.bottom); ctx.stroke();
        ctx.globalAlpha = 1; ctx.fillStyle = m.color; ctx.setLineDash([]);
        const tw = ctx.measureText(m.label).width;
        const lx = px + 4 + tw > a.right ? px - 4 - tw : px + 4;
        ctx.fillText(m.label, lx, a.top + 12 + (m.row || 0) * 13);
      }
      ctx.restore();
    },
  };

  function makeChart(id, legendId, cfg) {
    const ds = cfg.series.map((s) => ({
      label: s.label, data: [], borderColor: s.color, borderWidth: s.width || 1.4,
      borderDash: s.dash ? [5, 4] : [], pointRadius: 0, tension: 0, fill: false, yAxisID: s.axis || "y",
    }));
    const lg = document.getElementById(legendId);
    lg.innerHTML = cfg.series.map((s) => `<span><i class="${s.dash ? "dash" : ""}" style="border-color:${s.color}"></i>${s.label}</span>`).join("");
    const scales = {
      x: { type: "linear", min: cfg.xMin, max: cfg.xMax, title: { display: true, text: cfg.xTitle }, grid: { color: C.grid }, ticks: { maxTicksLimit: 8 } },
      y: { title: { display: true, text: cfg.yTitle }, grid: { color: C.grid }, ticks: { maxTicksLimit: 7 } },
    };
    if (cfg.y2Title) scales.y2 = { position: "right", title: { display: true, text: cfg.y2Title }, grid: { display: false }, ticks: { maxTicksLimit: 7 } };
    return new Chart(document.getElementById(id), {
      type: "line",
      data: { datasets: ds },
      options: {
        animation: false, parsing: false, normalized: true, responsive: true, maintainAspectRatio: false,
        interaction: { mode: "nearest", axis: "x", intersect: false },
        plugins: {
          legend: { display: false }, vmarks: { marks: [] },
          tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${c.parsed.y.toFixed(cfg.tipFmt ?? 3)}` }, titleFont: { size: 11 }, bodyFont: { size: 11 } },
          decimation: { enabled: false },
        },
        scales,
      },
      plugins: [vmarks],
    });
  }

  const charts = {
    il: makeChart("c-il", "lg-il", { xMin: 0, xMax: 50, xTitle: "Frequency (GHz)", yTitle: "dB", tipFmt: 2, series: [
      { label: "SDD21", color: C.d, width: 1.8 }, { label: "Uniform cable", color: C.ref, dash: true },
      { label: "S21 P-leg", color: C.p, width: 1 }, { label: "SCD21 (mode conv.)", color: C.mc, width: 1.2 }] }),
    ph: makeChart("c-ph", "lg-ph", { xMin: 0, xMax: 50, xTitle: "Frequency (GHz)", yTitle: "deg", tipFmt: 3, series: [
      { label: "SDD21 Δφ", color: C.d, width: 1.8 }, { label: "P-leg Δφ", color: C.p, width: 1 },
      { label: "N-leg Δφ", color: C.n, width: 1 }, { label: "φP − φN", color: C.mc, width: 1.2, dash: true }] }),
    sf: makeChart("c-sf", "lg-sf", { xMin: 0, xMax: 50, xTitle: "Frequency (GHz)", yTitle: "ps", tipFmt: 4, series: [
      { label: "Group-delay skew", color: C.acc, width: 1.6 }, { label: "Spatial-integral skew", color: C.ref, dash: true }] }),
    sz: makeChart("c-sz", "lg-sz", { xMin: 0, xTitle: "Position z (m)", yTitle: "ps", tipFmt: 4, series: [
      { label: "Δτ(z) = τP − τN", color: C.acc, width: 1.1 }] }),
    st: makeChart("c-st", "lg-st", { xMin: -120, xMax: 380, xTitle: "Time relative to ideal delay (ps)", yTitle: "normalised", tipFmt: 4, series: [
      { label: "P leg", color: C.p, width: 1.3 }, { label: "N leg", color: C.n, width: 1.3, dash: true },
      { label: "Differential", color: C.d, width: 1.8 }] }),
    zm: makeChart("c-zm", "lg-zm", { xMin: 0, xTitle: "Position z (mm)", yTitle: "local Dk", y2Title: "skew (fs)", tipFmt: 4, series: [
      { label: "Dk P", color: C.p, width: 1.4 }, { label: "Dk N", color: C.n, width: 1.4 },
      { label: "Δτ(z) (fs)", color: C.acc, width: 1.6, axis: "y2" }] }),
  };

  const xy = (xs, ys) => { const o = new Array(xs.length); for (let i = 0; i < xs.length; i++) o[i] = { x: xs[i], y: ys[i] }; return o; };
  function pct(arr, q) { const a = Float64Array.from(arr).sort(); return a[Math.min(a.length - 1, Math.max(0, Math.round(q * (a.length - 1))))]; }

  // ------------------------------------------------------------ render
  function render(r) {
    const S = r.summary, f = r.f_ghz;
    const braggMarks = S.bragg_ghz.map((b, i) => ({ x: b, color: C.p, label: i === 0 ? `f_B ${b.toFixed(2)}` : `×${i + 1}` }));
    const skewMark = S.f_skew_null_ghz && S.f_skew_null_ghz < 50 ? [{ x: S.f_skew_null_ghz, color: C.mc, label: `1/(2Δτ) ${S.f_skew_null_ghz.toFixed(2)}`, row: 1 }] : [];

    // insertion loss
    const il = charts.il;
    il.data.datasets[0].data = xy(f, r.il_dd);
    il.data.datasets[1].data = xy(f, r.il_ref);
    il.data.datasets[2].data = xy(f, r.il_p);
    il.data.datasets[3].data = xy(f, r.scd21);
    const ilMin = Math.min(...r.il_dd);
    const floor = Math.min(ilMin, r.il_ref[r.il_ref.length - 1], S.mc_peak_db - 15);
    il.options.scales.y.min = Math.max(-80, Math.floor(floor / 10) * 10);
    il.options.scales.y.max = 0;
    il.options.plugins.vmarks.marks = [...braggMarks, ...skewMark];

    // phase deviation
    const p = charts.ph;
    p.data.datasets[0].data = xy(f, r.ph_dd_deg);
    p.data.datasets[1].data = xy(f, r.ph_p_deg);
    p.data.datasets[2].data = xy(f, r.ph_n_deg);
    p.data.datasets[3].data = xy(f, r.ph_pn_deg);
    const allPh = [...r.ph_dd_deg, ...r.ph_p_deg, ...r.ph_n_deg, ...r.ph_pn_deg];
    const pl = pct(allPh, 0.003), phh = pct(allPh, 0.997), pad = Math.max(0.05, (phh - pl) * 0.12);
    p.options.scales.y.min = pl - pad; p.options.scales.y.max = phh + pad;
    p.options.plugins.vmarks.marks = braggMarks;

    // skew vs frequency
    const sf = charts.sf;
    sf.data.datasets[0].data = xy(f, r.skew_f_ps);
    sf.data.datasets[1].data = [{ x: 0, y: S.skew_out_ps }, { x: 50, y: S.skew_out_ps }];
    const lo = pct(r.skew_f_ps, 0.005), hi = pct(r.skew_f_ps, 0.995);
    const span = Math.max(hi - lo, Math.abs(S.skew_out_ps) * 0.2, 0.02);
    sf.options.scales.y.min = Math.min(lo, S.skew_out_ps) - span * 0.25;
    sf.options.scales.y.max = Math.max(hi, S.skew_out_ps) + span * 0.25;
    sf.options.plugins.vmarks.marks = [...braggMarks, ...skewMark];

    // skew vs position
    const sz = charts.sz;
    sz.data.datasets[0].data = xy(r.z_m, r.skew_z_ps);
    sz.options.scales.x.max = r.params.length_m;

    // step response
    const st = charts.st;
    st.data.datasets[0].data = xy(r.t_ps, r.step_p);
    st.data.datasets[1].data = xy(r.t_ps, r.step_n);
    st.data.datasets[2].data = xy(r.t_ps, r.step_d);

    // zoom
    const zm = charts.zm;
    zm.data.datasets[0].data = xy(r.zoom_z_mm, r.zoom_eps_p);
    zm.data.datasets[1].data = xy(r.zoom_z_mm, r.zoom_eps_n);
    zm.data.datasets[2].data = xy(r.zoom_z_mm, r.zoom_skew_fs);
    zm.options.scales.x.max = r.zoom_z_mm[r.zoom_z_mm.length - 1];

    for (const c of Object.values(charts)) c.update("none");
    renderKpis(S);
  }

  function kpi(k, v, unit, sub) {
    return `<div class="kpi"><div class="k" title="${k}">${k}</div><div class="v">${v}<small>${unit}</small></div><div class="s" title="${sub || ""}">${sub || "&nbsp;"}</div></div>`;
  }
  const fx = (v, d) => (v == null ? "—" : Number(v).toFixed(d));
  function renderKpis(S) {
    const skewAbs = Math.abs(S.skew_out_ps);
    const fmtSkew = skewAbs < 1 ? fx(S.skew_out_ps * 1000, 1) : fx(S.skew_out_ps, 2);
    document.getElementById("kpis").innerHTML = [
      kpi("Bragg null f_B", fx(S.f_bragg_ghz, 2), "GHz", `${S.n_periods} periods + ${fx(S.remainder_mm, 2)} mm · τ ${fx(S.delay_ns, 2)} ns`),
      kpi("Output skew", fmtSkew, skewAbs < 1 ? "fs" : "ps", `Edge 50%: ${S.skew_step_ps == null ? "—" : Math.abs(S.skew_step_ps) < 1 ? fx(S.skew_step_ps * 1000, 0) + " fs" : fx(S.skew_step_ps, 2) + " ps"}`),
      kpi("Skew ripple along z", S.skew_ripple_pp_ps < 1 ? fx(S.skew_ripple_pp_ps * 1000, 1) : fx(S.skew_ripple_pp_ps, 2), S.skew_ripple_pp_ps < 1 ? "fs p-p" : "ps p-p", "Peak-to-peak Δτ(z)"),
      kpi("Worst excess IL", fx(S.worst_excess_db, 2), "dB", `at ${fx(S.worst_excess_ghz, 2)} GHz vs. uniform`),
      kpi("Peak SCD21", S.mc_peak_db <= -119 ? "< −120" : fx(S.mc_peak_db, 1), "dB", `at ${fx(S.mc_peak_ghz, 2)} GHz`),
      kpi("SDD21 @ 26.56 GHz", fx(S.il_at_26g, 2), "dB", "Nyquist, 106G PAM4"),
    ].join("");
  }
  document.getElementById("kpis").innerHTML = Array.from({ length: 6 }, () => `<div class="kpi skel"><div class="k">&nbsp;</div><div class="v">0000</div><div class="s">&nbsp;</div></div>`).join("");

  // ------------------------------------------------------------ engine
  const eng = document.getElementById("engine"), engText = document.getElementById("engineText");
  const setEng = (cls, txt) => { eng.className = "engine " + cls; engText.textContent = txt; };
  let mode = null, worker = null, busy = false, pending = false, timer = null, reqId = 0, engineLabel = "";

  async function detect() {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 1200);
      const r = await fetch("api/health", { signal: ctl.signal });
      clearTimeout(t);
      if (r.ok && (await r.json()).ok) { mode = "api"; engineLabel = "CPython server"; setEng("ready", "Engine: native CPython"); run(); return; }
    } catch (_) { /* static hosting: fall through */ }
    mode = "pyodide";
    const simUrl = new URL("twinax_sim.py", location.href).href;
    const workerUrl = new URL("worker.js", location.href).href;
    const onMsg = (m) => {
      if (m.type === "status") setEng("", m.text + "…");
      else if (m.type === "ready") { engineLabel = "Pyodide"; setEng("ready", "Engine: Python (Pyodide) ready"); run(); }
      else if (m.type === "result") done(JSON.parse(m.json), m.ms);
      else if (m.type === "error") { busy = false; setEng("err", "Error: " + m.text.slice(0, 120)); console.error(m.text); }
    };
    // 1) normal worker  2) Blob worker (opaque-origin hosts)  3) main-thread Pyodide
    try {
      worker = new Worker(workerUrl);
    } catch (e1) {
      try {
        const src = await (await fetch(workerUrl)).text();
        worker = new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
      } catch (e2) {
        console.warn("Worker unavailable, running Python on the main thread", e2);
        worker = null;
      }
    }
    if (worker) {
      let alive = false;
      worker.onmessage = (ev) => { alive = true; onMsg(ev.data); };
      worker.onerror = (ev) => { if (!alive) { worker.terminate(); worker = null; mainThread(simUrl, onMsg); } };
      worker.postMessage({ type: "init", simUrl });
    } else {
      mainThread(simUrl, onMsg);
    }
  }

  async function mainThread(simUrl, onMsg) {
    try {
      setEng("", "Loading Python runtime…");
      await new Promise((res, rej) => {
        const s = document.createElement("script");
        s.src = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js";
        s.onload = res; s.onerror = () => rej(new Error("Could not load Pyodide"));
        document.head.appendChild(s);
      });
      const py = await loadPyodide();
      setEng("", "Loading NumPy…");
      await py.loadPackage("numpy");
      setEng("", "Loading simulator…");
      py.FS.writeFile("twinax_sim.py", await (await fetch(simUrl)).text());
      py.runPython("import sys; sys.path.insert(0, '.'); import twinax_sim");
      const sim = py.globals.get("twinax_sim").simulate_json;
      worker = {
        postMessage: ({ id, params }) => setTimeout(() => {
          try {
            const t0 = performance.now();
            const json = sim(JSON.stringify(params));
            onMsg({ type: "result", id, json, ms: performance.now() - t0 });
          } catch (e) { onMsg({ type: "error", text: String(e) }); }
        }, 0),
      };
      onMsg({ type: "ready" });
    } catch (e) { onMsg({ type: "error", text: String(e) }); }
  }

  function schedule(delay = 110) {
    clearTimeout(timer);
    timer = setTimeout(run, delay);
  }
  async function run() {
    if (!mode || (mode === "pyodide" && engineLabel === "")) return;
    if (busy) { pending = true; return; }
    busy = true; pending = false;
    setEng("busy", `Computing (${engineLabel})…`);
    const params = { ...state };
    if (mode === "api") {
      const t0 = performance.now();
      try {
        const r = await fetch("api/simulate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(params) });
        done(await r.json(), performance.now() - t0);
      } catch (e) { busy = false; setEng("err", "API error: " + e); }
    } else {
      worker.postMessage({ id: ++reqId, params });
    }
  }
  function done(r, ms) {
    busy = false;
    try { render(r); } catch (e) { console.error(e); setEng("err", "Render error: " + e.message); return; }
    setEng("ready", `${engineLabel} · ${r.f_ghz.length} freq pts · ${ms.toFixed(0)} ms`);
    if (pending) run();
  }
  detect();
})();
