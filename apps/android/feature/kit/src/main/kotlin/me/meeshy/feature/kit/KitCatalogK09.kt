package me.meeshy.feature.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Alignment
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyKitCatalogBackdrop
import me.meeshy.ui.component.kit.MeeshyKitCatalogEntry
import me.meeshy.ui.component.kit.MeeshyKitCatalogState
import me.meeshy.ui.component.kit.MeeshyProgressRing
import me.meeshy.ui.component.kit.MeeshyProgressRingTint
import me.meeshy.ui.theme.MeeshyTheme

private const val STATE_PUBLICATION = "publication"
private const val STATE_VIGNETTE = "vignette"
private const val STATE_DECLENCHEUR = "declencheur"
private const val STATE_INDETERMINE = "indetermine"
private const val STATE_FIGE = "fige"
private const val STATE_LIGNE = "ligne"
private const val STATE_THEME = "theme"

/** Les noms de l'échantillon : des identifiants de développement, pas des textes publiés (fiche K00 §1). */
private object RingSampleNames {
    const val PUBLISH = "Publication"
    const val THUMBNAIL = "Vignette"
    const val TRIGGER = "Prise"
    const val SENDING = "Envoi"
    const val LINE = "Téléversement"
}

/** Les sept états de K09 : ceux de la fiche, dans l'ordre de la planche (P1, A7, A9) puis les états sans vue. */
internal val entryK09: MeeshyKitCatalogEntry = MeeshyKitCatalogEntry(
    key = "K09",
    name = "MeeshyProgressRing",
    states = listOf(
        MeeshyKitCatalogState(id = STATE_PUBLICATION, boardView = "P1", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_VIGNETTE, boardView = "A7", backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_DECLENCHEUR, boardView = "A9", backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_INDETERMINE, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_FIGE, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_LIGNE, backdrop = MeeshyKitCatalogBackdrop.Light),
        MeeshyKitCatalogState(id = STATE_THEME, backdrop = MeeshyKitCatalogBackdrop.Light),
    ),
)

/** L'échantillon d'un état : l'anneau seul, sur le fond de son état. Non touchable : l'anneau ne reçoit aucun geste. */
@Composable
internal fun ContentK09(state: MeeshyKitCatalogState, isPressed: Boolean) {
    Box(Modifier.padding(16.dp), contentAlignment = Alignment.Center) {
        when (state.id) {
            STATE_PUBLICATION -> MeeshyProgressRing(progress = 0.62f, label = RingSampleNames.PUBLISH, diameter = 40.dp)
            STATE_VIGNETTE -> MeeshyProgressRing(
                progress = 0.6f,
                label = RingSampleNames.THUMBNAIL,
                diameter = 22.dp,
                scrim = true,
            )
            STATE_DECLENCHEUR -> MeeshyProgressRing(
                progress = 1f,
                label = RingSampleNames.TRIGGER,
                diameter = 102.dp,
                tint = MeeshyProgressRingTint.Solid(MeeshyTheme.tokens.error),
                center = { Box(Modifier.size(20.dp).background(MeeshyTheme.tokens.error)) },
            )
            STATE_INDETERMINE -> MeeshyProgressRing(progress = null, label = RingSampleNames.SENDING, diameter = 44.dp)
            STATE_FIGE -> MeeshyProgressRing(progress = 0.5f, label = RingSampleNames.SENDING, diameter = 44.dp, sweeps = true)
            STATE_LIGNE -> MeeshyProgressRing(progress = 0.4f, label = RingSampleNames.LINE, diameter = 14.dp)
            STATE_THEME -> MeeshyProgressRing(
                progress = 0.4f,
                label = RingSampleNames.LINE,
                diameter = 44.dp,
                tone = MeeshyGlassTone.Theme,
            )
        }
    }
}
