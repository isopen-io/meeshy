package me.meeshy.sdk.composer

import androidx.room.invalidationTrackerFlow
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.launch
import kotlinx.serialization.builtins.ListSerializer
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.sdk.cache.CachePolicy
import me.meeshy.sdk.cache.SealedDocumentStore
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.ConversationSeal
import me.meeshy.sdk.lock.sealOf
import timber.log.Timber

/**
 * Les copies gardées partent avec leur conversation qui se verrouille et leur message supprimé (#26286), panneau fermé compris.
 * La suppression se lit dans la base : événement reçu, rattrapage ou geste d'ici, tous y passent.
 */
@Singleton
class ComposerCopySweeper internal constructor(
    private val shelf: ComposerCopyShelf,
    private val locks: Flow<Any>,
    private val messageWrites: Flow<Any>,
    private val seal: (conversationId: String) -> ConversationSeal,
    private val deletedAmong: suspend (messageIds: List<String>) -> List<String>,
) {
    @Inject
    constructor(kept: ComposerFilesCache, locks: ConversationLockStore, database: MeeshyDatabase) : this(
        shelf = kept.copies,
        locks = flow { emitAll(locks.lockedConversationIdsFlow) },
        messageWrites = database.invalidationTrackerFlow("messages"),
        seal = locks::sealOf,
        deletedAmong = database.messageDao()::deletedAmong,
    )

    /** À lancer hors du fil principal : le premier passage ouvre le coffre et relit le carnet. */
    fun launchIn(scope: CoroutineScope) {
        scope.launch { safely { locks.collect { safely { sweepSealed() } } } }
        scope.launch {
            safely {
                messageWrites.conflate().collect {
                    safely { sweepDeleted() }
                    delay(PAUSE_MILLIS)
                }
            }
        }
    }

    private fun sweepSealed() {
        val sealed = shelf.kept().map { it.conversationId }.distinct().filterTo(mutableSetOf()) { seal(it) != ConversationSeal.OPEN }
        shelf.forget { it.conversationId in sealed }
    }

    private suspend fun sweepDeleted() {
        val deleted = shelf.kept().map { it.messageId }.distinct().chunked(CHUNK).flatMapTo(mutableSetOf()) { deletedAmong(it) }
        shelf.forget { it.messageId in deleted }
    }

    private suspend fun safely(work: suspend () -> Unit) {
        try {
            work()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            Timber.w("Copies du panneau : balayage manqué (%s)", failure.javaClass.simpleName)
        }
    }

    private companion object {
        /** Une rafale d'écritures ne balaie qu'une fois par seconde. */
        const val PAUSE_MILLIS = 1_000L

        /** Sous la borne de paramètres de SQLite. */
        const val CHUNK = 500
    }
}

/** Le carnet, chiffré sur l'appareil ; illisible ou trop vieux, il est vide et les copies s'effacent. */
internal class SealedCopiedPieces(private val documents: SealedDocumentStore) : CopiedPieces {
    override fun read(): List<CopiedPiece> = documents.read(KEY, SERIALIZER, null).orEmpty()

    override fun write(pieces: List<CopiedPiece>) =
        if (pieces.isEmpty()) documents.clear() else documents.write(KEY, pieces, SERIALIZER, null)

    companion object {
        private const val KEY = "pieces"
        private val SERIALIZER = ListSerializer(CopiedPiece.serializer())
        val POLICY = CachePolicy(freshForMillis = 0L, keepForMillis = 30L * 24 * 60 * 60 * 1_000, maxItemCount = 1)
    }
}
