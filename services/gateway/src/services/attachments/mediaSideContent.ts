/**
 * Ce qui voyage À CÔTÉ d'un média (#11329, #12333) — sa transcription en
 * sous-titres, sa description textuelle et ses traductions — et la loi UNIQUE
 * qui décide s'il en a le droit.
 *
 * Une pièce protégée — vue unique, floutée, effet masquant, chiffrée, au
 * niveau de la PIÈCE ; vue unique, floutée, effet masquant, éphémère (échéance
 * POSÉE, pas seulement échue, ou effet éphémère), supprimée, chiffrée pour les
 * seuls appareils, au niveau du MESSAGE qui la porte — ne transporte rien de
 * cela, quel que soit le mode de chiffrement : une description dit ce que le flou
 * cache. Fail-closed : un drapeau absent du `select` ne lève pas la garde
 * qu'il porterait, puisque `maskedAttachment` ne regarde que les drapeaux
 * présents — d'où `MESSAGE_SIDE_PROTECTION_SELECT`, à charger avec la pièce.
 */
import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import { maskedAttachment } from '@meeshy/shared/utils/attachment-protection';
import { SERVER_READABLE_ENCRYPTION_MODES, normalizedEncryptionMode } from '@meeshy/shared/utils/shared-translation-eligibility';

import { servedAttachmentTranslations } from './servedAttachmentTranslations';

export const MESSAGE_SIDE_PROTECTION_SELECT = {
  isViewOnce: true,
  isBlurred: true,
  effectFlags: true,
  expiresAt: true,
  deletedAt: true,
  isEncrypted: true,
  encryptionMode: true,
} as const;

type Protection = {
  readonly isViewOnce?: boolean | null;
  readonly isBlurred?: boolean | null;
  readonly effectFlags?: number | null;
  readonly isEncrypted?: boolean | null;
  readonly encryptionMode?: string | null;
};

export type SideContentCarrier = Protection & {
  readonly expiresAt?: Date | string | null;
  readonly deletedAt?: Date | string | null;
};

const DISAPPEARS = MESSAGE_EFFECT_FLAGS.EPHEMERAL | MESSAGE_EFFECT_FLAGS.EPHEMERAL_AFTER_READ;

const disappears = (carrier: SideContentCarrier): boolean =>
  Boolean(carrier.expiresAt) || ((carrier.effectFlags ?? 0) & DISAPPEARS) !== 0;

const readByServer = (p: Protection): boolean =>
  p.encryptionMode
    ? SERVER_READABLE_ENCRYPTION_MODES.has(normalizedEncryptionMode(p.encryptionMode))
    : p.isEncrypted !== true;

/**
 * Ce contenu latéral a-t-il le droit de voyager ?
 *
 * **Le mode de chiffrement (#21818).** Seul un contenu que la passerelle LIT
 * voyage, et la liste des modes lus est BLANCHE
 * (`SERVER_READABLE_ENCRYPTION_MODES`, la même que la traduction partagée) :
 * `e2ee`, un mode inconnu et un `isEncrypted` sans mode restent fermés.
 *
 * - **`server`** : le texte est scellé au repos et la passerelle l'ouvre à la
 *   lecture. `isEncrypted: true` y est la forme NORMALE d'un message qui porte
 *   du texte ; un vocal sans texte garde `isEncrypted: false`. Les deux
 *   voyagent.
 * - **`hybrid`** : ouvert, comme `server`. L'enveloppe d'appareil (#14369)
 *   coexiste avec la couche serveur et ne couvre que le TEXTE : une pièce
 *   jointe n'a que la couche serveur, celle que la passerelle lit déjà pour
 *   transcrire et traduire. Rien de ce qui est réservé aux appareils n'est lu ici.
 *   Relevé des trois clients : aucun ne chiffre une pièce hors du bout en bout,
 *   et la seule porte d'un fichier chiffré sur l'appareil
 *   (`endToEndBlobUpload.ts`) écrit `encryptionMode: 'e2ee'` sur la PIÈCE, que
 *   cette loi ferme quel que soit le mode du message.
 *
 * **Décision : le mode lu est celui du MESSAGE, pas celui de la conversation.**
 * Un ancien message `server` d'une conversation passée en `e2ee` garde sa
 * transcription, comme il garde son texte : le serveur l'a lu quand il l'a
 * produite, et la taire n'en ferait pas un contenu de bout en bout. PRODUIRE un
 * texte neuf dans cette conversation reste fermé, sur le mode de la conversation
 * (`serverReadsAttachmentCarrier`).
 *
 * **La PIÈCE est jugée plus strictement que le message** : `isEncrypted: true`
 * la ferme dans tous les modes. Le scellement au repos de ses fichiers (#13100)
 * n'écrit pas cette colonne et écarte les pièces qui la portent
 * (`sealAttachmentFiles`) : sur une pièce, elle dit des octets chiffrés avant
 * d'être rangés.
 */
export function mediaSideContentMayTravel(attachment: Protection, carrier: SideContentCarrier | null | undefined): boolean {
  if (maskedAttachment(attachment) || attachment.isEncrypted === true || !readByServer(attachment)) return false;
  if (!carrier) return true;
  return !maskedAttachment(carrier) && readByServer(carrier) && !disappears(carrier) && !carrier.deletedAt;
}

export type ServedDescription = {
  readonly alt: string | null;
  readonly altLanguage: string | null;
  readonly altTranslations: unknown;
};

/**
 * La description SERVIE d'une pièce chargée avec son message porteur
 * (`message: { select: MESSAGE_SIDE_PROTECTION_SELECT }`) : telle quelle, ou
 * tout à `null` sous protection.
 */
export function servedDescription(row: Protection & {
  readonly alt?: string | null;
  readonly altLanguage?: string | null;
  readonly altTranslations?: unknown;
  readonly message?: SideContentCarrier | null;
}): ServedDescription {
  if (!mediaSideContentMayTravel(row, row.message ?? null)) return { alt: null, altLanguage: null, altTranslations: null };
  return { alt: row.alt ?? null, altLanguage: row.altLanguage ?? null, altTranslations: row.altTranslations ?? null };
}

/**
 * **CE QUE CETTE LOI NE TOUCHE PAS : la carte des pistes traduites** — et la
 * raison est mesurée, pas prudentielle (#19978, audit adversarial).
 *
 * La première rédaction de ce lot en retirait les MOTS (`transcription`,
 * `segments`) en gardant le MÉDIUM (`url`, `durationMs`). Deux mesures l'ont
 * interdit :
 *
 * 1. **Le contrat partagé déclare `transcription` REQUISE** sur chaque entrée
 *    (`messageAttachmentSchema.translations.additionalProperties.required`,
 *    `packages/shared/types/api-schemas/message-attachment.ts`), et
 *    `fast-json-stringify` LÈVE sur une clé requise absente — mesuré à nu en
 *    7.2.1 : `Error: "transcription" is required!`. Retirer la clé rendait donc
 *    `GET /conversations/:id/messages` et `GET /sync` en **500**, la PAGE
 *    ENTIÈRE et non la pièce. Sur `/sync`, la pagination par curseur ramenant
 *    la même ligne à chaque tentative, le rattrapage delta était bloqué
 *    DÉFINITIVEMENT pour ce lecteur. Un correctif de confidentialité qui casse
 *    la lecture de toute une page est pire que la fuite qu'il ferme.
 * 2. **La piste est élue par la langue du TEXTE SERVI** (loi du cycle 128,
 *    `CLAUDE.md` § Prisme). Vider les mots sans vider la carte fait retomber le
 *    web sur la piste ORIGINALE — donc les `url` qu'on croyait « garder »
 *    deviennent inatteignables — pendant qu'iOS, qui élit sur les langues
 *    DISPONIBLES, joue la piste traduite sans aucun texte. Deux clients
 *    divergents sur la même charge.
 *
 * Le texte traduit d'une pièce protégée reste donc servi aujourd'hui, et c'est
 * une DETTE ÉCRITE, pas un oubli : la fermer demande de trancher le contrat
 * partagé (retirer `transcription` de `required`, ce qui touche les trois
 * clients) et le comportement produit du Prisme audio. Suivi : #20015.
 */
export type SideContentRow = Protection & {
  readonly alt?: string | null;
  readonly altLanguage?: string | null;
  readonly altTranslations?: unknown;
  readonly transcription?: unknown;
  readonly translations?: unknown;
  readonly message?: SideContentCarrier | null;
};

/**
 * Ce que la loi rend, **dans les types de la LIGNE qu'on lui donne** : un
 * appelant dont le contrat déclare `transcription: TranscriptionBlob` le
 * retrouve, nullable. Rendre `unknown` obligerait chaque appelant à caster —
 * c'est-à-dire à réaffirmer à la main ce que la loi vient de garantir.
 */
export type ServedSideContent<R extends SideContentRow = SideContentRow> = ServedDescription & {
  readonly transcription: R['transcription'] | null;
  readonly translations: R['translations'] | null;
};

/**
 * **TOUT ce qui voyage à côté d'un média, sous la loi qui le nomme** — le site
 * UNIQUE que l'en-tête de ce module décrit depuis #11329, et qui n'existait
 * pas (#19978).
 *
 * La loi était appliquée à `alt` (`servedDescription`), aux sous-titres
 * (`servedSubtitles`) et aux deux projections d'administration. Elle ne l'était
 * PAS sur les deux chemins les plus fréquentés, qui répandaient la ligne brute
 * — `serializeAttachmentForSocket` (`message:new`, `message:edited`,
 * `message:attachment-updated`) et `cleanAttachmentsForApi` (la liste REST).
 * Les deux composaient `{ ...ligne, ...servedDescription(ligne) }` : la
 * description était gardée, et `transcription` passait juste à côté.
 *
 * > C'est la leçon 275 — « une protection de CONTENU se mesure sur tout ce que
 * > la charge TRANSPORTE, jamais sur sa seule chaîne » — appliquée au module
 * > qui la cite. La garde existait, bien écrite, et elle gardait UN champ sur
 * > trois parce que c'est celui pour lequel elle avait été ajoutée.
 *
 * **`servedDescription` n'a plus AUCUN appelant de production** — mesuré, et
 * c'est une correction : la première rédaction de ce lot affirmait le contraire
 * (« il a des appelants qui ne servent QUE la description »), et ses seules
 * occurrences restantes hors tests étaient des COMMENTAIRES. C'est la règle du
 * dépôt « compter les appelants du helper » appliquée à l'envers : un helper à
 * zéro appelant ne documente rien, il ATTEND qu'on l'utilise.
 *
 * Il reste exporté pour sa propre suite (`media-description-served.test.ts`),
 * qui garde la moitié description de la loi — et un cliquet interdit qu'un
 * fichier de PRODUCTION l'importe à nouveau
 * (`__tests__/side-content-single-door.test.ts`) : toute nouvelle surface
 * appelle `servedSideContent`, sans quoi elle gagne la moitié de la loi en
 * croyant l'appliquer.
 */
export function servedSideContent<R extends SideContentRow>(row: R): ServedSideContent<R> {
  const mayTravel = mediaSideContentMayTravel(row, row.message ?? null);
  return {
    ...servedDescription(row),
    // Le seul effacement de ce module : `?? null` élargit le type déclaré par
    // l'appelant, et TypeScript ne sait pas en déduire que la valeur est soit
    // la sienne soit `null`. Borné à cette ligne.
    transcription: (mayTravel ? (row.transcription ?? null) : null) as R['transcription'] | null,
    // INCHANGÉE — voir le bloc ci-dessus. `servedAttachmentTranslations` retire
    // la clé disque, comme avant ce lot, et rien d'autre.
    translations: servedAttachmentTranslations(row.translations ?? null) as R['translations'] | null,
  };
}
