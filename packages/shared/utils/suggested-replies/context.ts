/**
 * LA LOI DU CONTEXTE des réponses suggérées (#22901) : le modèle reçoit exactement ce
 * que l'écran a servi au lecteur, dans la langue où il l'a lu, et l'oublie quand l'écran
 * l'oublie.
 *
 * C'est une loi SŒUR de l'éligibilité de la traduction sur l'appareil
 * (`DeviceTranslationEligibility`, `translationMayTravel`), pas une modification : la
 * traduction exclut mes messages et tout contenu protégé parce qu'elle peut être
 * PARTAGÉE ; une suggestion ne sort jamais de l'appareil, donc elle lit mes messages et un
 * contenu protégé UNE FOIS OUVERT par ce lecteur.
 *
 * | élément | entre si |
 * |---|---|
 * | événement système | jamais |
 * | supprimé, expiré | jamais |
 * | chiffré de bout en bout | déchiffré sur cet appareil (`witness.decrypted`) |
 * | vue unique | ouverte pendant cette visite (`witness.opened`) |
 * | flamme à durée ou après lecture | affichée pendant cette visite (`witness.displayed`) |
 * | flouté, voilé | révélé pendant cette visite (`witness.revealed`) |
 * | tout le reste | toujours |
 *
 * FERMÉE PAR DÉFAUT : un élément qui cumule plusieurs protections doit les avoir toutes
 * levées. Les locuteurs y deviennent `Me`, `A`, `B`… : aucun nom choisi par son porteur
 * n'entre dans le prompt. La fenêtre part du plus récent et remonte jusqu'à dix messages
 * reçus ou seize entrées ; chaque entrée est plafonnée à soixante mots.
 *
 * LES EXEMPLES DE TON (D11, #26783) viennent du SEUL fil reçu ici : mes messages texte,
 * admis, de un à douze mots, sans doublon, du plus récent au plus ancien, cinq au plus, et
 * aucun s'il y en a moins de deux. Un contenu qui meurt (vue unique, flamme, flou, échéance)
 * ne sert jamais d'ancre ; un message chiffré déchiffré ici en sert, et la suggestion meurt
 * avec lui comme avec la fenêtre.
 */
import type {
  SuggestedReplyContext,
  SuggestedReplyContextEntry,
  SuggestedReplyItemKind,
  SuggestedReplyThreadItem,
  SuggestedReplyWitness,
} from '../../types/suggested-replies.js';
import { SUGGESTED_REPLY_LIMITS } from './catalog.js';

const MARKERS: Readonly<Record<Exclude<SuggestedReplyItemKind, 'text' | 'voice'>, string>> = {
  image: '[photo]',
  video: '[video]',
  sticker: '[sticker]',
  location: '[location]',
  'missed-call': '[missed call]',
  file: '[file]',
};

const has = (ids: readonly string[] | undefined, id: string): boolean => (ids ?? []).includes(id);

/** L'élément est-il protégé, c'est-à-dire n'entre-t-il que par le témoin ? */
export const isSuggestedReplyItemProtected = (item: SuggestedReplyThreadItem): boolean =>
  (item.nature ?? 'ordinary') !== 'ordinary' || item.blurred === true || item.endToEnd === true;

export const isSuggestedReplyItemExpired = (item: SuggestedReplyThreadItem, now: number): boolean =>
  item.expiresAt !== null && item.expiresAt !== undefined && item.expiresAt <= now;

/** L'élément peut-il entrer dans le contexte, au vu de ce que cette visite en a fait ? */
export const isSuggestedReplyItemAdmitted = (
  item: SuggestedReplyThreadItem,
  witness: SuggestedReplyWitness,
  now: number,
): boolean => {
  if (item.role === 'system' || item.deleted === true || isSuggestedReplyItemExpired(item, now)) return false;
  if (item.endToEnd === true && !has(witness.decrypted, item.id)) return false;
  const nature = item.nature ?? 'ordinary';
  if (nature === 'view-once' && !has(witness.opened, item.id)) return false;
  if ((nature === 'timed-flame' || nature === 'after-read-flame') && !has(witness.displayed, item.id)) return false;
  if (item.blurred === true && !has(witness.revealed, item.id)) return false;
  return true;
};

const capWords = (text: string): string => {
  const words = text.split(/\s+/).filter((word) => word.length > 0);
  if (words.length <= SUGGESTED_REPLY_LIMITS.contextWords) return words.join(' ');
  return `${words.slice(0, SUGGESTED_REPLY_LIMITS.contextWords).join(' ')}…`;
};

const duration = (seconds: number | null | undefined): string | null => {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return null;
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

/** Ce que l'entrée dit au modèle : le texte servi, précédé d'un marqueur pour un média. */
export const renderSuggestedReplyEntryText = (item: SuggestedReplyThreadItem): string | null => {
  const text = capWords((item.text ?? '').trim());
  const kind = item.kind ?? 'text';
  if (kind === 'text') return text.length > 0 ? text : null;
  const length = kind === 'voice' ? duration(item.durationSeconds) : null;
  const marker = kind === 'voice' ? (length ? `[voice ${length}]` : '[voice]') : MARKERS[kind];
  return text.length > 0 ? `${marker} "${text}"` : marker;
};

const styleExampleText = (
  item: SuggestedReplyThreadItem,
  witness: SuggestedReplyWitness,
  now: number,
): string | null => {
  if (item.role !== 'me' || (item.kind ?? 'text') !== 'text') return null;
  if ((item.nature ?? 'ordinary') !== 'ordinary' || item.blurred === true) return null;
  if (item.expiresAt !== null && item.expiresAt !== undefined) return null;
  if (!isSuggestedReplyItemAdmitted(item, witness, now)) return null;
  const words = (item.text ?? '').split(/\s+/).filter((word) => word.length > 0);
  if (words.length === 0 || words.length > SUGGESTED_REPLY_LIMITS.styleWords) return null;
  return words.join(' ');
};

type StyleExample = { readonly item: SuggestedReplyThreadItem; readonly text: string };

const styleExamplesOf = (
  items: readonly SuggestedReplyThreadItem[],
  witness: SuggestedReplyWitness,
  now: number,
): readonly StyleExample[] => {
  const picked: StyleExample[] = [];
  for (let index = items.length - 1; index >= 0 && picked.length < SUGGESTED_REPLY_LIMITS.styleExamples; index -= 1) {
    const item = items[index];
    const text = item ? styleExampleText(item, witness, now) : null;
    if (!item || text === null || picked.some((example) => example.text === text)) continue;
    picked.push({ item, text });
  }
  return picked.length >= SUGGESTED_REPLY_LIMITS.styleExamplesMin ? picked : [];
};

const label = (index: number): string => (index < 26 ? String.fromCharCode(65 + index) : `S${index + 1}`);

export const buildSuggestedReplyContext = ({
  items,
  witness,
  now,
}: {
  readonly items: readonly SuggestedReplyThreadItem[];
  readonly witness: SuggestedReplyWitness;
  readonly now: number;
}): SuggestedReplyContext => {
  const window: { readonly item: SuggestedReplyThreadItem; readonly text: string }[] = [];
  let received = 0;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (received >= SUGGESTED_REPLY_LIMITS.contextReceived) break;
    if (window.length >= SUGGESTED_REPLY_LIMITS.contextEntries) break;
    const item = items[index];
    if (!item || !isSuggestedReplyItemAdmitted(item, witness, now)) continue;
    const text = renderSuggestedReplyEntryText(item);
    if (text === null) continue;
    window.unshift({ item, text });
    if (item.role === 'other') received += 1;
  }

  const labels = new Map<string, string>();
  const entries: SuggestedReplyContextEntry[] = window.map(({ item, text }) => {
    if (item.role === 'me') return { speaker: 'Me', text, language: item.language ?? null };
    const known = labels.get(item.speaker);
    const speaker = known ?? label(labels.size);
    if (!known) labels.set(item.speaker, speaker);
    return { speaker, text, language: item.language ?? null };
  });

  const examples = styleExamplesOf(items, witness, now);
  const windowProtected = window.map(({ item }) => item).filter(isSuggestedReplyItemProtected).map((item) => item.id);
  const examplesProtected = examples
    .map(({ item }) => item)
    .filter((item) => isSuggestedReplyItemProtected(item) && !windowProtected.includes(item.id))
    .map((item) => item.id);
  const deadlines = window
    .map(({ item }) => item.expiresAt)
    .filter((value): value is number => typeof value === 'number');

  return {
    entries,
    styleExamples: examples.map(({ text }) => text),
    protectedIds: [...windowProtected, ...examplesProtected],
    expiresAt: deadlines.length > 0 ? Math.min(...deadlines) : null,
  };
};
