package me.meeshy.ui.component.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalTextStyle
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyFontSize

private val BarShape = RoundedCornerShape(percent = 50)

/**
 * **La barre collée au clavier** (K17) : une capsule de verre (K01, au ton passé en paramètre) qui porte les outils du
 * champ, boutons ronds de K02 emboîtés, et « OK » au bord de fin, la capsule pleine de K16. Aucune légende, aucun titre
 * peint : le nom de la barre ([label]) et celui de chaque outil vivent dans l'accessibilité.
 *
 * - Un outil à panneau est annoncé développé ou réduit, et blanc (actif) quand son panneau est ouvert ([openItem]) ; une
 *   action simple ne l'est jamais. Un outil désactivé n'a ni action ni haptique (K02). L'haptique est celle de K02 et de la
 *   capsule : K17 n'en ajoute aucune.
 * - « OK » grandit sur une ligne avec la taille de police jusqu'à 1,35, puis passe en coche quand la rangée ne tient plus
 *   ([MeeshyKeyboardBarFit]) : son nom reste dit.
 * - Cinq outils au plus. Sans outil, la capsule épouse « OK ». Bornée à [maxWidth] et centrée sur grand écran.
 * - [glyph] remplace l'icône d'un outil et reçoit l'encre : le « Aa », la pastille de couleur.
 *
 * Une feuille de la composition : elle ne lit aucun état, donc ni la frappe, ni le mouvement du clavier, ni un réglage du
 * panneau ne la recomposent. Pendant iOS : `MeeshyKeyboardBar`.
 */
@Composable
public fun MeeshyKeyboardBar(
    label: String,
    items: List<MeeshyKeyboardDockItem>,
    openItem: String?,
    confirm: MeeshyKeyboardDockConfirm,
    modifier: Modifier = Modifier,
    tone: MeeshyGlassTone = MeeshyGlassTone.Deep,
    maxWidth: Dp = MeeshyKeyboardDockRecipe.MAX_BAR_WIDTH.dp,
    onItem: (String) -> Unit = {},
    glyph: (@Composable (id: String, size: Dp) -> Unit)? = null,
) {
    require(label.isNotEmpty()) { "MeeshyKeyboardBar : le nom de la barre est obligatoire et non vide" }
    val tools = remember(items) { MeeshyKeyboardDockRule.visibleItems(items) }
    val system = LocalDensity.current
    val capped = remember(system) { Density(system.density, minOf(system.fontScale, MeeshyKeyboardDockRecipe.MAX_FONT_SCALE)) }
    CompositionLocalProvider(LocalDensity provides capped) {
        BoxWithConstraints(
            modifier = modifier.fillMaxWidth().padding(horizontal = MeeshyKeyboardDockRecipe.edge.dp),
            contentAlignment = Alignment.Center,
        ) {
            val available = minOf(maxWidth.value, this.maxWidth.value)
            val display = MeeshyKeyboardBarFit.display(available, tools.size, rememberTitleWidth(confirm.title))
            ProvideMeeshyGlassTone(tone) {
                MeeshyGlass(
                    modifier = Modifier
                        .width(available.dp)
                        .height(MeeshyKeyboardDockRecipe.barHeight.dp)
                        .pointerInput(Unit) {}
                        .semantics {
                            contentDescription = label
                            isTraversalGroup = true
                        },
                    shape = BarShape,
                    tone = tone,
                    density = MeeshyGlassDensity.Regular,
                ) {
                    BarRow(tools, openItem, confirm, display, onItem, glyph)
                }
            }
        }
    }
}

/** Les outils répartis d'un bord à l'autre, « OK » au bord de fin (le bord de début à droite, en RTL). */
@Composable
private fun BarRow(
    tools: List<MeeshyKeyboardDockItem>,
    openItem: String?,
    confirm: MeeshyKeyboardDockConfirm,
    display: MeeshyKeyboardBarFit.Display,
    onItem: (String) -> Unit,
    glyph: (@Composable (id: String, size: Dp) -> Unit)?,
) {
    Row(
        modifier = Modifier.fillMaxSize().padding(MeeshyKeyboardDockRecipe.barPadding.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = if (tools.isEmpty()) Arrangement.End else Arrangement.SpaceBetween,
    ) {
        tools.forEach { item -> Tool(item, isOpen = item.id == openItem, onItem = onItem, glyph = glyph) }
        val isCheck = display == MeeshyKeyboardBarFit.Display.Check
        MeeshyModeCapsule(
            title = confirm.title,
            onClick = { confirm.perform() },
            icon = if (isCheck) MeeshyIcons.Check else null,
            kind = MeeshyModeCapsuleKind.Solid,
            display = if (isCheck) MeeshyModeCapsuleDisplay.Glyph else MeeshyModeCapsuleDisplay.Title,
            hint = confirm.hint,
            enabled = confirm.isEnabled,
            accessibleName = confirm.label,
        )
    }
}

/** Un outil : le bouton rond de K02, développé ou réduit s'il ouvre un panneau, jamais de légende. */
@Composable
private fun Tool(
    item: MeeshyKeyboardDockItem,
    isOpen: Boolean,
    onItem: (String) -> Unit,
    glyph: (@Composable (id: String, size: Dp) -> Unit)?,
) {
    val activation = remember(item.opensPanel, isOpen) {
        if (item.opensPanel) MeeshyGlassButtonActivation.Expanded(isOpen) else MeeshyGlassButtonActivation.None
    }
    val tap = { onItem(item.id) }
    val expandable = if (item.opensPanel && item.isEnabled) {
        Modifier.semantics {
            if (isOpen) {
                collapse {
                    tap()
                    true
                }
            } else {
                expand {
                    tap()
                    true
                }
            }
        }
    } else {
        Modifier
    }
    MeeshyGlassButton(
        label = item.label,
        onClick = tap,
        modifier = expandable,
        hint = item.hint,
        value = item.value,
        activation = activation,
        enabled = item.isEnabled,
    ) { size ->
        if (glyph != null) glyph(item.id, size) else Icon(imageVector = item.icon, contentDescription = null, modifier = Modifier.size(size))
    }
}

/**
 * La largeur peinte du titre de « OK », à la taille de police bornée, en dp : mesurée dans le style que la capsule peint
 * (la police du thème, 15 gras), jamais dans une police de repli plus étroite.
 */
@Composable
private fun rememberTitleWidth(title: String): Float {
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val base = LocalTextStyle.current
    return remember(title, measurer, density, base) {
        val widthPx = measurer.measure(
            text = title,
            style = base.merge(TextStyle(fontSize = MeeshyFontSize.body, fontWeight = FontWeight.Bold)),
            maxLines = 1,
        ).size.width
        widthPx / density.density
    }
}
