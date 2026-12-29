package me.meeshy.app.stories

import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import me.meeshy.feature.stories.R
import me.meeshy.sdk.model.scene.SceneContentFace
import me.meeshy.sdk.model.scene.SceneContentReach
import me.meeshy.sdk.model.scene.SceneOpening
import me.meeshy.ui.story.LocalSceneOpenings
import me.meeshy.ui.story.canvas.rememberSceneContentFace
import me.meeshy.ui.story.open
import me.meeshy.ui.story.sceneOpeningHint
import me.meeshy.ui.story.sceneOpeningLabel

/**
 * Ce que les objets d'une slide ouvrent, dans l'ordre où on les lit. Le canvas du lecteur n'est qu'UN élément pour TalkBack :
 * chaque ouverture y devient une action nommée. Android n'en accepte que 32 par élément, d'où la borne.
 */
internal object StorySlideOpenings {
    const val LIMIT: Int = 16

    fun of(slide: StorySlideView): List<SceneOpening> = (
        slide.stickers.mapNotNull { SceneOpening.of(it.templateId, it.slots) } +
            slide.textObjects.mapNotNull { SceneOpening.of(it.text, it.referenceUserId) }
        ).distinct().take(LIMIT)
}

/** « Ouvrir le lien, example.org » : une action par ouverture ; aucune pour une publication indisponible. */
@Composable
internal fun storyOpeningActions(slide: StorySlideView): List<CustomAccessibilityAction> {
    val openings = LocalSceneOpenings.current ?: return emptyList()
    return remember(slide) { StorySlideOpenings.of(slide) }.mapNotNull { opening ->
        key(opening) {
            val face = faceOf(opening)
            val label = sceneOpeningHint(opening) + ", " + sceneOpeningLabel(opening, face)
            if (face == null || SceneContentReach.mayOpen(face)) CustomAccessibilityAction(label) { openings.open(opening, face) } else null
        }
    }
}

/** Le nom d'un sticker dans la lecture du canvas : le titre ou l'hôte d'un lien, la carte en une phrase, sinon son emoji. */
@Composable
internal fun spokenSticker(sticker: StoryStickerView): String? {
    val opening = remember(sticker.templateId, sticker.slots) { SceneOpening.of(sticker.templateId, sticker.slots) }
    if (opening is SceneOpening.Publication) return sceneOpeningLabel(opening, faceOf(opening))
    val name = (opening as? SceneOpening.Link)?.name ?: sticker.emoji.takeIf { it.isNotBlank() } ?: return null
    return stringResource(R.string.composer_scene_a11y_sticker_named, name)
}

@Composable
private fun faceOf(opening: SceneOpening): SceneContentFace? = (opening as? SceneOpening.Publication)?.let { rememberSceneContentFace(it.ref) }
