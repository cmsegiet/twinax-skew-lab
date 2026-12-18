"""
twinax_sim.py — Periodic-structure skew simulator for a twinax differential pair.

Model summary
-------------
Each leg (P, N) of the pair is treated as a single-ended, shield-referenced
transmission line whose local permittivity and characteristic impedance vary
periodically along the cable axis z:

    eps_x(z) = eps_mean * (1 + dk_amp * s(2*pi*z/pitch + phi_x)) * (1 +/- dk_imb/2)
    Z_x(z)   = Z0 * sqrt(eps_mean / eps_x(z)) * (1 + z_amp * s(2*pi*z/pitch + phi_x))

    s(theta) = sin(theta) + h2*sin(2*theta) + h3*sin(3*theta)   (normalised)

phi_P = 0, phi_N = leg_phase.  leg_phase = 180 deg models a twist / eccentric
extrusion that moves dielectric from one leg to the other; 0 deg is a common
(in-phase) variation that produces reflections but no skew ripple.

Pitch irregularity is modelled block-wise: the cable is split into M blocks and
each block gets its own pitch, pitch_k = pitch * (1 + jitter * r_k), with r_k a
zero-mean, unit-RMS random sequence (fixed seed, so the result is repeatable).

Each leg is a cascade of ABCD matrices: one period is sliced into SEG_PER_PERIOD
uniform segments, the period matrix is raised to the number of whole periods in
the block by repeated squaring, then blocks and the fractional end-segment are
cascaded.  Loss is causal skin effect, alpha_c*sqrt(f/1GHz)*(1+j), plus
dielectric loss from tan(delta).  Legs are assumed uncoupled, so

    SDD21 = (S21_P + S21_N) / 2      SCD21 = (S21_P - S21_N) / 2

Coupling between the legs (which slightly separates even/odd mode velocities)
is not modelled; this is the usual first-order approximation for intra-pair
skew and mode-conversion studies.
"""

from __future__ import annotations

import json
import math

import numpy as np

C0 = 299_792_458.0  # m/s
SEG_PER_PERIOD = 16
N_BLOCKS_MAX = 24

DEFAULTS = {
    "pitch_mm": 6.0,        # period of the structural variation
    "dk_amp_pct": 1.5,      # peak Dk variation, % of mean
    "length_m": 2.0,        # cable length
    "eps_mean": 1.65,       # mean effective Dk (foamed PE / FEP blend)
    "z_amp_pct": 0.5,       # geometric impedance ripple (wall / diameter), %
    "leg_phase_deg": 180.0, # phase of N-leg variation relative to P-leg
    "jitter_pct": 0.0,      # pitch irregularity, RMS % of pitch
    "harm_pct": 0.0,        # 2nd + 3rd harmonic content of the profile, %
    "dk_imb_pct": 0.0,      # static Dk imbalance between legs, %
    "loss_db_m_1g": 0.55,   # conductor loss per leg at 1 GHz, dB/m
    "tan_d": 0.0004,        # dielectric loss tangent
    "z0": 50.0,             # nominal single-ended impedance (100 ohm diff)
    "f_max_ghz": 50.0,
    "n_freq": 2000,
    "rise_ps": 12.0,        # 10-90 rise time of the stimulus for the step plot
    "seed": 7,
}


# ----------------------------------------------------------------------------
# helpers
# ----------------------------------------------------------------------------
def _profile(theta: np.ndarray, harm: float) -> np.ndarray:
    """Periodic shape normalised to unit peak."""
    s = np.sin(theta) + 0.6 * harm * np.sin(2 * theta) + 0.4 * harm * np.sin(3 * theta)
    # normalise to unit peak so dk_amp stays the true peak deviation
    probe = np.linspace(0, 2 * np.pi, 721)
    pk = np.max(np.abs(np.sin(probe) + 0.6 * harm * np.sin(2 * probe) + 0.4 * harm * np.sin(3 * probe)))
    return s / pk


def _leg_eps(theta: np.ndarray, p: dict, phase: float, imb_sign: float) -> np.ndarray:
    dk = p["dk_amp_pct"] / 100.0
    imb = p["dk_imb_pct"] / 100.0
    s = _profile(theta + phase, p["harm_pct"] / 100.0)
    return p["eps_mean"] * (1.0 + dk * s) * (1.0 + imb_sign * imb / 2.0)


def _leg_z(theta: np.ndarray, eps: np.ndarray, p: dict, phase: float) -> np.ndarray:
    za = p["z_amp_pct"] / 100.0
    s = _profile(theta + phase, p["harm_pct"] / 100.0)
    return p["z0"] * np.sqrt(p["eps_mean"] / eps) * (1.0 + za * s)


def _gamma(f: np.ndarray, eps: float, p: dict) -> np.ndarray:
    """Propagation constant (1/m) for a segment of permittivity eps."""
    np_per_db = 1.0 / 8.685889638
    beta = 2 * np.pi * f * np.sqrt(eps) / C0
    a_c = p["loss_db_m_1g"] * np_per_db * np.sqrt(f / 1e9)  # skin effect
    a_d = np.pi * f * np.sqrt(eps) * p["tan_d"] / C0           # dielectric
    # causal skin effect: equal real and imaginary parts
    return (a_c + a_d) + 1j * (beta + a_c)


def _seg_abcd(f, eps, z, length, p):
    g = _gamma(f, eps, p) * length
    ch, sh = np.cosh(g), np.sinh(g)
    return np.stack([np.stack([ch, z * sh]), np.stack([sh / z, ch])])  # (2,2,F)


def _mm(a, b):
    """Batched 2x2 matmul over trailing frequency axis."""
    return np.einsum("ijf,jkf->ikf", a, b)


def _mpow(m, n: int):
    res = None
    base = m
    while n > 0:
        if n & 1:
            res = base if res is None else _mm(res, base)
        n >>= 1
        if n:
            base = _mm(base, base)
    if res is None:
        eye = np.zeros_like(m)
        eye[0, 0] = eye[1, 1] = 1.0
        return eye
    return res


def _s21(abcd, z0):
    a, b, c, d = abcd[0, 0], abcd[0, 1], abcd[1, 0], abcd[1, 1]
    den = a + b / z0 + c * z0 + d
    return 2.0 / den, (a + b / z0 - c * z0 - d) / den  # S21, S11


def _block_plan(p: dict):
    """Split the cable into blocks of whole periods with jittered pitch."""
    L = p["length_m"]
    pitch = p["pitch_mm"] / 1000.0
    n_tot = int(math.floor(L / pitch + 1e-9))
    n_blocks = max(1, min(N_BLOCKS_MAX, n_tot))
    rng = np.random.default_rng(int(p["seed"]))
    r = rng.standard_normal(n_blocks)
    if n_blocks > 1:
        r = (r - r.mean()) / (r.std() + 1e-12)
    else:
        r[:] = 0.0
    jit = p["jitter_pct"] / 100.0
    counts = np.full(n_blocks, n_tot // n_blocks)
    counts[: n_tot % n_blocks] += 1
    pitches = pitch * (1.0 + jit * r)
    pitches = np.clip(pitches, 0.2 * pitch, None)
    used = float(np.sum(counts * pitches))
    rem = max(0.0, L - used)
    return counts, pitches, rem


# ----------------------------------------------------------------------------
# main entry
# ----------------------------------------------------------------------------
def simulate(params: dict | None = None) -> dict:
    p = dict(DEFAULTS)
    if params:
        p.update({k: float(v) for k, v in params.items() if k in DEFAULTS})
    p["n_freq"] = int(p["n_freq"])

    f = np.linspace(0, p["f_max_ghz"] * 1e9, p["n_freq"] + 1)[1:]  # skip DC
    df = f[1] - f[0]
    counts, pitches, rem = _block_plan(p)
    L = p["length_m"]
    phases = {"P": 0.0, "N": math.radians(p["leg_phase_deg"])}
    imb_sign = {"P": +1.0, "N": -1.0}

    # ---------------- frequency domain: cascade each leg ------------------
    u = (np.arange(SEG_PER_PERIOD) + 0.5) / SEG_PER_PERIOD  # mid-segment sample
    theta_cell = 2 * np.pi * u
    s21, s11 = {}, {}
    for leg in ("P", "N"):
        eps_c = _leg_eps(theta_cell, p, phases[leg], imb_sign[leg])
        z_c = _leg_z(theta_cell, eps_c, p, phases[leg])
        total = None
        for n_k, pk in zip(counts, pitches):
            if n_k == 0:
                continue
            seg = pk / SEG_PER_PERIOD
            cell = None
            for e, z in zip(eps_c, z_c):
                m = _seg_abcd(f, e, z, seg, p)
                cell = m if cell is None else _mm(cell, m)
            blk = _mpow(cell, int(n_k))
            total = blk if total is None else _mm(total, blk)
        if rem > 1e-9:  # fractional last period (sets the residual skew)
            pitch = p["pitch_mm"] / 1000.0
            n_seg = max(1, int(math.ceil(rem / pitch * SEG_PER_PERIOD)))
            seg = rem / n_seg
            th = 2 * np.pi * (np.arange(n_seg) + 0.5) * seg / pitch
            e_r = _leg_eps(th, p, phases[leg], imb_sign[leg])
            z_r = _leg_z(th, e_r, p, phases[leg])
            for e, z in zip(e_r, z_r):
                m = _seg_abcd(f, e, z, seg, p)
                total = m if total is None else _mm(total, m)
        s21[leg], s11[leg] = _s21(total, p["z0"])

    sdd21 = 0.5 * (s21["P"] + s21["N"])
    scd21 = 0.5 * (s21["P"] - s21["N"])
    ref = np.exp(-_gamma(f, p["eps_mean"], p) * L)  # ideal uniform cable
    tau_ref = L * math.sqrt(p["eps_mean"]) / C0

    def phase_dev(h):
        return np.unwrap(np.angle(h / ref))

    ph_p, ph_n, ph_d = phase_dev(s21["P"]), phase_dev(s21["N"]), phase_dev(sdd21)
    # group delay of each leg = ideal delay - d(phase deviation)/d(omega)
    # (ref's skin-effect phase term is shared by every trace, so it cancels in skew)
    dw = 2 * np.pi * df

    def gdev(h):
        # adjacent-sample phase increment of h/ref: immune to unwrap errors
        r = h / ref
        d = -np.angle(r[1:] * np.conj(r[:-1])) / dw
        d = np.concatenate([[d[0]], 0.5 * (d[1:] + d[:-1]), [d[-1]]])
        return tau_ref + d

    gd_p, gd_n = gdev(s21["P"]), gdev(s21["N"])
    skew_f = gd_p - gd_n

    # ---------------- space domain: accumulated skew along z ---------------
    # build the true (jittered) z grid period-by-period at 32 pts/period
    zs, eps_p_z, eps_n_z = [], [], []
    z0 = 0.0
    pitch_nom = p["pitch_mm"] / 1000.0
    for n_k, pk in zip(counts, pitches):
        if n_k == 0:
            continue
        npts = int(n_k) * 32
        loc = (np.arange(npts) + 0.5) / 32.0  # in periods
        zs.append(z0 + loc * pk)
        th = 2 * np.pi * loc
        eps_p_z.append(_leg_eps(th, p, phases["P"], 1.0))
        eps_n_z.append(_leg_eps(th, p, phases["N"], -1.0))
        z0 += n_k * pk
    if rem > 1e-9:
        npts = max(2, int(math.ceil(rem / pitch_nom * 32)))
        loc = (np.arange(npts) + 0.5) / npts * rem
        zs.append(z0 + loc)
        th = 2 * np.pi * loc / pitch_nom
        eps_p_z.append(_leg_eps(th, p, phases["P"], 1.0))
        eps_n_z.append(_leg_eps(th, p, phases["N"], -1.0))
    z = np.concatenate(zs)
    ep, en = np.concatenate(eps_p_z), np.concatenate(eps_n_z)
    dz = np.diff(np.concatenate([[0.0], (z[:-1] + z[1:]) / 2, [L]]))
    skew_z = np.cumsum((np.sqrt(ep) - np.sqrt(en)) / C0 * dz)  # seconds
    skew_out = float(skew_z[-1])

    # ---------------- time domain: step response ---------------------------
    # Gaussian edge: 10-90 rise -> sigma_t = tr/2.563, H(f)=exp(-(2 pi f sigma)^2/2)
    sig = p["rise_ps"] * 1e-12 / 2.563
    g = np.exp(-0.5 * (2 * np.pi * f * sig) ** 2)
    n_fft = 2 * (len(f) + 1)
    t = np.arange(n_fft) / (n_fft * df)

    def step(h):
        spec = np.concatenate([[1.0 + 0j], h * g])  # DC gain ~1 for matched line
        imp = np.fft.irfft(spec, n=n_fft)
        return np.cumsum(imp)

    st_p, st_n, st_d = step(s21["P"]), step(s21["N"]), step(sdd21)
    # window: 120 ps before the ideal delay to 380 ps after
    t0 = tau_ref
    win = (t >= t0 - 120e-12) & (t <= t0 + 380e-12)
    t_win = (t[win] - t0) * 1e12

    def cross50(y):
        y = y[win]
        fin = y[-1] if abs(y[-1]) > 1e-6 else 1.0
        yn = y / fin
        idx = np.where(yn >= 0.5)[0]
        if len(idx) == 0 or idx[0] == 0:
            return None
        i = idx[0]
        x0, x1 = t_win[i - 1], t_win[i]
        y0, y1 = yn[i - 1], yn[i]
        return float(x0 + (0.5 - y0) * (x1 - x0) / (y1 - y0 + 1e-15))

    c_p, c_n = cross50(st_p), cross50(st_n)

    # ---------------- analytic markers -------------------------------------
    f_bragg = C0 / (2 * pitch_nom * math.sqrt(p["eps_mean"]))
    braggs = [n * f_bragg for n in range(1, 12) if n * f_bragg <= f[-1]]
    f_skew_null = 1.0 / (2 * abs(skew_out)) if abs(skew_out) > 1e-15 else None

    il_dd = 20 * np.log10(np.abs(sdd21) + 1e-15)
    il_ref = 20 * np.log10(np.abs(ref) + 1e-15)
    excess = il_dd - il_ref
    i_worst = int(np.argmin(excess))
    mc = 20 * np.log10(np.abs(scd21) + 1e-15)

    # Nyquist reference points
    def at(fg, arr):
        return float(np.interp(fg * 1e9, f, arr))

    # min/max decimation (oscilloscope style) so the ripple never aliases
    n_bins = 1500
    if len(z) > 2 * n_bins:
        edges = np.linspace(0, len(z), n_bins + 1).astype(int)
        zz, ss = [], []
        for a, b in zip(edges[:-1], edges[1:]):
            seg = skew_z[a:b]
            i1, i2 = int(np.argmin(seg)), int(np.argmax(seg))
            for i in sorted((i1, i2)):
                zz.append(z[a + i]); ss.append(seg[i])
        z_plot, s_plot = np.array(zz), np.array(ss)
    else:
        z_plot, s_plot = z, skew_z
    # full-resolution zoom: first 4 periods
    nz = min(len(z), 32 * 4)
    out = {
        "params": p,
        "f_ghz": (f / 1e9).round(5).tolist(),
        "il_p": (20 * np.log10(np.abs(s21["P"]) + 1e-15)).round(4).tolist(),
        "il_n": (20 * np.log10(np.abs(s21["N"]) + 1e-15)).round(4).tolist(),
        "il_dd": il_dd.round(4).tolist(),
        "il_ref": il_ref.round(4).tolist(),
        "rl_p": (20 * np.log10(np.abs(s11["P"]) + 1e-15)).round(3).tolist(),
        "scd21": np.maximum(mc, -120).round(3).tolist(),
        "ph_p_deg": np.degrees(ph_p).round(4).tolist(),
        "ph_n_deg": np.degrees(ph_n).round(4).tolist(),
        "ph_dd_deg": np.degrees(ph_d).round(4).tolist(),
        "ph_pn_deg": np.degrees(ph_p - ph_n).round(4).tolist(),
        "skew_f_ps": (skew_f * 1e12).round(4).tolist(),
        "z_m": z_plot.round(6).tolist(),
        "skew_z_ps": (s_plot * 1e12).round(5).tolist(),
        "zoom_z_mm": (z[:nz] * 1000).round(4).tolist(),
        "zoom_skew_fs": (skew_z[:nz] * 1e15).round(4).tolist(),
        "zoom_eps_p": ep[:nz].round(6).tolist(),
        "zoom_eps_n": en[:nz].round(6).tolist(),
        "t_ps": t_win.round(3).tolist(),
        "step_p": st_p[win].round(5).tolist(),
        "step_n": st_n[win].round(5).tolist(),
        "step_d": st_d[win].round(5).tolist(),
        "summary": {
            "f_bragg_ghz": f_bragg / 1e9,
            "bragg_ghz": [b / 1e9 for b in braggs],
            "f_skew_null_ghz": (f_skew_null / 1e9) if f_skew_null else None,
            "delay_ns": tau_ref * 1e9,
            "skew_out_ps": skew_out * 1e12,
            "skew_ripple_pp_ps": float((skew_z.max() - skew_z.min()) * 1e12),
            "skew_step_ps": (c_p - c_n) if (c_p is not None and c_n is not None) else None,
            "worst_excess_db": float(excess[i_worst]),
            "worst_excess_ghz": float(f[i_worst] / 1e9),
            "mc_peak_db": float(max(mc.max(), -120.0)),
            "mc_peak_ghz": float(f[int(np.argmax(mc))] / 1e9),
            "il_at_26g": at(26.5625, il_dd),
            "skew_f_pp_ps": float(np.subtract(*np.percentile(skew_f, [99.5, 0.5])) * 1e12),
            "skew_f_dc_ps": float(skew_f[0] * 1e12),
            "n_periods": int(np.sum(counts)),
            "remainder_mm": rem * 1000.0,
        },
    }
    return out


def simulate_json(params_json: str) -> str:
    return json.dumps(simulate(json.loads(params_json) if params_json else None))


if __name__ == "__main__":
    import time

    t = time.time()
    r = simulate()
    print(f"{time.time() - t:.3f}s")
    print(json.dumps(r["summary"], indent=2))
