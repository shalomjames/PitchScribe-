# Dettato (Modal) Integration — Architecture Report

Branch: `feature/dettato-modal-integration` (from `main` @ `7d12ad4`).
Goal: replaceable transcription engine only — everything else preserved.

## 1. Existing workflow (traced before changes)

```
Browser (src/utils/mireloClient.ts)
  submitAudioToMirelo() ──POST /api/transcribe/submit──▶ server.ts
    (≤20MB multipart `audio` | >20MB: R2 signed-URL upload → storagePath JSON)
        │  requireUser (Supabase JWT), rate-limit 10/min
        │  handleAudioUpload (multer; limits in handleAudioUpload)
        ▼
server/audioExtractor.ts  extractAudioWithFfmpeg()
    ffmpeg-static: -vn -ac 1 -ar 44100 -c:a libmp3lame -b:a 192k
    (+ optional -ss/-to trim)  →  **MP3 mono 44.1 kHz** buffer
        │
        ├─ duration via music-metadata (jobs.ts getAudioSeconds, ≤900 s),
        │  plan clip limit (free 60 s … tier limits), credits:
        │  startJob() → Supabase `transcription_jobs` row + reserve_credits RPC
        ├─ processed audio persisted to Cloudflare R2
        │  `users/{userId}/songs/{songId}/original.mp3`, `songs` row inserted
        └─ responds {jobId, songId, status:'uploading'} immediately, then
           background: provider submit → attachMireloJob() (job row
           mirelo_job_id + status 'processing')
        ▼
Provider: server/mireloService.ts
  submitMireloJob(): S3-presigned asset upload → instruments detect →
    v2 jobs submit (timing:'performance', tempo fixed, score_pdfs)
  getMireloJobStatus(): poll → retrieveAndProcessMireloMidi():
    download/decode MIDI artifact (MThd check) → src/utils/midiParser.ts
    parseMIDIFile() → tracks/notes/bpm; normalizeMireloResponse() for
    JSON notes/chords/key/tempo fallback + inferChordsFromNotes()
        │
Client polls GET /api/transcribe/status/:jobId (mireloClient.pollMireloJobStatus)
  on succeeded server calls jobs.ts completeJob():
    parseMIDIFile again → note_count/tempo; upload `.mid` to Supabase
    Storage bucket `midi-files` at `{userId}/{jobId}.mid`; upsert
    `midi_files` row; status='succeeded'; finalize_job_credits RPC;
    sheet-music PDF/MusicXML (Mirelo only) rehosted to `sheet-music` bucket
        │
GET /api/transcribe/midi-file/:jobId|download-midi → in-memory cached buffer
Client: convertTranscriptionToSong() → Song{notes,tracks,chords,key,bpm}
  → existing Tone.js player: falling notes, keyboard, transpose,
    speed/tempo/key controls, instrument sounds. (All untouched.)
```

Dead/legacy: `POST /api/transcribe` returns 410; `transcribeWithMirelo()` and
`/api/transcribe/sample` (hard-coded test arpeggio) remain but are not the
live path. Debug routes (`raw-response`, `debug`) gated by
`ENABLE_DEBUG_ROUTES`.

## 2. FFmpeg compatibility verdict: **no change needed**

Existing output = MP3 192 kbps, **mono, 44 100 Hz**.
Dettato (verified in source): pitched stages resample to 16 kHz internally
(`audio.at(16000)`); drums stage needs source ≥ 40 kHz (`a.at(44100)`,
skipped below 40 kHz). 44.1 kHz ≥ 40 kHz ⇒ drums run. Mono/mp3 is fine
(decoded via soundfile/ffmpeg fallback on Modal). The existing extractor,
trim, and concurrency limits are reused byte-for-byte for both providers.
Provider-specific audio adjustment: **none**.

## 3. MIDI compatibility (actual files compared)

Compared `public/mirelo-test.mid` vs Dettato outputs
(`beethoven5-short30.mid` 887 B, `beethoven5-long90.mid` 6450 B):

| Aspect | Mirelo sample | Dettato (pretty_midi) | Handling |
|---|---|---|---|
| Format | SMF type 1, 480 ppq, conductor track | SMF type 1, 220 ppq, conductor track | Existing parser handles both |
| Tempo meta | detected (≈113 BPM in sample) | always 120 BPM (500 000 µs) | Adapter keeps parsed bpm; note times are absolute ms so playback timing stays correct; displayed BPM = 120 (limitation) |
| Time signature | 4/4 | 4/4 (pretty_midi default) | Adapter scans conductor meta (0x58) |
| Key signature | B major present | none | Adapter scans meta (0x59); `key` stays undefined when absent |
| Track names | snake_case (`electric_bass`) | human names (`violin`, `string ensemble`) | Passed through; percussion detected by name contains drum/percussion (existing rule works for `Drums`) |
| Programs/channels | GM program per track, ch 0.. | GM program per track, drums ch 9 | Parser ignores program (name=instrument); raw `.mid` bytes preserved as-is in storage/download, so GM programs survive for external players |
| Notes | note-on/off pairs | note-on/off pairs, 2 voices/key max, performance timing | Parser already flushes overlapping same-pitch notes; durations ≥20 ms floor in parser, ≥30 ms in `normalizedNotesToMIDINotes` |
| Chords | JSON harmonic analysis (+ inference fallback) | none | Adapter reuses existing `inferChordsFromNotes()` (exported) |
| Sheet music | PDF + MusicXML URLs | none | Fields stay undefined; rehost step already no-ops on nulls (documented limitation) |

Raw Dettato `.mid` bytes are stored/served unchanged (like Mirelo's binary
artifact) — nothing is re-encoded or discarded at the adapter boundary.

## 4. What remains unchanged (verified by diff scope)

Frontend player/keyboard/hands/sounds/transpose/speed/key/tempo, upload &
validation, `audioExtractor.ts`, `jobs.ts` (credits/DB/storage/sheet-music
rehost), `auth.ts`, Supabase schema & buckets, R2 audio persistence,
`midiParser.ts`/`midiEncoder.ts`, the entire Mirelo service, all routes'
request/response shapes. `NormalizedTranscription` gains only
`source: 'dettato'` in its union; `ServerConfigResponse` gains two optional
fields. Default provider remains **Mirelo** (`TRANSCRIPTION_PROVIDER`
unset ⇒ existing behaviour, byte-for-byte).

## 5. What changes (minimal adapter)

1. **New `server/dettatoService.ts`** mirroring the Mirelo service surface:
   `submitDettatoJob()` (Modal multipart POST, proxy-token headers from
   env, one retry on gateway 502, 15-min timeout), base64 decode + `MThd`
   validation, parse via existing `parseMIDIFile()`, normalize to
   `NormalizedTranscription` (tracks/notes/chords/tempo/timeSig/key from
   conductor meta), hash-dedup + in-memory caches, `getDettatoJobStatus()`,
   `getDettatoMidiBuffer()`, `getDettatoConfig()`.
2. **`server.ts` provider branch** (only): resolve provider
   (env default; `x-transcription-provider` header honoured **only** when
   `ALLOW_PROVIDER_OVERRIDE=true`, i.e. staging), branch in background
   submit, status polling, and midi-file/download serving — keyed by the
   `dettato_` job-id prefix stored in the existing `mirelo_job_id` column
   (**no schema change**). `/api/transcribe/config` reports the active
   provider (no secrets) + `defaultProvider`/`allowProviderOverride`.
3. **Frontend toggle** (`mireloClient` option + a segmented control above
   Transcribe, rendered only when the server allows override): sends the
   header; no credential exposure, no other UI change.
4. **Staging-only deploy files**: `fly.staging.toml` (separate Fly app),
   `Dockerfile.staging` (bakes `.env.staging` instead of prod
   `.env.production`; production `Dockerfile` untouched), `.env.example`
   keys for the new backend secrets. Staging Supabase/R2 must be separate
   projects/buckets supplied by the user (repo migrations alone are NOT a
   complete fresh schema — base tables were created outside migrations, so
   a staging DB needs a schema export/branch from prod, data-free).

## 6. Security

Modal proxy-token ID/secret live only in backend env
(`MODAL_PROXY_TOKEN_ID/SECRET`, Fly secrets on staging). Never in frontend
bundles (only the public endpoint URL + provider name reach the client,
same as Mirelo `baseUrl` today), never committed. Test tokens used locally
are created scoped to env `main`, kept in `/tmp` files, deleted after use.

## 7. Known limitations for the staging test

- Displayed BPM for Dettato jobs = 120 (MIDI constant); note timing unaffected.
- No sheet-music PDF/MusicXML, no key detection, no chord JSON (inferred).
- Synchronous Modal call inside the background job: client polling hides
  latency; very long songs (15 min cap) may take ~5 min stage time — the
  existing 30-min stale-job sweeper and credit refunds cover failures.
- Instrument naming/grouping quality differs from Mirelo (see Modal report).
