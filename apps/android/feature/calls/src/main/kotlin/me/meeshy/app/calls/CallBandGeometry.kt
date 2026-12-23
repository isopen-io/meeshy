package me.meeshy.app.calls

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/** #24309 — la hauteur réelle du bandeau du haut, publiée par lui : la vignette poussée vers le haut vise ce cadre. */
object CallBandGeometry {
    var heightDp by mutableStateOf<Float?>(null)

    /** Avant toute mesure, la hauteur attendue : avatar de 40 dp et ses marges. */
    const val FALLBACK_HEIGHT_DP = 56f
}
