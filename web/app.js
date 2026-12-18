/* Twinax Skew Lab — UI layer. All physics lives in twinax_sim.py. */
(() => {
  const CSS = getComputedStyle(document.documentElement);
  const col = (v) => CSS.getPropertyValue(v).trim();
  const C = { p: col("--c-p"), n: col("--c-n"), d: col("--c-d"), ref: col("--c-ref"), mc: col("--c-mc"), se: col("--c-se"), acc: col("--accent"), grid: "#20272e", tick: "#7d8994" };

  // ------------------------------------------------------------ controls
  const PRIMARY = [
    { key: "pitch_mm", label: "Pitch period Λ", min: 1, max: 30, step: 0.1, val: 6, unit: "mm", fmt: 1,
      hint: "Period of the extrusion or shield-wrap variation (twinax legs run parallel, not twisted)" },
    { key: "dk_amp_pct", label: "Dk variation amplitude", min: 0, max: 5, step: 0.05, val: 1.5, unit: "% pk", fmt: 2,
      hint: "Peak periodic deviation of each leg's effective Dk" },
    { key: "length_m", label: "Length", min: 0.02, max: 5, step: 0.01, val: 1.5, unit: "m", fmt: 2,
      extra: (v) => v < 1 ? ` · ${(v / 0.0254).toFixed(1)} in` : "" },
  ];
  const AWG = (d) => Math.round(36 - 39 * Math.log(d / 0.127) / Math.log(92));
  const XSEC = [
    { key: "xs_d_mm", label: "Conductor diameter", min: 0.15, max: 0.65, step: 0.005, val: 0.405, unit: "mm", fmt: 3,
      extra: (v) => ` · ${AWG(v)} AWG` },
    { key: "xs_t_mm", label: "Insulation thickness", min: 0.1, max: 0.8, step: 0.005, val: 0.39, unit: "mm", fmt: 3,
      hint: "Radial wall of each conductor's insulation (co-extruded: conductor to the oval's outer surface)" },
    { key: "xs_s_mm", label: "Centre spacing", min: 0.3, max: 2.5, step: 0.005, val: 1.185, unit: "mm", fmt: 3,
      extra: () => { const g = state.xs_s_mm - (state.xs_d_mm + 2 * state.xs_t_mm);
        if (state.xs_coex === 1) return ` · web ${(state.xs_s_mm - state.xs_d_mm).toFixed(3)}`;
        return Math.abs(g) < 0.0025 ? " · touching" : g < 0 ? ` · merged ${(-g).toFixed(3)}` : ` · air gap ${g.toFixed(3)}`; },
      hint: "Conductor centre to centre. Individually extruded: d + 2t means the insulations touch; less merges them into a web, more leaves an air gap. Co-extruded: the dielectric between conductors is always solid." },
    { key: "xs_er", label: "Insulation Dk", min: 1.3, max: 2.3, step: 0.01, val: 1.9, unit: "", fmt: 2,
      hint: "Bulk Dk of the insulation: about 1.5–1.9 for foamed PE, 2.1 for FEP, 2.25 for solid PE" },
    { key: "xs_gap_mm", label: "Shield clearance", min: 0, max: 0.1, step: 0.005, val: 0.01, unit: "mm", fmt: 3,
      hint: "Air between the insulation and the foil all round. For a co-extruded oval, any clearance reintroduces a mode split." },
  ];
  const MSEC = [
    { key: "ms_w_mm", label: "Trace width w", min: 0.04, max: 0.5, step: 0.001, val: 0.155, unit: "mm", fmt: 3,
      extra: (v) => ` · ${(v / 0.0254).toFixed(1)} mil` },
    { key: "ms_s_mm", label: "Edge gap s", min: 0.05, max: 2.0, step: 0.005, val: 0.15, unit: "mm", fmt: 3,
      extra: (v) => ` · s/h ${(v / state.ms_h_mm).toFixed(1)}`,
      hint: "Edge-to-edge spacing. Widen it to uncouple the legs: k_L, k_C and the mode split all go to zero." },
    { key: "ms_h_mm", label: "Height to plane h", min: 0.04, max: 0.4, step: 0.005, val: 0.1, unit: "mm", fmt: 3,
      extra: (v) => ` · ${(v / 0.0254).toFixed(1)} mil` },
    { key: "ms_t_mm", label: "Copper thickness", min: 0.01, max: 0.07, step: 0.001, val: 0.035, unit: "mm", fmt: 3,
      hint: "0.035 mm is 1 oz; plated outer layers are often thicker" },
    { key: "ms_er", label: "Laminate Dk", min: 2.5, max: 4.8, step: 0.01, val: 3.5, unit: "", fmt: 2 },
    { key: "ms_tand", label: "Laminate tan δ", min: 0, max: 0.02, step: 0.0005, val: 0.002, unit: "", fmt: 4,
      hint: "Scaled by the odd-mode filling factor; 0.002 is a low-loss laminate, about 0.015–0.02 for standard FR-4" },
    { key: "ms_mask_mm", label: "Cover over trace", min: 0, max: 0.2, step: 0.005, val: 0, unit: "mm", fmt: 3,
      hint: "Planar solder mask or embedding dielectric: fills the gap and covers the trace tops by this much. 0 is bare microstrip." },
    { key: "ms_mask_er", label: "Cover Dk", min: 2.5, max: 4.8, step: 0.01, val: 3.8, unit: "", fmt: 2,
      hint: "About 3.3–4 for liquid photoimageable solder mask. Set equal to the laminate for an embedded line." },
  ];
  const DIRECT = [
    { key: "k_geo", label: "Geometric coupling k_L", min: 0, max: 0.3, step: 0.005, val: 0.16, unit: "", fmt: 3,
      extra: () => { const c = derived(); return ` · Ze ${c.ze.toFixed(1)} Ω`; },
      hint: "Lm/Ls, set by wire spacing and shield. In air, capacitive coupling equals it. 0 means uncoupled legs (stripline-like, constant skew)." },
    { key: "inhom", label: "Dielectric inhomogeneity h", min: -0.3, max: 0.3, step: 0.005, val: 0.13, unit: "", fmt: 3,
      extra: () => { const c = derived(); return ` · Δτeo ${c.deo >= 0 ? "+" : "−"}${Math.abs(c.deo).toFixed(1)} ps/m`; },
      hint: "Dk excess seen by the coupling field relative to each leg's own field. 0: uniform fill, equal mode speeds. Positive: even mode faster (dual-extruded twinax). Negative: odd mode faster. The mode split, and so the skew oscillation period 1/(|Δτeo|·L), scales with k_L, h and Dk − 1." },
  ];
  const COUPLING = [
    { key: "pre_skew_ps", label: "Lumped delay on P (left end)", min: -5, max: 5, step: 0.05, val: 0, unit: "ps", fmt: 2,
      hint: "Matched delay line before the cable, as in the paper's Figs. 5–6" },
  ];
  const SECONDARY = [
    { key: "leg_phase_deg", label: "N-leg phase offset", min: 0, max: 180, step: 5, val: 180, unit: "°", fmt: 0,
      hint: "180° moves dielectric from one leg to the other; 0° is in-phase" },
    { key: "dk_imb_pct", label: "Static Dk imbalance", min: 0, max: 3, step: 0.01, val: 0.1, unit: "%", fmt: 2,
      hint: "Constant P/N difference, the distributed skew that coupling redistributes (for PCB: glass-weave position under each trace)" },
    { key: "jitter_pct", label: "Pitch irregularity", min: 0, max: 10, step: 0.1, val: 0, unit: "% rms", fmt: 1,
      hint: "Block-to-block pitch variation, which smears the Bragg nulls" },
    { key: "harm_pct", label: "Profile harmonics", min: 0, max: 100, step: 5, val: 0, unit: "%", fmt: 0,
      hint: "2nd and 3rd harmonic content, which adds nulls at 2f_B and 3f_B" },
    { key: "z_amp_pct", label: "Geometric Z ripple", min: -3, max: 3, step: 0.05, val: 0.5, unit: "% pk", fmt: 2,
      hint: "Positive: a thicker wall raises Z where Dk rises, partly cancelling the Dk-induced Z dip (½·Dk%). Negative: adds to it." },
    { key: "eps_mean", label: "Mean effective Dk", min: 1.3, max: 2.3, step: 0.01, val: 1.65, unit: "", fmt: 2,
      hint: "Odd-mode effective Dk. Set by the field solve in cross-section mode." },
    { key: "loss_db_m_1g", label: "Conductor loss @1 GHz", min: 0.2, max: 1.4, step: 0.01, val: 0.55, unit: "dB/m", fmt: 2,
      hint: "Odd-mode conductor loss, scaling as √f. In cross-section mode it is smooth-copper skin loss from the diameter and spacing." },
    { key: "rise_ps", label: "Stimulus rise time", min: 5, max: 40, step: 1, val: 12, unit: "ps", fmt: 0 },
  ];
  const ALL = [...PRIMARY, ...XSEC, ...MSEC, ...DIRECT, ...COUPLING, ...SECONDARY];
  const state = Object.fromEntries(ALL.map((c) => [c.key, c.val]));
  state.xsec = 1;
  state.xs_coex = 0;
  state.xs_geom = 0;
  state.anim_f0_ghz = 2;
  let lastParams = null, lastXs = null;
  const DERIVED = { eps_mean: "Mean effective Dk", loss_db_m_1g: "Conductor loss @1 GHz" };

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
      inp.addEventListener("input", () => { state[c.key] = parseFloat(inp.value); refreshVals(); if (c.key.startsWith("xs_") || c.key.startsWith("ms_")) drawXs(); schedule(); });
    }
  }
  function showVal(c) {
    const el = document.getElementById("v-" + c.key);
    const wrap = el.closest(".ctl");
    if (DERIVED[c.key]) {
      const on = state.xsec === 1;
      wrap.classList.toggle("derived", on);
      if (on) {
        const v = lastParams ? lastParams[c.key] : null;
        el.textContent = (v == null ? "…" : Number(v).toFixed(c.fmt)) + (c.unit ? " " + c.unit : "") + " · solved";
        if (v != null) document.getElementById("s-" + c.key).value = v;
        return;
      }
      document.getElementById("s-" + c.key).value = state[c.key];
    }
    el.textContent = Number(state[c.key]).toFixed(c.fmt) + (c.unit ? " " + c.unit : "") + (c.extra ? c.extra(state[c.key]) : "");
  }
  function refreshVals() { for (const c of ALL) if (document.getElementById("v-" + c.key)) showVal(c); }
  function setAll(vals) {
    setMode(vals.xsec ?? 0, false);
    setCon(vals.xs_geom ? 2 : (vals.xs_coex ?? 0), false);
    for (const c of ALL) {
      state[c.key] = vals[c.key] ?? c.val;
      document.getElementById("s-" + c.key).value = state[c.key];
    }
    drawXs();
    refreshVals();
    schedule(0);
  }

  // ------------------------------------------------------------ cross-section mode
  function setMode(m, run = true) {
    state.xsec = m;
    for (const b of document.querySelectorAll("#xsMode button")) b.classList.toggle("on", Number(b.dataset.m) === m);
    document.getElementById("coupling-xs").classList.toggle("hidden", m !== 1);
    document.getElementById("coupling-direct").classList.toggle("hidden", m === 1);
    if (m === 1) drawXs();
    applyGeomVis();
    if (run) { refreshVals(); schedule(0); }
  }
  for (const b of document.querySelectorAll("#xsMode button")) b.addEventListener("click", () => setMode(Number(b.dataset.m)));
  function setCon(c, run = true) {
    state.xs_geom = c === 2 ? 1 : 0;
    state.xs_coex = c === 1 ? 1 : 0;
    document.getElementById("xsSliders").classList.toggle("hidden", c === 2);
    document.getElementById("msSliders").classList.toggle("hidden", c !== 2);
    for (const b of document.querySelectorAll("#xsCon button")) b.classList.toggle("on", Number(b.dataset.c) === c);
    drawXs();
    applyGeomVis();
    if (run) { refreshVals(); schedule(0); }
  }
  // controls and views that only describe periodic twinax construction
  const TWX_ONLY = ["pitch_mm", "dk_amp_pct", "leg_phase_deg", "jitter_pct", "harm_pct", "z_amp_pct"];
  function isMs() { return state.xsec === 1 && state.xs_geom === 1; }
  function applyGeomVis() {
    const ms = isMs();
    for (const k of TWX_ONLY) {
      const el = document.getElementById("s-" + k);
      if (el) el.closest(".ctl").classList.toggle("hidden", ms);
    }
    const zm = document.getElementById("c-zm");
    if (zm) zm.closest(".card").classList.toggle("hidden", ms);
  }
  for (const b of document.querySelectorAll("#xsCon button")) b.addEventListener("click", () => setCon(Number(b.dataset.c)));

  function drawMs() {
    const w = state.ms_w_mm, t = state.ms_t_mm, s = state.ms_s_mm, h = state.ms_h_mm, c = state.ms_mask_mm;
    const W = 300, H = 150, padx = 14;
    const spanX = Math.max(2 * w + s, 0.2) * 1.5, spanY = (h + t + c) * 1.9;
    const sc = Math.min((W - 2 * padx) / spanX, (H - 26) / spanY);
    const cx = W / 2, yG = H - 16, X = (v) => cx + v * sc, Y = (v) => yG - v * sc, L = (v) => v * sc;
    const lam = "#3a5a4a", ins = col("--c-n");
    const mono = 'font-family="JetBrains Mono, monospace"';
    const half = Math.min(W / 2 - 6, (s / 2 + w) * sc + 60);
    document.getElementById("xsSvg").innerHTML = `
      <rect x="${cx - half}" y="${Y(h)}" width="${2 * half}" height="${L(h)}" fill="${lam}" fill-opacity=".55"/>
      ${c > 0 ? `<rect x="${cx - half}" y="${Y(h + t + c)}" width="${2 * half}" height="${L(t + c)}" fill="${ins}" fill-opacity=".22" stroke="${ins}" stroke-opacity=".5"/>` : ""}
      <rect x="${cx - half}" y="${yG}" width="${2 * half}" height="4" fill="#c9ced3"/>
      <rect x="${X(-s / 2 - w)}" y="${Y(h + t)}" width="${L(w)}" height="${Math.max(L(t), 1.5)}" fill="#d08a4a"/>
      <rect x="${X(s / 2)}" y="${Y(h + t)}" width="${L(w)}" height="${Math.max(L(t), 1.5)}" fill="#d08a4a"/>
      <text x="${X(-s / 2 - w / 2)}" y="${Y(h + t) - 5}" text-anchor="middle" font-size="11" ${mono} fill="${col("--c-p")}">P</text>
      <text x="${X(s / 2 + w / 2)}" y="${Y(h + t) - 5}" text-anchor="middle" font-size="11" ${mono} fill="${col("--c-n")}">N</text>
      <text x="${cx - half + 6}" y="${Y(h / 2) + 4}" font-size="10" ${mono} fill="#c9ced3">εr ${state.ms_er.toFixed(2)}</text>
      <text x="${cx + half - 6}" y="${Y(h + t + c) - 6}" text-anchor="end" font-size="10" ${mono} fill="#8a96a1">air</text>
      <text x="${cx}" y="${H - 2}" text-anchor="middle" font-size="9" ${mono} fill="#8a96a1">ground plane</text>`;
  }
  function drawXs() {
    if (state.xs_geom === 1) { drawMs(); return; }
    const d = state.xs_d_mm, t = state.xs_t_mm, g = state.xs_gap_mm, s = Math.max(state.xs_s_mm, 1.02 * d);
    const R = d / 2 + t, Rs = R + g, W = 300, H = 150, pad = 14;
    const sc = Math.min((W - 2 * pad) / (s + 2 * Rs), (H - 2 * pad) / (2 * Rs));
    const cx = W / 2, cy = H / 2, X = (v) => cx + v * sc, r = (v) => v * sc;
    const a = s / 2;
    const stadium = `M ${X(-a)} ${cy - r(Rs)} L ${X(a)} ${cy - r(Rs)} A ${r(Rs)} ${r(Rs)} 0 0 1 ${X(a)} ${cy + r(Rs)} L ${X(-a)} ${cy + r(Rs)} A ${r(Rs)} ${r(Rs)} 0 0 1 ${X(-a)} ${cy - r(Rs)} Z`;
    const ins = getComputedStyle(document.documentElement).getPropertyValue("--c-n").trim();
    document.getElementById("xsSvg").innerHTML = `
      <path d="${stadium}" fill="#0d1013" stroke="#c9ced3" stroke-width="2"/>
      ${state.xs_coex === 1
        ? `<path d="M ${X(-a)} ${cy - r(R)} L ${X(a)} ${cy - r(R)} A ${r(R)} ${r(R)} 0 0 1 ${X(a)} ${cy + r(R)} L ${X(-a)} ${cy + r(R)} A ${r(R)} ${r(R)} 0 0 1 ${X(-a)} ${cy - r(R)} Z" fill="${ins}" fill-opacity=".28" stroke="${ins}" stroke-opacity=".7"/>`
        : `<circle cx="${X(-a)}" cy="${cy}" r="${r(R)}" fill="${ins}" fill-opacity=".28" stroke="${ins}" stroke-opacity=".7"/>
      <circle cx="${X(a)}" cy="${cy}" r="${r(R)}" fill="${ins}" fill-opacity=".28" stroke="${ins}" stroke-opacity=".7"/>`}
      <circle cx="${X(-a)}" cy="${cy}" r="${r(d / 2)}" fill="#d08a4a"/>
      <circle cx="${X(a)}" cy="${cy}" r="${r(d / 2)}" fill="#d08a4a"/>
      <text x="${X(-a)}" y="${cy + 4}" text-anchor="middle" font-size="11" font-family="JetBrains Mono, monospace" fill="#0d1013">P</text>
      <text x="${X(a)}" y="${cy + 4}" text-anchor="middle" font-size="11" font-family="JetBrains Mono, monospace" fill="#0d1013">N</text>
      ${state.xs_coex === 1 && g < 0.002 ? "" : `<text x="${cx}" y="${cy - r(Rs) + 12}" text-anchor="middle" font-size="10" font-family="JetBrains Mono, monospace" fill="#8a96a1">air</text>`}`;
  }
  function renderXs(xs) {
    const o = document.getElementById("xsOut");
    if (!xs) { o.innerHTML = ""; return; }
    const row = (k, v) => `<div><span>${k}</span><b>${v}</b></div>`;
    o.innerHTML = [
      row("Zdiff", xs.zdiff.toFixed(1) + " Ω"), row("Zcm", xs.zcm.toFixed(1) + " Ω"),
      row("εeff odd", xs.eps_o.toFixed(3)), row("εeff even", xs.eps_e.toFixed(3)),
      row("k_L", xs.k_l.toFixed(3)), row("k_C", xs.k_c.toFixed(3)),
      row("h", (xs.inhom >= 0 ? "+" : "") + xs.inhom.toFixed(3)), row("Δτeo", xs.d_eo_ps_m.toFixed(1) + " ps/m"),
      row("loss 1G", xs.loss_db_m_1g.toFixed(2) + " dB/m"), row("grid", (xs.grid_mm * 1000).toFixed(1) + " µm"),
      ...(xs.geom === "microstrip" ? [row("tan δ eff", xs.tan_eff.toFixed(4)), row("fill (odd)", xs.fill_o.toFixed(3))] : []),
    ].join("");
  }
  buildControls(document.getElementById("primary"), PRIMARY, true);
  buildControls(document.getElementById("xsSliders"), XSEC, false);
  buildControls(document.getElementById("msSliders"), MSEC, false);
  buildControls(document.getElementById("coupling-direct"), DIRECT, false);
  buildControls(document.getElementById("coupling"), COUPLING, false);
  buildControls(document.getElementById("secondary"), SECONDARY, false);
  setMode(1, false);
  setCon(0, false);
  refreshVals();

  // microstrip presets: 10 in, static weave-like P/N imbalance, no periodic structure
  const MS = { xsec: 1, xs_geom: 1, length_m: 0.254, dk_amp_pct: 0, z_amp_pct: 0, dk_imb_pct: 1.0, pitch_mm: 6 };
  const PRESETS = [
    { name: "Cross-section: 26 AWG, touching", v: { xsec: 1 } },
    { name: "Direct: eccentric extrusion", v: {} },
    { name: "Paper Fig. 6: 2 ps delay line", v: { dk_amp_pct: 0, z_amp_pct: 0, dk_imb_pct: 0, pre_skew_ps: 2 } },
    { name: "Uncoupled legs (constant skew)", v: { k_geo: 0 } },
    { name: "Coupled, uniform fill (h = 0)", v: { inhom: 0, dk_imb_pct: 0.4, dk_amp_pct: 1.0 } },
    { name: "Static Dk imbalance 0.4%", v: { dk_imb_pct: 0.4, dk_amp_pct: 1.0 } },
    { name: "Pitch jitter 4%", v: { jitter_pct: 4 } },
    { name: "Long pitch + harmonics", v: { pitch_mm: 18, harm_pct: 70, dk_amp_pct: 2, z_amp_pct: -0.5 } },
    { name: "In-phase variation", v: { leg_phase_deg: 0 } },
    { name: "Short pitch (2 mm)", v: { pitch_mm: 2, dk_amp_pct: 3 } },
    { name: "Samtec-like 30 AWG co-extruded, 1 m", v: { xsec: 1, xs_coex: 1, xs_d_mm: 0.255, xs_t_mm: 0.232, xs_s_mm: 0.719, xs_er: 1.7, xs_gap_mm: 0, length_m: 1.0, dk_amp_pct: 0.5 } },
    { name: "Same 30 AWG, individually extruded", v: { xsec: 1, xs_coex: 0, xs_d_mm: 0.255, xs_t_mm: 0.232, xs_s_mm: 0.719, xs_er: 1.7, xs_gap_mm: 0, length_m: 1.0, dk_amp_pct: 0.5 } },
    { name: "Microstrip 100 Ω, tight (s ≈ w), 10 in", v: { ...MS, ms_w_mm: 0.155, ms_s_mm: 0.15 } },
    { name: "Microstrip 100 Ω, loose (s = 2w)", v: { ...MS, ms_w_mm: 0.189, ms_s_mm: 0.4 } },
    { name: "Microstrip 100 Ω, uncoupled (s = 1.5 mm)", v: { ...MS, ms_w_mm: 0.199, ms_s_mm: 1.5 } },
    { name: "Tight microstrip + 20 µm solder mask", v: { ...MS, ms_w_mm: 0.11, ms_s_mm: 0.15, ms_mask_mm: 0.02 } },
    { name: "Tight, embedded 150 µm (cover Dk = laminate)", v: { ...MS, ms_w_mm: 0.088, ms_s_mm: 0.15, ms_mask_mm: 0.15, ms_mask_er: 3.5 } },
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
      const placed = [[], []];                    // label boxes per text line
      const fits = (line, x0, x1) => x0 >= a.left - 2 && x1 <= a.right + 2 && placed[line].every(([p0, p1]) => x1 + 6 < p0 || x0 > p1 + 6);
      const vis = marks.filter((m) => m.x != null && m.x >= x.min && m.x <= x.max)
        .map((m) => ({ ...m, px: x.getPixelForValue(m.x) })).sort((u, v) => u.px - v.px);
      for (const m of vis) {
        ctx.strokeStyle = m.color; ctx.globalAlpha = 0.6; ctx.setLineDash([3, 4]); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(m.px, a.top - 4); ctx.lineTo(m.px, a.bottom); ctx.stroke();
        ctx.globalAlpha = 1; ctx.setLineDash([]);
      }
      // greedy: lower line first (nearest its marker), right then left of the line; skip if nothing fits
      const order = [...vis].sort((u, v) => (u.row || 0) % 2 - (v.row || 0) % 2 || u.px - v.px);
      for (const m of order) {
        const tw = ctx.measureText(m.label).width;
        const pref = (m.row || 0) % 2 === 1 ? ["L", "R"] : ["R", "L"];
        let done = false;
        for (const line of [1, 0]) {
          for (const side of pref) {
            const lx = side === "R" ? m.px + 4 : m.px - 4 - tw;
            if (!fits(line, lx, lx + tw)) continue;
            placed[line].push([lx, lx + tw]);
            const ly = a.top - 19 + line * 14;
            ctx.fillStyle = m.color; ctx.fillText(m.label, lx, ly);
            done = true; break;
          }
          if (done) break;
        }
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
      { label: "Uniform line", color: C.ref, dash: true }, { label: "SCD21 (mode conv.)", color: C.mc, width: 1.2 }] }),
    cf: makeChart("c-cf", "lg-cf", { xMin: 0, xMax: 50, xTitle: "Frequency (GHz)", yTitle: "dB", tipFmt: 2, series: [
      { label: "S21 P through", color: C.p, width: 1.4 }, { label: "S41 FEXT (N far end)", color: C.se, width: 1.3 },
      { label: "S31 NEXT (N near end)", color: C.acc, width: 1 }, { label: "S11 P return", color: C.ref, width: 1, dash: true }] }),
    ct: makeChart("c-ct", "lg-ct", { xMin: -0.05, xTitle: "Time after launch (ns)", yTitle: "% of step", y2Title: "P through (%)", tipFmt: 3, series: [
      { label: "NEXT, N near end", color: C.acc, width: 1.5 }, { label: "FEXT, N far end", color: C.se, width: 1.5 },
      { label: "K_b = (k_L + k_C)/4 estimate", color: C.acc, width: 1, dash: true },
      { label: "P far end (right axis)", color: C.ref, width: 1, dash: true, axis: "y2" }] }),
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
    if (window.PhaseAnim && r.anim) window.PhaseAnim.update(r);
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

    // single-ended coupling, frequency domain
    const cf = charts.cf;
    cf.data.datasets[0].data = xy(f, r.il_p);
    cf.data.datasets[1].data = xy(f, r.fext_pn);
    cf.data.datasets[2].data = xy(f, r.s31);
    cf.data.datasets[3].data = xy(f, r.s11);
    const cfAll = [...r.il_p, ...r.fext_pn, ...r.s31];
    cf.options.scales.y.min = Math.max(-70, Math.floor(pct(cfAll, 0.01) / 10) * 10);
    cf.options.scales.y.max = 0;
    cf.options.plugins.vmarks.marks = [...beatMarks, ...braggMarks];

    // crosstalk step response
    const ct = charts.ct, tau = S.delay_ns;
    ct.data.datasets[0].data = xy(r.tc_ns, r.next_t);
    ct.data.datasets[1].data = xy(r.tc_ns, r.fext_t);
    ct.data.datasets[2].data = [{ x: 0, y: S.kb_est_pct }, { x: 2 * tau, y: S.kb_est_pct }];
    ct.data.datasets[3].data = xy(r.tc_ns, r.thru_t);
    ct.options.scales.x.max = r.tc_ns[r.tc_ns.length - 1];
    const ctAll = [...r.next_t, ...r.fext_t, S.kb_est_pct, 0];
    const cl = Math.min(...ctAll), chh = Math.max(...ctAll), cpd = Math.max(0.2, (chh - cl) * 0.1);
    ct.options.scales.y.min = cl - cpd; ct.options.scales.y.max = chh + cpd;
    ct.options.scales.y2.min = -5; ct.options.scales.y2.max = 105;
    ct.options.plugins.vmarks.marks = [{ x: tau, color: C.ref, label: `τ ${tau.toFixed(2)} ns` }, { x: 2 * tau, color: C.ref, label: "2τ", row: 1 }];
    document.getElementById("ct-tag").textContent =
      `NEXT ${fx(S.next_pk_pct, 2)}% (K_b ${fx(S.kb_est_pct, 2)}%) · FEXT ${fx(S.fext_pk_pct, 1)}% · |Δτeo|·L ${fx(S.fext_width_ps, 1)} ps`;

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
    lastParams = r.params; lastXs = S.xsec;
    renderXs(state.xsec === 1 ? S.xsec : null);
    refreshVals();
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
      isMs()
        ? kpi("Crosstalk NEXT / FEXT", `${fx(S.next_pk_pct, 1)} / ${fx(S.fext_pk_pct, 1)}`, "%", `K_b est ${fx(S.kb_est_pct, 2)}% · τ ${fx(S.delay_ns, 2)} ns`)
        : kpi("Bragg null f_B", fx(S.f_bragg_ghz, 2), "GHz", `${S.n_periods} periods · τ ${fx(S.delay_ns, 2)} ns`),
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
  // ------------------------------------------------------------ tabs
  window.TwinaxApp = { setParam(k, v) { state[k] = v; schedule(); } };
  const tabs = document.querySelectorAll(".tabs button");
  tabs.forEach((b) => b.addEventListener("click", () => {
    tabs.forEach((x) => { const on = x === b; x.classList.toggle("on", on); x.setAttribute("aria-selected", on); document.getElementById(x.dataset.tab).classList.toggle("hidden", !on); });
    if (window.PhaseAnim) window.PhaseAnim.show(b.dataset.tab === "tab-anim");
  }));

  detect();
})();
