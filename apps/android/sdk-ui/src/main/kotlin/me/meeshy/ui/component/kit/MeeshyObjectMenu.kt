package me.meeshy.ui.component.kit

import androidx.compose.foundation.clickable
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.ui.theme.MeeshyBorder
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing

/**
 * **Le menu d'un objet** (K18) : une colonne de lignes « titre + glyphe » sur un verre dense, la ligne destructive
 * TOUJOURS en dernier et en rouge doux. C'est la face pure : elle ne s'ancre ni ne se ferme, [MeeshyObjectMenuHost] la pose.
 *
 * Atome opaque : l'hôte remet des lignes (valeurs) et reçoit l'`id` choisi par [onSelect]. Le verre est celui de K01
 * (`Dense`, non interactif) ; chaque ligne répond au toucher par un voile d'encre, sans échelle, et se joue en phase de
 * dessin : ses voisines ne se recomposent pas. Une liste vide ne dessine rien.
 *
 * - [width] : sinon 236 dp, et 320 aux grandes polices.
 * - [maxHeight] : la colonne défile dans cette hauteur, le verre ne bouge pas.
 * - [pressedItemId] : fige une ligne pressée (le catalogue).
 *
 * Pendant iOS : `MeeshyObjectMenu`.
 */
@Composable
public fun MeeshyObjectMenu(
    items: List<MeeshyObjectMenuItem>,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
    header: String? = null,
    tone: MeeshyGlassTone? = null,
    pressedItemId: String? = null,
    width: Dp? = null,
    maxHeight: Dp? = null,
) {
    MeeshyObjectMenuPanel(
        items = items,
        onSelect = onSelect,
        modifier = modifier,
        header = header,
        tone = tone,
        pressedItemId = pressedItemId,
        width = width,
        maxHeight = maxHeight,
        firstRowFocus = null,
        onNaturalHeight = null,
    )
}

/**
 * La face et ce que l'hôte lui demande en plus : le focus de la première ligne, et la hauteur NATURELLE de la colonne,
 * mesurée après la première pose (l'hôte corrige son estimation sans animation).
 */
@Composable
internal fun MeeshyObjectMenuPanel(
    items: List<MeeshyObjectMenuItem>,
    onSelect: (String) -> Unit,
    modifier: Modifier,
    header: String?,
    tone: MeeshyGlassTone?,
    pressedItemId: String?,
    width: Dp?,
    maxHeight: Dp?,
    firstRowFocus: FocusRequester?,
    onNaturalHeight: ((Int) -> Unit)?,
) {
    val rows = remember(items) { MeeshyObjectMenuOrder.resolve(items) }
    val chrome = MeeshyObjectMenuChrome.resolve(rows.size, header, MeeshyObjectMenuBackdrop.Clear)
    if (!chrome.showsMenu) return
    val shape = remember { RoundedCornerShape(MeeshyRadius.lg) }
    val fontScale = LocalDensity.current.fontScale
    val resolvedWidth = width ?: MeeshyObjectMenuRecipe.width(MeeshyObjectMenuRecipe.isAccessibilitySize(fontScale)).dp
    val scroll = rememberScrollState()
    val bounded = if (maxHeight != null) Modifier.height(maxHeight).verticalScroll(scroll) else Modifier
    val keyboardDriven = remember { mutableStateOf(false) }
    val measured = if (onNaturalHeight != null) Modifier.onSizeChanged { onNaturalHeight(it.height) } else Modifier
    MeeshyGlass(
        modifier = modifier.width(resolvedWidth).testTag(MeeshyObjectMenuTags.MENU),
        shape = shape,
        tone = tone ?: LocalMeeshyGlassTone.current,
        density = MeeshyGlassDensity.Dense,
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .onPreviewKeyEvent {
                    if (!keyboardDriven.value) keyboardDriven.value = true
                    false
                }
                .then(bounded)
                .then(measured),
        ) {
            if (chrome.showsHeader && header != null) MeeshyObjectMenuHeader(header)
            rows.forEachIndexed { index, item ->
                MeeshyObjectMenuRow(
                    item = item,
                    isFrozenPressed = item.id == pressedItemId,
                    showsDivider = index > 0,
                    focusRequester = if (index == 0) firstRowFocus else null,
                    showsFocus = keyboardDriven,
                    onSelect = onSelect,
                )
            }
        }
    }
}

@Composable
private fun MeeshyObjectMenuHeader(title: String) {
    Text(
        text = title,
        color = MeeshyMediaChromeColors.OnMediaMuted,
        fontSize = MeeshyFontSize.small,
        fontWeight = FontWeight.SemiBold,
        maxLines = 2,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = MeeshySpacing.mdPlus, end = MeeshySpacing.mdPlus, top = MeeshySpacing.md, bottom = MeeshySpacing.xs)
            .testTag(MeeshyObjectMenuTags.HEADER)
            .semantics { heading() },
    )
}

/**
 * Une ligne qui se touche : son nom, son indication, et le toucher relâché dans la ligne (en sortir annule). Sans rappel
 * dans son état et stable, elle se saute à la recomposition : une ligne pressée ne rend pas ses voisines. Le titre est au
 * bord de début, le glyphe au bord de fin (la rangée retourne en RTL) ; le voile d'encre répond à l'appui (22 %), au
 * survol et au focus clavier (12 %), lus en phase de dessin seulement. Le focus posé à l'ouverture ne se voit qu'une fois
 * le clavier utilisé : au doigt, rien ne s'allume avant le toucher.
 */
@Composable
private fun MeeshyObjectMenuRow(
    item: MeeshyObjectMenuItem,
    isFrozenPressed: Boolean,
    showsDivider: Boolean,
    focusRequester: FocusRequester?,
    showsFocus: State<Boolean>,
    onSelect: (String) -> Unit,
) {
    val interaction = remember { MutableInteractionSource() }
    val pressed = interaction.collectIsPressedAsState()
    val hovered = interaction.collectIsHoveredAsState()
    val focused = interaction.collectIsFocusedAsState()
    val ink = if (item.role == MeeshyObjectMenuRole.Destructive) MeeshyPalette.ErrorSoft else MeeshyMediaChromeColors.OnMedia
    val veil = MeeshyMediaChromeColors.OnMedia
    val focusing = if (focusRequester != null) Modifier.focusRequester(focusRequester) else Modifier
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = MeeshyObjectMenuRecipe.ROW_HEIGHT.dp)
            .drawBehind {
                val opacity = when {
                    isFrozenPressed || pressed.value -> MeeshyGlassButtonRecipe.SOFT_PRESSED_OPACITY
                    hovered.value || (focused.value && showsFocus.value) -> MeeshyGlassButtonRecipe.SOFT_REST_OPACITY
                    else -> 0f
                }
                if (opacity > 0f) drawRect(veil.copy(alpha = opacity))
                if (showsDivider) {
                    drawRect(
                        color = veil.copy(alpha = MeeshyObjectMenuRecipe.DIVIDER_OPACITY),
                        size = Size(size.width, MeeshyBorder.regular.toPx()),
                    )
                }
            }
            .then(focusing)
            .hoverable(interaction)
            .clickable(
                interactionSource = interaction,
                indication = null,
                onClickLabel = item.hint,
                role = Role.Button,
                onClick = { onSelect(item.id) },
            )
            .padding(horizontal = MeeshySpacing.mdPlus)
            .testTag(MeeshyObjectMenuTags.row(item.id)),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = item.title,
            color = ink,
            fontSize = MeeshyFontSize.body,
            fontWeight = FontWeight.Medium,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        item.icon?.let { icon ->
            Icon(icon, contentDescription = null, tint = ink, modifier = Modifier.size(MeeshyIconSize.lg))
        }
    }
}

/** Les repères de test du menu : jamais lus par le produit. */
internal object MeeshyObjectMenuTags {
    const val MENU: String = "meeshy-object-menu"
    const val HEADER: String = "meeshy-object-menu-header"
    const val SCRIM: String = "meeshy-object-menu-scrim"

    fun row(id: String): String = "meeshy-object-menu-row-$id"
}
