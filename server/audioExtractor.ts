import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';
import ffmpegPath from 'ffmpeg-static';

// Concurrency limit: maximum 2 simultaneous ffmpeg processes
const MAX_CONCURRENT_FFMPEG = 2;
let activeFfmpegCount = 0;

/**
 * Waits until an ffmpeg execution slot is available (< 2 active processes),
 * then claims a slot.
 */
async function acquireFfmpegSlot(): Promise<void> {
  while (activeFfmpegCount >= MAX_CONCURRENT_FFMPEG) {
    // Wait 100ms before checking slot availability again
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  activeFfmpegCount++;
}

/**
 * Releases an ffmpeg slot so waiting jobs can immediately proceed.
 */
function releaseFfmpegSlot(): void {
  if (activeFfmpegCount > 0) {
    activeFfmpegCount--;
  }
}

export interface ExtractAudioOptions {
  trimStartSec?: number;
  trimEndSec?: number;
}

export function isVideoMedia(mimeType?: string, fileName?: string): boolean {
  if (mimeType && mimeType.toLowerCase().startsWith('video/')) {
    return true;
  }
  if (!fileName) return false;
  const ext = fileName.split('.').pop()?.toLowerCase();
  return Boolean(
    ext && ['mp4', 'mov', 'm4v', 'webm', 'avi', 'mkv', 'flv', 'wmv', '3gp', 'ts', 'ogv'].includes(ext)
  );
}

/**
 * Extracts and downmixes the audio track from a video or audio file on disk into a pristine
 * 16-bit mono 44.1kHz PCM WAV buffer using ffmpeg on the server.
 * Accurately applies timestamp trimming (trimStartSec, trimEndSec) if provided.
 */
export async function extractAudioWithFfmpeg(
  inputFilePath: string,
  originalFilename: string,
  options: ExtractAudioOptions = {}
): Promise<{ buffer: Buffer; filename: string; mimetype: string }> {
  await acquireFfmpegSlot();

  try {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mirelo-extract-'));
    const outputPath = path.join(tmpDir, 'extracted.mp3');

    try {
      const args: string[] = ['-y', '-i', inputFilePath];

      if (typeof options.trimStartSec === 'number' && options.trimStartSec > 0) {
        args.push('-ss', options.trimStartSec.toString());
      }

      if (
        typeof options.trimEndSec === 'number' &&
        options.trimEndSec > (options.trimStartSec || 0)
      ) {
        args.push('-to', options.trimEndSec.toString());
      }

      // Extract audio stream only, downmix to mono, encode as MP3 192kbps (Mirelo recommends compressed formats)
      args.push('-vn', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '192k', '-ar', '44100', outputPath);

      await new Promise<void>((resolve, reject) => {
        const ffmpegBin = (ffmpegPath as string) || 'ffmpeg';
        const proc = spawn(ffmpegBin, args);
        let stderr = '';
        let isSettled = false;

        const timeoutId = setTimeout(() => {
          if (!isSettled) {
            isSettled = true;
            try {
              proc.kill();
            } catch (_) {}
            reject(new Error('ffmpeg timed out after 300 seconds'));
          }
        }, 300_000);

        proc.stderr.on('data', (chunk) => {
          stderr += chunk.toString();
        });

        proc.on('error', (err) => {
          if (isSettled) return;
          isSettled = true;
          clearTimeout(timeoutId);
          reject(new Error(`Failed to start ffmpeg process: ${err.message}`));
        });

        proc.on('close', (code) => {
          if (isSettled) return;
          isSettled = true;
          clearTimeout(timeoutId);
          if (code === 0) {
            resolve();
          } else {
            if (
              stderr.includes('does not contain any stream') ||
              stderr.includes('matches no streams') ||
              stderr.includes('Output file #0 does not contain any stream')
            ) {
              reject(new Error('No audio track was found in this video file.'));
            } else {
              console.error('[ffmpeg extraction error]', stderr.slice(-400));
              reject(new Error(`Audio extraction failed (ffmpeg exit code ${code}).`));
            }
          }
        });
      });

      const buffer = await fs.promises.readFile(outputPath);
      const baseName = path.basename(originalFilename, path.extname(originalFilename));
      const newFilename = `${baseName || 'audio'}.mp3`;

      return {
        buffer,
        filename: newFilename,
        mimetype: 'audio/mpeg',
      };
    } finally {
      try {
        await fs.promises.rm(tmpDir, { recursive: true, force: true });
      } catch (cleanErr) {
        console.warn('[audioExtractor] Could not clean temp directory:', cleanErr);
      }
    }
  } finally {
    releaseFfmpegSlot();
  }
}
