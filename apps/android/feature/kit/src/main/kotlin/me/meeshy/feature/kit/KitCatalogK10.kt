package me.meeshy.feature.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonActivation
import me.meeshy.ui.component.kit.MeeshyGlassButtonKind
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.component.kit.MeeshyGlassPill
import me.meeshy.ui.component.kit.MeeshyGlassPillLayout
import me.meeshy.ui.component.kit.MeeshyGlassPillPresence
import me.meeshy.ui.component.kit.MeeshyGlassPillRecipe
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyKitCatalogBackdrop
import me.meeshy.ui.component.kit.MeeshyKitCatalogEntry
import me.meeshy.ui.component.kit.MeeshyKitCatalogState
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing

private const val STATE_EMPTY_REST = "repos-vide"
private const val STATE_REST = "repos"
private const val STATE_OPEN = "ouvert"
private const val STATE_LIGHT = "clair"
private const val STATE_BUSY = "en-cours"
private const val STATE_OBJECT = "objet"
private const val STATE_TEXT = "texte"
private const val STATE_VIDEO = "retouche-video"
private const val STATE_EXPANDED = "agrandie"
private const val STATE_WITHOUT_ROW = "sans-rangee"
private const val STATE_SPREAD = "repartie"
private const val STATE_SCROLL = "defilement"
private const val STATE_STOW = "retrait"

/** Les noms de l'échantillon : des identifiants de développement, pas des textes publiés (fiche K00 §1). */
private object PillNames {
    const val GROUP = "Pilule du composer"
    const val TEXT_OPTIONS = "Options du texte"
    const val CALL_CONTROLS = "Commandes de l'appel"
    const val ADD_PHOTO = "Ajouter une photo"
    const val ADD_TEXT = "Ajouter du texte"
    const val ADD_SOUND = "Ajouter un son"
    const val ADD_STICKER = "Ajouter un sticker"
    const val SHOW_ACTIONS = "Afficher les actions"
    const val HIDE_ACTIONS = "Ranger les actions"
    const val MORE_ACTIONS = "Plus d'actions"
    const val BACK = "Retour"
    const val REPLACE = "Remplacer"
    const val MIRROR = "Miroir"
    const val TIME = "Temps"
    const val TEXT_STYLE = "Style du texte"
    const val COLOR = "Couleur"
    const val ALIGNMENT = "Alignement"
    const val BACKGROUND = "Fond"
    const val LOOKS = "Looks"
    const val CROP = "Recadrer"
    const val CUT = "Couper"
    const val SOUND = "Son"
    const val SPEED = "Vitesse"
    const val MUTE = "Couper le micro"
    const val OUTPUT = "Sortie audio"
    const val HANG_UP = "Raccrocher"
    const val PUBLISH = "Publier"
    const val SENDING = "Envoi 62 %"
    const val TEXT_COLOR = "Couleur du texte"
    const val STOW = "Ranger"
    const val RECALL = "Rappeler"
}

/** La place d'un téléphone de 390 (366 une fois les bords de 12 retirés), et celle du débordement (296). */
private val PhonePlace = 366.dp
private val NarrowPlace = 296.dp

/** Les treize états de K10, ceux d'iOS : les vues de la planche d'abord, puis la répartie, le défilement et la bascule « ranger ». */
internal val entryK10: MeeshyKitCatalogEntry = MeeshyKitCatalogEntry(
    key = "K10",
    name = "MeeshyGlassPill",
    states = listOf(
        MeeshyKitCatalogState(id = STATE_EMPTY_REST, boardView = "R1", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_REST, boardView = "R2", backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_OPEN, boardView = "R3", backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_LIGHT, boardView = "R13", backdrop = MeeshyKitCatalogBackdrop.Light),
        MeeshyKitCatalogState(id = STATE_BUSY, boardView = "P1", backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_OBJECT, boardView = "O1", backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_TEXT, boardView = "O14", backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_VIDEO, boardView = "C2", backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_EXPANDED, boardView = "S5", backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_WITHOUT_ROW, boardView = "R12", backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_SPREAD, backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_SCROLL, backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_STOW, boardView = "R4", backdrop = MeeshyKitCatalogBackdrop.Media),
    ),
)

/** Un outil de la rangée d'un échantillon : le catalogue ne porte que des valeurs, la pilule les remet aux vrais boutons K02. */
private class PillTool(
    val icon: ImageVector,
    val label: String,
    val kind: MeeshyGlassButtonKind? = null,
    val activation: MeeshyGlassButtonActivation = MeeshyGlassButtonActivation.None,
)

private val Tools = listOf(
    PillTool(MeeshyIcons.Photo, PillNames.ADD_PHOTO),
    PillTool(MeeshyIcons.TextFields, PillNames.ADD_TEXT),
    PillTool(MeeshyIcons.MusicNote, PillNames.ADD_SOUND),
    PillTool(MeeshyIcons.Emoji, PillNames.ADD_STICKER),
    PillTool(MeeshyIcons.MoreHorizontal, PillNames.SHOW_ACTIONS),
)

private val OpenMore = PillTool(MeeshyIcons.MoreHorizontal, PillNames.HIDE_ACTIONS, activation = MeeshyGlassButtonActivation.Expanded(true))

private val Back = PillTool(MeeshyIcons.ChevronBackward, PillNames.BACK, kind = MeeshyGlassButtonKind.Soft)

private val MoreActions = PillTool(MeeshyIcons.MoreHorizontal, PillNames.MORE_ACTIONS)

private val ObjectTools = listOf(
    Back,
    PillTool(MeeshyIcons.SwapHorizontal, PillNames.REPLACE),
    PillTool(MeeshyIcons.FlipToFront, PillNames.MIRROR),
    PillTool(MeeshyIcons.Timer, PillNames.TIME),
    MoreActions,
)

private val TextTools = listOf(
    Back,
    PillTool(MeeshyIcons.TextFields, PillNames.TEXT_STYLE),
    PillTool(MeeshyIcons.Palette, PillNames.COLOR),
    PillTool(MeeshyIcons.AlignLeft, PillNames.ALIGNMENT),
    PillTool(MeeshyIcons.Layers, PillNames.BACKGROUND),
    MoreActions,
)

private val VideoTools = listOf(
    Back,
    PillTool(MeeshyIcons.PhotoFilter, PillNames.LOOKS),
    PillTool(MeeshyIcons.Crop, PillNames.CROP),
    PillTool(MeeshyIcons.Cut, PillNames.CUT, activation = MeeshyGlassButtonActivation.Selected(true)),
    PillTool(MeeshyIcons.VolumeUp, PillNames.SOUND),
    PillTool(MeeshyIcons.Speed, PillNames.SPEED),
    MoreActions,
)

private val CallTools = listOf(
    PillTool(MeeshyIcons.MoreHorizontal, PillNames.SHOW_ACTIONS),
    PillTool(MeeshyIcons.Mic, PillNames.MUTE),
    PillTool(MeeshyIcons.VolumeUp, PillNames.OUTPUT),
    PillTool(MeeshyIcons.CallEnd, PillNames.HANG_UP, kind = MeeshyGlassButtonKind.Destructive),
)

/**
 * L'échantillon d'un état : la vraie pilule, dans la place d'un téléphone de 390 (366 une fois les bords de 12 retirés,
 * 296 pour le débordement), aux outils des vues de la planche. Aucun état ne se touche en tuile « pressée » : la pilule
 * ne porte aucun geste, chaque bouton a le sien (K02).
 */
@Composable
@Suppress("UNUSED_PARAMETER")
internal fun ContentK10(state: MeeshyKitCatalogState, isPressed: Boolean) {
    val place = if (state.id == STATE_SCROLL) NarrowPlace else PhonePlace
    Box(Modifier.width(place + MeeshyGlassPillRecipe.OVERFLOW.dp * 2), contentAlignment = Alignment.BottomCenter) {
        when (state.id) {
            STATE_EMPTY_REST -> Rest(tone = MeeshyGlassTone.Plain, tools = listOf(Tools[0], Tools[1], Tools[4]))
            STATE_REST -> Rest(tools = Tools.take(4), primary = PillNames.PUBLISH)
            STATE_OPEN -> Rest(tools = Tools.take(3) + OpenMore, primary = PillNames.PUBLISH)
            STATE_LIGHT -> Rest(tone = MeeshyGlassTone.OnLight, tools = Tools.take(4), primary = PillNames.PUBLISH)
            STATE_BUSY -> Rest(tools = Tools.take(3), primary = PillNames.SENDING)
            STATE_OBJECT -> Rest(tools = ObjectTools)
            STATE_TEXT -> Rest(tools = TextTools)
            STATE_VIDEO, STATE_SCROLL -> Rest(tools = VideoTools)
            STATE_EXPANDED -> Expanded(MeeshyGlassPillPresence.Shown)
            STATE_WITHOUT_ROW -> Expanded(MeeshyGlassPillPresence.WithoutRow)
            STATE_SPREAD -> Spread()
            else -> StowDemo()
        }
    }
}

@Composable
private fun Rest(tools: List<PillTool>, tone: MeeshyGlassTone? = null, primary: String? = null) {
    if (primary == null) {
        MeeshyGlassPill(label = PillNames.GROUP, tone = tone) { size -> ToolRow(tools, size) }
    } else {
        MeeshyGlassPill(label = PillNames.GROUP, tone = tone, primary = { PrimaryAction(primary) }) { size -> ToolRow(tools, size) }
    }
}

@Composable
private fun Expanded(presence: MeeshyGlassPillPresence) {
    MeeshyGlassPill(
        label = PillNames.TEXT_OPTIONS,
        presence = presence,
        showsDivider = true,
        above = { Swatches() },
    ) { size -> ToolRow(TextTools, size) }
}

@Composable
private fun Spread() {
    MeeshyGlassPill(label = PillNames.CALL_CONTROLS, layout = MeeshyGlassPillLayout.Spread()) { size -> ToolRow(CallTools, size) }
}

/** La bascule « ranger » : la pilule sort par son bord et revient ; un toucher reçu pendant le retrait la rappelle. */
@Composable
private fun StowDemo() {
    var presence by remember { mutableStateOf(MeeshyGlassPillPresence.Shown) }
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
        MeeshyGlassPill(
            label = PillNames.GROUP,
            presence = presence,
            onRevive = { presence = MeeshyGlassPillPresence.Shown },
        ) { size -> ToolRow(VideoTools, size) }
        Text(
            text = if (presence.isStowed) PillNames.RECALL else PillNames.STOW,
            color = MeeshyMediaChromeColors.OnMedia,
            fontSize = MeeshyFontSize.body,
            modifier = Modifier
                .clickable {
                    presence = if (presence.isStowed) MeeshyGlassPillPresence.Shown else MeeshyGlassPillPresence.Stowed
                }
                .padding(MeeshySpacing.md),
        )
    }
}

@Composable
private fun ToolRow(tools: List<PillTool>, size: MeeshyGlassButtonSize) {
    tools.forEach { tool ->
        MeeshyGlassButton(
            icon = tool.icon, label = tool.label, onClick = {}, kind = tool.kind, size = size, activation = tool.activation,
        )
    }
}

@Composable
private fun PrimaryAction(title: String) {
    Text(
        text = title,
        color = MeeshyPalette.Indigo950,
        fontSize = MeeshyFontSize.subhead,
        fontWeight = FontWeight.Bold,
        modifier = Modifier
            .height(MeeshyGlassButtonSize.S48.diameterDp.dp)
            .background(MeeshyMediaChromeColors.OnMedia, RoundedCornerShape(MeeshyRadius.pill))
            .padding(horizontal = MeeshySpacing.xl)
            .wrapContentHeight(Alignment.CenterVertically),
    )
}

@Composable
private fun Swatches() {
    Column(Modifier.fillMaxWidth().padding(MeeshySpacing.lg), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        Text(
            text = PillNames.TEXT_COLOR,
            color = MeeshyMediaChromeColors.OnMedia,
            fontSize = MeeshyFontSize.subhead,
            fontWeight = FontWeight.SemiBold,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
            listOf(MeeshyPalette.Indigo500, MeeshyPalette.Success, MeeshyPalette.Error, MeeshyMediaChromeColors.OnMedia).forEach { color ->
                Box(Modifier.size(MeeshySpacing.xxl).background(color, CircleShape))
            }
        }
    }
}
