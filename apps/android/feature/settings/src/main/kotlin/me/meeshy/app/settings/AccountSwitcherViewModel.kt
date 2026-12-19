package me.meeshy.app.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import me.meeshy.sdk.auth.AccountResume
import me.meeshy.sdk.auth.AccountSessions
import me.meeshy.sdk.auth.AuthRepository
import me.meeshy.sdk.auth.LoginHandoffs
import me.meeshy.sdk.auth.SavedAccountsStore
import me.meeshy.sdk.model.auth.AccountRowState
import me.meeshy.sdk.model.auth.AccountSessionBook
import me.meeshy.sdk.model.auth.AccountSwitchPlan
import me.meeshy.sdk.model.auth.LoginAccountIntent
import me.meeshy.sdk.model.auth.SavedAccount
import me.meeshy.sdk.socket.RealtimeSessionCoordinator
import javax.inject.Inject

/** Une rangée de « Changer de compte » : le compte, et l'état de sa session (actuel, connecté, déconnecté). */
data class AccountSwitcherRow(val account: SavedAccount, val state: AccountRowState)

sealed interface AccountSwitcherEffect {
    /** Le compte repris (ou son environnement) est posé : l'app se relance sur son serveur. */
    data object Relaunch : AccountSwitcherEffect

    /** Le compte actuel est quitté, sa session gardée : la connexion s'ouvre sur l'intention remise. */
    data object OpenSignIn : AccountSwitcherEffect
}

/**
 * « Changer de compte » (iOS `AccountSwitcherSheet`, #8286, #21245) : passer à un compte gardé ne demande aucun mot de
 * passe, quel que soit son environnement — l'environnement du compte s'applique d'abord, puis sa session reprend. Un
 * compte déconnecté, ou un compte à ajouter, mène à la connexion ; le compte actuel reste gardé.
 */
@HiltViewModel
class AccountSwitcherViewModel @Inject constructor(
    private val sessions: AccountSessions,
    private val savedAccounts: SavedAccountsStore,
    private val authRepository: AuthRepository,
    private val handoffs: LoginHandoffs,
    private val realtime: RealtimeSessionCoordinator,
) : ViewModel() {

    val rows: StateFlow<List<AccountSwitcherRow>> = savedAccounts.accounts
        .map(::rowsOf)
        .stateIn(viewModelScope, SharingStarted.Eagerly, rowsOf(savedAccounts.accounts.value))

    private val _effects = Channel<AccountSwitcherEffect>(Channel.BUFFERED)
    val effects: Flow<AccountSwitcherEffect> = _effects.receiveAsFlow()

    private var busy = false

    fun choose(account: SavedAccount) {
        if (busy || account.id == authRepository.activeUserId) return
        busy = true
        viewModelScope.launch {
            when (sessions.plan(account)) {
                is AccountSwitchPlan.Resume -> resume(account)
                is AccountSwitchPlan.Password -> signInTo(account)
            }
        }
    }

    fun addAccount() {
        if (busy) return
        busy = true
        handoffs.account.hold(LoginAccountIntent.AddAccount)
        viewModelScope.launch {
            leaveActive()
            _effects.send(AccountSwitcherEffect.OpenSignIn)
        }
    }

    /**
     * Reprise réussie, ou réveil manqué qui rend la main au compte quitté : l'app se relance sur le compte actif. Réveil
     * manqué sans compte à réveiller : la connexion se présente. Sans session gardée, rien n'a bougé.
     */
    private suspend fun resume(account: SavedAccount) {
        val outcome = sessions.resume(account)
        if (outcome == AccountResume.UNCHANGED) {
            busy = false
            return
        }
        realtime.onAuthenticatedChanged(false)
        _effects.send(if (outcome.relaunches) AccountSwitcherEffect.Relaunch else AccountSwitcherEffect.OpenSignIn)
    }

    private suspend fun signInTo(account: SavedAccount) {
        handoffs.account.hold(LoginAccountIntent.Account(account.id))
        leaveActive()
        val effect = if (sessions.adoptEnvironment(account)) AccountSwitcherEffect.Relaunch else AccountSwitcherEffect.OpenSignIn
        _effects.send(effect)
    }

    private suspend fun leaveActive() {
        sessions.leaveActive()
        realtime.onAuthenticatedChanged(false)
    }

    private fun rowsOf(accounts: List<SavedAccount>): List<AccountSwitcherRow> {
        val active = authRepository.activeUserId
        val book = AccountSessionBook.of(accounts, active)
        val kept = authRepository.accountsKeepingASession(accounts.filter { it.keepsSession && it.serverOrigin != null }.map { it.id })
        return accounts.map { AccountSwitcherRow(it, book.rowState(it.id, kept)) }
    }
}
