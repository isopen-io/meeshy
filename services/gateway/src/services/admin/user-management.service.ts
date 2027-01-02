import { Prisma, PrismaClient, UserRole } from '@meeshy/shared/prisma/client';
import {
  FullUser,
  UserFilters,
  CreateUserDTO,
  UpdateUserProfileDTO,
  UpdateRoleDTO,
  UpdateStatusDTO,
  ResetPasswordDTO
} from '@meeshy/shared/types';
import { withdrawRitualSharesOfUser } from '../relations/ritualShareWithdrawal';
import { hashPassword } from '../../utils/password-hash';
import { normalizeEmail } from '../../utils/normalize';
import { AdminIdentifierTakenError, rethrowIdentifierTaken } from './admin-identifier-taken';
import { AccountRemovedError } from './admin-account-removed';
import { unsetOrNull } from '../../utils/prisma-unset';
import { assertEmailDomainAllowed } from '../auth/email-domain-guard';
import { logger, logWarn } from '../../utils/logger';
import { recipientLanguage } from '../../utils/recipient-language';
import { searchTokensFor } from '../../utils/search-tokens';
import { candidatsDePseudo, pseudoReserve } from '../../utils/username-candidates';
import {
  ensureGlobalConversationMembership,
  type GlobalMembershipSocketManager,
} from '../conversations/ensureGlobalConversationMembership';
import { returnWithOwnNumber, type ReturningNumber } from '../auth/returning-number';
import type { ContactNotifier } from '../auth/contact-change-activation';
import { numberTypedByTeam, teamContactChanges, writeTeamContacts } from './team-contact-change';
import { cutTogetherWhere } from '../together/togetherDeps';
import type { AccountExitFinish } from '../relations/accountExitLive';
import { sharedFormerEmitters, type FormerEmitters } from '../battery/batteryAccess';
import { bioWrittenFields } from '../profile/bioTranslation';

type UserSortKey = NonNullable<UserFilters['sortBy']>;

const USER_SORT_KEYS: Readonly<Record<UserSortKey, true>> = {
  createdAt: true,
  lastActiveAt: true,
  username: true,
  email: true,
  firstName: true,
  lastName: true
};

const isUserSortKey = (value: unknown): value is UserSortKey =>
  typeof value === 'string' && Object.hasOwn(USER_SORT_KEYS, value);

const resolveUserSortKey = (sortBy: unknown): UserSortKey =>
  isUserSortKey(sortBy) ? sortBy : 'createdAt';

const resolveSortOrder = (sortOrder: unknown): 'asc' | 'desc' =>
  sortOrder === 'asc' ? 'asc' : 'desc';

/**
 * Coupe tout canal temps réel que `userId` tient encore. Injecté par la route
 * (qui seule atteint le manager Socket.IO) ; résolu à l'appel, jamais à la
 * construction, parce que le manager naît après l'enregistrement des routes.
 */
export type SessionRevoker = (userId: string) => Promise<unknown>;

/**
 * Ce qu'un `resetPassword` administrateur sait de sa cible pour la notifier
 * (#6831) — pas le `FullUser` entier : `to`/`name` sont ce qu'un transport
 * e-mail a besoin d'adresser, `language` est déjà résolue (`recipientLanguage`,
 * SSOT de `utils/recipient-language.ts`) là où `user` est encore lié SANS
 * `select` à la ligne que `resetPassword` vient d'écrire — jamais recalculée
 * plus bas, où la projection ne serait plus garantie complète.
 */
export type PasswordResetNotificationTarget = {
  readonly to: string;
  readonly name: string;
  readonly language: string;
};

/**
 * Envoie la notification « votre mot de passe a été réinitialisé » à la
 * cible d'un `resetPassword` administrateur — injecté, comme `SessionRevoker` :
 * ce service ignore tout du transport (e-mail) et ne fait que décider QUAND
 * l'appeler.
 */
export type PasswordResetNotifier = (target: PasswordResetNotificationTarget) => Promise<unknown>;

export type UserManagementServiceDeps = {
  readonly revokeSessions?: SessionRevoker;
  /**
   * Ferme en BASE les sessions d'un compte dont l'administration réinitialise le mot de passe. Distincte de
   * `revokeSessions`, qui ne coupe que les connexions : une suspension ne passe pas ici, `isActive` ferme déjà
   * l'accès, et fermer les sessions effacerait les messages chiffrés qui attendent les appareils du membre.
   */
  readonly endSessions?: SessionRevoker;
  /**
   * Résolu PARESSEUSEMENT, comme `deactivatedUserSessionRevoker` : le manager
   * n'existe pas encore quand les routes s'enregistrent. Absent = pas de
   * socket, l'ajout au salon global reste persisté (voir
   * `ensureGlobalConversationMembership`).
   */
  readonly resolveSocketManager?: () => GlobalMembershipSocketManager | null | undefined;
  readonly notifyPasswordReset?: PasswordResetNotifier;
  /** Le titulaire d'un contact changé par l'équipe l'apprend dans l'app (#26844). Résolu à l'appel. */
  readonly resolveNotifications?: () => ContactNotifier | null | undefined;
  /**
   * Oublie les cercles de l'équipe après une écriture qui change ce que la loi d'accès
   * lit d'un compte — rôle, actif, désactivé, supprimé, date de naissance (#16623) : sans
   * lui, un rôle retiré ou un mineur déclaré garde le privilège d'équipe le temps des
   * caches (5 min).
   */
  readonly forgetTeamCircles?: (userId: string) => Promise<void>;
  /**
   * Éteint les partages accordés hors rituel entre collègues de l'équipe quand le compte
   * cesse d'en être (#16814) : rôle retiré, compte désactivé ou supprimé. `formerEmitters` : la lecture des
   * émetteurs possibles que la sortie du compte a déjà faite (#20973), pour ne pas la refaire.
   */
  readonly revokeTeamShares?: (userId: string, options?: { readonly formerEmitters?: FormerEmitters }) => Promise<void>;
  /**
   * Éteint le partage de position d'un compte désactivé ou supprimé et prévient ceux qui le
   * voyaient (#16987) : sans lui, l'état scellé court jusqu'à son terme et les lecteurs
   * gardent un point qui ne bougera plus.
   */
  readonly endSharedLocation?: (userId: string) => Promise<void>;
  /**
   * Capture, AVANT l'écriture qui rend le compte inutilisable, qui voit son écoute ; la fonction
   * rendue l'efface chez eux APRÈS, avec sa batterie (#20805). Sans elle, l'audience recalculée
   * après l'écriture est vide et l'écoute reste affichée jusqu'à son expiration.
   */
  readonly prepareAccountExit?: (userId: string) => Promise<AccountExitFinish>;
  /**
   * Capture, AVANT un changement de rôle ou de date de naissance, l'accès de
   * chaque paire du compte ; la fonction rendue rejoue la position partagée
   * APRÈS l'écriture (#17164) : un lecteur d'équipe rétrogradé reçoit la fin,
   * une promotion ressert la dernière position. Sans elle, un rôle ou un âge
   * qui ferme la loi laisse le dernier point affiché jusqu'au terme.
   */
  readonly prepareSharedLocationRefresh?: (userId: string) => Promise<() => Promise<void>>;
};

/**
 * #5331 — les méthodes d'écriture prenaient un `updaterId`/`creatorId` jamais
 * lu : la piste d'audit de CE service n'est pas ici, elle est posée par
 * l'appelant (`routes/admin/users-write.ts::tracer`, qui dérive l'acteur du
 * `request` via `acteurDe()` et écrit sa propre ligne `AuditLog`). Un
 * paramètre décrivant qui a agi sans jamais le consommer est une signature
 * qui MENT sur ce que la fonction fait de son entrée — retiré plutôt que
 * silencé.
 */
/**
 * Ce que la fiche d'administration d'un membre charge EN PLUS de sa ligne :
 * les compteurs que le web lit dans `_count`. Une seule déclaration, que
 * `getUserById` et toute écriture qui relit la fiche partagent — une écriture
 * qui servait la ligne nue de `update` sortait sans (audit du 2026-10-04).
 */
export const ADMIN_USER_FICHE_INCLUDE = {
  _count: {
    select: {
      participations: true,
      createdShareLinks: true,
      createdTrackingLinks: true,
      createdAffiliateTokens: true,
      affiliateRelations: true,
      referredRelations: true,
      sentFriendRequests: true,
      receivedFriendRequests: true,
    }
  }
} as const;

export class UserManagementService {
  constructor(
    private prisma: PrismaClient,
    private readonly deps: UserManagementServiceDeps = {}
  ) {}

  /**
   * Récupère la liste des utilisateurs avec filtres et pagination.
   *
   * `mayReadEmail` : chercher ou trier par adresse la fait connaître autant que
   * l'afficher ; seul un lecteur à qui elle est servie en clair le peut.
   */
  async getUsers(
    filters: UserFilters,
    pagination: { offset: number; limit: number },
    { mayReadEmail = false }: { readonly mayReadEmail?: boolean } = {}
  ): Promise<{ users: FullUser[]; total: number }> {
    const { offset, limit } = pagination;

    // Construction des filtres Prisma
    const where: Record<string, unknown> = {};

    if (filters.search) {
      where.OR = [
        { username: { contains: filters.search, mode: 'insensitive' } },
        // #8876 — le NOM AFFICHÉ est ce que la console montre d'un compte : chercher
        // « Awa Diop » doit trouver Awa, même quand ni son prénom ni son nom de
        // famille ne contiennent ces lettres.
        { displayName: { contains: filters.search, mode: 'insensitive' } },
        { firstName: { contains: filters.search, mode: 'insensitive' } },
        { lastName: { contains: filters.search, mode: 'insensitive' } },
        ...(mayReadEmail ? [{ email: { contains: filters.search, mode: 'insensitive' } }] : [])
      ];
    }

    if (filters.role) {
      where.role = typeof filters.role === 'string' ? filters.role : { in: [...filters.role] };
    }

    if (filters.isActive !== undefined) {
      where.isActive = filters.isActive;
    }

    // « Non » se lit null OU ABSENT : l'inscription n'écrit pas ces dates. Sous `AND`, la recherche occupe déjà `OR`.
    const dated = [
      ['emailVerifiedAt', filters.emailVerified],
      ['phoneVerifiedAt', filters.phoneVerified],
      ['twoFactorEnabledAt', filters.twoFactorEnabled],
    ] as const;
    const datedConditions = dated.flatMap(([column, wanted]) =>
      wanted === undefined ? [] : [wanted ? { [column]: { not: null } } : unsetOrNull(column)]);
    if (datedConditions.length > 0) where.AND = datedConditions;

    if (filters.createdAfter || filters.createdBefore) {
      where.createdAt = {};
      if (filters.createdAfter) {
        (where.createdAt as Record<string, unknown>).gte = filters.createdAfter;
      }
      if (filters.createdBefore) {
        (where.createdAt as Record<string, unknown>).lte = filters.createdBefore;
      }
    }

    if (filters.lastActiveAfter || filters.lastActiveBefore) {
      where.lastActiveAt = {};
      if (filters.lastActiveAfter) {
        (where.lastActiveAt as Record<string, unknown>).gte = filters.lastActiveAfter;
      }
      if (filters.lastActiveBefore) {
        (where.lastActiveAt as Record<string, unknown>).lte = filters.lastActiveBefore;
      }
    }

    const sortKey = resolveUserSortKey(filters.sortBy);
    const orderBy = {
      [sortKey === 'email' && !mayReadEmail ? 'createdAt' : sortKey]: resolveSortOrder(filters.sortOrder)
    };

    // Exécution de la requête
    const [users, totalUsers] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy,
        skip: offset,
        take: limit
      }),
      this.prisma.user.count({ where })
    ]);

    return {
      users: users as unknown as FullUser[],
      total: totalUsers
    };
  }

  /**
   * Récupère un utilisateur par son ID
   */
  async getUserById(userId: string): Promise<FullUser | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: ADMIN_USER_FICHE_INCLUDE
    });

    return user as unknown as FullUser | null;
  }

  /**
   * Crée un nouvel utilisateur
   *
   * Rejoint le salon global "meeshy" COMME UN INSCRIT (#3876) : avant ce lot,
   * seule l'inscription publique (`AuthService.register`) faisait cet ajout —
   * un compte créé par un administrateur n'y entrait jamais.
   * `ensureGlobalConversationMembership` est la SOURCE UNIQUE, partagée par
   * l'inscription, cette création admin et le seed (`InitService`).
   *
   * Best-effort, comme l'inscription publique : une panne de l'ajout au salon
   * global ne doit pas faire échouer la création du compte.
   */
  async createUser(data: CreateUserDTO): Promise<FullUser> {
    // Le coût de hachage était 10 ICI et 12 aux trois autres portes (#3629,
    // soldé au #5216) : un compte créé par un administrateur repartait avec un
    // hash quatre fois moins cher à casser que celui d'un compte inscrit par la
    // porte publique, sans que rien ne le signale. Le facteur vit désormais dans
    // `utils/password-hash`, et il n'y a plus de site où le retaper.
    const email = normalizeEmail(data.email);
    assertEmailDomainAllowed(email);
    await this.assertEmailAvailable(email);
    await this.assertUsernameAvailable(data.username);

    const hashedPassword = await hashPassword(data.password);

    const user = await this.prisma.user.create({
      data: {
        username: data.username,
        firstName: data.firstName,
        lastName: data.lastName,
        email,
        password: hashedPassword,
        displayName: data.displayName,
        // Écrits en même temps que les noms : un compte créé sans jetons serait
        // introuvable jusqu'à sa prochaine modification de profil (#4159).
        searchTokens: searchTokensFor({
          username: data.username,
          displayName: data.displayName,
          firstName: data.firstName,
          lastName: data.lastName,
        }),
        bio: data.bio || '',
        phoneNumber: data.phoneNumber,
        role: (data.role || 'USER') as UserRole,
        systemLanguage: data.systemLanguage || 'en',
        regionalLanguage: data.regionalLanguage || 'en',
        isActive: true,
        lastActiveAt: new Date(),
        // L'administrateur ATTESTE l'adresse (#8217) : sans numéro, un compte
        // n'est actif qu'une fois son adresse prouvée (#8055).
        ...(data.emailVerified === true ? { emailVerifiedAt: new Date() } : {})
        // TODO: Initialize UserPreferences.application when implemented
      }
    }).catch(rethrowIdentifierTaken);

    try {
      await ensureGlobalConversationMembership(
        { prisma: this.prisma, resolveSocketManager: this.deps.resolveSocketManager },
        { userId: user.id, displayName: user.displayName || user.username }
      );
    } catch (error) {
      logWarn(logger, `[UserManagement] Global conversation join failed for admin-created user ${user.id}`, error);
    }

    return user as unknown as FullUser;
  }

  /**
   * Met à jour le profil d'un utilisateur
   *
   * Recalcule `searchTokens` dès que la donnée touche un champ de nom — la
   * même règle que `createUser` et `PATCH /users/me/username`, jusqu'ici
   * absente de ce site : un compte renommé par un administrateur restait
   * indexé sous son ANCIEN nom et devenait introuvable sous le nouveau (#6823).
   * Les champs de nom non touchés par `data` sont relus pour ne pas perdre
   * leurs jetons — `searchTokensFor` ne connaît que ce qu'on lui passe.
   */
  async updateUser(
    userId: string,
    data: UpdateUserProfileDTO
  ): Promise<FullUser> {
    const touchesName =
      data.username !== undefined ||
      data.displayName !== undefined ||
      data.firstName !== undefined ||
      data.lastName !== undefined;

    const email = data.email === undefined ? undefined : normalizeEmail(data.email);
    const phone = await numberTypedByTeam(this.prisma, userId, data);
    const contactChanges = await teamContactChanges(this.prisma, userId, { email, phoneNumber: phone.phoneNumber });
    if (email !== undefined && contactChanges.email) assertEmailDomainAllowed(email);
    if (email !== undefined) await this.assertEmailAvailable(email, userId);
    if (data.username !== undefined) await this.assertUsernameAvailable(data.username, userId);

    const searchTokens = touchesName
      ? searchTokensFor(await this.resolveNameFields(userId, data))
      : undefined;

    const write = (contactFields: Prisma.UserUpdateInput = {}) => ({
      where: { id: userId },
      data: {
        ...data,
        ...(email !== undefined ? { email } : {}),
        ...phone,
        ...(searchTokens ? { searchTokens } : {}),
        // #19395 : une bio réécrite par l'administration porte SA langue, jamais celle de l'ancienne.
        ...(data.bio !== undefined ? bioWrittenFields(data.bio ?? '') : {}),
        ...contactFields,
        updatedAt: new Date()
      },
    });

    // Une coordonnée CHANGÉE emporte son état vérifié, la demande en attente et
    // les liens déjà émis, dans la MÊME écriture (`team-contact-change`).
    const finishSharedLocation = data.birthDate !== undefined ? await this.prepareSharedLocationRefreshBestEffort(userId) : null;
    const user = await (contactChanges.email || contactChanges.phone
      ? writeTeamContacts({ prisma: this.prisma, notifications: this.deps.resolveNotifications?.() }, { userId, changes: contactChanges, email, phoneNumber: phone.phoneNumber }, (tx, contactFields) => tx.user.update(write(contactFields)))
      : this.prisma.user.update(write())
    ).catch(rethrowIdentifierTaken);

    if (data.birthDate !== undefined) {
      await this.finishSharedLocationRefreshBestEffort(userId, finishSharedLocation);
      await this.forgetTeamCirclesBestEffort(userId);
    }

    return user as unknown as FullUser;
  }

  /**
   * Refuse une adresse déjà portée par une AUTRE ligne, à la casse près
   * (#8215) — la même question que les portes publiques
   * (`routes/users/contact-change.ts`, l'inscription).
   */
  private async assertEmailAvailable(email: string, exceptUserId?: string): Promise<void> {
    const taken = await this.prisma.user.findFirst({
      where: {
        email: { equals: email, mode: 'insensitive' },
        ...(exceptUserId ? { id: { not: exceptUserId } } : {}),
      },
      select: { id: true },
    });
    if (taken) throw new AdminIdentifierTakenError('email');
  }

  /**
   * La même question pour le pseudonyme (#8217) — celle que pose
   * l'inscription publique (`registration-identity.ts`), insensible à la casse.
   * Au renommage (#8289), le membre lui-même est exclu : changer la CASSE de
   * son propre pseudo n'est pas le prendre à quelqu'un. Le refus porte les
   * candidats libres, testés en UNE requête comme `GET /directory/availability`.
   */
  private async assertUsernameAvailable(username: string, exceptUserId?: string): Promise<void> {
    const taken = await this.prisma.user.findFirst({
      where: {
        username: { equals: username, mode: 'insensitive' },
        ...(exceptUserId ? { id: { not: exceptUserId } } : {}),
      },
      select: { id: true },
    });
    if (taken || (pseudoReserve(username) && !(await this.alreadyNamed(username, exceptUserId)))) throw new AdminIdentifierTakenError('username', await this.freeUsernameCandidates(username));
  }

  /** Le membre porte-t-il déjà ce pseudo ? Renvoyer sa fiche inchangée n'est pas en choisir un. */
  private async alreadyNamed(username: string, userId?: string): Promise<boolean> {
    if (!userId) return false;
    const current = await this.prisma.user.findUnique({ where: { id: userId }, select: { username: true } });
    return current?.username.toLowerCase() === username.toLowerCase();
  }

  /** Best-effort : une suggestion qui échoue ne change pas un 409 en 500. */
  private async freeUsernameCandidates(username: string): Promise<string[]> {
    const candidats = candidatsDePseudo(username);
    try {
      const pris = await this.prisma.user.findMany({
        where: { username: { in: candidats, mode: 'insensitive' } },
        select: { username: true },
      });
      const occupes = new Set((pris ?? []).map((u: { username: string }) => u.username.toLowerCase()));
      return candidats.filter((c) => !occupes.has(c.toLowerCase())).slice(0, 3);
    } catch {
      return [];
    }
  }

  private async resolveNameFields(
    userId: string,
    data: UpdateUserProfileDTO
  ): Promise<{
    username?: string | null;
    displayName?: string | null;
    firstName?: string | null;
    lastName?: string | null;
  }> {
    const current = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { username: true, displayName: true, firstName: true, lastName: true }
    });

    return {
      username: data.username !== undefined ? data.username : current?.username,
      displayName: data.displayName !== undefined ? data.displayName : current?.displayName,
      firstName: data.firstName !== undefined ? data.firstName : current?.firstName,
      lastName: data.lastName !== undefined ? data.lastName : current?.lastName,
    };
  }

  /**
   * Met à jour le rôle d'un utilisateur
   */
  async updateRole(
    userId: string,
    data: UpdateRoleDTO
  ): Promise<FullUser> {
    const finishSharedLocation = await this.prepareSharedLocationRefreshBestEffort(userId);
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        role: data.role as UserRole,
        updatedAt: new Date()
      },
    });

    await this.finishSharedLocationRefreshBestEffort(userId, finishSharedLocation);
    await this.forgetTeamCirclesBestEffort(userId);
    await this.revokeTeamSharesBestEffort(userId);

    return user as unknown as FullUser;
  }

  /**
   * Active ou désactive un utilisateur. Un compte supprimé ne se réactive pas
   * (`AccountRemovedError`), même supprimé pendant l'appel : c'est l'écriture
   * qui le vérifie. `restoreUser` le rend.
   */
  async updateStatus(
    userId: string,
    data: UpdateStatusDTO
  ): Promise<FullUser> {
    if (data.isActive) await this.withdrawLeftoverRitualSharesBeforeReturn(userId);
    const finishExit = data.isActive ? null : await this.prepareAccountExitBestEffort(userId);
    // #20973 — une seule énumération des émetteurs possibles pour la sortie ET l'extinction qui la suit ; elle ne
    // se lit qu'au premier appel, donc après l'écriture.
    const formerEmitters = sharedFormerEmitters(this.prisma, userId);
    const write = (number: ReturningNumber = {}) => this.prisma.user.update({
      where: { id: userId, ...(data.isActive ? unsetOrNull('deletedAt') : {}) },
      data: {
        isActive: data.isActive,
        deactivatedAt: data.isActive ? null : new Date(),
        ...number,
        updatedAt: new Date()
      },
    });
    const user = await (data.isActive ? returnWithOwnNumber(this.prisma, userId, write) : write()).catch((error: unknown) => {
      const unmatched = (error as { code?: unknown } | null)?.code === 'P2025';
      throw data.isActive && unmatched ? new AccountRemovedError() : error;
    });

    if (!data.isActive) {
      await this.revokeSessionsBestEffort(userId, 'deactivation');
      await this.withdrawRitualSharesBestEffort(userId, 'deactivation');
      await cutTogetherWhere({ userId });
      await this.endSharedLocationBestEffort(userId);
      await finishExit?.({ forget: false, formerEmitters });
    }
    await this.forgetTeamCirclesBestEffort(userId);
    if (!data.isActive) await this.revokeTeamSharesBestEffort(userId, formerEmitters);

    return user as unknown as FullUser;
  }

  /** Best-effort, AVANT l'écriture : une capture qui échoue ne retient pas la désactivation (rien ne sera annoncé). */
  private async prepareAccountExitBestEffort(userId: string): Promise<AccountExitFinish | null> {
    const prepare = this.deps.prepareAccountExit;
    if (!prepare) return null;
    try {
      return await prepare(userId);
    } catch (error) {
      logWarn(logger, `[UserManagement] Listening and battery audience was not captured before the departure of user ${userId}`, error);
      return null;
    }
  }

  /** Best-effort, AVANT l'écriture : une capture qui échoue ne retient pas le changement (rien ne sera rejoué). */
  private async prepareSharedLocationRefreshBestEffort(userId: string): Promise<(() => Promise<void>) | null> {
    const prepare = this.deps.prepareSharedLocationRefresh;
    if (!prepare) return null;
    try {
      return await prepare(userId);
    } catch (error) {
      logWarn(logger, `[UserManagement] Shared location access was not captured before the change of user ${userId}`, error);
      return null;
    }
  }

  /** Best-effort, APRÈS l'écriture : un rejeu qui échoue ne défait pas le changement. */
  private async finishSharedLocationRefreshBestEffort(userId: string, finish: (() => Promise<void>) | null): Promise<void> {
    if (!finish) return;
    try {
      await finish();
    } catch (error) {
      logWarn(logger, `[UserManagement] Shared location was not refreshed after the change of user ${userId}`, error);
    }
  }

  /** Best-effort, après l'écriture : un partage qui ne s'éteint pas ne défait pas la désactivation. */
  private async endSharedLocationBestEffort(userId: string): Promise<void> {
    const end = this.deps.endSharedLocation;
    if (!end) return;
    try {
      await end(userId);
    } catch (error) {
      logWarn(logger, `[UserManagement] Shared location was not ended after the departure of user ${userId}`, error);
    }
  }

  /** Best-effort, après l'écriture : un cache qui ne s'oublie pas ne rend pas l'opération. */
  private async forgetTeamCirclesBestEffort(userId: string): Promise<void> {
    const forget = this.deps.forgetTeamCircles;
    if (!forget) return;
    try {
      await forget(userId);
    } catch (error) {
      logWarn(logger, `[UserManagement] Team circles were not forgotten after a change of user ${userId}`, error);
    }
  }

  /** Best-effort, après l'écriture : la loi refuse déjà un compte sorti de l'équipe ; l'extinction empêche qu'un lien futur rallume l'accord. */
  private async revokeTeamSharesBestEffort(userId: string, formerEmitters?: FormerEmitters): Promise<void> {
    const revoke = this.deps.revokeTeamShares;
    if (!revoke) return;
    try {
      await revoke(userId, formerEmitters ? { formerEmitters } : undefined);
    } catch (error) {
      logWarn(logger, `[UserManagement] Team shares were not revoked after a change of user ${userId}`, error);
    }
  }

  /**
   * Coupe les connexions ouvertes d'un compte après une désactivation, une
   * suppression ou une réinitialisation de mot de passe. Un socket resté ouvert
   * continuerait de recevoir ses fils temps réel, d'émettre des `typing:start`
   * (lus « en ligne ») et de voir la présence des autres. N'écrit rien en base :
   * c'est `endSessions` qui ferme les sessions. Après l'écriture, jamais avant ;
   * best-effort : une coupure qui échoue ne rend pas l'opération.
   */
  private async revokeSessionsBestEffort(userId: string, reason: string): Promise<void> {
    const revoke = this.deps.revokeSessions;
    if (!revoke) return;
    try {
      await revoke(userId);
    } catch (error) {
      logWarn(logger, `[UserManagement] Session revocation failed after ${reason} of user ${userId}`, error);
    }
  }

  /** #14924 — un compte parti ne garde aucun partage du rituel ; un retrait qui échoue ne défait pas le geste. */
  private async withdrawRitualSharesBestEffort(userId: string, reason: string): Promise<void> {
    try {
      await withdrawRitualSharesOfUser(this.prisma, { userId });
    } catch (error) {
      logWarn(logger, `[UserManagement] Ritual shares not withdrawn after ${reason} of user ${userId}`, error);
    }
  }

  /**
   * #14924 — le retrait au départ est best-effort : un compte qui REVIENT (réactivation,
   * restauration) le rejoue d'abord, et une panne refuse le retour plutôt que de rendre
   * un compte aux partages encore allumés. Un compte déjà actif n'est pas touché.
   */
  private async withdrawLeftoverRitualSharesBeforeReturn(userId: string): Promise<void> {
    const current = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isActive: true, deactivatedAt: true, deletedAt: true },
    });
    const away = current?.isActive === false || Boolean(current?.deactivatedAt) || Boolean(current?.deletedAt);
    if (!away) return;
    await withdrawRitualSharesOfUser(this.prisma, { userId });
  }

  /**
   * #6831 — `sendEmail` promettait une notification sans jamais en envoyer
   * une : le champ traversait la validation et n'était lu par aucun site.
   * Best-effort comme `revokeSessionsBestEffort` : la ligne est déjà écrite,
   * un envoi qui échoue ne doit pas faire échouer la réinitialisation.
   */
  private async notifyPasswordResetBestEffort(
    target: PasswordResetNotificationTarget,
    userId: string
  ): Promise<void> {
    const notify = this.deps.notifyPasswordReset;
    if (!notify) return;
    try {
      await notify(target);
    } catch (error) {
      logWarn(logger, `[UserManagement] Password reset notification failed for user ${userId}`, error);
    }
  }

  /**
   * Réinitialise le mot de passe d'un utilisateur
   */
  async resetPassword(
    userId: string,
    data: ResetPasswordDTO
  ): Promise<FullUser> {
    const hashedPassword = await hashPassword(data.newPassword);

    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        password: hashedPassword,
        lastPasswordChange: new Date(),
        failedLoginAttempts: 0,
        lockedUntil: null,
        lockedReason: null,
        updatedAt: new Date()
      },
    });

    // #5569 — un mot de passe réinitialisé par un admin (ex: réponse à un
    // incident, compte compromis signalé) ferme les sessions déjà ouvertes,
    // comme la réinitialisation libre-service (`PasswordResetService.ts`). Un
    // échec ici n'est pas avalé : l'administrateur doit le savoir et rejouer.
    await this.deps.endSessions?.(userId);
    await this.revokeSessionsBestEffort(userId, 'password reset');

    // #6831 — `sendEmail` est un OPT-IN explicite de l'admin, jamais le
    // défaut : un administrateur qui répond à un incident sur un compte
    // compromis ne veut pas nécessairement alerter son détenteur. La langue
    // se résout ICI, sur `user` tel que `prisma.user.update` vient de le
    // rendre SANS `select` (donc avec les quatre colonnes du Prisme) — pas
    // dans le notificateur, qui ne reverrait qu'un objet déjà découpé.
    if (data.sendEmail) {
      await this.notifyPasswordResetBestEffort({
        to: user.email,
        name: `${user.firstName} ${user.lastName}`,
        language: recipientLanguage(user, 'en'),
      }, userId);
    }

    return user as unknown as FullUser;
  }

  /**
   * Supprime un utilisateur (soft delete).
   *
   * `deletedBy` N'EST PAS le paramètre d'acteur retiré par #5331 : celui-là
   * décrivait qui avait agi sans que la méthode le CONSOMME. Ici la valeur est
   * ÉCRITE — c'est la colonne `User.deletedBy` elle-même, sans laquelle un
   * compte supprimé serait indistinguable d'une désactivation (#6822).
   * `deactivatedAt` est posé comme le fait `updateStatus` : un geste plus
   * grave que « désactiver » ne peut pas laisser ce champ moins renseigné.
   */
  async deleteUser(userId: string, deletedBy: string): Promise<FullUser> {
    const now = new Date();
    const finishExit = await this.prepareAccountExitBestEffort(userId);
    const formerEmitters = sharedFormerEmitters(this.prisma, userId);
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        isActive: false,
        deactivatedAt: now,
        deletedAt: now,
        deletedBy,
        updatedAt: now
      },
    });

    await this.revokeSessionsBestEffort(userId, 'deletion');
    await this.withdrawRitualSharesBestEffort(userId, 'deletion');
    await cutTogetherWhere({ userId });
    await this.endSharedLocationBestEffort(userId);
    await finishExit?.({ forget: false, formerEmitters });
    await this.forgetTeamCirclesBestEffort(userId);
    await this.revokeTeamSharesBestEffort(userId, formerEmitters);

    return user as unknown as FullUser;
  }

  /**
   * Restaure un utilisateur supprimé — l'inverse EXACT de `deleteUser` : les
   * trois champs qu'elle pose sont effacés, pas seulement `isActive`.
   */
  async restoreUser(userId: string): Promise<FullUser> {
    await this.withdrawLeftoverRitualSharesBeforeReturn(userId);
    const user = await returnWithOwnNumber(this.prisma, userId, (number) => this.prisma.user.update({
      where: { id: userId },
      data: {
        isActive: true,
        deactivatedAt: null,
        deletedAt: null,
        deletedBy: null,
        ...number,
        updatedAt: new Date()
      },
    }));

    await this.forgetTeamCirclesBestEffort(userId);

    return user as unknown as FullUser;
  }

  /**
   * Met à jour l'avatar d'un utilisateur
   */
  async updateAvatar(userId: string, avatar: string): Promise<FullUser> {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        avatar,
        updatedAt: new Date()
      },
    });

    return user as unknown as FullUser;
  }

  /**
   * Supprime l'avatar d'un utilisateur
   */
  async deleteAvatar(userId: string): Promise<FullUser> {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        avatar: null,
        updatedAt: new Date()
      },
    });

    return user as unknown as FullUser;
  }

  /**
   * Vérifie ou dévérifie l'email d'un utilisateur
   */
  async verifyEmail(
    userId: string,
    verified: boolean
  ): Promise<FullUser> {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        emailVerifiedAt: verified ? new Date() : null,
        updatedAt: new Date()
      },
    });

    return user as unknown as FullUser;
  }

  /**
   * Vérifie ou dévérifie le téléphone d'un utilisateur
   */
  async verifyPhone(
    userId: string,
    verified: boolean
  ): Promise<FullUser> {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        phoneVerifiedAt: verified ? new Date() : null,
        updatedAt: new Date()
      },
    });

    return user as unknown as FullUser;
  }

  /**
   * Déverrouille un compte utilisateur
   */
  async unlockAccount(userId: string): Promise<FullUser> {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        failedLoginAttempts: 0,
        lockedUntil: null,
        lockedReason: null,
        updatedAt: new Date()
      },
    });

    return user as unknown as FullUser;
  }

  /**
   * Active la 2FA pour un utilisateur
   */
  async enable2FA(userId: string): Promise<FullUser> {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        twoFactorEnabledAt: new Date(),
        updatedAt: new Date()
      },
    });

    return user as unknown as FullUser;
  }

  /**
   * Désactive la 2FA pour un utilisateur.
   *
   * `twoFactorBackupCodes` est déclaré `String[] @default([])` : une liste
   * scalaire ne s'ANNULE pas, elle se VIDE. Y écrire `null` faisait échouer la
   * requête Prisma, que le `catch` de la route rendait en « Internal server
   * error » — le désarmement administrateur, seul chemin de récupération pour
   * qui a PERDU son appareil, n'a donc jamais abouti (#4206).
   *
   * Les champs effacés sont ceux du chemin utilisateur (`TwoFactorService`),
   * `twoFactorPendingSecret` compris : sans lui, un appairage entamé survivait
   * au désarmement et pouvait être repris là où il s'était arrêté.
   */
  async disable2FA(userId: string): Promise<FullUser> {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        twoFactorEnabledAt: null,
        twoFactorSecret: null,
        twoFactorPendingSecret: null,
        twoFactorBackupCodes: [],
        updatedAt: new Date()
      },
    });

    return user as unknown as FullUser;
  }

  /**
   * Active ou désactive un consentement voice/GDPR
   */
  async toggleVoiceConsent(
    userId: string,
    consentType: 'voiceProfile' | 'voiceData' | 'dataProcessing' | 'voiceCloning',
    enabled: boolean
  ): Promise<FullUser> {
    const fieldMap = {
      voiceProfile: 'voiceProfileConsentAt',
      voiceData: 'voiceDataConsentAt',
      dataProcessing: 'dataProcessingConsentAt',
      voiceCloning: 'voiceCloningEnabledAt'
    };

    const field = fieldMap[consentType];
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        [field]: enabled ? new Date() : null,
        updatedAt: new Date()
      },
    });

    return user as unknown as FullUser;
  }

  /**
   * Vérifie ou dévérifie l'âge d'un utilisateur
   */
  async verifyAge(
    userId: string,
    verified: boolean
  ): Promise<FullUser> {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ageVerifiedAt: verified ? new Date() : null,
        updatedAt: new Date()
      },
    });

    return user as unknown as FullUser;
  }
}
