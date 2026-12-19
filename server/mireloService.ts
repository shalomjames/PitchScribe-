import crypto from 'crypto';
import http from 'http';
import https from 'https';
import { 
  NormalizedTranscription, 
  NormalizedTrack, 
  NormalizedNote, 
  NormalizedChord,
  TranscriptionDebugInfo,
  normalizedNotesToMIDINotes
} from '../src/types/transcription.js';
import { parseMIDIFile, ParsedMIDITrack } from '../src/utils/midiParser.js';
import { createMIDIFileBuffer, EncodableTrack } from '../src/utils/midiEncoder.js';

export interface MireloConfig {
  apiKey?: string;
  baseUrl: string;
}

export function parsePitch(val: any): number | null {
  if (val === undefined || val === null) return null;
  if (typeof val === 'number' && !isNaN(val)) {
    const rounded = Math.round(val);
    return rounded >= 0 && rounded <= 127 ? rounded : null;
  }
  const str = String(val).trim();
  if (!str) return null;

  if (/^\d+$/.test(str)) {
    const num = parseInt(str, 10);
    return num >= 0 && num <= 127 ? num : null;
  }

  const match = str.match(/^([A-Ga-g])([#b♯♭]?)(-?\d+)$/);
  if (match) {
    const noteLetter = match[1].toUpperCase();
    const accidental = match[2];
    const octave = parseInt(match[3], 10);

    const basePitches: Record<string, number> = {
      'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11
    };

    let semitone = basePitches[noteLetter];
    if (semitone === undefined) return null;

    if (accidental === '#' || accidental === '♯') semitone += 1;
    else if (accidental === 'b' || accidental === '♭') semitone -= 1;

    const midiPitch = (octave + 1) * 12 + semitone;
    return midiPitch >= 0 && midiPitch <= 127 ? midiPitch : null;
  }

  return null;
}

export function getMireloConfig(): MireloConfig {
  const apiKey = process.env.MIRELO_API_KEY?.trim() || undefined;
  if (!apiKey) {
    console.warn('[Mirelo:Config] Warning: MIRELO_API_KEY environment variable is missing or empty.');
  }
  const baseUrl = (process.env.MIRELO_BASE_URL || 'https://api.mirelo.ai').replace(/\/+$/, '');
  return { apiKey, baseUrl };
}

export interface MireloMidiDebugInfo {
  jobId: string;
  status: string;
  hasMidiUrl: boolean;
  midiUrl: string | null;
  midiDomain: string | null;
  sourceType: 'official_url' | 'base64' | 'encoded_fallback' | 'none';
  sourcePath: string | null;
  httpStatus: number | null;
  contentType: string | null;
  contentLength: string | null;
  fileSizeBytes: number | null;
  hasMThdSignature: boolean;
  firstFourBytesHex: string | null;
  firstFourBytesAscii: string | null;
  first16BytesHex: string | null;
  payloadPreviewText: string | null;
  isBinaryObtained: boolean;
  parsedSuccessfully: boolean;
  numTracks: number | null;
  totalNotes: number | null;
  durationMs: number | null;
  firstNotes: Array<{ pitch: number; noteName: string; timeMs: number; durationMs: number; velocity: number }> | null;
  parserError: string | null;
  rawResponseKeys: string[];
}

// In-memory caches
const completedJobsCache = new Map<string, NormalizedTranscription>();
const jobMetadataCache = new Map<string, { fileName: string; mimeType: string; createdAt: number }>();
const failedJobsCache = new Map<string, string>();
const rawResponseCache = new Map<string, any>();
const rawMidiBufferCache = new Map<string, Buffer>();
const midiDebugCache = new Map<string, MireloMidiDebugInfo>();

// Deduplication maps to prevent duplicate credit spend
const audioHashToJobId = new Map<string, string>();
const jobStateMap = new Map<string, 'pending' | 'processing' | 'succeeded' | 'failed'>();

export interface ArtifactCandidate {
  type: 'url' | 'base64';
  value: string;
  path: string;
}

/**
 * Deep inspection of Mirelo API raw response to locate the official MIDI artifact.
 * Inspects all known top-level and nested properties.
 */
export function findMireloMidiArtifactCandidates(raw: any): ArtifactCandidate[] {
  if (!raw || typeof raw !== 'object') return [];
  const candidates: ArtifactCandidate[] = [];
  const visited = new Set<any>();

  function search(obj: any, currentPath: string, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 8 || visited.has(obj)) return;
    visited.add(obj);

    if (Array.isArray(obj)) {
      obj.forEach((item, idx) => search(item, `${currentPath}[${idx}]`, depth + 1));
      return;
    }

    for (const key of Object.keys(obj)) {
      const val = obj[key];
      const p = currentPath ? `${currentPath}.${key}` : key;

      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || (trimmed.startsWith('/') && trimmed.length > 2)) {
          let pathnameLower = trimmed.toLowerCase();
          try {
            pathnameLower = new URL(trimmed.startsWith('http') ? trimmed : `https://api.mirelo.ai${trimmed}`).pathname.toLowerCase();
          } catch (_) {}
          const pathKeyLower = p.toLowerCase();
          const isNonMidiArtifact =
            pathnameLower.endsWith('.png') ||
            pathnameLower.endsWith('.jpg') ||
            pathnameLower.endsWith('.jpeg') ||
            pathnameLower.endsWith('.svg') ||
            pathnameLower.endsWith('.html') ||
            pathnameLower.endsWith('.pdf') ||
            pathnameLower.endsWith('.xml') ||
            pathnameLower.endsWith('.musicxml') ||
            pathnameLower.endsWith('.mxl') ||
            pathKeyLower.includes('score_pdf') ||
            pathKeyLower.includes('sheet_music') ||
            pathKeyLower.includes('musicxml');
          if (!isNonMidiArtifact) {
            candidates.push({ type: 'url', value: trimmed, path: p });
          }
        } else if (trimmed.startsWith('data:audio/midi;base64,') || (trimmed.startsWith('TVRo') && trimmed.length > 20)) {
          candidates.push({ type: 'base64', value: trimmed, path: p });
        }
      } else if (val && typeof val === 'object') {
        search(val, p, depth + 1);
      }
    }
  }

  search(raw, 'raw');

  const uniqueMap = new Map<string, ArtifactCandidate>();
  for (const c of candidates) {
    if (!uniqueMap.has(c.value)) {
      uniqueMap.set(c.value, c);
    }
  }
  const result = Array.from(uniqueMap.values());

  result.sort((a, b) => {
    const aLower = a.value.toLowerCase();
    const bLower = b.value.toLowerCase();
    const aIsMidi = aLower.includes('.mid') || aLower.includes('midi');
    const bIsMidi = bLower.includes('.mid') || bLower.includes('midi');
    if (aIsMidi && !bIsMidi) return -1;
    if (!aIsMidi && bIsMidi) return 1;
    return 0;
  });

  return result;
}

/**
 * Extracts the sheet music PDF URL from Mirelo's transcription response.
 * Prioritizes full score PDFs over individual instrument parts, and handles missing URLs gracefully.
 */
export function extractSheetMusicPdfUrlFromRawResponse(raw: any): string | null {
  if (!raw || typeof raw !== 'object') return null;

  const pdfCandidates: Array<{ url: string; priority: number }> = [];
  const visited = new Set<any>();

  const scoreCandidate = (url: string, keyPath: string): number => {
    const lowerUrl = url.toLowerCase();
    const lowerPath = keyPath.toLowerCase();
    let pathname = lowerUrl;
    try {
      pathname = new URL(url).pathname.toLowerCase();
    } catch (_) {}

    if (
      pathname.endsWith('.mid') ||
      pathname.endsWith('.midi') ||
      pathname.endsWith('.xml') ||
      pathname.endsWith('.musicxml') ||
      pathname.endsWith('.mxl') ||
      pathname.endsWith('.png') ||
      pathname.endsWith('.jpg') ||
      pathname.endsWith('.mp3') ||
      pathname.endsWith('.wav')
    ) {
      return -1;
    }

    const isPdfExt = pathname.endsWith('.pdf');
    const isPdfPath = lowerPath.includes('pdf') || lowerPath.includes('score_pdf') || lowerPath.includes('sheet_music');
    if (!isPdfExt && !isPdfPath) return -1;

    let priority = 10;
    if (isPdfExt) priority += 20;
    if (lowerPath.includes('score_pdf') || lowerPath.includes('sheet_music_pdf')) priority += 30;
    if (lowerPath.includes('full_score') || lowerPath.includes('full') || lowerUrl.includes('full_score') || lowerUrl.includes('full-score')) priority += 40;
    if (lowerPath.endsWith('.score') || lowerPath.endsWith('.pdf') || lowerPath.endsWith('.url')) priority += 10;
    if (lowerPath.includes('piano') || lowerPath.includes('keyboard')) priority += 5;
    if (lowerPath.includes('tab') || lowerPath.includes('guitar') || lowerPath.includes('drum')) priority -= 5;
    return priority;
  };

  const scan = (obj: any, currentPath: string, depth = 0) => {
    if (!obj || typeof obj !== 'object' || depth > 8 || visited.has(obj)) return;
    visited.add(obj);

    if (Array.isArray(obj)) {
      obj.forEach((item, idx) => {
        if (typeof item === 'string') {
          const trimmed = item.trim();
          if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
            const pScore = scoreCandidate(trimmed, `${currentPath}[${idx}]`);
            if (pScore > 0) pdfCandidates.push({ url: trimmed, priority: pScore });
          }
        } else if (item && typeof item === 'object') {
          scan(item, `${currentPath}[${idx}]`, depth + 1);
        }
      });
      return;
    }

    for (const key of Object.keys(obj)) {
      const val = obj[key];
      const nextPath = currentPath ? `${currentPath}.${key}` : key;
      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
          const pScore = scoreCandidate(trimmed, nextPath);
          if (pScore > 0) pdfCandidates.push({ url: trimmed, priority: pScore });
        }
      } else if (val && typeof val === 'object') {
        scan(val, nextPath, depth + 1);
      }
    }
  };

  scan(raw, 'raw');

  if (pdfCandidates.length === 0) return null;
  pdfCandidates.sort((a, b) => b.priority - a.priority);
  return pdfCandidates[0].url;
}

/**
 * Extracts the MusicXML URL (.musicxml, .xml, .mxl) from Mirelo's transcription response.
 * Prioritizes full/optimized MusicXML scores over individual instrument parts.
 */
export function extractMusicXmlUrlFromRawResponse(raw: any): string | null {
  if (!raw || typeof raw !== 'object') return null;

  const { baseUrl } = getMireloConfig();
  const xmlCandidates: Array<{ url: string; priority: number }> = [];
  const visited = new Set<any>();

  const normalizeCandidateUrl = (rawStr: string): string | null => {
    const trimmed = rawStr.trim();
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      return trimmed;
    }
    if (trimmed.startsWith('/') && trimmed.length > 2) {
      return `${baseUrl}${trimmed}`;
    }
    return null;
  };

  const scoreCandidate = (url: string, keyPath: string): number => {
    const lowerUrl = url.toLowerCase();
    const lowerPath = keyPath.toLowerCase();
    let pathname = lowerUrl;
    try {
      pathname = new URL(url).pathname.toLowerCase();
    } catch (_) {}

    if (
      pathname.endsWith('.mid') ||
      pathname.endsWith('.midi') ||
      pathname.endsWith('.pdf') ||
      pathname.endsWith('.png') ||
      pathname.endsWith('.jpg') ||
      pathname.endsWith('.jpeg') ||
      pathname.endsWith('.svg') ||
      pathname.endsWith('.html') ||
      pathname.endsWith('.json') ||
      pathname.endsWith('.mp3') ||
      pathname.endsWith('.wav')
    ) {
      return -1;
    }

    const isMusicXmlExt = pathname.endsWith('.musicxml') || pathname.endsWith('.mxl');
    const isXmlExt = pathname.endsWith('.xml');
    const isXmlPath =
      lowerPath.includes('musicxml') ||
      lowerPath.includes('music_xml') ||
      /(^|\.)xml($|\.|_)/.test(lowerPath);

    if (!isMusicXmlExt && !isXmlExt && !isXmlPath) return -1;

    let priority = 10;
    if (isMusicXmlExt) priority += 40;
    else if (isXmlExt) priority += 20;
    if (lowerPath.includes('musicxml') || lowerPath.includes('music_xml')) priority += 35;
    if (lowerPath.includes('optimized') || lowerUrl.includes('optimized')) priority += 15;
    if (
      lowerPath.includes('full_score') ||
      lowerPath.includes('full') ||
      lowerUrl.includes('full_score') ||
      lowerUrl.includes('full-score')
    ) {
      priority += 30;
    }
    if (lowerPath.endsWith('.score') || lowerPath.endsWith('.musicxml') || lowerPath.endsWith('.xml') || lowerPath.endsWith('.url')) {
      priority += 10;
    }
    if (lowerPath.includes('piano') || lowerPath.includes('keyboard')) priority += 5;
    if (lowerPath.includes('tab') || lowerPath.includes('guitar') || lowerPath.includes('drum')) priority -= 5;
    return priority;
  };

  const scan = (obj: any, currentPath: string, depth = 0) => {
    if (!obj || typeof obj !== 'object' || depth > 8 || visited.has(obj)) return;
    visited.add(obj);

    if (Array.isArray(obj)) {
      obj.forEach((item, idx) => {
        if (typeof item === 'string') {
          const url = normalizeCandidateUrl(item);
          if (url) {
            const pScore = scoreCandidate(url, `${currentPath}[${idx}]`);
            if (pScore > 0) xmlCandidates.push({ url, priority: pScore });
          }
        } else if (item && typeof item === 'object') {
          scan(item, `${currentPath}[${idx}]`, depth + 1);
        }
      });
      return;
    }

    for (const key of Object.keys(obj)) {
      const val = obj[key];
      const nextPath = currentPath ? `${currentPath}.${key}` : key;
      if (typeof val === 'string') {
        const url = normalizeCandidateUrl(val);
        if (url) {
          const pScore = scoreCandidate(url, nextPath);
          if (pScore > 0) xmlCandidates.push({ url, priority: pScore });
        }
      } else if (val && typeof val === 'object') {
        scan(val, nextPath, depth + 1);
      }
    }
  };

  scan(raw, 'raw');

  if (xmlCandidates.length === 0) return null;
  xmlCandidates.sort((a, b) => b.priority - a.priority);
  return xmlCandidates[0].url;
}

function isDisallowedArtifactHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  // Block IPv4 loopback, private, link-local, and unspecified ranges
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    const parts = host.split('.').map(Number);
    if (parts.some(p => isNaN(p) || p < 0 || p > 255)) return true;
    if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  }
  // Block IPv6 loopback, link-local, unique-local
  if (host === '::1' || host === '::' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
    return true;
  }
  return false;
}

/**
 * Downloads a sheet music artifact (MusicXML or PDF) from a Mirelo-provided URL
 * while the URL is fresh, validating scheme/host and payload signature.
 */
export async function downloadMireloArtifactBuffer(
  rawUrl: string,
  kind: 'musicxml' | 'pdf'
): Promise<{ buffer: Buffer; contentType: string; extension: string } | null> {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    console.warn(`[Mirelo:Artifact] Invalid ${kind} URL provided.`);
    return null;
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    console.warn(`[Mirelo:Artifact] Blocked non-HTTP(S) ${kind} URL scheme: ${parsedUrl.protocol}`);
    return null;
  }

  if (isDisallowedArtifactHost(parsedUrl.hostname)) {
    console.warn(`[Mirelo:Artifact] Blocked disallowed host for ${kind}: ${parsedUrl.hostname}`);
    return null;
  }

  const { apiKey } = getMireloConfig();
  const MAX_BYTES = 50 * 1024 * 1024; // 50MB safety ceiling

  const fetchWithTimeout = async (headers?: Record<string, string>) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      return await fetch(parsedUrl.toString(), {
        headers,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  let res: Response | null = null;
  try {
    res = await fetchWithTimeout();
  } catch (err: any) {
    console.warn(`[Mirelo:Artifact] Direct fetch failed for ${kind}: ${err?.message}`);
  }

  if ((!res || res.status === 401 || res.status === 403) && apiKey) {
    try {
      res = await fetchWithTimeout({ Authorization: `Bearer ${apiKey}` });
    } catch (err: any) {
      console.warn(`[Mirelo:Artifact] Auth fetch failed for ${kind}: ${err?.message}`);
    }
  }

  if (!res || !res.ok) {
    console.warn(`[Mirelo:Artifact] Failed to download ${kind} (HTTP ${res?.status ?? 'network'})`);
    return null;
  }

  const contentLengthHeader = res.headers.get('content-length');
  if (contentLengthHeader && Number(contentLengthHeader) > MAX_BYTES) {
    console.warn(`[Mirelo:Artifact] ${kind} exceeds max size (${contentLengthHeader} bytes)`);
    return null;
  }

  const ab = await res.arrayBuffer();
  if (ab.byteLength === 0 || ab.byteLength > MAX_BYTES) {
    return null;
  }

  const buffer = Buffer.from(ab);

  if (kind === 'pdf') {
    const headerSlice = buffer.subarray(0, Math.min(16, buffer.length)).toString('utf-8');
    if (!headerSlice.includes('%PDF')) {
      console.warn(`[Mirelo:Artifact] Downloaded PDF payload missing %PDF signature.`);
      return null;
    }
    return {
      buffer,
      contentType: 'application/pdf',
      extension: 'pdf',
    };
  }

  // MusicXML can be uncompressed XML or compressed .mxl (ZIP starting with PK)
  const isZipMxl = buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4B;
  if (isZipMxl) {
    return {
      buffer,
      contentType: 'application/vnd.recordare.musicxml',
      extension: 'mxl',
    };
  }

  const textHead = buffer.subarray(0, Math.min(2048, buffer.length)).toString('utf-8').trimStart();
  const looksLikeMusicXml =
    textHead.startsWith('<?xml') ||
    textHead.includes('<score-partwise') ||
    textHead.includes('<score-timewise') ||
    textHead.includes('<opus');

  if (!looksLikeMusicXml) {
    console.warn(`[Mirelo:Artifact] Downloaded MusicXML payload did not look like valid XML or MXL.`);
    return null;
  }

  return {
    buffer,
    contentType: 'application/vnd.recordare.musicxml+xml',
    extension: 'musicxml',
  };
}

export function logMireloTimingSubdivision(_context: string, _responseObj: any): void {
  // Structured timing and tempo metadata is parsed directly in normalizeMireloResponse.
}

export function extractMidiUrlFromRawResponse(raw: any): string | null {
  const candidates = findMireloMidiArtifactCandidates(raw);
  const urlCandidate = candidates.find(c => c.type === 'url');
  return urlCandidate ? urlCandidate.value : null;
}

export function cleanJobId(rawId?: string | null): string {
  if (!rawId) return '';
  let cleaned = String(rawId).trim();
  while (/^job[:_\s]*/i.test(cleaned)) {
    cleaned = cleaned.replace(/^job[:_\s]*/i, '').trim();
  }
  return cleaned;
}

export function getMireloRawResponse(rawJobId: string): any {
  const jobId = cleanJobId(rawJobId);
  return rawResponseCache.get(jobId) || null;
}

export function getMireloMidiBuffer(rawJobId: string): Buffer | null {
  const jobId = cleanJobId(rawJobId);
  const cached = rawMidiBufferCache.get(jobId);
  if (cached && cached.length >= 14) {
    const isMThd = cached[0] === 0x4D && cached[1] === 0x54 && cached[2] === 0x68 && cached[3] === 0x64;
    if (isMThd) {
      return cached;
    }
  }

  // Fallback: If not found or invalid, check if completedJobsCache has normalized notes to encode on-the-fly
  const completed = completedJobsCache.get(jobId);
  if (completed) {
    try {
      const encodableTracks: EncodableTrack[] = (completed.tracks && completed.tracks.length > 0)
        ? completed.tracks.map((t, idx) => ({
            name: t.name,
            notes: normalizedNotesToMIDINotes(t.notes || []),
            channel: idx % 16,
          }))
        : [];
      
      const midiNotes = normalizedNotesToMIDINotes(completed.notes || []);
      const ab = createMIDIFileBuffer(
        midiNotes,
        completed.tempo || 120,
        completed.title || 'Mirelo Transcription',
        encodableTracks.length > 1 ? encodableTracks : undefined
      );
      const buf = Buffer.from(ab);
      rawMidiBufferCache.set(jobId, buf);
      return buf;
    } catch (err: any) {
      console.error(`[Mirelo:BufferError] Failed to generate fallback MIDI buffer for ${jobId}:`, err.message);
    }
  }

  return null;
}

export function getMireloMidiDebug(rawJobId: string): MireloMidiDebugInfo | null {
  const jobId = cleanJobId(rawJobId);
  return midiDebugCache.get(jobId) || null;
}

export interface SubmitJobResult {
  jobId: string;
  status: 'processing' | 'succeeded';
  fileName: string;
  data?: NormalizedTranscription;
  debugInfo?: TranscriptionDebugInfo;
}

export interface JobStatusResult {
  jobId: string;
  status: 'queued' | 'processing' | 'succeeded' | 'failed';
  progress?: number;
  message?: string;
  data?: NormalizedTranscription;
  midiDebug?: MireloMidiDebugInfo;
  debugInfo?: TranscriptionDebugInfo;
  error?: string;
}

/**
 * Downloads / decodes the official MIDI artifact, rigorously verifies the MThd header,
 * and parses the binary into real multi-track MIDI data.
 */
export async function retrieveAndProcessMireloMidi(
  jobId: string,
  rawResult: any,
  fileName: string,
  normalized: NormalizedTranscription
): Promise<{ debugInfo: MireloMidiDebugInfo; parsedTracks?: ParsedMIDITrack[]; parsedNotes?: any[]; durationMs?: number; bpm?: number }> {
  const { apiKey } = getMireloConfig();
  rawResponseCache.set(jobId, rawResult);

  const rawKeys = Object.keys(rawResult || {});
  const candidates = findMireloMidiArtifactCandidates(rawResult);

  let chosenCandidate: ArtifactCandidate | null = null;
  let binaryBuffer: Buffer | null = null;
  let httpStatus: number | null = null;
  let contentType: string | null = null;
  let contentLength: string | null = null;
  let midiDomain: string | null = null;
  let lastFetchError: string | null = null;
  let payloadPreviewText: string | null = null;

  // Attempt each candidate until a valid binary buffer is obtained
  for (const candidate of candidates) {
    if (candidate.type === 'base64') {
      try {
        let b64Str = candidate.value;
        if (b64Str.startsWith('data:')) {
          b64Str = b64Str.split(',')[1] || b64Str;
        }
        const decoded = Buffer.from(b64Str, 'base64');
        if (decoded.length >= 14 && decoded[0] === 0x4D && decoded[1] === 0x54 && decoded[2] === 0x68 && decoded[3] === 0x64) {
          chosenCandidate = candidate;
          binaryBuffer = decoded;
          httpStatus = 200;
          contentType = 'audio/midi;base64';
          contentLength = String(decoded.length);
          break;
        }
      } catch (err: any) {
        console.warn(`[Mirelo:Base64Error] Failed decoding candidate ${candidate.path}: ${err.message}`);
      }
    } else if (candidate.type === 'url') {
      const url = candidate.value;
      try {
        const u = new URL(url.startsWith('http') ? url : `https://api.mirelo.ai${url}`);
        midiDomain = u.hostname;
      } catch (_) {
        midiDomain = 'Mirelo Storage';
      }

      // Strategy: Presigned S3/GCS URLs will fail with HTTP 400 if Bearer Authorization header is passed.
      // 1. First fetch without Auth header
      let res: Response | null = null;
      try {
        res = await fetch(url);
      } catch (fErr: any) {
        console.warn(`[Mirelo:Fetch] Direct fetch failed for ${url}: ${fErr.message}`);
      }

      // 2. If 401 / 403 or failed, and apiKey is available, try with Auth header
      if ((!res || res.status === 401 || res.status === 403) && apiKey) {
        try {
          res = await fetch(url, {
            headers: { 'Authorization': `Bearer ${apiKey}` },
          });
        } catch (fErr: any) {
          console.warn(`[Mirelo:Fetch] Auth fetch failed for ${url}: ${fErr.message}`);
        }
      }

      if (res) {
        httpStatus = res.status;
        contentType = res.headers.get('content-type');
        contentLength = res.headers.get('content-length');

        if (res.ok) {
          const ab = await res.arrayBuffer();
          const buf = Buffer.from(ab);

          // Check if the response is actually binary MIDI ('MThd')
          const isMThd = buf.length >= 14 && buf[0] === 0x4D && buf[1] === 0x54 && buf[2] === 0x68 && buf[3] === 0x64;

          if (isMThd) {
            chosenCandidate = candidate;
            binaryBuffer = buf;
            break;
          } else {
            // Check if downloaded content was Base64 encoded MIDI text
            const textContent = buf.toString('utf-8', 0, Math.min(buf.length, 500)).trim();
            if (textContent.startsWith('TVRo') || textContent.startsWith('data:audio/midi;base64,')) {
              let cleanB64 = textContent;
              if (cleanB64.startsWith('data:')) cleanB64 = cleanB64.split(',')[1] || cleanB64;
              const decoded = Buffer.from(cleanB64, 'base64');
              if (decoded.length >= 14 && decoded[0] === 0x4D && decoded[1] === 0x54 && decoded[2] === 0x68 && decoded[3] === 0x64) {
                chosenCandidate = candidate;
                binaryBuffer = decoded;
                break;
              }
            }

            // Not MThd — capture diagnostic preview
            payloadPreviewText = textContent.slice(0, 200);
            const hexDump = buf.subarray(0, Math.min(buf.length, 16)).toString('hex');
            lastFetchError = `Invalid header signature: expected "MThd" (0x4D 0x54 0x68 0x64), but received "${buf.toString('utf-8', 0, 4)}" (hex: ${hexDump}). Payload appears to be ${contentType || 'non-MIDI'}.`;
            console.warn(`[Mirelo:ValidateHeader] Candidate ${candidate.path} failed signature check: ${lastFetchError}`);
          }
        } else {
          lastFetchError = `HTTP ${res.status} fetching ${candidate.path} from ${midiDomain}`;
        }
      }
    }
  }

  let hasMThdSignature = false;
  let isBinaryObtained = false;
  let parsedSuccessfully = false;
  let numTracks: number | null = null;
  let totalNotes: number | null = null;
  let durationMs: number | null = null;
  let firstNotes: Array<{ pitch: number; noteName: string; timeMs: number; durationMs: number; velocity: number }> | null = null;
  let parserError: string | null = null;
  let parsedTracks: ParsedMIDITrack[] | undefined = undefined;
  let parsedNotes: any[] | undefined = undefined;
  let bpm: number | undefined = undefined;

  let firstFourBytesHex: string | null = null;
  let firstFourBytesAscii: string | null = null;
  let first16BytesHex: string | null = null;

  // If a valid official binary was retrieved:
  if (binaryBuffer && binaryBuffer.length >= 14) {
    firstFourBytesHex = binaryBuffer.subarray(0, 4).toString('hex').toUpperCase().match(/../g)?.join(' ') || null;
    firstFourBytesAscii = binaryBuffer.subarray(0, 4).toString('utf-8');
    first16BytesHex = binaryBuffer.subarray(0, Math.min(16, binaryBuffer.length)).toString('hex').toUpperCase().match(/../g)?.join(' ') || null;

    hasMThdSignature = binaryBuffer[0] === 0x4D && binaryBuffer[1] === 0x54 && binaryBuffer[2] === 0x68 && binaryBuffer[3] === 0x64;

    if (hasMThdSignature) {
      try {
        const ab = binaryBuffer.buffer.slice(
          binaryBuffer.byteOffset,
          binaryBuffer.byteOffset + binaryBuffer.byteLength
        ) as ArrayBuffer;

        const parsed = parseMIDIFile(ab, fileName);
        if (parsed.notes.length > 0) {
          isBinaryObtained = true;
          parsedSuccessfully = true;
          numTracks = parsed.numTracks;
          totalNotes = parsed.notes.length;
          durationMs = parsed.durationMs;
          parsedTracks = parsed.tracks;
          parsedNotes = parsed.notes;
          bpm = parsed.bpm;

          rawMidiBufferCache.set(jobId, binaryBuffer);

          const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
          firstNotes = parsed.notes.slice(0, 5).map(n => ({
            pitch: n.note,
            noteName: `${NOTE_NAMES[n.note % 12]}${Math.floor(n.note / 12) - 1}`,
            timeMs: Math.round(n.time),
            durationMs: Math.round(n.duration),
            velocity: n.velocity,
          }));
        } else {
          parserError = 'Downloaded MIDI artifact contained 0 notes.';
        }
      } catch (pErr: any) {
        parsedSuccessfully = false;
        parserError = `parseMIDIFile error: ${pErr.message}`;
        console.error(`[Mirelo:ParserError]`, parserError);
      }
    }
  }

  // Strict check: Throw an error if no valid binary MIDI artifact with >0 notes could be retrieved from Mirelo
  if (!isBinaryObtained || !binaryBuffer || !parsedNotes || parsedNotes.length === 0) {
    const errDetail = parserError || lastFetchError || "No valid binary MIDI artifact ('MThd') could be retrieved from Mirelo";
    throw new Error(errDetail);
  }

  const debugInfo: MireloMidiDebugInfo = {
    jobId,
    status: 'succeeded',
    hasMidiUrl: Boolean(chosenCandidate && chosenCandidate.type === 'url'),
    midiUrl: chosenCandidate && chosenCandidate.type === 'url' ? chosenCandidate.value : null,
    midiDomain,
    sourceType: chosenCandidate 
      ? (chosenCandidate.type === 'url' ? 'official_url' : 'base64') 
      : (isBinaryObtained ? 'encoded_fallback' : 'none'),
    sourcePath: chosenCandidate?.path || null,
    httpStatus,
    contentType,
    contentLength,
    fileSizeBytes: binaryBuffer ? binaryBuffer.length : null,
    hasMThdSignature,
    firstFourBytesHex,
    firstFourBytesAscii,
    first16BytesHex,
    payloadPreviewText,
    isBinaryObtained,
    parsedSuccessfully,
    numTracks,
    totalNotes,
    durationMs,
    firstNotes,
    parserError: parserError || lastFetchError,
    rawResponseKeys: rawKeys,
  };

  midiDebugCache.set(jobId, debugInfo);
  return { debugInfo, parsedTracks, parsedNotes, durationMs: durationMs || undefined, bpm };
}

// Helper to construct exact multipart/form-data Buffer with file as final part for AWS S3 Presigned POST
function buildS3MultipartBody(
  fields: Record<string, string>,
  fileBuffer: Buffer,
  fileName: string,
  fileMime: string
): { body: Buffer; boundary: string } {
  const boundary = `----MireloFormBoundary${Date.now().toString(36)}${Math.random().toString(36).substring(2)}`;
  const parts: Buffer[] = [];

  // In AWS S3 Presigned POST, all fields MUST precede the file part
  for (const [key, value] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`));
  }

  const effectiveMime = fields['Content-Type'] || fileMime || 'audio/wav';
  const cleanFileName = (fileName || 'audio.wav').replace(/["\r\n]/g, '_');

  parts.push(Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${cleanFileName}"\r\nContent-Type: ${effectiveMime}\r\n\r\n`
  ));
  parts.push(fileBuffer);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));

  return {
    body: Buffer.concat(parts),
    boundary,
  };
}

// Uploads file buffer directly to S3 Presigned URL using rock-solid native Node https/http request with exact Content-Length
async function uploadBufferToS3(
  uploadUrl: string,
  fields: Record<string, string>,
  fileBuffer: Buffer,
  fileName: string,
  fileMime: string,
  timeoutMs: number = 300000
): Promise<{ status: number; text: string }> {
  const isPostWithFields = fields && Object.keys(fields).length > 0;

  let requestBody: Buffer;
  let contentType: string;
  let method: string;

  if (isPostWithFields) {
    const { body, boundary } = buildS3MultipartBody(fields, fileBuffer, fileName, fileMime);
    requestBody = body;
    contentType = `multipart/form-data; boundary=${boundary}`;
    method = 'POST';
  } else {
    requestBody = fileBuffer;
    contentType = fileMime || 'audio/wav';
    method = 'PUT';
  }

  const contentLength = requestBody.length;

  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(uploadUrl);
    } catch (e: any) {
      return reject(new Error(`Invalid S3 upload URL: ${e?.message || uploadUrl}`));
    }

    const transport = parsedUrl.protocol === 'http:' ? http : https;
    const req = transport.request(
      parsedUrl,
      {
        method,
        headers: {
          'Content-Type': contentType,
          'Content-Length': contentLength.toString(),
          'Connection': 'keep-alive',
        },
        family: 4, // Prevent IPv6 network drops in cloud containers
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          const respText = Buffer.concat(chunks).toString('utf-8');
          const status = res.statusCode || 0;
          if (status >= 200 && status < 300) {
            resolve({ status, text: respText });
          } else {
            const xmlMsgMatch = respText.match(/<Message>(.*?)<\/Message>/i);
            const xmlCodeMatch = respText.match(/<Code>(.*?)<\/Code>/i);
            const detail = xmlMsgMatch
              ? `${xmlCodeMatch ? xmlCodeMatch[1] + ': ' : ''}${xmlMsgMatch[1]}`
              : respText.slice(0, 300);
            reject(new Error(`S3 upload error (HTTP ${status}): ${detail}`));
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`S3 upload timed out after ${Math.round(timeoutMs / 1000)}s`));
    });

    req.on('error', (err: any) => {
      const codeStr = err.code ? `[${err.code}] ` : '';
      reject(new Error(`S3 network error: ${codeStr}${err.message}`));
    });

    req.write(requestBody);
    req.end();
  });
}

/**
 * Submits an audio recording to Mirelo Audio-to-MIDI Pro.
 * Includes deduplication by audio hash to prevent duplicate paid requests.
 */
export async function submitMireloJob(
  audioBuffer: Buffer,
  fileName: string,
  mimeType: string
): Promise<SubmitJobResult> {
  const { apiKey, baseUrl } = getMireloConfig();

  const safeFileName = (fileName || 'audio.wav').replace(/[^\w.-]/g, '_');
  const cleanMime = (mimeType && mimeType.includes('/')) ? mimeType.split(';')[0].trim().toLowerCase() : 'audio/wav';

  // Compute audio content hash for deduplication
  const audioHash = crypto.createHash('sha256').update(audioBuffer).digest('hex');

  if (audioHashToJobId.has(audioHash)) {
    const existingJobId = audioHashToJobId.get(audioHash)!;
    const existingState = jobStateMap.get(existingJobId);

    if (existingState === 'succeeded' && completedJobsCache.has(existingJobId)) {
      const cached = completedJobsCache.get(existingJobId)!;
      return {
        jobId: existingJobId,
        status: 'succeeded',
        fileName: safeFileName,
        data: cached,
        debugInfo: cached.debugInfo,
      };
    }

    if (existingState === 'processing' || existingState === 'pending') {
      return {
        jobId: existingJobId,
        status: 'processing',
        fileName: safeFileName,
      };
    }
  }

  if (!apiKey) {
    const errMsg = 'MIRELO_API_KEY environment variable is not configured on the server.';
    console.error(`[Mirelo:AuthError] ${errMsg}`);
    throw new Error(errMsg);
  }

  // Step 1 & 2: Create Mirelo v3 Asset Ticket and upload bytes directly to S3
  const maxUploadAttempts = 3;
  let ticketData: { id: string; upload_url: string; fields?: Record<string, string> } | null = null;
  let lastUploadErr = '';

  for (let attempt = 1; attempt <= maxUploadAttempts; attempt++) {
    try {
      const assetTicketRes = await fetch(`${baseUrl}/v3/assets`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ content_type: cleanMime }),
      });

      if (!assetTicketRes.ok) {
        const ticketErr = await assetTicketRes.text();
        console.warn(`[Mirelo:Upload] /v3/assets returned ${assetTicketRes.status}: ${ticketErr}`);
        throw new Error(`Mirelo asset creation error (${assetTicketRes.status}): ${ticketErr}`);
      }

      ticketData = await assetTicketRes.json() as { 
        id: string; 
        upload_url: string; 
        fields?: Record<string, string>;
      };

      if (!ticketData?.upload_url || !ticketData?.id) {
        throw new Error('Mirelo did not return a valid asset upload ticket.');
      }

      let uploadUrl = ticketData.upload_url;
      if (uploadUrl.startsWith('/')) {
        uploadUrl = `${baseUrl.replace(/\/+$/, '')}${uploadUrl}`;
      }

      await uploadBufferToS3(uploadUrl, ticketData.fields || {}, audioBuffer, safeFileName, cleanMime);
      break;
    } catch (err: any) {
      lastUploadErr = err.message || 'Upload failed';
      console.warn(`[Mirelo:Upload] Upload attempt ${attempt} failed: ${lastUploadErr}`);
      ticketData = null;
      if (attempt < maxUploadAttempts) {
        await new Promise(r => setTimeout(r, 1000 * attempt));
      }
    }
  }

  if (!ticketData || !ticketData.id) {
    throw new Error(`Failed to upload audio to Mirelo storage: ${lastUploadErr || 'Upload failed'}`);
  }

  // Step 2.5: Detect recommended instruments to prevent unplaying instruments from pulling notes onto wrong parts
  let recommendedInstruments: any[] | null = null;
  let instrumentDetectionId: string | null = null;

  const instEndpoints = [
    `${baseUrl}/v2/audio-to-midi/v1.0/instruments`,
    `${baseUrl}/v2/audio-to-midi/instruments`,
    `${baseUrl}/v1/audio-to-midi/instruments`,
  ];

  const instPayload = {
    audio: {
      type: 'asset',
      id: ticketData.id,
      asset_id: ticketData.id,
    },
  };

  for (const instEp of instEndpoints) {
    try {
      const instRes = await fetch(instEp, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(instPayload),
      });

      if (instRes.ok) {
        const instData: any = await instRes.json();
        recommendedInstruments = instData.recommended_instruments || instData.instruments || instData.detected_instruments || null;
        instrumentDetectionId = instData.instrument_detection_id || instData.id || instData.detection_id || null;
        break;
      } else {
        const instErrText = await instRes.text();
        console.warn(`[Mirelo:Instruments] Endpoint ${instEp} returned HTTP ${instRes.status}: ${instErrText}`);
      }
    } catch (instErr: any) {
      console.warn(`[Mirelo:Instruments] Endpoint ${instEp} failed:`, instErr?.message);
    }
  }

  // Step 3: Submit Job with timing = "performance", tempo = { mode: "fixed" }, subdivision = "automatic" and detected instruments

  const primaryPayload: Record<string, any> = {
    audio: {
      type: 'asset',
      id: ticketData.id,
      asset_id: ticketData.id,
    },
    timing: 'performance',
    subdivision: 'automatic',
    tempo: {
      mode: 'fixed',
    },
    score_pdfs: true,
    optimize_musicxml: true,
  };

  if (recommendedInstruments && Array.isArray(recommendedInstruments) && recommendedInstruments.length > 0) {
    primaryPayload.instruments = recommendedInstruments;
  }
  if (instrumentDetectionId) {
    primaryPayload.instrument_detection_id = instrumentDetectionId;
  }

  const primaryEndpoint = `${baseUrl}/v2/audio-to-midi/v1.0/jobs`;
  let jobSubmitRes: Response | null = null;
  let submittedPayload: any = primaryPayload;
  let lastErrorText = '';

  try {
    const res = await fetch(primaryEndpoint, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(primaryPayload),
    });

    if (res.ok) {
      jobSubmitRes = res;
      submittedPayload = primaryPayload;
    } else {
      lastErrorText = await res.text();
      console.warn(`[Mirelo:JobSubmit] Primary endpoint returned ${res.status}: ${lastErrorText}`);

      let parsedErr: any = null;
      try {
        parsedErr = JSON.parse(lastErrorText);
      } catch (_) {}

      const errCode = parsedErr?.error?.code || '';
      const errMsg = parsedErr?.error?.message || lastErrorText;

      if (res.status === 402 || errCode === 'insufficient_credits' || errMsg.toLowerCase().includes('credit')) {
        throw new Error(`Mirelo API Credit Limit (HTTP 402): ${errMsg}`);
      }
      if (res.status === 401 || res.status === 403) {
        throw new Error(`Mirelo API Authentication Error (HTTP ${res.status}): ${errMsg}`);
      }
      if (res.status === 400) {
        throw new Error(`Mirelo API Request Error (HTTP 400): ${errMsg}`);
      }
    }
  } catch (err: any) {
    if (err.message?.includes('Mirelo API')) throw err;
  }

  if (!jobSubmitRes) {
    const fallbackEndpoints = [
      `${baseUrl}/v2/audio-to-midi/v1.0/jobs`,
      `${baseUrl}/v2/audio-to-midi/jobs`,
      `${baseUrl}/v1/audio-to-midi/jobs`,
    ];

    const fallbackPayloads = [
      {
        audio: { type: 'asset', id: ticketData.id, asset_id: ticketData.id },
        timing: 'performance',
        subdivision: 'automatic',
        tempo: { mode: 'fixed' },
        score_pdfs: true,
        optimize_musicxml: true,
        ...(recommendedInstruments ? { instruments: recommendedInstruments } : {}),
        ...(instrumentDetectionId ? { instrument_detection_id: instrumentDetectionId } : {}),
      },
      {
        audio: { type: 'asset', id: ticketData.id },
        timing: 'performance',
        subdivision: 'automatic',
        tempo: { mode: 'fixed' },
        score_pdfs: true,
        optimize_musicxml: true,
        ...(recommendedInstruments ? { instruments: recommendedInstruments } : {}),
        ...(instrumentDetectionId ? { instrument_detection_id: instrumentDetectionId } : {}),
      },
      {
        audio: { type: 'asset', asset_id: ticketData.id },
        timing: 'performance',
        subdivision: 'automatic',
        tempo: { mode: 'fixed' },
        score_pdfs: true,
        optimize_musicxml: true,
        ...(recommendedInstruments ? { instruments: recommendedInstruments } : {}),
        ...(instrumentDetectionId ? { instrument_detection_id: instrumentDetectionId } : {}),
      },
    ];

    fallbackLoop:
    for (const endpoint of fallbackEndpoints) {
      for (const payload of fallbackPayloads) {
        try {
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload),
          });

          if (res.ok) {
            jobSubmitRes = res;
            submittedPayload = payload;
            break fallbackLoop;
          } else {
            lastErrorText = await res.text();
          }
        } catch (_) {}
      }
    }
  }

  if (!jobSubmitRes || !jobSubmitRes.ok) {
    let parsedErrorMsg = lastErrorText;
    try {
      const errObj = JSON.parse(lastErrorText);
      if (errObj?.error?.message) parsedErrorMsg = errObj.error.message;
    } catch (_) {}
    throw new Error(`Mirelo API job creation failed: ${parsedErrorMsg || 'Invalid request body'}`);
  }

  const jobData = await jobSubmitRes.json();
  void submittedPayload;
  logMireloTimingSubdivision('JobSubmit', jobData);

  const assignedJobId = String(jobData.job_id || jobData.id || jobData.task_id || `job_${ticketData.id}`);

  // Map audio hash to assigned job ID
  audioHashToJobId.set(audioHash, assignedJobId);
  jobStateMap.set(assignedJobId, 'processing');

  jobMetadataCache.set(assignedJobId, {
    fileName: safeFileName,
    mimeType: cleanMime,
    createdAt: Date.now(),
  });

  // If immediate result was returned with terminal success status AND (midi_url exists OR notes > 0)
  const immediateStatus = String(jobData.status || jobData.state || '').toLowerCase();
  const isImmediateSuccess = immediateStatus === 'succeeded' || immediateStatus === 'completed' || immediateStatus === 'success' || immediateStatus === 'done';
  const rawResult = jobData.result || jobData;
  const hasMidiUrl = Boolean(rawResult.midi_url || extractMidiUrlFromRawResponse(rawResult));
  const hasNotes = Array.isArray(rawResult.notes) && rawResult.notes.length > 0;

  if (isImmediateSuccess && (hasMidiUrl || hasNotes)) {
    const normalized = await normalizeMireloResponse(rawResult, safeFileName, 0);
    const { debugInfo, parsedTracks, parsedNotes, durationMs, bpm } = await retrieveAndProcessMireloMidi(assignedJobId, rawResult, safeFileName, normalized);
    if (durationMs && durationMs > 0) normalized.durationMs = durationMs;

    if (parsedTracks && parsedTracks.length > 0) {
      normalized.tracks = parsedTracks.map(t => ({
        id: t.id,
        name: t.name,
        instrument: t.instrument || t.name,
        isPercussion: t.name.toLowerCase().includes('drum') || t.name.toLowerCase().includes('percussion'),
        notes: t.notes.map(n => ({
          note: n.note,
          time: n.time,
          duration: n.duration,
          velocity: n.velocity,
          trackId: t.id,
          trackName: t.name,
          instrument: t.instrument || t.name,
        })),
      }));
    }
    let isBinaryNotesUsed = false;
    if (parsedNotes && parsedNotes.length > 0) {
      normalized.notes = parsedNotes.map(n => ({
        note: n.note,
        time: n.time,
        duration: n.duration,
        velocity: n.velocity,
      }));
      isBinaryNotesUsed = true;
    }
    if (bpm) normalized.tempo = bpm;

    const debugSource: 'binary-MIDI' | 'json-fallback' = isBinaryNotesUsed ? 'binary-MIDI' : 'json-fallback';
    const sortedNotes = [...normalized.notes].sort((a, b) => a.time - b.time);
    const transcriptionDebugInfo: TranscriptionDebugInfo = {
      debugSource,
      debugTotalNotes: normalized.notes.length,
      debugFirstTimestamps: sortedNotes.slice(0, 3).map(n => Math.round(n.time)),
    };

    normalized.debugInfo = transcriptionDebugInfo;
    normalized.midiDebug = debugInfo;
    completedJobsCache.set(assignedJobId, normalized);
    jobStateMap.set(assignedJobId, 'succeeded');

    return {
      jobId: assignedJobId,
      status: 'succeeded',
      fileName: safeFileName,
      data: normalized,
      debugInfo: transcriptionDebugInfo,
    };
  }

  return {
    jobId: assignedJobId,
    status: 'processing',
    fileName: safeFileName,
  };
}

/**
 * Queries the status of an existing Mirelo transcription job.
 * When completed, retrieves the binary MIDI artifact, validates MThd signature,
 * parses with existing MIDI parser, and stores in completed cache.
 */
export async function getMireloJobStatus(
  rawJobId: string,
  fileNameFallback?: string
): Promise<JobStatusResult> {
  const jobId = cleanJobId(rawJobId);
  const { apiKey, baseUrl } = getMireloConfig();

  if (!apiKey) {
    throw new Error('MIRELO_API_KEY environment variable is not configured on server.');
  }

  if (!jobId) {
    return {
      jobId: '',
      status: 'failed',
      error: 'Invalid or empty Job ID provided.',
    };
  }

  // 1. Return from in-memory completed cache if already normalized and valid
  if (completedJobsCache.has(jobId)) {
    const cachedData = completedJobsCache.get(jobId)!;
    const cachedBuf = rawMidiBufferCache.get(jobId);
    const hasNotes = Boolean(cachedData.notes && cachedData.notes.length > 0);
    const hasValidBuf = Boolean(cachedBuf && cachedBuf.length > 100);

    if (hasNotes || hasValidBuf) {
      if (!cachedData.debugInfo) {
        const isBinary = Boolean(cachedData.midiDebug?.isBinaryObtained || cachedBuf);
        const sortedNotes = [...(cachedData.notes || [])].sort((a, b) => a.time - b.time);
        cachedData.debugInfo = {
          debugSource: isBinary ? 'binary-MIDI' : 'json-fallback',
          debugTotalNotes: cachedData.notes?.length || 0,
          debugFirstTimestamps: sortedNotes.slice(0, 3).map(n => Math.round(n.time)),
        };
      }
      return {
        jobId,
        status: 'succeeded',
        progress: 100,
        data: cachedData,
        midiDebug: midiDebugCache.get(jobId) || undefined,
        debugInfo: cachedData.debugInfo,
        message: 'Transcription ready',
      };
    } else {
      completedJobsCache.delete(jobId);
      rawMidiBufferCache.delete(jobId);
      midiDebugCache.delete(jobId);
    }
  }

  // 2. Return from failure cache if known failed
  if (failedJobsCache.has(jobId)) {
    return {
      jobId,
      status: 'failed',
      error: failedJobsCache.get(jobId)!,
    };
  }

  const meta = jobMetadataCache.get(jobId);
  const fileName = meta?.fileName || fileNameFallback || 'Transcribed Audio';

  // 3. Query Mirelo status endpoints
  const pollUrlsToTry = [
    `${baseUrl}/v2/audio-to-midi/v1.0/jobs/${jobId}`,
    `${baseUrl}/v2/audio-to-midi/jobs/${jobId}`,
    `${baseUrl}/v1/audio-to-midi/jobs/${jobId}`,
    `${baseUrl}/v2/audio-to-midi/${jobId}`,
  ];

  let pollData: any = null;
  let lastStatus = 0;
  let lastErr = '';

  for (const pUrl of pollUrlsToTry) {
    try {
      const res = await fetch(pUrl, {
        headers: { 'Authorization': `Bearer ${apiKey}` },
      });
      lastStatus = res.status;
      if (res.ok) {
        pollData = await res.json();
        break;
      } else {
        lastErr = await res.text();
      }
    } catch (e: any) {
      lastErr = e.message;
    }
  }

  if (!pollData) {
    console.warn(`[Mirelo:Status] Query for ${jobId} returned HTTP ${lastStatus}: ${lastErr}`);
    if (lastStatus === 404 && !jobMetadataCache.has(jobId) && !jobStateMap.has(jobId)) {
      failedJobsCache.set(jobId, `Job ID "${jobId}" was not found or has expired on Mirelo.`);
      return {
        jobId,
        status: 'failed',
        error: `Job ID "${jobId}" was not found or has expired on Mirelo. Please check the Job ID or submit an audio file.`,
      };
    }
    return {
      jobId,
      status: 'processing',
      progress: 40,
      message: 'Checking Mirelo neural processing status...',
    };
  }

  const status = String(pollData.status || pollData.state || '').toLowerCase();
  const progressPct = Number(pollData.progress_percent || pollData.progress || 50);

  // Success handling: Only mark succeeded if status is one of: succeeded, completed, success, done
  if (status === 'succeeded' || status === 'completed' || status === 'success' || status === 'done') {
    logMireloTimingSubdivision(`JobStatus:${jobId}`, pollData);
    const rawResult = pollData.result || pollData;
    const executionTimeMs = meta?.createdAt ? Date.now() - meta.createdAt : 0;
    const normalized = await normalizeMireloResponse(rawResult, fileName, executionTimeMs);

    const { debugInfo, parsedTracks, parsedNotes, durationMs, bpm } = await retrieveAndProcessMireloMidi(jobId, rawResult, fileName, normalized);
    if (durationMs && durationMs > 0) normalized.durationMs = durationMs;

    // If multi-tracks were parsed directly from valid binary MIDI, prioritize them
    if (parsedTracks && parsedTracks.length > 0) {
      normalized.tracks = parsedTracks.map(t => ({
        id: t.id,
        name: t.name,
        instrument: t.instrument || t.name,
        isPercussion: t.name.toLowerCase().includes('drum') || t.name.toLowerCase().includes('percussion'),
        notes: t.notes.map(n => ({
          note: n.note,
          time: n.time,
          duration: n.duration,
          velocity: n.velocity,
          trackId: t.id,
          trackName: t.name,
          instrument: t.instrument || t.name,
        })),
      }));
    }
    let isBinaryNotesUsed = false;
    if (parsedNotes && parsedNotes.length > 0) {
      normalized.notes = parsedNotes.map(n => ({
        note: n.note,
        time: n.time,
        duration: n.duration,
        velocity: n.velocity,
      }));
      isBinaryNotesUsed = true;
    }
    if (bpm) normalized.tempo = bpm;

    const debugSource: 'binary-MIDI' | 'json-fallback' = isBinaryNotesUsed ? 'binary-MIDI' : 'json-fallback';
    const sortedNotes = [...normalized.notes].sort((a, b) => a.time - b.time);
    const transcriptionDebugInfo: TranscriptionDebugInfo = {
      debugSource,
      debugTotalNotes: normalized.notes.length,
      debugFirstTimestamps: sortedNotes.slice(0, 3).map(n => Math.round(n.time)),
    };

    normalized.debugInfo = transcriptionDebugInfo;
    normalized.midiDebug = debugInfo;
    completedJobsCache.set(jobId, normalized);
    jobStateMap.set(jobId, 'succeeded');

    return {
      jobId,
      status: 'succeeded',
      progress: 100,
      data: normalized,
      midiDebug: debugInfo,
      debugInfo: transcriptionDebugInfo,
      message: `Transcription complete (${normalized.notes.length} notes, ${normalized.tracks.length} tracks)`,
    };
  }

  // Error handling
  if (status === 'errored' || status === 'failed' || status === 'error') {
    const errMessage = pollData.error?.message || pollData.error?.code || pollData.message || 'Mirelo transcription failed';
    console.error(`[Mirelo:Status] Job ${jobId} errored: ${errMessage}`);
    failedJobsCache.set(jobId, errMessage);
    jobStateMap.set(jobId, 'failed');
    return {
      jobId,
      status: 'failed',
      error: errMessage,
    };
  }

  // In-progress handling
  if (status === 'queued' || status === 'pending') {
    jobStateMap.set(jobId, 'pending');
    return {
      jobId,
      status: 'queued',
      progress: Math.max(15, Math.min(40, progressPct)),
      message: 'Queued on Mirelo GPU cluster...',
    };
  }

  jobStateMap.set(jobId, 'processing');
  return {
    jobId,
    status: 'processing',
    progress: Math.max(40, Math.min(95, progressPct)),
    message: pollData.message || 'Mirelo AI analyzing instrument tracks & harmony...',
  };
}

/**
 * Backward-compatible full pipeline execution with server-side timeout protection
 */
export async function transcribeWithMirelo(
  audioBuffer: Buffer,
  fileName: string,
  mimeType: string,
  onProgress?: (stage: string, percent: number, details?: string) => void
): Promise<NormalizedTranscription> {
  const submitRes = await submitMireloJob(audioBuffer, fileName, mimeType);
  if (submitRes.data) return submitRes.data;

  const jobId = submitRes.jobId;
  const pollDeadline = Date.now() + 300_000;

  while (Date.now() < pollDeadline) {
    await new Promise(r => setTimeout(r, 2000));
    const statusRes = await getMireloJobStatus(jobId, fileName);

    if (statusRes.status === 'succeeded' && statusRes.data) {
      return statusRes.data;
    }
    if (statusRes.status === 'failed') {
      throw new Error(statusRes.error || 'Transcription failed on Mirelo server');
    }

    onProgress?.('processing', statusRes.progress || 50, statusRes.message);
  }

  throw new Error('Transcription timed out after 5 minutes.');
}

export function extractAllRawNotes(raw: any): { notes: any[]; sourcePath: string } {
  if (!raw || typeof raw !== 'object') return { notes: [], sourcePath: 'none' };

  const candidatePaths = [
    { p: raw.notes, name: 'raw.notes' },
    { p: raw.result?.notes, name: 'raw.result.notes' },
    { p: raw.data?.notes, name: 'raw.data.notes' },
    { p: raw.output?.notes, name: 'raw.output.notes' },
    { p: raw.transcription?.notes, name: 'raw.transcription.notes' },
    { p: raw.time_grid?.notes, name: 'raw.time_grid.notes' },
    { p: raw.midi_notes, name: 'raw.midi_notes' },
    { p: raw.result?.midi_notes, name: 'raw.result.midi_notes' },
  ];

  for (const item of candidatePaths) {
    if (Array.isArray(item.p) && item.p.length > 0) {
      return { notes: item.p, sourcePath: item.name };
    }
  }

  const containerCandidates = [raw.stems, raw.result?.stems, raw.tracks, raw.result?.tracks, raw.instruments, raw.result?.instruments];
  const combinedNotes: any[] = [];
  for (const container of containerCandidates) {
    if (Array.isArray(container)) {
      container.forEach((item: any) => {
        if (Array.isArray(item.notes)) combinedNotes.push(...item.notes);
      });
    } else if (container && typeof container === 'object') {
      Object.values(container).forEach((item: any) => {
        if (Array.isArray(item)) combinedNotes.push(...item);
        else if (item && Array.isArray(item.notes)) combinedNotes.push(...item.notes);
      });
    }
  }

  if (combinedNotes.length > 0) {
    return { notes: combinedNotes, sourcePath: 'stems/tracks container' };
  }

  return { notes: [], sourcePath: 'none' };
}

/**
 * Normalizes any Mirelo API response into the application's NormalizedTranscription structure.
 */
export async function normalizeMireloResponse(
  raw: any,
  fileName: string,
  executionTimeMs: number
): Promise<NormalizedTranscription> {
  logMireloTimingSubdivision('Normalize', raw);

  const tracks: NormalizedTrack[] = [];
  const allNotes: NormalizedNote[] = [];
  const chords: NormalizedChord[] = [];
  const detectedInstruments: Set<string> = new Set();

  let detectedKey = raw.key || raw.detected_key || raw.tonality || undefined;
  let detectedTempo = raw.time_grid?.tempo_bpm || raw.tempo || raw.bpm || raw.detected_tempo || 120;
  let detectedTimeSignature = raw.time_grid?.time_signature 
    ? `${raw.time_grid.time_signature.numerator}/${raw.time_grid.time_signature.denominator}`
    : (raw.time_signature || raw.meter || '4/4');
  let totalDurationMs = raw.duration_ms 
    || (raw.duration ? Math.round(Number(raw.duration) * 1000) : 0)
    || (raw.duration_seconds ? Math.round(Number(raw.duration_seconds) * 1000) : 0);

  const midiUrl = extractMidiUrlFromRawResponse(raw);
  const sheetMusicPdfUrl = extractSheetMusicPdfUrlFromRawResponse(raw);
  const musicXmlUrl = extractMusicXmlUrlFromRawResponse(raw);

  const { notes: rawNotesArray } = extractAllRawNotes(raw);

  if (rawNotesArray && rawNotesArray.length > 0) {
    const instrumentMap = new Map<string, NormalizedNote[]>();

    for (const n of rawNotesArray) {
      const rawPitch = n.pitch ?? n.note ?? n.midi ?? n.key ?? n.pitch_name ?? n.name;
      const pitch = parsePitch(rawPitch);
      if (pitch === null) continue;

      const rawStart = Number(n.start ?? n.start_time ?? n.time ?? n.onset ?? 0);
      const startMs = rawStart > 3600 ? Math.round(rawStart) : Math.round(rawStart * 1000);

      let durationMs = 300;
      if (n.end !== undefined || n.end_time !== undefined || n.offset !== undefined) {
        const rawEnd = Number(n.end ?? n.end_time ?? n.offset);
        const endMs = rawEnd > 3600 ? Math.round(rawEnd) : Math.round(rawEnd * 1000);
        durationMs = Math.max(30, endMs - startMs);
      } else if (n.duration !== undefined) {
        const rawDur = Number(n.duration);
        durationMs = rawDur > 100 ? Math.round(rawDur) : Math.round(rawDur * 1000);
      }

      const velocity = Math.round(Number(n.velocity ?? n.volume ?? 80));
      const rawInst = String(n.instrument || n.stem || n.track || 'Acoustic Piano');
      const instName = rawInst
        .split('_')
        .map(w => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');

      detectedInstruments.add(instName);
      const normNote: NormalizedNote = {
        note: pitch,
        time: Math.max(0, startMs),
        duration: Math.max(30, durationMs),
        velocity: Math.max(1, Math.min(127, velocity)),
        trackName: instName,
        instrument: instName,
      };
      allNotes.push(normNote);

      if (!instrumentMap.has(instName)) {
        instrumentMap.set(instName, []);
      }
      instrumentMap.get(instName)!.push(normNote);
    }

    let trackIdx = 0;
    for (const [instName, trackNotes] of instrumentMap.entries()) {
      trackIdx++;
      const trackId = `track-${trackIdx}`;
      const isPerc = instName.toLowerCase().includes('drum') || instName.toLowerCase().includes('percussion');
      
      trackNotes.forEach(n => { n.trackId = trackId; });

      tracks.push({
        id: trackId,
        name: instName,
        instrument: instName,
        isPercussion: isPerc,
        notes: trackNotes,
      });
    }
  }

  // 2. Parse structured tracks if returned directly as tracks[]
  if (tracks.length === 0 && Array.isArray(raw.tracks) && raw.tracks.length > 0) {
    for (let i = 0; i < raw.tracks.length; i++) {
      const trk = raw.tracks[i];
      const instrumentName = trk.instrument || trk.name || `Instrument ${i + 1}`;
      detectedInstruments.add(instrumentName);

      const trackNotes: NormalizedNote[] = [];
      if (Array.isArray(trk.notes)) {
        for (const n of trk.notes) {
          const rawPitch = n.pitch ?? n.note ?? n.midi ?? n.key ?? n.pitch_name ?? n.name;
          const pitch = parsePitch(rawPitch);
          if (pitch === null) continue;

          const startSec = Number(n.start_time ?? n.time ?? n.start ?? 0);
          const time = startSec > 3600 ? Math.round(startSec) : Math.round(startSec * 1000);
          const durSec = Number(n.duration ?? (n.end_time ? n.end_time - startSec : 0.5));
          const duration = durSec > 100 ? Math.round(durSec) : Math.max(30, Math.round(durSec * 1000));
          const velocity = Math.round(Number(n.velocity ?? 80));

          const normalizedNote: NormalizedNote = {
            note: pitch,
            time: Math.max(0, time),
            duration,
            velocity: Math.max(1, Math.min(127, velocity)),
            trackId: trk.id || `track-${i + 1}`,
            trackName: instrumentName,
            instrument: instrumentName,
          };
          trackNotes.push(normalizedNote);
          allNotes.push(normalizedNote);
        }
      }

      tracks.push({
        id: trk.id || `track-${i + 1}`,
        name: instrumentName,
        instrument: instrumentName,
        isPercussion: Boolean(trk.is_percussion || instrumentName.toLowerCase().includes('drum')),
        notes: trackNotes,
      });
    }
  }

  // 3. Parse chords strictly from seconds to milliseconds
  if (Array.isArray(raw.chords)) {
    for (const c of raw.chords) {
      const chordName = String(c.chord || c.name || c.label || '').trim();
      const startSec = Number(c.start_time ?? c.time ?? c.start ?? 0);
      const time = Math.round(startSec * 1000);
      const durSec = Number(c.duration ?? (c.end_time ? c.end_time - startSec : 1.5));
      const duration = Math.max(100, Math.round(durSec * 1000));

      if (chordName) {
        chords.push({
          chord: chordName,
          time: Math.max(0, time),
          duration,
        });
      }
    }
  }

  // 4. If chords are missing, derive harmonic progression from note clusters
  if (chords.length === 0 && allNotes.length > 0) {
    chords.push(...inferChordsFromNotes(allNotes));
  }

  // Sort notes by start time
  allNotes.sort((a, b) => a.time - b.time);
  chords.sort((a, b) => a.time - b.time);

  if (allNotes.length > 0) {
    const lastNote = allNotes[allNotes.length - 1];
    const notesDuration = lastNote.time + lastNote.duration;
    if (totalDurationMs <= 0 || notesDuration < totalDurationMs) {
      totalDurationMs = notesDuration;
    }
  }

  return {
    id: `mirelo-${Date.now()}`,
    source: 'mirelo',
    title: raw.title || fileName.replace(/\.[^/.]+$/, ""),
    durationMs: totalDurationMs > 0 ? totalDurationMs : (allNotes.length > 0 ? allNotes[allNotes.length - 1].time + 2000 : 60000),
    key: detectedKey,
    tempo: detectedTempo,
    timeSignature: detectedTimeSignature,
    instruments: Array.from(detectedInstruments),
    tracks,
    notes: allNotes,
    chords,
    rawMidiUrl: midiUrl || undefined,
    sheetMusicPdfUrl: sheetMusicPdfUrl || undefined,
    musicXmlUrl: musicXmlUrl || undefined,
    transcriptionTimeMs: executionTimeMs,
    metadata: {
      model: 'Mirelo Audio-to-MIDI Pro',
      jobId: raw.job_id || raw.id,
      notesCount: allNotes.length,
      chordsCount: chords.length,
    },
  };
}

/**
 * Harmonic analysis helper: infers fundamental chords from note clusters
 * when the API returns raw notes without an explicit chord array.
 */
export function inferChordsFromNotes(notes: NormalizedNote[]): NormalizedChord[] {
  if (notes.length === 0) return [];
  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  const chords: NormalizedChord[] = [];
  const windowMs = 2000; // 2-second harmonic windows
  const maxTime = notes[notes.length - 1].time + notes[notes.length - 1].duration;

  for (let t = 0; t < maxTime; t += windowMs) {
    const windowNotes = notes.filter(n => n.time < t + windowMs && n.time + n.duration > t);
    if (windowNotes.length === 0) continue;

    const pitchClasses = new Set(windowNotes.map(n => n.note % 12));
    let detectedChord = '';

    // Check major/minor triads
    for (let root = 0; root < 12; root++) {
      const rootName = NOTE_NAMES[root];
      const majorThird = (root + 4) % 12;
      const minorThird = (root + 3) % 12;
      const fifth = (root + 7) % 12;

      if (pitchClasses.has(root) && pitchClasses.has(majorThird) && pitchClasses.has(fifth)) {
        detectedChord = `${rootName} Major`;
        break;
      } else if (pitchClasses.has(root) && pitchClasses.has(minorThird) && pitchClasses.has(fifth)) {
        detectedChord = `${rootName}m`;
        break;
      }
    }

    if (!detectedChord && windowNotes.length > 0) {
      const bassNote = windowNotes.reduce((min, n) => n.note < min.note ? n : min, windowNotes[0]);
      detectedChord = NOTE_NAMES[bassNote.note % 12];
    }

    if (detectedChord && (chords.length === 0 || chords[chords.length - 1].chord !== detectedChord)) {
      chords.push({
        chord: detectedChord,
        time: t,
        duration: windowMs,
      });
    }
  }

  return chords;
}
