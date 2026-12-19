package me.meeshy.sdk.model.profile

import me.meeshy.sdk.model.relation.RelationLevel

/**
 * « EN COMMUN » EN VALEURS (#19414, planche `Autre-Commun`) — ce que la Vitrine de l'autre montre, décidé hors de la vue ;
 * miroir de `ProfileInCommonDigest` iOS. Une partie ouverte donne son nombre et sa liste ; une partie verrouillée ne donne
 * que le cercle qui l'ouvre, jamais un nombre ni un nom ; une partie absente ne donne rien.
 */
public class InCommonDigest private constructor(
    /** La ligne de résumé : « 6 conversations · 3 communautés · 12 amis », sans zéro ni partie fermée. */
    public val figures: List<Figure>,
    public val communities: List<InCommonCommunity>,
    public val friends: List<InCommonFriend>,
    public val friendsTotal: Int,
    /** Les filtres de médias servis, dans l'ordre de la planche : un type que le serveur ne compte pas n'en a pas. */
    public val mediaFilters: List<InCommonMediaKind>,
    public val mediaTotal: Int,
    private val media: List<InCommonMedia>,
    public val locked: List<LockedPart>,
    /** Ni conversation, ni partie ouverte qui contienne quelque chose : le vide « Vous n'avez encore rien en commun ». */
    public val isNothingInCommon: Boolean,
) {
    public sealed interface Figure {
        public data class Conversations(val count: Int) : Figure

        public data class Communities(val count: Int) : Figure

        public data class Friends(val count: Int) : Figure
    }

    public enum class Part { COMMUNITIES, FRIENDS, MEDIA }

    public data class LockedPart(val part: Part, val opensAt: RelationLevel)

    /** Les médias d'un type, dans l'ordre servi. */
    public fun media(kind: InCommonMediaKind): List<InCommonMedia> = media.filter { it.kind == kind }

    /** Le filtre ouvert d'abord : le premier type servi. */
    public val defaultFilter: InCommonMediaKind? get() = mediaFilters.firstOrNull()

    /** La pile d'amis dit au plus deux prénoms, puis le reste en nombre : « Mina, Kwame et 10 autres ». */
    public val friendLead: FriendLead
        get() {
            val names = friends.take(LEAD_NAMES).map { it.firstName() }
            return FriendLead(names, (friendsTotal - names.size).coerceAtLeast(0))
        }

    public data class FriendLead(val names: List<String>, val others: Int)

    public companion object {
        private const val LEAD_NAMES = 2

        /** `null` tant qu'aucune lecture n'est arrivée : on ne prétend pas que rien n'est en commun avant de l'avoir su. */
        public fun resolve(conversations: Int, inCommon: UserInCommon?): InCommonDigest? {
            inCommon ?: return null
            val communitiesTotal = inCommon.communities?.shownTotal ?: 0
            val friendsTotal = inCommon.friends?.shownTotal ?: 0
            val counts = inCommon.media?.countsByKind.orEmpty()
            val mediaTotal = inCommon.media?.shownTotal ?: 0
            return InCommonDigest(
                figures = listOfNotNull(
                    Figure.Conversations(conversations).takeIf { conversations > 0 },
                    Figure.Communities(communitiesTotal).takeIf { communitiesTotal > 0 },
                    Figure.Friends(friendsTotal).takeIf { friendsTotal > 0 },
                ),
                communities = inCommon.communities?.shownItems.orEmpty(),
                friends = inCommon.friends?.shownItems.orEmpty(),
                friendsTotal = friendsTotal,
                mediaFilters = InCommonMediaKind.entries.filter { (counts[it] ?: 0) > 0 },
                mediaTotal = mediaTotal,
                media = inCommon.media?.shownItems.orEmpty(),
                locked = lockedParts(inCommon),
                isNothingInCommon = conversations == 0 && communitiesTotal == 0 && friendsTotal == 0 && mediaTotal == 0,
            )
        }

        private fun lockedParts(inCommon: UserInCommon): List<LockedPart> = listOf(
            Part.COMMUNITIES to inCommon.communities?.access,
            Part.FRIENDS to inCommon.friends?.access,
            Part.MEDIA to inCommon.media?.access,
        ).mapNotNull { (part, access) -> (access as? InCommonAccess.Locked)?.let { LockedPart(part, it.opensAt) } }
    }
}

private fun InCommonFriend.firstName(): String =
    if (displayName.isNullOrBlank()) username else shownName.trim().split(' ').first()
