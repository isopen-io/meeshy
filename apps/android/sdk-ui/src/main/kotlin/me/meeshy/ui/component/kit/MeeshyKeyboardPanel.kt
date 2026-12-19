package me.meeshy.ui.component.kit

import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme

/**
 * **Le panneau qui remplace le clavier** (K17) : la surface sombre opaque de K15, toute la largeur, à la hauteur que le
 * dock lui donne (celle du clavier). Son contenu défile en colonne et ne renvoie jamais le clavier ; il est nommé par
 * [label] (le nom de l'outil ouvert), annoncé à l'ouverture.
 *
 * L'hôte fournit le contenu (K03, K04, K05, K07, polices, fonds) : le panneau n'en sait rien. Le bas du contenu laisse
 * [safeBottom], au moins 14. Un toucher dans le panneau ne traverse pas jusqu'à l'hôte. Pendant iOS : `MeeshyKeyboardPanel`.
 */
@Composable
public fun MeeshyKeyboardPanel(
    label: String,
    modifier: Modifier = Modifier,
    safeBottom: Dp = 0.dp,
    content: @Composable ColumnScope.() -> Unit,
) {
    require(label.isNotEmpty()) { "MeeshyKeyboardPanel : le nom du panneau est obligatoire et non vide" }
    MeeshyTheme(darkTheme = true) {
        Box(
            modifier = modifier
                .background(MeeshyPalette.Indigo950)
                .pointerInput(Unit) {}
                .semantics {
                    paneTitle = label
                    isTraversalGroup = true
                },
        ) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(
                        start = MeeshyKeyboardDockRecipe.panelHorizontalPadding.dp,
                        end = MeeshyKeyboardDockRecipe.panelHorizontalPadding.dp,
                        top = MeeshyKeyboardDockRecipe.panelVerticalPadding.dp,
                        bottom = MeeshyKeyboardDockRecipe.panelBottom(safeBottom.value).dp,
                    ),
                verticalArrangement = Arrangement.spacedBy(MeeshyKeyboardDockRecipe.panelGap.dp),
                content = content,
            )
        }
    }
}

/**
 * Le contenu du panneau d'un outil : quand l'outil change, l'ancien contenu se fond dans le nouveau en 150 ms, dans la
 * même coque (jamais redessinée) et à la même hauteur.
 */
@Composable
internal fun MeeshyKeyboardPanelContent(panelId: String, content: @Composable ColumnScope.(String) -> Unit) {
    Crossfade(
        targetState = panelId,
        animationSpec = tween(MeeshyKeyboardDockRecipe.PANEL_FADE_MILLIS),
        label = "meeshyKeyboardPanel",
    ) { id ->
        Column(
            verticalArrangement = Arrangement.spacedBy(MeeshyKeyboardDockRecipe.panelGap.dp),
        ) { content(id) }
    }
}
