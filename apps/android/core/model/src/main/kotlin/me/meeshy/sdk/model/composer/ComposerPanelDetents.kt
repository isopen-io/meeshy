package me.meeshy.sdk.model.composer

import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round

/**
 * Les hauteurs NOMMÉES du panneau d'ajout, de la plus basse à la plus haute. Elles ne servent qu'à l'ouverture, au clavier
 * et à TalkBack : le doigt, lui, s'arrête où il veut (#26155).
 */
enum class ComposerPanelDetent {
    /** La hauteur du clavier : la rangée du champ ne bouge pas au va-et-vient. */
    COMPACT,
    MEDIUM,

    /** La barre de saisie reste visible au-dessus. */
    LARGE,

    /** L'onglet OUVERT en entier (#26142) : toute la fenêtre, sans la barre ni la rangée d'onglets. */
    WHOLE,
}

/** Le changement de forme du panneau (#26178) : lancé, il va toujours au bout. */
enum class ComposerPanelMorph {
    /** L'onglet prend toute la fenêtre. */
    WHOLE,

    /** Le panneau reprend la forme d'attachement, sous la barre de saisie. */
    ATTACHED,
}

/**
 * Les bornes du panneau dans son hôte et la loi du doigt, en dp (#26155) : le panneau suit le doigt point pour point et
 * reste à la hauteur du relâcher — ni cran, ni élan — tant qu'il ne change pas de forme ([carried], [dropped]). La loi ne connaît aucun onglet. Un déplacement négatif monte.
 *
 * [whole] vaut `null` pour un hôte qui ne peut pas céder toute la fenêtre : le panneau s'arrête sous la barre.
 */
data class ComposerPanelDetents(
    val compact: Float,
    private val medium: Float,
    private val large: Float,
    private val whole: Float? = null,
    /** La fenêtre de l'hôte et la barre au-dessus du panneau : les mesures du changement de forme. */
    private val window: Float = 0f,
    private val chrome: Float = 0f,
) {
    /** Le plus haut que le doigt porte le panneau. */
    val top: Float get() = whole ?: large

    /** Relâché plus bas, le panneau se ferme. */
    val minimum: Float get() = compact / 2

    /** Le plus bas que le doigt le porte, toujours sous [minimum]. */
    val floor: Float get() = compact / 4

    /** Les hauteurs nommées qui se distinguent : une fenêtre courte n'en garde qu'une ou deux. */
    val offered: List<ComposerPanelDetent> = buildList {
        add(ComposerPanelDetent.COMPACT)
        if (large - compact >= MINIMUM_SPAN_DP) {
            add(ComposerPanelDetent.MEDIUM)
            add(ComposerPanelDetent.LARGE)
        }
        if (whole != null && whole - height(last()) >= DISTINCT_DP) add(ComposerPanelDetent.WHOLE)
    }

    fun height(detent: ComposerPanelDetent): Float = when (detent) {
        ComposerPanelDetent.COMPACT -> compact
        ComposerPanelDetent.MEDIUM -> medium
        ComposerPanelDetent.LARGE -> large
        ComposerPanelDetent.WHOLE -> top
    }

    /** La hauteur sous le doigt, 1 pour 1. */
    fun dragged(from: Float, translation: Float): Float = (from - translation).coerceIn(floor, top)

    /** Le relâcher : la hauteur telle quelle, ou `null` quand le panneau se ferme. */
    fun released(height: Float): Float? = height.takeIf { it >= minimum }

    /**
     * Sous le doigt, parti d'un panneau posé à [from] : la forme que lance l'arrivée à [height], ou `null`. Vers le bas depuis
     * toute la fenêtre, un dixième de fenêtre ; vers le haut, un dixième de fenêtre au-delà du seuil. [byPage] : une page ne
     * porte pas le panneau, elle le lance ; sa course part de la hauteur posée.
     */
    fun carried(from: Float, height: Float, up: Boolean, byPage: Boolean = false): ComposerPanelMorph? = when {
        whole == null -> null
        isTop(from) -> ComposerPanelMorph.ATTACHED.takeIf { !up && height <= fallsAt }
        else -> ComposerPanelMorph.WHOLE.takeIf { up && height >= if (byPage) min(from + window * MORPH_RATIO, top) else risesAt(from) }
    }

    /** Le panneau posé à [height] peut encore prendre toute la fenêtre. */
    fun grows(height: Float): Boolean = whole != null && !isTop(height)

    /**
     * Le relâcher à [height] : la forme à rejoindre, ou `null` quand le panneau reste où est le doigt. Rien ne se pose à
     * mi-chemin, même après un geste qui a repris un changement de forme en route.
     */
    fun dropped(from: Float, height: Float): ComposerPanelMorph? = when {
        whole == null || (isTop(from) && isTop(height)) -> null
        isTop(from) -> if (height <= fallsAt) ComposerPanelMorph.ATTACHED else ComposerPanelMorph.WHOLE
        else -> ComposerPanelMorph.ATTACHED.takeIf { height >= risesAt(from) }
    }

    private val fallsAt: Float get() = top - window * MORPH_RATIO

    private fun risesAt(from: Float): Float {
        val start = max(window * RISE_START_RATIO - chrome, from)
        val at = start + window * MORPH_RATIO
        return if (at <= top) at else min(start + FIRST_STEP_DP, top)
    }

    /** Une hauteur choisie ailleurs (autre orientation, clavier), ramenée dans les bornes de cette fenêtre. */
    fun kept(height: Float): Float = height.coerceIn(minimum, top)

    /**
     * Ce que l'en-tête, la rangée d'onglets et les filtres ont cédé : 0 jusqu'à la grande hauteur, 1 quand l'onglet prend
     * toute la fenêtre, en continu entre les deux.
     */
    fun cover(height: Float): Float = when {
        whole == null || whole <= large -> 0f
        else -> ((height - large) / (whole - large)).coerceIn(0f, 1f)
    }

    /** Seule la MONTÉE jusqu'en haut : déjà en haut, ou en redescendant, rien n'est atteint. */
    fun reachesTop(from: Float, to: Float): Boolean = !isTop(from) && isTop(to)

    fun isTop(height: Float): Boolean = height >= top - SAME_DP

    /** La hauteur nommée suivante depuis n'importe quelle hauteur, `null` au bout de l'échelle (TalkBack, retour système). */
    fun step(from: Float, up: Boolean): ComposerPanelDetent? =
        if (up) offered.firstOrNull { height(it) > from + SAME_DP } else offered.lastOrNull { height(it) < from - SAME_DP }

    /** Le nom de la hauteur la plus proche, pour la dire ; seul le haut exact se dit « plein écran ». */
    fun nearest(height: Float): ComposerPanelDetent = when {
        ComposerPanelDetent.WHOLE in offered && isTop(height) -> ComposerPanelDetent.WHOLE
        else -> (offered - ComposerPanelDetent.WHOLE).minBy { abs(height(it) - height) }
    }

    companion object {
        /** En deçà, la moitié et la grande hauteur ne se distinguent pas de la compacte. */
        const val MINIMUM_SPAN_DP: Float = 120f

        /** Une cible tactile : ce qu'il faut entre le dernier palier et toute la fenêtre pour en faire un pas. */
        const val DISTINCT_DP: Float = 44f
        private const val SAME_DP: Float = 0.5f

        /** Le panneau et la barre ensemble : la moitié de l'hôte, puis 90 %. */
        const val MEDIUM_RATIO: Float = 0.5f
        const val LARGE_ZONE_RATIO: Float = 0.9f

        /** Ce que le doigt parcourt avant que le panneau change de forme, en part de la fenêtre (iOS, #26178). */
        const val MORPH_RATIO: Float = 0.1f

        /** En montant, la course se compte à partir de là, panneau et barre ensemble (iOS `startRatio`). */
        const val RISE_START_RATIO: Float = 0.75f

        /** Sans la place d'un dixième de fenêtre au-dessus, le premier pas franc suffit. */
        const val FIRST_STEP_DP: Float = 8f

        /**
         * Les bornes sous une barre de [chromeDp], dans un hôte de [hostDp] : [restingDp] est la hauteur du clavier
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
                whole = if (offersWhole) max(large, hostDp - safeTopDp) else null,
                window = hostDp,
                chrome = chromeDp,
            )
        }
    }
}
