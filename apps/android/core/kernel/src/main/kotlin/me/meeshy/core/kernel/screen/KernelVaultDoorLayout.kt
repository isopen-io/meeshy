package me.meeshy.core.kernel.screen

/** Le coffre au-dessus du pavé (#26436), en dp : il prend la place que le pavé lui laisse, et s'efface avant lui. */
public object KernelVaultDoorLayout {
    public const val LARGEST: Float = 120f
    public const val SMALLEST: Float = 44f

    /** Au-dessus du coffre, comme sur iOS : la porte grande ouverte dépasse d'autant et ne touche aucun contrôle. */
    public const val OVERHANG: Float = 0.28f

    /** L'échelle de texte à partir de laquelle le pavé garde toute la place. */
    public const val ACCESSIBILITY_FONT_SCALE: Float = 1.5f

    /** Les touches, les points et leurs marges ; puis les lignes de texte, qui suivent la taille choisie. */
    private const val PAD_FIXED = 476f
    private const val PAD_TEXT = 112f

    /** `null` : pas de place, le pavé reste seul. */
    public fun side(availableHeight: Float, fontScale: Float): Float? {
        if (fontScale >= ACCESSIBILITY_FONT_SCALE) return null
        val side = (availableHeight - PAD_FIXED - PAD_TEXT * maxOf(1f, fontScale)) / (1 + OVERHANG)
        return if (side >= SMALLEST) minOf(LARGEST, side) else null
    }
}
