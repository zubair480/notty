#!/usr/bin/env python3
"""Host-side approver for unattended smol runs: approves pending approvals in .data/db.json.
Only for demo/eval runs against test sites. The spend limits still apply inside the agent."""
import json, sys, time, datetime, os
p = sys.argv[1] if len(sys.argv) > 1 else ".data/db.json"
deadline = time.time() + float(sys.argv[2]) if len(sys.argv) > 2 else time.time() + 600
while time.time() < deadline:
    try:
        d = json.load(open(p))
        hit = False
        for a in d.get("approvals", []):
            if a.get("status") == "pending":
                a.update(status="approved", decidedBy="smol-host", decidedAt=datetime.datetime.utcnow().isoformat() + "Z"); hit = True
        if hit:
            tmp = p + ".approve.tmp"; json.dump(d, open(tmp, "w"), indent=2); os.replace(tmp, p); print("approved", flush=True)
        if any(r.get("status") in ("succeeded", "failed") for r in d.get("runs", [])[-1:]) and hit is False and d.get("runs") and d["runs"][-1].get("endedAt"):
            pass
    except Exception:
        pass
    time.sleep(1)
