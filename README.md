# Twinax Skew Lab

Periodic-structure skew simulator for twinax differential pairs, DC–50 GHz.

- `twinax_sim.py` – physics engine (NumPy). `simulate(params) -> dict`
- `serve.py` – stdlib server: serves `web/` and exposes `POST /api/simulate`
- `web/` – frontend (Chart.js). Uses the local API if present, otherwise runs
  the same `twinax_sim.py` in-browser via Pyodide.

```
python serve.py              # http://localhost:8000
python twinax_sim.py         # prints summary for defaults
```

Model: each leg is a cascade of ABCD slices (16 per period) with periodic Dk and
Z, raised to the number of whole periods per block via repeated squaring; pitch
jitter is block-wise; causal skin-effect + tan δ loss; legs uncoupled, so
SDD21 = (S21P+S21N)/2, SCD21 = (S21P−S21N)/2.


## Coupled-pair model (v2)

The engine now models the pair as a coupled 4-port line (P 1→2, N 3→4), built from geometric coupling `k_geo` (k_L = Lm/Ls) and dielectric inhomogeneity `inhom` (h, the coupling-field Dk excess relative to the self field). Ze, k_C and the even/odd delay split are derived from these, so physically impossible combinations (for example a mode-velocity split with zero coupling) cannot be set. It reports the frequency-domain phase skew in both directions, `skew21_ps` and `skew12_ps`, following Nozadze et al., arXiv:2511.01787, Eqs. 2–3. It also implements that paper's de-skew (Eq. 6), SILD (Eq. 7) and FOM SILD (Eq. 8).

Validation, run with `python3 twinax_sim.py` and the checks in the commit message:
- With uncoupled legs and a lumped skew τ, SILD = 20·log10|cos(πfτ)| to within 5×10⁻⁶ dB (paper Eq. 1).
- With a coupled symmetric pair and a 2 ps lumped delay, `skew21` oscillates ±2 ps around 0 with period 1/(|Δτeo|·L), `skew12` stays at 2 ps, and |Sdd21| = |Sdd12| (paper Figs. 6a and 6c).
- S is reciprocal to about 1e-12.

Limitation: near half-beat frequencies, where FEXT exceeds through, Eq. 6 can have several roots with different SILD. The solver uses a Tikhonov-regularised minimum-norm root and flags frequencies where competing roots differ by more than 0.05 dB (`sild_amb_db`).

## Cross-section mode (v3)

Set `xsec=1` (the default in the UI) to derive the coupled-line parameters from a physical cross-section instead of entering `k_geo` and `inhom` directly. Inputs:

| Param | Meaning |
|---|---|
| `xs_d_mm` | conductor diameter |
| `xs_t_mm` | insulation wall thickness (each conductor) |
| `xs_s_mm` | centre-to-centre spacing (`d + 2t` = touching; less merges the insulations, more leaves an air gap) |
| `xs_er` | insulation Dk |
| `xs_gap_mm` | air clearance between insulation and the stadium-shaped foil |

`xsec_solve()` is a numpy-only 2D finite-volume Laplace solver on one quadrant, using symmetry planes. It solves the even and odd modes with and without dielectric, which gives Ze, Zo, both modal Dk, k_L, k_C, h and Δτeo. Its coax check is within 1% of the analytic C at a 5 µm grid. The default resolution is within about 0.5% in Zdiff and 2% in Δτeo of a 2× finer grid. Results are cached per geometry. Conductor loss in this mode is smooth-copper skin effect with the two-wire proximity factor, without shield or drain loss.

### Co-extruded oval construction

`xs_coex=1` replaces the two round insulations with one oval (stadium) of dielectric around both conductors, as in co-extruded twinax such as Samtec Eye Speed. With `xs_gap_mm=0` the fill is homogeneous, so Δτeo = 0 exactly. Each cell's fill fraction is taken over its in-shield part only, which prevents a false staircase air layer at the foil. Any clearance brings a mode split back: about −7 ps/m at 5 µm and −15 ps/m at 10 µm for 30 AWG, 100 Ω. The UI preset "Samtec-like 30 AWG co-extruded, 1 m" uses d = 0.255 mm, t = 0.232 mm, s = 0.719 mm and Dk 1.7, giving 100.0 Ω. The Dk is an assumption for foamed FEP. Model IL is −4.3 dB at 14 GHz and −6.6 dB at 28 GHz, compared with Samtec's nominal −4.7 and −7.0 dB per metre. The model is optimistic because it leaves out shield loss and roughness.

### Single-ended insertion loss

The IL chart also plots S21 (P through), S43 (N through) and S41 (P→N forward coupling). When the even and odd modes travel at different speeds, a single-ended signal swaps energy between the legs. S21 has nulls and S41 has peaks at f_n = (2n−1)/(2·|Δτeo|·L), which is half the skew-beat spacing, offset by half. SDD21 is unaffected to first order. Output keys: `il_n`, `fext_pn`, plus `se_il_min_db` and `se_il_min_ghz` in `summary`.
