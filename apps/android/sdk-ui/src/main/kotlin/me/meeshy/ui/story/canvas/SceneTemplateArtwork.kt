package me.meeshy.ui.story.canvas

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min
import kotlin.math.roundToInt
import me.meeshy.sdk.model.scene.SceneContentCard
import me.meeshy.sdk.model.scene.SceneContentFace
import me.meeshy.sdk.model.scene.SceneContentReach
import me.meeshy.sdk.model.scene.SceneContentRef
import me.meeshy.sdk.model.scene.SceneStickerBody
import me.meeshy.ui.component.contentcard.LocalContentLinkCards
import me.meeshy.ui.component.contentcard.SceneContentCardArt
import me.meeshy.ui.component.contentcard.contentLinkCardState
import me.meeshy.ui.sticker.StickerTemplateArtwork

/**
 * **Cette scène devient une image ou une vidéo** que d'autres verront, sans les droits de qui la fabrique : la carte d'une
 * publication qui n'est pas publique y reste neutre (#26806). Tout rendu qui quitte l'écran le déclare.
 */
public val LocalSceneEngraved: ProvidableCompositionLocal<Boolean> = staticCompositionLocalOf { false }

/** Cette scène est la couverture d'une carte : une carte dans la carte ne lirait jamais la fin. */
internal val LocalSceneContentNested: ProvidableCompositionLocal<Boolean> = compositionLocalOf { false }

/** Au-delà de ce côté, un lien ou une carte se met en page ici et s'agrandit : une échelle hostile ne fabrique rien de géant. */
private val MaxDrawnSide = 160.dp

/**
 * **Le dessin d'un sticker à gabarit SUR UNE SCÈNE**, le même dans le composeur, les lecteurs et l'export : la carte d'une
 * publication, sinon le gabarit. [side] est le côté du sticker, échelle comprise. Un lien et une carte débordent du carré du
 * sticker et en gardent le centre ; [modifier] se pose sur ce qui est PEINT, pour qu'un toucher suive le dessin. [face] : ce
 * que la carte montre, quand l'hôte l'a déjà lu.
 */
@Composable
public fun SceneTemplateArtwork(
    templateId: String,
    slots: Map<String, String>,
    side: Dp,
    modifier: Modifier = Modifier,
    face: SceneContentFace? = null,
) {
    if (!SceneStickerBody.overflows(templateId)) {
        StickerTemplateArtwork(templateId, slots, body = side * SceneStickerBody.fraction(templateId), modifier = modifier)
        return
    }
    val drawn = min(side, MaxDrawnSide)
    val ref = remember(templateId, slots) { SceneContentCard.of(templateId, slots) }
    Box(Modifier.wrapContentSize(unbounded = true).then(modifier), contentAlignment = Alignment.Center) {
        Box(Modifier.enlarged(if (drawn > 0.dp) side / drawn else 1f)) {
            if (ref == null) {
                StickerTemplateArtwork(templateId, slots, body = drawn * SceneStickerBody.fraction(templateId))
            } else {
                SceneContentCardArt(ref, face ?: rememberSceneContentFace(ref), drawn)
            }
        }
    }
}

/**
 * Ce que la carte de [ref] montre à CE lecteur : du cache d'abord, revalidée en silence. Une relecture en panne garde ce
 * qui était montré.
 */
@Composable
public fun rememberSceneContentFace(ref: SceneContentRef): SceneContentFace {
    val cards = LocalContentLinkCards.current
    val engraved = LocalSceneEngraved.current
    if (cards == null || LocalSceneContentNested.current) return SceneContentFace.Neutral
    return key(ref) { SceneContentReach.face(contentLinkCardState(ref.target, cards), engraved) }
}

/** Mesuré à sa taille propre, montré [factor] fois plus grand, et compté comme tel par qui le touche. */
private fun Modifier.enlarged(factor: Float): Modifier = if (factor <= 1f) this else layout { measurable, _ ->
    val placeable = measurable.measure(Constraints())
    val width = (placeable.width * factor).roundToInt()
    val height = (placeable.height * factor).roundToInt()
    layout(width, height) {
        placeable.placeWithLayer((width - placeable.width) / 2, (height - placeable.height) / 2) {
            scaleX = factor
            scaleY = factor
        }
    }
}
