"""pitchscribe-dettato-lab — isolated Dettato GPU experiment on Modal.

Separate Modal app; NOT connected to production PitchScribe (Fly.io/Supabase).
Direct-test functions only (Phase 3). HTTP API is added later in modal_api.py
and only after a direct GPU test succeeds.

Run (from this directory, with the Modal CLI installed + authenticated):
    modal run modal_app.py --audio-path test-audio-real/beethoven5-short30.mp3 --gpu T4

GPU execution path (verified in dettato 2.0.1 source):
Dettato.from_pretrained("cuda") passes the same device to all 4 stages
(transcriber, evidence repairer, grouper, drums); each moves its model with
``.to(device)`` and uses bf16 autocast on CUDA. Audio decode/resample, tuning
estimation, note decoding and grouper clustering remain host (CPU/numpy),
hence the generous CPU/RAM request below.
"""

import base64
import json
import os
import time
from pathlib import Path

import modal
from fastapi import File, UploadFile

APP_NAME = "pitchscribe-dettato-lab"
VOLUME_NAME = "pitchscribe-dettato-lab-hf-cache"
MODEL_REPOS = [
    "kobimusic/dettato",
    "kobimusic/dettato-evidence",
    "kobimusic/dettato-grouper",
    "kobimusic/dettato-drums",
]

app = modal.App(APP_NAME)
vol = modal.Volume.from_name(VOLUME_NAME, create_if_missing=True)

image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("ffmpeg")
    .pip_install("torch==2.16.0", "dettato==2.0.1", "fastapi[standard]")
    .env({"HF_HOME": "/cache/hf", "PYTHONUNBUFFERED": "1"})
)


@app.function(
    image=image,
    cpu=4.0,
    memory=8192,
    timeout=900,
    volumes={"/cache": vol},
)
def ensure_models() -> dict:
    """Download + verify all 4 Dettato weight files into the persistent volume."""
    from huggingface_hub import snapshot_download

    info = {"repos": {}, "download_seconds": 0.0}
    t0 = time.monotonic()
    for repo in MODEL_REPOS:
        path = snapshot_download(repo)
        sizes = {}
        for f in sorted(Path(path).iterdir()):
            if f.is_file():
                sizes[f.name] = f.stat().st_size
        info["repos"][repo] = {"path": path, "files": sizes}
        print(f"[ensure_models] {repo}: {sizes}", flush=True)
    vol.commit()
    info["download_seconds"] = round(time.monotonic() - t0, 2)
    print(f"[ensure_models] committed volume {VOLUME_NAME} in {info['download_seconds']}s", flush=True)
    return info


def _host_mem_kb() -> dict:
    out = {}
    try:
        for line in Path("/proc/self/status").read_text().splitlines():
            if line.startswith(("VmRSS:", "VmHWM:")):
                k, v = line.split(":")
                out[k] = int(v.strip().split()[0])
    except Exception:
        pass
    return out


def _transcribe_impl(audio_bytes: bytes, filename: str) -> tuple[dict, bytes]:
    """Full official 4-stage pipeline on CUDA, with per-stage timing wrappers.

    The wrappers only *observe* the official stage entry points
    (transcriber.run / repairer.from_run / grouper.group / drums.transcribe,
    plus retune.ratio for tuning); the pipeline logic itself is untouched.
    """
    import resource

    import torch
    from huggingface_hub import snapshot_download

    metrics: dict = {"stages_seconds": {}, "warnings": []}
    if not torch.cuda.is_available():
        raise RuntimeError(f"CUDA not available (torch {torch.__version__}); refusing CPU fallback")
    props = torch.cuda.get_device_properties(0)
    metrics["torch_version"] = torch.__version__
    metrics["cuda_version"] = torch.version.cuda
    metrics["gpu_name"] = props.name
    metrics["gpu_capability"] = f"{props.major}.{props.minor}"
    metrics["gpu_total_memory_mib"] = round(props.total_memory / 1024 / 1024, 1)
    print(
        f"[transcribe] GPU={props.name} sm{props.major}{props.minor} "
        f"total={metrics['gpu_total_memory_mib']}MiB; torch={torch.__version__} cuda={torch.version.cuda}",
        flush=True,
    )

    suffix = Path(filename).suffix.lower() or ".mp3"
    in_path = f"/tmp/input{suffix}"
    Path(in_path).write_bytes(audio_bytes)

    # 1) weights (usually already on the volume from ensure_models)
    t0 = time.monotonic()
    for repo in MODEL_REPOS:
        snapshot_download(repo)
    metrics["download_seconds"] = round(time.monotonic() - t0, 2)
    try:
        vol.commit()
    except Exception as e:  # volume may already be current
        metrics["warnings"].append(f"volume commit: {e!r}")
    print(f"[transcribe] weights ready in {metrics['download_seconds']}s", flush=True)

    # 2) load all 4 stages onto the GPU
    import dettato
    from dettato.pipeline import Dettato

    metrics["dettato_version"] = getattr(dettato, "__version__", "?")
    t0 = time.monotonic()
    model = Dettato.from_pretrained("cuda")
    metrics["load_seconds"] = round(time.monotonic() - t0, 2)
    metrics["model_device"] = str(model.device)
    print(f"[transcribe] models loaded on {model.device} in {metrics['load_seconds']}s", flush=True)
    for stage_name, stage in [
        ("transcriber", model.transcriber),
        ("repairer", model.repairer),
        ("grouper", model.grouper),
        ("drums", model.drums),
    ]:
        dev = getattr(stage, "device", None)
        print(f"[transcribe] stage {stage_name}: device={dev}", flush=True)
        metrics.setdefault("stage_devices", {})[stage_name] = str(dev)

    # 3) timer wrappers around the official stage entry points
    timings = metrics["stages_seconds"]

    def wrap(obj, attr, key):
        orig = getattr(obj, attr)

        def timed(*a, **kw):
            s = time.monotonic()
            try:
                return orig(*a, **kw)
            finally:
                timings[key] = round(timings.get(key, 0.0) + (time.monotonic() - s), 3)

        setattr(obj, attr, timed)
        return orig

    from dettato.grouper import retune as _retune_mod

    wrap(_retune_mod, "ratio", "tuning")
    wrap(model.transcriber, "run", "transcriber")
    wrap(model.repairer, "from_run", "evidence_repairer")
    wrap(model.grouper, "group", "grouper")
    wrap(model.drums, "transcribe", "drums")

    # 4) transcribe (official path)
    torch.cuda.reset_peak_memory_stats()
    ru0 = resource.getrusage(resource.RUSAGE_SELF)
    t0 = time.monotonic()
    result = model.transcribe(in_path)
    metrics["transcribe_seconds"] = round(time.monotonic() - t0, 2)
    ru1 = resource.getrusage(resource.RUSAGE_SELF)
    metrics["host_cpu_user_seconds"] = round(ru1.ru_utime - ru0.ru_utime, 2)
    metrics["host_cpu_system_seconds"] = round(ru1.ru_stime - ru0.ru_stime, 2)
    metrics["host_peak_rss_mib"] = round(ru1.ru_maxrss / 1024, 1)
    metrics["host_mem_kb"] = _host_mem_kb()
    metrics["gpu_peak_allocated_mib"] = round(torch.cuda.max_memory_allocated() / 1024 / 1024, 1)
    metrics["gpu_peak_reserved_mib"] = round(torch.cuda.max_memory_reserved() / 1024 / 1024, 1)
    metrics["gpu_allocated_after_mib"] = round(torch.cuda.memory_allocated() / 1024 / 1024, 1)
    try:
        metrics["drums_last_info"] = model.drums.last_info
    except Exception as e:
        metrics["drums_last_info"] = {"error": repr(e)}

    out_path = "/tmp/output.mid"
    result.save_midi(out_path)
    midi_bytes = Path(out_path).read_bytes()
    summary = result.summary()
    metrics["summary"] = summary
    metrics["audio_seconds"] = summary.get("seconds")
    metrics["n_tracks"] = len(summary.get("tracks", []))
    metrics["n_notes"] = sum(t.get("notes", 0) for t in summary.get("tracks", []))
    metrics["midi_bytes"] = len(midi_bytes)
    print(f"[transcribe] done in {metrics['transcribe_seconds']}s: {summary}", flush=True)
    print(f"[transcribe] stage_seconds={timings}", flush=True)
    return metrics, midi_bytes


@app.function(
    image=image,
    gpu="T4",
    cpu=8.0,
    memory=32768,
    timeout=1800,
    volumes={"/cache": vol},
)
def transcribe_t4(audio_bytes: bytes, filename: str) -> tuple[dict, bytes]:
    return _transcribe_impl(audio_bytes, filename)


@app.function(
    image=image,
    gpu="L4",
    cpu=8.0,
    memory=32768,
    timeout=1800,
    volumes={"/cache": vol},
)
def transcribe_l4(audio_bytes: bytes, filename: str) -> tuple[dict, bytes]:
    return _transcribe_impl(audio_bytes, filename)


# ---------------------------------------------------------------------------
# Phase 4: authenticated HTTP API (separate from production PitchScribe).
# Modal proxy-token auth is enforced by Modal before this function runs
# (requires_proxy_auth=True): clients must send a workspace Proxy Token as
# Modal-Key/Modal-Secret headers or `Authorization: Bearer <id>.<secret>`.
# Synchronous design for the experiment: upload audio, get JSON back with
# metrics + base64 MIDI. (Async job-ID polling is the production follow-up
# if PitchScribe's request timeouts require it.)
@app.function(
    image=image,
    gpu="T4",
    cpu=8.0,
    memory=32768,
    timeout=1800,
    scaledown_window=int(os.environ.get("SCALEDOWN_WINDOW", "60")),
    volumes={"/cache": vol},
)
@modal.fastapi_endpoint(method="POST", requires_proxy_auth=True)
def transcribe_api(file: UploadFile = File(...)):
    """POST multipart/form-data with field `file` = audio (.mp3/.wav/...).

    Returns JSON: {filename, midi_bytes, midi_base64, metrics{...}}.
    """
    data = file.file.read()
    filename = file.filename or "input.mp3"
    if not data:
        return {"error": "empty upload", "filename": filename}
    metrics, midi = _transcribe_impl(data, filename)
    return {
        "filename": filename,
        "midi_bytes": len(midi),
        "midi_base64": base64.b64encode(midi).decode("ascii"),
        "metrics": metrics,
    }


@app.local_entrypoint()
def main(
    audio_path: str = "test-audio-real/beethoven5-short30.mp3",
    gpu: str = "T4",
    out_name: str = "beethoven5-short30",
):
    print(f"[local] ensuring model weights on volume {VOLUME_NAME} ...", flush=True)
    info = ensure_models.remote()
    print(f"[local] ensure_models: {json.dumps(info, indent=2)}", flush=True)

    p = Path(audio_path)
    if not p.exists():
        p = Path(__file__).resolve().parent / audio_path
    data = p.read_bytes()
    fn = transcribe_t4 if gpu.upper() == "T4" else transcribe_l4
    print(f"[local] calling transcribe_{gpu.upper()} with {p} ({len(data)} bytes, gpu={gpu}) ...", flush=True)
    metrics, midi = fn.remote(data, p.name)
    metrics["local_audio_path"] = str(p)
    metrics["local_audio_bytes"] = len(data)
    metrics["requested_gpu"] = gpu.upper()

    outdir = Path("modal-output")
    outdir.mkdir(exist_ok=True)
    (outdir / f"{out_name}.mid").write_bytes(midi)
    (outdir / f"{out_name}.metrics.json").write_text(json.dumps(metrics, indent=2, default=str))
    print(f"[local] wrote {outdir / (out_name + '.mid')} ({len(midi)} bytes)", flush=True)
    print(f"[local] metrics: {json.dumps(metrics, indent=2, default=str)}", flush=True)
