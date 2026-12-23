import { enhancedLogger } from '../../utils/logger-enhanced';
import { textSynthesis } from '../notifications/content-synthesis';
import { protectedPreview } from '../notifications/notification-preview';
import { editedMessageBody, editedReactionBody } from '../notifications/edited-synthesis';
import { RECIPIENT_LANG_SELECT, recipientLanguage, type RecipientLanguagePrefs } from '../../utils/recipient-language';
import { readQuoteCascadeAudience, type QuoteCascadePrisma } from './quoteCascade';
import type {
  ReproducedNotification,
  ReproducedNotificationAnnouncer,
} from '../notifications/reproducedNotifications';

const log = enhancedLogger.child({ module: 'reproduceEditedMessageNotifications' });

/**
 * ANNULER puis REPRODUIRE les notifications d'un message qu'on vient d'éditer.
 *
 * Le pendant exact de `retractMessageNotifications`, et la même cause que toute
 * la famille des cycles 46/47/48/50/51 : la ligne `Notification` garde une copie
 * DÉNORMALISÉE du contenu, qu'aucune lecture ne rafraîchit — elle ne relit
 * jamais le message. Le retrait rendait cette copie mensongère et l'emportait ;
 * l'ÉDITION la rend tout aussi mensongère, et RIEN ne passait la corriger. Le
 * destinataire gardait indéfiniment dans sa liste le texte d'AVANT, y compris
 * quand l'édition existait précisément pour retirer ce qui n'aurait pas dû être
 * écrit.
 *
 * **Réécriture EN PLACE, et non `delete` + `create`.** C'est l'arbitrage
 * central, et il tient à `isRead` : détruire puis recréer ferait repasser en NON
 * LUE une notification déjà consommée, si bien que la moindre correction de
 * faute de frappe re-sonnerait chez le destinataire et remonterait son compteur
 * de non-lus. Une édition doit RAFRAÎCHIR le texte, pas ressusciter l'alerte.
 * L'écriture ne mentionne donc jamais `isRead` ni `readAt`.
 *
 * **L'ANNONCE, elle, est bien un couple annuler/reproduire** — c'est là que le
 * geste demandé se voit. Les clients ne connaissent que `notification:deleted`
 * et `notification:new` ; il n'existe pas d'événement « modifiée », et en
 * introduire un demanderait de le câbler sur web, iOS et Android avant que quoi
 * que ce soit ne s'affiche. Le couple exprime la mise à jour avec les deux seuls
 * verbes que les clients savent DÉJÀ recevoir.
 *
 * DEUX différences de forme avec le retrait, et elles décident l'implémentation :
 *
 *  1. **La cible se lit par une VRAIE COLONNE.** `Notification.messageId`
 *     duplique `context.messageId` précisément pour cet usage, donc pas de
 *     `$runCommandRaw` ici : un `findMany` Prisma typé suffit, et il rend les
 *     blobs `context`/`metadata` dont la réécriture a besoin — ce qu'une
 *     commande brute rendrait en Extended JSON.
 *  2. **Chaque type porte l'extrait SOUS UNE CLÉ DIFFÉRENTE, et deux d'entre
 *     eux ne dérivent pas leur corps du message.** D'où la table ci-dessous
 *     plutôt qu'une réécriture uniforme : appliquer le nouveau texte au
 *     `content` d'un `message_reaction` remplacerait « X a réagi ❤️ » par le
 *     message lui-même.
 */

/**
 * Ce que chaque type de notification a copié du message, et où.
 *
 * Les cinq types sont exactement ceux qui écrivent `context.messageId` (donc
 * la colonne) : `new_message`, `user_mentioned`, `message_reply`, `voicemail`
 * (#21180, un `new_message` d'appel manqué) et `message_reaction`. Les quatre
 * premiers font de l'extrait leur CORPS ; le dernier a pour corps une phrase qui
 * ne dérive pas du message, et range sa copie sous une autre clé.
 */
const PREVIEW_METADATA_KEY: Readonly<Record<string, string>> = {
  new_message: 'messagePreview',
  user_mentioned: 'messagePreview',
  message_reply: 'messagePreview',
  voicemail: 'messagePreview',
  message_reaction: 'messageContent',
};

/** Les types dont `content` EST l'extrait (éventuellement suivi de badges). */
const BODY_DERIVES_FROM_MESSAGE = new Set(['new_message', 'user_mentioned', 'message_reply', 'voicemail']);

interface NotificationRow {
  readonly id: string;
  readonly userId: string;
  readonly type: string;
  readonly content: string;
  readonly context: unknown;
  readonly metadata: unknown;
}

/**
 * La seule surface Prisma que la reproduction touche, énumérée pour qu'un
 * appelant sache exactement ce qu'il autorise.
 */
export interface EditedMessageNotificationPrisma {
  /**
   * Cycle 123 bis — la relecture des drapeaux de PROTECTION. Le port grandit
   * d'un délégué parce que la question ne peut pas être posée à l'appelant :
   * `applyMessageEditEffects` reçoit un `EditedMessageRecord` qui ne porte que
   * l'identité et les deux contenus, et les QUATRE transports d'édition le
   * construisent chacun de leur côté. Une garde de confidentialité qui dépend
   * du câblage de l'appelant échoue en montrant PLUS.
   */
  message: {
    findUnique(args: {
      where: { id: string };
      select: {
        messageType: true;
        isEncrypted: true;
        isViewOnce: true;
        isBlurred: true;
        effectFlags: true;
        expiresAt: true;
        createdAt: true;
        replyToId: true;
      };
    }): Promise<ProtectionFlagsRow | null>;
  };
  /** #14309 — la langue de CADRAGE de chaque destinataire, dans laquelle sa synthèse est écrite. */
  user: {
    findMany(args: {
      where: { id: { in: string[] } };
      select: typeof RECIPIENT_LANG_SELECT & { id: true };
    }): Promise<ReadonlyArray<RecipientLanguagePrefs & { readonly id: string }>>;
  };
  notification: {
    // Le `select` est typé LITTÉRALEMENT (`true`, pas `boolean`) : c'est ce qui
    // permet à la signature générique de Prisma d'être structurellement
    // assignable à ce port. Avec `Record<string, boolean>`, Prisma ne peut
    // inférer aucun champ et rend `{}[]`.
    findMany(args: {
      where: { messageId: string };
      select: {
        id: true;
        userId: true;
        type: true;
        content: true;
        context: true;
        metadata: true;
      };
    }): Promise<readonly NotificationRow[]>;
    update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<unknown>;
  };
}

/** Ce que la relecture de protection rend — la forme que `protectedPreview` lit. */
export interface ProtectionFlagsRow {
  readonly messageType: string | null;
  readonly isEncrypted: boolean | null;
  readonly isViewOnce: boolean | null;
  readonly isBlurred: boolean | null;
  readonly effectFlags: number | null;
  readonly expiresAt: Date | null;
  readonly createdAt: Date | null;
  /** Ce que le message cite (#26199). */
  readonly replyToId?: string | null;
}

/**
 * Le message édité, ou `null` s'il est PROTÉGÉ.
 *
 * Fail-CLOSED, à l'inverse du reste de cette unité (best-effort) : une lecture
 * qui ne conclut pas répond `null`, et l'édition laisse alors les copies telles
 * quelles. Le pire cas est une ligne qui garde un texte périmé d'un cycle ;
 * l'autre sens démasquerait un secret, et personne ne le rattraperait.
 */
async function readUnprotectedMessage(
  prisma: EditedMessageNotificationPrisma,
  messageId: string
): Promise<ProtectionFlagsRow | null> {
  try {
    const row = await prisma.message.findUnique({
      where: { id: messageId },
      select: {
        messageType: true, isEncrypted: true, isViewOnce: true,
        isBlurred: true, effectFlags: true, expiresAt: true, createdAt: true, replyToId: true,
      },
    });
    return row && protectedPreview(row) === null ? row : null;
  } catch (error) {
    log.warn('message edit: protection re-read failed — copies left untouched', { messageId, error });
    return null;
  }
}

function asBlob(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : {};
}

/**
 * #14309 — la langue de CADRAGE de chaque destinataire, lue une fois pour
 * toutes les lignes. Best-effort : une lecture qui tombe retombe sur le repli,
 * la synthèse ne porte aucun texte du message quelle que soit sa langue.
 */
async function framingLanguages(
  prisma: EditedMessageNotificationPrisma,
  userIds: readonly string[]
): Promise<ReadonlyMap<string, string>> {
  try {
    const users = await prisma.user.findMany({
      where: { id: { in: [...new Set(userIds)] } },
      select: { ...RECIPIENT_LANG_SELECT, id: true },
    });
    return new Map(users.map((user) => [user.id, recipientLanguage(user, 'fr')]));
  } catch (error) {
    log.warn('message edit: recipient language read failed — fallback language', { error });
    return new Map();
  }
}

/** Les copies du texte d'AVANT que le contexte embarque : l'original, sa traduction, et leurs étiquettes de langue. */
const FORMER_TEXT_KEYS = ['translatedContent', 'translatedLanguage', 'messageContent', 'messageOriginalLanguage'] as const;

/** #26199 — retire le texte d'avant de ces lignes, sans toucher à leur corps ni les annoncer. */
async function purgeFormerText(
  prisma: EditedMessageNotificationPrisma,
  rows: readonly NotificationRow[]
): Promise<void> {
  for (const row of rows) {
    const context = asBlob(row.context);
    if (!FORMER_TEXT_KEYS.some((key) => key in context)) continue;
    for (const key of FORMER_TEXT_KEYS) delete context[key];
    try {
      await prisma.notification.update({ where: { id: row.id }, data: { context } });
    } catch (err) {
      log.warn('message edit: former text purge failed for one row', { notificationId: row.id, err });
    }
  }
}

export async function reproduceEditedMessageNotifications(
  prisma: EditedMessageNotificationPrisma & QuoteCascadePrisma,
  edited: { readonly messageId: string; readonly content: string | null },
  announcer: ReproducedNotificationAnnouncer | undefined
): Promise<number> {
  if (!edited.messageId) return 0;

  // Un contenu vidé est une édition LÉGITIME — le retrait de la légende d'un
  // message à pièce jointe — et non un « rien à faire » : la copie dénormalisée
  // doit bien perdre l'ancien texte. Seul `null` (aucune écriture de contenu)
  // se lit comme une chaîne vide, ce que le producteur faisait déjà.
  const rows = await prisma.notification.findMany({
    where: { messageId: edited.messageId },
    select: { id: true, userId: true, type: true, content: true, context: true, metadata: true },
  });

  if (rows.length === 0) return 0;

  // Cycle 123 bis — un message PROTÉGÉ ne se DÉMASQUE pas par une édition.
  //
  // Les lignes de ce message portent un placeholder (« 👁️ 💬 »), posé par
  // l'éventail via `protectedPreview`, et cette réécriture y substituait le
  // nouveau texte EN CLAIR — pour tous ceux déjà notifiés, des TIERS — avant de
  // le réannoncer (`notification:deleted` + `notification:new`). Mesuré : rien
  // n'interdit d'éditer un message protégé.
  //
  // Ne RIEN réécrire est la bonne issue, pas seulement la prudente : le
  // placeholder ne dérive pas du contenu, donc une édition du contenu ne le
  // périme pas. Sa seule part variable — la durée d'un éphémère — ne bouge pas
  // non plus, l'édition ne touchant aucun drapeau.
  const message = await readUnprotectedMessage(prisma, edited.messageId);
  if (!message) return 0;

  // #26199 — une réponse à un message échu pour ce destinataire est morte pour
  // lui : sa notification n'est ni recomposée ni réannoncée. Échéances
  // illisibles : on ne sait pas pour qui, donc aucune ne l'est. Le texte d'AVANT
  // en part quand même : l'édition existe peut-être pour le retirer.
  const { deaths, complete } = await readQuoteCascadeAudience(prisma, message.replyToId);
  if (!complete) {
    log.warn('message edit: quoted message deadlines unreadable — copies neither rewritten nor announced', { messageId: edited.messageId });
  }
  const living = complete ? rows.filter((row) => !deaths.has(row.userId)) : [];
  await purgeFormerText(prisma, rows.filter((row) => !living.includes(row)));
  if (living.length === 0) return 0;

  const reproduced: ReproducedNotification[] = [];
  const languages = await framingLanguages(prisma, living.map((row) => row.userId));

  for (const row of living) {
    const previewKey = PREVIEW_METADATA_KEY[row.type];
    // Un type inconnu porte peut-être `messageId` sans rien avoir copié du
    // texte : le réécrire à l'aveugle inventerait un contenu.
    if (!previewKey) continue;

    const metadata = asBlob(row.metadata);
    const context = asBlob(row.context);
    const before = JSON.stringify([row.content, context, metadata]);
    const shownBefore = JSON.stringify([row.content, metadata[previewKey] ?? null]);
    const previousPreview = typeof metadata[previewKey] === 'string'
      ? (metadata[previewKey] as string)
      : '';

    const lang = languages.get(row.userId) ?? 'fr';

    // L'édition PURGE `Message.translations` (le pipeline retraduit le nouveau
    // texte). La traduction embarquée ici décrit donc l'ANCIEN texte — et c'est
    // elle que le Prisme affiche EN PRIORITÉ, si bien que la laisser
    // remplacerait le nouveau message par l'ancien, traduit.
    delete context['translatedContent'];
    delete context['translatedLanguage'];

    // #17082 — et le TEXTE d'avant, que la purge laissait. Le commentaire
    // ci-dessus affirmait jusqu'ici que « le reste du contexte (conversation,
    // pièces jointes, horodatage) décrit le message et NON SON TEXTE » : c'était
    // vrai quand il a été écrit, et le cycle 124 l'a rendu faux en ajoutant
    // `messageContent` + `messageOriginalLanguage` — le contenu ORIGINAL
    // pré-enregistré pour la bulle que la NSE grave au démarrage à froid
    // (`prePersistedMessageFields`).
    //
    // **C'est le commentaire qui rendait l'autre moitié invisible** : on ne
    // cherche pas un champ de texte dans un contexte dont on vient de lire
    // qu'il n'en porte pas. Un commentaire qui ÉNONCE une contrainte est une
    // AFFIRMATION, et se vérifie comme telle.
    //
    // Ce que la laisser coûtait : la ligne `Notification` gardait indéfiniment
    // le texte que l'auteur avait précisément édité pour le retirer. Aucun
    // client ne lit ce champ par REST aujourd'hui — c'est donc une RÉTENTION,
    // pas une fuite servie, et un piège pour le prochain lot qui le câblera.
    //
    // Les deux partent ENSEMBLE : une étiquette de langue sans son texte
    // décrirait la langue d'un contenu absent, ce qui est pire qu'inutile pour
    // un lecteur qui en déduirait une langue d'origine.
    delete context['messageContent'];
    delete context['messageOriginalLanguage'];

    // #14309 — le corps est une SYNTHÈSE : seule la longueur du texte change,
    // et l'aperçu persisté (que les clients in-app préfèrent au corps) le suit.
    const content = BODY_DERIVES_FROM_MESSAGE.has(row.type)
      ? editedMessageBody({ lang, body: row.content ?? '', previousPreview, nextText: edited.content ?? '' })
      : editedReactionBody({ lang, body: row.content ?? '', nextText: edited.content ?? '' });
    metadata[previewKey] = BODY_DERIVES_FROM_MESSAGE.has(row.type) ? content : textSynthesis(lang, edited.content);
    // #18910 — l'ÉCRITURE et l'ANNONCE se jugent séparément. La ligne se
    // réécrit dès qu'elle change, purge du contexte comprise (le texte d'avant
    // ne doit pas y rester). Elle ne s'ANNONCE que si ce qu'un client affiche
    // change — le corps ou l'aperçu — : la purge d'un contexte qu'aucun client
    // ne lit, à la première correction de tout vrai message, refaisait partir
    // `deleted` + `new`, donc un push complet, vers chaque destinataire. Le
    // corps se compare dans sa forme D'APRÈS : celui d'une réaction ne se
    // recopie pas dans la métadonnée.
    if (JSON.stringify([content, context, metadata]) === before) continue;
    const shownChanged = JSON.stringify([content, metadata[previewKey] ?? null]) !== shownBefore;
    const data: Record<string, unknown> = { metadata, context, content };

    try {
      await prisma.notification.update({ where: { id: row.id }, data });
      if (shownChanged) reproduced.push({ id: row.id, userId: row.userId });
    } catch (err) {
      // Une ligne récalcitrante ne doit pas priver les AUTRES destinataires de
      // leur rafraîchissement : l'édition est déjà persistée pour tout le monde.
      // Elle n'est pas annoncée non plus — annoncer une réécriture qui n'a pas
      // eu lieu ferait ré-afficher un texte que la base ne porte pas.
      log.warn('message edit: notification reproduction failed for one row', {
        messageId: edited.messageId,
        notificationId: row.id,
        err,
      });
    }
  }

  // L'annonce APRÈS l'écriture durable, et jamais l'inverse : ce que les
  // clients ré-affichent doit être ce que la base porte.
  if (reproduced.length > 0) {
    await announcer?.announceNotificationsReproduced(reproduced);
  }

  return reproduced.length;
}
