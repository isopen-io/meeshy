package me.meeshy.sdk.model.call

/**
 * Où la vignette est posée : le bord ([trailing]) et la hauteur en fraction de la zone sûre ([verticalFraction],
 * bornée à l'écran). Par défaut, en haut à droite (iOS `bubbleEdge` / `bubbleVerticalFraction`).
 */
data class CallVignettePlacement(val trailing: Boolean = true, val verticalFraction: Float = 0f)
