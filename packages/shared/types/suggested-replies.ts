/**
 * Les réponses suggérées, rédigées SUR L'APPAREIL (#22901–#22907, milestone #328).
 *
 * Décision porteur du 2026-12-08 : modèle local uniquement. Rien ne sort de l'appareil,
 * ni le contexte, ni les suggestions. Un contenu protégé (éphémère, vue unique, flouté,
 * chiffré de bout en bout) n'entre dans le contexte qu'une fois AFFICHÉ, OUVERT, RÉVÉLÉ
 * ou DÉCHIFFRÉ par ce lecteur, et il en sort quand l'écran l'oublie.
 *
 * Ce fichier déclare les FORMES ; les lois vivent dans `utils/suggested-replies/`, leurs
 * miroirs dans MeeshySDK (`Models/SuggestedReplies/`) et `:core:model`
 * (`me.meeshy.sdk.model.suggestedreplies`), et les vecteurs écrits à la main dans
 * `fixtures/suggested-replies/`. Source : `docs/product/reponses-suggerees-locales.md`.
 */
/** La posture d'une suggestion : trois postures différentes par rangée. */
export const SUGGESTED_REPLY_STANCES = ['positive', 'neutral', 'negative'] as const;
export type SuggestedReplyStance = (typeof SUGGESTED_REPLY_STANCES)[number];

/**
 * Les situations que le PLANCHER sait reconnaître, dans l'ordre où le classifieur les
 * essaie : la première qui convient gagne.
 */
export const SUGGESTED_REPLY_SITUATIONS = [
  'missed-call',
  'location',
  'how-are-you',
  'time-question',
  'place-question',
  'invitation',
  'farewell',
  'thanks',
  'apology',
  'good-news',
  'bad-news',
  'laughter',
  'greeting',
  'acknowledgement',
  'open-question',
  'yes-no-question',
  'media',
] as const;
export type SuggestedReplySituation = (typeof SUGGESTED_REPLY_SITUATIONS)[number];

/** Le genre d'un élément du fil, vu par la loi du contexte. */
export const SUGGESTED_REPLY_ITEM_KINDS = [
  'text',
  'voice',
  'image',
  'video',
  'sticker',
  'location',
  'missed-call',
  'file',
] as const;
export type SuggestedReplyItemKind = (typeof SUGGESTED_REPLY_ITEM_KINDS)[number];

/** La nature de disparition, celle de `contentExitLaw` (`utils/content-exit-law.ts`). */
export const SUGGESTED_REPLY_NATURES = ['ordinary', 'timed-flame', 'after-read-flame', 'view-once'] as const;
export type SuggestedReplyNature = (typeof SUGGESTED_REPLY_NATURES)[number];

/**
 * Pourquoi rien n'est proposé. Énumératif FERMÉ : il sert les témoins et les compteurs
 * agrégés, jamais un texte montré à l'utilisateur.
 */
export const SUGGESTED_REPLY_SILENCE_REASONS = [
  'disabled',
  'read-only',
  'empty-thread',
  'last-is-system',
  'last-is-mine',
  'last-unavailable',
  'last-unreadable-e2ee',
  'last-unopened-protected',
  'anchor-not-displayed',
  'composer-not-empty',
  'no-language',
  'sensitive-topic',
  'group-too-large',
  'group-not-addressed',
] as const;
export type SuggestedReplySilenceReason = (typeof SUGGESTED_REPLY_SILENCE_REASONS)[number];

/**
 * Une suggestion PRÊTE à montrer. Elle ne naît que de la loi de sortie
 * (`acceptSuggestedReplies`) ou du plancher : c'est cette loi, rejouée sur les trois
 * plateformes, qui garde la frontière avec un modèle, pas un schéma de plus.
 */
export type SuggestedReply = {
  readonly stance: SuggestedReplyStance;
  readonly text: string;
};

/** Une proposition BRUTE d'un moteur : rien n'y est encore garanti. */
export type SuggestedReplyCandidate = {
  readonly stance?: string | null;
  readonly text?: string | null;
};

/**
 * Un élément du fil tel que l'APPLICATION le remet à la loi : son texte est celui que
 * l'écran SERT (projection du Prisme qui alimente la bulle), jamais l'original relu ici.
 * Les champs absents prennent la valeur qui ferme : un élément sans nature déclarée est
 * `ordinary` parce que l'adaptateur la lit toujours ; tout le reste vaut « rien ».
 */
export type SuggestedReplyThreadItem = {
  readonly id: string;
  readonly role: 'me' | 'other' | 'system';
  /** Clé opaque du locuteur (identifiant d'expéditeur). Jamais son nom. */
  readonly speaker: string;
  /** Texte servi, légende servie ou transcription servie. */
  readonly text?: string | null;
  /** Langue du texte servi. */
  readonly language?: string | null;
  readonly kind?: SuggestedReplyItemKind;
  readonly durationSeconds?: number | null;
  readonly nature?: SuggestedReplyNature;
  readonly blurred?: boolean;
  readonly endToEnd?: boolean;
  readonly deleted?: boolean;
  /** Échéance de destruction, en millisecondes depuis l'époque. */
  readonly expiresAt?: number | null;
  /** Le message me mentionne ou me répond. */
  readonly addressesMe?: boolean;
};

/**
 * Le témoin du lecteur : ce que CETTE visite a fait des contenus protégés. Rien de ce
 * témoin ne se persiste ; il meurt avec l'écran.
 */
export type SuggestedReplyWitness = {
  /** Éphémères (à durée ou après lecture) affichés pendant cette visite. */
  readonly displayed?: readonly string[];
  /** Floutés ou voilés révélés pendant cette visite. */
  readonly revealed?: readonly string[];
  /** Vues uniques ouvertes pendant cette visite, contenu encore en mémoire. */
  readonly opened?: readonly string[];
  /** Messages chiffrés de bout en bout déchiffrés sur cet appareil. */
  readonly decrypted?: readonly string[];
};

export type SuggestedReplyContextEntry = {
  /** `Me`, ou une étiquette neutre `A`, `B`… : aucun nom n'entre dans le prompt. */
  readonly speaker: string;
  readonly text: string;
  readonly language: string | null;
};

export type SuggestedReplyContext = {
  readonly entries: readonly SuggestedReplyContextEntry[];
  /**
   * Deux à cinq de mes réponses courtes, tirées du SEUL fil courant (D11, #26783), du plus
   * récent au plus ancien : le modèle y lit mon ton, jamais un contenu à reprendre.
   */
  readonly styleExamples: readonly string[];
  /** Les éléments entrés grâce au témoin : la suggestion meurt dès que l'un d'eux en sort. */
  readonly protectedIds: readonly string[];
  /** La plus proche échéance de destruction du contexte : la suggestion meurt avec elle. */
  readonly expiresAt: number | null;
};

export type SuggestedRepliesPlanInput = {
  readonly items: readonly SuggestedReplyThreadItem[];
  readonly witness: SuggestedReplyWitness;
  readonly now: number;
  /** Rang 1 du Prisme du lecteur : la langue dans laquelle on lui propose d'écrire (D1, #22883). */
  readonly readerLanguage: string | null;
  readonly enabled: boolean;
  readonly composerEmpty: boolean;
  readonly anchorDisplayed: boolean;
  readonly readOnly: boolean;
  readonly isGroup: boolean;
  readonly activeMembers?: number;
};

export type SuggestedRepliesPlan =
  | { readonly kind: 'silent'; readonly reason: SuggestedReplySilenceReason }
  | {
      readonly kind: 'suggest';
      readonly anchorId: string;
      readonly replyLanguage: string;
      readonly situation: SuggestedReplySituation | null;
      /** Le plancher : trois phrases relues, ou rien si la langue n'est pas au catalogue. */
      readonly floor: readonly SuggestedReply[];
      readonly context: SuggestedReplyContext;
    };
