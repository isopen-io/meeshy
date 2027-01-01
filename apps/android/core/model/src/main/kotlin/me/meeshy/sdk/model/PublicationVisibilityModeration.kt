package me.meeshy.sdk.model

/**
 * « Visibilité… » (#26974) : MODERATOR, ADMIN et BIGBOSS ramènent la publication d'un autre à un niveau précis. Ne décide
 * que de ce qu'on MONTRE : la passerelle reste l'autorité, et refuse tout élargissement.
 */
object PublicationVisibilityModeration {
    private val narrowerThanCircle = listOf(StoryVisibility.CLOSE, StoryVisibility.BLOOD, StoryVisibility.PRIVATE)

    private val offeredFrom: Map<StoryVisibility, List<StoryVisibility>> = mapOf(
        StoryVisibility.PUBLIC to listOf(
            StoryVisibility.ACQUAINTANCES,
            StoryVisibility.FRIENDS,
            StoryVisibility.CLOSE,
            StoryVisibility.BLOOD,
            StoryVisibility.COMMUNITY,
            StoryVisibility.PRIVATE,
        ),
        StoryVisibility.ACQUAINTANCES to narrowerThanCircle,
        StoryVisibility.FRIENDS to narrowerThanCircle,
        StoryVisibility.CLOSE to listOf(StoryVisibility.BLOOD, StoryVisibility.PRIVATE),
        StoryVisibility.BLOOD to listOf(StoryVisibility.PRIVATE),
        StoryVisibility.COMMUNITY to listOf(StoryVisibility.PRIVATE),
        StoryVisibility.EXCEPT to listOf(StoryVisibility.PRIVATE),
        StoryVisibility.ONLY to listOf(StoryVisibility.PRIVATE),
    )

    /** Les niveaux acceptés depuis l'audience [served], sans elle ; vide pour une audience privée, inconnue ou absente. */
    fun offered(served: String?): List<StoryVisibility> =
        offeredFrom[StoryVisibility.fromWire(served.orEmpty())].orEmpty()

    /** L'entrée existe : la publication est celle d'un autre, le rang le permet et un niveau reste à donner. */
    fun mayChange(isAuthor: Boolean, viewerRole: String?, served: String?): Boolean =
        ContentRemovalPolicy.mayRemovePublication(isAuthor, viewerRole) && offered(served).isNotEmpty()

    /** Obligatoire pour MODERATOR, facultative pour ADMIN et BIGBOSS. */
    fun reasonIsOptional(viewerRole: String?): Boolean =
        UserRole.from(viewerRole).let { it == UserRole.ADMIN || it == UserRole.BIGBOSS }

    /** L'auteur est prévenu même sans raison : toujours, sauf quand c'est un BIGBOSS qui agit. */
    fun notifiesWithoutReason(viewerRole: String?): Boolean = UserRole.from(viewerRole) != UserRole.BIGBOSS

    /** Ce que vaut la raison saisie, selon le rang de qui agit. */
    fun reason(raw: String, viewerRole: String?): Reason {
        if (raw.isBlank() && reasonIsOptional(viewerRole)) return Reason.Accepted(null, notifiesWithoutReason(viewerRole))
        return ContentRemovalReason.normalized(raw)?.let { Reason.Accepted(it) } ?: Reason.Refused
    }

    sealed interface Reason {
        /** Absente pour MODERATOR, ou hors bornes pour tous : rien ne part. */
        data object Refused : Reason

        /** [text] `null` : aucune raison ne part ; [notifiesAuthor] dit si l'auteur est prévenu malgré tout. */
        data class Accepted(val text: String?, val notifiesAuthor: Boolean = text != null) : Reason
    }
}
