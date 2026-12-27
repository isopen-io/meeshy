package me.meeshy.sdk.post

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import kotlinx.serialization.builtins.ListSerializer
import me.meeshy.core.database.dao.KeyedJsonCacheDao
import me.meeshy.sdk.cache.KeyedJsonCache
import me.meeshy.sdk.cache.KeyedJsonDocument
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.CommentSheetRules
import me.meeshy.sdk.model.CommentThreadBookmark
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.AccountTicket
import me.meeshy.sdk.session.PerAccountCache
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Les commentaires d'un post tels qu'ils survivent à un redémarrage — le pendant de `CacheCoordinator.comments` iOS
 * (clé `post-<id>`, plafond 500). Ce que la ligne porte (résumé de réactions, lieu, médias, traductions) voyage avec
 * elle : un `comment:reaction-*` ou `comment:media-updated` appliqué au fil se relit donc après un redémarrage.
 */
public interface CommentCacheSource {
    /** Le fil gardé et l'instant où le serveur l'a servi ; `null` à froid ou si la charge ne se lit plus (dégradé en vide). */
    public suspend fun read(postId: String): KeyedJsonDocument<List<ApiPostComment>>?

    /**
     * Garde [comments] pour le compte de [ticket] sans jamais faire attendre l'appelant. Une ligne optimiste
     * (`tmp_` / `cmid_`) n'est JAMAIS écrite et le fil est plafonné à [CommentSheetRules.PERSISTED_CAP]. Une écriture
     * qui échoue ne garde rien et ne lève jamais.
     */
    public fun keep(postId: String, comments: List<ApiPostComment>, ticket: AccountTicket?)

    /** Où reprend la lecture du fil gardé (#26661) : le curseur servi. `null` = inconnu, la première page le redonnera. */
    public suspend fun bookmark(postId: String): CommentThreadBookmark? = null

    /** Garde le repère de reprise du fil, aux mêmes conditions que [keep]. */
    public fun keepBookmark(postId: String, bookmark: CommentThreadBookmark, ticket: AccountTicket?): Unit = Unit

    public companion object {
        /** Aucun disque : le fil ne vit qu'en mémoire (tests, aperçus). */
        public val NONE: CommentCacheSource = object : CommentCacheSource {
            override suspend fun read(postId: String): KeyedJsonDocument<List<ApiPostComment>>? = null
            override fun keep(postId: String, comments: List<ApiPostComment>, ticket: AccountTicket?) = Unit
        }
    }
}

/** [CommentCacheSource] sur le cache JSON du disque (`post-comments`). La purge de session vide la table entière. */
@Singleton
public class KeyedCommentCacheSource(
    private val cache: KeyedJsonCache,
    scope: CoroutineScope,
) : CommentCacheSource, PerAccountCache {

    @Inject
    public constructor(dao: KeyedJsonCacheDao, fence: AccountFence) :
        this(KeyedJsonCache(dao, fence = fence), CoroutineScope(SupervisorJob() + Dispatchers.IO))

    private val serializer = ListSerializer(ApiPostComment.serializer())

    private val pending = Channel<suspend () -> Unit>(Channel.UNLIMITED)

    init {
        scope.launch { for (write in pending) quietly(write) }
    }

    override suspend fun read(postId: String): KeyedJsonDocument<List<ApiPostComment>>? =
        quietly { cache.get(NAMESPACE, key(postId), serializer) }

    override fun keep(postId: String, comments: List<ApiPostComment>, ticket: AccountTicket?) {
        val rows = CommentSheetRules.persistable(comments)
        pending.trySend { cache.put(NAMESPACE, key(postId), rows, serializer, ticket) }
    }

    override suspend fun bookmark(postId: String): CommentThreadBookmark? =
        quietly { cache.get(BOOKMARK_NAMESPACE, key(postId), CommentThreadBookmark.serializer()) }?.value

    override fun keepBookmark(postId: String, bookmark: CommentThreadBookmark, ticket: AccountTicket?) {
        pending.trySend { cache.put(BOOKMARK_NAMESPACE, key(postId), bookmark, CommentThreadBookmark.serializer(), ticket) }
    }

    override suspend fun clear() {
        cache.clearNamespace(NAMESPACE)
        cache.clearNamespace(BOOKMARK_NAMESPACE)
    }

    /** Le disque est un confort : ce qui ne se lit ni ne s'écrit vaut absent, l'annulation seule remonte. */
    private suspend fun <T> quietly(block: suspend () -> T): T? = try {
        block()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        null
    }

    private fun key(postId: String) = "post-$postId"

    private companion object {
        const val NAMESPACE = "post-comments"
        const val BOOKMARK_NAMESPACE = "post-comments-end"
    }
}

@Module
@InstallIn(SingletonComponent::class)
public abstract class CommentCacheModule {
    @Binds
    public abstract fun commentCache(impl: KeyedCommentCacheSource): CommentCacheSource

    @Binds
    @IntoSet
    public abstract fun commentCachePurge(impl: KeyedCommentCacheSource): PerAccountCache
}
