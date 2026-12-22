package me.meeshy.app.calls

import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette

/**
 * Les jetons de l'écran d'appel : blanc sur un fond sombre ÉPINGLÉ, quel que soit le thème
 * de l'appareil (FaceTime / WhatsApp). Dérivés de [MeeshyPalette] ; aucun ne suit le thème
 * clair, sans quoi les libellés blancs se poseraient sur du blanc.
 */
internal object CallPalette {
    val Base: Color = MeeshyPalette.SurfaceDarkBase
    val Deep: Color = MeeshyPalette.SurfaceDarkDeep
    val Raised: Color = MeeshyPalette.SurfaceDarkRaised

    val Ink: Color = MeeshyMediaChromeColors.OnMedia
    val InkSecondary: Color = MeeshyMediaChromeColors.OnMediaSecondary
    val InkMuted: Color = MeeshyMediaChromeColors.OnMediaMuted

    val Accept: Color = MeeshyPalette.Success
    /** #25625 — l'encre posée sur le vert [Accept] : indigo950 (8,3:1), la tenue `confirm` du web (D-267) et iOS. */
    val OnAccept: Color = MeeshyPalette.Indigo950
    val Decline: Color = MeeshyPalette.Error
    val Brand: Color = MeeshyPalette.Indigo400
    val BrandDeep: Color = MeeshyPalette.Indigo500

    val Veil: Color = Color.Black

    /** L'encre du verre posé sur un contenu clair (loi 3, `.glass.onlight` de la planche) : la surface sombre relevée. */
    val OnLightGlass: Color = Raised

    /** L'encre d'un glyphe ou d'un libellé posé sur un aplat d'appel : foncée sur le vert, blanche ailleurs (#25625). */
    fun inkOn(fill: Color): Color = if (fill == Accept) OnAccept else Ink

    /** Le dégradé de fond, du coin haut-gauche au coin bas-droit. */
    fun background(): Brush = Brush.linearGradient(listOf(Base, Deep, Raised))

    /** Le voile qui garde le chrome blanc lisible par-dessus le visage du contact. */
    fun veil(): Brush = Brush.verticalGradient(
        listOf(Veil.copy(alpha = 0.7f), Veil.copy(alpha = 0.15f), Veil.copy(alpha = 0.7f)),
    )
}
