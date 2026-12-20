/**
 * LE MODE FANTÔME — la loi des TRACES (directive porteur 2026-12-20, #25120).
 *
 * « Chacune de ces configurations est réciproque. Ils doivent être regroupés
 *   dans un mode fantôme afin de ne pas laisser de trace tant qu'on n'a pas
 *   réagi ou interagi ! » — elle tranche aussi #19386.
 *
 * Six traces, une clé `privacy` chacune. La loi décide ce qui est SERVI à un
 * autre ; elle ne décide jamais ce qui est ENREGISTRÉ (le curseur de lecture
 * avance toujours : pastilles et appareils de l'utilisateur restent synchrones).
 *
 * ## Une clé absente reproduit le comportement d'avant
 *
 * La production ne joue aucune migration et les clés nouvelles n'ont AUCUN
 * défaut stocké (un défaut Zod les écrirait à `true` à la première écriture de
 * la catégorie). Leur absence se lit donc ici, par héritage :
 *
 * | trace | clé | absente, elle vaut |
 * |---|---|---|
 * | remise | `showDeliveryReceipts` | `showReadReceipts` — couper la lecture taisait déjà la remise |
 * | lecture | `showReadReceipts` | partage ; ET elle exige la remise — lire révèle qu'on a reçu |
 * | vue de story | `showStoryViews` | partage |
 * | présence dans la conversation | `showConversationPresence` | `showOnlineStatus` (#8892) |
 * | activité (frappe, enregistrement) | `showTypingIndicator` | partage |
 * | consommation d'un média | `showMediaConsumption` | la lecture EFFECTIVE (#3907) |
 *
 * Seul un booléen `false` refuse : une valeur polluée ne vaut pas un
 * consentement retiré.
 *
 * ## La réciprocité
 *
 * `visible ⇔ soi ∨ Sang ∨ (lecteur partage ∧ (sujet partage ∨ divulgué))`. Qui
 * se cache ne voit pas ; se cacher n'est pas s'aveugler soi-même ; une
 * interaction divulgue la trace du SUJET et n'ouvre jamais les yeux du LECTEUR.
 *
 * ## Le Sang (directive porteur, #25217)
 *
 * « La configuration fantôme ne s'applique pas au Sang. » Entre deux personnes
 * du même Sang, aucune trace n'est retenue, dans les deux sens : les réglages de
 * chacun continuent de valoir pour tous les autres. Qui ne le veut pas quitte
 * le Sang. `bloodBond` est une ENTRÉE : la passerelle le résout (lien RÉEL,
 * sans blocage, comptes utilisables), la loi ne lit aucun cercle. L'âge n'y
 * entre pas : un mineur du Sang suit les règles du Sang (#25223).
 *
 * La loi RESTREINT : les lois de cercle (`dm.readReceipts`, `dm.typing`,
 * `views.identity`) et de blocage s'appliquent par-dessus, ailleurs.
 *
 * Conception : `docs/product/mode-fantome/README.md`.
 */

export const TRACE_KINDS = [
  'delivery',
  'read',
  'storyView',
  'conversationPresence',
  'activity',
  'mediaConsumption',
] as const;

export type TraceKind = (typeof TRACE_KINDS)[number];

export const TRACE_PREFERENCE_KEY = {
  delivery: 'showDeliveryReceipts',
  read: 'showReadReceipts',
  storyView: 'showStoryViews',
  conversationPresence: 'showConversationPresence',
  activity: 'showTypingIndicator',
  mediaConsumption: 'showMediaConsumption',
} as const satisfies Record<TraceKind, string>;

export type TracePreferenceKey = (typeof TRACE_PREFERENCE_KEY)[TraceKind];

/** Ce que la base porte VRAIMENT de la catégorie `privacy` : un document PARTIEL. */
export type StoredTracePreferences = Partial<Record<TracePreferenceKey | 'showOnlineStatus', boolean>>;

type StoredInput = StoredTracePreferences | null | undefined;

/** `undefined` quand la clé n'est pas un booléen posé : l'héritage décide alors. */
const explicit = (stored: StoredInput, key: TracePreferenceKey | 'showOnlineStatus'): boolean | undefined => {
  const value = stored?.[key];
  return typeof value === 'boolean' ? value : undefined;
};

const sharesDelivery = (stored: StoredInput): boolean =>
  explicit(stored, 'showDeliveryReceipts') ?? explicit(stored, 'showReadReceipts') ?? true;

const sharesRead = (stored: StoredInput): boolean =>
  (explicit(stored, 'showReadReceipts') ?? true) && sharesDelivery(stored);

const RESOLVERS: Readonly<Record<TraceKind, (stored: StoredInput) => boolean>> = {
  delivery: sharesDelivery,
  read: sharesRead,
  storyView: (stored) => explicit(stored, 'showStoryViews') ?? true,
  conversationPresence: (stored) =>
    explicit(stored, 'showConversationPresence') ?? explicit(stored, 'showOnlineStatus') ?? true,
  activity: (stored) => explicit(stored, 'showTypingIndicator') ?? true,
  mediaConsumption: (stored) => explicit(stored, 'showMediaConsumption') ?? sharesRead(stored),
};

/**
 * Le sujet de ce document partage-t-il cette trace ? Un document absent (invité
 * sans compte, utilisateur sans réglage) partage tout, comme aujourd'hui.
 */
export const sharesTrace = (stored: StoredInput, kind: TraceKind): boolean => RESOLVERS[kind](stored);

export type TraceVisibilityInput = {
  /** Le lecteur EST le sujet : il relit sa propre trace. */
  readonly isSelf: boolean;
  /** Lecteur et sujet sont du même Sang : entre eux le mode fantôme ne retient rien (#25217). */
  readonly bloodBond: boolean;
  /** `sharesTrace(préférences du sujet, trace)`. */
  readonly subjectShares: boolean;
  /** `sharesTrace(préférences du lecteur, trace)` — la réciprocité. */
  readonly viewerShares: boolean;
  /** Une interaction du sujet a divulgué cette trace pour cet objet. */
  readonly disclosed: boolean;
};

/** La règle, pure. Voir l'en-tête. */
export const resolveTraceVisibility = (input: TraceVisibilityInput): boolean =>
  input.isSelf || input.bloodBond || (input.viewerShares && (input.subjectShares || input.disclosed));

// ── Le mode fantôme : un interrupteur, six traces ──────────────────────────

/**
 * Le patch `privacy` de l'interrupteur « Mode fantôme ». Le volet POSITION ne
 * vit pas ici : il reste `User.locationGhostAt` (`PUT /me/location/ghost`),
 * que le client pose dans le même geste. Chaque clé reste réglable ensuite.
 *
 * Éteindre rend chaque trace à ce qu'elle vaudrait SANS le mode (#25149) : la
 * présence en conversation reprend la valeur du statut en ligne, que
 * l'interrupteur ne touche pas. L'écrire à `true` en dur rouvrirait ce que la
 * personne avait fermé avant d'allumer. `stored` est le document courant.
 */
export const ghostModePrivacyPatch = (on: boolean, stored?: StoredInput): Record<TracePreferenceKey, boolean> => ({
  ...(Object.fromEntries(TRACE_KINDS.map((kind) => [TRACE_PREFERENCE_KEY[kind], !on])) as Record<
    TracePreferenceKey,
    boolean
  >),
  showConversationPresence: !on && (explicit(stored, 'showOnlineStatus') ?? true),
});

/**
 * Le patch `privacy` d'UN réglage de trace. Rallumer la lecture rallume la
 * remise quand elle était retenue : la loi exige la remise pour la lecture, et
 * un réglage qu'on allume sans qu'il s'allume n'a pas d'effet.
 */
export const tracePreferencePatch = (
  kind: TraceKind,
  shares: boolean,
  stored?: StoredInput
): Partial<Record<TracePreferenceKey, boolean>> => ({
  [TRACE_PREFERENCE_KEY[kind]]: shares,
  ...(kind === 'read' && shares && !sharesDelivery(stored) ? { showDeliveryReceipts: true } : {}),
});

/** Toutes les traces sont retenues — lu sur l'EFFET (héritages compris), pas sur les clés. */
export const isTraceGhost = (stored: StoredInput): boolean => TRACE_KINDS.every((kind) => !sharesTrace(stored, kind));

export type TraceGhostState = 'on' | 'off' | 'partial';

/** L'état de l'interrupteur : allumé, éteint, ou partiel quand une partie des traces est retenue. */
export const traceGhostState = (stored: StoredInput): TraceGhostState => {
  const hidden = TRACE_KINDS.filter((kind) => !sharesTrace(stored, kind)).length;
  if (hidden === TRACE_KINDS.length) return 'on';
  return hidden === 0 ? 'off' : 'partial';
};

// ── La sortie par interaction ──────────────────────────────────────────────

export type TraceInteraction =
  | {
      readonly target: 'message';
      readonly gesture: 'reaction' | 'reply' | 'send' | 'vote';
      readonly conversationId: string;
      /** `createdAt` du message touché (ou envoyé). */
      readonly messageCreatedAt: Date;
    }
  | { readonly target: 'media'; readonly attachmentId: string; readonly played: boolean }
  | { readonly target: 'story'; readonly postId: string };

export type TraceDisclosure =
  | {
      readonly scope: 'conversation';
      readonly conversationId: string;
      readonly through: Date;
      readonly traces: readonly TraceKind[];
    }
  | { readonly scope: 'attachment'; readonly attachmentId: string; readonly traces: readonly TraceKind[] }
  | { readonly scope: 'post'; readonly postId: string; readonly traces: readonly TraceKind[] };

/**
 * Ce qu'une interaction divulgue — « si on like un message alors on marque
 * tous ceux avant comme reçus et lus ; idem si tu likes une vidéo on la marque
 * reçue, et si elle est lue on la marque lue » (2026-12-20).
 */
export const disclosureOfInteraction = (interaction: TraceInteraction): TraceDisclosure => {
  switch (interaction.target) {
    case 'message':
      return {
        scope: 'conversation',
        conversationId: interaction.conversationId,
        through: interaction.messageCreatedAt,
        traces: ['delivery', 'read'],
      };
    case 'media':
      return {
        scope: 'attachment',
        attachmentId: interaction.attachmentId,
        traces: interaction.played ? ['delivery', 'mediaConsumption'] : ['delivery'],
      };
    case 'story':
      return { scope: 'post', postId: interaction.postId, traces: ['storyView'] };
  }
};

/** Le filigrane d'une conversation couvre le message touché et tout ce qui le précède. */
export const isDisclosedThrough = (messageCreatedAt: Date, watermark: Date | null | undefined): boolean =>
  watermark != null && messageCreatedAt.getTime() <= watermark.getTime();

// ── La transmission différée du journal local ──────────────────────────────

export type DeferredTraceAtInput = {
  /** L'heure que l'appareil a journalisée. */
  readonly claimedAt: Date;
  /** Ce avant quoi la trace ne peut pas exister : création du message, ou sa remise pour une lecture. */
  readonly floor: Date;
  readonly now: Date;
};

/**
 * L'heure RÉELLE d'une trace transmise en différé, bornée : jamais avant son
 * plancher (une lecture antérieure à la réception ne se forge pas), jamais dans
 * le futur. `null` ⇒ la trace n'est pas admissible (date illisible, ou plancher
 * postérieur à maintenant).
 */
export const admissibleDeferredTraceAt = (input: DeferredTraceAtInput): Date | null => {
  const claimed = input.claimedAt.getTime();
  const floor = input.floor.getTime();
  const now = input.now.getTime();
  if (Number.isNaN(claimed) || Number.isNaN(floor) || Number.isNaN(now) || floor > now) return null;
  return new Date(Math.min(Math.max(claimed, floor), now));
};
