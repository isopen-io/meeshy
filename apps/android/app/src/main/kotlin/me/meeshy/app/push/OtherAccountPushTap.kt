package me.meeshy.app.push

import android.content.Context
import dagger.hilt.android.qualifiers.ApplicationContext
import me.meeshy.sdk.auth.AccountResume
import me.meeshy.sdk.auth.AccountSessions
import me.meeshy.sdk.auth.AuthRepository
import me.meeshy.sdk.auth.LoginHandoffs
import me.meeshy.sdk.auth.SavedAccountsStore
import me.meeshy.sdk.auth.relaunchOnPersistedServer
import me.meeshy.sdk.model.auth.LoginAccountIntent
import me.meeshy.sdk.model.auth.SavedAccount
import me.meeshy.sdk.model.auth.SavedAccounts
import me.meeshy.sdk.model.push.PendingAccountTap
import me.meeshy.sdk.model.push.PushAccountRoute
import me.meeshy.sdk.socket.RealtimeSessionCoordinator
import javax.inject.Inject
import javax.inject.Singleton

/** Le chemin de « Changer de compte » (#21245), vu du toucher d'une bannière. */
interface AccountSwitchPort {
    /** Reprend la session gardée du compte, sans mot de passe, dans son environnement. */
    suspend fun resume(account: SavedAccount): AccountResume

    /** Quitte le compte actif (gardé s'il garde sa session) pour la connexion pré-remplie de [account]. */
    suspend fun leaveForSignIn(account: SavedAccount)
}

/** Ce que la relance trouve en attente : la destination à ouvrir sous le compte repris, ou la connexion à pré-remplir. */
sealed interface PendingTapAdoption {
    data object None : PendingTapAdoption
    data class Open(val data: Map<String, String>) : PendingTapAdoption
    data class SignIn(val accountId: String) : PendingTapAdoption
}

/**
 * Le toucher de la bannière d'un AUTRE compte enregistré (#21303, jumelle d'iOS `PushTapAccountSwitch`, #21300) :
 *  - compte qui GARDE sa session ⇒ la même reprise que « Changer de compte » ; la destination n'est retenue qu'APRÈS la
 *    bascule réussie, puis l'app se relance (ADR-034) et l'ouvre sous ce compte ([adoptPending]) ; bascule ratée ⇒ rien ;
 *  - compte enregistré sans session ⇒ sa connexion, pré-remplie, y compris à travers la relance ;
 *  - compte inconnu, ou le compte actif ⇒ rien ici (le chemin d'avant).
 * La session active ne consomme jamais ce toucher : il n'est pas le sien.
 */
@Singleton
class OtherAccountPushTap(
    private val savedAccounts: SavedAccountsStore,
    private val activeUserId: () -> String?,
    private val keepsSession: (SavedAccount) -> Boolean,
    private val switcher: AccountSwitchPort,
    private val pending: PendingAccountTapStore,
    private val relaunch: () -> Unit,
    private val nowMillis: () -> Long,
) {
    @Inject
    constructor(
        @ApplicationContext context: Context,
        savedAccounts: SavedAccountsStore,
        auth: AuthRepository,
        sessions: AccountSessions,
        switcher: AccountSwitchPort,
        pending: PendingAccountTapStore,
    ) : this(
        savedAccounts = savedAccounts,
        activeUserId = { auth.activeUserId },
        keepsSession = { !sessions.plan(it).asksPassword },
        switcher = switcher,
        pending = pending,
        relaunch = { relaunchOnPersistedServer(context) },
        nowMillis = System::currentTimeMillis,
    )

    fun route(recipientUserId: String?): PushAccountRoute {
        val accounts = savedAccounts.accounts.value
        return PushAccountRoute.resolve(
            recipientUserId = recipientUserId,
            activeUserId = activeUserId(),
            savedAccountIds = accounts.map { it.id },
            keepsSession = { id -> SavedAccounts.find(accounts, id)?.let(keepsSession) == true },
        )
    }

    suspend fun open(route: PushAccountRoute, data: Map<String, String>) {
        when (route) {
            is PushAccountRoute.Kept -> account(route.accountId)?.let { switchTo(it, data) }
            is PushAccountRoute.SignedOut -> account(route.accountId)?.let { signInTo(it) }
            PushAccountRoute.Active, PushAccountRoute.Unknown -> Unit
        }
    }

    /** Au démarrage : l'attente laissée par une bascule, lue une fois, et seulement sous le compte qu'elle nomme. */
    fun adoptPending(): PendingTapAdoption {
        val held = pending.take() ?: return PendingTapAdoption.None
        val active = activeUserId()
        val now = nowMillis()
        held.replayFor(active, now)?.let { return PendingTapAdoption.Open(it) }
        held.signInAccountFor(active, now)?.let { return PendingTapAdoption.SignIn(it) }
        return PendingTapAdoption.None
    }

    private suspend fun switchTo(account: SavedAccount, data: Map<String, String>) {
        val outcome = switcher.resume(account)
        if (outcome == AccountResume.RESUMED) pending.save(PendingAccountTap.opening(account.id, data, nowMillis()))
        if (outcome.relaunches || outcome == AccountResume.SIGNED_OUT) relaunch()
    }

    private suspend fun signInTo(account: SavedAccount) {
        pending.save(PendingAccountTap.signingIn(account.id, nowMillis()))
        switcher.leaveForSignIn(account)
        relaunch()
    }

    private fun account(id: String): SavedAccount? = SavedAccounts.find(savedAccounts.accounts.value, id)
}

/** Le chemin réel : celui de `AccountSwitcherViewModel` (« Changer de compte »), temps réel coupé avant la relance. */
class LiveAccountSwitch @Inject constructor(
    private val sessions: AccountSessions,
    private val handoffs: LoginHandoffs,
    private val realtime: RealtimeSessionCoordinator,
) : AccountSwitchPort {
    override suspend fun resume(account: SavedAccount): AccountResume {
        val outcome = sessions.resume(account)
        if (outcome != AccountResume.UNCHANGED) realtime.onAuthenticatedChanged(false)
        return outcome
    }

    override suspend fun leaveForSignIn(account: SavedAccount) {
        handoffs.account.hold(LoginAccountIntent.Account(account.id))
        sessions.leaveActive()
        realtime.onAuthenticatedChanged(false)
        sessions.adoptEnvironment(account)
    }
}
