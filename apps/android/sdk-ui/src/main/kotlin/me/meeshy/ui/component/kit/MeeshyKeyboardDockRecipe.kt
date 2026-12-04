package me.meeshy.ui.component.kit

import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshySpacing

/**
 * **Les mesures du dock** (K17) : celles de la planche (390 × 844, clavier de 291) et les valeurs propres du composant.
 * Nulle part ailleurs. Les longueurs sont en dp. Miroir de `MeeshyKeyboardDockRecipe` (iOS), mêmes vecteurs de parité
 * (`docs/product/kit/K17-MeeshyKeyboardDock.vectors.json`).
 */
public object MeeshyKeyboardDockRecipe {

    /** Les bords de la barre. */
    public val edge: Float = MeeshySpacing.sm.value

    /** La marge intérieure de la barre. */
    public val barPadding: Float = MeeshySpacing.xs.value

    /** Entre le bas de la barre et le haut du clavier. */
    public val keyboardGap: Float = MeeshySpacing.xsPlus.value

    /** Entre la bande `above` et la barre. */
    public val aboveGap: Float = MeeshySpacing.xs.value
    public val barHeight: Float = MeeshyControlSize.tapTarget.value + 2 * MeeshySpacing.xs.value
    public val barRadius: Float = barHeight / 2f
    public val toolDiameter: Float = MeeshyControlSize.tapTarget.value
    public val confirmHeight: Float = MeeshyModeChromeRecipe.capsuleHeight
    public val confirmMargin: Float = MeeshyModeChromeRecipe.capsuleMargin
    public const val MAX_ITEMS: Int = 5
    public const val MAX_BAR_WIDTH: Float = 480f

    /** Ce que prend le panneau quand aucun clavier n'a été mesuré : un clavier de téléphone sans suggestions. */
    public const val FALLBACK_KEYBOARD_HEIGHT: Float = 291f

    /** Le repli ne dépasse jamais cette part de la fenêtre. */
    public const val FALLBACK_SHARE: Float = 0.45f

    /** En deçà, ce qui monte n'est pas un clavier logiciel (barre seule d'un clavier matériel). */
    public const val MINIMUM_KEYBOARD_HEIGHT: Float = 160f

    /** Où finit la scène au-dessus du dock. */
    public val sceneGap: Float = MeeshySpacing.mdPlus.value
    public val bottomWithoutKeyboardMargin: Float = MeeshySpacing.xsPlus.value
    public val bottomWithoutKeyboardFloor: Float = MeeshySpacing.md.value

    public val panelHorizontalPadding: Float = MeeshySpacing.lg.value
    public val panelVerticalPadding: Float = MeeshySpacing.mdPlus.value
    public val panelGap: Float = MeeshySpacing.md.value
    public val panelBottomFloor: Float = MeeshySpacing.mdPlus.value

    /** La montée de la barre sur le web ; sur Android elle suit l'encart du clavier, image par image. */
    public const val BAR_RISE_MILLIS: Int = 260
    public const val BAND_ENTER_MILLIS: Int = 250
    public const val BAND_EXIT_MILLIS: Int = 200
    public const val PANEL_FADE_MILLIS: Int = 150
    public const val BAND_TRAVEL: Float = 12f
    public const val FALLBACK_KEYBOARD_DURATION_MILLIS: Int = 250

    /** « Réduire les animations » : la bande entre et sort par un fondu de 150 ms, sans translation. */
    public const val REDUCED_FADE_MILLIS: Int = 150

    /** La taille de police du système n'agrandit « OK » que jusqu'à cette borne (le `xxxLarge` d'iOS). */
    public const val MAX_FONT_SCALE: Float = 1.35f

    public fun bandTravel(reduceMotion: Boolean): Float = if (reduceMotion) 0f else BAND_TRAVEL

    public fun bandEnterMillis(reduceMotion: Boolean): Int = if (reduceMotion) REDUCED_FADE_MILLIS else BAND_ENTER_MILLIS

    public fun bandExitMillis(reduceMotion: Boolean): Int = if (reduceMotion) REDUCED_FADE_MILLIS else BAND_EXIT_MILLIS

    /** La largeur de la barre dans son conteneur : bords à 8, bornée, donc centrée sur grand écran. */
    public fun barWidth(containerWidth: Float): Float = maxOf(0f, minOf(containerWidth - 2 * edge, MAX_BAR_WIDTH))

    /** Le bas de la barre quand aucun clavier ne la porte : la zone sûre plus 6, au moins 12. */
    public fun bottomWithoutKeyboard(safeBottom: Float): Float =
        maxOf(safeBottom + bottomWithoutKeyboardMargin, bottomWithoutKeyboardFloor)

    /** Le bas du contenu du panneau : la zone sûre, au moins 14. */
    public fun panelBottom(safeBottom: Float): Float = maxOf(safeBottom, panelBottomFloor)
}
