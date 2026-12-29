import { isSameLanguage, normalizeLanguageForDedup } from './language-normalize.js';
import type { TranslationAction } from './translation-display.js';

/**
 * LA TRANSCRIPTION D'UN VOCAL (#26780) — les langues que sa rangée de drapeaux
 * offre, ce que ces drapeaux rendent inutile, et ce qu'on lit d'elle quand elle
 * est longue. Lois pures, à l'identique sur les trois clients :
 * `VoiceTranscriptLaw.swift` (MeeshyUI) et `VoiceTranscriptLaw.kt`
 * (`:core:model`) rejouent les mêmes vecteurs (`fixtures/reading-modes/` :
 * `voice-languages`, `voice-flags-offer` et `transcript-fold`).
 */

/** Au-delà, une transcription se replie. En unités UTF-16 : un compte de mots ne dirait rien du chinois ni du thaï. */
export const LONG_TRANSCRIPT_THRESHOLD = 255;

export type VoiceLanguagesInput = {
  /** La langue parlée ; inconnue, rien ne s'offre. */
  readonly origin: string | null | undefined;
  readonly tracks: readonly string[];
};

export type FoldedTranscript = {
  readonly isLong: boolean;
  /** `shown[i]` est le segment `i`, entier ou coupé : son index et ses bornes restent ceux de la transcription. */
  readonly shown: readonly string[];
};

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * La langue parlée, puis chaque piste traduite, une fois par langue. L'ordre des
 * pistes est celui de leur langue : le serveur les rend dans une carte sans ordre.
 * Moins de deux langues : aucune, il n'y a rien à choisir.
 */
export function voiceLanguages({ origin, tracks }: VoiceLanguagesInput): readonly string[] {
  if (origin === null || origin === undefined || origin.trim() === '') return [];
  const sorted = tracks
    .filter((code) => code.trim() !== '')
    .map((code) => ({ code, key: normalizeLanguageForDedup(code) }))
    .sort((a, b) => compare(a.key, b.key) || compare(a.code, b.code));
  const spoken = normalizeLanguageForDedup(origin);
  const translated = sorted.filter(({ key }, i) => key !== spoken && key !== sorted[i - 1]?.key).map(({ code }) => code);
  return translated.length === 0 ? [] : [origin, ...translated];
}

export type VoiceFlagsInput = {
  /** Ce que la marque du message propose. */
  readonly action: TranslationAction;
  /** La langue de la version qu'on entend ; inconnue, le retour à l'original n'est pas offert. */
  readonly heard: string | null | undefined;
  /** La rangée de drapeaux du lecteur, telle que `voiceLanguages` la rend. */
  readonly languages: readonly string[];
};

/**
 * Un drapeau du lecteur fait déjà ce que ferait la marque du message : elle
 * s'efface, une langue ne se montre pas deux fois sous un même vocal. Une langue
 * sans piste n'a pas de drapeau au lecteur, et le drapeau de l'original n'y
 * ramène que d'une piste traduite : la marque reste alors, seule à le faire.
 */
export function voiceFlagsOffer({ action, heard, languages }: VoiceFlagsInput): boolean {
  if (action.action === 'translate') return languages.some((code) => isSameLanguage(code, action.language));
  if (action.action === 'none' || heard === null || heard === undefined) return false;
  return languages.slice(1).some((code) => isSameLanguage(code, heard));
}

const isBlank = (char: string): boolean => char.trim() === '';

const wholeLength = (texts: readonly string[]): number =>
  texts.reduce((length, text) => (text === '' ? length : length + text.length + (length === 0 ? 0 : 1)), 0);

/** Le texte jusqu'au dernier blanc que `room` laisse voir ; vide quand il n'y en a pas. */
const cutAtWord = (text: string, room: number): string => {
  const blanks = text.slice(0, room + 1).split('').map(isBlank);
  return text.slice(0, Math.max(0, blanks.lastIndexOf(true))).trimEnd();
};

const cutClean = (text: string, room: number): string => {
  const lead = text.charCodeAt(room - 1);
  const splitsPair = lead >= 0xd800 && lead <= 0xdbff;
  return text.slice(0, splitsPair ? room - 1 : room);
};

/** Ce qui se lit de la transcription repliée ; courte, elle se rend telle quelle. */
export function foldTranscript(segments: readonly string[]): FoldedTranscript {
  const texts = segments.map((segment) => segment.trim());
  if (wholeLength(texts) <= LONG_TRANSCRIPT_THRESHOLD) return { isLong: false, shown: segments };
  const overflow = texts.findIndex((_, i) => wholeLength(texts.slice(0, i + 1)) > LONG_TRANSCRIPT_THRESHOLD);
  const used = wholeLength(texts.slice(0, overflow));
  const room = LONG_TRANSCRIPT_THRESHOLD - used - (used === 0 ? 0 : 1);
  const text = texts[overflow] ?? '';
  const leavesTooLittle = used * 2 < LONG_TRANSCRIPT_THRESHOLD;
  const cut = cutAtWord(text, room) || (leavesTooLittle ? cutClean(text, room) : '');
  const kept = [...segments.slice(0, overflow), ...(cut === '' ? [] : [cut])];
  return { isLong: true, shown: kept.map((shown, i) => (i === kept.length - 1 ? `${shown.trimEnd()}…` : shown)) };
}
