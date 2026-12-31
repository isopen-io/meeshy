/**
 * CE QU'UN ÉVÉNEMENT DE SÉCURITÉ SERT DE SON ACTEUR (audit L2-2, revue
 * « incomplete redaction registry », #9614).
 *
 * Un `SecurityEvent` vit sur le compte qu'il CONCERNE, mais son adresse, son
 * agent, son lieu et son empreinte sont ceux de qui a AGI — souvent quelqu'un
 * d'autre que le titulaire : le demandeur d'un transfert de numéro, la
 * personne qui demande une réinitialisation pour une adresse qu'elle ne
 * possède pas, l'auteur d'une tentative échouée.
 *
 * Le classement est FERMÉ PAR DÉFAUT : la trace ne se sert au titulaire (export
 * RGPD, `GET /me/security-events`) QUE si le type est déclaré `holder` — un
 * acte que seul le titulaire a pu accomplir (connexion réussie, réinitialisation
 * menée au bout, numéro reçu). Tout autre type, et tout type NON CLASSÉ, est
 * servi sans trace. Le témoin `security-event-actor-registry.test.ts` balaie
 * les producteurs du code et tombe sur un type non classé.
 *
 * L'administration (BIGBOSS, ADMIN, lectures journalisées) voit en plus la trace
 * d'une tentative NON PROUVÉE (`unproven`) — c'est l'enquête de sécurité —, et
 * jamais celle d'un AUTRE compte identifié (`third_party`) ni d'un type non
 * classé — sauf `system`, que `forAdministration` sert aussi (l'énumération
 * l'omettait là où l'omission vaut autorisation ; sans conséquence, aucun
 * producteur `system` n'écrivant de trace). Les lignes stockées ne sont pas
 * réécrites : le masque se pose à la lecture.
 *
 * Quatre lecteurs, trois vues, toutes ici : `forAdministration`, `forAccountHolder` (journal du compte et export RGPD)
 * et `forVaultJournal` (#21621). Aucun ne sert une ligne sans passer par l'une d'elles.
 */
export type SecurityEventActor =
  /** Le titulaire, et lui seul, a pu accomplir l'acte. */
  | 'holder'
  /** Quelqu'un — titulaire ou non — l'a tenté ; rien ne prouve que ce soit le titulaire. */
  | 'unproven'
  /** Un AUTRE compte identifié a agi (transfert de numéro, revendication d'adresse). */
  | 'third_party'
  /** Le système ou l'équipe a agi ; aucune trace d'acteur n'est écrite. */
  | 'system';

export const SECURITY_EVENT_ACTORS: Readonly<Record<string, SecurityEventActor>> = {
  // Sessions (SessionService) — la confiance se pose sur une session ouverte.
  SESSION_TRUSTED: 'holder',
  SESSION_TRUSTED_FAILED: 'unproven',
  // Rafraîchissement (#24001) — qui présente le jeton n'a pas prouvé être le titulaire.
  SESSION_TOKEN_REPLAY: 'unproven',
  SESSION_REFRESH_COUNTRY_CHANGED: 'unproven',
  SESSION_TOKEN_REISSUE_SUSPECT: 'unproven',
  SESSION_TOKEN_STALE_PRESENTED: 'unproven',
  // Lien magique (MagicLinkService)
  MAGIC_LINK_LOGIN_SUCCESS: 'holder',
  MAGIC_LINK_REQUESTED: 'unproven',
  MAGIC_LINK_REUSE_ATTEMPT: 'unproven',
  MAGIC_LINK_EXPIRED: 'unproven',
  MAGIC_LINK_2FA_REQUIRED: 'unproven',
  MAGIC_LINK_2FA_INDETERMINATE: 'unproven',
  // Réinitialisation par e-mail (PasswordResetService)
  PASSWORD_RESET_SUCCESS: 'holder',
  PASSWORD_RESET_REQUEST: 'unproven',
  PASSWORD_RESET_LOCKED_ACCOUNT: 'unproven',
  PASSWORD_RESET_ABUSE: 'unproven',
  PASSWORD_RESET_INVALID_TOKEN: 'unproven',
  PASSWORD_RESET_EXPIRED_TOKEN: 'unproven',
  PASSWORD_RESET_TOKEN_REUSE: 'unproven',
  PASSWORD_RESET_REVOKED_TOKEN: 'unproven',
  // Codes 2FA épuisés sur un jeton de réinitialisation (a985c30bbe) : qui tient le jeton n'a pas prouvé être le
  // titulaire — c'est précisément ce que le second facteur devait établir.
  PASSWORD_RESET_2FA_ATTEMPTS_EXHAUSTED: 'unproven',
  RATE_LIMIT_EXCEEDED: 'unproven',
  TWO_FA_FAILED: 'unproven',
  SUSPICIOUS_PASSWORD_RESET: 'unproven',
  ACCOUNT_LOCKED: 'unproven',
  // Réinitialisation par téléphone (PhonePasswordResetService)
  PHONE_RESET_SUCCESS: 'holder',
  PHONE_RESET_RATE_LIMIT: 'unproven',
  PHONE_RESET_LOOKUP: 'unproven',
  PHONE_RESET_IDENTITY_BLOCKED: 'unproven',
  PHONE_RESET_IDENTITY_FAILED: 'unproven',
  PHONE_RESET_CODE_SENT: 'unproven',
  PHONE_RESET_CODE_BLOCKED: 'unproven',
  PHONE_RESET_CODE_FAILED: 'unproven',
  PHONE_RESET_CODE_RESENT: 'unproven',
  // Transfert de numéro (PhoneTransferService, PhonePasswordResetService)
  PHONE_TRANSFERRED_IN: 'holder',
  PHONE_TRANSFER_CODE_FAILED: 'unproven',
  PHONE_TRANSFER_CODE_RESENT: 'unproven',
  PHONE_TRANSFER_INITIATED: 'third_party',
  PHONE_TRANSFER_REGISTRATION_INITIATED: 'third_party',
  PHONE_TRANSFERRED_OUT: 'third_party',
  // Changement d'un contact du compte (services/auth/contact-replacement.ts, #26844)
  EMAIL_REPLACED: 'unproven',
  EMAIL_ADDED: 'unproven',
  PHONE_REPLACED: 'unproven',
  PHONE_ADDED: 'unproven',
  EMAIL_CHANGED_BY_TEAM: 'system',
  PHONE_CHANGED_BY_TEAM: 'system',
  // Revendication d'adresse e-mail (services/auth/email-claim.ts)
  EMAIL_RELEASED_BY_CLAIM: 'third_party',
  /**
   * Coffre My Kernel (`services/kernel/KernelVaultService.ts`, #21480, #21562).
   *
   * Le registre classe l'ACTEUR, jamais le SUJET : servir au titulaire
   * l'adresse d'un essai raté lui livrerait celle d'un tiers. Les trois
   * gestes qui exigent le code — l'ouverture par
   * la preuve OPAQUE, et les deux changements de code, qui exigent une session
   * de coffre ouverte — portent le titulaire ; la pause et l'essai raté ne le
   * portent pas, ni la création : une session de compte y suffit, donc un tiers
   * qui la tient. Le journal du Kernel la montre toujours.
   *
   * Un échec se compte dans la requête de qui l'a commis (`abortUnlock`, preuve
   * refusée) : sa trace est celle d'un tiers possible, donc `unproven`. Une
   * ouverture INTERROMPUE se constate au passage SUIVANT, souvent celui du
   * titulaire : elle s'écrit sans aucun contexte (#26124, voir #21622), et
   * reste `unproven` au cas où on lui en passerait un.
   *
   * La création et les changements de code portent l'appareil de l'acte depuis #21623 : les lignes d'avant n'en ont pas.
   */
  KERNEL_CREATED: 'unproven',
  KERNEL_UNLOCKED: 'holder',
  KERNEL_CODE_CHANGED: 'holder',
  KERNEL_CATEGORY_CODE_CHANGED: 'holder',
  // « Demander le code à chaque ajout » ne se change que sous la session du coffre (#25158).
  KERNEL_DEPOSIT_SETTING_CHANGED: 'holder',
  KERNEL_UNLOCK_FAILED: 'unproven',
  KERNEL_UNLOCK_INTERRUPTED: 'unproven',
  KERNEL_INTERRUPTED_NOTICE: 'unproven',
  KERNEL_LOCKED: 'unproven',
  KERNEL_DESTROY_PASSWORD_BLOCKED: 'unproven',
  /**
   * L'effacement a DEUX acteurs, donc deux types (#21620) : dix codes faux
   * portent la trace de qui s'est trompé ; l'effacement demandé exige la
   * session ET le mot de passe du compte (#26091), et porte le titulaire. Les
   * lignes d'avant le 2026-12-25 disent `KERNEL_DESTROYED` dans les deux cas,
   * et restent masquées.
   */
  KERNEL_DESTROYED_BY_OWNER: 'holder',
  KERNEL_DESTROYED: 'unproven',
  // Système et équipe
  ACCOUNT_UNLOCKED: 'system',
  SESSION_CLOSED_BY_TEAM: 'system',
  SESSIONS_CLOSED_BY_TEAM: 'system',
  SELECTED_SESSIONS_CLOSED_BY_TEAM: 'system',
};

type ActorTrace = {
  readonly eventType: string;
  readonly metadata?: unknown;
  readonly ipAddress?: string | null;
  readonly userAgent?: string | null;
  readonly geoLocation?: string | null;
  readonly deviceFingerprint?: string | null;
};

/**
 * La trace d'acteur ne vit pas que dans les colonnes : les producteurs la
 * recopient dans `metadata` (`requestedBy`, `ipAddress`, `pendingUsername`,
 * `claimantUserId` — audit A2-3). Un événement masqué perd donc AUSSI ses
 * métadonnées, forme libre qu'aucun lecteur ne sait trier clé par clé.
 */
const masked = <T extends ActorTrace>(event: T): T => ({
  ...event,
  ipAddress: null,
  userAgent: null,
  geoLocation: null,
  ...('deviceFingerprint' in event ? { deviceFingerprint: null } : {}),
  ...('metadata' in event ? { metadata: null } : {}),
});

/** Le titulaire voit la trace d'un acte que lui seul a pu accomplir — rien d'autre. */
export function forAccountHolder<T extends ActorTrace>(event: T): T {
  return SECURITY_EVENT_ACTORS[event.eventType] === 'holder' ? event : masked(event);
}

/** L'ancienne adresse retenue pendant une attente (#26844) sert à prévenir le titulaire ; elle ne se lit nulle part. */
function withoutKeptAddress<T extends ActorTrace>(event: T): T {
  const { metadata } = event;
  if (typeof metadata !== 'object' || metadata === null || !('emailBeforeHold' in metadata)) return event;
  return { ...event, metadata: Object.fromEntries(Object.entries(metadata).filter(([key]) => key !== 'emailBeforeHold')) };
}

/** L'administration voit aussi les tentatives non prouvées ; jamais un autre compte ni un type non classé. */
export function forAdministration<T extends ActorTrace>(event: T): T {
  const actor = SECURITY_EVENT_ACTORS[event.eventType];
  return actor === 'holder' || actor === 'unproven' || actor === 'system' ? withoutKeptAddress(event) : masked(event);
}

/**
 * Le journal du Kernel, lu coffre OUVERT (#21621). Décision : le propriétaire y voit aussi la trace d'une tentative non
 * prouvée — appareil, ville, IP tronquée par l'appelant —, celle que le courriel d'alerte lui donne déjà. C'est la raison
 * d'être d'un journal d'effraction : reconnaître que ce n'était pas lui. Un autre compte identifié et un type non classé
 * restent masqués, donc reclasser un type en `third_party` agit ici aussi.
 */
export function forVaultJournal<T extends ActorTrace>(event: T): T {
  const actor = SECURITY_EVENT_ACTORS[event.eventType];
  return actor === 'holder' || actor === 'unproven' ? withoutKeptAddress(event) : masked(event);
}
