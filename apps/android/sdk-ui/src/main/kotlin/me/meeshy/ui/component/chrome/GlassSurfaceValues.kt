package me.meeshy.ui.component.chrome

/** Constantes du verre, alignees sur iOS `GlassCard` (rayon 20, ombre noire 20 % r10 y5). */
internal object GlassSurfaceValues {
    const val FILL_ALPHA_DARK: Float = 0.60f
    const val FILL_ALPHA_LIGHT: Float = 0.72f

    /**
     * Le verre qui laisse deviner le fil (#26168, #26175) : très translucide en haut, un peu moins vers le bas, jamais opaque.
     * Le texte principal y garde 4,5:1 sur une bulle pleine.
     */
    const val SCENE_TOP_ALPHA_DARK: Float = 0.40f
    const val SCENE_TOP_ALPHA_LIGHT: Float = 0.45f
    const val SCENE_BOTTOM_ALPHA_DARK: Float = 0.55f
    const val SCENE_BOTTOM_ALPHA_LIGHT: Float = 0.65f
    const val SHADOW_ALPHA: Float = 0.2f
    const val SHADOW_RADIUS_DP: Float = 10f
    const val SHADOW_OFFSET_Y_DP: Float = 5f
    const val BLUR_RADIUS_DP: Float = 20f
    const val OPAQUE_TINT_ALPHA: Float = 0.22f
}
