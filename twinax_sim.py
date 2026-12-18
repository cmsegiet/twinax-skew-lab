"""
twinax_sim.py: coupled-line skew simulator for a twinax differential pair.

Model summary
-------------
The pair is a 2-conductor + shield multiconductor transmission line (MTL)
described by 2x2 per-unit-length L and C matrices built from physical inputs:

    k_geo  = Lm/Ls       geometric coupling (spacing, shield).  In air the
                         capacitive coupling equals it, so L*C_air = I/c^2.
    inhom  = h           dielectric inhomogeneity: the Dk excess seen by the
                         coupling (mutual) field relative to the self field,
                         (eps_m - 1) = (1 + h)(eps_s - 1).  h = 0 is a
                         homogeneous fill (even and odd modes equally fast).
    eps_mean             effective Dk of the odd (differential) mode
    z0                   odd-mode impedance (50 ohm -> 100 ohm differential)

    L = Ls [[1, k], [k, 1]],   C = Cs_air [[eps_s, -k eps_m], [-k eps_m, eps_s]]
    k_C = Cm/Cs = k eps_m / eps_s,   eps_odd = (eps_s + k eps_m)/(1 + k),
    eps_even = (eps_s - k eps_m)/(1 - k)

Ze, the mode-velocity split d_eo = tau_even - tau_odd, and the skew beat period
1/(|d_eo| L) are therefore derived, not set.  They vanish together as k -> 0
or as the fill becomes homogeneous (h -> 0 or eps_mean -> 1).  h > 0 (the
coupling field sees more dielectric than the self field) makes the even mode
faster, as reported for dual-extruded twinax (Nozadze et al., arXiv:2511.01787,
Sec. II-A, citing Liu et al. 2023).  The energy launched on one leg then beats
between P and N along the cable, producing the frequency-periodic intra-pair
skew of the paper's Figs. 4b and 6.

Asymmetry and periodic structure are applied leg by leg.  Each leg's
insulation Dk is scaled by (1 + d_x(z)), with
    d_x(z) = (1 + dk_amp s(2 pi z/pitch + phi_x)) (1 +/- dk_imb/2) - 1.
That scales the dielectric excess under the leg by
s_x = (eps_s (1 + d_x) - 1)/(eps_s - 1).  The self term uses eps_s (1 + d_x),
and the mutual term uses 1 + (eps_m - 1)(s_P + s_N)/2.  A Dk ripple therefore
also modulates k_C and the local mode-velocity split when h != 0.  A
geometric Z ripple G = diag(sqrt(1 + z_amp s_x)) scales L -> G L G and
C -> G^-1 C G^-1.

Each period is cut into SEG_PER_PERIOD slices.  Each slice's 4x4 chain matrix
is exp(-A*l), where A = [[0, Z'], [Y', 0]] is written in normalised
(V/sqrt(z0), I*sqrt(z0)) units and evaluated by scaling-and-squaring Taylor.
The period matrix is then raised to the number of periods per block.  Loss is
causal skin effect, R(f)(1+j), on each conductor, plus tan(delta).

An optional single-ended matched delay on the P leg can be placed in front of
the cable (port-1 side).  This reproduces the paper's Fig. 5 experiment.

Outputs include the paper's frequency-domain phase skew in both directions
(Eqs. 2-3), the de-skewed differential IL and the SILD / FOM_SILD metrics
(Eqs. 4-8).
"""

from __future__ import annotations

import json
import math

import numpy as np

C0 = 299_792_458.0
SEG_PER_PERIOD = 16
N_BLOCKS_MAX = 10

DEFAULTS = {
    "pitch_mm": 6.0,
    "dk_amp_pct": 1.5,
    "length_m": 1.5,
    "eps_mean": 1.65,
    "z_amp_pct": 0.5,
    "leg_phase_deg": 180.0,
    "jitter_pct": 0.0,
    "harm_pct": 0.0,
    "dk_imb_pct": 0.1,       # static P/N Dk imbalance, % (distributed skew source)
    "k_geo": 0.16,           # geometric (inductive) coupling Lm/Ls
    "inhom": 0.13,           # dielectric inhomogeneity h; >0 -> even mode faster
    "pre_skew_ps": 0.0,      # SE delay on P in front of the cable, ps
    "loss_db_m_1g": 0.55,
    "tan_d": 0.0004,
    "z0": 50.0,               # port reference impedance (single-ended)
    "z_odd": 50.0,            # odd-mode impedance of the line (direct mode)
    "xsec": 0.0,              # 1: derive coupling, Dk, Zo and loss from the cross-section
    "xs_d_mm": 0.405,         # conductor diameter (26 AWG)
    "xs_t_mm": 0.39,          # insulation wall thickness
    "xs_s_mm": 1.185,         # centre-to-centre spacing (2R = touching)
    "xs_er": 1.9,             # insulation Dk (foamed PE)
    "xs_gap_mm": 0.01,        # air clearance between insulation and foil
    "xs_coex": 0.0,           # 1: co-extruded oval dielectric instead of two round insulations
    "xs_res": 3.0,            # field-solver resolution factor
    "xs_geom": 0.0,           # cross-section family: 0 twinax, 1 edge-coupled microstrip
    "ms_w_mm": 0.15,          # microstrip trace width
    "ms_t_mm": 0.035,         # copper thickness
    "ms_s_mm": 0.15,          # edge-to-edge gap
    "ms_h_mm": 0.10,          # dielectric height to the reference plane
    "ms_er": 3.5,             # laminate Dk
    "ms_mask_mm": 0.0,        # planar cover dielectric above the trace top (fills the gap); 0 = bare
    "ms_mask_er": 3.8,        # cover (solder mask) Dk
    "ms_tand": 0.002,         # laminate loss tangent (scaled by the odd-mode filling factor)
    "f_max_ghz": 50.0,
    "n_freq": 2000,
    "rise_ps": 12.0,
    "baud_gbd": 106.25,      # for FOM_SILD weighting (224G PAM4)
    "seed": 7,
    "anim_f0_ghz": 2.0,      # phase-animation tab: square-wave fundamental
    "anim_stations": 48,     # phase-animation tab: stations along the cable
}


# ----------------------------------------------------------------------------
# structure profile
# ----------------------------------------------------------------------------
def _profile(theta, harm):
    probe = np.linspace(0, 2 * np.pi, 721)
    pk = np.max(np.abs(np.sin(probe) + 0.6 * harm * np.sin(2 * probe) + 0.4 * harm * np.sin(3 * probe)))
    return (np.sin(theta) + 0.6 * harm * np.sin(2 * theta) + 0.4 * harm * np.sin(3 * theta)) / pk


def _leg_delta(theta, p, phase, sign):
    """Fractional Dk change of one leg's insulation."""
    s = _profile(theta + phase, p["harm_pct"] / 100.0)
    return (1.0 + p["dk_amp_pct"] / 100.0 * s) * (1.0 + sign * p["dk_imb_pct"] / 200.0) - 1.0


def _leg_g(theta, p, phase):
    s = _profile(theta + phase, p["harm_pct"] / 100.0)
    return 1.0 + p["z_amp_pct"] / 100.0 * s


def _gamma_odd(f, p):
    """Propagation constant of the ideal uniform odd mode (reference)."""
    a_c = p["loss_db_m_1g"] / 8.685889638 * np.sqrt(f / 1e9)
    a_d = np.pi * f * math.sqrt(p["eps_mean"]) * p["tan_d"] / C0
    return (a_c + a_d) + 1j * (2 * np.pi * f * math.sqrt(p["eps_mean"]) / C0 + a_c)


# ----------------------------------------------------------------------------
# cross-section mode: 2D electrostatic field solve of the twinax cross-section
# ----------------------------------------------------------------------------
# Geometry (all mm): two round conductors of diameter d at x = +/- s/2, each
# in a round insulation of radial thickness t (outer radius R = d/2 + t).  If
# s < 2R the insulations merge.  The foil shield is a stadium wrapped around
# the insulation, offset by an air clearance g: two semicircles of radius
# R + g about the conductor centres joined by flat sides at y = +/-(R + g).
# This leaves air in the valleys between the round insulations and the flat
# foil (and between the insulations if s > 2R).
#
# Method: cell-centred finite volume for div(eps grad phi) = 0 on one quadrant,
# using symmetry: y = 0 is a Neumann plane; x = 0 is Neumann for the even mode
# and Dirichlet (phi = 0) for the odd mode.  Interface eps is supersampled per
# cell and combined harmonically across faces; conductor and shield are
# staircased.  Capacitance comes from the field energy (variational), with and
# without dielectric, giving per-conductor modal Ce, Co, Ce0, Co0 and so
#   Z_m = 1/(c sqrt(C_m C0_m)),  eps_m = C_m / C0_m,  k_L = (Co0 - Ce0)/(Co0 + Ce0).

EPS0 = 8.8541878128e-12
XSEC_KEYS = ("xs_d_mm", "xs_t_mm", "xs_s_mm", "xs_er", "xs_gap_mm", "xs_res", "xs_coex")
_XSEC_CACHE = {}


def _xs_masks(d, t, s, g, h, ss=4, coex=False):
    """Quadrant grid: returns eps fraction (dielectric), conductor and shield masks."""
    R = d / 2 + t
    X, Y = s / 2 + R + g, R + g
    nx, ny = int(math.ceil(X / h)) + 1, int(math.ceil(Y / h)) + 1
    xc = (np.arange(nx) + 0.5) * h
    yc = (np.arange(ny) + 0.5) * h
    cx = s / 2

    def inside_shield(x, y):
        dx = np.maximum(np.abs(x) - cx, 0.0)       # stadium about the two centres
        return dx * dx + y * y <= (R + g) ** 2

    def in_insul(x, y):
        if coex:   # co-extruded: one oval (stadium) of dielectric around both conductors
            dx = np.maximum(np.abs(x) - cx, 0.0)
            return dx * dx + y * y <= R * R
        return ((x - cx) ** 2 + y ** 2 <= R * R) | ((x + cx) ** 2 + y ** 2 <= R * R)

    # supersampled dielectric fill fraction
    o = (np.arange(ss) + 0.5) / ss - 0.5
    fx = (xc[None, :, None, None] + o[None, None, None, :] * h)
    fy = (yc[:, None, None, None] + o[None, None, :, None] * h)
    # fill fraction of the part of each cell that lies inside the shield, so a
    # dielectric that meets the foil (g = 0) leaves no staircase air layer
    ins_sh = inside_shield(fx, fy)
    fill = (in_insul(fx, fy) & ins_sh).mean(axis=(2, 3)) / np.maximum(ins_sh.mean(axis=(2, 3)), 1e-9)
    Xc, Yc = np.meshgrid(xc, yc)
    cond = (Xc - cx) ** 2 + Yc ** 2 <= (d / 2) ** 2
    shield = ~inside_shield(Xc, Yc)
    return fill, cond, shield


def _xs_solve(epsc, cond, shield, odd, tol=1e-6, maxit=8000):
    """Solve one quadrant; returns sum over faces of eps_face * dphi^2."""
    ny, nx = epsc.shape
    fixed = cond | shield
    val = np.where(cond, 1.0, 0.0)
    # face coefficients (harmonic mean); faces to fixed cells keep the free
    # cell's eps (the conductor/shield surface lies on that face)
    def hm(a, b):
        return 2 * a * b / (a + b)
    ex = hm(epsc[:, :-1], epsc[:, 1:])            # between (j,i) and (j,i+1)
    ey = hm(epsc[:-1, :], epsc[1:, :])            # between (j,i) and (j+1,i)
    fa, fb = fixed[:, :-1], fixed[:, 1:]
    ex = np.where(fa & ~fb, epsc[:, 1:], np.where(fb & ~fa, epsc[:, :-1], ex))
    ex = np.where(fa & fb, 0.0, ex)
    fa, fb = fixed[:-1, :], fixed[1:, :]
    ey = np.where(fa & ~fb, epsc[1:, :], np.where(fb & ~fa, epsc[:-1, :], ey))
    ey = np.where(fa & fb, 0.0, ey)
    # x = 0 face: Neumann (even) or Dirichlet 0 at half-cell distance (odd)
    w0 = 2 * epsc[:, 0] if odd else np.zeros(ny)
    # outer boundary of the quadrant box is entirely shield (fixed 0) by
    # construction, and y = 0 is Neumann: no extra faces needed.
    free = ~fixed

    diag = np.zeros_like(epsc)
    diag[:, :-1] += ex; diag[:, 1:] += ex
    diag[:-1, :] += ey; diag[1:, :] += ey
    diag[:, 0] += w0

    def apply(u):
        # A u for the full grid (fixed cells treated as variables, masked later)
        r = diag * u
        r[:, :-1] -= ex * u[:, 1:]; r[:, 1:] -= ex * u[:, :-1]
        r[:-1, :] -= ey * u[1:, :]; r[1:, :] -= ey * u[:-1, :]
        return r

    b = -apply(val)
    b[fixed] = 0.0
    x = np.zeros_like(epsc)
    r = b.copy()
    Minv = np.where(free, 1.0 / np.maximum(diag, 1e-30), 0.0)
    z = Minv * r
    p_ = z.copy()
    rz = float(np.sum(r * z))
    bn = math.sqrt(float(np.sum(b * b))) or 1.0
    for it in range(maxit):
        Ap = apply(p_)
        Ap[fixed] = 0.0
        a = rz / float(np.sum(p_ * Ap))
        x += a * p_
        r -= a * Ap
        if math.sqrt(float(np.sum(r * r))) < tol * bn:
            break
        z = Minv * r
        rz2 = float(np.sum(r * z))
        p_ = z + (rz2 / rz) * p_
        rz = rz2
    phi = np.where(fixed, val, x)
    W = float(np.sum(ex * np.diff(phi, axis=1) ** 2) + np.sum(ey * np.diff(phi, axis=0) ** 2)
              + np.sum(w0 * phi[:, 0] ** 2))
    return W, it + 1, phi


def xsec_solve(d, t, s, er, g=0.0, res=1.0, coex=False):
    """Modal parameters of the cross-section.  Lengths in mm.

    coex=False: individually extruded round insulations (air in the valleys
    under the foil).  coex=True: co-extruded oval, the dielectric is a
    stadium of radius R = d/2 + t about both conductor centres, so with
    g = 0 it fills the shield completely (homogeneous, equal mode speeds).
    """
    coex = bool(coex)
    key = (round(d, 5), round(t, 5), round(s, 5), round(er, 5), round(g, 5), round(res, 3), coex)
    if key in _XSEC_CACHE:
        return _XSEC_CACHE[key]
    s = max(s, d * 1.02)
    R = d / 2 + t
    h = min(d / 2, t) / (12.0 * res)              # >= 12 cells across the radius and the wall
    h = max(h, (s / 2 + R + g) / 240.0)           # cap the grid (about 240 x 120 cells)
    fill, cond, shield = _xs_masks(d, t, s, g, h, coex=coex)
    eps_d = 1.0 + (er - 1.0) * fill
    eps_a = np.ones_like(fill)
    out = {}
    its = 0
    for name, odd in (("e", False), ("o", True)):
        Wd, n1, phi = _xs_solve(eps_d, cond, shield, odd)
        Wa, n2, _ = _xs_solve(eps_a, cond, shield, odd)
        its += n1 + n2
        # full-section energy = 4 quadrants; U = 1/2 eps0 sum -> per-conductor C = U
        out["C" + name] = 2 * EPS0 * Wd
        out["C0" + name] = 2 * EPS0 * Wa
        if odd:
            out["phi_o"] = phi
    res_d = _modal(out["Ce"], out["Co"], out["C0e"], out["C0o"])
    res_d.update(grid_mm=h, cells=int(fill.size), iters=its,
                 fill_frac=float(np.mean(fill[~(cond | shield)])), coex=coex, geom="twinax")
    _XSEC_CACHE[key] = res_d
    return res_d


def _modal(Ce, Co, Ce0, Co0):
    """Modal Z, Dk, k_L, k_C and inhomogeneity h from the four capacitances."""
    eps_e, eps_o = Ce / Ce0, Co / Co0
    ze = 1.0 / (C0 * math.sqrt(Ce * Ce0))
    zo = 1.0 / (C0 * math.sqrt(Co * Co0))
    k_l = (Co0 - Ce0) / (Co0 + Ce0)
    k_c = (Co - Ce) / (Co + Ce)
    eps_s = eps_o * (1 + k_l) / (1 + k_c)
    eps_m = k_c * eps_s / k_l if k_l > 1e-9 else eps_s
    h_inh = (eps_m - 1) / (eps_s - 1) - 1 if eps_s > 1 + 1e-9 else 0.0
    return dict(ze=ze, zo=zo, zdiff=2 * zo, zcm=ze / 2, eps_e=eps_e, eps_o=eps_o, k_l=k_l, k_c=k_c,
                inhom=h_inh, d_eo_ps_m=(math.sqrt(eps_e) - math.sqrt(eps_o)) / C0 * 1e12)


# ----------------------------------------------------------------------------
# microstrip cross-section: edge-coupled pair over a ground plane
# ----------------------------------------------------------------------------
# Geometry (mm): traces of width w and thickness t on a laminate of height H
# and Dk er, edge gap s, air above.  Optional planar cover (solder mask or
# embedding) of Dk em fills the gap and covers the trace tops by c.  Half
# domain x >= 0 (x = 0 Neumann for even, Dirichlet for odd), ground plane at
# y = 0, closed far walls 60 H + 12 w + 6 s away (graded grid, cheap).  The rectilinear grid is
# graded so every trace edge and layer boundary lies on a grid line; each
# cell holds one material, so the interfaces are exact.  Conductor loss uses
# the vacuum surface charge, which is proportional to the surface current of
# the TEM mode: R = Rs * sum_metal (sigma/Q)^2 dl, traces plus ground.
MS_KEYS = ("ms_w_mm", "ms_t_mm", "ms_s_mm", "ms_h_mm", "ms_er", "ms_mask_mm", "ms_mask_er", "xs_res")


def _grade(breaks, fine, hf, hm, g=1.2):
    """Node coordinates through the breakpoints; small cells next to 'fine' points."""
    nodes = [breaks[0]]
    for a, b, fa, fb in zip(breaks[:-1], breaks[1:], fine[:-1], fine[1:]):
        Lg = b - a
        if Lg <= 0:
            continue
        hl, hr = (hf if fa else hm), (hf if fb else hm)
        left, right, tot = [], [], 0.0
        while tot < Lg - 1e-12:
            if hl <= hr:
                left.append(hl); tot += hl; hl = min(hl * g, hm)
            else:
                right.append(hr); tot += hr; hr = min(hr * g, hm)
        sz = np.array(left + right[::-1]) * (Lg / tot)
        nodes.extend((a + np.cumsum(sz)).tolist())
    nodes[-1] = breaks[-1]
    return np.array(nodes)


def _ms_solve(xn, yn, epsc, cond, odd, tol=1e-7, maxit=20000):
    """Finite volume on a rectilinear grid; returns W, phi and metal face fluxes."""
    dx, dy = np.diff(xn), np.diff(yn)
    ny, nx = epsc.shape
    DX, DY = np.meshgrid(dx, dy)
    rx = DX / (2 * epsc)                     # half-cell resistance along x
    ry = DY / (2 * epsc)
    ex = DY[:, :-1] / (rx[:, :-1] + rx[:, 1:])
    ey = DX[:-1, :] / (ry[:-1, :] + ry[1:, :])
    fa, fb = cond[:, :-1], cond[:, 1:]
    ex = np.where(fa & ~fb, DY[:, 1:] / rx[:, 1:], np.where(fb & ~fa, DY[:, :-1] / rx[:, :-1], ex))
    ex = np.where(fa & fb, 0.0, ex)
    fa, fb = cond[:-1, :], cond[1:, :]
    ey = np.where(fa & ~fb, DX[1:, :] / ry[1:, :], np.where(fb & ~fa, DX[:-1, :] / ry[:-1, :], ey))
    ey = np.where(fa & fb, 0.0, ey)
    wl = DY[:, 0] / rx[:, 0] if odd else np.zeros(ny)     # x = 0: symmetry plane
    wr = DY[:, -1] / rx[:, -1]                               # far side wall (0 V)
    wb = DX[0, :] / ry[0, :]                                 # ground plane (0 V)
    wt = DX[-1, :] / ry[-1, :]                               # far top wall (0 V)
    free = ~cond
    diag = np.zeros_like(epsc)
    diag[:, :-1] += ex; diag[:, 1:] += ex
    diag[:-1, :] += ey; diag[1:, :] += ey
    diag[:, 0] += wl; diag[:, -1] += wr; diag[0, :] += wb; diag[-1, :] += wt
    val = np.where(cond, 1.0, 0.0)

    def apply(u):
        r = diag * u
        r[:, :-1] -= ex * u[:, 1:]; r[:, 1:] -= ex * u[:, :-1]
        r[:-1, :] -= ey * u[1:, :]; r[1:, :] -= ey * u[:-1, :]
        return r

    b = -apply(val); b[cond] = 0.0
    x = np.zeros_like(epsc); r = b.copy()
    Minv = np.where(free, 1.0 / np.maximum(diag, 1e-30), 0.0)
    z = Minv * r; p_ = z.copy(); rz = float(np.sum(r * z))
    bn = math.sqrt(float(np.sum(b * b))) or 1.0
    for it in range(maxit):
        Ap = apply(p_); Ap[cond] = 0.0
        a = rz / float(np.sum(p_ * Ap))
        x += a * p_; r -= a * Ap
        if math.sqrt(float(np.sum(r * r))) < tol * bn:
            break
        z = Minv * r; rz2 = float(np.sum(r * z)); p_ = z + (rz2 / rz) * p_; rz = rz2
    phi = np.where(cond, val, x)
    W = float(np.sum(ex * np.diff(phi, axis=1) ** 2) + np.sum(ey * np.diff(phi, axis=0) ** 2)
              + np.sum(wl * phi[:, 0] ** 2) + np.sum(wr * phi[:, -1] ** 2)
              + np.sum(wb * phi[0, :] ** 2) + np.sum(wt * phi[-1, :] ** 2))
    # flux (eps0 units) through metal faces, with face length, for the loss integral
    fx = ex * np.diff(phi, axis=1)          # positive = flux toward +x
    fy = ey * np.diff(phi, axis=0)
    cx_l, cx_r = cond[:, :-1] & ~cond[:, 1:], ~cond[:, :-1] & cond[:, 1:]
    cy_l, cy_r = cond[:-1, :] & ~cond[1:, :], ~cond[:-1, :] & cond[1:, :]
    tr_f = np.concatenate([fx[cx_l], -fx[cx_r], fy[cy_l], -fy[cy_r]])
    tr_l = np.concatenate([DY[:, :-1][cx_l], DY[:, :-1][cx_r], DX[:-1, :][cy_l], DX[:-1, :][cy_r]])
    gnd_f = np.concatenate([wb * phi[0, :], wr * phi[:, -1], wt * phi[-1, :]])
    gnd_l = np.concatenate([DX[0, :], DY[:, -1], DX[-1, :]])
    return W, it + 1, phi, (tr_f, tr_l, gnd_f, gnd_l)


def ms_solve(w, t, s, H, er, c=0.0, em=3.8, res=1.0):
    """Modal parameters of an edge-coupled microstrip pair.  Lengths in mm."""
    key = ("ms",) + tuple(round(v, 6) for v in (w, t, s, H, er, c, em, res))
    if key in _XSEC_CACHE:
        return _XSEC_CACHE[key]
    s = max(s, 0.01)
    hf = min(t, w, s, H) / (4.0 * res)
    hm = max(H, w, s / 4) * 1.5
    margin = 60 * H + 12 * w + 6 * s      # open-region walls: < ~1% effect on k_L at s = 15 h
    xb = [0.0, s / 2, s / 2 + w, s / 2 + w + margin]
    xn = _grade(xb, [False, True, True, False], hf, hm)
    top = H + t + c
    yb = [0.0, H, H + t] + ([top] if c > 1e-9 else []) + [top + margin]
    yfine = [True, True, True] + ([True] if c > 1e-9 else []) + [False]
    yn = _grade(yb, yfine, hf, hm)
    xc, yc = 0.5 * (xn[1:] + xn[:-1]), 0.5 * (yn[1:] + yn[:-1])
    Xc, Yc = np.meshgrid(xc, yc)
    cond = (Xc > s / 2) & (Xc < s / 2 + w) & (Yc > H) & (Yc < H + t)
    eps_d = np.where(Yc < H, er, np.where((Yc < top) & (c > 1e-9), em, 1.0))
    eps_a = np.ones_like(eps_d)
    out, its = {}, 0
    for name, odd in (("e", False), ("o", True)):
        Wd, n1, _, _ = _ms_solve(xn, yn, eps_d, cond, odd)
        Wa, n2, phi_a, fl = _ms_solve(xn, yn, eps_a, cond, odd)
        its += n1 + n2
        out["C" + name] = EPS0 * Wd          # half domain holds one conductor
        out["C0" + name] = EPS0 * Wa
        if odd:
            tr_f, tr_l, gnd_f, gnd_l = fl
            Q = float(np.sum(tr_f))
            # per-conductor loss integral, in 1/m (lengths in mm -> m)
            integ = (np.sum(tr_f ** 2 / tr_l) + np.sum(gnd_f ** 2 / gnd_l)) / (Q * Q) / 1e-3
            out["rint_trace"] = float(np.sum(tr_f ** 2 / tr_l) / (Q * Q) / 1e-3)
            out["rint"] = float(integ)
    res_d = _modal(out["Ce"], out["Co"], out["C0e"], out["C0o"])
    # Wheeler incremental-inductance rule, odd mode: every metal wall recedes by n
    # (traces shrink, gap widens, ground drops), R/Rs = (dL/dn)/mu0.  This is
    # grid-stable to ~1%; the surface-charge sum converges slowly at the corners.
    n = 0.02 * min(t, w)
    L0 = 1.0 / (C0 * C0 * out["C0o"])
    xs2 = _grade([0.0, s / 2 + n, s / 2 + w - n, s / 2 + w + margin], [False, True, True, False], hf, hm)
    yb2 = [0.0, H + 2 * n, H + t]          # ground dropped by n: trace now spans H+2n .. H+t
    yn2 = _grade(yb2 + [top + margin], [True, True, True, False], hf, hm) if c <= 1e-9 else \
        _grade(yb2 + [top + n, top + margin], [True, True, True, True, False], hf, hm)
    xc2, yc2 = 0.5 * (xs2[1:] + xs2[:-1]), 0.5 * (yn2[1:] + yn2[:-1])
    X2, Y2 = np.meshgrid(xc2, yc2)
    cond2 = (X2 > s / 2 + n) & (X2 < s / 2 + w - n) & (Y2 > H + 2 * n) & (Y2 < H + t)
    W2, n3, _, _ = _ms_solve(xs2, yn2, np.ones_like(X2), cond2, True)
    L1 = 1.0 / (C0 * C0 * EPS0 * W2)
    rint = (L1 - L0) / (n * 1e-3) / (4e-7 * math.pi)
    res_d.update(grid_mm=hf, cells=int(eps_d.size), iters=its + n3, coex=False, geom="microstrip",
                 rint=float(rint), rint_charge=out["rint"],
                 fill_o=(er / res_d["eps_o"]) * (res_d["eps_o"] - 1) / (er - 1) if er > 1 else 0.0)
    _XSEC_CACHE[key] = res_d
    return res_d


# ----------------------------------------------------------------------------
# 4x4 chain-matrix machinery (batched over frequency: shape (F,4,4))
# ----------------------------------------------------------------------------
def _coupling(p):
    """Nominal symmetric line from k_geo, inhom, eps_mean (odd mode) and z0."""
    k = min(max(p["k_geo"], 0.0), 0.45)
    h = p["inhom"]
    eo = p["eps_mean"]
    a = (eo - 1.0) * (1.0 + k) / (1.0 + k * (1.0 + h))     # eps_s - 1
    eps_s = 1.0 + a
    eps_m = 1.0 + a * (1.0 + h)
    eps_e = (eps_s - k * eps_m) / (1.0 - k)
    ls = p["z_odd"] / C0 * math.sqrt((eps_s + k * eps_m) / ((1.0 - k) * (1.0 - k * k)))
    cs_air = 1.0 / (C0 * C0 * ls * (1.0 - k * k))
    t_o, t_e = math.sqrt(eo) / C0, math.sqrt(eps_e) / C0
    ze = p["z_odd"] * math.sqrt((1 + k) * (eps_s + k * eps_m) / ((1 - k) * (eps_s - k * eps_m)))
    return dict(k=k, h=h, a=a, eps_s=eps_s, eps_m=eps_m, eps_e=eps_e, ls=ls, cs_air=cs_air,
                t_o=t_o, t_e=t_e, d_eo=t_e - t_o, ze=ze, k_c=k * eps_m / eps_s)


def _local_LC(cp, dP, dN, gP, gN):
    """Per-unit-length L, C for local leg Dk changes dP, dN and Z factors gP, gN."""
    k, a, es = cp["k"], cp["a"], cp["eps_s"]
    eP, eN = es * (1.0 + dP), es * (1.0 + dN)
    if a > 1e-12:
        sP, sN = (eP - 1.0) / a, (eN - 1.0) / a
    else:
        sP = sN = 1.0
    em = 1.0 + (cp["eps_m"] - 1.0) * 0.5 * (sP + sN)
    rg = math.sqrt(gP * gN)
    L = cp["ls"] * np.array([[gP, k * rg], [k * rg, gN]])
    C = cp["cs_air"] * np.array([[eP / gP, -k * em / rg], [-k * em / rg, eN / gN]])
    return L, C


def _expm_batch(M):
    """exp(M) for a stack of 4x4 matrices (scaling and squaring, Taylor-12)."""
    nrm = np.max(np.sum(np.abs(M), axis=-1))
    s = max(0, int(math.ceil(math.log2(max(nrm, 1e-30) / 0.4)))) if nrm > 0.4 else 0
    A = M / (2.0 ** s)
    eye = np.broadcast_to(np.eye(4, dtype=complex), A.shape)
    E = eye.copy()
    term = eye.copy()
    for k in range(1, 13):
        term = term @ A / k
        E = E + term
    for _ in range(s):
        E = E @ E
    return E


def _seg_chain(w, Rf, L, C, length, p):
    """Normalised chain matrix of one uniform MTL slice."""
    z0 = p["z0"]
    F = len(w)
    Zp = 1j * w[:, None, None] * L[None] + (Rf * (1 + 1j))[:, None, None] * np.eye(2)[None]
    Yp = 1j * w[:, None, None] * C[None] * (1 - 1j * p["tan_d"])
    A = np.zeros((F, 4, 4), dtype=complex)
    A[:, :2, 2:] = Zp / z0
    A[:, 2:, :2] = Yp * z0
    return _expm_batch(-A * length)


def _mpow(m, n):
    res, base = None, m
    while n > 0:
        if n & 1:
            res = base if res is None else base @ res
        n >>= 1
        if n:
            base = base @ base
    if res is None:
        return np.broadcast_to(np.eye(4, dtype=complex), m.shape).copy()
    return res


def _chain_to_S(Phi):
    """Normalised chain [v2;i2] = Phi [v1;i1] -> 4-port S in order [L_P, L_N, R_P, R_N]."""
    P11, P12, P21, P22 = Phi[:, :2, :2], Phi[:, :2, 2:], Phi[:, 2:, :2], Phi[:, 2:, 2:]
    F = Phi.shape[0]
    I2 = np.broadcast_to(np.eye(2, dtype=complex), (F, 2, 2))
    Mx = np.zeros((F, 4, 4), dtype=complex)
    Nx = np.zeros((F, 4, 4), dtype=complex)
    Mx[:, :2, :2] = -(P11 - P12); Mx[:, :2, 2:] = I2
    Mx[:, 2:, :2] = -(P21 - P22); Mx[:, 2:, 2:] = I2
    Nx[:, :2, :2] = P11 + P12;    Nx[:, :2, 2:] = -I2
    Nx[:, 2:, :2] = P21 + P22;    Nx[:, 2:, 2:] = I2
    return np.linalg.solve(Mx, Nx)


def _deskew_track(w, S21, S23, S41, S43, S12, S14, S32, S34):
    """Solve paper Eq. (6) for the P-port phase corrections (left, right).

    The system has several roots at high frequency; the physical one is
    followed by continuation from DC (2-D Newton, previous root scaled by
    w as a delay-like initial guess)."""
    import cmath
    n = len(w)
    thL = np.zeros(n)
    thR = np.zeros(n)
    resid = np.zeros(n)
    a = [x.tolist() for x in (S21, S23, S41, S43, S12, S14, S32, S34)]

    def res(k, x, y):
        eL, eR = cmath.exp(1j * x), cmath.exp(1j * y)
        r1 = cmath.phase((a[0][k] * eL * eR - a[1][k] * eR) / (a[3][k] - a[2][k] * eL))
        r2 = cmath.phase((a[4][k] * eL * eR - a[5][k] * eL) / (a[7][k] - a[6][k] * eR))
        return r1, r2

    def sdd0(k, x, y):
        eL, eR = cmath.exp(1j * x), cmath.exp(1j * y)
        return abs(0.5 * (a[0][k] * eL * eR - a[1][k] * eR - a[2][k] * eL + a[3][k])) + 1e-15

    def solve(k, x, y, px, py, mu_rel=1e-2, iters=60):
        # Regularised Gauss-Newton on |r|^2 + mu*|theta|^2. For a nearly
        # symmetric pair only thL - thR is well determined; the common shift
        # lies along a shallow valley of near-roots, and the Tikhonov term
        # picks the smallest-delay point on it. For a lumped delay line this
        # recovers (tau, 0) to ~0.01 dB; mu is relative to the Jacobian scale.
        r1, r2 = res(k, x, y)
        for _ in range(iters):
            h = 1e-6
            a1, a2 = res(k, x + h, y)
            b1, b2 = res(k, x, y + h)
            j11, j21 = (a1 - r1) / h, (a2 - r2) / h
            j12, j22 = (b1 - r1) / h, (b2 - r2) / h
            t11 = j11 * j11 + j21 * j21
            t22 = j12 * j12 + j22 * j22
            mu = mu_rel * (t11 + t22) + 1e-18
            g11, g22, g12 = t11 + mu, t22 + mu, j11 * j12 + j21 * j22
            q1 = j11 * r1 + j21 * r2 + mu * (x - px)
            q2 = j12 * r1 + j22 * r2 + mu * (y - py)
            det = g11 * g22 - g12 * g12
            dx = (g22 * q1 - g12 * q2) / det
            dy = (-g12 * q1 + g11 * q2) / det
            m = max(abs(dx), abs(dy))
            if m > 0.3:
                dx, dy = dx * 0.3 / m, dy * 0.3 / m
            x, y = x - dx, y - dy
            r1, r2 = res(k, x, y)
            if m < 1e-10:
                break
        return x, y, r1 * r1 + r2 * r2, mu

    # Same objective for every candidate; hysteresis keeps the continued
    # branch unless the fresh zero-start solution is clearly better, which
    # stops flip-flopping between two near-equal minima.
    for k in range(n):
        x, y, e, mu = solve(k, 0.0, 0.0, 0.0, 0.0)
        best = (e + mu * (x * x + y * y), x, y, e)
        if k > 0 and w[k - 1] > 0:
            sc = w[k] / w[k - 1]
            cx, cy, ce, cmu = solve(k, thL[k - 1] * sc, thR[k - 1] * sc, 0.0, 0.0)
            cc = ce + cmu * (cx * cx + cy * cy)
            if cc < 1.5 * best[0] + 1e-14:
                best = (cc, cx, cy, ce)
        thL[k], thR[k] = best[1], best[2]
        # ambiguity flag: competing de-skew solutions give different |S'dd21|
        sel = sdd0(k, best[1], best[2])
        alts = [sdd0(k, x, y)]
        if k > 0 and w[k - 1] > 0:
            alts.append(sdd0(k, cx, cy))
        resid[k] = max(abs(20 * math.log10(sel / v)) for v in alts)
    return thL, thR, resid


def _block_plan(p):
    L, pitch = p["length_m"], p["pitch_mm"] / 1000.0
    n_tot = int(math.floor(L / pitch + 1e-9))
    jit = p["jitter_pct"] / 100.0
    n_blocks = 1 if jit == 0 else max(1, min(N_BLOCKS_MAX, n_tot))
    rng = np.random.default_rng(int(p["seed"]))
    r = rng.standard_normal(n_blocks)
    r = (r - r.mean()) / (r.std() + 1e-12) if n_blocks > 1 else np.zeros(1)
    counts = np.full(n_blocks, n_tot // n_blocks)
    counts[: n_tot % n_blocks] += 1
    pitches = np.clip(pitch * (1.0 + jit * r), 0.2 * pitch, None)
    rem = max(0.0, L - float(np.sum(counts * pitches)))
    return counts, pitches, rem


def _cascade_parts(w, Rf, p, cp, counts, pitches, rem):
    """Per-block period cells and the trailing partial-period chain.

    Returns ([(cell, n_periods, pitch), ...], tail) where cell is the chain
    matrix of one period (SEG_PER_PERIOD slices) and tail covers the remainder
    (or None). The full cable is tail @ cell_K^n_K @ ... @ cell_1^n_1."""
    phP, phN = 0.0, math.radians(p["leg_phase_deg"])
    pitch_nom = p["pitch_mm"] / 1000.0

    def slice_LC(theta):
        return _local_LC(cp, _leg_delta(theta, p, phP, +1), _leg_delta(theta, p, phN, -1),
                         _leg_g(theta, p, phP), _leg_g(theta, p, phN))

    blocks = []
    u = (np.arange(SEG_PER_PERIOD) + 0.5) / SEG_PER_PERIOD
    for n_k, pk in zip(counts, pitches):
        if n_k == 0:
            continue
        cell = None
        for th in 2 * np.pi * u:
            Ls, Cs = slice_LC(th)
            m = _seg_chain(w, Rf, Ls, Cs, pk / SEG_PER_PERIOD, p)
            cell = m if cell is None else m @ cell
        blocks.append((cell, int(n_k), float(pk)))
    tail = None
    if rem > 1e-9:
        n_seg = max(1, int(math.ceil(rem / pitch_nom * SEG_PER_PERIOD)))
        seg = rem / n_seg
        for th in 2 * np.pi * (np.arange(n_seg) + 0.5) * seg / pitch_nom:
            Ls, Cs = slice_LC(th)
            m = _seg_chain(w, Rf, Ls, Cs, seg, p)
            tail = m if tail is None else m @ tail
    return blocks, tail


def _pre_delay(w, ps):
    """Matched lossless SE delay line on P (identity on N), chain form."""
    th = w * ps * 1e-12
    Dl = np.zeros((len(w), 4, 4), dtype=complex)
    Dl[:, 0, 0] = Dl[:, 2, 2] = np.cos(th)
    Dl[:, 0, 2] = Dl[:, 2, 0] = -1j * np.sin(th)
    Dl[:, 1, 1] = Dl[:, 3, 3] = 1.0
    return Dl


def _station_phasors(w, Rf, p, cp, counts, pitches, rem, n_st):
    """Differential launch, far-end P and -N waves of the first z metres.

    Each station is the cable cut at a whole period (the last one at z = L),
    with the cut end terminated in z0. Returns z (m) and the complex P and -N
    waves, normalised so an ideal lossless line gives magnitude 1."""
    blocks, tail = _cascade_parts(w, Rf, p, cp, counts, pitches, rem)
    n_tot = sum(n for _, n, _ in blocks)
    targets = sorted(set(int(round(i * n_tot / max(1, n_st - (1 if tail is not None else 0))))
                         for i in range(n_st + 1)))
    targets = [t for t in targets if t <= n_tot]
    eye = np.broadcast_to(np.eye(4, dtype=complex), (len(w), 4, 4)).copy()
    total = _pre_delay(w, p["pre_skew_ps"]) if p["pre_skew_ps"] != 0 else eye
    chains, zs = [], []
    done, z, bi, used = 0, 0.0, 0, 0
    for t in targets:
        while done < t:
            cell, n_k, pk = blocks[bi]
            step = min(t - done, n_k - used)
            total = _mpow(cell, step) @ total
            done += step; used += step; z += step * pk
            if used == n_k:
                bi += 1; used = 0
        chains.append(total.copy()); zs.append(z)
    if tail is not None:
        chains.append(tail @ total); zs.append(p["length_m"])
    Pw, Nw = [], []
    for ch in chains:
        S = _chain_to_S(ch)
        S21, S23, S41, S43 = S[:, 2, 0], S[:, 2, 1], S[:, 3, 0], S[:, 3, 1]
        Pw.append(S21 - S23)          # = sqrt(2) * SSD21
        Nw.append(S43 - S41)          # = sqrt(2) * SSD41 (the -N wave)
    return np.array(zs), np.array(Pw).T, np.array(Nw).T


def _anim(p, cp, counts, pitches, rem):
    """Wave-by-wave data for the phase-animation tab: odd harmonics of a
    square wave at anim_f0_ghz, far-end P and -N phasors at stations along
    the cable, for the coupled pair and for the same pair with coupling off."""
    f0 = max(0.25, float(p["anim_f0_ghz"])) * 1e9
    k = np.arange(1, 2 * 25, 2)
    k = k[k * f0 <= p["f_max_ghz"] * 1e9 * (1 + 1e-9)]
    if len(k) == 0:
        k = np.array([1])
    f = k * f0
    w = 2 * np.pi * f
    Rf = 2 * p["z_odd"] * p["loss_db_m_1g"] / 8.685889638 * np.sqrt(f / 1e9)
    n_st = int(p["anim_stations"])
    z, Pw, Nw = _station_phasors(w, Rf, p, cp, counts, pitches, rem, n_st)
    cpu = _coupling(dict(p, k_geo=0.0, inhom=0.0))
    zu, Pu, Nu = _station_phasors(w, Rf, p, cpu, counts, pitches, rem, n_st)
    rot = np.exp(1j * _gamma_odd(f, p).imag[:, None] * z[None, :])   # remove mean odd-mode phase
    Pw, Nw, Pu, Nu = Pw * rot, Nw * rot, Pu * rot, Nu * rot
    unwrap = lambda a: np.unwrap(np.angle(a), axis=1)
    dph = unwrap(Pw / Nw)
    dph_u = unwrap(Pu / Nu)
    r4 = lambda a, n=4: np.round(np.asarray(a, float), n).tolist()
    return {
        "f0_ghz": f0 / 1e9, "k": k.tolist(), "f_ghz": r4(f / 1e9),
        "z_m": r4(z, 6),
        "amp_p": r4(np.abs(Pw)), "ph_p_deg": r4(np.degrees(unwrap(Pw)), 3),
        "amp_n": r4(np.abs(Nw)), "ph_n_deg": r4(np.degrees(unwrap(Nw)), 3),
        "dphi_deg": r4(np.degrees(dph), 3), "dphi_unc_deg": r4(np.degrees(dph_u), 3),
        "skew_ps": r4(-dph[:, -1] / w * 1e12),
        "skew_unc_ps": r4(-dph_u[:, -1] / w * 1e12),
        "scd": r4(np.abs(Pw[:, -1] - Nw[:, -1]) / 2, 5),
    }


# ----------------------------------------------------------------------------
# main entry
# ----------------------------------------------------------------------------
def simulate(params=None):
    p = dict(DEFAULTS)
    if params:
        p.update({k: float(v) for k, v in params.items() if k in DEFAULTS})
    p["n_freq"] = int(p["n_freq"])
    xs = None
    rs1g = math.sqrt(math.pi * 1e9 * 4e-7 * math.pi * 1.72e-8)   # copper surface resistance @ 1 GHz
    if p["xsec"] > 0.5 and p["xs_geom"] > 0.5:
        xs = ms_solve(p["ms_w_mm"], p["ms_t_mm"], p["ms_s_mm"], p["ms_h_mm"], p["ms_er"],
                      p["ms_mask_mm"], p["ms_mask_er"], p["xs_res"])
        p["k_geo"], p["inhom"], p["eps_mean"], p["z_odd"] = xs["k_l"], xs["inhom"], xs["eps_o"], xs["zo"]
        r1g = rs1g * xs["rint"]                      # smooth copper, traces + ground plane
        p["loss_db_m_1g"] = 8.685889638 * r1g / (2.0 * xs["zo"])
        p["tan_d"] = p["ms_tand"] * xs["fill_o"]    # laminate tan(delta) x odd-mode filling factor
        xs = dict(xs, r_1g_ohm_m=r1g, loss_db_m_1g=p["loss_db_m_1g"], tan_eff=p["tan_d"])
        # a straight PCB pair has no extrusion/wrap periodicity: the line is uniform along z
        # (the pitch then only sets the slice length) and only the static P/N imbalance remains
        for k in ("dk_amp_pct", "z_amp_pct", "jitter_pct", "harm_pct"):
            p[k] = 0.0
    elif p["xsec"] > 0.5:
        xs = xsec_solve(p["xs_d_mm"], p["xs_t_mm"], p["xs_s_mm"], p["xs_er"], p["xs_gap_mm"], p["xs_res"],
                         p["xs_coex"] > 0.5)
        p["k_geo"], p["inhom"], p["eps_mean"], p["z_odd"] = xs["k_l"], xs["inhom"], xs["eps_o"], xs["zo"]
        # smooth-copper skin loss, odd mode; two-wire proximity factor, no shield/drain loss
        d_m, s_m = p["xs_d_mm"] * 1e-3, max(p["xs_s_mm"], 1.02 * p["xs_d_mm"]) * 1e-3
        rs = math.sqrt(math.pi * 1e9 * 4e-7 * math.pi * 1.72e-8)
        u = s_m / d_m
        r1g = rs / (math.pi * d_m) * u / math.sqrt(u * u - 1.0)
        p["loss_db_m_1g"] = 8.685889638 * r1g / (2.0 * xs["zo"])
        xs = dict(xs, r_1g_ohm_m=r1g, loss_db_m_1g=p["loss_db_m_1g"])

    f = np.linspace(0, p["f_max_ghz"] * 1e9, p["n_freq"] + 1)[1:]
    df = f[1] - f[0]
    w = 2 * np.pi * f
    L = p["length_m"]
    Rf = 2 * p["z_odd"] * p["loss_db_m_1g"] / 8.685889638 * np.sqrt(f / 1e9)
    cp = _coupling(p)
    phP, phN = 0.0, math.radians(p["leg_phase_deg"])
    pitch_nom = p["pitch_mm"] / 1000.0
    counts, pitches, rem = _block_plan(p)

    blocks, tail = _cascade_parts(w, Rf, p, cp, counts, pitches, rem)
    total = None
    for cell, n_k, _ in blocks:
        blk = _mpow(cell, int(n_k))
        total = blk if total is None else blk @ total
    if tail is not None:
        total = tail if total is None else tail @ total

    # optional matched SE delay on P, in front of the cable (port-1 side)
    if p["pre_skew_ps"] != 0:
        total = total @ _pre_delay(w, p["pre_skew_ps"])

    S = _chain_to_S(total)
    # paper port numbering: P line 1->2, N line 3->4
    iL_P, iL_N, iR_P, iR_N = 0, 1, 2, 3
    S21, S23, S41, S43 = S[:, iR_P, iL_P], S[:, iR_P, iL_N], S[:, iR_N, iL_P], S[:, iR_N, iL_N]
    S12, S14, S32, S34 = S[:, iL_P, iR_P], S[:, iL_P, iR_N], S[:, iL_N, iR_P], S[:, iL_N, iR_N]
    S11 = S[:, iL_P, iL_P]
    S31 = S[:, iL_N, iL_P]          # near-end coupling P -> N (NEXT)
    recip_err = float(np.max(np.abs(S - np.swapaxes(S, 1, 2))))

    sdd21 = 0.5 * (S21 - S23 - S41 + S43)
    sdd12 = 0.5 * (S12 - S14 - S32 + S34)
    scd21 = 0.5 * (S21 - S23 + S41 - S43)
    ref = np.exp(-_gamma_odd(f, p) * L)
    tau_ref = L * math.sqrt(p["eps_mean"]) / C0

    # ---- paper Eqs. (2)-(3): frequency-domain phase skew --------------------
    # sign: positive = P arrives later than N
    ssd21, ssd41 = (S21 - S23) / math.sqrt(2), (S43 - S41) / math.sqrt(2)
    ssd12, ssd32 = (S12 - S14) / math.sqrt(2), (S34 - S32) / math.sqrt(2)
    skew21 = -np.unwrap(np.angle(ssd21 / ssd41)) / w
    skew12 = -np.unwrap(np.angle(ssd12 / ssd32)) / w

    # ---- de-skew (paper Eqs. 4-6) and SILD (Eqs. 7-8) -----------------------
    # phase corrections thL (P, left) and thR (P, right) that zero both skews;
    # signs chosen so the uncoupled case reproduces Eq. (1) exactly.
    thL, thR, ds_res = _deskew_track(w, S21, S23, S41, S43, S12, S14, S32, S34)
    eL, eR = np.exp(1j * thL), np.exp(1j * thR)
    s0dd21 = 0.5 * (S21 * eL * eR - S23 * eR - S41 * eL + S43)
    db = lambda x: 20 * np.log10(np.abs(x) + 1e-15)
    sild = db(sdd21) - db(s0dd21)
    fb = p["baud_gbd"] * 1e9
    fr, ft = 0.75 * fb, 0.2365 * fb
    Wt = np.sinc(f / fb) ** 2 / (1 + (f / fr) ** 8) / (1 + (f / ft) ** 4)
    fom_sild = float(np.sqrt(np.mean(Wt * sild ** 2)))

    def phase_dev(h):
        return np.unwrap(np.angle(h / ref))

    ph_d, ph_p, ph_n = phase_dev(sdd21), phase_dev(ssd21), phase_dev(ssd41)

    # ---- isolated-leg delay difference along z ------------------------------
    zs, ep_l, en_l = [], [], []
    z0c = 0.0
    for n_k, pk in zip(counts, pitches):
        if n_k == 0:
            continue
        loc = (np.arange(int(n_k) * 32) + 0.5) / 32.0
        zs.append(z0c + loc * pk)
        ep_l.append(_leg_delta(2 * np.pi * loc, p, phP, 1.0))
        en_l.append(_leg_delta(2 * np.pi * loc, p, phN, -1.0))
        z0c += n_k * pk
    if rem > 1e-9:
        npts = max(2, int(math.ceil(rem / pitch_nom * 32)))
        loc = (np.arange(npts) + 0.5) / npts * rem
        zs.append(z0c + loc)
        ep_l.append(_leg_delta(2 * np.pi * loc / pitch_nom, p, phP, 1.0))
        en_l.append(_leg_delta(2 * np.pi * loc / pitch_nom, p, phN, -1.0))
    z = np.concatenate(zs)
    # isolated leg = one conductor over the shield with the other removed:
    # tau_x = sqrt(Ls * Cs_air * eps_s (1 + d_x)); shown as local effective Dk
    iso = 1.0 / (1.0 - cp["k"] ** 2)
    ep = cp["eps_s"] * (1.0 + np.concatenate(ep_l)) * iso
    en = cp["eps_s"] * (1.0 + np.concatenate(en_l)) * iso
    dz = np.diff(np.concatenate([[0.0], (z[:-1] + z[1:]) / 2, [L]]))
    skew_z = np.cumsum((np.sqrt(ep) - np.sqrt(en)) / C0 * dz)
    skew_iso = float(skew_z[-1]) + p["pre_skew_ps"] * 1e-12

    n_bins = 1500
    if len(z) > 2 * n_bins:
        edges = np.linspace(0, len(z), n_bins + 1).astype(int)
        zz, ss = [], []
        for a, b in zip(edges[:-1], edges[1:]):
            sg = skew_z[a:b]
            for i in sorted((int(np.argmin(sg)), int(np.argmax(sg)))):
                zz.append(z[a + i]); ss.append(sg[i])
        z_plot, s_plot = np.array(zz), np.array(ss)
    else:
        z_plot, s_plot = z, skew_z
    nz = min(len(z), 32 * 4)

    # ---- time domain: single-ended TDT (P driven alone, N driven alone) -----
    sig = p["rise_ps"] * 1e-12 / 2.563
    g = np.exp(-0.5 * (2 * np.pi * f * sig) ** 2)
    n_fft = 16 * (len(f) + 1)          # zero-padded: 1.25 ps time grid
    t = np.arange(n_fft) / (n_fft * df)

    def step(h, dc):
        return np.cumsum(np.fft.irfft(np.concatenate([[dc], h * g]), n=n_fft))

    st_p, st_n, st_d = step(S21, 1.0), step(S43, 1.0), step(sdd21, 1.0)
    win = (t >= tau_ref - 120e-12) & (t <= tau_ref + 380e-12)
    t_win = (t[win] - tau_ref) * 1e12

    def cross(y, lvl):
        y = y[win]
        yn = y / (y[-1] if abs(y[-1]) > 1e-6 else 1.0)
        idx = np.where(yn >= lvl)[0]
        if len(idx) == 0 or idx[0] == 0:
            return None
        i = idx[0]
        return float(t_win[i - 1] + (lvl - yn[i - 1]) * (t_win[i] - t_win[i - 1]) / (yn[i] - yn[i - 1] + 1e-15))

    # ---- coupling in the time domain: unit step on P (port 1), others matched --
    # NEXT starts at t = 0: pre-delay every response by t0 so the smoothed edge
    # does not wrap around the FFT period, then plot against t - t0
    t0 = 60e-12 + 4 * p["rise_ps"] * 1e-12
    sh = np.exp(-1j * w * t0)
    nx_st, fx_st, th_st = step(S31 * sh, 0.0), step(S41 * sh, 0.0), step(S21 * sh, 1.0)
    t_end = min(2.4 * tau_ref + 0.3e-9, 0.92 * t[-1] - t0)
    cw = (t >= t0 - 50e-12) & (t <= t0 + t_end)
    idx = np.nonzero(cw)[0]
    nb = 1400
    if len(idx) > 2 * nb:
        # keep the extreme sample of each bin so narrow FEXT pulses survive decimation
        edges_c = np.linspace(0, len(idx), nb + 1).astype(int)
        def dec(y):
            out = []
            for a, b in zip(edges_c[:-1], edges_c[1:]):
                seg = y[idx[a:b]]
                out.append(seg[int(np.argmax(np.abs(seg)))])
            return np.array(out)
        tc = t[idx[edges_c[:-1]]] - t0
        nx_c, fx_c, th_c = dec(nx_st), dec(fx_st), th_st[idx[edges_c[:-1]]]
    else:
        tc, nx_c, fx_c, th_c = t[cw] - t0, nx_st[cw], fx_st[cw], th_st[cw]
    pk = lambda y: float(y[int(np.argmax(np.abs(y)))])
    next_pk = pk(nx_st[(t >= t0) & (t <= t0 + 2.0 * tau_ref)])
    fext_pk = pk(fx_st[cw])

    edge = {}
    for lvl in (0.2, 0.5, 0.8):
        a, b = cross(st_p, lvl), cross(st_n, lvl)
        edge[str(lvl)] = (a - b) if (a is not None and b is not None) else None

    # ---- markers & summary ---------------------------------------------------
    f_bragg = C0 / (2 * pitch_nom * math.sqrt(p["eps_mean"]))
    braggs = [n * f_bragg for n in range(1, 12) if n * f_bragg <= f[-1]]
    d_eo_tot = abs(cp["d_eo"]) * L
    f_beat = (1.0 / d_eo_tot) if d_eo_tot > 1e-16 else None
    beats = [n * f_beat for n in range(1, 40) if f_beat and n * f_beat <= f[-1]]

    il_dd, il_ref = db(sdd21), db(ref)
    excess = il_dd - il_ref
    iw = int(np.argmin(excess))
    mc = np.maximum(db(scd21), -120)
    at = lambda fg, arr: float(np.interp(fg * 1e9, f, arr))
    band = f <= 0.5 * fb if 0.5 * fb <= f[-1] else np.ones_like(f, bool)

    r4 = lambda a, n=4: np.round(np.asarray(a, float), n).tolist()
    return {
        "params": p,
        "f_ghz": r4(f / 1e9, 5),
        "il_dd": r4(il_dd), "il_dd12": r4(db(sdd12)), "il_ref": r4(il_ref),
        "il_p": r4(db(S21)), "il_n": r4(db(S43)), "fext_pn": r4(np.maximum(db(S41), -120), 3), "il_dd0": r4(db(s0dd21)), "scd21": r4(mc, 3),
        "sild": r4(sild, 5),
        "sild_amb_db": r4(ds_res, 4),
        "ph_dd_deg": r4(np.degrees(ph_d)), "ph_p_deg": r4(np.degrees(ph_p)),
        "ph_n_deg": r4(np.degrees(ph_n)), "ph_pn_deg": r4(np.degrees(ph_p - ph_n)),
        "skew21_ps": r4(skew21 * 1e12), "skew12_ps": r4(skew12 * 1e12),
        "z_m": r4(z_plot, 6), "skew_z_ps": r4(s_plot * 1e12, 5),
        "zoom_z_mm": r4(z[:nz] * 1000), "zoom_skew_fs": r4(skew_z[:nz] * 1e15),
        "zoom_eps_p": r4(ep[:nz], 6), "zoom_eps_n": r4(en[:nz], 6),
        "s31": r4(np.maximum(db(S31), -120), 3), "s11": r4(np.maximum(db(S11), -120), 3),
        "tc_ns": r4(tc * 1e9, 4), "next_t": r4(nx_c * 100, 4), "fext_t": r4(fx_c * 100, 4), "thru_t": r4(th_c * 100, 3),
        "t_ps": r4(t_win, 3), "step_p": r4(st_p[win], 5), "step_n": r4(st_n[win], 5), "step_d": r4(st_d[win], 5),
        "anim": _anim(p, cp, counts, pitches, rem),
        "summary": {
            "f_bragg_ghz": f_bragg / 1e9,
            "bragg_ghz": [b / 1e9 for b in braggs],
            "f_beat_ghz": (f_beat / 1e9) if f_beat else None,
            "beat_ghz": [b / 1e9 for b in beats],
            "delay_ns": tau_ref * 1e9,
            "skew_iso_ps": skew_iso * 1e12,
            "skew_ripple_pp_ps": float((skew_z.max() - skew_z.min()) * 1e12),
            "skew21_pk_ps": float(np.max(np.abs(skew21[band])) * 1e12),
            "skew12_pk_ps": float(np.max(np.abs(skew12[band])) * 1e12),
            "skew21_lf_ps": float(skew21[0] * 1e12),
            "skew12_lf_ps": float(skew12[0] * 1e12),
            "edge_skew_ps": edge,
            "fom_sild_db": fom_sild,
            "sild_max_db": float(np.max(np.abs(sild[band]))),
            "sild_amb_frac": float(np.mean(ds_res > 0.05)),
            "worst_excess_db": float(excess[iw]),
            "worst_excess_ghz": float(f[iw] / 1e9),
            "mc_peak_db": float(mc.max()),
            "next_pk_pct": next_pk * 100, "fext_pk_pct": fext_pk * 100,
            "kb_est_pct": (cp["k"] + cp["k_c"]) / 4 * 100,
            "fext_width_ps": abs(cp["d_eo"]) * L * 1e12,
            "t_window_ns": t_end * 1e9,
            "se_il_min_db": float(np.min(db(S21)[band])),
            "se_il_min_ghz": float(f[band][int(np.argmin(db(S21)[band]))] / 1e9),
            "mc_peak_ghz": float(f[int(np.argmax(mc))] / 1e9),
            "il_at_26g": at(26.5625, il_dd),
            "n_periods": int(np.sum(counts)),
            "remainder_mm": rem * 1000.0,
            "recip_err": recip_err,
            "k_coupling": cp["k"],
            "k_c": cp["k_c"],
            "ze_ohm": cp["ze"],
            "d_eo_ps_m": cp["d_eo"] * 1e12,
            "eps_even": cp["eps_e"],
            "z_odd": p["z_odd"],
            "xsec": xs,
        },
    }


def simulate_json(params_json):
    return json.dumps(simulate(json.loads(params_json) if params_json else None))


if __name__ == "__main__":
    import time
    t0 = time.time()
    r = simulate()
    print(f"{time.time() - t0:.3f}s")
    print(json.dumps(r["summary"], indent=2))
