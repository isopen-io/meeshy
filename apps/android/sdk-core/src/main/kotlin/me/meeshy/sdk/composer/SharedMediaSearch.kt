package me.meeshy.sdk.composer

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import me.meeshy.sdk.lock.ConversationSeal
import me.meeshy.sdk.model.composer.SharedMediaAsk
import me.meeshy.sdk.model.composer.SharedMediaItem
import me.meeshy.sdk.model.composer.SharedMediaPage
import me.meeshy.sdk.model.composer.ShareableFile
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.PagedResult

/** Les médias, sons et documents de toutes mes conversations, cherchés par le serveur, cache d'abord (iOS `ConversationSourceModel`). */
interface SharedMediaSearching {
    /** Ce qui a déjà été servi pour [ask], lu sur l'appareil ; `null` : rien de gardé. */
    suspend fun kept(ask: SharedMediaAsk): KeptSharedMedia?

    suspend fun search(ask: SharedMediaAsk): SharedMediaAnswer
}

data class KeptSharedMedia(val files: List<ShareableFile>, val isFresh: Boolean)

sealed interface SharedMediaAnswer {
    data class Served(val files: List<ShareableFile>) : SharedMediaAnswer

    data object Offline : SharedMediaAnswer

    data object Failed : SharedMediaAnswer
}

/**
 * Le serveur ne connaît ni le verrou de l'appareil, ni ce que l'appareil sait d'un message supprimé ou protégé : chaque page
 * passe ici les mêmes gardes que les fichiers de l'appareil, et la suivante se demande tant que la liste n'est pas pleine — une
 * conversation verrouillée ne vide pas la puce (#26286). Ce qui est gardé repasse les gardes à chaque lecture.
 */
internal class SharedMediaSearch(
    private val fetch: suspend (ask: SharedMediaAsk, cursor: String?) -> NetworkResult<PagedResult<SharedMediaPage>>,
    private val shelf: SharedMediaShelf,
    private val owner: () -> String?,
    private val seal: (conversationId: String) -> ConversationSeal,
    /** Parmi ces messages, ceux dont l'appareil sait que rien ne sort. */
    private val withheld: suspend (messageIds: List<String>) -> Set<String>,
    private val lists: (ShareableFile) -> Boolean,
    private val io: CoroutineDispatcher = Dispatchers.IO,
) : SharedMediaSearching {

    override suspend fun kept(ask: SharedMediaAsk): KeptSharedMedia? = withContext(io) {
        val account = owner() ?: return@withContext null
        val document = shelf.read(account, ask) ?: return@withContext null
        KeptSharedMedia(admitted(document.items).map { it.second }, shelf.isFresh(document))
    }

    override suspend fun search(ask: SharedMediaAsk): SharedMediaAnswer = withContext(io) {
        val account = owner() ?: return@withContext SharedMediaAnswer.Failed
        var pieces = emptyList<Pair<SharedMediaItem, ShareableFile>>()
        var cursor: String? = null
        repeat(MAX_PAGES) {
            when (val read = fetch(ask, cursor)) {
                is NetworkResult.Failure -> return@withContext when {
                    pieces.isNotEmpty() -> SharedMediaAnswer.Served(pieces.map { it.second })
                    read.error.code == NETWORK_DOWN -> SharedMediaAnswer.Offline
                    else -> SharedMediaAnswer.Failed
                }
                is NetworkResult.Success -> {
                    pieces = (pieces + admitted(read.data.data.attachments)).distinctBy { it.first.id }.take(LIMIT)
                    cursor = read.data.nextCursor?.takeIf { read.data.pagination?.hasMore == true }
                }
            }
            if (pieces.size == LIMIT || cursor == null) {
                if (owner() == account) shelf.write(account, ask, pieces.map { it.first })
                return@withContext SharedMediaAnswer.Served(pieces.map { it.second })
            }
        }
        // Dix pages écartées et il en reste : « rien » serait faux, la page propose de réessayer.
        if (pieces.isEmpty()) SharedMediaAnswer.Failed else SharedMediaAnswer.Served(pieces.map { it.second })
    }

    /** Des verrous qui ne se lisent pas encore font attendre : jamais une liste courte, jamais « rien ». */
    private suspend fun admitted(items: List<SharedMediaItem>): List<Pair<SharedMediaItem, ShareableFile>> {
        val listed = items.mapNotNull { item -> item.asShareableFile()?.takeIf(lists)?.let { item to it } }
        val conversations = listed.map { it.second.conversationId }.distinct()
        var seals = conversations.associateWith(seal)
        while (ConversationSeal.UNKNOWN in seals.values) {
            delay(RETRY_MILLIS)
            seals = conversations.associateWith(seal)
        }
        val open = listed.filter { seals[it.second.conversationId] == ConversationSeal.OPEN }
        val hidden = withheld(open.mapNotNull { it.first.messageId })
        return open.filterNot { it.first.messageId in hidden }
    }

    companion object {
        const val LIMIT = 50
        const val MAX_PAGES = 10
        private const val RETRY_MILLIS = 1_000L
        private const val NETWORK_DOWN = "NETWORK"
    }
}
