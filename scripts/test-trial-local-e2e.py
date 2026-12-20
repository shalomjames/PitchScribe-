import json, mimetypes, sys, time, urllib.request, uuid
BASE = "http://127.0.0.1:3457"
TINY = "/tmp/opencode/pitchscribe-dettato-lab/test-audio-real/beethoven5-tiny15.mp3"
LONG = "/tmp/opencode/pitchscribe-dettato-lab/test-audio-real/beethoven5-bench180.mp3"

def multipart(path, extra_fields=None, headers=None):
    boundary = "----TrialBench" + uuid.uuid4().hex
    data = open(path, "rb").read()
    fname = path.rsplit("/", 1)[-1]
    body = b""
    for k, v in (extra_fields or {}).items():
        body += f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode()
    body += f"--{boundary}\r\nContent-Disposition: form-data; name=\"audio\"; filename=\"{fname}\"\r\nContent-Type: audio/mpeg\r\n\r\n".encode() + data + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(BASE + "/api/transcribe/submit", data=body, method="POST")
    req.add_header("Content-Type", f"multipart/form-data; boundary={boundary}")
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return r.status, json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode())

def get(path):
    with urllib.request.urlopen(BASE + path, timeout=60) as r:
        return r.status, json.loads(r.read().decode())

def poll(job):
    for _ in range(60):
        time.sleep(4)
        _, d = get(f"/api/transcribe/status/{job}")
        if d.get("status") in ("succeeded", "failed"):
            return d
    return {"status": "timeout"}

fails = []
def check(name, cond, extra=""):
    print(("PASS " if cond else "FAIL ") + name + (f"  {extra}" if extra else ""), flush=True)
    if not cond: fails.append(name)

# 0 limits
_, lim = get("/api/me/limits")
check("trial limits active", lim.get("tier") == "trial" and lim.get("maxClipSeconds") == 60 and (lim.get("trial") or {}).get("active") is True, lim)
check("trial remaining=7 initially", (lim.get("trial") or {}).get("remaining") == 7, lim.get("trial"))

# 1 >60s rejected
code, resp = multipart(LONG)
check("180s rejected 413 clip_too_long (trial)", code == 413 and resp.get("code") == "clip_too_long" and resp.get("tier") == "trial", f"{code} {resp}")

# 2 failure does not consume: mirelo override (no key -> background fails)
code, resp = multipart(TINY, headers={"x-transcription-provider": "mirelo"})
check("fail-case submit accepted", code == 200, f"{code} {resp}")
st = poll(resp["jobId"]) if code == 200 else {}
check("fail-case job failed", st.get("status") == "failed", st)
_, lim = get("/api/me/limits")
check("failure did not consume (remaining=7)", (lim.get("trial") or {}).get("remaining") == 7, lim.get("trial"))

# 3 seven successes
for i in range(1, 8):
    code, resp = multipart(TINY)
    if code != 200:
        check(f"success #{i} submit", False, f"{code} {resp}")
        break
    st = poll(resp["jobId"])
    check(f"success #{i} completed", st.get("status") == "succeeded", st.get("status"))
    _, lim = get("/api/me/limits")
    check(f"remaining after #{i} = {7-i}", (lim.get("trial") or {}).get("remaining") == 7 - i, lim.get("trial"))

# 4 eighth rejected
code, resp = multipart(TINY)
check("8th rejected 402 trial_exhausted", code == 402 and resp.get("code") == "trial_exhausted", f"{code} {resp}")

print("ALL PASS" if not fails else f"{len(fails)} FAILURES: {fails}")
sys.exit(1 if fails else 0)
