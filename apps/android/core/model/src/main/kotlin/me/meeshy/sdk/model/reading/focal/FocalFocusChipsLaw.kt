package me.meeshy.sdk.model.reading.focal

/**
 * Les lois pures de la bande de puces de l'élu Focal (miroir de
 * `FocalScrollPerspective.focusChipFillOpacity` côté iOS) : de quelle teinte se lave le fond d'une puce.
 */
public object FocalFocusChipsLaw {

    /** Maintenir une réaction ouvre « qui a réagi » après 0,4 s (iOS `LongPressGesture(minimumDuration: 0.4)`). */
    public const val REACTION_LONG_PRESS_MS: Long = 400L

    /** Opacité du lavis d'accent d'une puce (iOS `focusChipFillOpacity`). */
    public fun fillOpacity(isDark: Boolean): Float = if (isDark) 0.18f else 0.14f
}
