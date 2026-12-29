package me.meeshy.app.stories

import androidx.compose.runtime.Immutable
import me.meeshy.sdk.model.scene.SceneLink
import me.meeshy.sdk.model.scene.SceneLinkFacts
import me.meeshy.sdk.model.scene.SceneLinkPose
import me.meeshy.sdk.model.scene.SceneLinkStyle
import me.meeshy.sdk.model.scene.SceneTypedLink

/** Le texte posé que l'auteur écrit, avec ses mots d'avant (#26804). */
@Immutable
data class StoryTypingEntry(val textId: String, val text: String)

/** Un lien né d'un texte qu'on vient de finir d'écrire : l'écran l'annonce, puis lit ce que l'adresse a à dire. */
@Immutable
data class StoryBornLink(val stickerId: String, val link: SceneTypedLink)

/**
 * **Un texte de scène qui EST une adresse devient un lien posé, quand on finit de l'écrire** (#26804, iOS
 * `SceneTypedLinkPose`) — à sa place, à son échelle et pour son temps. Une phrase qui contient une adresse reste une phrase.
 *
 * Seule une écriture qui a CHANGÉ les mots convertit : annuler rend son texte à l'auteur, et le rouvrir puis le refermer ne le
 * lui reprend pas. Le clavier rangé et le texte déplacé ne finissent pas l'écriture ; le texte quitté, si.
 */
internal object StoryTypedLinkReducer {

    data class Settled(val state: StoryComposerUiState, val born: StoryBornLink? = null)

    /** Ce que [after] devient une fois l'écriture que [before] tenait finie — ou commencée. */
    fun settled(before: StoryComposerUiState, after: StoryComposerUiState, newId: () -> String): Settled {
        val entry = before.typingEntry
        if (entry == null || after.selectedTextElement?.id == entry.textId) return Settled(entered(after))
        val left = after.copy(typingEntry = null)
        val converted = converted(left, entry, newId) ?: return Settled(entered(left))
        return converted.copy(state = entered(converted.state))
    }

    /**
     * Le titre de la page, ou la publication derrière un lien suivi, arrivent après la pose : le lien se complète s'il est
     * encore là avec la même adresse. L'échelle que l'auteur lui a donnée depuis reste, rapportée à la nouvelle largeur.
     */
    fun completed(deck: StorySlideDeck, born: StoryBornLink, facts: SceneLinkFacts): StorySlideDeck {
        if (facts == SceneLinkFacts.None) return deck
        return deck.updateSticker(born.stickerId) { sticker ->
            if (SceneLink.of(sticker.templateId, sticker.slots) != born.link.url) return@updateSticker sticker
            val slots = SceneLinkPose.slots(born.link, facts)
            val ratio = SceneLinkPose.scale(slots) / SceneLinkPose.scale(sticker.slots)
            sticker.copy(slots = slots, scale = (sticker.scale * ratio).toFloat())
        }
    }

    private fun entered(state: StoryComposerUiState): StoryComposerUiState {
        val text = state.selectedTextElement?.takeIf { state.isEditingTextElement } ?: return state
        if (state.typingEntry?.textId == text.id) return state
        return state.copy(typingEntry = StoryTypingEntry(text.id, text.text))
    }

    private fun converted(state: StoryComposerUiState, entry: StoryTypingEntry, newId: () -> String): Settled? {
        val slide = state.deck.slides.firstOrNull { slide -> slide.elements.any { it.id == entry.textId } } ?: return null
        val text = slide.elements.first { it.id == entry.textId }
        if (text.text == entry.text || text.isMention) return null
        val link = SceneLink.fromText(text.text) ?: return null
        if (slide.stickers.size >= StorySlideDeck.MAX_STICKERS_PER_SLIDE) return null
        val sticker = posed(link, text, newId()) ?: return null
        val chosen = sticker.id.takeIf { slide.id == state.deck.selectedId && state.selectedSceneObject == null }
        return Settled(
            state = state.copy(
                deck = state.deck.replacingText(text.id, sticker),
                selectedStickerId = chosen ?: state.selectedStickerId,
            ),
            born = StoryBornLink(sticker.id, link),
        )
    }

    /** La première forme de lien, là où était le texte, pour le même temps et au même rang. */
    private fun posed(link: SceneTypedLink, text: StoryTextElement, id: String): StoryStickerElement? =
        StickerTemplatePose.element(SceneLinkStyle.CARD, SceneLinkPose.slots(link), id)?.let { sticker ->
            sticker.copy(
                x = text.x,
                y = text.y,
                scale = sticker.scale * text.scale,
                rotationDeg = text.rotationDeg,
                timing = text.timing,
                zIndex = text.zIndex,
            )
        }
}

/** [sticker] prend la place du texte [textId], sur la diapo qui le porte. */
private fun StorySlideDeck.replacingText(textId: String, sticker: StoryStickerElement): StorySlideDeck =
    copy(
        slides = slides.map { slide ->
            if (slide.elements.none { it.id == textId }) return@map slide
            slide.copy(elements = slide.elements.filterNot { it.id == textId }, stickers = slide.stickers + sticker.normalised())
        },
    )
