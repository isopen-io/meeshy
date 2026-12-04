package me.meeshy.feature.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import me.meeshy.ui.component.kit.LocalMeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyDragTarget
import me.meeshy.ui.component.kit.MeeshyDragTargets
import me.meeshy.ui.component.kit.MeeshyDragTargetsLabels
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyKitCatalogBackdrop
import me.meeshy.ui.component.kit.MeeshyKitCatalogEntry
import me.meeshy.ui.component.kit.MeeshyKitCatalogState
import me.meeshy.ui.component.kit.meeshyDragged
import me.meeshy.ui.component.kit.rememberMeeshyDragTargetsState
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius

internal val entryK25: MeeshyKitCatalogEntry = MeeshyKitCatalogEntry(
    key = "K25",
    name = "MeeshyDragTargets",
    states = listOf(
        MeeshyKitCatalogState(id = "glisse", boardView = "O3", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = "poubelle-chaude", boardView = "O12", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = "duplication-chaude", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = "poubelle-seule", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = "scene-claire", backdrop = MeeshyKitCatalogBackdrop.Light),
    ),
)

@Composable
@Suppress("UNUSED_PARAMETER")
internal fun ContentK25(state: MeeshyKitCatalogState, isPressed: Boolean) {
    DragTargetsSample(KitDragTargetsSetting.of(state.id))
}

/** Ce que l'hôte passerait aux cibles pour un état du catalogue : la cible survolée, celles qui sont offertes, où repose l'objet. */
@Immutable
internal data class KitDragTargetsSetting(
    val hovered: MeeshyDragTarget?,
    val offersDuplicate: Boolean,
    val objectCenter: Offset,
    val isLightScene: Boolean,
) {
    companion object {
        private val Middle = Offset(98f, 174f)

        fun of(stateId: String): KitDragTargetsSetting = when (stateId) {
            "poubelle-chaude" -> KitDragTargetsSetting(MeeshyDragTarget.Remove, true, Offset(98f, 236f), false)
            "duplication-chaude" -> KitDragTargetsSetting(MeeshyDragTarget.Duplicate, true, Offset(98f, 112f), false)
            "poubelle-seule" -> KitDragTargetsSetting(null, false, Middle, false)
            "scene-claire" -> KitDragTargetsSetting(null, true, Middle, true)
            else -> KitDragTargetsSetting(null, true, Middle, false)
        }
    }
}

private val SceneWidth: Dp = 196.dp
private val SceneHeight: Dp = 348.dp
private val ObjectSide: Dp = 56.dp

private const val LABEL_DUPLICATE: String = "Déposer ici pour dupliquer"
private const val LABEL_DUPLICATE_HOT: String = "Lâcher pour dupliquer"
private const val LABEL_REMOVE: String = "Déposer ici pour retirer"
private const val LABEL_REMOVE_HOT: String = "Lâcher pour retirer"

private val SampleLabels = MeeshyDragTargetsLabels(
    duplicate = LABEL_DUPLICATE, duplicateHot = LABEL_DUPLICATE_HOT, remove = LABEL_REMOVE, removeHot = LABEL_REMOVE_HOT,
)

/**
 * L'échantillon d'un état : une scène 9:16 portant un objet qu'on glisse VRAIMENT. Le geste appelle `begin` / `move` /
 * `end` ; l'état de départ est figé pour que l'image de référence soit déterministe. L'objet est un disque de la palette :
 * aucune image n'est embarquée.
 */
@Composable
private fun DragTargetsSample(setting: KitDragTargetsSetting) {
    val targets = rememberMeeshyDragTargetsState(isActive = true, hovered = setting.hovered)
    var offset by remember { mutableStateOf(Offset.Zero) }
    var origin by remember { mutableStateOf(Offset.Zero) }
    val tone = if (setting.isLightScene) MeeshyGlassTone.OnLight else MeeshyGlassTone.Deep
    val ground = if (setting.isLightScene) MeeshyMediaChromeColors.OnMedia else MeeshyPalette.Indigo950
    CompositionLocalProvider(LocalMeeshyGlassTone provides tone) {
        Box(
            Modifier
                .size(SceneWidth, SceneHeight)
                .clip(RoundedCornerShape(MeeshyRadius.lg))
                .background(ground)
                .onGloballyPositioned { origin = it.positionInWindow() }
                .pointerInput(Unit) {
                    detectDragGestures(
                        onDragStart = { targets.begin() },
                        onDrag = { change, amount ->
                            offset += amount
                            targets.move(origin + change.position)
                        },
                        onDragEnd = {
                            targets.end()
                            offset = Offset.Zero
                        },
                        onDragCancel = {
                            targets.cancel()
                            offset = Offset.Zero
                        },
                    )
                },
        ) {
            Box(
                Modifier
                    .absoluteOffset {
                        val side = ObjectSide.toPx()
                        IntOffset(
                            ((setting.objectCenter.x.dp.toPx() + offset.x) - side / 2f).roundToInt(),
                            ((setting.objectCenter.y.dp.toPx() + offset.y) - side / 2f).roundToInt(),
                        )
                    }
                    .meeshyDragged(over = targets.hovered)
                    .size(ObjectSide)
                    .clip(CircleShape)
                    .background(MeeshyPalette.Purple500),
            )
            MeeshyDragTargets(
                state = targets,
                labels = SampleLabels,
                modifier = Modifier.fillMaxSize(),
                onDuplicate = if (setting.offersDuplicate) ({}) else null,
                onRemove = {},
            )
        }
    }
}
