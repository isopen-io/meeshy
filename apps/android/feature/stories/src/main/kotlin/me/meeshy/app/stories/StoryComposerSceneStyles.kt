package me.meeshy.app.stories

import me.meeshy.sdk.model.StoryTextEffect
import me.meeshy.sdk.model.composer.ComposerObjectKind
import me.meeshy.sdk.model.scene.SceneLink
import me.meeshy.sdk.model.scene.SceneLinkStyle
import me.meeshy.sdk.model.scene.SceneMentionLook
import me.meeshy.sdk.model.scene.SceneMentionVariant
import me.meeshy.sdk.model.scene.StoryTextBackground
import me.meeshy.sdk.model.scene.StoryTextFrameShape

/** Un fond de verre n'est la couleur d'aucune variante : une mention retouchée ainsi repart de la première. */
private const val GLASS_KEY = "GLASS"

/** L'apparence que la loi des variantes compare (iOS `StoryTextObject.mentionLook`). */
internal val StoryTextElement.mentionLook: SceneMentionLook
    get() = SceneMentionLook(
        textStyle = style.wire,
        textColor = color,
        backgroundHex = when (val backing = background) {
            is StoryTextBackground.Solid -> backing.hex
            is StoryTextBackground.Glass -> GLASS_KEY
            StoryTextBackground.None -> null
        },
        frameShape = frame.shape.wire,
        frameBorderWidth = frame.borderWidth.toDouble(),
        frameBorderColor = frame.borderColor,
        textEffect = shownEffect.wireOrNull,
    )

/** Ce que [look] fixe change, ce qu'elle tait s'efface ; les mots, la place, la taille et la personne restent. */
internal fun StoryTextElement.wearing(look: SceneMentionLook): StoryTextElement {
    val dressed = StoryTextStyle.fromWire(look.textStyle)
    return copy(
        style = dressed,
        color = look.textColor ?: StoryTextElement.DEFAULT_COLOR,
        background = look.backgroundHex?.let(StoryTextBackground::Solid) ?: StoryTextBackground.None,
        frame = frame.copy(
            shape = StoryTextFrameShape.fromWire(look.frameShape),
            borderWidth = look.frameBorderWidth?.toFloat() ?: 0f,
            borderColor = look.frameBorderColor,
        ),
        effect = StoryTextEffect.fromWire(look.textEffect).takeIf { it != dressed.presetEffect() },
    )
}

/**
 * **Changer de forme (#26804, #26805)** — le double toucher d'un lien posé et d'une mention, et l'action « Changer de style »
 * de TalkBack. Un lien change de gabarit, une mention d'apparence ; l'adresse, la personne, la place et l'échelle ne bougent
 * pas. Tout autre objet n'a qu'une forme : son double toucher reste deux touchers.
 */
internal object StoryComposerStyleReducer {

    fun offers(slide: StorySlide, ref: SceneObjectRef): Boolean = when (ref.kind) {
        ComposerObjectKind.STICKER -> slide.stickers.any { it.id == ref.id && it.isPosedLink }
        ComposerObjectKind.TEXT -> slide.elements.any { it.id == ref.id && it.isMention }
        ComposerObjectKind.MEDIA, ComposerObjectKind.AUDIO, ComposerObjectKind.PLACE -> false
    }

    fun next(state: StoryComposerUiState, ref: SceneObjectRef): StoryComposerUiState {
        if (!offers(state.deck.selectedSlide, ref)) return state
        val deck = if (ref.kind == ComposerObjectKind.STICKER) {
            state.deck.updateSticker(ref.id) { it.copy(templateId = SceneLinkStyle.next(it.templateId)) }
        } else {
            state.deck.updateTextElement(ref.id) { it.wearing(SceneMentionVariant.next(it.mentionLook).look) }
        }
        return state.copy(deck = deck)
    }
}

/** Un lien posé dont l'adresse s'ouvre : les six formes sont à lui. */
internal val StoryStickerElement.isPosedLink: Boolean get() = SceneLink.of(templateId, slots) != null

/** La mention d'une personne, et non une phrase (iOS `isMentionBadge`). */
internal val StoryTextElement.isMention: Boolean get() = !referenceUserId.isNullOrEmpty()

/** Donner à [ref] sa forme suivante — un cran d'annulation ; `null` : il n'en a qu'une. */
internal fun StoryComposerViewModel.styleChange(slide: StorySlide, ref: SceneObjectRef): (() -> Unit)? =
    if (!StoryComposerStyleReducer.offers(slide, ref)) null else ({ onSceneReduce { StoryComposerStyleReducer.next(it, ref) } })
