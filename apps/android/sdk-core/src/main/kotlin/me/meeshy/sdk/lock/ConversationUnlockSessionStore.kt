package me.meeshy.sdk.lock

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.update
import me.meeshy.sdk.model.lock.ConversationUnlockSession
import me.meeshy.sdk.session.PerAccountCache

/**
 * Detenteur singleton de [ConversationUnlockSession] : les conversations verrouillees dont le code
 * a ete accepte pendant la session. Memoire seulement ; efface a la deconnexion (PerAccountCache).
 *
 * Un code accepté sous un compte n'ouvre rien sous un autre (#20764) : chaque ouverture est au compte ouvert ce jour-là.
 */
@Singleton
class ConversationUnlockSessionStore @Inject constructor(private val account: OpenAccount) : PerAccountCache {
    constructor() : this(InMemoryOpenAccount())

    private val state = MutableStateFlow<Map<String?, ConversationUnlockSession>>(emptyMap())
    private val current: ConversationUnlockSession get() = state.value.of(account.id)

    val session: StateFlow<ConversationUnlockSession> = FollowedState(
        now = ::current,
        changes = combine(state, account.ids) { _, _ -> current }.distinctUntilChanged(),
    )

    internal val accountId: String? get() = account.id

    fun admits(conversationId: String, isLocked: Boolean): Boolean = current.admits(conversationId, isLocked)

    fun unlock(conversationId: String) = change(account.id) { it.unlock(conversationId) }

    fun revoke(conversationId: String) = revoke(account.id, conversationId)

    internal fun revoke(accountId: String?, conversationId: String) = change(accountId) { it.revoke(conversationId) }

    override suspend fun clear() {
        state.value = emptyMap()
    }

    private fun change(accountId: String?, step: (ConversationUnlockSession) -> ConversationUnlockSession) =
        state.update { it + (accountId to step(it.of(accountId))) }

    private fun Map<String?, ConversationUnlockSession>.of(accountId: String?) = this[accountId] ?: NOTHING_OPENED

    private companion object {
        val NOTHING_OPENED = ConversationUnlockSession()
    }
}
