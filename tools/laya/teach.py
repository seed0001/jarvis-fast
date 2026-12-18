# Teaches the decision engine from labelled rows: fits a head per question over vega's frozen features, then checks
# it on lines it never saw. Saved to tools/laya/heads/, which serve.py loads at start (restart Jarvis after).
#   tools\laya\venv\Scripts\python.exe -I tools\laya\teach.py
# Both of Jarvis's questions are fitted together (one fit, one calibration: a fit of one alone would drop the other's
# heads and calibration):
#   line   teach/line_during_work.jsonl ({task, line, label}), plus data/decisions.jsonl line rows with a "gold"
#   route  teach/route_step.jsonl ({step, label}), plus data/decisions.jsonl route_step rows with a "gold": what the
#          outcome showed (a direct command that worked; a planner run that only opened something, so it could have
#          been direct; a planner run that needed real screen work). Each time this runs, it learns from those too.
import json, os, sys, time

import laya

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from eval_decisions import LINE_Q, LINES, ROUTE_Q, ROUTE_STEPS, route_state  # noqa: E402  (the held-out sets: never taught)

def state(task, line): return f'Task in progress: {task}\nTravis just said: "{line}"'
QS = {**LINE_Q, **ROUTE_Q}

held = {l for _, l, _ in LINES}
rows = [json.loads(l) for l in open(os.path.join(HERE, "teach", "line_during_work.jsonl"), encoding="utf8")]
rows = [{"state": state(r["task"], r["line"]), "gold": {"line": r["label"]}} for r in rows if r["line"] not in held]
held_steps = {s for s, _ in ROUTE_STEPS}
steps = [json.loads(l) for l in open(os.path.join(HERE, "teach", "route_step.jsonl"), encoding="utf8") if l.strip()]
rows += [{"state": route_state(r["step"]), "gold": {"route": r["label"]}} for r in steps if r["step"] not in held_steps]
seen = os.path.join(HERE, "..", "..", "data", "decisions.jsonl")
learned = {"line": 0, "route": 0}
if os.path.exists(seen):
    outcome = {}  # one row per step: the newest outcome wins
    for l in open(seen, encoding="utf8"):
        try: d = json.loads(l)
        except ValueError: continue
        if d.get("kind") == "line_during_work" and d.get("gold"): rows.append({"state": d["state"], "gold": {"line": d["gold"]}}); learned["line"] += 1
        if d.get("kind") == "route_step" and d.get("gold") in ROUTE_Q["route"]["criteria"]: outcome[d["state"]] = d["gold"]
    held_states = {route_state(s) for s in held_steps}
    for st, g in outcome.items():
        if st not in held_states: rows.append({"state": st, "gold": {"route": g}}); learned["route"] += 1
print(f"{len(rows)} rows to learn from ({learned['line']} line and {learned['route']} route rows from what happened)")

t = time.time()
agent = laya.Agent(vegaml=True)
print(f"engine loaded in {time.time() - t:.1f} s")
t = time.time()
rep = agent.fit(rows, questions=QS)
print(f"learned in {time.time() - t:.1f} s: fit {rep.get('n_fit')}, calibrate {rep.get('n_calibrate')}, serving {rep.get('serving')}, band {rep.get('calibration', {}).get('band')}")
agent.save_calibration(os.path.join(HERE, "heads"))

def check(name, cases, q, qid):
    ok = auto = auto_ok = 0
    for st, label, want in cases:
        a = agent.predict(st, q)["answers"][qid]
        got, route = a.get("choice"), a.get("route")
        ok += got == want
        if route == "auto": auto += 1; auto_ok += got == want
        print(f"{'OK ' if got == want else 'BAD'} {route:6} {got:13} want {want:13} {a.get('answer_confidence', 0):.2f}  {label[:60]}")
    print(f"{name} held out: {ok}/{len(cases)} right; {auto} taken on its own (auto), {auto_ok} of those right\n")

check("line", [(state(t_, l_), l_, w) for t_, l_, w in LINES], LINE_Q, "line")
check("route", [(route_state(s), s, w) for s, w in ROUTE_STEPS], ROUTE_Q, "route")
