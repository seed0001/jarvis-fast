# Jarvis's decision engine (laya, Apache 2.0, github.com/NandhaKishorM/laya), on the CPU, for src/decide.js.
#   POST /decide {"state": "...", "questions": {...}}  ->  laya's answers ({"answers": {...}, "ms": n})
#   GET  /health                                       ->  {"ok": true, "engine": "..."} once loaded
# Started by src/decide.js; port 4817 (the planner is 4807). LAYA_ENGINE=vega (default: the 0.8B reader with the
# physics engine, and the heads teach.py fitted, from tools/laya/heads) or english (the encoder, untaught).
import json, os, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("LAYA_PORT", "4817"))
ENGINE = os.environ.get("LAYA_ENGINE", "vega")
HEADS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "heads")
lock = threading.Lock()
agent = None
# Which teaching this engine runs on (heads/manifest.json's time), so decide.js can tell an engine left running from
# before a teach.py and replace it.
def heads_stamp():  # this file's time counts too: a changed server is replaced like new teaching
    try: return int(max(os.path.getmtime(os.path.join(HEADS, "manifest.json")), os.path.getmtime(os.path.abspath(__file__))))
    except OSError: return None
# CPU threads for the reader. Measured 2026-12-16 on this 16-thread CPU, one route decision: 1 thread 2150 ms,
# 2: 1130, 4: 770, 8 (torch's default): 475, 12: 385, 16: 420, 24: 430.
THREADS = int(os.environ.get("LAYA_THREADS", "12"))
STAMP = heads_stamp()

def load():
    global agent
    import torch
    torch.set_num_threads(THREADS)
    import laya
    t = time.time()
    a = laya.Agent(vegaml=True) if ENGINE == "vega" else laya.Agent()
    if ENGINE == "vega" and os.path.isdir(HEADS): a.load_calibration(HEADS); print(f"taught heads loaded from {HEADS}", flush=True)
    a.predict("warm up", {"w": {"type": "noul", "instructions": "Is this a test?"}})
    agent = a
    print(f"loaded {ENGINE} in {time.time() - t:.1f} s", flush=True)

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        if self.path == "/health": return self.send(200 if agent else 503, {"ok": bool(agent), "engine": ENGINE, "heads": STAMP, "pid": os.getpid()})
        self.send(404, {"error": "not found"})
    def do_POST(self):
        if self.path != "/decide": return self.send(404, {"error": "not found"})
        if not agent: return self.send(503, {"error": "still loading"})
        try:
            req = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))))
            t = time.time()
            with lock: out = agent.predict(req["state"], req["questions"])
            self.send(200, {"answers": out.get("answers", {}), "ms": round((time.time() - t) * 1000)})
        except Exception as e:
            self.send(400, {"error": f"{type(e).__name__}: {e}"})

if __name__ == "__main__":
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try: load()
    except Exception as e: print(f"load failed: {e}", flush=True); sys.exit(1)
    threading.Event().wait()
