package me.meeshy.ui.component.bubble

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.reading.focal.FocalOwnStripe

internal const val FLAT_ROW_OWN_STRIPE_TAG = "flatRowOwnStripe"

/**
 * Le repère de MES messages en rangée plate (#25144, décision porteur 2026-12-20) : une rangée plate n'a ni bulle ni
 * côté, sans repère rien ne dit qui parle. Un liseré de 2,5 dp (`FocalOwnStripe.WIDTH`, la largeur du filet d'une
 * citation) au bord d'attaque de la rangée, à l'[accent] de la conversation — lu, jamais écrit en dur.
 *
 * Il couvre toute la hauteur de la rangée, marges verticales comprises, hors l'air de tête de suite que l'hôte pose au
 * dessus : deux rangées de ma suite se touchent, donc le liseré est continu de ma première à ma dernière, et il s'arrête
 * à l'air qui sépare deux suites. Décoratif : aucun mot pour la voix, aucun toucher (le nœud ne garde que sa marque de test).
 * Posé DANS le calque d'opacité de la rangée, il suit l'envoi en cours à 0,7 (#25133).
 */
@Composable
internal fun BoxScope.FlatRowOwnStripe(accent: Color) {
    Box(
        Modifier
            .matchParentSize()
            .wrapContentWidth(Alignment.Start)
            .width(FocalOwnStripe.WIDTH.toFloat().dp)
            .clearAndSetSemantics { testTag = FLAT_ROW_OWN_STRIPE_TAG }
            .background(accent),
    )
}
