package me.meeshy.sdk.model.scene

import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentCardMedia
import me.meeshy.sdk.model.contentcard.ContentCardPage
import me.meeshy.sdk.model.contentcard.ContentCardVisual
import me.meeshy.sdk.model.contentcard.ContentLinkCardState

/** Ce que la carte d'une publication posée sur une scène peint (#26806), à taille constante. */
sealed interface SceneContentFace {
    /** Sa sorte et « meeshy.me », rien d'autre : elle se charge, elle est en panne, ou elle part dans une image. */
    data object Neutral : SceneContentFace

    /** Supprimée, expirée ou hors de l'audience du lecteur : indistinguables, et c'est voulu. */
    data object Unavailable : SceneContentFace

    data class Ready(val card: ContentCard) : SceneContentFace
}

/** **Ce qu'une carte de publication montre, ouvre et compte**, selon ce que CE lecteur a le droit d'en lire. */
object SceneContentReach {

    /**
     * [engraved] : le rendu devient une image ou une vidéo que d'autres verront. Les données lues avec les droits de l'auteur
     * n'y entrent que si tout le monde peut les lire, l'original d'une republication compris. [nested] : cette scène est
     * elle-même la couverture d'une carte — une carte dans la carte ne lirait jamais la fin.
     */
    fun face(state: ContentLinkCardState?, engraved: Boolean, nested: Boolean = false): SceneContentFace = when {
        nested -> SceneContentFace.Neutral
        state is ContentLinkCardState.Card -> if (!engraved || state.card.isPublic) SceneContentFace.Ready(state.card) else SceneContentFace.Neutral
        state is ContentLinkCardState.Unavailable && !engraved -> SceneContentFace.Unavailable
        else -> SceneContentFace.Neutral
    }

    /** La publication dont cet affichage compte UNE impression ; `null` : elle n'est pas montrée, ou personne ne regarde. */
    fun countedPostId(face: SceneContentFace, isOnScreen: Boolean): String? =
        (face as? SceneContentFace.Ready)?.card?.postId?.takeIf { isOnScreen }

    /** Une publication indisponible n'a rien à ouvrir ; une carte qui se charge, si. */
    fun mayOpen(face: SceneContentFace): Boolean = face != SceneContentFace.Unavailable

    /**
     * Ce que la couverture peint : l'image du premier média, ou la première scène arrêtée. `null` : le fond que la carte de
     * contenu donne déjà à un texte ou à un son.
     */
    fun cover(card: ContentCard): ContentCardPage? = when (val visual = card.visual) {
        is ContentCardVisual.Media -> visual.media.takeIf(::isPictured)?.let(ContentCardPage::Media)
        is ContentCardVisual.Slideshow -> visual.pages.firstOrNull()?.takeIf { it !is ContentCardPage.Media || isPictured(it.media) }
        is ContentCardVisual.Scene -> ContentCardPage.Scene(visual.index)
        is ContentCardVisual.Sound, ContentCardVisual.None -> null
    }

    private fun isPictured(media: ContentCardMedia): Boolean = media.imageUrl != null || media.thumbHash != null

    /** La description sous la couverture : l'humeur, puis le texte servi par le Prisme du lecteur. */
    fun description(card: ContentCard): String =
        listOfNotNull(card.moodEmoji, card.text.trim().takeIf { it.isNotEmpty() }).joinToString(" ")
}
