package me.meeshy.sdk.model.auth

import kotlinx.serialization.Serializable

/**
 * A previously signed-in account remembered for the login screen's saved-account
 * picker — faithful port of iOS `SavedAccount`
 * (`packages/MeeshySDK/Sources/MeeshySDK/Auth/AuthModels.swift`).
 *
 * Persisted per device so a user can switch between multiple accounts with one tap
 * instead of re-typing credentials. Only the display metadata is kept here — never a
 * password or token; re-authentication still requires the password (the picker just
 * prefills the username and jumps focus to the password field).
 *
 * @property id the remembered account's user id (iOS `id`, a MongoDB ObjectId).
 * @property username the login handle prefilled when the row is tapped.
 * @property displayName the human name shown on the row, when known.
 * @property avatarUrl the avatar image URL, when known.
 * @property lastActiveAtMillis epoch-millis of the account's last activity, the
 *   primary sort key so the most recently used account floats to the top.
 * @property keepsSession whether the account keeps a dormant session when left.
 */
@Serializable
data class SavedAccount(
    val id: String,
    val username: String,
    val displayName: String?,
    val avatarUrl: String?,
    val lastActiveAtMillis: Long,
    /**
     * Whether this account's session survives when it is left (iOS `keepsSession`,
     * #8286). An entry written before multi-account support has no such field:
     * every account then kept its session, so absence means `true`.
     */
    val keepsSession: Boolean = true,
    /**
     * #21245 — le serveur qui a émis la session de ce compte (iOS `serverOrigin`). Le reprendre applique d'abord cet
     * environnement : son jeton ne part jamais ailleurs. `null` = origine INCONNUE : un compte enregistré avant la
     * migration sur un appareil qui ne pointait pas un serveur Meeshy de première partie ([SavedAccounts.adoptOrigins]).
     * Il reste listé, n'est pas compté parmi les sessions de production, et sa reprise demande le mot de passe.
     */
    val serverOrigin: String? = null,
) {
    /**
     * The name rendered on the picker row — iOS `shortName` (`displayName ??
     * username`). Hardened over iOS's null-only fallback: a blank/whitespace-only
     * display name also falls back to [username], so a row never renders empty.
     */
    val shortName: String
        get() = displayName?.takeIf { it.isNotBlank() } ?: username

    /** Sa session peut se reprendre ici sans mot de passe, s'il en garde les jetons : gardée, et d'un serveur connu. */
    val reopensWithoutPassword: Boolean
        get() = keepsSession && serverOrigin != null

    /** Le cas nominal : la production ne se signale pas. */
    val isProduction: Boolean
        get() = serverOrigin != null && ServerEnvironment.resolving(serverOrigin).environment == ServerEnvironment.PRODUCTION

    /** Ce que la rangée dit d'un compte HORS production : le nom de l'environnement, ou l'hôte d'un serveur personnalisé. */
    val environmentLabel: String?
        get() {
            val origin = serverOrigin ?: return null
            val resolved = ServerEnvironment.resolving(origin)
            return when (resolved.environment) {
                ServerEnvironment.PRODUCTION -> null
                ServerEnvironment.CUSTOM -> runCatching { java.net.URI(origin).host }.getOrNull() ?: origin
                else -> resolved.environment.label
            }
        }
}

/** Ce que la migration des origines rend : la liste, et si elle doit être réécrite (#21245). */
data class OriginMigration(val accounts: List<SavedAccount>, val rewritten: Boolean)

/**
 * Pure transforms over the remembered-account list — port of the saved-account
 * logic iOS scatters across `AuthManager` (`loadSavedAccounts` sort,
 * `upsertSavedAccount`, `removeFromSavedAccounts`) and `LoginView` (`showPicker`).
 *
 * iOS keeps these as mutating methods on the stateful `AuthManager` singleton;
 * Android lifts them into a framework-free SSOT of immutable list-to-list functions
 * so every branch is JVM-testable and the app-side store owns only persistence (the
 * Keychain/DataStore read-write) and the observable `StateFlow`.
 */
object SavedAccounts {

    /**
     * Orders accounts for display — iOS `loadSavedAccounts`' D4 sort (pinned by
     * `SavedAccountsSortStabilityTests`): most recently active first
     * ([SavedAccount.lastActiveAtMillis] descending), with [SavedAccount.id]
     * ascending as a stable secondary key so accounts that share a timestamp keep a
     * deterministic order across cold starts (persisted JSON round-trips do not
     * preserve array order).
     */
    fun sorted(accounts: List<SavedAccount>): List<SavedAccount> =
        accounts.sortedWith(
            compareByDescending<SavedAccount> { it.lastActiveAtMillis }.thenBy { it.id },
        )

    /**
     * Inserts or refreshes [account] — iOS `upsertSavedAccount`. An account whose
     * [SavedAccount.id] already exists is replaced **in place** (its position is
     * preserved; re-sorting happens on read via [sorted]); an unknown account is
     * prepended to the front. Returns a new list; the input is never mutated.
     */
    fun upsert(accounts: List<SavedAccount>, account: SavedAccount): List<SavedAccount> {
        val index = accounts.indexOfFirst { it.id == account.id }
        if (index < 0) return listOf(account) + accounts
        return accounts.mapIndexed { i, existing -> if (i == index) account else existing }
    }

    /**
     * Drops the account with [userId] — iOS `removeFromSavedAccounts`
     * (`removeAll { $0.id == userId }`). A no-op (returns an equal list) when no
     * account matches. Returns a new list; the input is never mutated.
     */
    fun remove(accounts: List<SavedAccount>, userId: String): List<SavedAccount> =
        accounts.filterNot { it.id == userId }

    /**
     * The account with [userId], or `null` when none matches — backs one-tap select
     * (tapping a row prefills that account's username).
     */
    fun find(accounts: List<SavedAccount>, userId: String): SavedAccount? =
        accounts.firstOrNull { it.id == userId }

    /**
     * Whether the saved-account picker is shown instead of the credential form —
     * iOS `LoginView.showPicker` (`!savedAccounts.isEmpty && !showNormalLogin`): the
     * picker appears only when there is at least one remembered account and the user
     * has not explicitly switched to the "other account" form.
     */
    fun showPicker(accounts: List<SavedAccount>, showNormalLogin: Boolean): Boolean =
        accounts.isNotEmpty() && !showNormalLogin

    /**
     * #21245 — une entrée écrite avant que les comptes ne retiennent leur environnement reçoit [fallbackOrigin] (celui
     * de l'appareil) SEULEMENT s'il est un serveur Meeshy de première partie (production ou staging) : sinon son origine
     * reste inconnue, et aucun de ses jetons ne partira vers un hôte personnalisé ou local. [OriginMigration.rewritten]
     * dit qu'une origine a été adoptée et que la liste doit être réécrite.
     */
    fun adoptOrigins(accounts: List<SavedAccount>, fallbackOrigin: String): OriginMigration {
        if (accounts.none { it.serverOrigin == null } || !ServerEnvironment.isFirstParty(fallbackOrigin)) {
            return OriginMigration(accounts, rewritten = false)
        }
        return OriginMigration(accounts.map { it.copy(serverOrigin = it.serverOrigin ?: fallbackOrigin) }, rewritten = true)
    }

    /**
     * La liste après l'ouverture d'une session (iOS `SavedAccountsFormat.upserting`) : son entrée devient la plus
     * récente, dans [serverOrigin]. [keepsSession] absent garde le choix déjà fait — `true` pour un compte neuf.
     */
    fun opened(
        accounts: List<SavedAccount>,
        id: String,
        username: String,
        displayName: String?,
        avatarUrl: String?,
        nowMillis: Long,
        keepsSession: Boolean?,
        serverOrigin: String,
    ): List<SavedAccount> {
        val known = find(accounts, id)
        val account = SavedAccount(
            id = id,
            username = username,
            displayName = displayName,
            avatarUrl = avatarUrl,
            lastActiveAtMillis = nowMillis,
            keepsSession = keepsSession ?: known?.keepsSession ?: true,
            serverOrigin = serverOrigin,
        )
        return upsert(accounts, account)
    }
}
