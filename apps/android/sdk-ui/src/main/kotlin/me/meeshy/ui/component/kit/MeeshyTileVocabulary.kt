package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.ui.theme.MeeshyBorder
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing

// region Le vocabulaire de la bande

/**
 * Comment les vignettes se posent : sur une rangée qui défile (on touche pour choisir), sur un carrousel qui s'aimante au
 * centre (la vignette centrée est la courante), ou repliées en grille de colonnes égales. Miroir de `MeeshyTileStripLayout`.
 */
@Immutable
public sealed interface MeeshyTileStripLayout {
    public data object Strip : MeeshyTileStripLayout

    public data class Carousel(val dimsNeighbours: Boolean = false) : MeeshyTileStripLayout

    public data class Grid(val columns: Int = MeeshyTileMetrics.DEFAULT_COLUMNS) : MeeshyTileStripLayout

    public val isCarousel: Boolean get() = this is Carousel

    public val isGrid: Boolean get() = this is Grid
}

/**
 * Où se lisent les noms : sous chaque vignette, sous la bande (celui de la courante seul), ou nulle part (une vignette de
 * police se lit d'elle-même).
 */
public enum class MeeshyTileNames {
    Each,
    Current,
    None,
}

/** Comment la courante se distingue : un cercle blanc autour de l'aperçu, ou un fond plein derrière lui. */
public enum class MeeshyTileSelectionStyle {
    Ring,
    Fill,
}

/** Sur quoi la bande se pose : un média ou une plaque sombre (encre claire), ou le thème de l'application (encre du thème). */
public enum class MeeshyTileSurface {
    OnMedia,
    Theme,
}

/** Le retour haptique d'un changement effectif. [None] quand l'hôte joue le sien. */
public enum class MeeshyTileHaptic {
    Light,
    None,
}

// endregion

// region La vignette (valeur)

/**
 * Une vignette : une VALEUR, donc comparable. Aucune chaîne n'est fabriquée ici : l'hôte passe le titre, le nom et l'aide,
 * déjà traduits.
 *
 * [previewVersion] dit qu'un aperçu est neuf : la cellule compare ses valeurs, pas la fermeture de l'hôte, donc l'hôte dont
 * l'image filtrée vient d'arriver incrémente la version, et seule cette vignette se recompose. [subtitle] est la seconde
 * ligne de la légende (le pack, le modèle équipé), plus discrète que le titre, lue après lui. Miroir de `MeeshyTile` (iOS).
 */
@Immutable
public data class MeeshyTile<T>(
    val id: T,
    val title: String,
    val subtitle: String? = null,
    val accessibilityLabel: String? = null,
    val hint: String? = null,
    val placeholderIcon: ImageVector? = null,
    val isEnabled: Boolean = true,
    val previewVersion: Int = 0,
) {
    /** Le sous-titre qui se montre : jamais une ligne vide. */
    public val shownSubtitle: String? get() = subtitle?.takeIf { it.isNotEmpty() }

    /** Le nom lu : l'`accessibilityLabel`, sinon le titre suivi du sous-titre. Vide si la vignette n'a ni l'un ni l'autre. */
    public val name: String
        get() {
            accessibilityLabel?.takeIf { it.isNotEmpty() }?.let { return it }
            val shown = shownSubtitle
            return if (shown == null || title.isEmpty()) title else "$title, $shown"
        }

    public val hasAccessibleName: Boolean get() = name.isNotEmpty()
}

/** Ce que la bande dit à l'aperçu : l'hôte peint la courante autrement (l'encre foncée d'une vignette pleine) et grise ce qui est verrouillé. */
@Immutable
public data class MeeshyTileState(val isSelected: Boolean, val isEnabled: Boolean)

// endregion

// region Les gestes de l'hôte sur la courante

/** Où en est un maintien sur la courante. [Moved] porte le déplacement (en px) depuis la pose du doigt. */
@Immutable
public sealed interface MeeshyTileHoldPhase {
    public data object Began : MeeshyTileHoldPhase

    public data class Moved(val translation: Offset) : MeeshyTileHoldPhase

    public data object Ended : MeeshyTileHoldPhase
}

/**
 * Ce que l'hôte fait de la courante : deux tapes, un maintien. Chaque geste porte le nom de l'action que le lecteur d'écran
 * offre à sa place ; sans nom, aucune action n'est offerte. L'hôte garde ces fermetures stables.
 */
@Stable
public class MeeshyTileCurrentGestures(
    public val onDoubleTap: (() -> Unit)? = null,
    public val doubleTapName: String = "",
    public val onHold: ((MeeshyTileHoldPhase) -> Unit)? = null,
    public val holdName: String = "",
)

// endregion

// region Les mesures

/**
 * Les mesures de la planche, en jetons du système de design. La taille de la vignette est celle de l'hôte (`tileSize`) :
 * celle-ci n'est que le défaut.
 */
public object MeeshyTileMetrics {
    public val DEFAULT_WIDTH: Dp = 56.dp
    public val DEFAULT_HEIGHT: Dp = 72.dp
    public const val DEFAULT_COLUMNS: Int = 4
    public val RADIUS: Dp = MeeshyRadius.smPlus
    public val FILL_RADIUS: Dp = MeeshyRadius.md
    public val SPACING: Dp = MeeshySpacing.sm
    public val ROW_SPACING: Dp = MeeshySpacing.smPlus

    /** Sous l'aperçu, avant le nom. */
    public val NAME_GAP: Dp = MeeshySpacing.xs
    public const val NAME_MAX_LINES: Int = 2
    public const val SUBTITLE_MAX_LINES: Int = 1
    public const val SUBTITLE_OPACITY: Float = 0.62f

    /** Le cercle : 2 de vide, puis 2 de trait. */
    public val RING_GAP: Dp = MeeshyBorder.strong
    public val RING_LINE: Dp = MeeshyBorder.strong

    /** Ce que la bande réserve autour des vignettes pour que le cercle ne soit jamais rogné par le défilement. */
    public val RESERVE: Dp = RING_GAP + RING_LINE
}

// endregion
