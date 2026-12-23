package me.meeshy.sdk.model.composer

import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round

/** Les hauteurs du panneau d'ajout, de la plus basse à la plus haute — miroir d'iOS `ComposerPanelDetent`. */
enum class ComposerPanelDetent {
    /** La hauteur du clavier : la rangée du champ ne bouge pas au va-et-vient. */
    COMPACT,
    MEDIUM,

    /** La barre de saisie reste visible au-dessus. */
    LARGE,

    /** L'onglet OUVERT en entier (#26142) : toute la fenêtre, sans la barre ni la rangée d'onglets. */
    WHOLE,
}

/** Ce que décide le relâcher de la poignée — miroir d'iOS `ComposerPanelSettle`. */
sealed interface ComposerPanelSettle {
    data class Detent(val detent: ComposerPanelDetent) : ComposerPanelSettle
    data object Close : ComposerPanelSettle
}

/**
 * Les hauteurs que sert une fenêtre et la loi du relâcher, en dp — miroir d'iOS `ComposerPanelDetents` (#26142). La loi ne
 * connaît aucun onglet : la poignée agrandit celui qui est ouvert, quel qu'il soit. Un déplacement négatif monte.
 *
 * [whole] vaut `null` pour un hôte qui ne peut pas céder toute la fenêtre.
 */
data class ComposerPanelDetents(
    val compact: Float,
    private val medium: Float,
    private val large: Float,
    private val whole: Float? = null,
) {
    /** Les hauteurs qui se distinguent : une fenêtre courte n'en garde qu'une. */
    val offered: List<ComposerPanelDetent> = when {
        large - compact < MINIMUM_SPAN_DP -> listOf(ComposerPanelDetent.COMPACT)
        whole == null || whole - large < CLOSE_THRESHOLD_DP -> PANEL
        else -> PANEL + ComposerPanelDetent.WHOLE
    }

    /** Le plus haut que le doigt porte le panneau. */
    val reach: Float get() = height(offered.last())

    /** Le plus bas que le doigt le replie : une rangée de vignettes reste visible. */
    val floor: Float get() = min(MINIMUM_HEIGHT_DP, compact)

    fun height(detent: ComposerPanelDetent): Float = when (detent.takeIf { it in offered }) {
        ComposerPanelDetent.MEDIUM -> medium
        ComposerPanelDetent.LARGE -> large
        ComposerPanelDetent.WHOLE -> whole ?: large
        ComposerPanelDetent.COMPACT, null -> compact
    }

    /** La hauteur sous le doigt, 1 pour 1. */
    fun dragged(from: Float, translation: Float): Float = (from - translation).coerceIn(floor, reach)

    /**
     * Le relâcher : la hauteur la plus proche de la PROJECTION, mais un lancé ne porte qu'à UN cran au-delà de celui de
     * départ ou de celui sous le doigt. La vitesse ne compte que dans le sens du doigt. Seul le cran compact se referme.
     */
    fun settle(from: ComposerPanelDetent, translation: Float, predicted: Float): ComposerPanelSettle {
        val sameSense = translation != 0f && (predicted > 0f) == (translation > 0f)
        val projection = if (sameSense) predicted else translation
        if (from == ComposerPanelDetent.COMPACT && translation > 0f && projection >= CLOSE_THRESHOLD_DP) return ComposerPanelSettle.Close
        val underFinger = nearest(height(from) - translation)
        val lowest = minOf(underFinger, step(from, up = false))
        val highest = maxOf(underFinger, step(from, up = true))
        val landing = nearest(height(from) - projection).coerceIn(lowest, highest)
        val flicks = sameSense && abs(predicted) >= FLICK_DISTANCE_DP && landing == from
        return when {
            !flicks -> ComposerPanelSettle.Detent(landing)
            translation < 0f -> ComposerPanelSettle.Detent(step(from, up = true))
            from == ComposerPanelDetent.COMPACT -> ComposerPanelSettle.Close
            else -> ComposerPanelSettle.Detent(step(from, up = false))
        }
    }

    /** Le cran voisin, ou le même au bout de l'échelle (TalkBack, retour système). */
    fun step(from: ComposerPanelDetent, up: Boolean): ComposerPanelDetent {
        val index = offered.indexOf(from)
        if (index < 0) return ComposerPanelDetent.COMPACT
        return offered[(if (up) index + 1 else index - 1).coerceIn(offered.indices)]
    }

    /** Seule la MONTÉE vers le cran le plus haut : déjà en haut, ou en redescendant, rien n'est atteint. */
    fun reachesTop(from: ComposerPanelDetent, to: ComposerPanelDetent): Boolean = to > from && to == offered.last()

    private fun nearest(target: Float): ComposerPanelDetent = offered.minBy { abs(height(it) - target) }

    companion object {
        /** La cible tactile minimale, au-delà du bruit d'un toucher. */
        const val CLOSE_THRESHOLD_DP: Float = 44f
        const val MINIMUM_HEIGHT_DP: Float = 96f

        /** En deçà, la grande hauteur ne se distingue pas de la compacte. */
        const val MINIMUM_SPAN_DP: Float = 120f
        const val FLICK_DISTANCE_DP: Float = CLOSE_THRESHOLD_DP * 2

        /** Le panneau et la barre ensemble : la moitié de l'hôte, puis 90 %. */
        const val MEDIUM_RATIO: Float = 0.5f
        const val LARGE_ZONE_RATIO: Float = 0.9f

        private val PANEL = listOf(ComposerPanelDetent.COMPACT, ComposerPanelDetent.MEDIUM, ComposerPanelDetent.LARGE)

        /**
         * Les hauteurs sous une barre de [chromeDp], dans un hôte de [hostDp] : [restingDp] est la hauteur du clavier
         * ([ComposerPanelHeightLaw.restingHeight]). La grande ne passe jamais la barre sous [safeTopDp].
         */
        fun forComposer(
            restingDp: Float,
            hostDp: Float,
            chromeDp: Float,
            safeTopDp: Float,
            offersWhole: Boolean,
        ): ComposerPanelDetents {
            val compact = min(restingDp, max(0f, hostDp - chromeDp))
            val large = max(compact, min(floor(hostDp * LARGE_ZONE_RATIO), hostDp - safeTopDp) - chromeDp)
            return ComposerPanelDetents(
                compact = compact,
                medium = round(hostDp * MEDIUM_RATIO).coerceIn(compact, large),
                large = large,
                whole = if (offersWhole) hostDp - safeTopDp else null,
            )
        }
    }
}
