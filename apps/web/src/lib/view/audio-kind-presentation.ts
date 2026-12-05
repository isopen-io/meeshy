import type { AudioKind } from '@meeshy/shared/types/content-origin';

import { floorMediaSeconds, formatMediaTime } from './seek-track';
import { truncateMiddle, voiceFileLabel } from './voice-file-name';

export type AudioHeading = Exclude<AudioKind, 'voice'>;

export type AudioPresentation = {
  readonly heading: AudioHeading | null;
  readonly track: 'waveform' | 'spectrum' | 'progress';
  readonly fileName: string | null;
  readonly forcesSpeed: boolean;
};

const FILE_NAME_MAX = 28;

export const AUDIO_TRACK_MIN_WIDTH = 'min(9rem, 100%)';

export function audioPresentationOf(attachment: { readonly audioKind?: string | null | undefined; readonly originalName?: string | null | undefined }): AudioPresentation {
  const name = (attachment.originalName ?? '').trim();
  switch (attachment.audioKind) {
    case 'file':
      return { heading: 'file', track: 'progress', fileName: name === '' ? null : truncateMiddle(name, FILE_NAME_MAX), forcesSpeed: true };
    case 'talkie':
      return { heading: 'talkie', track: 'spectrum', fileName: null, forcesSpeed: false };
    case 'voicemail':
      return { heading: 'voicemail', track: 'waveform', fileName: null, forcesSpeed: false };
    case 'voice':
      return { heading: null, track: 'waveform', fileName: null, forcesSpeed: false };
    default:
      return { heading: null, track: 'waveform', fileName: voiceFileLabel(name, FILE_NAME_MAX), forcesSpeed: false };
  }
}

const pad = (value: number): string => String(value).padStart(2, '0');

export function formatAudioTime(seconds: number): string {
  const total = floorMediaSeconds(seconds);
  if (total < 3600) return formatMediaTime(seconds);
  return `${Math.floor(total / 3600)}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}

const MINUS = '\u2212';

export function formatAudioRemaining({ total, position }: { readonly total: number; readonly position: number }): string {
  const left = Number.isFinite(total) && Number.isFinite(position) ? Math.max(0, Math.ceil(total - position)) : 0;
  return `${MINUS}${formatAudioTime(left)}`;
}
