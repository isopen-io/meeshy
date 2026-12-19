package me.meeshy.ui.component.kit

import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshySpacing
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/** L'encre des médias (blanc sur la scène) ou celle du thème. Miroir de `MeeshyContextSurface` (iOS). */
public enum class MeeshyContextSurface { Media, Theme }

/** Le bord où la ligne se pose. Miroir de `MeeshyContextAlignment` (iOS). */
public enum class MeeshyContextAlignment { Center, Leading }

/** Le retour de toucher : [Light] joue le site unique de K02, [None] laisse l'hôte jouer le sien. */
public enum class MeeshyContextHaptic { Light, None }

/** Le retour joué par le site unique de K02 (`MeeshyGlassButtonTrigger`). Miroir de `glassHaptic` (iOS). */
internal val MeeshyContextHaptic.glassHaptic: MeeshyGlassButtonHaptic
    get() = when (this) {
        MeeshyContextHaptic.Light -> MeeshyGlassButtonHaptic.Light
        MeeshyContextHaptic.None -> MeeshyGlassButtonHaptic.None
    }

/** Le côté vers lequel la cible tactile déborde le dessin, jamais sur le contenu. */
internal enum class MeeshyContextHitEdge { Top, Bottom, Vertical }

/** Recette de K24 (fiche § 6) : nulle part ailleurs. Miroir de `MeeshyContextLinesRecipe` (iOS), mêmes vecteurs. */
public object MeeshyContextLinesRecipe {
    public const val BAR_COUNT: Int = 18
    public val WAVE_BAR_WIDTH: Dp = 2.dp
    public val WAVE_BAR_PITCH: Dp = 4.dp
    public val WAVE_HEIGHT: Dp = 12.dp

    /** Plancher de barre : 2 pt sur 12 (planche). */
    public const val WAVE_FLOOR: Float = 2f / 12f

    /** Encre du texte des deux lignes (planche : 92 et 88 %, jeton 85 %). */
    public const val TEXT_OPACITY: Float = 0.85f

    /** Encre de l'onde et des séparateurs. */
    public const val WAVE_OPACITY: Float = 0.7f
    public const val PRESSED_OPACITY: Float = 0.7f
    public const val HOVER_OPACITY: Float = 0.85f
    public const val DISABLED_OPACITY: Float = MeeshyGlassButtonRecipe.DISABLED_OPACITY
    public const val MAX_TEXT_SCALE: Float = 1.5f
    public const val FADE_DURATION_MILLIS: Int = 200
    public const val LONG_PRESS_MILLIS: Long = MeeshyGlassButtonRecipe.LONG_PRESS_MILLIS
    public const val LONG_PRESS_SLOP_DP: Float = MeeshyGlassButtonRecipe.LONG_PRESS_MAX_MOVEMENT_DP
    public val FADE_WIDTH: Dp = MeeshyControlSize.tapTarget
    public val MIN_TARGET: Dp = MeeshyControlSize.tapTarget
    public val CHIP_HEIGHT: Dp = MeeshyControlSize.regular
    public val SOUND_LINE_OFFSET: Dp = 26.dp
    public val REFERENCE_OFFSET: Dp = MeeshySpacing.sm
    public val REFERENCE_OFFSET_UNDER_SHRUNK: Dp = MeeshySpacing.xxs
    public val SOUND_TEXT_SIZE: TextUnit = MeeshyFontSize.small
    public val NOTE_SIZE: Dp = MeeshyIconSize.sm
    public val REFERENCE_TEXT_SIZE: TextUnit = MeeshyFontSize.subhead
    public val CHIP_TEXT_SIZE: TextUnit = MeeshyFontSize.subhead
    public val CHIP_GLYPH_SIZE: Dp = MeeshyIconSize.md
    public val CHEVRON_SIZE: Dp = MeeshyIconSize.sm

    /** L'écart entre les éléments de la ligne de son (planche : 8). */
    public val SOUND_GAP: Dp = MeeshySpacing.sm

    /** L'écart entre les éléments d'une référence et de la puce (planche : 6), et la marge de la puce (12). */
    public val ITEM_GAP: Dp = MeeshySpacing.xsPlus
    public val CHIP_PADDING: Dp = MeeshySpacing.md
}

/** Ce qui se décide sans écran : la forme de l'onde, bornée au plancher et à 1. */
public object MeeshyContextWaveRule {
    /** `null` ⇒ pas d'onde. Vide ⇒ onde de repli. Sinon le relevé est échantillonné à [count] barres. */
    public fun bars(levels: List<Float>?, count: Int): List<Double> {
        if (levels == null || count <= 0) return emptyList()
        if (levels.isEmpty()) return fallback(count)
        return (0 until count).map { index ->
            clamped(levels[min(levels.size - 1, index * levels.size / count)].toDouble())
        }
    }

    private fun fallback(count: Int): List<Double> = (0 until count).map { index ->
        val phase = index.toDouble() / count * PI * 2
        clamped(0.35 + 0.45 * abs(sin(phase)))
    }

    private fun clamped(value: Double): Double =
        min(1.0, max(MeeshyContextLinesRecipe.WAVE_FLOOR.toDouble(), if (value.isNaN()) 0.0 else value))
}

/** La puce garde son libellé s'il tient, sinon seulement son disque. */
public object MeeshyContextChipFit {
    public fun showsTitle(titleWidth: Dp, available: Dp): Boolean = titleWidth <= available
}

/** Loi 13 : ce qui ne s'affiche jamais. Miroir de `MeeshyContextLinesRule` (iOS). */
public object MeeshyContextLinesRule {
    public fun soundLineHasContent(title: String, levels: List<Float>?, detail: String?): Boolean =
        hasText(title) || showsWave(levels) || visibleText(detail) != null

    public fun showsWave(levels: List<Float>?): Boolean = levels != null

    /** Un texte qui ne porte que des blancs n'existe pas. */
    public fun visibleText(text: String?): String? = text?.takeIf { hasText(it) }

    /** Les références sans texte utile ne séparent jamais, ni en tête, ni en fin, ni doublées. */
    public fun visibleReferences(texts: List<String>): List<String> = visibleItems(texts) { it }

    public fun <Item> visibleItems(items: List<Item>, text: (Item) -> String): List<Item> =
        items.filter { hasText(text(it)) }

    public fun separatorCount(visible: List<String>): Int = max(0, visible.size - 1)

    public fun referenceLineHasContent(references: List<String>): Boolean = visibleReferences(references).isNotEmpty()

    /** Un chevron n'existe qu'avec une action ; [requested] ne fait que le retirer. */
    public fun showsChevron(hasAction: Boolean, requested: Boolean?): Boolean = hasAction && (requested ?: true)

    public fun firesHaptic(hasAction: Boolean, haptic: MeeshyContextHaptic): Boolean =
        hasAction && haptic == MeeshyContextHaptic.Light

    public fun showsChip(title: String, glyphPresent: Boolean): Boolean = hasText(title) || glyphPresent

    /** La valeur dite de la puce : le titre, puis le détail. Jamais le nom. */
    public fun chipValue(title: String, detail: String?): String =
        listOfNotNull(visibleText(title), visibleText(detail)).joinToString(separator = ", ")

    /** Le détail en `OnLight` prend l'encre pleine, où 85 % tombe sous 4,5:1. */
    public fun chipDetailOpacity(tone: MeeshyGlassTone): Float =
        if (tone == MeeshyGlassTone.OnLight) 1f else MeeshyContextLinesRecipe.TEXT_OPACITY

    public fun lineOpacity(isPressed: Boolean, isHovered: Boolean): Float = when {
        isPressed -> MeeshyContextLinesRecipe.PRESSED_OPACITY
        isHovered -> MeeshyContextLinesRecipe.HOVER_OPACITY
        else -> 1f
    }

    /** Pas d'estompe si tout tient : on ne masque que ce qui déborde. */
    public fun needsFade(contentWidth: Dp, available: Dp): Boolean = contentWidth > available

    /** La cible tactile : le dessin agrandi jusqu'à [minimum] du seul côté opposé au contenu, des deux pour la puce. */
    internal fun hitRect(rect: Rect, edge: MeeshyContextHitEdge, minimum: Float): Rect {
        val missing = max(0f, minimum - rect.height)
        return when (edge) {
            MeeshyContextHitEdge.Top -> Rect(rect.left, rect.top - missing, rect.right, rect.bottom)
            MeeshyContextHitEdge.Bottom -> Rect(rect.left, rect.top, rect.right, rect.bottom + missing)
            MeeshyContextHitEdge.Vertical -> Rect(rect.left, rect.top - missing / 2, rect.right, rect.bottom + missing / 2)
        }
    }

    private fun hasText(text: String): Boolean = text.isNotBlank()
}
