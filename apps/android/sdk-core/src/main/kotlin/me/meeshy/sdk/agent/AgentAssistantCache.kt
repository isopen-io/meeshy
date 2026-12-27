package me.meeshy.sdk.agent

import javax.inject.Inject
import kotlinx.coroutines.flow.first
import me.meeshy.core.common.ErrorCategory
import me.meeshy.core.common.bestEffort
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.model.agent.AgentAssistantState
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.preferences.PreferenceSnapshotStore

/**
 * Le dernier état connu de l'agent, rangé PAR COMPTE : il porte des centres d'intérêt et des sujets à éviter, que le
 * compte suivant de l'appareil n'a pas à lire. Le [PreferenceSnapshotStore] est vidé à la fin de session.
 */
class AgentAssistantCache @Inject constructor(
    private val store: PreferenceSnapshotStore,
    private val clock: CacheClock,
) {
    suspend fun read(accountId: String?): AgentAssistantState? {
        val key = keyOf(accountId) ?: return null
        val payload = bestEffort("agent cache read", ErrorCategory.CACHE) { store.observe(key).first() } ?: return null
        // Une erreur de décodage cite le texte lu, donc des sujets personnels : elle ne se journalise pas.
        return runCatching { MeeshyApi.json.decodeFromString(AgentAssistantState.serializer(), payload) }.getOrNull()
    }

    suspend fun write(accountId: String?, state: AgentAssistantState) {
        val key = keyOf(accountId) ?: return
        bestEffort("agent cache write", ErrorCategory.CACHE) {
            store.save(key, MeeshyApi.json.encodeToString(AgentAssistantState.serializer(), state), clock.nowMillis())
        }
    }

    private fun keyOf(accountId: String?): String? = accountId?.takeIf { it.isNotBlank() }?.let { "agent-assistant:$it" }
}
