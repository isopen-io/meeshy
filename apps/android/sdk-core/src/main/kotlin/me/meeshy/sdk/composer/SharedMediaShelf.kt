package me.meeshy.sdk.composer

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
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.cache.CachePolicy
import me.meeshy.sdk.cache.SealedDocumentStore
import me.meeshy.sdk.cache.SystemCacheClock
import me.meeshy.sdk.call.CallRecordsSeal
import me.meeshy.sdk.model.composer.SharedMediaAsk
import me.meeshy.sdk.model.composer.SharedMediaItem
import me.meeshy.sdk.session.PerAccountCache

@Serializable
internal data class SharedMediaDocument(val items: List<SharedMediaItem>, val savedAtMillis: Long)

/**
 * Ce que le serveur a déjà servi (iOS `ConversationSourceStore`) : en mémoire bornée pour les textes tapés, chiffré sur
 * l'appareil et par compte pour les familles listées — un document par lettre tapée remplirait le disque pour rien.
 */
internal class SharedMediaShelf(
    private val documents: SealedDocumentStore,
    private val clock: CacheClock = SystemCacheClock,
) {
    private val memory = object : LinkedHashMap<Pair<String, SharedMediaAsk>, SharedMediaDocument>(MEMORY, LOAD_FACTOR, true) {
        override fun removeEldestEntry(eldest: Map.Entry<Pair<String, SharedMediaAsk>, SharedMediaDocument>): Boolean = size > MEMORY
    }

    @Synchronized
    fun read(owner: String, ask: SharedMediaAsk): SharedMediaDocument? =
        memory[owner to ask] ?: if (ask.isListing) documents.read(ask.filter.name, SharedMediaDocument.serializer(), owner) else null

    @Synchronized
    fun write(owner: String, ask: SharedMediaAsk, items: List<SharedMediaItem>) {
        val document = SharedMediaDocument(items, clock.nowMillis())
        memory[owner to ask] = document
        if (ask.isListing) runCatching { documents.write(ask.filter.name, document, SharedMediaDocument.serializer(), owner) }
    }

    fun isFresh(document: SharedMediaDocument): Boolean = clock.nowMillis() - document.savedAtMillis in 0 until POLICY.freshForMillis

    @Synchronized
    fun clear() {
        memory.clear()
        documents.clear()
    }

    companion object {
        private const val MEMORY = 24
        private const val LOAD_FACTOR = 0.75f
        private const val MINUTE = 60_000L

        /** La même fenêtre que l'iPhone : deux minutes fraîche, trente jours gardée. */
        val POLICY = CachePolicy(freshForMillis = 2 * MINUTE, keepForMillis = 30 * 24 * 60 * MINUTE, maxItemCount = 8)
    }
}

/** Ce que l'onglet Meeshy garde du compte connecté : les listes servies et les fichiers déjà copiés. Rien n'en reste après lui. */
@Singleton
class ComposerFilesCache @Inject constructor(@ApplicationContext context: Context, seal: CallRecordsSeal) : PerAccountCache {
    internal val lists = SharedMediaShelf(seal.documents("composer-shared-media", "composer-shared-media", SharedMediaShelf.POLICY))
    internal val copies = ComposerCopyShelf(
        root = File(context.cacheDir, "composer-shelf"),
        pieces = SealedCopiedPieces(seal.documents("composer-copies", "composer-copies", SealedCopiedPieces.POLICY)),
    )

    override suspend fun clear() = withContext(Dispatchers.IO) {
        lists.clear()
        copies.clear()
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal abstract class ComposerFilesCacheModule {
    @Binds
    @IntoSet
    abstract fun accountCache(cache: ComposerFilesCache): PerAccountCache
}
