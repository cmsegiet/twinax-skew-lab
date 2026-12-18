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
