import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';
import ffmpegPath from 'ffmpeg-static';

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
 * Extracts and downmixes the audio track from a video or audio file buffer into a pristine
 * 16-bit mono 44.1kHz PCM WAV buffer using ffmpeg on the server.
 * Accurately applies timestamp trimming (trimStartSec, trimEndSec) if provided.
 */
export async function extractAudioWithFfmpeg(
  inputBuffer: Buffer,
  originalFilename: string,
  options: ExtractAudioOptions = {}
): Promise<{ buffer: Buffer; filename: string; mimetype: string }> {
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mirelo-extract-'));
  const inputExt = path.extname(originalFilename) || '.bin';
  const inputPath = path.join(tmpDir, `input${inputExt}`);
  const outputPath = path.join(tmpDir, 'extracted.wav');

  try {
    await fs.promises.writeFile(inputPath, inputBuffer);

    const args: string[] = ['-y', '-i', inputPath];

    if (typeof options.trimStartSec === 'number' && options.trimStartSec > 0) {
      args.push('-ss', options.trimStartSec.toString());
    }

    if (
      typeof options.trimEndSec === 'number' &&
      options.trimEndSec > (options.trimStartSec || 0)
    ) {
      args.push('-to', options.trimEndSec.toString());
    }

    // Extract audio stream only, downmix to mono, 16-bit PCM, 44100 Hz
    args.push('-vn', '-ac', '1', '-c:a', 'pcm_s16le', '-ar', '44100', outputPath);

    await new Promise<void>((resolve, reject) => {
      const ffmpegBin = (ffmpegPath as string) || 'ffmpeg';
      const proc = spawn(ffmpegBin, args);
      let stderr = '';

      proc.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });

      proc.on('error', (err) => {
        reject(new Error(`Failed to start ffmpeg process: ${err.message}`));
      });

      proc.on('close', (code) => {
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

    const wavBuffer = await fs.promises.readFile(outputPath);
    const baseName = path.basename(originalFilename, path.extname(originalFilename));
    const newFilename = `${baseName || 'audio'}.wav`;

    return {
      buffer: wavBuffer,
      filename: newFilename,
      mimetype: 'audio/wav',
    };
  } finally {
    try {
      await fs.promises.rm(tmpDir, { recursive: true, force: true });
    } catch (cleanErr) {
      console.warn('[audioExtractor] Could not clean temp directory:', cleanErr);
    }
  }
}
