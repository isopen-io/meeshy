package me.meeshy.sdk.model

/**
 * De qui vient ce qu'on garde, et de quand (#24654, miroir de `KernelProvenance` d'iOS). L'hôte qui montre le média le
 * DÉCLARE, rien ne se devine : sans date servie, il n'y a pas de provenance ; sans auteur connu, la date seule se dit.
 */
data class KeepProvenance(val author: String?, val atMillis: Long) {
    companion object {
        fun of(author: String?, servedAt: String?): KeepProvenance? =
            isoToEpochMillisOrNull(servedAt)?.let { KeepProvenance(author?.takeIf(String::isNotBlank), it) }

        /** L'auteur et la date de la publication dont les FICHIERS sont montrés : la source, quand le repartage n'en porte aucun. */
        fun of(post: ApiPost): KeepProvenance? {
            val source = post.repostOf?.takeIf { post.showsTheRepostFiles } ?: return of(post.author.shownName, post.createdAt)
            return of(source)
        }

        fun of(quoted: ApiRepostOf): KeepProvenance? = of(quoted.author.shownName, quoted.createdAt)

        fun of(story: StoryItem, authorName: String?): KeepProvenance? =
            of(story.repostAuthorName?.takeIf(String::isNotBlank) ?: authorName, story.createdAt)
    }
}

private val ApiAuthor?.shownName: String?
    get() = this?.displayName?.takeIf(String::isNotBlank) ?: this?.username
