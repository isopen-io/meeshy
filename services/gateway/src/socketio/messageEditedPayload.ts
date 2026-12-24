import type { Message } from '@meeshy/shared/types/index';
import type { SocketIOMessage } from '@meeshy/shared/types/socketio-events';
import { servedEditAttribution, type MessageEditorColumns } from '@meeshy/shared/utils/message-edit-attribution';
import { servedMessageLifetimeFor, WITHOUT_RAW_LIFETIME, type ServedMessageLifetime } from '@meeshy/shared/utils/message-lifetime';

/**
 * Source UNIQUE du NOYAU de la charge utile `message:edited`.
 *
 * L'événement a QUATRE chemins d'émission et un seul décodeur par client.
 * **Il en a eu « TROIS » écrits ici jusqu'au 2026-11-20 (#19977), et ce compte
 * était faux** : il omettait la ligne d'arrivées, et nommait la PORTE REST là
 * où la composition a lieu dans trois fichiers de routes. Un compte est une
 * AFFIRMATION — recompté au 2026-12-24, SEPT sites composent ce noyau :
 *
 * - `MessageHandler.handleMessageEdit` — transport socket, celui qu'emploie le
 *   WEB (`messaging.service.ts` émet `message:edit`), et que son propre
 *   commentaire nomme « le transport d'édition PRIMAIRE » ;
 * - `callSummaryEditedDelivery.ts` — résumés d'appel, servi par
 *   `MeeshySocketIOManager.broadcastMessageEdited` (sorti du manager par
 *   #19977, qui y a fermé la remise par lecteur) ;
 * - `broadcastMessageMutation` — la PORTE REST, dont les trois sites de
 *   composition vivent dans `routes/conversations/messages-advanced-edit.ts`
 *   (deux) et `routes/messages-writes.ts` ;
 * - `emitArrivalsLineUpdate` (`services/conversations/globalArrivalsNotice.ts`)
 *   — la ligne d'arrivées du salon global, qui ne porte AUCUNE pièce jointe et
 *   n'enfile rien : c'est par cette absence, et non par une exemption, qu'elle
 *   sort du balayage de signature (`__tests__/edited-signing-door-sweep.ts`).
 * - `rewriteSystemNotice` (`services/conversations/repeatedNotice.ts`, #26334) —
 *   l'avis qu'une même personne répète, sans pièce jointe lui non plus : remis par
 *   `broadcastMessageMutation`, ou aux seuls destinataires nommés d'une
 *   conversation encore silencieuse.
 *
 * **Et un CINQUIÈME émetteur met `message:edited` sur le fil sans composer sa
 * charge** : le DRAIN de la file hors ligne (`DRAINED_EVENT.edited`,
 * `queuedEventContract.ts`), qui rejoue une charge déjà composée — et qui est
 * le seul à appliquer le plancher d'historique au dernier instant
 * (`drainHistoryFloor.ts`, #18615). Il n'apparaît dans aucun inventaire de
 * COMPOSITION, par construction : c'est pourquoi il est nommé ici.
 *
 * Chacun composait sa charge à la main, dans son fichier. Le contrat partagé
 * déclare pourtant `message:edited` comme un `SocketIOMessage`, dont SEPT
 * champs sont requis — et le producteur socket n'en servait que quatre :
 *
 * | champ requis | socket | manager | REST |
 * |---|---|---|---|
 * | `id`, `conversationId`, `content`, `originalLanguage` | servis | servis | servis |
 * | `senderId` | **absent** | servi | servi (brut) |
 * | `createdAt` | **absent** | servi | servi |
 * | `messageType` | **absent** | servi | servi |
 *
 * **Ce n'était pas un piège armé, c'était une panne.** Le décodeur iOS
 * (`APIMessage.init(from:)`) lit `senderId` et `createdAt` en `try c.decode` —
 * NON tolérant, contrairement à ses voisins en `decodeIfPresent`. Une clé
 * absente y fait échouer le décodage du message ENTIER, et
 * `MessageSocketManager.decode` abandonne sur un « decode DROP » silencieux.
 * Autrement dit : **toute édition faite depuis le web n'apparaissait jamais en
 * direct sur aucun client iOS du salon.** Web → web marchait (écouteur typé
 * `any`, appliqué en patch), Android aussi (`senderId`/`createdAt` y sont
 * `String? = null`) — seul le client le plus strict tombait, sans bruit.
 *
 * C'est le jumeau exact du défaut de `message:new` (cf. `messageNewPayload.ts`)
 * un événement plus loin : deux producteurs cohérents CHACUN avec lui-même, et
 * faux ENSEMBLE.
 *
 * Ce qui reste HORS de cette unité, et pourquoi — même règle que son jumeau :
 * ces champs ont une forme DÉLIBÉRÉMENT propre à chaque transport, et les
 * fusionner serait un CHANGEMENT de forme, à instruire contre les trois
 * clients, pas un ajout.
 *
 * - `sender` : passthrough BRUT côté socket (le `select` du handler porte
 *   `role`, pas `user`), reconstruit et aplati côté manager ;
 * - `translations` : chaque chemin les obtient par sa propre voie ;
 * - `metadata`, `messageSource` : servis par les seuls chemins qui les chargent.
 *
 * `attachments` a QUITTÉ cette liste (#7070), et la nuance compte : ce champ
 * reste servi « par les seuls chemins qui le chargent » — le transport REST
 * (`broadcastMessageMutation`, alimenté par un `findUniqueOrThrow` sans
 * `attachments`) n'en porte aucun, et son ABSENCE ne perd rien puisque les
 * clients fusionnent `{ ...cached, ...editedPayload }`. Mais sa FORME n'est
 * plus « propre à chaque transport » : les deux chemins qui le chargent
 * (`MessageHandler.handleMessageEdit`, `MeeshySocketIOManager.broadcastMessageEdited`)
 * servent la MÊME, `SocketAttachment`. Un troisième qui chargerait des pièces
 * jointes n'a donc plus de forme à choisir — il a une forme à REJOINDRE.
 *
 * **Et une forme ne suffit pas : il a aussi un PLAN à interroger.** #19977 a
 * mesuré que le chemin des résumés d'appel était, lui, déjà alimenté en pièces
 * par `CALL_SUMMARY_MESSAGE_INCLUDE` — il servait donc l'adresse NUE d'une
 * pièce qui se lit par lecteur, à la room entière et dans Redis pour 48 h,
 * pendant que les deux autres transports étaient gardés. Le balayage
 * `edited-signing-door-sweep.ts` tient désormais cette seconde moitié à
 * l'échelle de l'UNITÉ qui sert, et non du fichier.
 *
 * Toute famille de champs REQUISE PAR LE CONTRAT appartient à cette unité,
 * jamais au site d'appel : c'est la seule disposition où « ce transport sert le
 * contrat » ne peut plus vouloir dire « l'un des trois seulement ».
 */
export type MessageEditedCoreInputs = {
  /** ObjectId normalisé — les trois chemins le résolvent avant d'appeler. */
  readonly conversationId: string;
  /** Le texte APRÈS édition — jamais celui que la ligne portait avant. */
  readonly content: string;
  /** L'état `isEdited` que ce transport constate sur la ligne. */
  readonly isEdited: boolean;
  /** L'instant de l'édition ; sert aussi d'`updatedAt` sur le fil. */
  readonly editedAt: Date;
  /**
   * #11375 — l'auteur de la modification que CE transport vient d'écrire.
   * Absent, le noyau relit celui de la ligne : c'est juste dès que la ligne
   * passée est relue APRÈS l'écriture (les trois entrées REST, les résumés
   * d'appel). Le transport socket, qui compose depuis la ligne d'AVANT, le
   * déclare — sans quoi il diffuserait l'attribution précédente.
   */
  readonly editedBy?: MessageEditorColumns;
};

type AttributedRow = Partial<MessageEditorColumns>;

/**
 * `message:edited` part à une ROOM — membres ordinaires et invités anonymes
 * compris — : l'auteur de la modification y est servi SANS lecteur nommé, donc
 * masqué (la mention, jamais l'identité ni le rang). `null` explicite, jamais
 * une clé absente : un client qui fusionne `{ ...cached, ...payload }` efface
 * ainsi une mention périmée.
 */
const wireEditAttribution = (message: AttributedRow, declared: MessageEditorColumns | undefined) =>
  servedEditAttribution(declared ?? message);

/**
 * `senderId` du FIL : un `User.id`, jamais le `Participant.id` de la colonne.
 *
 * Les clients comparent le `senderId` reçu à leur propre `User.id` pour
 * reconnaître leurs messages et réconcilier une bulle optimiste entre
 * appareils. `buildMessageNewPayload` applique déjà cette résolution à
 * l'envoi ; servir le `Participant.id` sur l'édition ferait de la MÊME bulle
 * « la mienne » puis « celle d'un autre » selon l'événement qui l'a touchée en
 * dernier.
 *
 * Le repli sur `message.senderId` ne sert qu'un expéditeur ANONYME, qui n'a pas
 * d'autre identité.
 *
 * Le chaînage est en `??`, pas en `||` — c'est ce que `buildMessageNewPayload`
 * appliquait déjà, et les deux producteurs de `message:edited` divergeaient
 * silencieusement sur ce point (le manager repliait en `||`). Les deux formes ne
 * se distinguent que sur une CHAÎNE VIDE, qu'aucune colonne de relation Mongo ne
 * peut porter ; unifier sur `??` aligne les trois événements sur la règle du
 * transport le plus chaud, plutôt que de garder deux replis pour un cas
 * inatteignable.
 */
export function resolveWireSenderId(message: Message): string | undefined {
  const participant = message.sender;
  return participant?.userId ?? participant?.user?.id ?? message.senderId ?? undefined;
}

/**
 * #26334 — une modification ne change pas la durée de vie : rien ne s'en dit, et
 * la ligne brute que les routes étalent sous ce noyau dirait à la room quand
 * l'autre a reçu. Une ligne que le SERVEUR réécrit la dit par-dessus
 * ({@link rewrittenLineLifetime}).
 */
const LIFETIME_UNTOLD: ServedMessageLifetime & Pick<typeof WITHOUT_RAW_LIFETIME, 'lifetimeStartedAt'> = WITHOUT_RAW_LIFETIME;

/**
 * Le type de retour est INFÉRÉ, pas annoté : les producteurs étalent ce
 * résultat dans leur littéral puis l'émettent sur un `emit` typé
 * `message:edited`. Une annotation large ferait perdre au littéral son type
 * exact et l'émission cesserait d'être vérifiée — même raison, mot pour mot,
 * que sur `buildMessageNewPayload`.
 */
export function buildMessageEditedCore(
  message: Message & AttributedRow,
  inputs: MessageEditedCoreInputs
) {
  return {
    id: message.id,
    conversationId: inputs.conversationId,
    senderId: resolveWireSenderId(message),
    content: inputs.content,
    originalLanguage: message.originalLanguage || 'fr',
    messageType: message.messageType || 'text',
    createdAt: message.createdAt || new Date(),
    updatedAt: inputs.editedAt,
    isEdited: inputs.isEdited,
    editedAt: inputs.editedAt,
    ...wireEditAttribution(message, inputs.editedBy),
    ...LIFETIME_UNTOLD,
  };
}

/**
 * La durée de vie d'une ligne que le serveur RÉÉCRIT, à étaler APRÈS le noyau :
 * chez un client qui fusionne, elle remplace celle en place. Retirée, elle se dit
 * donc par des `null` ; une clé absente laisserait l'ancienne échéance.
 */
export const rewrittenLineLifetime = (line: Parameters<typeof servedMessageLifetimeFor<Date>>[0], readsDeadline: boolean) =>
  ({ lifetimeSeconds: null, lifetimeEndsAt: null, ...servedMessageLifetimeFor(line, { readsDeadline }) });

/**
 * Le CLIQUET, à la compilation.
 *
 * Ce lot a été trouvé parce qu'un handler typé contre `ServerToClientEvents` a
 * fait tomber le compilateur sur l'émission de `message:edited` (cycle 101,
 * suite du cycle 100). Le typage complet du `MessageHandler` reste un lot à
 * part — il bute sur une AUTRE dette, celle de `message:new`. Sans garde,
 * ce cycle-ci se serait donc refermé sur un correctif que rien ne retient.
 *
 * Ces trois lignes tiennent la garantie sans dépendre de ce lot-là : elles
 * dérivent la liste des champs REQUIS depuis le contrat partagé lui-même et
 * vérifient que le noyau les couvre tous. Retirer un champ du noyau, ou en
 * ajouter un requis à `SocketIOMessage`, cesse de compiler ICI — au producteur,
 * là où la décision se prend, et non chez un client qui l'apprendrait par un
 * décodage silencieusement abandonné.
 */
/**
 * Les clés que `SocketIOMessage` déclare REQUISES, détectées par le MODIFICATEUR
 * `?` et non par `undefined extends T`.
 *
 * La formulation par `undefined` est celle qui vient d'abord à l'esprit, et
 * elle est ICI vacante : la passerelle compile sous `strictNullChecks: false`
 * (`tsconfig.json`), où `undefined extends T` est VRAI pour tout `T`. Le jeu
 * de clés y valait donc `never`, et le cliquet passait au vert sous toute
 * mutation — mesuré : retirer `createdAt` du noyau ne le faisait pas tomber.
 * `{} extends Pick<T, K>` teste l'optionalité déclarée, ce que le drapeau
 * n'efface pas.
 */
type RequiredContractKeys = {
  [K in keyof SocketIOMessage]-?: Record<string, never> extends Pick<SocketIOMessage, K> ? never : K;
}[keyof SocketIOMessage];

type ContractKeysMissingFromCore = Exclude<
  RequiredContractKeys,
  keyof ReturnType<typeof buildMessageEditedCore>
>;

const _coreCoversEveryRequiredContractKey: [ContractKeysMissingFromCore] extends [never]
  ? true
  : ['champs requis par SocketIOMessage absents du noyau', ContractKeysMissingFromCore] = true;
void _coreCoversEveryRequiredContractKey;
