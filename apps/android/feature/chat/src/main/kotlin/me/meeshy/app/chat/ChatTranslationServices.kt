package me.meeshy.app.chat

import javax.inject.Inject
import me.meeshy.sdk.conversation.ConversationPreferenceActions
import me.meeshy.sdk.conversation.MessageTranslationsFetcher
import me.meeshy.sdk.conversation.PreferenceWrite
import me.meeshy.sdk.model.conversationoptions.ConversationTranslationChoice
import me.meeshy.sdk.model.translation.DeviceTranslationPair
import me.meeshy.sdk.translation.ConversationTranslationOfferMemory
import me.meeshy.sdk.translation.DeviceTranslator
import me.meeshy.sdk.translation.TranslationRequestCenter
import me.meeshy.sdk.translation.device.DeviceTranslationAvailability
import me.meeshy.sdk.translation.device.DeviceTranslationEngine

/** Ce dont un fil a besoin pour traduire : les demandes du compte, l'appareil, et la lecture des versions déjà prêtes. */
class ChatTranslationServices @Inject constructor(
    val requests: TranslationRequestCenter,
    private val engine: DeviceTranslationEngine,
    private val device: DeviceTranslator,
    private val fetcher: MessageTranslationsFetcher,
    private val preferences: ConversationPreferenceActions,
    val offerMemory: ConversationTranslationOfferMemory,
) {
    suspend fun translateOnDevice(text: String, source: String, target: String): String? = device.translate(text, source, target)

    /** Les langues de [targets] que l'appareil traduit tout de suite depuis [source]. */
    suspend fun readyTargets(source: String, targets: Collection<String>): Set<String> = targets.filterTo(LinkedHashSet()) { target ->
        target != source && engine.availability(DeviceTranslationPair(source, target)) == DeviceTranslationAvailability.READY
    }

    /** Le réglage de la conversation, montré tout de suite et envoyé par la file ; `false` : il n'a pas pu s'écrire. */
    suspend fun writeDisplay(conversationId: String, choice: ConversationTranslationChoice): Boolean =
        preferences.setTranslationDisplay(conversationId, choice) !is PreferenceWrite.Failed

    suspend fun fetchTranslations(messageId: String) {
        fetcher.fetch(messageId)
    }
}
