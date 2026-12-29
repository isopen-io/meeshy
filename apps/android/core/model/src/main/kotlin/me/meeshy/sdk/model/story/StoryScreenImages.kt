package me.meeshy.sdk.model.story

import me.meeshy.sdk.model.FeedMedia
import me.meeshy.sdk.model.FeedMediaType
import me.meeshy.sdk.model.ImageVariantPicker
import me.meeshy.sdk.model.StoryGroup
import me.meeshy.sdk.model.StoryItem
import me.meeshy.sdk.model.StoryMediaCrop
import me.meeshy.sdk.model.StoryMediaObject
import me.meeshy.sdk.model.composer.scene.StoryFitMode
import me.meeshy.sdk.model.scene.ForegroundMediaFrame
import me.meeshy.sdk.model.scene.StoryBackgroundObjectTransform
import kotlin.math.ceil

/**
 * **L'adresse unique d'une image de story** (#26656) : la plus petite variante servie qui couvre ce que l'écran en peint,
 * sinon l'original. La règle s'applique à la STORY, avant toute projection : la scène, le préchargement, la couverture
 * et l'épingle hors ligne lisent alors la même adresse, sans qu'aucun ne la recalcule.
 *
 * L'original reste quand aucune variante ne couvre l'image telle que l'auteur l'a cadrée (agrandie, recadrée, remplie), quand
 * la source n'a pas de mesure, quand un sticker désigne la pièce, et quand un objet lui donne une autre adresse que la sienne.
 * Enregistrer, exporter et le Kernel partent de la story telle que servie, jamais de celle-ci.
 */
public object StoryScreenImages {

    /** [screenWidthPx] : le petit côté de l'écran, stable d'une orientation à l'autre ; nul ou négatif, rien ne change. */
    public fun sized(story: StoryItem, screenWidthPx: Int): StoryItem {
        if (screenWidthPx <= 0 || story.media.none { it.imageVariants.isNotEmpty() }) return story
        val elected = story.media.mapNotNull { piece -> electedUrl(story, piece, screenWidthPx)?.let { piece to it } }
        if (elected.isEmpty()) return story
        val byId = elected.associate { (piece, url) -> piece.id to url }
        val byOriginal = elected.associate { (piece, url) -> piece.url to url }
        return story.copy(
            media = story.media.map { piece -> byId[piece.id]?.let { piece.copy(url = it) } ?: piece },
            storyEffects = story.storyEffects?.let { effects ->
                effects.copy(
                    mediaObjects = effects.mediaObjects?.map { placed ->
                        placed.mediaURL?.let { byOriginal[it] }?.let { placed.copy(mediaURL = it) } ?: placed
                    },
                )
            },
        )
    }

    private fun electedUrl(story: StoryItem, piece: FeedMedia, screenWidthPx: Int): String? {
        val original = piece.url?.takeIf { it.isNotBlank() } ?: return null
        val sourceWidth = piece.width?.takeIf { it > 0 } ?: return null
        val sourceHeight = piece.height?.takeIf { it > 0 } ?: return null
        if (piece.type != FeedMediaType.IMAGE || piece.imageVariants.isEmpty()) return null
        val effects = story.storyEffects
        if (effects?.stickerObjects.orEmpty().any { it.postMediaId == piece.id }) return null
        val placed = effects?.mediaObjects.orEmpty().filter { it.postMediaId == piece.id || it.mediaURL == original }
        if (placed.any { it.mediaURL != null && it.mediaURL != original }) return null
        val aspect = sourceWidth.toDouble() / sourceHeight
        val filled = StoryFitMode.rendersFilled(effects?.backgroundTransform?.videoFitMode)
        val needed = placed.maxOfOrNull { paintedWidth(it, aspect, filled, screenWidthPx) }
            ?: backgroundWidth(aspect, filled, screenWidthPx)
        if (!needed.isFinite() || needed >= sourceWidth) return null
        return ImageVariantPicker.bestImageUrl(piece.imageVariants, original, sourceWidth, ceil(needed).toInt())
            .takeIf { it != original }
    }

    /** La largeur que la pièce ENTIÈRE occuperait à l'écran, telle que l'objet la cadre : ce que le fichier doit couvrir. */
    private fun paintedWidth(placed: StoryMediaObject, aspect: Double, filled: Boolean, screenWidthPx: Int): Double {
        val posed = placed.scale.takeIf { it.isFinite() && it > 0.0 } ?: 1.0
        val grown = maxOf(1.0, placed.keyframes.orEmpty().mapNotNull { it.scale }.filter { it.isFinite() }.maxOrNull()?.div(posed) ?: 1.0)
        if (placed.isBackground) {
            return backgroundWidth(aspect, filled, screenWidthPx) * StoryBackgroundObjectTransform.from(placed, aspect, filled).scaleX * grown
        }
        val window = placed.crop?.let { StoryMediaCrop.clamped(it).width } ?: 1.0
        return ForegroundMediaFrame.renderedSize(WIDEST, posed, screenWidthPx.toDouble()).width * grown / window
    }

    private fun backgroundWidth(aspect: Double, filled: Boolean, screenWidthPx: Int): Double =
        if (filled) screenWidthPx * maxOf(1.0, aspect / StoryBackgroundObjectTransform.SCENE_ASPECT) else screenWidthPx.toDouble()

    /** Le cadre d'un média posé n'est jamais plus large que celui d'un média couché. */
    private const val WIDEST = 2.0
}

public fun StoryItem.sizedForScreen(screenWidthPx: Int): StoryItem = StoryScreenImages.sized(this, screenWidthPx)

public fun List<StoryGroup>.sizedForScreen(screenWidthPx: Int): List<StoryGroup> =
    if (screenWidthPx <= 0) this else map { group -> group.copy(stories = group.stories.map { it.sizedForScreen(screenWidthPx) }) }
