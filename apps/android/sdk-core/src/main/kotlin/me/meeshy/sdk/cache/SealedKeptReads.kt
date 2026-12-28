package me.meeshy.sdk.cache

import android.content.Context
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import java.io.File
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import me.meeshy.core.crypto.primitives.StreamingSeal
import me.meeshy.sdk.net.KeptBody
import me.meeshy.sdk.net.KeptReadShelf
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.AccountTicket
import me.meeshy.sdk.session.PerAccountCache
import timber.log.Timber

@Serializable
private class KeptReadDocument(val etag: String, val type: String?, val body: String, val pageId: String? = null)

/**
 * Les lectures gardées d'un lancement à l'autre (#26655) : un fichier SCELLÉ par lecture ([SealedDocumentStore]), hors des
 * sauvegardes, lié au compte et à son adresse. Borné à [POLICY] ; vidé à la déconnexion et au changement de compte. Une
 * écriture appartient au compte sous lequel sa requête est partie : elle ne se pose jamais après sa fermeture.
 */
@Singleton
class SealedKeptReads internal constructor(
    private val documents: SealedDocumentStore,
    private val fence: AccountFence,
    private val writes: CoroutineScope,
) : KeptReadShelf, PerAccountCache {

    @Inject
    constructor(@ApplicationContext context: Context, fence: AccountFence) : this(
        SealedDocumentStore(File(context.noBackupFilesDir, "kept-reads"), "meeshy.kept-read.v1", POLICY, { sealOf(context) }),
        fence,
        CoroutineScope(SupervisorJob() + Dispatchers.IO),
    )

    override fun reader(): KeptReadShelf.Reader? = fence.ticket().let { ticket -> ticket.ownerId?.let { Shelf(ticket, it) } }

    override suspend fun clear() = withContext(Dispatchers.IO) { documents.clear() }

    private inner class Shelf(private val ticket: AccountTicket, private val owner: String) : KeptReadShelf.Reader {

        override fun load(key: String): KeptBody? {
            val kept = documents.read(key, KeptReadDocument.serializer(), owner)
            if (kept == null) documents.remove(key)
            return kept?.let { KeptBody(it.etag, it.type, it.body.toByteArray(Charsets.UTF_8), it.pageId) }
        }

        override fun save(key: String, body: KeptBody) = later {
            val document = KeptReadDocument(body.etag, body.type, body.bytes.toString(Charsets.UTF_8), body.pageId)
            documents.write(key, document, KeptReadDocument.serializer(), owner)
        }

        override fun drop(key: String) = later { documents.remove(key) }

        private fun later(write: () -> Unit) {
            writes.launch {
                try {
                    fence.commit(ticket) { write() }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    Timber.w(failure, "Kept read not stored")
                }
            }
        }
    }

    internal companion object {
        private const val DAY = 24 * 60 * 60 * 1_000L

        /** Trois jours, vingt-quatre lectures : la première page du fil, les posts et les paquets rouverts dernièrement. */
        val POLICY = CachePolicy(freshForMillis = 0, keepForMillis = 3 * DAY, maxItemCount = 24)

        /** Sans Keystore utilisable, une clé en mémoire : les lectures se perdent avec le processus, jamais en clair. */
        private fun sealOf(context: Context): StreamingSeal = runCatching {
            StreamingSeal.androidKeystore(context, "kept_reads_keyset", "meeshy_kept_reads_keys", "meeshy_kept_reads_master")
        }.getOrElse { failure ->
            Timber.w(failure, "Kept reads: Keystore unusable, they will not survive the process")
            StreamingSeal.ephemeral()
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface SealedKeptReadsModule {
    @Binds
    fun shelf(reads: SealedKeptReads): KeptReadShelf

    @Binds
    @IntoSet
    fun perAccount(reads: SealedKeptReads): PerAccountCache
}
