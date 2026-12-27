package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable

/**
 * Les diamètres du disque : 56 serré, 60 par défaut, 64 large — et 36, la taille DENSE des fiches serrées (la carte, #26590,
 * iso #26589), que l'hôte demande et que la largeur ne choisit jamais.
 */
public enum class MeeshyLabeledActionSize(public val diameter: Int) { S36(36), S56(56), S60(60), S64(64) }

/** Ce que la valeur dit : un compte (pilule pleine à l'accent) ou un avis (sourde). */
public enum class MeeshyLabeledActionValueKind { Accent, Quiet }

/**
 * Les colonnes d'une grille : autant que la largeur en loge (jusqu'à `max` sur téléphone), un nombre fixe, ou une RANGÉE
 * — autant de colonnes que d'actions tant qu'elles tiennent, puis la ligne suivante, jamais une action seule.
 */
public sealed interface MeeshyActionColumns {
    public data class Adaptive(val max: Int) : MeeshyActionColumns

    public data class Fixed(val count: Int) : MeeshyActionColumns

    public data object Row : MeeshyActionColumns
}

@Immutable
public data class MeeshyLabeledActionValues(
    val kind: MeeshyGlassButtonKind,
    val diameter: Double,
    val glyphSize: Double,
    val faceScale: Double,
    val faceSize: MeeshyGlassButtonSize,
    val minTargetWidth: Double,
    val minTargetHeight: Double,
    val labelFontSize: Double,
    val labelGap: Double,
    val labelLines: Int,
    val labelMinimumScale: Double,
    val badgeSize: MeeshyBadgeSize,
    val valueHeight: Double,
    val valueGap: Double,
    val opacity: Double,
    val glyphOpacity: Double,
    val showsRing: Boolean,
    val isActionable: Boolean,
    val isInDestructiveBand: Boolean,
    val hasValue: Boolean,
)

/**
 * **La recette d'UNE action libellée (K32) en valeurs.** Le disque est celui de K02 (`MeeshyGlassButtonFace`, dessiné à 48) :
 * K32 n'en dessine aucun. Les diamètres 56, 60 et 64 s'obtiennent en mettant le disque de K02 à l'échelle `faceScale`
 * (diamètre / 48), sans toucher à K02. La taille dense prend le disque de K02 à 36 tel quel : petit dessin, cible intacte.
 * Jumeau iOS : `MeeshyLabeledActionRecipe`.
 */
public object MeeshyLabeledActionRecipe {
    public const val BASE_FACE_DIAMETER: Double = 48.0
    public const val FEATURED_DIAMETER: Double = 96.0
    public const val BAND_DIAMETER: Double = 56.0
    public const val MIN_TARGET_WIDTH: Double = 76.0
    public const val MIN_TARGET_HEIGHT: Double = 88.0
    public const val LABEL_FONT_SIZE: Double = 12.0
    public const val LABEL_GAP: Double = 9.0
    public const val VALUE_HEIGHT: Double = 20.0
    public const val VALUE_GAP: Double = 6.0
    public const val DISABLED_OPACITY: Double = 0.4
    public const val PENDING_GLYPH_OPACITY: Double = 0.45
    public const val LABEL_LINES: Int = 2

    /**
     * La taille dense (#26590, iso #26589, directive #24074) : le disque de K02 à 36, le mot en 11 sur une ligne qui
     * rapetisse jusqu'à 80 %, une cible de 48 × 56 dp (44 × 56 pt sur iOS : Android garde ses 48 dp).
     */
    public object Dense {
        public const val GLYPH_SIZE: Double = 18.0
        public const val MIN_TARGET_WIDTH: Double = 48.0
        public const val MIN_TARGET_HEIGHT: Double = 56.0
        public const val LABEL_FONT_SIZE: Double = 11.0
        public const val LABEL_GAP: Double = 4.0
        public const val LABEL_MINIMUM_SCALE: Double = 0.8
        public const val VALUE_HEIGHT: Double = 16.0
        public const val VALUE_GAP: Double = 4.0
    }

    @Suppress("LongParameterList")
    public fun resolve(
        kind: MeeshyGlassButtonKind = MeeshyGlassButtonKind.Normal,
        size: MeeshyLabeledActionSize = MeeshyLabeledActionSize.S60,
        isPending: Boolean = false,
        isFeatured: Boolean = false,
        isEnabled: Boolean = true,
        hasValue: Boolean = false,
    ): MeeshyLabeledActionValues {
        val inBand = kind == MeeshyGlassButtonKind.Destructive
        val isDense = size == MeeshyLabeledActionSize.S36 && !isFeatured && !inBand
        val diameter = if (isFeatured) FEATURED_DIAMETER else if (inBand) BAND_DIAMETER else size.diameter.toDouble()
        return MeeshyLabeledActionValues(
            kind = kind,
            diameter = diameter,
            glyphSize = if (isFeatured) 40.0 else glyphSize(diameter),
            faceScale = if (isDense) 1.0 else diameter / BASE_FACE_DIAMETER,
            faceSize = if (isDense) MeeshyGlassButtonSize.S36 else MeeshyGlassButtonSize.S48,
            minTargetWidth = if (isDense) Dense.MIN_TARGET_WIDTH else MIN_TARGET_WIDTH,
            minTargetHeight = if (isDense) Dense.MIN_TARGET_HEIGHT else MIN_TARGET_HEIGHT,
            labelFontSize = if (isDense) Dense.LABEL_FONT_SIZE else LABEL_FONT_SIZE,
            labelGap = if (isDense) Dense.LABEL_GAP else LABEL_GAP,
            labelLines = if (isDense) 1 else LABEL_LINES,
            labelMinimumScale = if (isDense) Dense.LABEL_MINIMUM_SCALE else 1.0,
            badgeSize = if (isDense) MeeshyBadgeSize.S18 else MeeshyBadgeSize.S22,
            valueHeight = if (isDense) Dense.VALUE_HEIGHT else VALUE_HEIGHT,
            valueGap = if (isDense) Dense.VALUE_GAP else VALUE_GAP,
            opacity = if (isEnabled) 1.0 else DISABLED_OPACITY,
            glyphOpacity = if (isPending) PENDING_GLYPH_OPACITY else 1.0,
            showsRing = isPending,
            isActionable = isEnabled && !isPending,
            isInDestructiveBand = inBand,
            hasValue = hasValue,
        )
    }

    /** Le glyphe : 18 pour le disque dense de 36, puis 26, 28 et 30 pour 56, 60 et 64. */
    public fun glyphSize(diameter: Double): Double = when {
        diameter < 46.0 -> Dense.GLYPH_SIZE
        diameter < 58.0 -> 26.0
        diameter < 62.0 -> 28.0
        else -> 30.0
    }
}

@Immutable
public data class MeeshyActionGridValues(
    val columns: Int,
    val columnWidth: Double,
    val minColumn: Double,
    val rows: List<Int>,
    val size: MeeshyLabeledActionSize,
)

/**
 * **La voix d'une action (K32)** : ce qui se dit après le nom — l'attente, la valeur, puis la pastille par son libellé quand
 * l'hôte en donne un, telle qu'elle se voit sinon ; un libellé sans pastille ne se dit pas (#19646). Vecteurs K32 `voix`.
 */
public object MeeshyLabeledActionSpeech {
    public fun value(pending: String?, value: String?, badge: String?, badgeLabel: String?): String {
        val shownBadge = badge?.takeIf { it.isNotEmpty() }
        val spokenBadge = shownBadge?.let { shown -> badgeLabel?.takeIf { it.isNotEmpty() } ?: shown }
        return listOfNotNull(pending, value, spokenBadge).filter { it.isNotEmpty() }.joinToString(", ")
    }
}

/**
 * **La recette de la GRILLE d'actions (K32)** : colonnes, largeur, répartition en rangées (jamais une action seule) et taille
 * du disque. La grille DENSE (`S36`) a des colonnes d'au moins 52 (76 en grande police) et des rangées de 8.
 */
public object MeeshyActionGridRecipe {
    public const val MIN_COLUMN: Double = 76.0
    public const val LARGE_TEXT_MIN_COLUMN: Double = 104.0
    public const val LARGE_TEXT_SCALE: Double = 1.6
    public const val COLUMN_GAP: Double = 8.0
    public const val ROW_GAP: Double = 18.0
    public const val PHONE_MAX_COLUMNS: Int = 4
    public const val WIDE_WIDTH: Double = 560.0
    public const val TIGHT_WIDTH: Double = 360.0
    public const val DENSE_MIN_COLUMN: Double = 52.0
    public const val DENSE_LARGE_TEXT_MIN_COLUMN: Double = 76.0
    public const val DENSE_ROW_GAP: Double = 8.0

    public fun resolve(
        width: Double,
        count: Int,
        columns: MeeshyActionColumns = MeeshyActionColumns.Adaptive(PHONE_MAX_COLUMNS),
        textScale: Double = 1.0,
        size: MeeshyLabeledActionSize? = null,
    ): MeeshyActionGridValues {
        val safeWidth = if (width.isFinite()) maxOf(width, 0.0) else 0.0
        val safeCount = maxOf(count, 0)
        val minimum = minimumColumn(size, textScale)
        val fit = maxOf(((safeWidth + COLUMN_GAP) / (minimum + COLUMN_GAP)).toInt(), 1)
        val used = when (columns) {
            is MeeshyActionColumns.Fixed -> maxOf(columns.count, 1)
            is MeeshyActionColumns.Adaptive -> {
                val cap = if (safeWidth >= WIDE_WIDTH) maxOf(safeCount, 1) else maxOf(columns.max, 1)
                maxOf(minOf(fit, cap), 1)
            }
            MeeshyActionColumns.Row -> maxOf(minOf(fit, maxOf(safeCount, 1)), 1)
        }
        return MeeshyActionGridValues(
            columns = used,
            columnWidth = (safeWidth - COLUMN_GAP * (used - 1)) / used,
            minColumn = minimum,
            rows = distribute(safeCount, used),
            size = size ?: autoSize(safeWidth),
        )
    }

    /** La colonne minimale : 52 en dense (76 en grande police), 76 sinon (104 en grande police). */
    public fun minimumColumn(size: MeeshyLabeledActionSize?, textScale: Double): Double {
        val isLarge = textScale >= LARGE_TEXT_SCALE
        if (size != MeeshyLabeledActionSize.S36) return if (isLarge) LARGE_TEXT_MIN_COLUMN else MIN_COLUMN
        return if (isLarge) DENSE_LARGE_TEXT_MIN_COLUMN else DENSE_MIN_COLUMN
    }

    /** L'écart entre deux rangées : 8 en dense, 18 sinon. */
    public fun rowSpacing(size: MeeshyLabeledActionSize?): Double = if (size == MeeshyLabeledActionSize.S36) DENSE_ROW_GAP else ROW_GAP

    /** La taille du disque pour la largeur : 56 sous 360, 60 en dessous de 560, 64 au-delà — jamais la dense. */
    public fun autoSize(width: Double): MeeshyLabeledActionSize = when {
        width < TIGHT_WIDTH -> MeeshyLabeledActionSize.S56
        width < WIDE_WIDTH -> MeeshyLabeledActionSize.S60
        else -> MeeshyLabeledActionSize.S64
    }

    /** Les rangées : remplies de gauche à droite, sauf si la dernière n'aurait qu'une action — alors le compte se répartit au plus égal. */
    public fun distribute(count: Int, columns: Int): List<Int> {
        if (count <= 0 || columns <= 0) return emptyList()
        val rowCount = (count + columns - 1) / columns
        if (count > 1 && count % columns == 1) {
            val quotient = count / rowCount
            val remainder = count % rowCount
            return List(rowCount) { if (it < remainder) quotient + 1 else quotient }
        }
        return List(rowCount) { if (it < rowCount - 1) columns else count - columns * (rowCount - 1) }
    }
}
