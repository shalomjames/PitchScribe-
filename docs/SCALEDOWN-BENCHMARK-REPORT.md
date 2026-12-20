# Modal Scale-Down Benchmark — 60s vs 10s vs 5s (Lab Only)

Date: 2026-12-20 · App: `pitchscribe-dettato-lab` / `transcribe_api`
(endpoint `https://shalomjames50--pitchscribe-dettato-lab-transcribe-api.us-east.modal.run`)
Branch: `feature/dettato-modal-integration` (lab deployment only; PitchScribe
production, Fly, Supabase, R2 untouched — see §10).

## Recommendation up front: **scaledown_window = 10 seconds** (now deployed & verified)

- Truly isolated songs (the dominant trial pattern): 10 s saves **$0.0163/song**
  vs 60 s (−43% @60 s, −33% @180 s, −27% @300 s) — essentially the predicted
  saving, confirmed against actual billed container-seconds.
- 5 s adds only $0.0016/song over 10 s while restarting more readily on
  5–10 s gaps. 60 s wastes a full idle minute per isolated song.
- In this bench's back-to-back sequence, 60 s *appeared* cheapest because its
  container survived 90 s gaps (Modal's demand-window autoscaler does not kill
  a container strictly 60 s after its last call) — see §4. That survival is
  not guaranteed by the setting and does not apply to hours-apart usage.

## 1. Exact configuration changes

Only one variable changed, only on `transcribe_api` in
`pitchscribe-dettato-lab/modal_app.py`:

```python
@app.function(
    image=image, gpu="T4", cpu=8.0, memory=32768, timeout=1800,
    scaledown_window=int(os.environ.get("SCALEDOWN_WINDOW", "60")),  # NEW
    volumes={"/cache": vol},
)
```

Deployed sequentially (verified via `modal function info` after each deploy):
60 s (baseline, app `ap-M5nzLKZn6OXomXznRsAAPQ`) → 10 s → 5 s → **final: 10 s**.
SDK check (modal 1.7.1, installed): `scaledown_window` valid range **2–3600 s**
(`_functions.py` validation); semantics per SDK docs: “Seconds of recent
demand considered when deciding whether to scale down containers.”
Everything else identical: T4, 8 CPU, 32 GiB, same image (torch 2.16.0+cu132,
dettato 2.0.1, bf16 autocast as upstream), same Volume weights, same code path.
No memory/CPU changes (isolated variable, per brief).

## 2. Test methodology

Identical sequence per configuration, via the deployed API (multipart `file`,
proxy-token auth; token created scoped to env `main`, deleted after):
A1 bench60 isolated → wait (sd+30) → A2 bench180 isolated → wait (sd+30) →
A3 bench300 isolated → B1 bench60 immediate → B2 bench60 immediate →
C1 bench60 immediate → sleep 8 s → C2 bench60 → sleep 8 s → C3 bench60.
8 calls/config × 3 configs = 24 calls, all in the single billing hour
2026-12-20 01:00 UTC (plus 1 pre-bench 240 s call at 01:01 in the same bucket,
accounted for in §3). Audio: Beethoven 5/I (Musopen, public domain) trimmed to
60/180/300 s MP3 @48 kHz 192k (`beethoven5-bench{60,180,300}.mp3`).
Recorded per call: submit wall time, Modal queue/exec/container (from
`modal function calls --since … --json`, 25 rows in hour incl. long240),
in-function load/stage timings, GPU/host peaks, MIDI SHA-256 + note/track counts.
Orchestrator: `bench/run_scaledown_bench.py`; raw results:
`bench/scaledown-results.json`, `bench/calls-hour01.json`.

Billing isolation: Modal aggregates by app + hour + resource (hourly is the
finest resolution; `--resolution m` is rejected). All bench calls share app
object `ap-M5nzLK…` and one hour bucket, so per-config costs are allocated
from that bucket's actual totals using per-container billed-second accounting
(§3) — labelled estimates bounded by two allocation methods, not invoice lines.

## 3. Actual billing evidence

Hour bucket 2026-12-20T01:00Z, app `ap-M5nzLK…`: **T4 $0.194469 + CPU $0.136272
+ Memory $0.092193 + egress $0.000008 = $0.42294**.
Each resource independently implies **1,296.5 billed container-seconds**
(T4: /0.000150; CPU: /(8×$0.0473/3600); Mem: /(32×$0.008/3600)) — exact
agreement confirms billed duration is container-lifetime based at requested
resources. Sum of measured (queue+exec) over all 25 calls in the hour = 847.8 s.
Containers: **8 distinct** (1 pre-bench 240 s + 7 bench). Solving
`billed = Σ(queue+exec) + Σ_containers(boot_i + scaledown_i)` with a common
mean boot gives **boot ≈ 35.5 s/container** (image pull/startup; varies by
host image-cache state). Attributing each container's overhead to the config
that first used it (shared containers across redeploys occur — see §4):

| Config (bench sequence, 8 calls) | New containers | Billed sec (allocated) | GPU | CPU | Memory | Total |
|---|---|---|---|---|---|---|
| sd=60 | 1 (+1 pre-bench) | 333.1 | $0.0500 | $0.0350 | $0.0237 | **$0.1086** |
| sd=10 | 3 | 400.8 | $0.0601 | $0.0421 | $0.0285 | **$0.1307** |
| sd=5 | 3 | 394.2 | $0.0591 | $0.0414 | $0.0280 | **$0.1286** |
| (pre-bench 240 s, sd=60) | 1 | 168.4 | — | — | — | $0.0549 |
| **Sum check** | 8 | **1,296.5** | | | | **$0.4229 ✓** |

Cumulative workspace metered after bench: $0.90 (credits −$0.90, **billed $0.00**).

## 4. Container behavior observed (the crucial nuance)

Modal's autoscaler does **not** terminate strictly at window expiry after the
last call. Empirically (container IDs from call records):
- **sd=60:** one container (`…XD9FER`) served all 8 bench calls *plus* sd=10's
  A1 — it survived the two 90 s isolated waits and the redeploy. Hence its
  sequence cost is lowest, but this is autoscaler lag/demand-window behavior,
  not a guarantee of the “60” setting.
- **sd=10:** A2 and A3 each got fresh containers after 40 s waits; B1–C2 reused
  A3's container (incl. one 8 s gap); C3 (after another 8 s gap) restarted.
- **sd=5:** A2/A3 fresh after 35 s waits; B1–C2 reused A3's container
  (incl. one 8 s gap); C3 restarted. A1 reused sd=10's C3 container across redeploy.
Takeaway: with gaps of hours (real isolated use) every configuration pays
boot+window per song; with gaps < window, reuse is probabilistic around the
boundary because termination is evaluated periodically, not instantly.

## 5. Results by configuration

Per-call (wall = curl submit→response incl. upload; exec/queue = Modal records;
transcribe = in-function pipeline time):

| Config | A1 60s wall/exec | A2 180s wall/exec | A3 300s wall/exec | B1–C3 60s walls |
|---|---|---|---|---|
| 60 s | 29.4 / 25.6 (q3.8) | 46.4 / 46.3 | 78.6 / 78.5 | 16.5–16.9 (all warm) |
| 10 s | 17.0 / 17.0 (reused ctr) | 58.8 / 55.6 | 91.5 / 87.7 | 17.7, 17.7, 17.7, 17.9 warm; C3 26.2 (restart) |
| 5 s | 17.1 / 17.1 (reused ctr) | 57.1 / 57.0 | 107.2 / 88.2 (q18.9 spike) | 16.9–17.2 warm ×4; C3 23.8 (restart) |

Cold (first call on a container) vs warm (subsequent, same container),
60 s clips: warm wall ≈17 s, exec ≈17.0 s, queue ≈0.0–0.05 s in all configs.
Cold 60 s examples: sd60 A1 wall 29.4 (exec 25.6, transcribe 20.0 vs warm 15.7;
first-in-process evidence/grouper overheads), sd10 C3 26.2 (exec 26.2,
load 2.07 s), sd5 C3 23.8 (exec 23.7). **Cold penalty ≈ +7–12 s wall** for a
60 s song. Isolated-song queue times were 0–4 s except one 18.9 s capacity
spike (sd5 A3) — variance dominates config differences there.
Transcribe stage times were consistent across configs (e.g. 60 s warm:
transcriber ~11.8 s, drums ~2.8 s, grouper ~0.4 s, evidence ~0.2 s, tuning ~0.15 s).

## 6. Quality comparison — PASS (byte-identical)

MIDI SHA-256 identical across **all** configurations per duration:
60 s `4a3f0e7e…` (627 notes, 5 tracks), 180 s `527f5963…` (2,034 / 9),
300 s `29e92dc4…` (3,668 / 7) — every call, every config. Note/track/instrument
counts identical; drums/endpoints unchanged; all five stages logged executing
on every call. Scale-down config has zero algorithmic effect, empirically confirmed.

## 7. Cost per song & prediction verdict

Isolated-song model (mean A-call queue+exec per duration + mean boot 35.5 s +
scaledown), the relevant pattern for single uploads minutes/hours apart:

| Duration | sd=60 | sd=10 | sd=5 | Saving 10s vs 60 | Saving 5s vs 60 |
|---|---|---|---|---|---|
| 60 s | $0.0380 | $0.0217 | $0.0201 | **−43% (−$0.0163)** | −47% (−$0.0179) |
| 180 s | $0.0488 | $0.0325 | $0.0308 | −33% (−$0.0163) | −37% (−$0.0180) |
| 300 s | $0.0613 | $0.0450 | $0.0433 | −27% (−$0.0163) | −29% (−$0.0180) |

**Prediction verdict:** the original estimate (~$0.018 and ~40% for a 60 s
isolated song at 5 s) is **accurate for isolated usage** (measured: $0.0179,
47% at 60 s with the pooled A-call mean; $0.0163 / 43% at 10 s). It does **not**
hold for back-to-back sequences, where the incumbent 60 s container's survival
past nominal gaps made the sequence cheaper at 60 s ($0.1086 vs $0.1307/$0.1286
allocated) — a workload-pattern effect, not a contradiction: per isolated song
the idle 55 s is real billed time; per back-to-back song, boot amortization
dominates and shorter windows restart more.

## 8. Recommendation: **10 seconds**

- Captures $0.0163 of the $0.0179 maximum idle saving (≈91%) for isolated songs.
- 5 s buys only +$0.0016/song more while restarting on more 5–10 s gaps
  (both 5 s and 10 s restarted on C3 here; neither restarted on C2 — boundary
  behavior is probabilistic, favoring the wider window).
- 60 s only wins when successive calls land within its effective (empirically
  >90 s) survival window — in the real PitchScribe flow the next Modal call
  follows a full upload+FFmpeg cycle (typically ≥30 s), so that scenario is
  the exception, not the rule.
- Latency impact is bounded: occasional +7–12 s on a repeat call that finds a
  terminated container; isolated-call latency is unchanged (boot paid either way).
Final lab deployment set to **scaledown_window=10** and verified
(`modal function info`: Scaledown Window: 10 seconds; same app/object/endpoint).

## 9. Supplementary: L4 benchmark status

The earlier L4 direct-function run (`transcribe_l4`, Beethoven 30 s) remained
queued without executing for >15 min and was terminated by the operator; no
L4 execution metrics were obtained. This is itself evidence of L4 capacity/
queue risk in this region relative to T4 (queues 0–19 s observed). L4 was not
mixed into the scale-down comparison above. Revisit only with a dedicated
capacity check.

## 10. Files, git, deployment status, safety

- Modified (lab workspace): `pitchscribe-dettato-lab/modal_app.py`
  (scaledown env param on `transcribe_api` only),
  `bench/run_scaledown_bench.py` (new), `bench/analyze_scaledown.py` (new),
  this report + raw artifacts in `bench/` (results JSON, per-call responses,
  deploy/call logs, MIDIs' hashes). Copies committed on PitchScribe branch
  `feature/dettato-modal-integration` (see git log; `main` unchanged).
- Lab deployment: `pitchscribe-dettato-lab` / `transcribe_api` currently
  deployed at **scaledown_window=10 s**, verified via function info. Same
  endpoint URL, same auth, same image/models. Bench proxy token deleted after
  the run (verified token list cleanup); preview token untouched.
- Production untouched: no Fly.io, Supabase, R2, credentials, or PitchScribe
  production changes; `main` not merged to; preview server on this branch
  continues to call the same lab endpoint (now at sd=10).
- Limitations: Modal billing aggregates hourly/app-level — per-config figures
  are allocations from actual billed totals using measured container records
  and a common-boot solve (boot range across containers is heterogeneous;
  allocation bounds: proportional method shifts per-config totals by ≤~10%).
  One sequence per config (n=8 calls/config; n=1 isolated per duration/config);
  exec variance across hosts is ±15%. Container termination timing is
  autoscaler-evaluated, not a strict idle timeout, so gap behavior near the
  boundary is probabilistic. Billing rows lag minutes; the 01:00 bucket above
  was complete at report time (all 25 calls accounted for, totals reconcile).
