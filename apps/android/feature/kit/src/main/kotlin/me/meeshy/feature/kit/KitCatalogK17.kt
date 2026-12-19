package me.meeshy.feature.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import me.meeshy.ui.component.kit.LocalMeeshyModeFixedPress
import me.meeshy.ui.component.kit.MeeshyGlass
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyKeyboardDock
import me.meeshy.ui.component.kit.MeeshyKeyboardDockConfirm
import me.meeshy.ui.component.kit.MeeshyKeyboardDockInput
import me.meeshy.ui.component.kit.MeeshyKeyboardDockItem
import me.meeshy.ui.component.kit.MeeshyKeyboardDockRecipe
import me.meeshy.ui.component.kit.MeeshyKeyboardDockState
import me.meeshy.ui.component.kit.MeeshyKeyboardInsets
import me.meeshy.ui.component.kit.MeeshyKitCatalogBackdrop
import me.meeshy.ui.component.kit.MeeshyKitCatalogEntry
import me.meeshy.ui.component.kit.MeeshyKitCatalogState
import me.meeshy.ui.component.kit.rememberMeeshyKeyboardDockState
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing

private const val STATE_BAR = "barre"
private const val STATE_OPEN_TOOL = "outil-ouvert"
private const val STATE_PANEL = "panneau"
private const val STATE_BAND = "bande"
private const val STATE_TWO_ACTIONS = "deux-actions"
private const val STATE_NO_TOOL = "sans-outil"
private const val STATE_CHECK = "coche"
private const val STATE_DISABLED = "desactive"
private const val STATE_LIGHT = "clair"
private const val STATE_NO_KEYBOARD = "sans-clavier"
private const val STATE_WIDE = "large"

/** Les noms de l'échantillon : des identifiants de développement, pas des textes publiés (fiche K00 §1). */
private object DockSampleNames {
    const val BAR = "Barre du texte"
    const val OK = "OK"
    const val OK_LABEL = "Valider le texte"
    const val OK_HINT = "Termine l'écriture et rend la scène"
    const val FONT = "Police et effet"
    const val COLOR = "Couleur et contour"
    const val ALIGN = "Alignement"
    const val SURFACE = "Fond et cadre"
    const val LANGUAGE = "Langue"
    const val MENTION = "Mentionner"
    const val TAG = "Ajouter un mot-clé"
    const val FIELD = "Texte de démonstration"
    val BAND = listOf("Alice", "Bastien", "Chloé")
}

private const val FONT_ID = "font"
private const val COLOR_ID = "color"
private const val ALIGN_ID = "align"
private const val SURFACE_ID = "surface"
private const val LANGUAGE_ID = "language"
private const val MENTION_ID = "mention"
private const val TAG_ID = "tag"

private val SampleHeight: Dp = 560.dp
private val SampleWidth: Dp = 390.dp
private val CheckWidth: Dp = 296.dp
private val WideWidth: Dp = 820.dp
private val BoardWindowHeight: Dp = 844.dp
private const val PANEL_ROWS = 3

/** Les onze états de K17, ceux d'iOS : les vues de la planche d'abord, puis les états que le code porte sans vue. */
internal val entryK17: MeeshyKitCatalogEntry = MeeshyKitCatalogEntry(
    key = "K17",
    name = "MeeshyKeyboardDock",
    states = listOf(
        MeeshyKitCatalogState(id = STATE_BAR, boardView = "A1", backdrop = MeeshyKitCatalogBackdrop.Media, isTouchable = true),
        MeeshyKitCatalogState(id = STATE_OPEN_TOOL, boardView = "A3", backdrop = MeeshyKitCatalogBackdrop.Media, isTouchable = true),
        MeeshyKitCatalogState(id = STATE_PANEL, boardView = "A2", backdrop = MeeshyKitCatalogBackdrop.Media, isTouchable = true),
        MeeshyKitCatalogState(id = STATE_BAND, boardView = "A5", backdrop = MeeshyKitCatalogBackdrop.Media, isTouchable = true),
        MeeshyKitCatalogState(id = STATE_TWO_ACTIONS, boardView = "S7", backdrop = MeeshyKitCatalogBackdrop.Media, isTouchable = true),
        MeeshyKitCatalogState(id = STATE_NO_TOOL, backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_CHECK, backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_DISABLED, backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_LIGHT, backdrop = MeeshyKitCatalogBackdrop.Light),
        MeeshyKitCatalogState(id = STATE_NO_KEYBOARD, backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_WIDE, boardView = "O11", backdrop = MeeshyKitCatalogBackdrop.Media),
    ),
)

/** Un clavier immobile : le bloc neutre de la hauteur retenue que montrent les instantanés, ou aucun (0). */
private class StaticKeyboard(private val height: Float) : MeeshyKeyboardInsets {
    override fun bottom(density: Density): Float = height

    override fun target(density: Density): Float = height
}

/**
 * L'échantillon d'un état : un bloc d'hôte, la bande, la barre et, dessous, un bloc neutre de la hauteur du clavier retenu
 * (ou le panneau qui le remplace). Les outils basculent au toucher, par la loi du dock.
 *
 * Les états qui se touchent portent aussi un VRAI champ dans le bloc d'hôte : le toucher, c'est lever le clavier réel, la
 * barre du dock s'y colle et les outils remplacent le clavier par leur panneau. Pendant l'écriture, la composition statique
 * s'efface ; au repos (et dans les instantanés), le champ vide ne peint rien. La tuile « pressée » fige l'appui de « OK ».
 */
@Composable
internal fun ContentK17(state: MeeshyKitCatalogState, isPressed: Boolean) {
    CompositionLocalProvider(LocalMeeshyModeFixedPress provides if (isPressed) true else null) {
        DockSample(stateId = state.id, hasField = state.isTouchable)
    }
}

@Composable
private fun DockSample(stateId: String, hasField: Boolean) {
    var input: MeeshyKeyboardDockInput by remember(stateId) { mutableStateOf(initialInput(stateId)) }
    var isEditing by remember(stateId) { mutableStateOf(false) }
    val focus = LocalFocusManager.current
    val items = remember(stateId) { sampleItems(stateId) }
    val confirm = remember(stateId, focus) {
        MeeshyKeyboardDockConfirm(
            title = DockSampleNames.OK,
            label = DockSampleNames.OK_LABEL,
            action = { focus.clearFocus() },
            hint = DockSampleNames.OK_HINT,
            isEnabled = stateId != STATE_DISABLED,
        )
    }
    val staticKeyboard = remember(stateId) { StaticKeyboard(if (stateId == STATE_NO_KEYBOARD) 0f else MeeshyKeyboardDockRecipe.FALLBACK_KEYBOARD_HEIGHT) }
    val keyboardHeight = MeeshyKeyboardDockRecipe.FALLBACK_KEYBOARD_HEIGHT.dp
    val dockState = rememberMeeshyKeyboardDockState()

    Box(Modifier.size(width(stateId), SampleHeight)) {
        Host(stateId = stateId, hasField = hasField, dockState = dockState, onEditing = { isEditing = it })
        if (!isEditing && stateId != STATE_NO_KEYBOARD && input == MeeshyKeyboardDockInput.Keyboard) {
            Box(
                Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .height(keyboardHeight)
                    .background(MeeshyMediaChromeColors.MediaBackdrop.copy(alpha = NEUTRAL_KEYBOARD_ALPHA)),
            )
        }
        MeeshyKeyboardDock(
            label = DockSampleNames.BAR,
            items = items,
            input = input,
            onInputChange = { input = it },
            confirm = confirm,
            state = dockState,
            tone = if (stateId == STATE_LIGHT) MeeshyGlassTone.OnLight else MeeshyGlassTone.Deep,
            keyboard = if (isEditing) null else staticKeyboard,
            windowHeight = BoardWindowHeight,
            above = if (stateId == STATE_BAND) BandSlot else null,
        ) { id ->
            val name = items.firstOrNull { it.id == id }?.label ?: id
            repeat(PANEL_ROWS) { row ->
                Text(
                    text = "$name ${row + 1}",
                    color = MeeshyMediaChromeColors.OnMedia,
                    fontSize = MeeshyFontSize.body,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }
}

private const val NEUTRAL_KEYBOARD_ALPHA = 0.6f

/**
 * Le bloc d'hôte : la scène finit 14 au-dessus du dock (la réserve qu'il publie), lue en phase de mesure (aucune
 * recomposition pendant que le clavier glisse).
 */
@Composable
private fun Host(stateId: String, hasField: Boolean, dockState: MeeshyKeyboardDockState, onEditing: (Boolean) -> Unit) {
    var text by remember(stateId) { mutableStateOf("") }
    Box(
        modifier = Modifier
            .fillMaxSize()
            .layout { measurable, constraints ->
                val reserve = (dockState.reserve(this) * density).roundToInt()
                val height = (constraints.maxHeight - reserve).coerceAtLeast(0)
                val placeable = measurable.measure(constraints.copy(minHeight = height, maxHeight = height))
                layout(placeable.width, constraints.maxHeight) { placeable.place(0, 0) }
            }
            .padding(
                start = MeeshyKeyboardDockRecipe.edge.dp,
                top = MeeshyKeyboardDockRecipe.edge.dp,
                end = MeeshyKeyboardDockRecipe.edge.dp,
            )
            .background(MeeshyMediaChromeColors.ChromeFill, RoundedCornerShape(MeeshyRadius.xxl)),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = MeeshyIcons.TextFields,
            contentDescription = null,
            modifier = Modifier.size(MeeshyIconSize.hero),
            tint = MeeshyMediaChromeColors.OnMediaMuted,
        )
        if (hasField) {
            BasicTextField(
                value = text,
                onValueChange = { text = it },
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = MeeshyControlSize.tapTarget)
                    .padding(horizontal = MeeshySpacing.lg)
                    .onFocusChanged { onEditing(it.isFocused) }
                    .semantics { contentDescription = DockSampleNames.FIELD },
                textStyle = TextStyle(
                    color = MeeshyMediaChromeColors.OnMedia,
                    fontSize = MeeshyFontSize.body,
                    textAlign = TextAlign.Center,
                ),
                cursorBrush = SolidColor(MeeshyMediaChromeColors.OnMedia),
            )
        }
    }
}

/** L'emplacement `above` de l'état `bande` : une valeur stable, jamais réécrite à chaque composition. */
private val BandSlot: @Composable () -> Unit = { Band() }

/** La bande d'A5 : trois mentions de verre, posées par l'hôte dans l'emplacement `above`. */
@Composable
private fun Band() {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = MeeshyKeyboardDockRecipe.edge.dp),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        DockSampleNames.BAND.forEach { name ->
            MeeshyGlass(shape = RoundedCornerShape(MeeshyRadius.pill), tone = MeeshyGlassTone.Deep) {
                Box(
                    modifier = Modifier
                        .heightIn(min = MeeshyControlSize.tapTarget)
                        .padding(horizontal = MeeshySpacing.lg),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = name,
                        color = MeeshyMediaChromeColors.OnMedia,
                        fontSize = MeeshyFontSize.body,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }
        }
    }
}

private fun width(stateId: String): Dp = when (stateId) {
    STATE_CHECK -> CheckWidth
    STATE_WIDE -> WideWidth
    else -> SampleWidth
}

private fun initialInput(stateId: String): MeeshyKeyboardDockInput = when (stateId) {
    STATE_OPEN_TOOL -> MeeshyKeyboardDockInput.Panel(COLOR_ID)
    STATE_PANEL -> MeeshyKeyboardDockInput.Panel(FONT_ID)
    else -> MeeshyKeyboardDockInput.Keyboard
}

private fun sampleItems(stateId: String): List<MeeshyKeyboardDockItem> = when (stateId) {
    STATE_TWO_ACTIONS -> listOf(
        MeeshyKeyboardDockItem(MENTION_ID, DockSampleNames.MENTION, MeeshyIcons.Mention, opensPanel = false),
        MeeshyKeyboardDockItem(TAG_ID, DockSampleNames.TAG, MeeshyIcons.Tag, opensPanel = false),
    )
    STATE_NO_TOOL -> emptyList()
    STATE_CHECK -> tools() + MeeshyKeyboardDockItem(LANGUAGE_ID, DockSampleNames.LANGUAGE, MeeshyIcons.Globe)
    STATE_DISABLED -> listOf(tools().first().copy(isEnabled = false)) + tools().drop(1)
    else -> tools()
}

private fun tools(): List<MeeshyKeyboardDockItem> = listOf(
    MeeshyKeyboardDockItem(FONT_ID, DockSampleNames.FONT, MeeshyIcons.TextFields),
    MeeshyKeyboardDockItem(COLOR_ID, DockSampleNames.COLOR, MeeshyIcons.Palette),
    MeeshyKeyboardDockItem(ALIGN_ID, DockSampleNames.ALIGN, MeeshyIcons.AlignLeft),
    MeeshyKeyboardDockItem(SURFACE_ID, DockSampleNames.SURFACE, MeeshyIcons.CheckBoxBlank),
)
