import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';

const execFileAsync = promisify(execFile);
const ffmpegPath = ffmpegInstaller?.path || 'ffmpeg';

/**
 * Transcodes any browser-recorded voice note (Android WebM/Opus, Firefox OGG, iOS MP4/AAC, WAV)
 * into a lightweight, universally playable CBR mono MP3 (64 kbps, 44.1 kHz).
 * Plays natively across all iPhones (iOS Safari, iOS PWA, iOS Chrome), Android, Windows, and macOS.
 */
export const transcodeVoiceToMp3 = async (inputBuffer, inputExt = 'webm') => {
  if (!ffmpegPath) {
    throw new Error('ffmpeg-static binary path is unavailable.');
  }

  const token = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  const safeExt = String(inputExt || 'webm').replace(/[^a-z0-9]/gi, '').slice(0, 6) || 'webm';
  const tempIn = path.join(os.tmpdir(), `obuy-in-${token}.${safeExt}`);
  const tempOut = path.join(os.tmpdir(), `obuy-out-${token}.mp3`);

  try {
    await fs.writeFile(tempIn, inputBuffer);

    await execFileAsync(
      ffmpegPath,
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-protocol_whitelist',
        'file,pipe',
        '-i',
        tempIn,
        '-vn',
        '-c:a',
        'libmp3lame',
        '-b:a',
        '64k',
        '-ar',
        '44100',
        '-ac',
        '1',
        tempOut,
      ],
      { timeout: 25000 }
    );

    const mp3Buffer = await fs.readFile(tempOut);
    if (!mp3Buffer || mp3Buffer.length < 128) {
      throw new Error('Transcoded MP3 output was empty.');
    }
    return mp3Buffer;
  } finally {
    await Promise.allSettled([
      fs.unlink(tempIn).catch(() => {}),
      fs.unlink(tempOut).catch(() => {}),
    ]);
  }
};

export const SILENT_VOICE_MAX_VOLUME_DB = -60;

/**
 * Checks whether an audio buffer is dead silent using ffmpeg volumedetect.
 * Returns { silent: boolean, maxVolumeDb: number|null, reason: string }.
 * Fails open (silent: false) when volumedetect cannot run or be parsed on a file
 * that otherwise decodes, so valid uploads are never blocked by an analysis error.
 * Positively silent when: empty buffer, no decodable audio stream, or max_volume <= -60 dB / -inf.
 */
export const detectSilentAudio = async (buffer, ext = 'mp3') => {
  if (!buffer || buffer.length === 0) {
    return { silent: true, maxVolumeDb: null, reason: 'empty' };
  }
  const token = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  const safeExt = String(ext || 'mp3').replace(/[^a-z0-9]/gi, '').slice(0, 6) || 'mp3';
  const tempFile = path.join(os.tmpdir(), `obuy-silence-${token}.${safeExt}`);
  try {
    await fs.writeFile(tempFile, buffer);
    let stderr = '';
    try {
      const result = await execFileAsync(
        ffmpegPath || 'ffmpeg',
        [
          '-hide_banner',
          '-nostats',
          '-protocol_whitelist',
          'file,pipe',
          '-i',
          tempFile,
          '-map',
          '0:a:0',
          '-af',
          'volumedetect',
          '-f',
          'null',
          '-',
        ],
        { timeout: 10000, maxBuffer: 4 * 1024 * 1024 }
      );
      stderr = String(result.stderr || '');
    } catch (err) {
      const errText = String(err?.stderr || err?.message || '');
      const noAudioStream =
        /does not contain any stream|matches no streams|Output file #0 does not contain any stream|no audio/i.test(errText) ||
        /Invalid data found when processing input|Failed to find two consecutive MPEG audio frames|Header missing|could not find codec parameters/i.test(errText);
      if (noAudioStream && !err?.killed) {
        return { silent: true, maxVolumeDb: null, reason: 'no-audio-stream' };
      }
      console.warn('[Voice Silence Check] volumedetect failed, allowing upload:', errText.slice(0, 300));
      return { silent: false, maxVolumeDb: null, reason: 'check-failed' };
    }

    const match = /max_volume:\s*(-?inf|-?[0-9.]+)\s*dB/i.exec(stderr);
    if (!match) {
      console.warn('[Voice Silence Check] max_volume not found in ffmpeg output, allowing upload.');
      return { silent: false, maxVolumeDb: null, reason: 'unparsed' };
    }
    const raw = match[1].toLowerCase();
    if (raw.includes('inf')) {
      return { silent: true, maxVolumeDb: -Infinity, reason: 'max-volume-inf' };
    }
    const maxVolumeDb = Number(raw);
    if (!Number.isFinite(maxVolumeDb)) {
      return { silent: false, maxVolumeDb: null, reason: 'unparsed' };
    }
    if (maxVolumeDb <= SILENT_VOICE_MAX_VOLUME_DB) {
      return { silent: true, maxVolumeDb, reason: 'below-threshold' };
    }
    return { silent: false, maxVolumeDb, reason: 'audible' };
  } catch (err) {
    console.warn('[Voice Silence Check] Unexpected error, allowing upload:', err?.message || err);
    return { silent: false, maxVolumeDb: null, reason: 'check-failed' };
  } finally {
    await fs.unlink(tempFile).catch(() => {});
  }
};
