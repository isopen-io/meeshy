/**
 * La CRÉATION D'UN COMPTE — sortie d'`AuthService` (#5216).
 *
 * ## Pourquoi un module, et pas une méthode de plus
 *
 * `AuthService.ts` est hors budget depuis #4426 (1281 lignes pour un plafond de
 * 1000), et l'inscription y pesait 230 lignes qui n'utilisaient de `this` que
 * quatre choses : Prisma, le service d'e-mail, l'URL du front et le résolveur
 * de manager Socket.IO. **Un fichier hors budget est interdit d'ajout** ; ce lot
 * en ajoute beaucoup (identité dérivée, refus typés, différé post-réponse), donc
 * il extrait d'abord.
 *
 * `AuthService.register` reste, en délégation fine : les appelants historiques
 * (`InitService`, les routes) ne bougent pas.
 *
 * ## Ce que l'extraction a changé de COMPORTEMENT, et pourquoi
 *
 * 1. **Le service LÈVE ses refus.** Il rendait `null` sur TOUT — pseudo pris,
 *    e-mail pris, numéro invalide, panne Mongo — et la route branchait sur le
 *    TEXTE d'erreurs qui ne remontaient jamais (`errorMessage.includes('déjà
 *    utilisé')`, `AuthService.ts:711-714`). Ces branches étaient inatteignables :
 *    un pseudo pris et une panne rendaient le même 400 sans code ni champ. Le
 *    refus est désormais une valeur typée (`RegistrationRefusal`) que la route
 *    traduit ; une panne reste une erreur ordinaire, donc un 500.
 * 2. **L'e-mail de vérification part APRÈS la réponse.** Il ne conditionne
 *    rien — le compte existe, le jeton est émis — et il coûtait à l'inscription
 *    tout le temps d'un aller-retour SMTP.
 * 3. **Le nom affiché, le pseudo et les deux noms se DÉRIVENT** quand le
 *    formulaire ne les donne pas (`registration-identity.ts`).
 * 4. **Les CGU sont gravées** : l'acte de création vaut acceptation, les clients
 *    l'écrivent sous le bouton.
 *
 * @module services/auth/registration.service
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { SocketIOUser } from '@meeshy/shared/types';
import { CURRENT_TERMS_VERSION } from '@meeshy/shared/types/terms';
import { emailSchema } from '@meeshy/shared/types/validation';

import type { RequestContext } from '../GeoIPService';
import {
  ensureGlobalConversationMembership,
  type GlobalMembershipSocketManager,
} from '../conversations/ensureGlobalConversationMembership';
import { maskEmail, maskUsername, maskDisplayName } from '../PhonePasswordResetService';
import {
  normalizeEmail,
  normalizeUsername,
  capitalizeName,
  normalizeDisplayName,
  normalizePhoneWithCountry,
} from '../../utils/normalize';
import { SecuritySanitizer } from '../../utils/sanitize.js';
import { searchTokensFor } from '../../utils/search-tokens';
import { isReservedAgentUsername } from '@meeshy/shared/utils/official-agent';
import { calculateProfileCompletionRate } from '../../utils/profile-completion';
import { hashPassword } from '../../utils/password-hash';
import { candidatsDePseudo } from '../../utils/username-candidates';
import type { AfterResponse } from '../../utils/after-response';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { registrationLanguages } from './registration-languages';
import { derivedNames, displayNameDepuisEmail, generateUsername } from './registration-identity';
import { passwordSettingsUrl, profileEditUrl } from '../email/account-identity-block';
import { RegistrationRefusal } from './registration-refusal';
import { EMAIL_DOMAIN_NOT_ALLOWED_MESSAGE, isEmailDomainRefused } from './email-domain-guard';
import { claimPlaceholderEmail, maskedEmailOwner, retireEarlierClaims } from './email-claim';
import { withPhoneNumberLock } from './phone-number-lock';
import { hashEmailCode, verificationTtlMinutes } from './email-code';
import { EMAIL_LINK_PATHS, emailSecretLink } from '../../utils/email-secret-link';

const logger = enhancedLogger.child({ module: 'RegistrationService' });

/** Combien de pseudos de rechange accompagnent un refus `USERNAME_TAKEN`. */
const SUGGESTIONS_RENDUES = 3;

/** Le pays par défaut quand ni la saisie ni la géolocalisation n'en donnent un. */
const PAYS_PAR_DEFAUT = 'FR';


/**
 * La charge d'inscription — TOUS les champs d'identité sont facultatifs sauf
 * l'adresse et le mot de passe. Ce que le formulaire n'envoie pas, le service
 * le dérive ; le contrat HTTP (`registerRequestSchema`) garantit qu'il reste
 * assez d'information pour le faire.
 */
export type RegisterData = {
  readonly username?: string;
  /**
   * ABSENT sur une inscription par e-mail seul (#6424) — le compte naît alors
   * sans mot de passe, et `User.password` reste `null`. Sa seule porte est le
   * lien magique jusqu'à ce que son détenteur en pose un.
   */
  readonly password?: string;
  readonly displayName?: string;
  readonly firstName?: string;
  readonly lastName?: string;
  readonly email: string;
  readonly phoneNumber?: string;
  /** ISO 3166-1 alpha-2 (ex. « FR », « US »). */
  readonly phoneCountryCode?: string;
  readonly systemLanguage?: string;
  readonly regionalLanguage?: string;
  readonly customDestinationLanguage?: string;
  /** Rang 4 du Prisme : `X-Device-Locale`, ou l'étiquette la mieux notée d'`Accept-Language`. */
  readonly deviceLocale?: string;
  /** Jeton prouvant la vérification SMS d'un transfert de numéro. */
  readonly phoneTransferToken?: string;
  /**
   * « Ce n'est pas moi » (#8214) : l'adresse est détenue par un autre compte,
   * et la personne la revendique. Le compte naît INACTIF, sans l'adresse, et ne
   * la reçoit qu'à la preuve (`./email-claim`). Sans objet — donc ignoré — quand
   * l'adresse n'est détenue par personne.
   */
  readonly claimEmail?: boolean;
  /**
   * #10872 — l'empreinte du secret de l'appareil qui a demandé le lien (porte
   * « e-mail seul »). Posée par le serveur, jamais lue d'un corps
   * d'inscription ; absente ⇒ le lien naît non lié et exigera une confirmation.
   */
  readonly linkDeviceHash?: string;
};

/**
 * Le résultat d'une inscription.
 *
 * `phoneOwnershipConflict` n'est PAS un refus : aucun compte n'est créé, mais
 * la réponse est un 200 porteur d'un CHOIX (se connecter, continuer sans le
 * numéro, transférer). Un refus ferme la porte ; celui-ci en ouvre trois.
 */
export type RegisterResult = {
  readonly user?: SocketIOUser;
  /**
   * L'adresse REVENDIQUÉE (#8214) : le compte créé est inactif, `user.email`
   * est son adresse d'attente, et la réponse doit nommer celle-ci.
   */
  readonly claimedEmail?: string;
  readonly phoneOwnershipConflict?: boolean;
  readonly phoneOwnerInfo?: {
    readonly maskedDisplayName: string;
    readonly maskedUsername: string;
    readonly maskedEmail: string;
    readonly phoneNumber: string;
    readonly phoneCountryCode: string;
  };
};

export type RegistrationDeps = {
  readonly prisma: PrismaClient;
  readonly emailService: {
    sendEmailVerification(params: {
      to: string;
      name: string;
      verificationLink: string;
      verificationCode: string;
      expiryHours: number;
      /** Posé quand la paire vit moins d'une heure (porte « e-mail seul », #8033). */
      expiryMinutes?: number;
      language: string;
      /**
       * L'identité DÉRIVÉE et ses liens (#6424) — déclarée ici parce que ce
       * type EST le contrat que ce service exige de son fournisseur d'e-mail.
       * L'omettre du type laisserait le champ voyager sans qu'aucun double de
       * test ne soit obligé de le voir, et un témoin qui ne le voit pas ne
       * peut pas mesurer qu'il part.
       */
      identity?: {
        username: string;
        displayName: string;
        profileUrl: string;
        passwordUrl: string;
        hasPassword: boolean;
      };
      /** #8227 — une revendication : l'e-mail dit que le code retire l'adresse à un compte existant. */
      claim?: boolean;
    }): Promise<{ success: boolean; error?: string; provider?: string; messageId?: string }>;
  };
  readonly frontendUrl: string;
  /** Résolu à l'appel, jamais capturé : le manager n'existe pas à l'enregistrement des routes. */
  readonly resolveSocketManager?: () => GlobalMembershipSocketManager | null | undefined;
  /** La projection `User` → `SocketIOUser`, qui vit avec les autres portes d'auth. */
  readonly toSocketIOUser: (user: unknown) => SocketIOUser;
  /** Jeton + code de vérification d'e-mail — passés pour rester testables sans stub de `crypto`. */
  readonly verificationToken: () => { raw: string; hash: string };
  readonly verificationCode: () => string;
  /**
   * Durée de vie de la paire code + lien, en minutes (#8033). Absente ⇒
   * `EMAIL_VERIFICATION_TOKEN_EXPIRY` — la vérification d'une inscription.
   * La porte « e-mail seul » la raccourcit : sa paire ouvre une session.
   */
  readonly verificationTtlMinutes?: number;
  /**
   * Où partent les travaux qui ne conditionnent pas la réponse — l'e-mail de
   * vérification, l'annonce d'arrivée dans le salon global.
   *
   * **Absent ⇒ EN LIGNE**, et c'est le bon défaut : différer est une décision de
   * la surface HTTP, seule à avoir une réponse à rendre. Le seed (`InitService`)
   * et la création par un administrateur appellent ce service sans requête en
   * cours ; leur faire perdre le déterminisme pour une latence que personne ne
   * mesure serait un mauvais échange.
   */
  readonly afterResponse?: AfterResponse;
};

/**
 * Le nom affiché tel que l'inscription le DONNE — ou tel que l'adresse le dit
 * (#6424).
 *
 * Trois sources, dans cet ordre : la saisie, puis l'adresse, et c'est tout —
 * le couple `firstName`/`lastName` est traité par `displayNamePersiste`, qui
 * en dispose déjà. Directive porteur 2026-09-14 : « le display name pareil »,
 * c'est-à-dire tiré de la même première partie de l'adresse que le pseudo.
 *
 * Rend `''` quand rien ne se tire — un cas RÉEL (`李雷@example.com`), pas une
 * hypothèse : `slugDAdresse` est ASCII strict. L'appelant retombe alors sur le
 * pseudo généré, la seule chaîne qui existe à coup sûr.
 */
function nomAfficheDeLInscription(data: RegisterData): string {
  const saisi = data.displayName?.trim();
  if (saisi && saisi !== '') return saisi;

  return displayNameDepuisEmail(data.email);
}

/** Le nom affiché tel qu'il sera PERSISTÉ : la saisie normalisée, casse conservée. */
function displayNamePersiste(data: RegisterData, firstName: string, lastName: string): string {
  const nomComplet = `${firstName} ${lastName}`.trim();
  const source = nomComplet !== '' ? nomComplet : nomAfficheDeLInscription(data);
  return SecuritySanitizer.sanitizeText(normalizeDisplayName(source));
}

/**
 * Les deux noms de la ligne `User`.
 *
 * Un formulaire hérité les fournit ; le formulaire court ne donne qu'un nom
 * affiché, dont ils se DÉRIVENT. La casse passe par `capitalizeName` dans les
 * deux cas — c'est ce que faisait déjà l'inscription, et changer la règle pour
 * le seul chemin dérivé ferait diverger deux portes du même produit.
 */
function nomsDeLInscription(data: RegisterData): { firstName: string; lastName: string } {
  if (data.firstName && data.lastName) {
    return {
      firstName: SecuritySanitizer.sanitizeText(capitalizeName(data.firstName)),
      lastName: SecuritySanitizer.sanitizeText(capitalizeName(data.lastName)),
    };
  }

  const derives = derivedNames(nomAfficheDeLInscription(data));
  return {
    firstName: SecuritySanitizer.sanitizeText(derives.firstName),
    lastName: SecuritySanitizer.sanitizeText(derives.lastName),
  };
}

/**
 * Le numéro NORMALISÉ, ou `null` quand l'inscription n'en donne pas.
 *
 * Un numéro illisible est un REFUS de formulaire (400, champ `phoneNumber`),
 * pas une panne : c'est une saisie à corriger, et le client doit savoir où.
 */
export function telephoneDeLInscription(
  data: Pick<RegisterData, 'phoneNumber' | 'phoneCountryCode'>,
  requestContext?: RequestContext,
): { phoneNumber: string | null; phoneCountryCode: string | null } {
  if (!data.phoneNumber || data.phoneNumber.trim() === '') {
    return { phoneNumber: null, phoneCountryCode: null };
  }

  const paysParDefaut = data.phoneCountryCode || requestContext?.geoData?.country || PAYS_PAR_DEFAUT;
  const resultat = normalizePhoneWithCountry(data.phoneNumber, paysParDefaut);

  if (!resultat || !resultat.isValid) {
    throw new RegistrationRefusal('PHONE_INVALID', 'Numéro de téléphone invalide');
  }

  return { phoneNumber: resultat.phoneNumber, phoneCountryCode: resultat.countryCode };
}

/**
 * Les trois pseudos de rechange servis avec un refus `USERNAME_TAKEN`.
 *
 * En UNE requête, comme la porte d'annuaire : proposer un remède coûte le même
 * aller-retour que constater le problème.
 */
async function suggestionsDePseudo(prisma: PrismaClient, demande: string): Promise<string[]> {
  const candidats = candidatsDePseudo(demande);
  const dejaPris = await prisma.user.findMany({
    where: { username: { in: candidats, mode: 'insensitive' } },
    select: { username: true },
  });
  const occupes = new Set(dejaPris.map((u) => u.username.toLowerCase()));
  return candidats.filter((c) => !occupes.has(c.toLowerCase())).slice(0, SUGGESTIONS_RENDUES);
}

/**
 * Le pseudo du compte : celui que l'inscription DEMANDE, ou celui que le
 * serveur génère.
 *
 * La distinction gouverne ce qui arrive en cas de collision. Un pseudo DEMANDÉ
 * qui est pris est un refus, avec ses suggestions : renommer quelqu'un dans son
 * dos serait pire que le refuser. Un pseudo GÉNÉRÉ, lui, n'a été demandé par
 * personne — il se re-tire jusqu'à en trouver un libre.
 */
async function pseudoDeLInscription(
  prisma: PrismaClient,
  data: RegisterData,
  displayName: string,
): Promise<string> {
  if (data.username && data.username.trim() !== '') {
    return normalizeUsername(data.username);
  }

  return generateUsername(prisma.user, { displayName, email: data.email });
}

/**
 * Le CHOIX rendu quand le numéro est déjà porté, vérifié, par un autre compte
 * actif — `null` quand il est libre. Le titulaire y est masqué, sans son image :
 * rien ne se montre de lui avant la preuve par SMS (#26845).
 */
async function conflitDeNumero(
  prisma: PrismaClient,
  telephone: ReturnType<typeof telephoneDeLInscription>,
): Promise<RegisterResult | null> {
  if (!telephone.phoneNumber) return null;
  const proprietaire = await prisma.user.findFirst({
    where: {
      phoneNumber: telephone.phoneNumber,
      isActive: true,
      // Seuls les numéros VÉRIFIÉS déclenchent le conflit.
      phoneVerifiedAt: { not: null },
    },
    select: { id: true, displayName: true, username: true, email: true },
  });
  if (!proprietaire) return null;

  logger.info('numéro détenu par un autre compte — aucun compte créé');
  return {
    phoneOwnershipConflict: true,
    phoneOwnerInfo: {
      maskedDisplayName: maskDisplayName(proprietaire.displayName),
      maskedUsername: maskUsername(proprietaire.username),
      maskedEmail: maskEmail(proprietaire.email),
      phoneNumber: telephone.phoneNumber,
      phoneCountryCode: telephone.phoneCountryCode || PAYS_PAR_DEFAUT,
    },
  };
}

/**
 * Écrit la ligne sous le verrou de son numéro (#26845) : la relecture des
 * titulaires et la création ne font qu'un geste, si bien que deux inscriptions
 * simultanées avec le même numéro n'en créent qu'une avec lui — l'autre reçoit
 * le conflit. Sans numéro, il n'y a rien à protéger.
 */
async function creerAvecSonNumero<T>(
  prisma: PrismaClient,
  telephone: ReturnType<typeof telephoneDeLInscription>,
  creer: () => Promise<T>,
): Promise<{ readonly cree: T } | { readonly conflit: RegisterResult }> {
  if (!telephone.phoneNumber) return { cree: await creer() };
  return withPhoneNumberLock(telephone.phoneNumber, async () => {
    const conflit = await conflitDeNumero(prisma, telephone);
    return conflit ? { conflit } : { cree: await creer() };
  });
}

/**
 * Crée un compte.
 *
 * Lève un `RegistrationRefusal` sur un refus de formulaire (pseudo pris,
 * adresse prise, numéro illisible) ; toute autre erreur se propage telle
 * quelle et vaut 500 chez l'appelant. Rend un `phoneOwnershipConflict` — un
 * 200 — quand le numéro appartient à un autre compte VÉRIFIÉ : aucun compte
 * n'est créé, et l'utilisateur choisit.
 */
export async function registerAccount(
  deps: RegistrationDeps,
  data: RegisterData,
  requestContext?: RequestContext,
): Promise<RegisterResult> {
  const parsed = emailSchema.safeParse(data.email);
  if (!parsed.success) {
    // Ce n'est PAS un refus de formulaire : Ajv puis Zod ont déjà gardé la
    // forme de l'adresse avant que la route n'appelle ce service, donc une
    // adresse illisible ici vient d'un appelant INTERNE (seed, création admin)
    // qui n'a traversé ni l'un ni l'autre. La faute est chez lui, pas chez la
    // personne qui s'inscrit — d'où une erreur ordinaire, qui vaut 500.
    throw new Error(
      `Email invalide: ${parsed.error.issues[0]?.message ?? "Format d'email invalide"}`,
    );
  }

  // #16491 — une adresse réservée ou jetable n'ouvre pas de compte. Le site
  // UNIQUE de création la refuse, quelle que soit la porte qui l'y amène.
  if (isEmailDomainRefused(data.email)) {
    throw new RegistrationRefusal('EMAIL_DOMAIN_NOT_ALLOWED', EMAIL_DOMAIN_NOT_ALLOWED_MESSAGE);
  }

  // Le numéro se lit AVANT toute requête : c'est le seul refus qui se décide
  // sans lire la base, et le décider en premier évite de payer la génération de
  // pseudo pour une charge qu'on va refuser.
  const telephone = telephoneDeLInscription(data, requestContext);

  const normalizedEmail = normalizeEmail(data.email);
  const { firstName, lastName } = nomsDeLInscription(data);
  const normalizedDisplayName = displayNamePersiste(data, firstName, lastName);
  const usernameGenere = await pseudoDeLInscription(deps.prisma, data, normalizedDisplayName);

  /**
   * LE DERNIER RECOURS DU NOM AFFICHÉ : le pseudo (#6424).
   *
   * `normalizedDisplayName` peut être VIDE — une adresse sans aucun caractère
   * ASCII (`李雷@example.com`) n'en tire rien, et l'inscription par e-mail seul
   * n'a plus de champ pour le demander. Persister le vide donnerait une ligne
   * de conversation sans nom, un avatar sans initiale et un e-mail de
   * validation qui souhaite la bienvenue à personne.
   *
   * Le pseudo, lui, existe TOUJOURS — `generateUsername` ne rend jamais vide,
   * `user1234` au pire. Il est donc le seul repli qui ne peut pas manquer, et
   * il est celui que l'e-mail de validation invite justement à changer.
   *
   * Le repli se lit APRÈS la génération, jamais avant : le pseudo n'existe pas
   * plus tôt, et c'est ce qui a imposé de scinder cette ligne en deux.
   */
  const nomAfficheFinal = normalizedDisplayName !== '' ? normalizedDisplayName : usernameGenere;
  const normalizedUsername = usernameGenere;

  const existant = await deps.prisma.user.findFirst({
    where: {
      OR: [
        { username: { equals: normalizedUsername, mode: 'insensitive' } },
        { email: { equals: normalizedEmail, mode: 'insensitive' } },
      ],
    },
    select: { username: true, email: true, displayName: true },
  });
  const detenteur =
    existant && existant.email.toLowerCase() === normalizedEmail.toLowerCase() ? existant : null;

  // #8214 — l'adresse prise se REFUSE toujours en 409 (l'app iOS publiée le
  // comprend), mais le refus montre le détenteur, masqué, pour que le client
  // demande « Est-ce vous ? ». Revendiquée, elle ne se refuse plus : le compte
  // naîtra inactif et sans elle.
  if (detenteur && !data.claimEmail) {
    throw new RegistrationRefusal('EMAIL_TAKEN', 'Email déjà utilisé', {
      emailOwner: maskedEmailOwner(detenteur),
    });
  }
  const revendication = detenteur ? normalizedEmail : null;

  // Une seule paire vit par adresse revendiquée : la nouvelle éteint les
  // précédentes et libère leur pseudo AVANT qu'on vérifie le sien — redemander
  // le code, c'est revendiquer à nouveau, souvent sous le même pseudo.
  if (revendication) await retireEarlierClaims(deps.prisma, revendication);

  // La lecture ci-dessus a rendu le DÉTENTEUR de l'adresse : sur une
  // revendication, le pseudo demandé reste à vérifier à part.
  const pseudoPris = revendication
    ? await deps.prisma.user.findFirst({
        where: { username: { equals: normalizedUsername, mode: 'insensitive' } },
        select: { username: true },
      })
    : existant;

  if (pseudoPris || isReservedAgentUsername(normalizedUsername)) {
    // Le pseudo GÉNÉRÉ a déjà été vérifié libre ; cette branche ne se
    // rencontre donc que pour un pseudo DEMANDÉ — ou dans la course entre la
    // génération et cette lecture, où un refus reste la bonne réponse.
    throw new RegistrationRefusal('USERNAME_TAKEN', "Nom d'utilisateur déjà utilisé", {
      suggestions: await suggestionsDePseudo(deps.prisma, normalizedUsername),
    });
  }

  const conflit = await conflitDeNumero(deps.prisma, telephone);
  if (conflit) return conflit;

  /**
   * `null` — jamais un hash — quand l'inscription ne donne pas de mot de passe
   * (#6424).
   *
   * La tentation serait de hacher une chaîne aléatoire pour garder la colonne
   * pleine. Ce serait fabriquer un secret que personne ne connaît, et surtout
   * rendre l'état INDISTINGUABLE d'un vrai mot de passe : la porte de connexion
   * ne pourrait plus dire « ce compte n'en a pas, prends le lien magique », et
   * l'e-mail de lien magique ne saurait plus s'il doit proposer d'en poser un.
   * L'absence doit se LIRE.
   */
  const hashedPassword = data.password ? await hashPassword(data.password) : null;
  const { raw: verificationToken, hash: verificationTokenHash } = deps.verificationToken();
  const verificationCode = deps.verificationCode();
  const expiryMinutes = deps.verificationTtlMinutes ?? verificationTtlMinutes();
  const expiryHours = expiryMinutes / 60;
  const verificationExpiry = new Date(Date.now() + expiryMinutes * 60 * 1000);

  const languages = registrationLanguages(data);

  const creation = await creerAvecSonNumero(deps.prisma, telephone, () => deps.prisma.user.create({
    data: {
      username: normalizedUsername,
      password: hashedPassword,
      firstName,
      lastName,
      // Écrits en MÊME TEMPS que les noms — un compte créé sans jetons serait
      // introuvable jusqu'à sa prochaine modification de profil (#4159).
      searchTokens: searchTokensFor({
        username: normalizedUsername,
        displayName: nomAfficheFinal,
        firstName,
        lastName,
      }),
      // Revendiquée, l'adresse reste au détenteur jusqu'à la preuve : le compte
      // naît sous une adresse d'attente à lui, INACTIF — aucune porte ne
      // cherche un compte inactif, numéro compris (#8214).
      email: revendication ? claimPlaceholderEmail() : normalizedEmail,
      ...(revendication ? { claimedEmail: revendication, isActive: false } : {}),
      phoneNumber: telephone.phoneNumber,
      phoneCountryCode: telephone.phoneCountryCode,
      // Un numéro donné à l'inscription vaut vérifié (il ouvre la
      // réinitialisation par SMS).
      phoneVerifiedAt: telephone.phoneNumber ? new Date() : null,
      systemLanguage: languages.systemLanguage,
      regionalLanguage: languages.regionalLanguage,
      customDestinationLanguage: languages.customDestinationLanguage,
      deviceLocale: languages.deviceLocale,
      displayName: nomAfficheFinal,
      // Calculé, jamais laissé au `@default(0)` de la colonne (#3688) — sinon
      // tout compte reste à 0 % jusqu'à sa première mise à jour de profil.
      // Avatar et bio sont toujours absents à la création.
      profileCompletionRate: calculateProfileCompletionRate({
        displayName: nomAfficheFinal,
        avatar: null,
        bio: null,
        phoneNumber: telephone.phoneNumber,
        email: normalizedEmail,
      }),
      isOnline: revendication === null,
      lastActiveAt: new Date(),
      // L'acte de CRÉATION vaut acceptation des conditions : les trois clients
      // l'écrivent sous le bouton. La version dit à QUOI la date se rapporte.
      termsAcceptedAt: new Date(),
      termsVersion: CURRENT_TERMS_VERSION,
      emailVerificationToken: verificationTokenHash,
      // L'EMPREINTE du code, jamais le code : depuis #8033 il ouvre une session.
      emailVerificationCode: hashEmailCode(verificationCode),
      emailVerificationExpiry: verificationExpiry,
      emailVerificationDeviceHash: data.linkDeviceHash ?? null,
      registrationIp: requestContext?.ip || null,
      registrationLocation: requestContext?.geoData?.location || null,
      registrationDevice: requestContext?.userAgent || null,
      registrationCountry: requestContext?.geoData?.country || null,
      timezone: requestContext?.geoData?.timezone || null,
      lastLoginAt: new Date(),
      lastLoginIp: requestContext?.ip || null,
      lastLoginLocation: requestContext?.geoData?.location || null,
      lastLoginDevice: requestContext?.userAgent || null,
    },
  }));
  if ('conflit' in creation) return creation.conflit;
  const user = creation.cree;

  /**
   * Programme un travail qui ne conditionne pas le résultat — différé si
   * l'appelant a une réponse à rendre, EN LIGNE sinon. Dans les deux cas son
   * échec est journalisé et jamais propagé : une inscription réussie ne doit
   * pas devenir un échec parce qu'un e-mail n'est pas parti.
   */
  const aCote = async (task: () => Promise<void>, label: string): Promise<void> => {
    if (deps.afterResponse) {
      deps.afterResponse(task, label);
      return;
    }
    try {
      await task();
    } catch (error) {
      logger.error(`travail post-inscription échoué (${label})`, error as Error);
    }
  };

  // L'e-mail de vérification ne conditionne RIEN : le compte existe, le jeton
  // sera émis, et l'utilisateur peut en redemander un. Le faire attendre à la
  // requête ajoutait un aller-retour SMTP au chemin d'entrée du produit.
  await aCote(async () => {
    const verificationLink = emailSecretLink({ base: deps.frontendUrl, path: EMAIL_LINK_PATHS.verifyEmail, secret: { token: verificationToken, email: normalizedEmail } });

    const resultat = await deps.emailService.sendEmailVerification({
      to: normalizedEmail,
      name: nomAfficheFinal,
      verificationLink,
      verificationCode,
      expiryHours,
      ...(expiryMinutes < 60 ? { expiryMinutes } : {}),
      // Le rang SERVI, pas `data.systemLanguage` : le premier e-mail d'un
      // compte partait en français à qui n'avait renseigné que son rang 2.
      language: languages.systemLanguage,
      /**
       * #6424 — le pseudo et le nom affiché ont été DÉRIVÉS de l'adresse : la
       * personne ne les a jamais vus, et n'a jamais eu l'occasion de dire
       * qu'ils ne lui conviennent pas. Cet e-mail est le premier — et
       * longtemps le seul — endroit où elle les découvre, avec les deux liens
       * qui les changent.
       *
       * `hasPassword` se lit sur ce qui a été ÉCRIT, pas sur ce que la charge
       * demandait : c'est la même valeur que la porte de connexion lira.
       */
      identity: {
        username: normalizedUsername,
        displayName: nomAfficheFinal,
        profileUrl: profileEditUrl(deps.frontendUrl),
        passwordUrl: passwordSettingsUrl(deps.frontendUrl),
        hasPassword: hashedPassword !== null,
      },
      ...(revendication ? { claim: true } : {}),
    });

    if (!resultat.success) {
      logger.error("échec de l'envoi de l'e-mail de vérification", { error: resultat.error });
    }
  }, 'registration-verification-email');

  // Un compte revendiquant ne rejoint aucun salon avant la preuve : c'est elle
  // qui l'y fait entrer (`./email-claim`), s'il la fait jamais (#8214).
  if (revendication) return { user: deps.toSocketIOUser(user), claimedEmail: revendication };

  // La CRÉATION du participant reste SYNCHRONE — le nouveau compte doit voir la
  // conversation « meeshy » dès sa première liste. Seules l'annonce d'arrivée
  // et le décompte de membres partent après la réponse.
  try {
    await ensureGlobalConversationMembership(
      {
        prisma: deps.prisma,
        resolveSocketManager: deps.resolveSocketManager,
        afterResponse: deps.afterResponse,
      },
      { userId: user.id, displayName: user.displayName || user.username },
    );
  } catch (error) {
    logger.error('ajout à la conversation globale impossible', error as Error);
    // L'inscription n'échoue pas pour autant : le compte existe.
  }

  return { user: deps.toSocketIOUser(user) };
}
