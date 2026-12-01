import type { AudioKind } from '@meeshy/shared/types/content-origin';

import { floorMediaSeconds, formatMediaTime } from './seek-track';
import { truncateMiddle, voiceFileLabel } from './voice-file-name';

export type AudioHeading = Exclude<AudioKind, 'voice'>;

export type AudioPresentation = {
  readonly heading: AudioHeading | null;
  readonly track: 'waveform' | 'progress';
  readonly fileName: string | null;
};

const FILE_NAME_MAX = 28;

export function audioPresentationOf(attachment: { readonly audioKind?: string | null; readonly originalName?: string | null }): AudioPresentation {
  const name = (attachment.originalName ?? '').trim();
  switch (attachment.audioKind) {
    case 'file':
      return { heading: 'file', track: 'progress', fileName: name === '' ? null : truncateMiddle(name, FILE_NAME_MAX) };
    case 'talkie':
    case 'voicemail':
      return { heading: attachment.audioKind, track: 'waveform', fileName: null };
    case 'voice':
      return { heading: null, track: 'waveform', fileName: null };
    default:
      return { heading: null, track: 'waveform', fileName: voiceFileLabel(name, FILE_NAME_MAX) };
  }
}

const pad = (value: number): string => String(value).padStart(2, '0');

export function formatAudioTime(seconds: number): string {
  const total = floorMediaSeconds(seconds);
  if (total < 3600) return formatMediaTime(seconds);
  return `${Math.floor(total / 3600)}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}
