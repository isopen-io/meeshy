package me.meeshy.ui.component.kit

import kotlin.math.roundToInt

/**
 * Un repère de la poignée de défilement rapide : une date, une période, une lettre, un pack. [label] est ce que la bulle
 * annonce, déjà traduit ; [section] (l'année d'un mois, par exemple) se pose LE LONG de la piste, au premier repère qui la
 * porte. Pendant iOS : `MeeshyAddPanelMark`.
 */
public data class MeeshyAddPanelMark(
    val id: String,
    val label: String,
    val section: String? = null,
)

/** Une section posée le long de la piste : son libellé et la place de son premier repère, de 0 (haut) à 1 (bas). */
public data class MeeshyAddPanelSectionLabel(val label: String, val fraction: Float)

/**
 * **La loi de la poignée de défilement rapide (K56, loi 1)** : pure. La piste couvre la hauteur de la liste ; le repère
 * sous le doigt se lit à sa place sur la piste, bornée à ses deux bouts ; TalkBack avance d'un repère à la fois.
 * Pendant iOS : `MeeshyAddPanelScrollRule`.
 */
public object MeeshyAddPanelScrollRule {
    /** En deçà, la liste n'est pas longue : pas de poignée. */
    public const val MINIMUM_MARKS: Int = 2
    public const val TRACK_WIDTH_DP: Float = 5f
    public const val THUMB_WIDTH_DP: Float = 9f
    public const val THUMB_HEIGHT_DP: Float = 36f

    /** La largeur que le doigt saisit : une MARGE réservée à droite de la liste, que la piste ne partage avec rien. */
    public const val TOUCH_WIDTH_DP: Float = 28f

    /** L'écart minimal entre deux sections posées le long de la piste ; une section plus proche se tait (la bulle la dit). */
    public const val SECTION_GAP_DP: Float = 18f

    public fun showsHandle(markCount: Int): Boolean = markCount >= MINIMUM_MARKS

    /** Le repère sous le doigt ; `null` sans repère. */
    public fun index(y: Float, height: Float, count: Int): Int? {
        if (count <= 0) return null
        if (height <= 0f || count == 1) return 0
        return ((y / height).coerceIn(0f, 1f) * (count - 1)).roundToInt()
    }

    /** La place du curseur sur la piste, de 0 (haut) à 1 (bas). */
    public fun fraction(index: Int, count: Int): Float =
        if (count <= 1) 0f else (index.toFloat() / (count - 1)).coerceIn(0f, 1f)

    /** Le repère suivant ou précédent ; sans repère courant, le premier ou le dernier ; `null` au-delà d'un bout. */
    public fun stepped(from: Int?, count: Int, forward: Boolean): Int? {
        if (count <= 0) return null
        if (from == null) return if (forward) 0 else count - 1
        val next = if (forward) from + 1 else from - 1
        return next.takeIf { it in 0 until count }
    }

    /**
     * Le repère que la poignée montre : celui sous le doigt tant qu'il existe encore (les repères changent pendant le geste
     * quand la liste change), sinon celui de la liste.
     */
    public fun shown(dragged: Int?, current: Int?, count: Int): Int? =
        dragged?.takeIf { it in 0 until count } ?: current

    /**
     * Les sections posées le long de la piste : une au premier repère de chaque section, sauf si elle tombe à moins de [gap]
     * de la précédente posée ; aucune sans section ou sans hauteur.
     */
    public fun sections(sections: List<String?>, height: Float, gap: Float = SECTION_GAP_DP): List<MeeshyAddPanelSectionLabel> {
        if (height <= 0f) return emptyList()
        return sections.indices.fold(emptyList<MeeshyAddPanelSectionLabel>()) { placed, index ->
            val section = sections[index]
            val opens = section != null && section != sections.getOrNull(index - 1)
            val fraction = fraction(index, sections.size)
            val crowded = placed.lastOrNull()?.let { (fraction - it.fraction) * height < gap } == true
            if (section == null || !opens || crowded) placed else placed + MeeshyAddPanelSectionLabel(section, fraction)
        }
    }
}
