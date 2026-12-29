package me.meeshy.sdk.model.scene

import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.StorySticker
import me.meeshy.sdk.model.deeplink.ContentLinkTarget

/** La publication dont un sticker de lien montre la carte (#26806). */
data class SceneContentRef(val postId: String, val type: PostType) {
    /** La cible que la loi du lien de contenu lit, celle que sert `LocalContentLinkCards`. */
    val target: ContentLinkTarget.Content get() = ContentLinkTarget.Content(postId, type)
}

/**
 * **La carte d'une publication posée sur une scène (#26806)** — un post, un réel, une story ou une humeur montré dans une autre
 * scène : couverture, auteur, description, compteurs, et un seul geste, ouvrir la publication.
 *
 * **SEULE L'ADRESSE VOYAGE** : un lien `link.card` vers un contenu Meeshy, marqué [CONTENT_SLOT]. Auteur, description,
 * couverture et compteurs se lisent chez CHAQUE lecteur, avec ses droits.
 *
 * Fail-closed : une marque inconnue, un autre hôte ou un lien suivi non résolu restent un lien ordinaire. Miroir de
 * `packages/shared/utils/scene-content-card.ts`, mêmes vecteurs (`fixtures/scene-sticker`).
 */
object SceneContentCard {

    const val CONTENT_SLOT: String = "linkContent"
    const val TEMPLATE_ID: String = SceneLinkStyle.CARD

    /** Les points de la scène de 1080, pour un sticker à l'échelle 1 dont le côté vaut [DESIGN_SIDE] (`SCENE_CONTENT_CARD`). */
    const val DESIGN_SIDE: Double = 140.0
    const val WIDTH: Double = 616.0
    const val COVER_HEIGHT: Double = 440.0
    const val HEIGHT: Double = 614.0
    const val CORNER_RADIUS: Double = 36.0
    const val PADDING: Double = 24.0
    const val DESCRIPTION_FONT_SIZE: Double = 30.0
    const val DESCRIPTION_LINE_HEIGHT: Double = 38.0
    const val DESCRIPTION_LINES: Int = 2
    const val ROW_GAP: Double = 16.0
    const val COUNT_FONT_SIZE: Double = 26.0
    const val COUNT_LINE_HEIGHT: Double = 34.0

    /** Ce lien désigne-t-il une publication, quelle que soit la forme choisie ? */
    fun isContentLink(slots: Map<String, String>): Boolean = refOf(slots) != null

    /** La publication dont ce sticker montre la carte ; `null` : un sticker ou un lien ordinaire. */
    fun of(templateId: String, slots: Map<String, String>): SceneContentRef? =
        if (templateId == TEMPLATE_ID) refOf(slots) else null

    fun of(sticker: StorySticker): SceneContentRef? = of(sticker.templateId, sticker.slots)

    /** Les emplacements d'une carte : trois chaînes, aucune donnée de la publication. */
    fun slots(origin: String, type: PostType, postId: String): Map<String, String> {
        val url = ContentLinkTarget.webUrl(origin, type, postId)
        return mapOf(
            SceneLink.URL_SLOT to url,
            SceneLink.HOST_SLOT to SceneLink.displayHost(url),
            CONTENT_SLOT to type.name,
        )
    }

    private fun refOf(slots: Map<String, String>): SceneContentRef? {
        val mark = ContentLinkTarget.kindOf(slots[CONTENT_SLOT]) ?: return null
        val content = slots[SceneLink.URL_SLOT]?.let(ContentLinkTarget::of) as? ContentLinkTarget.Content ?: return null
        return SceneContentRef(content.postId, content.type ?: mark)
    }
}
