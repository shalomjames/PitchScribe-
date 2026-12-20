#!/usr/bin/env python3
"""Analyze scaledown benchmark results + allocate actual billed seconds.

Usage: python3 analyze_scaledown.py [total_billed_seconds_all_configs_from_billing_hour_buckets]
Billing allocation: total_billed = sum(queue+exec over bench calls) + n_containers_total*(boot+scaledown_i)
is solved per config assuming a common mean boot overhead:
  boot = (total_billed - sum(q+e) - sum_i(n_containers_i * scaledown_i)) / total_containers
  billed_i = sum(q+e)_i + n_containers_i*(boot + scaledown_i)
Costs use rates: T4 $0.54/hr, CPU $0.0473/core/hr x8, Mem $0.008/GiB/hr x32.
"""
import json
import sys
from pathlib import Path

LAB = Path("/root/workspace/pitchscribe-dettato-lab")
data = json.loads((LAB / "bench" / "scaledown-results.json").read_text())

RATES = {"gpu": 0.54 / 3600, "cpu": 8 * 0.0473 / 3600, "mem": 32 * 0.008 / 3600}
total_rate = sum(RATES.values())

per = {}
for sd_s, cfg in sorted(data.get("configs", {}).items(), key=lambda kv: -int(kv[0])):
    sd = int(sd_s)
    calls = cfg.get("calls", [])
    fc = cfg.get("function_calls_window", [])
    # filter function-call rows to this config's window
    rows = []
    for r in fc:
        if cfg.get("config_started_at", "") <= r["enqueued_utc"].replace(" ", "T") + "Z" <= cfg.get("config_ended_at", "9999"):
            rows.append(r)
    containers = {r["container"] for r in rows}
    per[sd] = {
        "calls": calls,
        "rows": rows,
        "n_containers": len(containers),
        "sum_queue": sum(r["queue_s"] for r in rows),
        "sum_exec": sum(r["exec_s"] for r in rows),
        "sum_qe": sum(r["queue_s"] + r["exec_s"] for r in rows),
    }
    print(f"=== sd={sd}s app={cfg.get('app_id')} verified={cfg.get('verified_scaledown')}")
    for c in calls:
        print(f"  {c['label']:14s} nominal={c['audio_seconds_nominal']:3d}s wall={c.get('wall_seconds')} "
              f"transcribe={c.get('transcribe_seconds')} stages={c.get('stages_seconds')} "
              f"load={c.get('load_seconds')} notes={c.get('n_notes')} tracks={c.get('n_tracks')} sha={str(c.get('midi_sha256'))[:12]}")
    for r in rows:
        print(f"    modalcall enqueued={r['enqueued_utc']} queue={r['queue_s']} exec={r['exec_s']} container={r['container'][-6:]} {r['status']}")
    print(f"  containers={len(containers)} sum_q={per[sd]['sum_queue']:.1f} sum_e={per[sd]['sum_exec']:.1f} sum_qe={per[sd]['sum_qe']:.1f}")

if len(sys.argv) > 1:
    total_billed = float(sys.argv[1])
    tot_qe = sum(v["sum_qe"] for v in per.values())
    tot_cont = sum(v["n_containers"] for v in per.values())
    tot_idle = sum(v["n_containers"] * int(sd) for sd, v in per.items())
    boot = (total_billed - tot_qe - tot_idle) / tot_cont if tot_cont else 0
    print(f"\nBilling allocation: total_billed={total_billed:.1f}s sum_qe={tot_qe:.1f}s containers={tot_cont} idle_sum={tot_idle:.0f}s -> mean boot={boot:.1f}s/container")
    base = None
    for sd in sorted(per, reverse=True):
        v = per[sd]
        billed = v["sum_qe"] + v["n_containers"] * (boot + sd)
        cost = billed * total_rate
        if base is None:
            base = cost
        print(f"  sd={sd:2d}: billed={billed:7.1f}s GPU=${billed*RATES['gpu']:.4f} CPU=${billed*RATES['cpu']:.4f} "
              f"Mem=${billed*RATES['mem']:.4f} TOTAL=${cost:.4f} avg/call=${cost/max(1,len(v['calls'])):.4f} "
              f"vs60 saving={(1-cost/base)*100 if base else 0:.1f}%")
