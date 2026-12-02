package me.meeshy.sdk.auth

import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.auth.AccountSwitchPlan
import me.meeshy.sdk.model.auth.KeptSessionLimit
import me.meeshy.sdk.model.auth.SavedAccount
import me.meeshy.sdk.model.auth.SavedAccounts
import me.meeshy.sdk.model.auth.SessionOriginGuard
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.ServerEnvironmentStore
import me.meeshy.sdk.net.applyServerOrigin
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Les sessions des comptes de l'appareil, chacune dans SON environnement (#21245, miroir d'`AuthManager+Accounts` iOS).
 *
 * - une session qui s'ouvre enregistre son compte dans l'environnement que CE processus joint ; une 8e session de
 *   production ferme la session gardée la moins récemment utilisée, son compte restant enregistré ([recordOpened]) ;
 * - changer de compte applique d'abord l'environnement du compte, puis reprend sa session sans mot de passe ([resume]).
 *   Le client réseau étant dérivé une fois par processus, l'appelant relance l'app pour joindre ce serveur.
 */
@Singleton
class AccountSessions(
    private val auth: AuthRepository,
    private val savedAccounts: SavedAccountsStore,
    private val environment: ServerEnvironmentStore,
    private val config: MeeshyConfig,
    private val nowMillis: () -> Long,
) {
    @Inject
    constructor(
        auth: AuthRepository,
        savedAccounts: SavedAccountsStore,
        environment: ServerEnvironmentStore,
        config: MeeshyConfig,
    ) : this(auth, savedAccounts, environment, config, System::currentTimeMillis)

    /** Le serveur que ce processus joint. */
    val runningOrigin: String get() = config.serverOrigin

    /**
     * Le compte d'une session qui vient de s'ouvrir, dans l'environnement courant. Hors reprise ([restored]), une
     * connexion de production au-delà de [KeptSessionLimit.PRODUCTION] sessions gardées ferme la moins récemment utilisée.
     */
    fun recordOpened(user: MeeshyUser, keepsSession: Boolean?, restored: Boolean) {
        val opened = SavedAccounts.opened(
            accounts = savedAccounts.accounts.value,
            id = user.id,
            username = user.username,
            displayName = user.displayName,
            avatarUrl = user.avatar,
            nowMillis = nowMillis(),
            keepsSession = if (restored) null else keepsSession,
            serverOrigin = runningOrigin,
        )
        SavedAccounts.find(opened, user.id)?.let(savedAccounts::upsert)
        if (restored) return
        val accounts = savedAccounts.accounts.value
        val kept = keptSessions(accounts)
        KeptSessionLimit.evictions(accounts, incomingId = user.id, isKept = { it in kept })
            .mapNotNull { SavedAccounts.find(accounts, it) }
            .forEach { evicted ->
                auth.closeKeptSession(evicted.id, reachesItsServer = SessionOriginGuard.mayReach(evicted.serverOrigin, runningOrigin))
            }
    }

    /**
     * Une session ouverte HORS du formulaire de connexion — inscription, lien magique, preuve par e-mail, nouvelle
     * connexion après une session fermée : son compte s'enregistre et compte dans les sessions gardées, comme une
     * connexion. Une session d'invité n'enregistre rien.
     */
    fun recordActiveOpened() {
        val user = auth.activeAccountUser ?: return
        recordOpened(user, keepsSession = null, restored = false)
    }

    /** Ce que toucher [account] demande : reprendre sa session, ou son mot de passe — toujours face à son serveur. */
    fun plan(account: SavedAccount): AccountSwitchPlan =
        AccountSwitchPlan.of(account, keepsASession = account.id in keptSessions(listOf(account)), runningOrigin = runningOrigin)

    /** Applique l'environnement de [account] ; `true` quand il faut relancer l'app pour joindre son serveur. */
    fun adoptEnvironment(account: SavedAccount): Boolean {
        val plan = plan(account)
        environment.applyServerOrigin(plan.origin)
        return plan.changesServer
    }

    /** Quitte le compte actif sans fermer sa session (s'il la garde) : « Changer de compte » / « Ajouter un compte ». */
    suspend fun leaveActive() {
        val active = auth.activeUserId ?: return
        val keeps = SavedAccounts.find(savedAccounts.accounts.value, active)?.keepsSession ?: true
        auth.suspendActiveSession(keepsSession = keeps)
    }

    /**
     * Reprend la session gardée de [account] sans mot de passe : l'environnement du compte est appliqué AVANT que son
     * jeton ne devienne actif. Sans session gardée, rien ne change ([AccountResume.UNCHANGED]). Si son réveil échoue
     * une fois le compte actif quitté, l'environnement en cours revient et le compte quitté est réveillé
     * ([AccountResume.RETURNED]) ; s'il n'a rien à réveiller, l'appareil reste sans compte ([AccountResume.SIGNED_OUT]).
     */
    suspend fun resume(account: SavedAccount): AccountResume {
        val plan = plan(account) as? AccountSwitchPlan.Resume ?: return AccountResume.UNCHANGED
        val previous = auth.activeUserId
        if (previous == account.id) return AccountResume.RESUMED
        leaveActive()
        environment.applyServerOrigin(plan.origin)
        if (auth.activateKeptSession(account.id)) {
            savedAccounts.upsert(account.copy(lastActiveAtMillis = nowMillis(), serverOrigin = plan.origin))
            return AccountResume.RESUMED
        }
        environment.applyServerOrigin(runningOrigin)
        return if (previous != null && auth.activateKeptSession(previous)) AccountResume.RETURNED else AccountResume.SIGNED_OUT
    }

    /** Les sessions qui se reprennent sans mot de passe : gardées, et d'un serveur connu. */
    private fun keptSessions(accounts: List<SavedAccount>): Set<String> =
        auth.accountsKeepingASession(accounts.filter { it.keepsSession && it.serverOrigin != null }.map { it.id })
}

/** Ce qu'a donné « reprendre la session gardée d'un compte » ([AccountSessions.resume]). */
enum class AccountResume {
    /** Le compte touché est actif, dans son environnement. */
    RESUMED,

    /** Son réveil a échoué : le compte quitté est de nouveau actif, dans l'environnement en cours. */
    RETURNED,

    /** Son réveil a échoué et le compte quitté n'avait aucune session à réveiller : la connexion se présente. */
    SIGNED_OUT,

    /** Rien n'a changé : le compte n'avait pas de session gardée. */
    UNCHANGED,
    ;

    /** Les caches du compte quitté sont purgés : seul un nouveau processus rejoint proprement le compte actif. */
    val relaunches: Boolean get() = this == RESUMED || this == RETURNED
}
