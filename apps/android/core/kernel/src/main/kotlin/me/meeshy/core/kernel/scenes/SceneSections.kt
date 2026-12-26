package me.meeshy.core.kernel.scenes

import me.meeshy.sdk.model.KernelLinkMark
import me.meeshy.sdk.model.isoToEpochMillisOrNull

/** Une publication de l'espace Meeshy et ceux de ses médias qui sont servis (miroir de `MeeshySpaceSection` d'iOS). */
public data class SceneSection(
    val postId: String,
    val kind: SceneKind,
    val createdAtMillis: Long,
    val items: List<SceneMedia>,
    /** La première ligne du texte de la publication, quand la passerelle la sert. */
    val excerpt: String? = null,
) {
    /** Ce que l'appui long offre au Kernel : le lien de ma publication entière, quel que soit le média touché (#26059). */
    public fun mark(): KernelLinkMark? = KernelLinkMark.publication(postId, items.first().origin.type, author = null, excerpt)
}

/** Les médias servis, réunis par publication : la plus récente d'abord, chaque média une seule fois, dans l'ordre de la scène. */
public object SceneSections {
    public fun of(items: List<SceneMedia>): List<SceneSection> = items
        .distinctBy { it.id }
        .groupBy { it.origin.postId }
        .map { (postId, medias) ->
            val origin = medias.first().origin
            SceneSection(
                postId = postId,
                kind = kindOf(origin.type),
                createdAtMillis = isoToEpochMillisOrNull(origin.createdAt) ?: 0L,
                items = medias.sortedBy { it.origin.mediaIndex },
                excerpt = medias.firstNotNullOfOrNull { media -> media.origin.excerpt?.takeIf { it.isNotBlank() } },
            )
        }
        .sortedWith(compareByDescending<SceneSection> { it.createdAtMillis }.thenByDescending { it.postId })

    /**
     * Sous le doigt, avant la réponse de la passerelle : le même sens qu'elle, sans casse et accents comptés. Une réponse à
     * [typed] se montre telle quelle — elle a cherché dans tout le texte, l'extrait n'en porte qu'une ligne.
     */
    public fun shown(sections: List<SceneSection>, servedQuery: String, typed: String): List<SceneSection> {
        val needle = typed.trim()
        if (needle.isEmpty() || needle == servedQuery) return sections
        return sections.filter { it.excerpt?.contains(needle, ignoreCase = true) == true }
    }

    private fun kindOf(type: String): SceneKind = when (type.uppercase()) {
        "REEL" -> SceneKind.REEL
        "POST" -> SceneKind.POST
        else -> SceneKind.STORY
    }
}
