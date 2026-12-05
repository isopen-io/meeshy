import { VIEWER_ID } from './fixtures-viewer-id';
import type { Message, MessageTranslation, Participant } from './types';

/**
 * LE SOCLE DES FIXTURES — EXTRAIT de `fixtures.ts` (#5695, étape 1).
 *
 * `fixtures.ts` a franchi le budget de taille (1000-1200 lignes,
 * `CLAUDE.md` § Code Style) : ce fichier en porte les briques COMMUNES —
 * l'horloge relative, les cinq personnes du jeu, les usines `message()` /
 * `translation()`, les défauts de participant / message / pièce jointe / le
 * défaut de conversation — pour que `fixtures.ts` (le corpus « Équipe
 * déploiement » et les conversations de la liste) ET `fixtures-catchup.ts`
 * (le corpus « rattrapage », #5695) les IMPORTENT tous deux, sans qu'aucun
 * ne réécrive la sienne.
 *
 * EXTRACTION PURE : aucune ligne de comportement ne change ici — c'est ce
 * qui permet à `bun test` de rester vert avant l'ajout du corpus de
 * rattrapage, la preuve que l'extraction n'a rien déplacé d'observable.
 */

/** `minutesAgo(90)` = il y a 90 minutes. Le fil se lit donc toujours comme aujourd'hui. */
export const minutesAgo = (minutes: number): Date => new Date(Date.now() - minutes * 60_000);

/**
 * `daysAgo` jours avant AUJOURD'HUI (calendrier LOCAL), à `hour:minute` —
 * DÉPLACÉ depuis `fixtures-catchup.ts` (#5696, étape 4b) plutôt que recopié :
 * `fixtures-river.ts` en a besoin pour l'ouverture du Salon Rivière, exactement
 * pour la même raison que #5695 l'a écrit — construire une date-calendrier
 * directement plutôt qu'espérer qu'un delta de minutes (`minutesAgo`) retombe
 * à plus de 3 h d'un minuit local.
 */
export const dayAt = (daysAgo: number, hour: number, minute: number): Date => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, hour, minute, 0, 0);
};

/**
 * L'ANCRE DU FIL « ÉQUIPE DÉPLOIEMENT » — `minutesAgo(96..82)` place ses huit
 * horodatages sur une fenêtre de 14 minutes qui, entre ~00:00 et ~01:36 heure
 * de Paris, franchit minuit et fait basculer `c-deploiement` en section
 * « Hier » (`lens/sections.test.ts` : « AUJOURD'HUI contient c-deploiement »).
 *
 * Le calendrier qui tranche est celui du LECTEUR de la loi partagée
 * (`resolveConversationSections` / `localCalendarDate`, qui compare deux
 * jours dans le `timeZone` REÇU, jamais celui du process) — le témoin fixe
 * `'Europe/Paris'`, donc c'est ce fuseau qui décide ici aussi, PAS
 * `new Date().getDate()` : sous `bun test`, le process tourne en `UTC`
 * (`Intl.DateTimeFormat().resolvedOptions().timeZone === 'UTC'`, vérifié),
 * si bien qu'une arithmétique en heure LOCALE DU PROCESS ne détecte jamais la
 * traversée de minuit parisienne — c'est le bogue que la première version de
 * cette ancre a laissé passer (elle comparait des horloges UTC en croyant
 * comparer des horloges de Paris).
 *
 * `THREAD_ANCHOR` reproduit `minutesAgo(THREAD_SPAN_MINUTES)` (le PLUS ANCIEN
 * horodatage du fil) SAUF quand son jour calendaire PARISIEN diffère de celui
 * de « maintenant » — auquel cas l'ancre avance minute par minute jusqu'à
 * rejoindre le jour calendaire parisien de « maintenant » (au plus
 * `THREAD_SPAN_MINUTES` itérations, exécutées une seule fois au chargement du
 * module). `threadMoment(n)` reporte alors chaque horodatage à la même
 * distance de l'ancre qu'il l'aurait été de « maintenant » avec
 * `minutesAgo(n)` : l'ORDRE et les ÉCARTS entre messages sont préservés au
 * tick près, seule la traversée de minuit disparaît.
 *
 * SECONDE TRAVERSÉE (#5797) — le paragraphe ci-dessus corrige la traversée
 * DANS la fenêtre `minutesAgo(96..82)`, mais `THREAD_ANCHOR` se calculait sur
 * son PROPRE `new Date()`, capturé au CHARGEMENT du module, pendant que
 * `sections.test.ts` capturait un SECOND `new Date()`, indépendant, à
 * l'EXÉCUTION du test. Si minuit parisien tombait entre les deux (le module
 * se charge avant que la suite ne s'exécute), leurs jours calendaires
 * parisiens divergeaient : `THREAD_ANCHOR` restait sur l'ancien jour pendant
 * que le test attendait le nouveau — le test lui-même utilise `THREAD_ANCHOR`
 * pour tout ce qu'il place, mais pas `THREAD_ANCHOR` pour choisir la fenêtre.
 * `FIXTURES_LOADED_AT`, exporté ci-dessous, est l'UNIQUE `new Date()` du
 * module — tout consommateur qui a besoin d'un « maintenant » cohérent avec
 * cette ancre (au premier chef `sections.test.ts`) le RÉUTILISE au lieu d'en
 * capturer un second : deux lectures indépendantes ne peuvent plus diverger
 * puisqu'il n'en reste qu'une seule.
 */
const THREAD_SPAN_MINUTES = 96;
const calendarDayIn = (timeZone: string) => (date: Date): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);

export const parisCalendarDay = calendarDayIn('Europe/Paris');

/**
 * Le fuseau du programme qui charge les fixtures : celui du navigateur pour
 * l'application et ses gates (UTC en intégration continue), celui du
 * processus pour `bun test`. C'est dans CE fuseau que la lentille range la
 * conversation (#12878) : entre 00:00 et 01:36 UTC, une ancre posée sur le
 * seul jour parisien tombait la veille pour un navigateur en UTC.
 */
const runtimeTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * Pure — extraite pour être testée indépendamment du chargement du module
 * (#5797) : quel que soit `at`, l'ancre rendue tombe TOUJOURS dans le jour
 * calendaire de `at` dans CHACUN des fuseaux donnés (Paris, que les témoins
 * de sections déclarent, et le fuseau du programme), y compris à quelques
 * minutes d'un minuit de part ou d'autre.
 */
export const resolveThreadAnchor = (
  at: Date,
  spanMinutes: number,
  timeZones: readonly string[] = ['Europe/Paris', runtimeTimeZone()],
): Date => {
  const days = timeZones.map(calendarDayIn);
  const today = days.map((day) => day(at));
  const isToday = (candidate: Date): boolean => days.every((day, index) => day(candidate) === today[index]);
  let candidate = new Date(at.getTime() - spanMinutes * 60_000);
  while (!isToday(candidate)) {
    candidate = new Date(candidate.getTime() + 60_000);
  }
  return candidate;
};

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Pure (#12826) — le même instant d'horloge, le jour calendaire PARISIEN
 * suivant celui de `at`. Ajouter 24 heures ne suffit pas : un jour de
 * changement d'heure dure 25 heures (hiver) ou 23 (été) à Paris, et +24 h y
 * retombe sur le même jour, ou en saute deux.
 */
export const nextParisDayInstant = (at: Date): Date => {
  const target = new Date(Date.parse(`${parisCalendarDay(at)}T00:00:00.000Z`) + DAY_MS).toISOString().slice(0, 10);
  const sameClock = new Date(at.getTime() + DAY_MS);
  const reached = parisCalendarDay(sameClock);
  if (reached === target) return sameClock;
  return new Date(sameClock.getTime() + (reached < target ? HOUR_MS : -HOUR_MS));
};

/**
 * L'instant PARTAGÉ entre l'ancre du fil et tout consommateur qui a besoin
 * d'un « maintenant » cohérent avec elle — un seul `new Date()` au
 * chargement du module, jamais deux (#5797, voir le commentaire ci-dessus).
 */
export const FIXTURES_LOADED_AT: Date = new Date();

const THREAD_ANCHOR: Date = resolveThreadAnchor(FIXTURES_LOADED_AT, THREAD_SPAN_MINUTES);

type ThreadMomentInput = {
  readonly at: Date;
  readonly anchor: Date;
  readonly spanMinutes: number;
  readonly minutesAgo: number;
};

/**
 * TROISIÈME TRAVERSÉE (#7411) — `threadMoment` TRANSLATAIT le fil depuis
 * l'ancre : entre 00:00 et 01:36 à Paris, l'ancre avancée jusqu'à minuit
 * poussait les messages « écrits il y a 2 à 82 minutes » APRÈS `at`, dans le
 * futur, et tout message envoyé par un gate se rangeait AVANT eux (la dernière
 * bulle lue par `check-thread-chrome.mjs` était une fixture). L'échelle des
 * minutes est désormais COMPRIMÉE entre l'ancre et `at` : `minutesAgo = 0`
 * tombe sur `at`, `minutesAgo = spanMinutes` sur l'ancre, l'ordre est
 * conservé, et hors de la fenêtre de minuit (`at − ancre = spanMinutes`)
 * chaque instant reste exactement `minutesAgo(n)`.
 */
export const resolveThreadMoment = ({ at, anchor, spanMinutes, minutesAgo }: ThreadMomentInput): Date =>
  new Date(at.getTime() - minutesAgo * ((at.getTime() - anchor.getTime()) / spanMinutes));

/** `threadMoment(96)` = le premier message du fil ; `threadMoment(82)` = le dernier — voir `THREAD_ANCHOR`. */
export const threadMoment = (minutesAgoAtWriting: number): Date =>
  resolveThreadMoment({
    at: FIXTURES_LOADED_AT,
    anchor: THREAD_ANCHOR,
    spanMinutes: THREAD_SPAN_MINUTES,
    minutesAgo: minutesAgoAtWriting,
  });

export { VIEWER_ID };
/** Le `username` du lecteur de fixture — `Participant` ne le porte pas à la racine (`participant.ts:125-150`). */
export const VIEWER_HANDLE = 'vous';

/**
 * **UNE VRAIE PHOTO DE PROFIL DANS LE CORPUS** (#6975) — même dispositif que
 * `feedPhotoStandIn` (`fixtures-feed.ts`) et `STORY_PHOTO_STAND_IN` : un
 * `data:` URI traverse `resolveAttachmentSrc` INCHANGÉ (`media-url.ts`
 * § `LOCAL_OBJECT_URL_PATTERN`) et ne coûte aucune requête réseau — condition
 * nécessaire pour qu'un gate navigateur puisse mesurer des PIXELS hors ligne.
 *
 * **POURQUOI IL A FALLU L'AJOUTER.** Tout le corpus servait `avatar: null` —
 * mesuré : vingt-deux occurrences, zéro photo. Un gate qui aurait demandé
 * « une photo est-elle peinte ? » sur ce corpus mesurait un VIDE LÉGITIME et
 * sortait vert pour la mauvaise raison (`lessons` § « une erreur avalée en
 * VIDE ressemble exactement à un vide légitime »).
 *
 * `width`/`height` sont POSÉS sur le `<svg>`, pas seulement son `viewBox` :
 * c'est ce qui donne à l'image une taille INTRINSÈQUE, donc un
 * `naturalWidth` déterministe — la seule mesure qui distingue une photo
 * PEINTE d'un `src` simplement passé.
 */
export const portraitStandIn = (topHex: string, bottomHex: string, figure: 'buste' | 'aucune' = 'buste'): string =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">` +
      `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
      `<stop offset="0" stop-color="${topHex}"/><stop offset="1" stop-color="${bottomHex}"/></linearGradient></defs>` +
      `<rect width="64" height="64" fill="url(#g)"/>` +
      (figure === 'buste'
        ? `<circle cx="32" cy="24" r="11" fill="rgba(255,255,255,0.72)"/>` +
          `<path d="M8 64a24 24 0 0 1 48 0Z" fill="rgba(255,255,255,0.72)"/>`
        : '') +
      `</svg>`,
  )}`;

/** L'identifiant de la conversation « Équipe déploiement » — le fil historique du POC. */
export const CONVERSATION_ID = 'c-deploiement';

/**
 * Les champs qu'un `Participant` exige et dont la vue ne fait RIEN. Les poser
 * une fois ici plutôt qu'à chaque personne garde la fixture lisible sans
 * mentir sur la forme : ce sont bien des champs de la charge.
 */
export const participantDefaults = {
  conversationId: CONVERSATION_ID,
  type: 'user',
  role: 'member',
  language: 'fr',
  permissions: {
    canSendMessages: true,
    canSendFiles: true,
    canSendImages: true,
    canSendVideos: true,
    canSendAudios: true,
    canSendLocations: true,
    canSendLinks: true,
  },
  isActive: true,
  joinedAt: minutesAgo(60 * 24 * 30),
} as const;

export const viewer: Participant = {
  ...participantDefaults,
  id: 'p-viewer',
  userId: VIEWER_ID,
  displayName: 'Vous',
  isOnline: true,
  lastActiveAt: minutesAgo(0),
};

/**
 * LE RANG 1 DE LA PHOTO (#6975) — un avatar **LOCAL** posé sur le participant
 * (surcharge par conversation, `Participant.avatar`). C'est le rang que même
 * une boucle naïve servirait : il ne suffit donc pas à garder la loi, et
 * `kwame` juste en dessous porte l'autre moitié.
 */
export const amina: Participant = {
  ...participantDefaults,
  id: 'p-amina',
  userId: 'u-amina',
  displayName: 'Amina Diallo',
  avatar: portraitStandIn('#f472b6', '#7c3aed'),
  isOnline: true,
  lastActiveAt: minutesAgo(0),
};

/**
 * Hors de la fenêtre d'une minute mais dans celle de trois : `away`, calculé.
 *
 * **ET LE RANG 2 DE LA PHOTO** (#6975) — sa photo vit sur le **COMPTE**
 * (`Participant.user.avatar`), SANS surcharge locale. C'est le rang qu'un
 * client lisant `participant.avatar` seul RATE, et c'est le cas NOMINAL :
 * personne ne pose d'avatar par conversation. Écrire le témoin sur le rang 1
 * seul ne pouvait rien attraper — au rang 1 la boucle naïve et la loi juste
 * rendent le même verdict (leçon 261 : un témoin de RANG s'écrit sur un rang
 * AUTRE que le premier).
 */
export const kwame: Participant = {
  ...participantDefaults,
  id: 'p-kwame',
  userId: 'u-kwame',
  displayName: 'Kwame Mensah',
  user: { id: 'u-kwame', avatar: portraitStandIn('#38bdf8', '#1e3a8a') },
  isOnline: false,
  lastActiveAt: minutesAgo(2),
};

/**
 * Hors des fenêtres d'une ET de trois minutes, dans celle de cinq : `idle`,
 * le rang que ni `amina` (online) ni `kwame` (away) ne couvraient — sans
 * elle l'état `idle` de la loi 1/3/5 n'était observable nulle part dans le
 * jeu de démonstration (#5559 §5.3).
 *
 * **ET LE RANG 2 DE LA PHOTO DANS LA LISTE** (#6975) — comme `kwame`, sa photo
 * vit sur le COMPTE (`Participant.user.avatar`), sans surcharge locale. Elle
 * est portée ICI en plus de `kwame` parce que la seule conversation directe de
 * ce dernier (`c-kwame`) est ARCHIVÉE, donc absente de la liste par défaut :
 * le rang 2 n'y était mesurable que dans le FIL. `c-nouvelle` (pair : Fatou)
 * le rend mesurable sur le premier écran.
 */
export const fatou: Participant = {
  ...participantDefaults,
  id: 'p-fatou',
  userId: 'u-fatou',
  displayName: 'Fatou Bâ',
  user: { id: 'u-fatou', avatar: portraitStandIn('#a78bfa', '#4c1d95') },
  isOnline: false,
  lastActiveAt: minutesAgo(4),
};

export const PARTICIPANTS: readonly Participant[] = [viewer, amina, kwame];

/**
 * LE CINQUIÈME MEMBRE DU SALON RIVIÈRE (#5648, `targets/seed.md` §« Salon
 * Rivière » : `memberCount: 5`) — au mot près de la cible semée sur staging.
 * Il ne parle dans AUCUN des 40 messages de CE salon (l'alternance A/B
 * suffit à faire défiler le fil) : là, sa seule fonction est de porter le
 * compte de membres à cinq, condition d'éligibilité de la Rivière
 * (`conversation.memberCount`, D-21) que ce lot ne rend pas encore mais ne
 * doit pas fermer par erreur.
 *
 * IL PARLE AILLEURS (revue #5935, défaut majeur 3) : `fixtures.ts` lui
 * donne un message dans « Équipe déploiement » (`c-deploiement`) — la
 * CONVERSATION QUE LE GATE NAVIGATEUR OUVRE. `lastActiveAt: minutesAgo(120)`
 * (deux heures) le range hors de la fenêtre `idle` (5 min) de la loi 1/3/5 :
 * `presenceOf(bruno)` rend `'offline'`, et `Avatar` ne pose ALORS aucun
 * `[data-presence]` (« offline = pas de pastille sur les avatars »). C'est
 * la moitié « présence NON servie ⇒ AUCUNE pastille » du critère de fin de
 * #5935 — introuvable ailleurs dans le navigateur avant ce lot (voir D-32
 * §5, qui documentait cette absence).
 */
export const bruno: Participant = {
  ...participantDefaults,
  id: 'p-bruno',
  userId: 'u-bruno',
  displayName: 'Bruno Bêta',
  isOnline: false,
  lastActiveAt: minutesAgo(120),
};

/**
 * UN PARTICIPANT `anonymous` SERVI PAR LE NAVIGATEUR (revue #5935, défaut
 * majeur 3) — jusqu'ici AUCUNE fixture ne portait `type: 'anonymous'`
 * (`participantDefaults.type` vaut `'user'`), donc le glyphe « Sans compte »
 * de `FocalRow` (`focal-row.tsx`, miroir `FocalIdentityHeader.swift:99-161`)
 * n'était rendu par AUCUN gate navigateur ni AUCUNE capture livrée — seule
 * une preuve UNITAIRE le couvrait (`focal-row.test.tsx`). `userId` porte le
 * préfixe `ano_` — « l'anonymat est décidé par le TYPE, jamais par le
 * pseudo » (`FocalIdentityHeader.swift:39-43`, « `ano_` est un préfixe
 * lisible, pas un espace réservé »). Envoie son message dans « Équipe
 * déploiement » (`c-deploiement`), la conversation que le gate ouvre.
 */
export const anonymousGuest: Participant = {
  ...participantDefaults,
  type: 'anonymous',
  id: 'p-ano-guest',
  userId: 'ano_7f3',
  displayName: 'Invité',
  isOnline: false,
  lastActiveAt: minutesAgo(30),
};

/**
 * Une traduction est une LIGNE, pas une paire — c'est la forme que rend la
 * passerelle, et `buildTranslationRecord` (shared) est ce qui la ramène à la
 * carte `{ langue: texte }` que le Prisme consomme.
 */
export const translation = (
  messageId: string,
  targetLanguage: string,
  translatedContent: string,
): MessageTranslation => ({
  id: `t-${messageId}-${targetLanguage}`,
  messageId,
  targetLanguage,
  translatedContent,
  translationModel: 'medium',
  createdAt: minutesAgo(0),
});

/** Les champs d'état qu'un message porte toujours, et qu'aucune fixture n'a à répéter. */
export const messageDefaults = {
  conversationId: CONVERSATION_ID,
  messageType: 'text',
  messageSource: 'user',
  isEdited: false,
  isViewOnce: false,
  viewOnceCount: 0,
  isBlurred: false,
  deliveredCount: 2,
  readCount: 2,
  reactionCount: 0,
  isEncrypted: false,
} as const;

export const message = (
  partial: Omit<Message, keyof typeof messageDefaults | 'timestamp'> &
    Partial<Message> & { readonly createdAt: Date },
): Message => ({ ...messageDefaults, ...partial, timestamp: partial.createdAt });

/** Les compteurs de consommation d'une pièce jointe : zéro sur une fixture. */
export const attachmentDefaults = {
  isViewOnce: false,
  viewOnceCount: 0,
  isBlurred: false,
  viewedCount: 0,
  downloadedCount: 0,
  consumedCount: 0,
  isEncrypted: false,
  isForwarded: false,
  isAnonymous: false,
  capturedInApp: false,
} as const;

/**
 * Les champs qu'une `Conversation` exige et que la vue ne consulte pas — et le
 * régime de chiffrement, que la passerelle SERT toujours (`null` en clair) :
 * absent, le menu le lit inconnu, donc chiffré (#11372).
 */
export const conversationDefaults = {
  status: 'active',
  visibility: 'private',
  isActive: true,
  encryptionMode: null,
  createdAt: minutesAgo(60 * 24 * 30),
  updatedAt: minutesAgo(0),
} as const;
