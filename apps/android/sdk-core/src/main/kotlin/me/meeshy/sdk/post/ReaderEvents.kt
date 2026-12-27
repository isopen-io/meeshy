package me.meeshy.sdk.post

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import me.meeshy.sdk.model.ObjectIdGuard
import me.meeshy.sdk.model.analytics.ContentSurface
import me.meeshy.sdk.model.analytics.ImpressionSource
import me.meeshy.sdk.model.analytics.SocialEvent
import me.meeshy.sdk.model.analytics.StampedSocialEvent
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.session.SessionRepository

/**
 * Les vues et les temps de lecture d'un post, d'une humeur, d'un réel ou d'une story, avec les impressions des slides
 * (#26654) : UNE file pour toute l'app, au lieu d'une requête `POST /posts/:id/view` par contenu.
 *
 * Une vue n'attend que [VIEW_WITHIN_MILLIS] : la passerelle dit « vu » à l'auteur et marque lues les notifications du
 * contenu à la première. Le temps de lecture d'un contenu DÉJÀ vu ne change rien de visible : il attend le lot suivant.
 *
 * Un identifiant local (publication encore en file) ne part jamais : il ferait refuser tout le lot.
 */
@Singleton
class ReaderEvents internal constructor(
    deliver: suspend (List<StampedSocialEvent>) -> NetworkResult<*>,
    owner: () -> String?,
    scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
    nowMillis: () -> Long = System::currentTimeMillis,
) {
    @Inject
    constructor(engagement: FeedEngagementRepository, session: SessionRepository) : this(
        deliver = engagement::deliver,
        owner = { session.currentUserId },
    )

    private val events = SocialEventBatcher(deliver, scope, owner = owner, nowMillis = nowMillis)
    private val viewed = RecentIds(VIEWED_CAP)

    /** [postId] vient d'être vu, [durationMs] millisecondes si le temps de lecture est mesuré. */
    fun view(
        postId: String,
        durationMs: Int? = null,
        surface: ContentSurface? = null,
        onUndelivered: (suspend (ApiError) -> Unit)? = null,
    ) {
        if (!ObjectIdGuard.isValid(postId)) return
        val first = viewed.add(postId)
        val within = if (first || durationMs == null) VIEW_WITHIN_MILLIS else SocialEventBatcher.WINDOW_MILLIS
        events.record(SocialEvent.View(postId, durationMs, surface), within, onUndelivered)
    }

    /** Une apparition de plus de [postId] sur [surface] : chaque visionnage compte. */
    fun impression(postId: String, source: ImpressionSource, surface: ContentSurface) {
        if (!ObjectIdGuard.isValid(postId)) return
        events.record(SocialEvent.Impression(postId = postId, source = source.wire, surface = surface))
    }

    /** L'app passe en arrière-plan : rien ne reste en mémoire seule. */
    fun flush() = events.flushNowAsync()

    companion object {
        /** Ce qu'une vue attend au plus, pour partir avec ses voisines. */
        const val VIEW_WITHIN_MILLIS = 2_000L

        private const val VIEWED_CAP = 500
    }
}

/** Les derniers identifiants rencontrés, bornés. */
internal class RecentIds(private val cap: Int) {
    private val ids = LinkedHashSet<String>()

    /** `true` si [id] n'y était pas. */
    @Synchronized
    fun add(id: String): Boolean {
        val added = ids.add(id)
        if (ids.size > cap) ids.remove(ids.first())
        return added
    }
}
