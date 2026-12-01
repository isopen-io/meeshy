package me.meeshy.feature.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyKitCatalogBackdrop
import me.meeshy.ui.component.kit.MeeshyKitCatalogEntry
import me.meeshy.ui.component.kit.MeeshyKitCatalogState
import me.meeshy.ui.component.kit.MeeshyProgressRing
import me.meeshy.ui.component.kit.MeeshyProgressRingTint
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshyTheme

private const val STATE_PUBLICATION = "publication"
private const val STATE_VIGNETTE = "vignette"
private const val STATE_DECLENCHEUR = "declencheur"
private const val STATE_INDETERMINE = "indetermine"
private const val STATE_FIGE = "fige"
private const val STATE_LIGNE = "ligne"
private const val STATE_THEME = "theme"

/** Le diamètre du déclencheur de A9, mesuré sur la planche : aucun jeton ne le porte (iOS le pose en littéral). */
private val TriggerDiameter: Dp = 102.dp

/** Les noms de l'échantillon : des identifiants de développement, pas des textes publiés (fiche K00 §1). Ceux d'iOS. */
private object RingSampleNames {
    const val PUBLISH = "Publication"
    const val SENDING = "Envoi"
    const val RECORDING = "Enregistrement"
    const val ADDING = "Ajout"
    const val PREPARING = "Préparation…"
    const val EXPORT = "Export"
}

/** Les sept états de K09, ceux d'iOS (`MeeshyKitCatalog+K09.swift`) : mêmes identifiants, mêmes vues, mêmes fonds. */
internal val entryK09: MeeshyKitCatalogEntry = MeeshyKitCatalogEntry(
    key = "K09",
    name = "MeeshyProgressRing",
    states = listOf(
        MeeshyKitCatalogState(id = STATE_PUBLICATION, boardView = "P1", backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_VIGNETTE, boardView = "A7", backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_DECLENCHEUR, boardView = "A9", backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_INDETERMINE, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_FIGE, backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = STATE_LIGNE, backdrop = MeeshyKitCatalogBackdrop.Light),
        MeeshyKitCatalogState(id = STATE_THEME, backdrop = MeeshyKitCatalogBackdrop.Light),
    ),
)

/**
 * L'échantillon d'un état, aux mesures de la planche et aux valeurs d'iOS : P1 (40 sur le fond de marque, 62 %), A7 (22,
 * « 60 », sur un disque d'ombre), A9 (102, arc rouge qui avance, carré d'arrêt en `center`, aucun balayage : la loi 13
 * n'en pose pas sur un arc qui avance), puis l'indéterminé, le figé balayé, la ligne décorative sous 22 et le ton `Theme`
 * en dégradé. Non touchable : l'anneau ne reçoit aucun geste.
 */
@Composable
@Suppress("UNUSED_PARAMETER")
internal fun ContentK09(state: MeeshyKitCatalogState, isPressed: Boolean) {
    when (state.id) {
        STATE_PUBLICATION -> MeeshyProgressRing(
            progress = 0.62f,
            label = RingSampleNames.PUBLISH,
            diameter = MeeshyControlSize.large,
        )
        STATE_VIGNETTE -> MeeshyProgressRing(
            progress = 0.6f,
            label = RingSampleNames.SENDING,
            diameter = MeeshyIconSize.xxl,
            scrim = true,
        )
        STATE_DECLENCHEUR -> MeeshyProgressRing(
            progress = 0.45f,
            label = RingSampleNames.RECORDING,
            diameter = TriggerDiameter,
            tint = MeeshyProgressRingTint.Solid(MeeshyTheme.tokens.error),
            center = {
                Box(
                    Modifier
                        .size(MeeshyIconSize.xxxl)
                        .background(MeeshyTheme.tokens.error, RoundedCornerShape(MeeshyRadius.xs)),
                )
            },
        )
        STATE_INDETERMINE -> MeeshyProgressRing(
            progress = null,
            label = RingSampleNames.ADDING,
            valueText = RingSampleNames.PREPARING,
        )
        STATE_FIGE -> MeeshyProgressRing(progress = 0.9f, label = RingSampleNames.EXPORT, sweeps = true)
        STATE_LIGNE -> MeeshyProgressRing(
            progress = 0.3f,
            label = null,
            diameter = MeeshyIconSize.sm,
            tone = MeeshyGlassTone.Theme,
        )
        else -> MeeshyProgressRing(
            progress = 0.7f,
            label = RingSampleNames.SENDING,
            tint = MeeshyProgressRingTint.Gradient(listOf(MeeshyPalette.Indigo400, MeeshyPalette.Indigo700)),
            tone = MeeshyGlassTone.Theme,
        )
    }
}
