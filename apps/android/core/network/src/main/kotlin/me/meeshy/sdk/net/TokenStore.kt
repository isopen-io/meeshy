package me.meeshy.sdk.net

/**
 * Secure storage for the JWT (registered users) and session token (all users).
 * See /CLAUDE.md: registered users authenticate with `Authorization: Bearer`,
 * anonymous users with `X-Session-Token`.
 */
interface TokenStore {
    var jwt: String?
    var sessionToken: String?

    /**
     * The signed-in identity's id, persisted alongside the tokens. `SessionRepository`
     * (`:sdk-core`) is in-memory only and unpopulated in a cold process that never ran
     * the app's normal startup flow — a `GlanceAppWidget` update can be exactly that
     * process. Widgets needing the current user id (e.g. to resolve a direct
     * conversation's *other* participant) read this persisted mirror instead.
     */
    var userId: String?
    val isAuthenticated: Boolean

    /**
     * Quand le dernier jeton a été reçu (epoch ms) — la base d'un refresh proactif (iOS `meeshy_token_date_<id>`).
     * `null` : aucun jeton reçu sur cet appareil, ou un magasin qui ne la tient pas.
     */
    val tokenDateMillis: Long? get() = null

    fun clear()

    /**
     * Of [candidates], the accounts whose session sleeps in the vault — what makes "stay signed in"
     * worth offering (iOS `hasPreservedSession`). A store without a per-account vault holds none.
     */
    fun accountsWithTokens(candidates: Collection<String>): Set<String> = emptySet()

    /**
     * [accountsWithTokens], sauf qu'un coffre qui ne se lit pas rend `null` : « aucune session gardée » et « je ne sais pas »
     * ne se confondent pas pour qui s'apprête à effacer.
     */
    fun knownAccountsWithTokens(candidates: Collection<String>): Set<String>? = accountsWithTokens(candidates)

    /** The tokens [userId] holds on this device — the active account's or a dormant one's; `null` when it holds none. */
    fun tokensOf(userId: String): AccountTokens? = null

    /**
     * Puts [tokens] to sleep under [userId] without making it active — a kept account brought back after a reinstall
     * (#14079). The active account is never overwritten this way.
     */
    fun keepDormant(userId: String, tokens: AccountTokens) = Unit

    /**
     * #21245 — quitte le compte actif SANS effacer ses jetons : sa session s'endort et se reprendra sans mot de passe
     * ([activate]). Un magasin sans coffre par compte n'endort rien : il efface, comme [clear].
     */
    fun detach() = clear()

    /** Rend [userId] actif sur la session qu'il garde ; `false` (et rien ne change) quand il n'en garde aucune. */
    fun activate(userId: String): Boolean = false

    /** Ce qui autorise la sauvegarde hors de l'app a changé : elle se refait, ou s'efface (#26891). Sans sauvegarde, sans effet. */
    fun reviewBackup() = Unit

    /** Ferme la session endormie de [userId] (sept sessions gardées au plus) ; le compte actif n'est jamais touché. */
    fun forgetDormant(userId: String) = Unit
}

/** Volatile token store — for tests and previews. */
class InMemoryTokenStore(
    override var jwt: String? = null,
    override var sessionToken: String? = null,
    override var userId: String? = null,
    override var tokenDateMillis: Long? = null,
) : TokenStore {
    private var dormant: Map<String, AccountTokens> = emptyMap()

    override val isAuthenticated: Boolean get() = jwt != null || sessionToken != null

    override fun accountsWithTokens(candidates: Collection<String>): Set<String> =
        candidates.filterTo(mutableSetOf()) { tokensOf(it) != null }

    override fun tokensOf(userId: String): AccountTokens? {
        if (userId == this.userId) return AccountTokens(jwt, sessionToken).takeUnless { it.isEmpty }
        return dormant[userId]
    }

    override fun keepDormant(userId: String, tokens: AccountTokens) {
        if (userId == this.userId || tokens.isEmpty) return
        dormant = dormant + (userId to tokens)
    }

    override fun detach() {
        val leaving = userId
        val tokens = AccountTokens(jwt, sessionToken)
        if (leaving != null && !tokens.isEmpty) dormant = dormant + (leaving to tokens)
        jwt = null
        sessionToken = null
        userId = null
    }

    override fun activate(userId: String): Boolean {
        val tokens = dormant[userId] ?: return false
        if (this.userId != null) detach()
        dormant = dormant - userId
        this.userId = userId
        jwt = tokens.jwt
        sessionToken = tokens.sessionToken
        return true
    }

    override fun forgetDormant(userId: String) {
        if (userId != this.userId) dormant = dormant - userId
    }

    override fun clear() {
        userId?.let { dormant = dormant - it }
        jwt = null
        sessionToken = null
        userId = null
    }
}
