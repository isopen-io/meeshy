package me.meeshy.app.stories

import me.meeshy.sdk.util.resolveMediaUrl
import me.meeshy.sdk.util.resolveServedImageUrl
import androidx.compose.runtime.Immutable
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.StoryGroup
import me.meeshy.sdk.model.PostServedRing
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.UserPresence
import me.meeshy.sdk.model.postServedRing
import me.meeshy.sdk.model.profileDecorItem
import me.meeshy.sdk.story.isExpired
import me.meeshy.sdk.story.isFullyExpired

/** Le dessin de l'anneau : non lu = double épaisseur accentuée, lu = discret, aucun = pas d'anneau. */
enum class StoryRingEmphasis { Unread, Read, None }

/** Anneau d'une cellule : [equipped] = contour équipé de l'auteur, [decorRing] tel que le lit l'atome d'avatar qui le peint. */
@Immutable
data class StoryRingStyle(
    val emphasis: StoryRingEmphasis,
    val widthDp: Float,
    val equipped: PostServedRing?,
) {
    val decorRing: ServedProfileDecorItem? get() = equipped?.profileDecorItem

    companion object {
        fun resolve(liveCount: Int, hasUnviewed: Boolean, equipped: PostServedRing?): StoryRingStyle = when {
            liveCount <= 0 -> StoryRingStyle(StoryRingEmphasis.None, 0f, equipped)
            hasUnviewed -> StoryRingStyle(
                StoryRingEmphasis.Unread, StoryEntryMetrics.ringWidthAccented.value, equipped,
            )
            else -> StoryRingStyle(StoryRingEmphasis.Read, StoryEntryMetrics.ringWidthQuiet.value, equipped)
        }
    }
}

/** A single author's story ring, projected for the tray. Pure data. */
@Immutable
data class StoryRing(
    val userId: String,
    val displayName: String,
    val avatarUrl: String?,
    val accentHex: String,
    val hasUnviewed: Boolean,
    val storyCount: Int,
    val unviewedCount: Int,
    val isMine: Boolean,
    /** Story que l'anneau MONTRE : première vivante non vue, sinon première vivante (iOS `StoryRailReach`). */
    val displayedStoryId: String? = null,
    val coverUrl: String? = null,
    /**
     * Présence que la charge a SERVIE pour l'auteur ; `null` = rien servi. Le point la lit à travers
     * la carte unique (`rememberPresence`), qui la recouvre et la fait décroître : jamais figée ici.
     */
    val servedPresence: UserPresence? = null,
    val style: StoryRingStyle = StoryRingStyle.resolve(storyCount, hasUnviewed, null),
)

/**
 * The story tray, split into the viewer's own ring (rendered first, doubling as
 * the "add" affordance) and everyone else's, preserving the group ordering
 * produced by `toStoryGroups`.
 */
@Immutable
data class StoryTrayPresentation(
    val self: StoryRing?,
    val others: List<StoryRing>,
    /**
     * Mon groupe même entièrement expiré : le grand plateau le range sous « Votre story / historique », la bande
     * épinglée en fait sa première cellule (iOS `ownGroup`, qui ne filtre PAS l'expiration).
     */
    val ownHistory: StoryRing? = null,
) {
    val isEmpty: Boolean get() = self == null && others.isEmpty()
}

/**
 * MON contour vient de mon compte, comme sur iPhone (#26878) : il suit un changement aussitôt, et une story encore en envoi le
 * porte déjà. Un compte dont le décor n'est pas lu garde celui que ses stories servent.
 */
internal fun List<StoryGroup>.withOwnContour(user: MeeshyUser?): List<StoryGroup> {
    val decor = user?.profileDecor ?: return this
    return map { if (it.id == user.id) it.copy(authorRing = decor.avatarRing?.postServedRing) else it }
}

object StoryTrayBuilder {

    fun build(
        groups: List<StoryGroup>,
        currentUserId: String?,
        mediaBaseUrl: String?,
        nowMillis: Long = System.currentTimeMillis(),
        coverOf: (StoryGroup) -> String? = { it.avatarURL },
        localCoverOf: (StoryGroup) -> String? = { null },
    ): StoryTrayPresentation {
        val rings = groups
            .filterNot { it.isFullyExpired(nowMillis) }
            .map { it.toRing(currentUserId, mediaBaseUrl, nowMillis, coverOf, localCoverOf) }
        val self = rings.firstOrNull { it.isMine }
        val others = rings.filterNot { it.isMine }
        val ownHistory = self ?: groups.firstOrNull { currentUserId != null && it.id == currentUserId && it.stories.isNotEmpty() }
            ?.toRing(currentUserId, mediaBaseUrl, nowMillis, coverOf, localCoverOf)
        return StoryTrayPresentation(self = self, others = others, ownHistory = ownHistory)
    }

    private fun StoryGroup.toRing(
        currentUserId: String?,
        mediaBaseUrl: String?,
        nowMillis: Long,
        coverOf: (StoryGroup) -> String?,
        localCoverOf: (StoryGroup) -> String?,
    ): StoryRing {
        val live = stories.filterNot { it.isExpired(nowMillis) }
        val unviewed = live.count { !it.isViewed }
        return StoryRing(
            userId = id,
            displayName = username,
            // La couverture composite rendue sur CET appareil (fichier de notre cache) l'emporte ; une adresse `file:` servie par
            // le réseau, elle, reste refusée par resolveServedImageUrl.
            avatarUrl = localCoverOf(this)?.let { "file://$it" } ?: resolveServedImageUrl(coverOf(this), mediaBaseUrl),
            accentHex = avatarColor,
            hasUnviewed = unviewed > 0,
            storyCount = live.size,
            unviewedCount = unviewed,
            isMine = currentUserId != null && id == currentUserId,
            displayedStoryId = (live.firstOrNull { !it.isViewed } ?: live.firstOrNull())?.id,
            servedPresence = authorPresence,
            style = StoryRingStyle.resolve(live.size, unviewed > 0, authorRing),
        )
    }
}
