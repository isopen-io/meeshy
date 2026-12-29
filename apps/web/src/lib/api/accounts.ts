import * as z from 'zod/mini';

import { apiConfig } from './config';
import { keptSessionEvictions } from './kept-session-limit';
import { anonymousSessionsKey, heldAccountOf, type SessionStorage, type SessionStoreApi, type SessionUser } from './session';

/**
 * PLUSIEURS COMPTES SUR L'APPAREIL (#8286, D-142) — le COFFRE des comptes et
 * la BASCULE, miroir de `SavedAccount` + `AuthManager+Accounts.swift`.
 *
 * Le coffre LISTE les comptes connus de l'appareil (avatar, nom, @pseudo) et
 * garde les jetons des comptes GARDÉS qui ne sont pas actifs. Le magasin de
 * session (`session.ts`) reste l'UNIQUE porteur de la session active : ses
 * jetons ne dorment jamais ici. D'où les deux gestes qui les font passer d'un
 * côté à l'autre — quitter un compte les RANGE (s'il est gardé), y revenir les
 * REPREND. Aucun abonnement au magasin : une session qui meurt (déconnexion,
 * 401) ne laisse donc aucun jeton derrière elle dans le coffre.
 *
 * UN COMPTE RETIENT L'ORIGINE DE SON API (#21245, miroir de #21244). Le
 * `localStorage` est celui de la PAGE, l'API est celle que la configuration
 * sert (`apiConfig.base`) : un même coffre peut donc être lu face à une autre
 * passerelle. Il n'y montre que les comptes de cette origine-là, et ne rend
 * jamais le jeton d'un compte ouvert ailleurs ; les autres restent sur le
 * disque, intacts, pour le jour où leur origine revient.
 */

export type PreservedSession = {
  readonly token: string;
  readonly sessionToken: string;
  readonly expiresAt: number;
};

export type DeviceAccount = {
  readonly user: SessionUser;
  /** La session de ce compte survit-elle quand on le quitte ? `true` pour le
   * premier compte ; au-delà, la case « Rester connecté sur cet appareil ». */
  readonly keepsSession: boolean;
  readonly lastActiveAt: number;
  /** Les jetons RANGÉS — toujours `null` pour le compte actif. */
  readonly session: PreservedSession | null;
  /** L'origine de l'API qui a ouvert ce compte — ses jetons ne partent que vers elle. */
  readonly origin: string;
};

const STORAGE_KEY = 'meeshy.accounts';

const userSchema = z.object({
  id: z.string(),
  username: z.string(),
  displayName: z.optional(z.string()),
  avatar: z.optional(z.string()),
  systemLanguage: z.optional(z.string()),
  regionalLanguage: z.optional(z.string()),
  customDestinationLanguage: z.optional(z.nullable(z.string())),
});

const accountSchema = z.object({
  user: userSchema,
  keepsSession: z.boolean(),
  lastActiveAt: z.number(),
  session: z.nullable(z.object({ token: z.string(), sessionToken: z.string(), expiresAt: z.number() })),
  origin: z.optional(z.string()),
});

/* #25110 — le coffre se valide ENTRÉE PAR ENTRÉE, jamais en un bloc. Une seule
 * entrée illisible (un champ devenu requis par une version plus récente, un
 * retour arrière, une écriture interrompue) rendait `[]`, et comme tout ce qui
 * écrit le coffre commence par le relire (`noteActive`, `update`), la
 * connexion suivante gravait un coffre qui ne contenait plus qu'elle : les
 * autres comptes ET leurs sessions gardées étaient effacés du disque. Le motif
 * est celui que le dépôt tient déjà ailleurs — `send-queue.ts` filtre par job,
 * `conversation-categories` écarte la ligne seule. */
const vaultSchema = z.object({ accounts: z.array(z.unknown()) });

/** La MÊME projection que `session.ts#pickSessionUser` : un objet neuf, rien
 * de ce que la charge de connexion transporte à côté (e-mail, rôle…). */
function projectUser(user: z.infer<typeof userSchema>): SessionUser {
  return {
    id: user.id,
    username: user.username,
    ...(user.displayName !== undefined ? { displayName: user.displayName } : {}),
    ...(user.avatar !== undefined ? { avatar: user.avatar } : {}),
    ...(user.systemLanguage !== undefined ? { systemLanguage: user.systemLanguage } : {}),
    ...(user.regionalLanguage !== undefined ? { regionalLanguage: user.regionalLanguage } : {}),
    ...(user.customDestinationLanguage !== undefined ? { customDestinationLanguage: user.customDestinationLanguage } : {}),
  };
}

/** TOUS les comptes du disque, quelle que soit leur origine. Une entrée écrite
 * avant #21245 n'en porte pas : elle appartient à l'origine qui la lit, et la
 * garde dès la prochaine écriture. */
function readAccounts(storage: SessionStorage, fallbackOrigin: string): readonly DeviceAccount[] {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw === null) return [];
    const parsed = vaultSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return [];
    return parsed.data.accounts.flatMap((entry) => {
      const account = accountSchema.safeParse(entry);
      if (!account.success) return [];
      return [{ ...account.data, user: projectUser(account.data.user), origin: account.data.origin ?? fallbackOrigin }];
    });
  } catch {
    return [];
  }
}

function writeAccounts(storage: SessionStorage, accounts: readonly DeviceAccount[]): void {
  try {
    if (accounts.length === 0) storage.removeItem(STORAGE_KEY);
    else storage.setItem(STORAGE_KEY, JSON.stringify({ accounts }));
  } catch {
    /* Stockage refusé : la liste vaut pour l'onglet (doctrine de `session.ts`). */
  }
}

export type AccountVault = {
  /** Du plus récemment actif au plus ancien. */
  list(): readonly DeviceAccount[];
  /** Le compte ACTIF entre (ou reste) dans la liste. `keepsSession` absent
   * garde le choix déjà fait, et vaut `true` pour un compte neuf. */
  noteActive(user: SessionUser, keepsSession?: boolean): void;
  /** L'identité d'un compte DÉJÀ listé change (photo, nom confirmés, #8886) :
   * sa ligne suit, sans le faire remonter ni toucher à ses jetons. */
  refreshUser(user: SessionUser): void;
  /** Range les jetons du compte qu'on QUITTE. */
  stash(userId: string, session: PreservedSession): void;
  /** Reprend les jetons d'un compte, s'ils sont encore valables — et les
   * retire du coffre dans tous les cas : ils deviennent la session active. */
  take(userId: string): PreservedSession | null;
  hasPreservedSession(userId: string): boolean;
  preserved(userId: string): PreservedSession | null;
  restash(userId: string, session: PreservedSession): void;
  forget(userId: string): void;
};

export function createAccountVault({
  storage,
  now,
  origin = apiConfig.base,
}: {
  readonly storage: SessionStorage;
  readonly now: () => number;
  /** L'origine de l'API servie — `apiConfig.base` hors témoins. */
  readonly origin?: string;
}): AccountVault {
  const readAll = () => readAccounts(storage, origin);
  const here = () => readAll().filter((account) => account.origin === origin);
  const sorted = (accounts: readonly DeviceAccount[]) =>
    [...accounts].sort((a, b) => b.lastActiveAt - a.lastActiveAt || a.user.id.localeCompare(b.user.id));

  const update = (userId: string, change: (account: DeviceAccount) => DeviceAccount | null): void => {
    const accounts = readAll();
    writeAccounts(
      storage,
      accounts.flatMap((account) => {
        if (account.user.id !== userId || account.origin !== origin) return [account];
        const next = change(account);
        return next === null ? [] : [next];
      }),
    );
  };

  /* Seule une session GARDÉE est rangée (`leaveActive`), et une session
     gardée dépasse son horizon annoncé : elle se renouvelle une fois reprise
     (#23996), et c'est le refus de la passerelle qui la ferme. */
  const live = (session: PreservedSession | null): session is PreservedSession => session !== null;

  return {
    list: () => sorted(here()),
    noteActive: (user, keepsSession) => {
      const accounts = readAll();
      const known = accounts.find((account) => account.user.id === user.id && account.origin === origin);
      const entry: DeviceAccount = {
        user: projectUser(user),
        keepsSession: keepsSession ?? known?.keepsSession ?? true,
        lastActiveAt: now(),
        session: null,
        origin,
      };
      writeAccounts(storage, [entry, ...accounts.filter((account) => account !== known)]);
    },
    refreshUser: (user) => update(user.id, (account) => ({ ...account, user: projectUser(user) })),
    stash: (userId, session) => update(userId, (account) => ({ ...account, session })),
    take: (userId) => {
      const session = here().find((account) => account.user.id === userId)?.session ?? null;
      update(userId, (account) => ({ ...account, session: null }));
      return live(session) ? session : null;
    },
    hasPreservedSession: (userId) => live(here().find((account) => account.user.id === userId)?.session ?? null),
    preserved: (userId) => here().find((account) => account.user.id === userId)?.session ?? null,
    restash: (userId, session) => update(userId, (account) => (account.session === null ? account : { ...account, session })),
    forget: (userId) => update(userId, () => null),
  };
}

/**
 * « RETIRER CE COMPTE » EFFACE AUSSI CE QU'IL A LAISSÉ SUR L'APPAREIL (#8674)
 * — son cache de requêtes rangé, ses brouillons, ses modes de lecture : un
 * compte qui quitte la liste ne laisse rien derrière lui. Changer de compte,
 * lui, n'appelle jamais `forget`.
 */
export function forgettingLocalData(vault: AccountVault, cleanup: (userId: string) => void): AccountVault {
  return {
    ...vault,
    forget: (userId) => {
      vault.forget(userId);
      cleanup(userId);
    },
  };
}

export type SwitchOutcome = 'switched' | 'needs-password';

export type AccountSwitcher = {
  /** Une session vient de s'OUVRIR (mot de passe, lien magique) : son compte
   * entre dans la liste et, au-delà de sept sessions de production gardées, la
   * moins récemment utilisée se ferme (#21245). `keepsSession` comme
   * `AccountVault.noteActive`. */
  admit(user: SessionUser, keepsSession?: boolean): void;
  /** Passe à un compte gardé, sans mot de passe — ou dit qu'il en faut un. */
  switchTo(userId: string): SwitchOutcome;
  /** Quitte le compte actif sans l'oublier : l'appareil revient à l'écran de
   * connexion, qui liste les comptes (« Ajouter un compte »). */
  suspend(): void;
  /** Un AUTRE compte que l'actif garde-t-il sa session ? C'est ce qui fait
   * proposer « Rester connecté sur cet appareil » à la connexion. */
  offersKeepSignedIn(): boolean;
};

export function createAccountSwitcher({
  vault,
  store,
  now,
  endServerSession,
}: {
  readonly vault: AccountVault;
  readonly store: SessionStoreApi;
  readonly now: () => number;
  /** Ferme côté passerelle la session d'un compte qu'on quitte SANS la garder. */
  readonly endServerSession: (session: PreservedSession) => void;
}): AccountSwitcher {
  /* Le compte QUITTÉ est le compte TENU (`heldAccountOf`) : effectif, ou tenu
     derrière l'identité anonyme qu'il lit (#8816). Sans cela, quitter depuis
     cette identité ne rangeait ni ne fermait le compte, que la suite effaçait
     (#10474). */
  const leaveActive = (): void => {
    const current = heldAccountOf(store.getState().session);
    if (current === null) return;
    const known = vault.list().find((account) => account.user.id === current.user.id);
    if (known === undefined) vault.noteActive(current.user);
    else vault.refreshUser(current.user);
    const held: PreservedSession = { token: current.token, sessionToken: current.sessionToken, expiresAt: current.expiresAt };
    if (known?.keepsSession ?? true) vault.stash(current.user.id, held);
    else endServerSession(held);
  };

  /* SEPT SESSIONS GARDÉES EN PRODUCTION (#21245) — les sessions en trop se
     ferment côté passerelle et quittent le coffre ; leurs comptes restent
     listés. `list()` ne rend que les comptes de l'origine servie : un jeton
     fermé ici part donc vers le serveur qui l'a émis, jamais vers un autre. */
  const keepWithinLimit = (activeId: string | null): void => {
    const accounts = vault.list();
    keptSessionEvictions({
      accounts: accounts.map((account) => ({ id: account.user.id, origin: account.origin, lastActiveAt: account.lastActiveAt })),
      activeId,
      isKept: (id) => vault.hasPreservedSession(id),
    }).forEach((id) => {
      const session = vault.take(id);
      if (session !== null) endServerSession(session);
    });
  };

  return {
    admit: (user, keepsSession) => {
      if (keepsSession !== undefined && heldAccountOf(store.getState().session)?.user.id === user.id) store.getState().keepSession(keepsSession);
      vault.noteActive(user, keepsSession);
      keepWithinLimit(user.id);
    },
    switchTo: (userId) => {
      const target = vault.list().find((account) => account.user.id === userId);
      if (target === undefined || !vault.hasPreservedSession(userId)) {
        if (target !== undefined) vault.take(userId);
        return 'needs-password';
      }
      leaveActive();
      const session = vault.take(userId);
      if (session === null) return 'needs-password';
      store.getState().establish({
        user: target.user,
        token: session.token,
        sessionToken: session.sessionToken,
        expiresIn: (session.expiresAt - now()) / 1000,
        kept: target.keepsSession,
      });
      vault.noteActive(target.user);
      keepWithinLimit(target.user.id);
      return 'switched';
    },
    suspend: () => {
      leaveActive();
      store.getState().clearSession();
      keepWithinLimit(null);
    },
    offersKeepSignedIn: () => {
      const current = store.getState().session;
      const activeId = current.status === 'authenticated' ? current.user.id : null;
      return vault.list().some((account) => account.user.id !== activeId && vault.hasPreservedSession(account.user.id));
    },
  };
}

/**
 * CE QU'UN COMPTE LAISSE SUR L'APPAREIL, hors session et cache de requêtes
 * (que l'identité suivante purge déjà, `query-client.ts`) : ses brouillons de
 * message et de story, son audience de studio, ses modes de lecture et ses
 * dernières ouvertures, et les identités anonymes qu'il tenait (#8816). La
 * DÉCONNEXION l'efface ; changer de compte le garde,
 * chaque clé portant l'identité (`u_<id>`, `<id>`) : aucun autre compte ne la lit.
 */
export function purgeAccountLocalData({
  storage,
  userId,
  keys,
}: {
  readonly storage: Pick<SessionStorage, 'removeItem'>;
  readonly userId: string;
  readonly keys: readonly string[];
}): void {
  const scope = `u_${userId}`;
  const prefixes = [
    `meeshy.draft.${scope}.`,
    `meeshy.reading-mode.${scope}.`,
    `meeshy.last-opened.${scope}.`,
    `meeshy.composer-protection.${scope}.`,
    /* Ses combinaisons récentes de la baguette (#24424) — `WAND_RECENTS_PREFIX`, `wandRecentsScopeOf`. */
    `meeshy.composer-wand.${scope}.`,
    `meeshy.call-journal.${scope}.`,
  ];
  const exact = new Set([
    `meeshy.draft.story.${userId}`,
    `meeshy.studio.audience.${userId}`,
    `meeshy.call-journal.${scope}`,
    anonymousSessionsKey(userId),
    /* Ses gestes de rangée en attente (#18917) — `rowGesturesStorageKey`. */
    `meeshy.row-gestures.${scope}`,
    /* Ses réactions en attente (#5868) — `reactionReplayStorageKey`. */
    `meeshy.reaction-replay.${scope}`,
    /* Ses éditions de profil en attente (#6325) — `profileEditsStorageKey`. */
    `meeshy.profile-edits.${scope}`,
    `meeshy.search.recent.${scope}`,
    /* Où l'offre de traduire a déjà paru (#26427) — `conversationOfferStorageKey`. */
    `meeshy.translation-offer.${scope}`,
    /* La langue que chaque conversation retient (#26727) — `composeLanguageStorageKey`. */
    `meeshy.compose-language.${scope}`,
    /* « Lecture automatique » du plein écran audio (#26782) — `audioAutoplayStorageKey`. */
    `meeshy.audio-autoplay.${scope}`,
    /* L'épingle de l'ajout au Kernel sans code (#25160) — `kernelDepositPinKey`. */
    `meeshy.kernel-deposit-pin.${scope}`,
  ]);
  keys
    .filter((key) => exact.has(key) || prefixes.some((prefix) => key.startsWith(prefix)))
    .forEach((key) => {
      try {
        storage.removeItem(key);
      } catch {
        /* stockage refusé : rien à effacer */
      }
    });
}
