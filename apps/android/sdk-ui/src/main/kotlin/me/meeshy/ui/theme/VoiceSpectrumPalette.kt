package me.meeshy.ui.theme

import androidx.compose.ui.graphics.Color

/**
 * La palette de la voix, du grave à l'aigu (iOS `VoiceSpectrumPalette`, #20531, #24717) : orange au grave, ambre, bleu
 * clair, bleu à l'aigu. Le champ spectral du talkie et le spectre du maintien du micro la lisent ici, et nulle part
 * ailleurs.
 */
public object VoiceSpectrumPalette {
    public val lowToHigh: List<Color> = listOf(MeeshyPalette.Orange500, MeeshyPalette.Amber500, MeeshyPalette.Info, MeeshyPalette.Blue500)
}
