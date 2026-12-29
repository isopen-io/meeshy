package me.meeshy.ui.story

import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.scene.SceneContentFace
import me.meeshy.sdk.model.scene.SceneContentReach
import me.meeshy.sdk.model.scene.SceneContentRef
import me.meeshy.sdk.model.scene.SceneOpening
import me.meeshy.ui.R
import me.meeshy.ui.appearance.frameOnScreen
import me.meeshy.ui.component.contentcard.sceneContentLabel

/** **Ce qu'une scène LUE ouvre** (#25072, #26805, #26806), par les chemins que l'application a déjà. */
public interface SceneOpenings {
    /** [url] a déjà passé `SceneLink`. */
    public fun openLink(url: String)

    public fun openPublication(ref: SceneContentRef, card: ContentCard)

    public fun openProfile(userId: String)

    /** La carte d'une publication vient d'être montrée : une impression de cette publication, jamais une vue. */
    public fun publicationShown(postId: String)
}

/** `null` hors de l'application (témoins, aperçus) : aucun objet d'une scène n'ouvre quoi que ce soit. */
public val LocalSceneOpenings: ProvidableCompositionLocal<SceneOpenings?> = staticCompositionLocalOf { null }

/**
 * **Comment une scène est lue : COMPTER n'est pas OUVRIR** (iOS `SceneContentReach`). Chaque hôte qui montre une scène à un
 * lecteur donne la sienne. Le composeur, son aperçu, une couverture dans une carte et une image exportée n'en donnent pas : rien
 * ne s'y ouvre et rien ne s'y compte.
 */
@Immutable
public data class SceneReading(
    val openings: SceneOpenings,
    /** `false` : une vignette. Ses publications comptent, mais son toucher reste à son hôte. */
    val opens: Boolean = true,
    /** `false` : une page voisine, montée d'avance. */
    val isOnScreen: Boolean = true,
)

/** La lecture d'un hôte ; `null` hors de l'application. */
@Composable
public fun sceneReading(opens: Boolean = true, isOnScreen: Boolean = true): SceneReading? =
    LocalSceneOpenings.current?.let { SceneReading(it, opens, isOnScreen) }

/** La lecture que la carte d'un post donne à la scène qu'elle fait peindre par l'application ; `null` : une couverture. */
public val LocalSceneCardReading: ProvidableCompositionLocal<SceneReading?> = compositionLocalOf { null }

/** Ouvre [opening] ; [face] est ce que la carte d'une publication montre. `false` : rien à ouvrir. */
public fun SceneOpenings.open(opening: SceneOpening, face: SceneContentFace? = null): Boolean {
    when (opening) {
        is SceneOpening.Link -> openLink(opening.url)
        is SceneOpening.Profile -> openProfile(opening.userId)
        is SceneOpening.Publication -> when {
            face is SceneContentFace.Ready -> openPublication(opening.ref, face.card)
            face == null || SceneContentReach.mayOpen(face) -> openLink(opening.url)
            else -> return false
        }
    }
    return true
}

/**
 * Le toucher d'un objet qui ouvre quelque chose : la zone suit le dessin, Compose l'étend à 48 dp au moins, et le toucher
 * est consommé — la story n'avance pas. Sans ondulation : l'objet appartient à la scène. Une carte indisponible se lit
 * mais ne se touche pas.
 */
@Composable
public fun Modifier.sceneOpening(opening: SceneOpening, openings: SceneOpenings, face: SceneContentFace? = null): Modifier {
    val label = sceneOpeningLabel(opening, face)
    val tagged = testTag(SCENE_OPENING_TAG)
    if (face != null && !SceneContentReach.mayOpen(face)) return tagged.clearAndSetSemantics { contentDescription = label }
    val hint = sceneOpeningHint(opening)
    val silent = remember { MutableInteractionSource() }
    return tagged
        .clickable(interactionSource = silent, indication = null, role = Role.Button) { openings.open(opening, face) }
        .clearAndSetSemantics {
            contentDescription = label
            role = Role.Button
            onClick(label = hint) { openings.open(opening, face) }
        }
}

/** Ce que TalkBack dit de l'objet : le titre ou l'hôte d'un lien, « @pseudo », la carte en une phrase. */
@Composable
public fun sceneOpeningLabel(opening: SceneOpening, face: SceneContentFace?): String = when (opening) {
    is SceneOpening.Link -> opening.name
    is SceneOpening.Profile -> opening.name
    is SceneOpening.Publication -> sceneContentLabel(opening.ref, face ?: SceneContentFace.Neutral)
}

/** Ce que le toucher fait : « Ouvrir le lien », « Ouvrir la publication », « Ouvrir le profil ». */
@Composable
public fun sceneOpeningHint(opening: SceneOpening): String = stringResource(
    when (opening) {
        is SceneOpening.Link -> R.string.scene_open_link
        is SceneOpening.Publication -> R.string.scene_open_publication
        is SceneOpening.Profile -> R.string.scene_open_profile
    },
)

/**
 * **Une impression par affichage** : la publication montrée est comptée une fois, quand sa carte se lit et que sa place est dans
 * la fenêtre — une carte que la liste compose d'avance n'est montrée à personne. Une pause et sa reprise n'en comptent pas une
 * seconde ; une carte neutre ou indisponible, aucune.
 */
@Composable
public fun Modifier.countsPublication(face: SceneContentFace, reading: SceneReading?): Modifier {
    if (reading == null) return this
    var visible by remember { mutableStateOf(false) }
    var counted by remember { mutableStateOf<String?>(null) }
    val shown = SceneContentReach.countedPostId(face, isOnScreen = visible && reading.isOnScreen)
    LaunchedEffect(shown) {
        if (shown == null || shown == counted) return@LaunchedEffect
        counted = shown
        reading.openings.publicationShown(shown)
    }
    return frameOnScreen { visible = it }
}

public const val SCENE_OPENING_TAG: String = "scene-opening"
