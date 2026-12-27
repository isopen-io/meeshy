package me.meeshy.sdk.post

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import me.meeshy.sdk.model.analytics.ContentSurface
import me.meeshy.sdk.model.analytics.ImpressionSource
import me.meeshy.sdk.model.analytics.SocialEvent
import me.meeshy.sdk.model.analytics.StampedSocialEvent
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult

/**
 * Groupe les impressions d'une surface en petits lots et les envoie par `POST /social/events`
 * ([deliver], la porte unique de la télémétrie de lecture) — port du `ImpressionBatcher` iOS.
 * Une impression compte par APPARITION : [record] n'écarte jamais une répétition. Le groupement, le rejeu et les refus
 * définitifs sont ceux de [SocialEventBatcher].
 *
 * Une instance par surface, possédée par son ViewModel. [scope] a son PROPRE `SupervisorJob`, pas
 * `viewModelScope` : le [flushNowAsync] de `onCleared()` courrait sinon contre sa propre annulation.
 * La file vit en mémoire : l'hôte la vide quand sa surface sort de l'écran ou passe en arrière-plan.
 */
class ImpressionBatcher(
    private val source: ImpressionSource,
    private val surface: ContentSurface?,
    deliver: suspend (List<StampedSocialEvent>) -> NetworkResult<*>,
    scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
    windowMillis: Long = SocialEventBatcher.WINDOW_MILLIS,
    nowMillis: () -> Long = System::currentTimeMillis,
) {
    private val events = SocialEventBatcher(deliver, scope, windowMillis, nowMillis = nowMillis)

    /** [postId] vient d'apparaître à l'écran. */
    fun record(postId: String) {
        if (postId.isEmpty()) return
        events.record(SocialEvent.Impression(postId = postId, source = source.wire, surface = surface))
    }

    /** Envoie aussitôt ce qui attend — à appeler quand la surface disparaît. */
    suspend fun flushNow() = events.flushNow()

    /** [flushNow] sans attente, pour les sites non suspendus comme `ViewModel.onCleared()`. */
    fun flushNowAsync() = events.flushNowAsync()

    companion object {
        /** Le plafond d'un lot de `POST /social/events`. */
        const val SOCIAL_EVENTS_CAP = SocialEventBatcher.SOCIAL_EVENTS_CAP

        /** Une longue panne ne fait pas enfler la file au-delà : les plus anciennes partent. */
        const val PENDING_CAP = SocialEventBatcher.PENDING_CAP

        fun isPermanentRejection(error: ApiError): Boolean = SocialEventBatcher.isPermanentRejection(error)
    }
}
