"""Local server: serves the web UI and exposes the simulator as a JSON API.

    python serve.py            # http://localhost:8000
    POST /api/simulate  {"pitch_mm": 6, "dk_amp_pct": 1.5, "length_m": 2}

The UI uses this API when it is reachable; when the page is hosted statically
it runs the very same twinax_sim.py in the browser through Pyodide.
"""
import json
import os
import shutil
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

import twinax_sim

ROOT = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(ROOT, "web")
shutil.copy(os.path.join(ROOT, "twinax_sim.py"), os.path.join(WEB, "twinax_sim.py"))


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=WEB, **kw)

    def _json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/api/health"):
            return self._json({"ok": True, "engine": "cpython"})
        return super().do_GET()

    def do_POST(self):
        if not self.path.startswith("/api/simulate"):
            return self._json({"error": "not found"}, 404)
        n = int(self.headers.get("Content-Length", 0))
        params = json.loads(self.rfile.read(n) or b"{}")
        self._json(twinax_sim.simulate(params))


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8000))
    print(f"Twinax skew simulator on http://localhost:{port}")
    ThreadingHTTPServer(("", port), Handler).serve_forever()
