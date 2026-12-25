package me.meeshy.sdk.model

/**
 * **Ce qu'« Ajouter au Kernel » garde d'une publication ou d'une communauté** (#26059, miroir de `KernelPublicationMark` et
 * `KernelCommunityMark` d'iOS) : son LIEN, jamais une copie. La même règle vaut pour toutes, les miennes comprises, avec ou
 * sans média : la carte se relit en direct, sous les droits du lecteur. [name] et [excerpt] ne servent qu'à la feuille, en
 * mémoire : ni l'un ni l'autre n'entre dans le Kernel.
 */
data class KernelLinkMark(
    val subject: Subject,
    val id: String,
    /** Le genre servi (`POST`, `REEL`, `STORY`…), ou [COMMUNITY]. */
    val type: String,
    val name: String,
    val excerpt: String?,
) {
    enum class Subject { PUBLICATION, COMMUNITY }

    override fun toString(): String = "KernelLinkMark"

    companion object {
        const val COMMUNITY: String = "COMMUNITY"

        /** [shown] : le texte dans la version que l'écran montre. */
        fun of(post: ApiPost, shown: String? = post.content): KernelLinkMark? = publication(post.id, post.type, post.author.shownName, shown)

        /** Une publication CITÉE, montrée dans la carte d'une autre : son propre lien. */
        fun of(quoted: ApiRepostOf, shown: String? = quoted.content): KernelLinkMark? = publication(quoted.id, quoted.type, quoted.author.shownName, shown)

        fun of(story: StoryItem, authorName: String?): KernelLinkMark? = publication(story.id, "STORY", authorName, story.content)

        fun of(community: Community): KernelLinkMark? = mark(Subject.COMMUNITY, community.id, COMMUNITY, community.name, community.description)

        fun publication(id: String, type: String?, author: String?, excerpt: String?): KernelLinkMark? =
            mark(Subject.PUBLICATION, id, type?.takeIf { it.isNotBlank() }?.uppercase() ?: "POST", author, excerpt)

        /** Pas encore envoyée, elle n'a pas d'adresse à garder. */
        private fun mark(subject: Subject, id: String, type: String, name: String?, excerpt: String?): KernelLinkMark? {
            if (id.isBlank() || ObjectIdGuard.isLocalId(id)) return null
            return KernelLinkMark(subject, id, type, name.orEmpty(), excerpt?.trim()?.takeIf { it.isNotEmpty() })
        }
    }
}

private val ApiAuthor?.shownName: String?
    get() = this?.displayName?.takeIf(String::isNotBlank) ?: this?.username
