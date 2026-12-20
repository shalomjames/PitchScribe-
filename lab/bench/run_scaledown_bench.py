#!/usr/bin/env python3
"""Scale-down benchmark orchestrator (LAB ONLY).

For each scaledown_window in [60, 10, 5]:
  - redeploy pitchscribe-dettato-lab with SCALEDOWN_WINDOW=<sd> (transcribe_api only;
    all other settings identical: T4, 8 CPU, 32 GiB, same image/models/code)
  - verify deployed Scaledown Window via `modal function info`
  - run identical call sequence via the deployed API:
      A1 bench60 isolated, wait sd+30
      A2 bench180 isolated, wait sd+30
      A3 bench300 isolated
      B1 bench60 immediate, B2 bench60 immediate
      C1 bench60 immediate, sleep 8, C2 bench60, sleep 8, C3 bench60
  - record per-call wall time, Modal metrics (stages/load/gpu/host), MIDI hash/counts
  - fetch function calls (queue/exec/container) for the config window

Results incrementally saved to bench/scaledown-results.json.
Proxy token: created scoped to env main, stored only in /tmp, deleted at end.
"""
import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

LAB = Path("/root/workspace/pitchscribe-dettato-lab")
MODAL = "/tmp/opencode/pitchscribe-dettato-lab/.venv/bin/modal"
URL = "https://shalomjames50--pitchscribe-dettato-lab-transcribe-api.us-east.modal.run"
TOKEN_FILE = Path("/tmp/proxy-token-sd.json")
RESULTS = LAB / "bench" / "scaledown-results.json"
AUDIO = {
    60: "/tmp/opencode/pitchscribe-dettato-lab/test-audio-real/beethoven5-bench60.mp3",
    180: "/tmp/opencode/pitchscribe-dettato-lab/test-audio-real/beethoven5-bench180.mp3",
    300: "/tmp/opencode/pitchscribe-dettato-lab/test-audio-real/beethoven5-bench300.mp3",
}


def run(cmd, env=None, timeout=1800, log_note=""):
    print(f"[bench] $ {' '.join(cmd)} {log_note}", flush=True)
    t0 = time.time()
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, env=env, cwd=LAB)
    dt = time.time() - t0
    print(f"[bench] exit={p.returncode} dt={dt:.1f}s", flush=True)
    if p.returncode != 0:
        print(p.stdout[-2000:], flush=True)
        print(p.stderr[-2000:], flush=True)
    return p, dt


def save(data):
    RESULTS.write_text(json.dumps(data, indent=2, default=str))
    print(f"[bench] saved {RESULTS}", flush=True)


def main():
    only = [int(x) for x in sys.argv[1:]] or [60, 10, 5]
    data = {"started_at": datetime.now(timezone.utc).isoformat(), "configs": {}}
    if RESULTS.exists():
        try:
            data = json.loads(RESULTS.read_text())
        except Exception:
            pass

    # --- token ---
    if not TOKEN_FILE.exists():
        p = subprocess.run([MODAL, "workspace", "proxy-tokens", "create", "--name",
                            "pitchscribe-dettato-scaledown-bench", "--json"],
                           capture_output=True, text=True, timeout=120)
        TOKEN_FILE.write_text(p.stdout)
        os.chmod(TOKEN_FILE, 0o600)
    tok = json.loads(TOKEN_FILE.read_text())
    token_id, token_secret = tok["Modal-Key"], tok["Modal-Secret"]
    subprocess.run([MODAL, "workspace", "proxy-tokens", "allow", token_id, "main"],
                   capture_output=True, text=True, timeout=120)
    print("[bench] proxy token ready (secret not printed); waiting 150s for token propagation "
          "(observed: immediate calls right after allow can 401 'invalid credentials')", flush=True)
    time.sleep(150)

    for sd in only:
        cfg = data["configs"].setdefault(str(sd), {})
        if cfg.get("complete"):
            print(f"[bench] sd={sd} already complete, skipping", flush=True)
            continue
        cfg["scaledown"] = sd
        cfg["calls"] = []  # restart of an incomplete config redoes the full sequence
        cfg["config_started_at"] = datetime.now(timezone.utc).isoformat()
        cfg_start = time.time()

        # --- deploy with SCALEDOWN_WINDOW=sd ---
        env = dict(os.environ, SCALEDOWN_WINDOW=str(sd))
        p, dt = run([MODAL, "deploy", "modal_app.py"], env=env, timeout=1200)
        (LAB / "bench" / f"deploy-sd{sd}.log").write_text(p.stdout + "\n---STDERR---\n" + p.stderr)
        cfg["deploy_seconds"] = round(dt, 1)
        cfg["deploy_exit"] = p.returncode
        if p.returncode != 0:
            cfg["error"] = "deploy failed"
            save(data)
            continue

        # --- verify deployed scaledown ---
        p2 = subprocess.run([MODAL, "function", "info", "pitchscribe-dettato-lab/transcribe_api"],
                            capture_output=True, text=True, timeout=120)
        m = re.search(r"Scaledown Window:\s*(\d+)", p2.stdout)
        cfg["verified_scaledown"] = int(m.group(1)) if m else None
        m2 = re.search(r"App ID:\s*(\S+)", p2.stdout)
        cfg["app_id"] = m2.group(1) if m2 else None
        print(f"[bench] sd={sd} deployed app={cfg['app_id']} verified_scaledown={cfg['verified_scaledown']}", flush=True)
        save(data)

        def call(label, dur):
            rec = {"label": label, "audio_seconds_nominal": dur,
                   "audio_path": AUDIO[dur], "submit_start_at": datetime.now(timezone.utc).isoformat()}
            t0 = time.time()
            out = LAB / "bench" / f"sd{sd}-{label}.json"
            cmd = ["curl", "-sS", "--max-time", "1500", "-X", "POST", "-F", f"file=@{AUDIO[dur]}",
                   "-H", f"Modal-Key: {token_id}", "-H", f"Modal-Secret: {token_secret}",
                   "-o", str(out), "-w",
                   "HTTP:%{http_code} time:%{time_total}s size:%{size_download}", URL]
            p = subprocess.run(cmd, capture_output=True, text=True, timeout=1600)
            rec["wall_seconds"] = round(time.time() - t0, 2)
            rec["curl_output"] = p.stdout.strip()
            mhttp = re.search(r"HTTP:(\d+)", p.stdout)
            rec["http_code"] = int(mhttp.group(1)) if mhttp else None
            if rec["http_code"] != 200:
                rec["parse_error"] = out.read_text()[:300] if out.exists() else ""
                cfg.setdefault("calls", []).append(rec)
                save(data)
                raise RuntimeError(f"call {label} failed HTTP {rec['http_code']}: {rec['parse_error']}")
            rec["submit_end_at"] = datetime.now(timezone.utc).isoformat()
            try:
                d = json.loads(out.read_text())
                mets = d.get("metrics", {})
                midi = base64.b64decode(d["midi_base64"]) if d.get("midi_base64") else b""
                rec["midi_sha256"] = hashlib.sha256(midi).hexdigest() if midi else None
                rec["midi_bytes"] = len(midi)
                rec["transcribe_seconds"] = mets.get("transcribe_seconds")
                rec["stages_seconds"] = mets.get("stages_seconds")
                rec["load_seconds"] = mets.get("load_seconds")
                rec["download_seconds"] = mets.get("download_seconds")
                rec["gpu_name"] = mets.get("gpu_name")
                rec["gpu_peak_allocated_mib"] = mets.get("gpu_peak_allocated_mib")
                rec["gpu_peak_reserved_mib"] = mets.get("gpu_peak_reserved_mib")
                rec["host_peak_rss_mib"] = mets.get("host_peak_rss_mib")
                rec["host_cpu_user_seconds"] = mets.get("host_cpu_user_seconds")
                rec["host_cpu_system_seconds"] = mets.get("host_cpu_system_seconds")
                s = mets.get("summary", {})
                rec["summary_notes"] = s.get("notes")
                rec["tracks"] = [(t.get("name"), t.get("notes")) for t in s.get("tracks", [])]
                rec["n_tracks"] = len(s.get("tracks", []))
                rec["n_notes"] = sum(t.get("notes", 0) for t in s.get("tracks", []))
                rec["drums"] = s.get("drums")
                rec["tuning_cents"] = s.get("tuning_cents")
                rec["audio_seconds_actual"] = s.get("seconds")
            except Exception as e:
                rec["parse_error"] = f"{e}: {out.read_text()[:300] if out.exists() else ''}"
            print(f"[bench] sd={sd} {label} dur={dur} wall={rec['wall_seconds']}s "
                  f"transcribe={rec.get('transcribe_seconds')} notes={rec.get('n_notes')}", flush=True)
            cfg.setdefault("calls", []).append(rec)
            save(data)
            return rec

        def wait(sec, why):
            print(f"[bench] sd={sd} wait {sec}s ({why})", flush=True)
            time.sleep(sec)

        call("A1_isolated", 60)
        wait(sd + 30, "scale-down expiry + margin")
        call("A2_isolated", 180)
        wait(sd + 30, "scale-down expiry + margin")
        call("A3_isolated", 300)
        call("B1_immediate", 60)
        call("B2_immediate", 60)
        call("C1_repeat", 60)
        wait(8, "repeat gap")
        call("C2_repeat", 60)
        wait(8, "repeat gap")
        call("C3_repeat", 60)

        # --- function calls for this config window ---
        time.sleep(5)
        p3 = subprocess.run([MODAL, "function", "calls", "pitchscribe-dettato-lab/transcribe_api"],
                            capture_output=True, text=True, timeout=180)
        (LAB / "bench" / f"calls-sd{sd}.txt").write_text(p3.stdout + p3.stderr)
        rows = []
        for line in p3.stdout.splitlines():
            mm = re.search(r"(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\s+([\d.]+)\s+(ta-\S+)\s+([\d.]+)\s+(Success|Failure|Running)", line)
            if mm:
                rows.append({"enqueued_utc": mm.group(1), "queue_s": float(mm.group(2)),
                             "container": mm.group(3), "exec_s": float(mm.group(4)), "status": mm.group(5)})
        rows_sorted = sorted(rows, key=lambda r: r["enqueued_utc"])
        cfg["function_calls_window"] = rows_sorted
        cfg["config_ended_at"] = datetime.now(timezone.utc).isoformat()
        cfg["config_wall_seconds"] = round(time.time() - cfg_start, 1)
        cfg["complete"] = True
        save(data)
        print(f"[bench] sd={sd} COMPLETE calls_rows={len(rows_sorted)}", flush=True)

    # --- cleanup token ---
    subprocess.run([MODAL, "workspace", "proxy-tokens", "delete", "--yes", token_id],
                   capture_output=True, text=True, timeout=120)
    TOKEN_FILE.unlink(missing_ok=True)
    print("[bench] proxy token deleted, file removed. ALL DONE", flush=True)


if __name__ == "__main__":
    main()
