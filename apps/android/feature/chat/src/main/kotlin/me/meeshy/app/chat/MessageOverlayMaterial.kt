package me.meeshy.app.chat

import me.meeshy.sdk.model.chrome.GLASS_BLUR_MIN_SDK

/** La matière de la surcouche d'appui long. */
internal enum class OverlayMatter {
    /** Le repli d'iOS sous Réduire la transparence : rien du fil ne se lit au travers. */
    Opaque,

    /** Une matière translucide, là où le système sait flouter (API 31+). */
    Translucent,
}

/**
 * Miroir de iOS `LongPressVeilLaw` (#11222) : une matière sous un assombrissement de 30 %, et le repli OPAQUE
 * (blanc 0,86 en clair, 0,08 en sombre). Sous l'API 31, `Modifier.blur` ne fait rien : une matière translucide y
 * laisserait lire le fil à nu, d'où le repli opaque (même règle que `resolveGlassRendering`).
 */
internal object MessageOverlayMaterial {
    const val DIM = 0.30f
    private const val TRANSLUCENT_MATTER_ALPHA = 0.78f
    private const val TRANSLUCENT_MENU_ALPHA = 0.94f

    fun matter(sdkInt: Int, reduceTransparency: Boolean): OverlayMatter =
        if (reduceTransparency || sdkInt < GLASS_BLUR_MIN_SDK) OverlayMatter.Opaque else OverlayMatter.Translucent

    fun matterWhite(dark: Boolean): Float = if (dark) 0.08f else 0.86f

    fun matterAlpha(matter: OverlayMatter): Float =
        if (matter == OverlayMatter.Opaque) 1f else TRANSLUCENT_MATTER_ALPHA

    fun menuAlpha(matter: OverlayMatter): Float =
        if (matter == OverlayMatter.Opaque) 1f else TRANSLUCENT_MENU_ALPHA
}
