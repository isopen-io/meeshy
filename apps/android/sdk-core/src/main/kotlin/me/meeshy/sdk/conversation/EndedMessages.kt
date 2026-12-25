package me.meeshy.sdk.conversation

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.dao.MessageDao
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.chat.StarredMessagesStore
import me.meeshy.sdk.mediahub.ConversationMediaHubIndex
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.QuotePropagation
import me.meeshy.sdk.model.lifetime.MessageLifetimeDeadline
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.AccountTicket

/** Un message parti de cet appareil au bout de sa durée de vie. */
data class EndedMessage(val messageId: String, val conversationId: String)

/**
 * CE QUI PART QUAND UN MESSAGE EST AU BOUT DE SA DURÉE DE VIE (#26334), hors ligne compris : sa citation dans les réponses,
 * qui restent, l'aperçu de la liste, qui reprend le message d'avant, sa ligne et ses lignes filles (avec elles la recherche
 * locale et les épinglés), sa place dans la galerie et parmi les favoris. Ce qui vit hors d'ici, notification affichée et
 * lecture en cours, suit [left].
 *
 * Le clair d'un message chiffré reste au coffre, comme pour une expiration annoncée (#24341) : la durée vient de la
 * passerelle, et une échéance fabriquée ne doit pas détruire la seule copie d'un texte.
 */
@Singleton
class EndedMessages internal constructor(
    private val messageDao: MessageDao,
    private val updater: CachedMessageUpdater,
    private val patcher: ConversationLivePatcher,
    private val stars: StarredMessagesStore,
    private val clock: CacheClock,
    private val mediaIndex: ConversationMediaHubIndex? = null,
) {
    @Inject
    constructor(
        database: MeeshyDatabase,
        messageDao: MessageDao,
        fence: AccountFence,
        patcher: ConversationLivePatcher,
        stars: StarredMessagesStore,
        clock: CacheClock,
        mediaIndex: ConversationMediaHubIndex,
    ) : this(messageDao, CachedMessageUpdater(database, messageDao, fence), patcher, stars, clock, mediaIndex)

    private val departures = MutableSharedFlow<EndedMessage>(replay = DEPARTURES_KEPT)

    /** Chaque message que cet appareil vient de retirer ; les derniers se rejouent à qui s'abonne après le balayage du démarrage. */
    val left: SharedFlow<EndedMessage> = departures.asSharedFlow()

    /** Retire tout message dont la durée de vie est passée à [nowMillis], toutes conversations confondues. */
    suspend fun sweep(nowMillis: Long = clock.nowMillis()) {
        val ticket = updater.ticket()
        messageDao.expiredBefore(nowMillis)
            .mapNotNull { row ->
                runCatching { MeeshyApi.json.decodeFromString<ApiMessage>(row.payload) }.getOrNull()
                    ?.takeIf { MessageLifetimeDeadline.hasEnded(it, row.expiresAt, nowMillis) }
            }
            .groupBy { it.conversationId }
            .forEach { (conversationId, messages) -> remove(ticket, conversationId, messages, nowMillis) }
    }

    /**
     * La passerelle annonce [messageId] expiré dans [conversationId] : aucune réponse ne le cite plus, même quand il n'est pas
     * en cache. `false` : rien d'autre à retirer ici, il n'y est pas ou c'est sa flamme qui s'achève.
     */
    suspend fun leave(messageId: String, conversationId: String): Boolean {
        val now = clock.nowMillis()
        val ticket = updater.ticket()
        val message = updater.find(messageId)
        if (message == null || !MessageLifetimeDeadline.endsWhenAnnounced(message, now)) {
            withdrawQuotes(ticket, conversationId, listOfNotNull(messageId, message?.clientMessageId))
            return false
        }
        remove(ticket, message.conversationId, listOf(message), now)
        return true
    }

    private suspend fun withdrawQuotes(ticket: AccountTicket?, conversationId: String, named: List<String>) =
        updater.updateCiting(ticket, conversationId, named) { reply -> QuotePropagation.withoutQuote(reply, named) }

    private suspend fun remove(ticket: AccountTicket?, conversationId: String, messages: List<ApiMessage>, nowMillis: Long) {
        val ids: Set<String> = messages.mapTo(LinkedHashSet()) { it.id }
        withdrawQuotes(ticket, conversationId, messages.flatMap { listOfNotNull(it.id, it.clientMessageId) })
        val replaced = updater.commit(ticket) { patcher.applyEnded(conversationId, ids, nowMillis) } ?: return
        updater.purge(ticket, ids)
        ids.forEach { id ->
            mediaIndex?.forgetMessage(conversationId, id, ticket)
            stars.unstar(id)
            departures.emit(EndedMessage(id, conversationId))
        }
        if (!replaced) patcher.refillPreview(conversationId)
    }

    private companion object {
        const val DEPARTURES_KEPT = 64
    }
}
