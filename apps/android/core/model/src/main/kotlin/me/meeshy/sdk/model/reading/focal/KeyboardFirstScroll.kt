package me.meeshy.sdk.model.reading.focal

/**
 * Le clavier ne part que sur un lancé fort vers le bas (#26167, directive porteur 2026-12-23, qui remplace celle du
 * 2026-09-26) : défiler lentement, normalement ou vers les récents le laisse ouvert. Le chrome attend toujours.
 * Miroir de `KeyboardFirstScroll.swift` et de `keyboard-first.ts`.
 */
object KeyboardFirstScroll {

    /** Points par seconde au lâcher, le même seuil sur les trois clients. */
    const val STRONG_FLICK = 2_500f

    fun dismissesKeyboard(keyboardOpen: Boolean, velocityTowardOlder: Float): Boolean =
        keyboardOpen && velocityTowardOlder >= STRONG_FLICK

    fun chromeMayCollapse(keyboardOpenAtGestureStart: Boolean, keyboardOpen: Boolean): Boolean =
        !keyboardOpenAtGestureStart && !keyboardOpen
}
