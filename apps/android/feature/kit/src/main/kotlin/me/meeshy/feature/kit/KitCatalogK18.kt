package me.meeshy.feature.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.ui.component.kit.LocalMeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyGlass
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonFace
import me.meeshy.ui.component.kit.MeeshyGlassButtonKind
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyKitCatalogBackdrop
import me.meeshy.ui.component.kit.MeeshyKitCatalogEntry
import me.meeshy.ui.component.kit.MeeshyKitCatalogState
import me.meeshy.ui.component.kit.MeeshyObjectMenuAlignment
import me.meeshy.ui.component.kit.MeeshyObjectMenuAnchorRole
import me.meeshy.ui.component.kit.MeeshyObjectMenuAnchorState
import me.meeshy.ui.component.kit.MeeshyObjectMenuEdge
import me.meeshy.ui.component.kit.MeeshyObjectMenuHost
import me.meeshy.ui.component.kit.MeeshyObjectMenuItem
import me.meeshy.ui.component.kit.MeeshyObjectMenuRole
import me.meeshy.ui.component.kit.meeshyObjectMenuAnchor
import me.meeshy.ui.component.kit.rememberMeeshyObjectMenuAnchorState
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing

private const val STATE_OBJECT = "objet"
private const val STATE_MEDIA = "media"
private const val STATE_LOCKED = "verrouille"
private const val STATE_HEADER = "en-tete"
private const val STATE_BELOW = "dessous"
private const val STATE_SCROLLS = "defile"
private const val STATE_LIGHT = "clair"
private const val STATE_POINT = "point"

private val WINDOW_WIDTH = 360.dp
private val PILL_WIDTH = 280.dp
private val LOCKED_PILL_WIDTH = 120.dp
private val PILL_HEIGHT = 64.dp
private const val SCENE_OPACITY_OPEN = 0.75f
private const val POINT_Y_DP = 120f

/** Les noms de l'échantillon : des identifiants de développement, pas des textes publiés (fiche K00 §1). */
private object ObjectMenuSampleNames {
    const val LABEL = "Options du sticker"
    const val MORE = "Plus d'options"
    const val HEADER = "Fond"
    const val REMOVE = "Retirer"
    const val FRONT = "Mettre devant"
    const val BACK = "Mettre en fond"
    const val LOCK = "Verrouiller"
    const val UNLOCK = "Déverrouiller"
    const val DESCRIPTION = "Description"
    const val TIME = "Temps"
    const val STICKER = "Faire un sticker"
    const val DUPLICATE = "Dupliquer"
    const val ID_LOCK = "lock"
}

/** Les états de K18, ceux d'iOS : l'objet (O2), un média, verrouillé, en-tête, sous l'ancre, défilant, sur scène claire, ancré à un point. */
internal val entryK18: MeeshyKitCatalogEntry = MeeshyKitCatalogEntry(
    key = "K18",
    name = "MeeshyObjectMenu",
    states = listOf(
        MeeshyKitCatalogState(id = STATE_OBJECT, boardView = "O2", backdrop = MeeshyKitCatalogBackdrop.Media, isTouchable = true),
        MeeshyKitCatalogState(id = STATE_MEDIA, backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_LOCKED, backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_HEADER, backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_BELOW, backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_SCROLLS, backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_LIGHT, backdrop = MeeshyKitCatalogBackdrop.Light),
        MeeshyKitCatalogState(id = STATE_POINT, backdrop = MeeshyKitCatalogBackdrop.Media),
    ),
)

/**
 * L'échantillon d'un état : l'objet sélectionné dans sa scène (assombrie à 75 % par l'hôte, pas par le kit), sa pilule avec
 * le (…) allumé, et le menu ouvert au-dessus. Le (…) bascule le menu : le catalogue le joue comme l'écran le jouera. La
 * tuile pressée fige la ligne « Verrouiller » pressée.
 */
@Composable
internal fun ContentK18(state: MeeshyKitCatalogState, isPressed: Boolean) {
    var isOpen by remember(state.id) { mutableStateOf(true) }
    val anchor = rememberMeeshyObjectMenuAnchorState()
    val density = LocalDensity.current.density
    val isLight = state.id == STATE_LIGHT
    val tone = if (isLight) MeeshyGlassTone.OnLight else null
    Box(
        Modifier
            .requiredSize(WINDOW_WIDTH, windowHeight(state.id))
            .onGloballyPositioned { coordinates ->
                if (state.id == STATE_POINT) {
                    anchor.anchorAt(coordinates.positionInRoot() + Offset(WINDOW_WIDTH.value * density / 2f, POINT_Y_DP * density))
                }
            },
    ) {
        Scene(isDimmed = isOpen)
        if (state.id != STATE_POINT) {
            Pill(
                isLocked = state.id == STATE_LOCKED,
                isAtTop = state.id == STATE_BELOW,
                isOpen = isOpen,
                tone = tone,
                anchor = anchor,
                onToggle = { isOpen = !isOpen },
            )
        }
        MeeshyObjectMenuHost(
            open = isOpen,
            label = ObjectMenuSampleNames.LABEL,
            items = items(state.id),
            anchor = anchor,
            onSelect = {},
            onDismissRequest = { isOpen = false },
            header = if (state.id == STATE_HEADER) ObjectMenuSampleNames.HEADER else null,
            preferredEdge = if (state.id == STATE_BELOW) MeeshyObjectMenuEdge.Below else MeeshyObjectMenuEdge.Above,
            alignment = if (state.id == STATE_POINT) MeeshyObjectMenuAlignment.Center else MeeshyObjectMenuAlignment.End,
            tone = tone,
            pressedItemId = if (isPressed) ObjectMenuSampleNames.ID_LOCK else null,
        )
    }
}

private fun windowHeight(stateId: String): Dp = when (stateId) {
    STATE_MEDIA -> 560.dp
    STATE_SCROLLS, STATE_LOCKED -> 300.dp
    STATE_POINT -> 400.dp
    else -> 440.dp
}

@Composable
private fun Scene(isDimmed: Boolean) {
    Box(
        Modifier
            .fillMaxSize()
            .padding(MeeshySpacing.lg)
            .alpha(if (isDimmed) SCENE_OPACITY_OPEN else 1f)
            .clip(RoundedCornerShape(MeeshyRadius.xxl))
            .background(MeeshyMediaChromeColors.MediaFill),
        contentAlignment = Alignment.Center,
    ) {
        Icon(MeeshyIcons.Photo, contentDescription = null, tint = MeeshyMediaChromeColors.OnMediaMuted, modifier = Modifier.size(MeeshyIconSize.hero))
    }
}

@Composable
private fun Pill(
    isLocked: Boolean,
    isAtTop: Boolean,
    isOpen: Boolean,
    tone: MeeshyGlassTone?,
    anchor: MeeshyObjectMenuAnchorState,
    onToggle: () -> Unit,
) {
    val glyphs = if (isLocked) listOf(MeeshyIcons.ChevronBackward) else PILL_GLYPHS
    Box(
        Modifier.fillMaxSize().padding(vertical = MeeshySpacing.xxl),
        contentAlignment = if (isAtTop) Alignment.TopCenter else Alignment.BottomCenter,
    ) {
        MeeshyGlass(
            modifier = Modifier
                .size(width = if (isLocked) LOCKED_PILL_WIDTH else PILL_WIDTH, height = PILL_HEIGHT)
                .meeshyObjectMenuAnchor(anchor, MeeshyObjectMenuAnchorRole.Surface),
            shape = RoundedCornerShape(MeeshyRadius.pill),
            tone = tone ?: LocalMeeshyGlassTone.current,
        ) {
            Row(
                Modifier.fillMaxSize().padding(horizontal = MeeshySpacing.sm),
                horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                glyphs.forEach { glyph -> MeeshyGlassButtonFace(icon = glyph, kind = MeeshyGlassButtonKind.Soft, size = MeeshyGlassButtonSize.S48) }
                MeeshyGlassButton(
                    icon = MeeshyIcons.MoreHorizontal,
                    label = ObjectMenuSampleNames.MORE,
                    onClick = onToggle,
                    kind = if (isOpen) MeeshyGlassButtonKind.Active else MeeshyGlassButtonKind.Soft,
                    size = MeeshyGlassButtonSize.S48,
                    modifier = Modifier.meeshyObjectMenuAnchor(anchor),
                )
            }
        }
    }
}

private val PILL_GLYPHS: List<ImageVector> = listOf(MeeshyIcons.ChevronBackward, MeeshyIcons.TextFields, MeeshyIcons.Palette, MeeshyIcons.Timer)

private fun items(stateId: String): List<MeeshyObjectMenuItem> = when (stateId) {
    STATE_LOCKED -> listOf(MeeshyObjectMenuItem(ObjectMenuSampleNames.ID_LOCK, ObjectMenuSampleNames.UNLOCK, MeeshyIcons.LockOpen))
    STATE_MEDIA -> MEDIA_ITEMS
    STATE_SCROLLS -> MEDIA_ITEMS + MEDIA_ITEMS.map { it.copy(id = "${it.id}-2", title = "${it.title} 2") }
    else -> OBJECT_ITEMS
}

private val OBJECT_ITEMS: List<MeeshyObjectMenuItem> = listOf(
    MeeshyObjectMenuItem("remove", ObjectMenuSampleNames.REMOVE, MeeshyIcons.Delete, MeeshyObjectMenuRole.Destructive),
    MeeshyObjectMenuItem("front", ObjectMenuSampleNames.FRONT, MeeshyIcons.ArrowUp),
    MeeshyObjectMenuItem("back", ObjectMenuSampleNames.BACK, MeeshyIcons.ArrowDown),
    MeeshyObjectMenuItem(ObjectMenuSampleNames.ID_LOCK, ObjectMenuSampleNames.LOCK, MeeshyIcons.Lock),
    MeeshyObjectMenuItem("description", ObjectMenuSampleNames.DESCRIPTION, MeeshyIcons.Notes),
)

private val MEDIA_ITEMS: List<MeeshyObjectMenuItem> = listOf(
    MeeshyObjectMenuItem("time", ObjectMenuSampleNames.TIME, MeeshyIcons.Schedule),
    MeeshyObjectMenuItem("sticker", ObjectMenuSampleNames.STICKER, MeeshyIcons.Emoji),
    MeeshyObjectMenuItem("duplicate", ObjectMenuSampleNames.DUPLICATE, MeeshyIcons.Copy),
) + OBJECT_ITEMS
