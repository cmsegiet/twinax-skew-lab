/* Twinax Skew Lab — "Phase animation" tab.
   Animates the engine's r.anim output (twinax_sim._anim): odd harmonics of a
   square wave launched differentially, one at a time. For each harmonic a
   wavefront walks the cable revealing the far-end P and -N phasors of the
   first z metres; when it reaches z = L the harmonic is added to the far-end
   edge. No physics here: every number comes from twinax_sim.py. */
(() => {
  const CSS = getComputedStyle(document.documentElement);
  const col = (v) => CSS.getPropertyValue(v).trim();
  const C = { p: col("--c-p"), n: col("--c-n"), d: col("--c-se"), ref: col("--c-ref"), mc: col("--c-mc"), acc: col("--accent"),
    text: col("--text"), muted: col("--muted"), faint: col("--faint"), grid: "#20272e", line: col("--line-2") };
  const FONT = col("--font-body") || "sans-serif", MONO = col("--font-mono") || "monospace";
  const rgba = (hex, a) => { const n = parseInt(hex.replace("#", ""), 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`; };
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const $ = (id) => document.getElementById(id);
  const cv = { A: $("an-cable"), B: $("an-freq"), C: $("an-time") }, cx = {}, dim = {};
  const S = { k: 0, u: 0, mode: "travel", hold: 0, play: !reduced, th: 0, unc: true, visible: false };
  let R = null, A = null, raf = 0, lastSkew = null, lt = 0;

  function fit() {
    const d = window.devicePixelRatio || 1;
    for (const key in cv) {
      const r = cv[key].getBoundingClientRect();
      if (!r.width) continue;
      cv[key].width = Math.round(r.width * d); cv[key].height = Math.round(r.height * d);
      cx[key] = cv[key].getContext("2d"); cx[key].setTransform(d, 0, 0, d, 0, 0);
      dim[key] = { w: r.width, h: r.height };
    }
  }
  function txt(c, s, x, y, color, align = "left", size = 11, mono = false) {
    c.fillStyle = color; c.textAlign = align; c.font = `${size}px ${mono ? MONO : FONT}`; c.fillText(s, x, y);
  }
  function line(c, pts, color, lw = 1.5, dash = []) {
    if (pts.length < 2) return;
    c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
    c.strokeStyle = color; c.lineWidth = lw; c.setLineDash(dash); c.stroke(); c.setLineDash([]);
  }
  // linear interpolation of a per-station array at fractional position zf (0..1)
  function at(arr, zf) {
    const z = A.z_m, L = z[z.length - 1], x = zf * L;
    if (x <= z[0]) return arr[0];
    for (let j = 1; j < z.length; j++) if (x <= z[j]) { const t = (x - z[j - 1]) / (z[j] - z[j - 1] || 1); return arr[j - 1] + t * (arr[j] - arr[j - 1]); }
    return arr[arr.length - 1];
  }
  const nH = () => (A ? A.k.length : 0);
  const ki = () => Math.min(S.k, nH() - 1);
  const D2R = Math.PI / 180;

  // ------------------------------------------------------------ cable + phase accumulation
  function drawCable() {
    const c = cx.A; if (!c) return;
    const { w, h } = dim.A; c.clearRect(0, 0, w, h);
    const i = ki(), L = 38, R0 = w - 16, X = (z) => L + z * (R0 - L), u = S.u;
    const yP = 24, yN = 46;
    c.strokeStyle = C.line; c.lineWidth = 1; c.beginPath(); c.roundRect(L - 8, 10, R0 - L + 16, 50, 25); c.stroke();
    txt(c, "P", L - 20, yP + 4, C.p, "center", 12); txt(c, "N", L - 20, yN + 4, C.n, "center", 12);
    line(c, [[X(0), yP], [X(1), yP]], rgba(C.p, 0.2), 1); line(c, [[X(0), yN], [X(1), yN]], rgba(C.n, 0.2), 1);
    // schematic carrier: 10 visual cycles, each leg shifted by its engine phase deviation
    const nc = 10, N = 260, pp = [], pn = [];
    for (let s = 0; s <= N; s++) {
      const z = s / N; if (z > u + 1e-9) break;
      const ph = 2 * Math.PI * nc * z - S.th;
      pp.push([X(z), yP - 7 * Math.min(1.2, at(A.amp_p[i], z)) * Math.sin(ph + at(A.ph_p_deg[i], z) * D2R)]);
      pn.push([X(z), yN + 7 * Math.min(1.2, at(A.amp_n[i], z)) * Math.sin(ph + at(A.ph_n_deg[i], z) * D2R)]);
    }
    line(c, pp, C.p, 1.6); line(c, pn, C.n, 1.6);
    // phasor dials at 7 stations
    const st = 6, yc = 92, r = Math.max(8, Math.min(16, (R0 - L) / st / 2 - 4));
    for (let s = 0; s <= st; s++) {
      const z = s / st, x = X(z), on = z <= u + 1e-6;
      c.beginPath(); c.arc(x, yc, r, 0, 2 * Math.PI); c.strokeStyle = on ? C.faint : rgba("#5d6872", 0.35); c.lineWidth = 0.8; c.stroke();
      if (!on) continue;
      for (const [amp, ph, color] of [[A.amp_p[i], A.ph_p_deg[i], C.p], [A.amp_n[i], A.ph_n_deg[i], C.n]]) {
        const a = at(ph, z) * D2R - S.th + Math.PI / 2, l = r * 0.9 * Math.min(1.2, at(amp, z));
        const ex = x + l * Math.cos(a), ey = yc - l * Math.sin(a);
        c.beginPath(); c.moveTo(x, yc); c.lineTo(ex, ey); c.strokeStyle = color; c.lineWidth = 2; c.lineCap = "round"; c.stroke();
        c.beginPath(); c.arc(ex, ey, 2, 0, 7); c.fillStyle = color; c.fill();
      }
    }
    // P - (-N) phase vs z
    const pt = 132, pb = h - 22, dc = A.dphi_deg[i], du = A.dphi_unc_deg[i];
    let mx = 20; for (const v of dc) mx = Math.max(mx, Math.abs(v)); if (S.unc) for (const v of du) mx = Math.max(mx, Math.abs(v));
    mx = Math.min(720, Math.ceil(mx * 1.1 / 15) * 15);
    const Y = (v) => (pt + pb) / 2 - v / mx * (pb - pt) / 2;
    line(c, [[L, Y(0)], [R0, Y(0)]], C.grid, 1);
    txt(c, `+${mx}°`, L - 6, pt + 4, C.faint, "right", 10, true); txt(c, "0°", L - 6, Y(0) + 3, C.faint, "right", 10, true); txt(c, `−${mx}°`, L - 6, pb, C.faint, "right", 10, true);
    txt(c, `∠P − ∠(−N) vs position · wave at ${A.f_ghz[i].toFixed(2)} GHz`, L, pt - 8, C.muted, "left", 11);
    const zz = A.z_m, Lm = zz[zz.length - 1];
    if (S.unc) line(c, zz.map((z, j) => [X(z / Lm), Y(du[j])]), C.ref, 1.2, [4, 4]);
    const pc = [];
    for (let j = 0; j < zz.length && zz[j] / Lm <= u + 1e-9; j++) pc.push([X(zz[j] / Lm), Y(dc[j])]);
    if (u < 1 && pc.length) pc.push([X(u), Y(at(dc, u))]);
    line(c, pc, C.d, 2.2);
    const xu = X(u);
    c.beginPath(); c.moveTo(xu, 8); c.lineTo(xu, pb); c.strokeStyle = rgba(C.acc, 0.55); c.lineWidth = 1; c.stroke();
    if (pc.length) { const l = pc[pc.length - 1]; c.beginPath(); c.arc(l[0], l[1], 3.5, 0, 7); c.fillStyle = C.d; c.fill(); }
    txt(c, "z = 0", L, h - 6, C.faint, "left", 10, true);
    txt(c, `z = L = ${Lm.toFixed(2)} m`, R0, h - 6, C.faint, "right", 10, true);
    if (w > 640) txt(c, "phasors relative to the uniform odd mode · carrier drawn compressed", (L + R0) / 2, h - 6, C.faint, "center", 10);
  }

  // ------------------------------------------------------------ frequency domain
  function drawFreq() {
    const c = cx.B; if (!c) return;
    const { w, h } = dim.B; c.clearRect(0, 0, w, h);
    const L = 44, R0 = w - 38, T = 12, B = h - 24, fmax = R.params.f_max_ghz, X = (f) => L + f / fmax * (R0 - L);
    const f = R.f_ghz, sk = R.skew21_ps, iso = R.summary.skew_iso_ps;
    const step = Math.max(1, Math.floor(f.length / 600));
    let lo = Math.min(0, iso), hi = Math.max(0, iso);
    for (let j = 0; j < f.length; j += step) { lo = Math.min(lo, sk[j]); hi = Math.max(hi, sk[j]); }
    const pad = Math.max(0.2, (hi - lo) * 0.12); lo -= pad; hi += pad;
    // |SCD21| (linear, right axis 0..cmax, auto-scaled)
    let cmax = 0; for (let j = 0; j < f.length; j += step) cmax = Math.max(cmax, Math.pow(10, R.scd21[j] / 20));
    cmax = cmax > 0 ? Math.min(1, cmax * 1.15) : 1;
    const Y = (v) => B - (v - lo) / (hi - lo) * (B - T), Yc = (v) => B - v / cmax * (B - T);
    c.beginPath(); c.moveTo(X(0), B);
    for (let j = 0; j < f.length; j += step) c.lineTo(X(f[j]), Yc(Math.pow(10, R.scd21[j] / 20)));
    c.lineTo(X(f[f.length - 1]), B); c.closePath(); c.fillStyle = rgba(C.mc, 0.09); c.fill();
    { const cp = []; for (let j = 0; j < f.length; j += step) cp.push([X(f[j]), Yc(Math.pow(10, R.scd21[j] / 20))]); line(c, cp, rgba(C.mc, 0.7), 1); }
    (R.summary.beat_ghz || []).forEach((b, n) => { const x = X(b); line(c, [[x, T], [x, B]], rgba(C.mc, 0.5), 1, [2, 3]); txt(c, n === 0 ? "beat" : `×${n + 1}`, x + 3, T + 8, C.mc, "left", 10, true); });
    line(c, [[L, Y(0)], [R0, Y(0)]], C.grid, 1);
    if (S.unc) line(c, [[L, Y(iso)], [R0, Y(iso)]], C.ref, 1.2, [4, 4]);
    const pts = []; for (let j = 0; j < f.length; j += step) pts.push([X(f[j]), Y(sk[j])]);
    line(c, pts, C.d, 2);
    A.k.forEach((_, j) => {
      const x = X(A.f_ghz[j]), y = Y(A.skew_ps[j]), cur = j === ki();
      c.beginPath(); c.arc(x, y, cur ? 5 : 3, 0, 7);
      if (j < S.k || (cur && S.mode !== "travel")) { c.fillStyle = C.d; c.fill(); }
      else { c.strokeStyle = cur ? C.d : rgba(C.d, 0.4); c.lineWidth = cur ? 1.6 : 1; c.stroke(); }
    });
    txt(c, `${hi.toFixed(1)} ps`, L - 6, T + 4, C.faint, "right", 10, true); txt(c, lo.toFixed(1), L - 6, B, C.faint, "right", 10, true);
    txt(c, cmax.toFixed(cmax < 0.1 ? 3 : 2), R0 + 4, T + 4, C.mc, "left", 10, true); txt(c, "0", R0 + 6, B, C.mc, "left", 10, true);
    txt(c, "0", L, h - 4, C.faint, "left", 10, true); txt(c, `${fmax} GHz`, R0, h - 4, C.faint, "right", 10, true);
  }

  // ------------------------------------------------------------ time domain, built wave by wave
  function drawTime() {
    const c = cx.C; if (!c) return;
    const { w, h } = dim.C; c.clearRect(0, 0, w, h);
    const L = 34, R0 = w - 14, T = 22, B = h - 24, T0 = 1000 / A.f0_ghz, tw = T0 / 4;
    const X = (t) => L + (t + tw) / (2 * tw) * (R0 - L), Y = (v) => (T + B) / 2 - v / 1.35 * (B - T) / 2;
    const inc = S.k + (S.mode !== "travel" ? 1 : 0), last = A.z_m.length - 1, i = ki();
    const N = 400, ts = [], vp = [], vn = [], vi = [], cp = [], cn = [];
    const hk = (j) => ({ k: A.k[j], om: 2 * Math.PI * A.f_ghz[j] * 1e-3, ap: A.amp_p[j][last], pp: A.ph_p_deg[j][last] * D2R, an: A.amp_n[j][last], pn: A.ph_n_deg[j][last] * D2R });
    const hs = []; for (let j = 0; j < Math.min(inc, nH()); j++) hs.push(hk(j));
    const hc = hk(i);
    for (let s = 0; s <= N; s++) {
      const t = -tw + 2 * tw * s / N; let p = 0, n = 0, x = 0;
      for (const q of hs) { const a = 4 / (Math.PI * q.k); p += a * q.ap * Math.sin(q.om * t + q.pp); n += a * q.an * Math.sin(q.om * t + q.pn); x += a * Math.sin(q.om * t); }
      ts.push(t); vp.push(p); vn.push(n); vi.push(x);
      const a = 4 / (Math.PI * hc.k); cp.push(a * hc.ap * Math.sin(hc.om * t + hc.pp)); cn.push(a * hc.an * Math.sin(hc.om * t + hc.pn));
    }
    line(c, [[L, Y(0)], [R0, Y(0)]], C.grid, 1); line(c, [[X(0), T], [X(0), B]], C.grid, 1);
    line(c, ts.map((t, s) => [X(t), Y(cp[s])]), rgba(C.p, 0.4), 1, [3, 3]);
    line(c, ts.map((t, s) => [X(t), Y(cn[s])]), rgba(C.n, 0.4), 1, [3, 3]);
    lastSkew = null;
    if (hs.length) {
      line(c, ts.map((t, s) => [X(t), Y(vi[s])]), rgba("#6e7a85", 0.8), 1);
      line(c, ts.map((t, s) => [X(t), Y(vp[s])]), C.p, 2);
      line(c, ts.map((t, s) => [X(t), Y(vn[s])]), C.n, 2);
      const zc = (v) => { let best = null; for (let s = 1; s <= N; s++) if (v[s - 1] < 0 && v[s] >= 0) { const t = ts[s - 1] + (ts[s] - ts[s - 1]) * (-v[s - 1]) / (v[s] - v[s - 1]); if (best === null || Math.abs(t) < Math.abs(best)) best = t; } return best; };
      const tp = zc(vp), tn = zc(vn);
      if (tp !== null && tn !== null) {
        lastSkew = tp - tn;
        const yb = Y(-0.95);
        line(c, [[X(tn), yb], [X(tp), yb]], C.d, 2);
        for (const t of [tn, tp]) line(c, [[X(t), yb - 5], [X(t), yb + 5]], C.d, 1.5);
        const lab = `${w > 420 ? "zero-crossing skew " : "skew "}${lastSkew >= 0 ? "+" : "−"}${Math.abs(lastSkew).toFixed(2)} ps`;
        txt(c, lab, X(Math.max(tp, tn)) + 8, yb + 4, C.d, "left", 11, true);
      }
    }
    txt(c, `${hs.length}/${nH()} harmonics summed · f0 = ${A.f0_ghz.toFixed(2)} GHz`, L, 14, C.muted, "left", 11);
    txt(c, `−${tw.toFixed(0)} ps`, L, h - 4, C.faint, "left", 10, true); txt(c, `+${tw.toFixed(0)} ps`, R0, h - 4, C.faint, "right", 10, true);
    txt(c, "t − mean odd-mode delay", (L + R0) / 2, h - 4, C.faint, "center", 10);
  }

  function readout() {
    const i = ki(), last = A.z_m.length - 1;
    $("an-ro").innerHTML = `wave <b>${i + 1}/${nH()}</b> · harmonic <b>${A.k[i]}</b> at <b>${A.f_ghz[i].toFixed(2)} GHz</b>` +
      ` · far-end Δφ <b>${A.dphi_deg[i][last].toFixed(1)}°</b> · skew21 <b>${A.skew_ps[i].toFixed(2)} ps</b>` +
      ` · |SCD21| <b>${A.scd[i].toFixed(3)}</b>` + (lastSkew !== null ? ` · edge <b>${lastSkew.toFixed(2)} ps</b>` : "");
  }
  function draw() { if (!A || !S.visible) return; drawCable(); drawFreq(); drawTime(); readout(); }

  function next() {
    if (S.k < nH() - 1) { S.k++; S.u = 0; S.mode = "travel"; } else { S.mode = "end"; S.hold = 2.8; }
  }
  function loop(t) {
    raf = 0;
    if (!S.visible) return;
    const dt = Math.min(0.05, (t - (lt || t)) / 1000); lt = t;
    if (S.play && A) {
      S.th += dt * 2.2;
      if (S.mode === "travel") { S.u += dt / 1.15; if (S.u >= 1) { S.u = 1; S.mode = "hold"; S.hold = 0.45; } }
      else if (S.mode === "hold") { S.hold -= dt; if (S.hold <= 0) next(); }
      else if (S.mode === "end") { S.hold -= dt; if (S.hold <= 0) { S.k = 0; S.u = 0; S.mode = "travel"; } }
    }
    draw();
    if (S.play) raf = requestAnimationFrame(loop);
  }
  const kick = () => { if (!raf && S.visible) { lt = 0; raf = requestAnimationFrame(loop); } };

  const bp = $("an-play");
  const setPlay = (v) => { S.play = v; bp.textContent = v ? "Pause" : "Play"; if (v) kick(); else draw(); };
  bp.onclick = () => setPlay(!S.play);
  $("an-step").onclick = () => {
    setPlay(false);
    if (S.mode === "travel") { S.u = 1; S.mode = "hold"; }
    else { S.k = S.k < nH() - 1 ? S.k + 1 : 0; S.u = 1; S.mode = "hold"; }
    draw();
  };
  $("an-restart").onclick = () => { S.k = 0; S.u = 0; S.mode = "travel"; setPlay(true); };
  $("an-unc").addEventListener("change", (e) => { S.unc = e.target.checked; draw(); });
  const f0 = $("an-f0"), f0v = $("an-f0v");
  f0.addEventListener("input", () => {
    f0v.textContent = `${parseFloat(f0.value).toFixed(2)} GHz`;
    window.TwinaxApp && window.TwinaxApp.setParam("anim_f0_ghz", parseFloat(f0.value));
  });
  f0v.textContent = `${parseFloat(f0.value).toFixed(2)} GHz`;
  new ResizeObserver(() => { fit(); draw(); }).observe($("tab-anim"));
  if (reduced) bp.textContent = "Play";

  window.PhaseAnim = {
    update(r) {
      R = r; A = r.anim;
      if (S.k > nH() - 1) { S.k = nH() - 1; }
      if (reduced && !S.play) { S.k = nH() - 1; S.u = 1; S.mode = "hold"; }
      draw();
    },
    show(v) {
      S.visible = v;
      if (v) { fit(); draw(); if (S.play) kick(); }
    },
  };
})();
