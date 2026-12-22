import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { VIDEO_PROCESSOR } from './videos.constants';

const execFileAsync = promisify(execFile);

/** The file is not a decodable video (terminal: no retry). */
export class InvalidMediaError extends Error {
  constructor() {
    super('Input is not a decodable video');
    this.name = 'InvalidMediaError';
  }
}

export interface MediaInfo {
  duration: number;
  metadata: {
    codec_name: string;
    width: number;
    height: number;
    format: string;
    mime: string;
  };
}

interface FfprobeOutput {
  format: { duration?: string; format_name: string };
  streams: { codec_name: string; width: number; height: number }[];
}

const EXEC_OPTIONS = {
  timeout: VIDEO_PROCESSOR.FFMPEG_TIMEOUT_MS,
  killSignal: 'SIGKILL' as const,
};

/** Only local files and common containers: blocks protocol/demuxer abuse. */
const INPUT_WHITELIST = [
  '-protocol_whitelist',
  'file',
  '-format_whitelist',
  'mov,matroska,webm,avi,mpegts,mpeg,flv',
];

function mimeFromFormat(formatName: string): string {
  if (formatName.includes('mp4')) return 'video/mp4';
  if (formatName.includes('webm')) return 'video/webm';
  if (formatName === 'avi') return 'video/x-msvideo';
  return 'video/mpeg';
}

/** True when the child process itself could not run (ENOENT, EACCES...). */
function isSpawnFailure(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    typeof (error as { code: unknown }).code === 'string'
  );
}

/**
 * Extracts duration/stream metadata with ffprobe and writes one JPEG frame
 * with ffmpeg. Decoding failures become InvalidMediaError (terminal);
 * failures to spawn the binaries propagate so the job is retried.
 */
export async function probeAndCaptureThumbnail(
  inputPath: string,
  thumbnailPath: string,
): Promise<MediaInfo> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        ...INPUT_WHITELIST,
        '-select_streams',
        'V:0',
        '-show_entries',
        'format=duration,format_name:stream=width,height,codec_name',
        '-of',
        'json',
        inputPath,
      ],
      EXEC_OPTIONS,
    );
    const { format, streams } = JSON.parse(stdout) as FfprobeOutput;
    const duration = Number(format.duration);
    if (!streams.length || !Number.isFinite(duration) || duration <= 0) {
      throw new InvalidMediaError();
    }
    await execFileAsync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-nostdin',
        ...INPUT_WHITELIST,
        '-i',
        inputPath,
        '-map',
        '0:V:0',
        '-frames:v',
        '1',
        '-vf',
        `scale=${VIDEO_PROCESSOR.THUMBNAIL_WIDTH}:-2`,
        '-threads',
        '1',
        thumbnailPath,
      ],
      EXEC_OPTIONS,
    );
    return {
      duration,
      metadata: {
        ...streams[0],
        format: format.format_name,
        mime: mimeFromFormat(format.format_name),
      },
    };
  } catch (error) {
    if (isSpawnFailure(error)) throw error;
    throw new InvalidMediaError();
  }
}
