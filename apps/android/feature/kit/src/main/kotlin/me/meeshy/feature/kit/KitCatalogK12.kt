package me.meeshy.feature.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import me.meeshy.ui.component.kit.MeeshyEdgeRailEntry
import me.meeshy.ui.component.kit.MeeshyEdgeRailItem
import me.meeshy.ui.component.kit.MeeshyEdgeRailRole
import me.meeshy.ui.component.kit.MeeshyEdgeRailRowFace
import me.meeshy.ui.component.kit.MeeshyEdgeRailSpec
import me.meeshy.ui.component.kit.MeeshyEdgeRailWidth
import me.meeshy.ui.component.kit.MeeshyEdgeRails
import me.meeshy.ui.component.kit.MeeshyEdgeRailsPresentation
import me.meeshy.ui.component.kit.MeeshyEdgeRailsRecipe
import me.meeshy.ui.component.kit.MeeshyEdgeRailsVisibility
import me.meeshy.ui.component.kit.MeeshyGlassButtonFace
import me.meeshy.ui.component.kit.MeeshyGlassButtonKind
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyKitCatalogBackdrop
import me.meeshy.ui.component.kit.MeeshyKitCatalogEntry
import me.meeshy.ui.component.kit.MeeshyKitCatalogState
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing

private const val STATE_COMPACT = "compact"
private const val STATE_PASTE = "compact-coller"
private const val STATE_LIT_COMPACT = "compact-actif"
private const val STATE_LIGHT = "compact-clair"
private const val STATE_VIEWFINDER = "viseur"
private const val STATE_SCROLL = "defile"
private const val STATE_LABELED = "libelle"
private const val STATE_NARROW = "libelle-etroit"
private const val STATE_TIGHT = "libelle-serre"
private const val STATE_SELECTION = "selection"
private const val STATE_LIT_LABELED = "libelle-actif"
private const val STATE_DIMMED = "grise"
private const val STATE_PRESSED = "presse"

/** Les noms de l'échantillon : des identifiants de développement, pas des textes publiés (fiche K00 §1). */
private object RailNames {
    const val ADD_GROUP = "Ce qu'on pose"
    const val SCENE_GROUP = "La scène et la publication"
    const val VIEWFINDER_GROUP = "Le viseur"
    const val SELECTION_GROUP = "Sélection"
    const val ADD_HEADER = "Ajouter"
    const val SCENE_HEADER = "Scène"
    const val SELECTION_HEADER = "Sélection"
    const val PASTE = "paste"
}

/** Les treize états de K12, ceux d'iOS : les vues de la planche d'abord, puis le défilement, le libellé serré et l'appui. */
internal val entryK12: MeeshyKitCatalogEntry = MeeshyKitCatalogEntry(
    key = "K12",
    name = "MeeshyEdgeRails",
    states = listOf(
        MeeshyKitCatalogState(id = STATE_COMPACT, boardView = "R3", backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_PASTE, boardView = "R3", backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_LIT_COMPACT, boardView = "R3", backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_LIGHT, backdrop = MeeshyKitCatalogBackdrop.Light),
        MeeshyKitCatalogState(id = STATE_VIEWFINDER, boardView = "A8", backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_SCROLL, backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_LABELED, boardView = "I1", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_NARROW, boardView = "I4", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_TIGHT, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_SELECTION, boardView = "I2", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_LIT_LABELED, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_DIMMED, boardView = "I3", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_PRESSED, backdrop = MeeshyKitCatalogBackdrop.Dark),
    ),
)

/**
 * L'échantillon d'un état : les rails dans un cadre de la taille d'une scène de téléphone couché, aux mots de la planche
 * (Texte, Média, Sticker…). Le catalogue montre les rails au repos : ils ne parlent à personne. L'état « presse » montre les
 * visages pressés, ceux qu'un doigt posé fait voir.
 */
@Composable
@Suppress("UNUSED_PARAMETER")
internal fun ContentK12(state: MeeshyKitCatalogState, isPressed: Boolean) {
    if (state.id == STATE_PRESSED) PressedFaces() else Rails(state.id)
}

@Composable
private fun Rails(stateId: String) {
    Box(Modifier.width(FrameWidth).height(frameHeight(stateId))) {
        MeeshyEdgeRails(
            leading = leadingSpec(stateId),
            trailing = trailingSpec(stateId),
            onAction = {},
            presentation = presentation(stateId),
            visibility = if (stateId == STATE_DIMMED) MeeshyEdgeRailsVisibility.Dimmed else MeeshyEdgeRailsVisibility.Shown,
            tone = if (stateId == STATE_LIGHT) MeeshyGlassTone.OnLight else null,
            custom = { _, _ -> MeeshyGlassButtonFace(icon = MeeshyIcons.Copy, kind = MeeshyGlassButtonKind.Active) },
        )
    }
}

@Composable
private fun PressedFaces() {
    val text = railItem("text", "Ajouter un texte", "Texte", MeeshyIcons.TextFields)
    val lit = railItem("sound", "Ajouter un son", "Son", MeeshyIcons.MusicNote, isOn = true)
    Row(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md), verticalAlignment = Alignment.Top) {
        MeeshyGlassButtonFace(icon = MeeshyIcons.TextFields, pressed = true)
        Column(Modifier.width(MeeshyEdgeRailWidth.Regular.dp.dp), verticalArrangement = Arrangement.spacedBy(MeeshyEdgeRailsRecipe.rowSpacing.dp)) {
            MeeshyEdgeRailRowFace(item = text, modifier = Modifier.fillMaxWidth(), pressed = true)
            MeeshyEdgeRailRowFace(item = lit, modifier = Modifier.fillMaxWidth(), pressed = true)
            MeeshyEdgeRailRowFace(item = text, modifier = Modifier.fillMaxWidth(), pressed = false)
        }
    }
}

private val FrameWidth = 340.dp

private fun frameHeight(stateId: String) = when (stateId) {
    STATE_SCROLL -> 280.dp
    STATE_LABELED, STATE_LIT_LABELED, STATE_DIMMED, STATE_NARROW, STATE_TIGHT -> 470.dp
    STATE_SELECTION -> 440.dp
    else -> 400.dp
}

private fun presentation(stateId: String): MeeshyEdgeRailsPresentation = when (stateId) {
    STATE_LABELED, STATE_SELECTION, STATE_LIT_LABELED -> MeeshyEdgeRailsPresentation.Labeled(MeeshyEdgeRailWidth.Regular)
    STATE_NARROW, STATE_DIMMED -> MeeshyEdgeRailsPresentation.Labeled(MeeshyEdgeRailWidth.Narrow)
    STATE_TIGHT -> MeeshyEdgeRailsPresentation.Labeled(MeeshyEdgeRailWidth.Tight)
    else -> MeeshyEdgeRailsPresentation.Compact
}

private fun leadingSpec(stateId: String): MeeshyEdgeRailSpec? = when (stateId) {
    STATE_VIEWFINDER, STATE_SELECTION -> null
    STATE_PASTE -> addRail(withPaste = true, litId = null)
    STATE_LIT_COMPACT -> addRail(withPaste = false, litId = "sticker")
    STATE_LIT_LABELED -> addRail(withPaste = false, litId = "sound")
    STATE_SCROLL -> longRail
    STATE_LABELED, STATE_NARROW, STATE_TIGHT, STATE_DIMMED -> addRail(withPaste = false, litId = null, header = RailNames.ADD_HEADER, count = 8)
    else -> addRail(withPaste = false, litId = null)
}

private fun trailingSpec(stateId: String): MeeshyEdgeRailSpec? = when (stateId) {
    STATE_VIEWFINDER -> viewfinderRail
    STATE_SELECTION -> selectionRail
    STATE_SCROLL, STATE_LABELED, STATE_LIT_LABELED -> null
    else -> sceneRail
}

/** Un outil de l'échantillon : identifiant, phrase lue, mot court, glyphe. */
private class RailTool(val id: String, val label: String, val title: String, val icon: ImageVector)

private val Tools = listOf(
    RailTool("text", "Ajouter un texte", "Texte", MeeshyIcons.TextFields),
    RailTool("media", "Ajouter une photo ou une vidéo", "Média", MeeshyIcons.PhotoLibrary),
    RailTool("sticker", "Ajouter un sticker", "Sticker", MeeshyIcons.Emoji),
    RailTool("sound", "Ajouter un son", "Son", MeeshyIcons.MusicNote),
    RailTool("drawing", "Dessiner", "Dessin", MeeshyIcons.Scribble),
    RailTool("background", "Changer le fond", "Fond", MeeshyIcons.Palette),
    RailTool("mention", "Mentionner quelqu'un", "Mention", MeeshyIcons.Mention),
    RailTool("place", "Ajouter un lieu", "Lieu", MeeshyIcons.Location),
)

private fun railItem(
    id: String,
    label: String,
    title: String?,
    icon: ImageVector,
    isOn: Boolean = false,
    role: MeeshyEdgeRailRole = MeeshyEdgeRailRole.Normal,
): MeeshyEdgeRailItem = MeeshyEdgeRailItem(id = id, label = label, icon = icon, title = title, isOn = isOn, role = role)

private fun entry(item: MeeshyEdgeRailItem): MeeshyEdgeRailEntry = MeeshyEdgeRailEntry.Item(item)

private fun addRail(withPaste: Boolean, litId: String?, header: String? = null, count: Int = 6): MeeshyEdgeRailSpec =
    MeeshyEdgeRailSpec(
        name = RailNames.ADD_GROUP,
        header = header,
        entries = (if (withPaste) listOf<MeeshyEdgeRailEntry>(MeeshyEdgeRailEntry.Custom(RailNames.PASTE)) else emptyList()) +
            Tools.take(count).map { entry(railItem(it.id, it.label, it.title, it.icon, isOn = it.id == litId)) },
    )

private val longRail: MeeshyEdgeRailSpec = MeeshyEdgeRailSpec(
    name = RailNames.ADD_GROUP,
    entries = (0 until LONG_RAIL_COUNT).map { index ->
        entry(railItem("tool-$index", "Outil ${index + 1}", null, MeeshyIcons.RadioUnchecked))
    },
)

private const val LONG_RAIL_COUNT = 14

private val sceneRail: MeeshyEdgeRailSpec = MeeshyEdgeRailSpec(
    name = RailNames.SCENE_GROUP,
    header = RailNames.SCENE_HEADER,
    entries = listOf(
        entry(railItem("preview", "Aperçu de la scène", "Aperçu", MeeshyIcons.Play)),
        entry(railItem("slides", "Les diapos de la scène", "Diapos", MeeshyIcons.Layers)),
        entry(railItem("more", "Plus d'options", "Plus", MeeshyIcons.MoreHorizontal)),
    ),
)

private val viewfinderRail: MeeshyEdgeRailSpec = MeeshyEdgeRailSpec(
    name = RailNames.VIEWFINDER_GROUP,
    entries = listOf(
        entry(railItem("flip", "Retourner la caméra", null, MeeshyIcons.FlipCamera)),
        entry(railItem("flash", "Flash", null, MeeshyIcons.Bolt)),
        MeeshyEdgeRailEntry.Divider,
        entry(railItem("timer", "Minuteur", null, MeeshyIcons.Timer)),
        entry(railItem("grid", "Grille", null, MeeshyIcons.GridView)),
    ),
)

private val selectionRail: MeeshyEdgeRailSpec = MeeshyEdgeRailSpec(
    name = RailNames.SELECTION_GROUP,
    header = RailNames.SELECTION_HEADER,
    entries = listOf(
        entry(railItem("duplicate", "Dupliquer l'objet", "Dupliquer", MeeshyIcons.LibraryAdd)),
        entry(railItem("front", "Mettre l'objet devant", "Devant", MeeshyIcons.FlipToFront)),
        entry(railItem("remove", "Retirer l'objet", "Retirer", MeeshyIcons.Delete, role = MeeshyEdgeRailRole.Destructive)),
    ),
    foot = listOf(
        railItem("undo", "Annuler", null, MeeshyIcons.Undo),
        railItem("redo", "Rétablir", null, MeeshyIcons.Redo),
    ),
)
