/* Twinax Skew Lab — UI layer. All physics lives in twinax_sim.py. */
(() => {
  const CSS = getComputedStyle(document.documentElement);
  const col = (v) => CSS.getPropertyValue(v).trim();
  const C = { p: col("--c-p"), n: col("--c-n"), d: col("--c-d"), ref: col("--c-ref"), mc: col("--c-mc"), acc: col("--accent"), grid: "#20272e", tick: "#7d8994" };

  // ------------------------------------------------------------ controls
  const PRIMARY = [
    { key: "pitch_mm", label: "Pitch period Λ", min: 1, max: 30, step: 0.1, val: 6, unit: "mm", fmt: 1,
      hint: "Period of the extrusion or shield-wrap variation (twinax legs run parallel, not twisted)" },
    { key: "dk_amp_pct", label: "Dk variation amplitude", min: 0, max: 5, step: 0.05, val: 1.5, unit: "% pk", fmt: 2,
      hint: "Peak periodic deviation of each leg's effective Dk" },
    { key: "length_m", label: "Cable length", min: 0.25, max: 5, step: 0.01, val: 1.5, unit: "m", fmt: 2 },
  ];
  const COUPLING = [
    { key: "k_geo", label: "Geometric coupling k_L", min: 0, max: 0.3, step: 0.005, val: 0.16, unit: "", fmt: 3,
      extra: () => { const c = derived(); return ` · Ze ${c.ze.toFixed(1)} Ω`; },
      hint: "Lm/Ls, set by wire spacing and shield. In air, capacitive coupling equals it. 0 means uncoupled legs (stripline-like, constant skew)." },
    { key: "inhom", label: "Dielectric inhomogeneity h", min: -0.3, max: 0.3, step: 0.005, val: 0.13, unit: "", fmt: 3,
      extra: () => { const c = derived(); return ` · Δτeo ${c.deo >= 0 ? "+" : "−"}${Math.abs(c.deo).toFixed(1)} ps/m`; },
      hint: "Dk excess seen by the coupling field relative to each leg's own field. 0: uniform fill, equal mode speeds. Positive: even mode faster (dual-extruded twinax). Negative: odd mode faster. The mode split, and so the skew oscillation period 1/(|Δτeo|·L), scales with k_L, h and Dk − 1." },
    { key: "pre_skew_ps", label: "Lumped delay on P (left end)", min: -5, max: 5, step: 0.05, val: 0, unit: "ps", fmt: 2,
      hint: "Matched delay line before the cable, as in the paper's Figs. 5–6" },
  ];
  const SECONDARY = [
    { key: "leg_phase_deg", label: "N-leg phase offset", min: 0, max: 180, step: 5, val: 180, unit: "°", fmt: 0,
      hint: "180° moves dielectric from one leg to the other; 0° is in-phase" },
    { key: "dk_imb_pct", label: "Static Dk imbalance", min: 0, max: 1, step: 0.01, val: 0.1, unit: "%", fmt: 2,
      hint: "Constant P/N difference: the distributed skew that coupling redistributes" },
    { key: "jitter_pct", label: "Pitch irregularity", min: 0, max: 10, step: 0.1, val: 0, unit: "% rms", fmt: 1,
      hint: "Block-to-block pitch variation, which smears the Bragg nulls" },
    { key: "harm_pct", label: "Profile harmonics", min: 0, max: 100, step: 5, val: 0, unit: "%", fmt: 0,
      hint: "2nd and 3rd harmonic content, which adds nulls at 2f_B and 3f_B" },
    { key: "z_amp_pct", label: "Geometric Z ripple", min: -3, max: 3, step: 0.05, val: 0.5, unit: "% pk", fmt: 2,
      hint: "Positive: a thicker wall raises Z where Dk rises, partly cancelling the Dk-induced Z dip (½·Dk%). Negative: adds to it." },
    { key: "eps_mean", label: "Mean effective Dk", min: 1.3, max: 2.3, step: 0.01, val: 1.65, unit: "", fmt: 2 },
    { key: "loss_db_m_1g", label: "Conductor loss @1 GHz", min: 0.2, max: 1.4, step: 0.01, val: 0.55, unit: "dB/m", fmt: 2,
      hint: "Per leg, scaling as √f; roughly 0.4 for 26 AWG and 0.7 for 32 AWG" },
    { key: "rise_ps", label: "Stimulus rise time", min: 5, max: 40, step: 1, val: 12, unit: "ps", fmt: 0 },
  ];
  const ALL = [...PRIMARY, ...COUPLING, ...SECONDARY];
  const state = Object.fromEntries(ALL.map((c) => [c.key, c.val]));

  // mirrors twinax_sim._coupling (display only; the engine recomputes it)
  function derived() {
    const k = Math.min(Math.max(state.k_geo, 0), 0.45), h = state.inhom, eo = state.eps_mean, c0 = 0.299792458;
    const a = (eo - 1) * (1 + k) / (1 + k * (1 + h)), es = 1 + a, em = 1 + a * (1 + h);
    const ee = (es - k * em) / (1 - k);
    const ze = 50 * Math.sqrt((1 + k) * (es + k * em) / ((1 - k) * (es - k * em)));
    return { ze, kc: k * em / es, deo: (Math.sqrt(ee) - Math.sqrt(eo)) / c0 * 1000 };
  }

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
      inp.addEventListener("input", () => { state[c.key] = parseFloat(inp.value); refreshVals(); schedule(); });
    }
  }
  function showVal(c) {
    document.getElementById("v-" + c.key).textContent = Number(state[c.key]).toFixed(c.fmt) + (c.unit ? " " + c.unit : "") + (c.extra ? c.extra(state[c.key]) : "");
  }
  function refreshVals() { for (const c of ALL) if (document.getElementById("v-" + c.key)) showVal(c); }
  function setAll(vals) {
    for (const c of ALL) {
      state[c.key] = vals[c.key] ?? c.val;
      document.getElementById("s-" + c.key).value = state[c.key];
    }
    refreshVals();
    schedule(0);
  }
  buildControls(document.getElementById("primary"), PRIMARY, true);
  buildControls(document.getElementById("coupling"), COUPLING, false);
  buildControls(document.getElementById("secondary"), SECONDARY, false);
  refreshVals();

  const PRESETS = [
    { name: "Default: eccentric extrusion", v: {} },
    { name: "Paper Fig. 6: 2 ps delay line", v: { dk_amp_pct: 0, z_amp_pct: 0, dk_imb_pct: 0, pre_skew_ps: 2 } },
    { name: "Uncoupled legs (constant skew)", v: { k_geo: 0 } },
    { name: "Coupled, uniform fill (h = 0)", v: { inhom: 0, dk_imb_pct: 0.4, dk_amp_pct: 1.0 } },
    { name: "Static Dk imbalance 0.4%", v: { dk_imb_pct: 0.4, dk_amp_pct: 1.0 } },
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
      const bg = col("--card") || "#14191e";
      for (const m of marks) {
        if (m.x == null || m.x < x.min || m.x > x.max) continue;
        const px = x.getPixelForValue(m.x);
        ctx.strokeStyle = m.color; ctx.globalAlpha = 0.6; ctx.setLineDash([3, 4]); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(px, a.top - 4); ctx.lineTo(px, a.bottom); ctx.stroke();
        ctx.globalAlpha = 1; ctx.setLineDash([]);
        const tw = ctx.measureText(m.label).width;
        // row 0 labels go right of the line, row 1 left, so close markers don't collide
        const wantLeft = (m.row || 0) % 2 === 1;
        let lx = wantLeft ? px - 5 - tw : px + 5;
        if (lx + tw > a.right) lx = px - 5 - tw;
        if (lx < a.left) lx = px + 5;
        const ly = a.top - 19 + Math.floor((m.row || 0) / 2) * 14;  // in the top padding, above the plot
        ctx.fillStyle = bg; ctx.globalAlpha = 0.85; ctx.fillRect(lx - 2, ly - 10, tw + 4, 13); ctx.globalAlpha = 1;
        ctx.fillStyle = m.color; ctx.fillText(m.label, lx, ly);
      }
      ctx.restore();
    },
  };

  function makeChart(id, legendId, cfg) {
    const ds = cfg.series.map((s) => ({
      label: s.label, data: [], borderColor: s.color, borderWidth: s.width || 1.4,
      borderDash: s.dash ? [5, 4] : [], pointRadius: s.points ? 2.6 : 0, showLine: !s.points, order: s.points ? -1 : 0,
      pointBackgroundColor: s.color, pointBorderWidth: 0, tension: 0, fill: false, yAxisID: s.axis || "y",
    }));
    const lg = document.getElementById(legendId);
    lg.innerHTML = cfg.series.map((s) => `<span><i class="${s.dash ? "dash" : ""}" style="border-color:${s.color}"></i>${s.label}</span>`).join("");
    const scales = {
      x: { type: "linear", min: cfg.xMin, max: cfg.xMax, title: { display: true, text: cfg.xTitle }, grid: { color: C.grid }, ticks: { maxTicksLimit: 8 } },
      y: { title: { display: true, text: cfg.yTitle }, grid: { color: C.grid }, ticks: { maxTicksLimit: 7, includeBounds: false } },
    };
    if (cfg.y2Title) scales.y2 = { position: "right", title: { display: true, text: cfg.y2Title }, grid: { display: false }, ticks: { maxTicksLimit: 7, includeBounds: false } };
    return new Chart(document.getElementById(id), {
      type: "line",
      data: { datasets: ds },
      options: {
        animation: false, parsing: false, normalized: true, responsive: true, maintainAspectRatio: false,
        interaction: { mode: "nearest", axis: "x", intersect: false },
        layout: { padding: { top: 34 } },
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
    sk: makeChart("c-sk", "lg-sk", { xMin: 0, xMax: 50, xTitle: "Frequency (GHz)", yTitle: "ps", tipFmt: 3, series: [
      { label: "t_skew,21  left → right (port 2)", color: C.p, width: 1.8 },
      { label: "t_skew,12  right → left (port 1)", color: C.n, width: 1.4 },
      { label: "Isolated-leg skew Στ_P − Στ_N", color: C.ref, dash: true }] }),
    il: makeChart("c-il", "lg-il", { xMin: 0, xMax: 50, xTitle: "Frequency (GHz)", yTitle: "dB", tipFmt: 3, series: [
      { label: "SDD21", color: C.d, width: 1.8 }, { label: "S′DD21 de-skewed", color: C.acc, width: 1.1, dash: true },
      { label: "Uniform cable", color: C.ref, dash: true }, { label: "SCD21 (mode conv.)", color: C.mc, width: 1.2 }] }),
    sild: makeChart("c-sild", "lg-sild", { xMin: 0, xMax: 50, xTitle: "Frequency (GHz)", yTitle: "dB", tipFmt: 4, series: [
      { label: "SILD = |SDD21| − |S′DD21|", color: C.acc, width: 1.6 },
      { label: "Eq. 6 root not unique (>0.05 dB spread)", color: C.mc, width: 0, points: true }] }),
    ph: makeChart("c-ph", "lg-ph", { xMin: 0, xMax: 50, xTitle: "Frequency (GHz)", yTitle: "deg", tipFmt: 3, series: [
      { label: "SDD21 Δφ", color: C.d, width: 1.8 }, { label: "SSD21 (P out) Δφ", color: C.p, width: 1 },
      { label: "SSD41 (N out) Δφ", color: C.n, width: 1 }, { label: "φP − φN", color: C.mc, width: 1.2, dash: true }] }),
    st: makeChart("c-st", "lg-st", { xMin: -120, xMax: 380, xTitle: "Time relative to odd-mode delay (ps)", yTitle: "normalised", tipFmt: 4, series: [
      { label: "S21 P alone", color: C.p, width: 1.3 }, { label: "S43 N alone", color: C.n, width: 1.3, dash: true },
      { label: "SDD21", color: C.d, width: 1.8 }] }),
    sz: makeChart("c-sz", "lg-sz", { xMin: 0, xTitle: "Position z (m)", yTitle: "ps", tipFmt: 4, series: [
      { label: "Δτ(z) = τP − τN, isolated legs", color: C.acc, width: 1.1 }] }),
    zm: makeChart("c-zm", "lg-zm", { xMin: 0, xTitle: "Position z (mm)", yTitle: "local Dk", y2Title: "skew (fs)", tipFmt: 4, series: [
      { label: "Dk P", color: C.p, width: 1.4 }, { label: "Dk N", color: C.n, width: 1.4 },
      { label: "Δτ(z) (fs)", color: C.acc, width: 1.6, axis: "y2" }] }),
  };

  const xy = (xs, ys) => { const o = new Array(xs.length); for (let i = 0; i < xs.length; i++) o[i] = { x: xs[i], y: ys[i] }; return o; };
  function pct(arr, q) { const a = Float64Array.from(arr).sort(); return a[Math.min(a.length - 1, Math.max(0, Math.round(q * (a.length - 1))))]; }

  // ------------------------------------------------------------ render
  function render(r) {
    const S = r.summary, f = r.f_ghz;
    const periodic = Math.abs(r.params.dk_amp_pct) > 0 || Math.abs(r.params.z_amp_pct) > 0;
    const braggMarks = !periodic ? [] : S.bragg_ghz.map((b, i) => ({ x: b, color: C.p, label: i === 0 ? `f_B ${b.toFixed(2)}` : `f_B ×${i + 1}` }));
    const beatMarks = (S.beat_ghz || []).map((b, i) => ({ x: b, color: C.mc, label: i === 0 ? `beat ${b.toFixed(2)}` : `beat ×${i + 1}`, row: 1 }));
    const nyq = [{ x: 26.5625, color: C.ref, label: "Nyquist", row: 2 }];

    // phase skew (paper Eqs. 2-3)
    const sk = charts.sk;
    sk.data.datasets[0].data = xy(f, r.skew21_ps);
    sk.data.datasets[1].data = xy(f, r.skew12_ps);
    sk.data.datasets[2].data = [{ x: 0, y: S.skew_iso_ps }, { x: 50, y: S.skew_iso_ps }];
    const allSk = [...r.skew21_ps, ...r.skew12_ps, S.skew_iso_ps, 0];
    const lo = pct(allSk, 0.004), hi = pct(allSk, 0.996), span = Math.max(hi - lo, 0.05);
    sk.options.scales.y.min = lo - span * 0.12; sk.options.scales.y.max = hi + span * 0.12;
    sk.options.plugins.vmarks.marks = [...beatMarks, ...braggMarks];

    // insertion loss
    const il = charts.il;
    il.data.datasets[0].data = xy(f, r.il_dd);
    il.data.datasets[1].data = xy(f, r.il_dd0);
    il.data.datasets[2].data = xy(f, r.il_ref);
    il.data.datasets[3].data = xy(f, r.scd21);
    const floor = Math.min(Math.min(...r.il_dd), r.il_ref[r.il_ref.length - 1], S.mc_peak_db - 15);
    il.options.scales.y.min = Math.max(-80, Math.floor(floor / 10) * 10);
    il.options.scales.y.max = 0;
    il.options.plugins.vmarks.marks = [...braggMarks, ...beatMarks];

    // SILD
    const sd = charts.sild;
    sd.data.datasets[0].data = xy(f, r.sild);
    const amb = [];
    for (let i = 0; i < f.length; i++) if (r.sild_amb_db[i] > 0.05) amb.push({ x: f[i], y: r.sild[i] });
    sd.data.datasets[1].data = amb;
    const sl = pct(r.sild, 0.003), sh = pct(r.sild, 0.997), sp = Math.max(sh - sl, 0.02);
    sd.options.scales.y.min = Math.min(sl - sp * 0.15, -0.01); sd.options.scales.y.max = Math.max(sh + sp * 0.15, 0.01);
    sd.options.plugins.vmarks.marks = [...braggMarks, ...beatMarks, ...nyq];

    // phase deviation
    const p = charts.ph;
    p.data.datasets[0].data = xy(f, r.ph_dd_deg);
    p.data.datasets[1].data = xy(f, r.ph_p_deg);
    p.data.datasets[2].data = xy(f, r.ph_n_deg);
    p.data.datasets[3].data = xy(f, r.ph_pn_deg);
    const allPh = [...r.ph_dd_deg, ...r.ph_p_deg, ...r.ph_n_deg, ...r.ph_pn_deg];
    const pl = pct(allPh, 0.003), phh = pct(allPh, 0.997), pad = Math.max(0.05, (phh - pl) * 0.12);
    p.options.scales.y.min = pl - pad; p.options.scales.y.max = phh + pad;
    p.options.plugins.vmarks.marks = [...braggMarks, ...beatMarks];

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

  function kpi(k, v, unit, sub, tone) {
    return `<div class="kpi${tone ? " " + tone : ""}"><div class="k" title="${k}">${k}</div><div class="v">${v}<small>${unit}</small></div><div class="s" title="${sub || ""}">${sub || "&nbsp;"}</div></div>`;
  }
  const fx = (v, d) => (v == null ? "—" : Number(v).toFixed(d));
  const ps = (v) => (v == null ? "—" : Math.abs(v) < 1 ? fx(v * 1000, 0) + " fs" : fx(v, 2) + " ps");
  function renderKpis(S) {
    const E = S.edge_skew_ps || {};
    const fom = S.fom_sild_db, fomTone = fom < 0.1 ? "good" : fom < 0.25 ? "warn" : "bad";
    document.getElementById("kpis").innerHTML = [
      kpi("Peak phase skew L→R", fx(S.skew21_pk_ps, 2), "ps", `R→L ${fx(S.skew12_pk_ps, 2)} ps · LF ${fx(S.skew21_lf_ps, 2)}`),
      kpi("Isolated-leg skew", fx(S.skew_iso_ps, 2), "ps", "if legs were uncoupled"),
      kpi("FOM SILD", fx(fom, 3), "dB", `max ${fx(S.sild_max_db, 2)} dB · ` + (S.sild_amb_frac > 0 ? `${fx(S.sild_amb_frac * 100, 1)}% ambiguous` : "BER flat < 0.2"), fomTone),
      kpi("Skew beat period", S.f_beat_ghz ? fx(S.f_beat_ghz, 2) : "∞", "GHz", `1/(|Δτeo|·L) · Δτeo ${fx(S.d_eo_ps_m, 1)} ps/m`),
      kpi("TDT skew @ 50%", E["0.5"] == null ? "—" : fx(E["0.5"], 2), "ps", `20% ${ps(E["0.2"])} · 80% ${ps(E["0.8"])}`),
      kpi("Bragg null f_B", fx(S.f_bragg_ghz, 2), "GHz", `${S.n_periods} periods · τ ${fx(S.delay_ns, 2)} ns`),
      kpi("Worst excess IL", fx(S.worst_excess_db, 2), "dB", `at ${fx(S.worst_excess_ghz, 2)} GHz · SCD21 pk ${S.mc_peak_db <= -119 ? "< −120" : fx(S.mc_peak_db, 1)} dB`),
      kpi("SDD21 @ 26.56 GHz", fx(S.il_at_26g, 2), "dB", "Nyquist, 106G PAM4"),
    ].join("");
  }
  document.getElementById("kpis").innerHTML = Array.from({ length: 8 }, () => `<div class="kpi skel"><div class="k">&nbsp;</div><div class="v">0000</div><div class="s">&nbsp;</div></div>`).join("");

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
