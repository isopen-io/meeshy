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
 * **ET UN QUATRIÈME LECTEUR NE LE POSE PAS** (#21621). Cette phrase disait
 * « ici et nulle part ailleurs » : MESURÉ FAUX. Quatre sites lisent
 * `SecurityEvent` ; trois passent par `forAdministration` / `forAccountHolder`
 * (`routes/admin/user-sessions.ts:505`, `routes/me/security-events.ts:75`,
 * `routes/me/export-security.ts:158`) et le quatrième — `routes/me/kernel.ts`,
 * le journal du coffre — sert ses lignes SANS masque, dont `geoLocation`
 * ENTIER. Conséquence à connaître avant de reclasser quoi que ce soit :
 * **le classement des types `KERNEL_*` ci-dessous est inerte sur ce
 * journal-là.** Reclasser `KERNEL_UNLOCK_FAILED` en `third_party` pour
 * protéger la trace d'un tiers ne changerait RIEN à ce qu'il sert — fail-OPEN
 * dans un registre fermé par défaut.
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
  // Revendication d'adresse e-mail (services/auth/email-claim.ts)
  EMAIL_RELEASED_BY_CLAIM: 'third_party',
  /**
   * Coffre My Kernel (`services/kernel/KernelVaultService.ts`, #21480, #21562).
   *
   * Le registre classe l'ACTEUR, jamais le SUJET : servir au titulaire
   * l'adresse d'un essai raté lui livrerait celle d'un tiers. Les quatre
   * gestes qui exigent une preuve — la création sous session, l'ouverture par
   * la preuve OPAQUE, et les deux changements de code, qui exigent une session
   * de coffre ouverte — portent le titulaire ; la pause et l'essai raté ne le
   * portent pas.
   *
   * **MAIS « ILS PORTENT CELUI QUI A ESSAYÉ » EST MESURÉ FAUX** (#21622, trouvé
   * par l'audit adversarial de ce classement). Un échec n'est pas compté par
   * qui le COMMET mais par la requête qui RÈGLE l'essai :
   * `settleExpiredAttempt` (`KernelVaultService.ts:464`) appelle
   * `recordFailure` avec le `context` de SON appelant, `KernelAttemptLedger`
   * ne porte AUCUNE colonne de contexte (`schema.prisma:7578`) et il n'existe
   * aucun balayage de fond — donc le règlement vient de la requête SUIVANTE
   * sur ce coffre, sur le chemin nominal celle du TITULAIRE. Un essai
   * abandonné par un attaquant se compte sous l'IP de la victime, et le
   * courriel d'alerte « on tente d'ouvrir votre coffre » lui nomme son propre
   * appareil. Défaut PRÉ-EXISTANT, reproduit en témoin : #21622.
   *
   * `unproven` reste donc le bon côté, pour une raison PLUS forte que celle
   * écrite ci-dessus : sur un abandon DÉCLARÉ la trace est bien celle de
   * l'attaquant (`holder` fuirait), et sur un règlement par expiration elle
   * est celle du titulaire mais n'en prouve rien.
   *
   * TROIS des quatre entrées `holder` sont par ailleurs INERTES aujourd'hui —
   * `KERNEL_CREATED` (`:320`), `KERNEL_CODE_CHANGED` (`:625`) et
   * `KERNEL_CATEGORY_CODE_CHANGED` (`:642`) passent `context: null`, donc il
   * n'y a rien à démasquer. Le classement y est une déclaration sur l'avenir :
   * bénigne (l'acteur de ces trois chemins est le titulaire authentifié) mais
   * ARMÉE le jour où quelqu'un leur passe un contexte (#21623).
   */
  KERNEL_CREATED: 'holder',
  KERNEL_UNLOCKED: 'holder',
  KERNEL_CODE_CHANGED: 'holder',
  KERNEL_CATEGORY_CODE_CHANGED: 'holder',
  KERNEL_UNLOCK_FAILED: 'unproven',
  KERNEL_UNLOCK_INTERRUPTED: 'unproven',
  KERNEL_INTERRUPTED_NOTICE: 'unproven',
  KERNEL_LOCKED: 'unproven',
  KERNEL_DESTROY_PASSWORD_BLOCKED: 'unproven',
  /**
   * TROIS raisons, DEUX acteurs : `USER_REQUEST` et `EMAIL_LINK` portent le
   * titulaire, `FAILURES` porte qui a déclenché le DERNIER comptage
   * (`destroy(userId, 'FAILURES', context, failures)`) — l'attaquant sur un
   * abandon déclaré, le TITULAIRE lui-même sur un règlement par expiration
   * (#21622). **Un type dont l'acteur VARIE se classe au plus FAIBLE de ses
   * acteurs** — sans quoi le classement du cas le plus fréquent
   * sert la trace du cas le plus dangereux. S'il faut rendre au titulaire la
   * trace d'une destruction qu'il a demandée, le type se SCINDE ; il ne
   * devient pas `holder`.
   */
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

/** L'administration voit aussi les tentatives non prouvées ; jamais un autre compte ni un type non classé. */
export function forAdministration<T extends ActorTrace>(event: T): T {
  const actor = SECURITY_EVENT_ACTORS[event.eventType];
  return actor === 'holder' || actor === 'unproven' || actor === 'system' ? event : masked(event);
}
