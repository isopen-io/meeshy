package me.meeshy.sdk.translation

import kotlinx.coroutines.flow.first
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.preferences.PreferenceSnapshotStore
import javax.inject.Inject

/**
 * **« Toujours traduire cette conversation » ne se propose qu'une fois par conversation** (#26427), pour chaque compte de
 * l'appareil. Seules les conversations où l'offre a paru sont écrites, et la liste est bornée. Jumeau iOS du même nom.
 */
class ConversationTranslationOfferMemory @Inject constructor(
    private val store: PreferenceSnapshotStore,
    private val clock: CacheClock,
) {
    suspend fun wasShown(conversationId: String, accountId: String): Boolean = conversationId in shown(accountId)

    suspend fun remember(conversationId: String, accountId: String) {
        val next = (listOf(conversationId) + shown(accountId).filter { it != conversationId }).take(CAPACITY)
        store.save(key(accountId), MeeshyApi.json.encodeToString(IDS, next), clock.nowMillis())
    }

    /** Une mémoire illisible est vide : l'offre reparaît une fois, jamais une erreur. */
    private suspend fun shown(accountId: String): List<String> =
        store.observe(key(accountId)).first()
            ?.let { raw -> runCatching { MeeshyApi.json.decodeFromString(IDS, raw) }.getOrNull() }.orEmpty()

    internal companion object {
        const val CAPACITY = 1_000
        private val IDS = ListSerializer(String.serializer())
        private fun key(accountId: String) = "translation-offer:shown:$accountId"
    }
}
