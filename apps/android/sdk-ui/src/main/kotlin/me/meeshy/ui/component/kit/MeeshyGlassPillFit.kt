package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable

/**
 * **La loi d'ajustement** : on retient la première taille de bouton (48, 44, 40) dont la pilule tient dans la place ;
 * sinon 40, et la rangée défile sous un fondu de bord, l'action principale restant fixe.
 *
 * `largeur(d) = n·d + (n−1)·6 + (primary ? 6 + largeur de primary : 0) + 16`, place = largeur de l'hôte − 24. Un `primary`
 * seul pèse sa largeur plus 16, sans écart ; rien du tout pèse 0.
 *
 * La pilule rendue applique la même loi sur les largeurs MESURÉES de ses boutons ([requiredWidth] par liste) : Compose
 * connaît les enfants que l'emplacement compose, il n'a pas besoin qu'on les lui compte. Les vecteurs prouvent l'égalité.
 * Miroir de `MeeshyGlassPillFit` (iOS).
 */
public object MeeshyGlassPillFit {

    @Immutable
    public data class Result(val size: MeeshyGlassButtonSize, val scrolls: Boolean, val width: Float)

    /** Les deux bords d'écran de 12 que la pilule laisse libres. */
    public val hostMargin: Float = 2f * MeeshyGlassPillRecipe.defaultSideMargin

    public fun place(forHostWidth: Float): Float = if (forHostWidth.isFinite()) maxOf(forHostWidth - hostMargin, 0f) else 0f

    public fun requiredWidth(buttonCount: Int, diameter: Float, primaryWidth: Float?): Float =
        requiredWidth(List(maxOf(buttonCount, 0)) { diameter }, primaryWidth)

    /** La même loi sur des largeurs mesurées : les boutons, leurs écarts, l'action principale et les deux marges. */
    public fun requiredWidth(buttonWidths: List<Float>, primaryWidth: Float?): Float {
        val primary = primaryWidth?.let { if (it.isFinite()) maxOf(it, 0f) else 0f }
        val items = buttonWidths.size + if (primary == null) 0 else 1
        if (items == 0) return 0f
        val content = buttonWidths.sum() + (primary ?: 0f)
        return content + (items - 1) * MeeshyGlassPillRecipe.gap + 2f * MeeshyGlassPillRecipe.inset
    }

    /** La même loi sur la largeur MESURÉE de la rangée entière (0 : aucun bouton), pour une sonde qui ne compte pas ses enfants. */
    public fun requiredWidth(rowWidth: Float, primaryWidth: Float?): Float {
        val primary = primaryWidth?.let { if (it.isFinite()) maxOf(it, 0f) else 0f }
        val hasRow = rowWidth > 0f
        val items = (if (hasRow) 1 else 0) + if (primary == null) 0 else 1
        if (items == 0) return 0f
        return (if (hasRow) rowWidth else 0f) + (primary ?: 0f) + (items - 1) * MeeshyGlassPillRecipe.gap + 2f * MeeshyGlassPillRecipe.inset
    }

    public fun resolve(availableWidth: Float, buttonCount: Int, primaryWidth: Float? = null): Result {
        val place = if (availableWidth.isFinite()) maxOf(availableWidth, 0f) else 0f
        MeeshyGlassPillRecipe.sizes.forEach { size ->
            val required = requiredWidth(buttonCount, size.diameterDp, primaryWidth)
            if (required <= place) return Result(size, scrolls = false, width = required)
        }
        return Result(MeeshyGlassButtonSize.S40, scrolls = buttonCount > 0, width = place)
    }
}
