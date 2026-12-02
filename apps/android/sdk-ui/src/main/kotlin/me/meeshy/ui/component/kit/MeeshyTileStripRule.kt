package me.meeshy.ui.component.kit

import kotlin.math.roundToInt

/**
 * **Les lois de la bande**, pures et sans écran : quelle vignette est au centre, où mène un pas, ce qu'un toucher choisit,
 * ce qui reste en solo. Miroir de `MeeshyTileStripRule` (iOS), mêmes vecteurs.
 */
public object MeeshyTileStripRule {

    /** La vignette sous le milieu de la bande, pour un défilement de [scrolled] dp depuis la première ; les rebonds restent sur les bords. */
    public fun centeredIndex(scrolled: Float, pitch: Float, count: Int): Int? {
        if (count <= 0 || pitch <= 0f) return null
        return (scrolled / pitch).roundToInt().coerceIn(0, count - 1)
    }

    /** La vignette d'un pas plus loin, bornée aux extrémités. Sans courante, le pas part de la première ; sans vignette, rien. */
    public fun <T> stepping(selection: T?, ids: List<T>, step: Int): T? {
        if (ids.isEmpty()) return null
        val index = selection?.let { ids.indexOf(it) }?.takeIf { it >= 0 } ?: return ids.first()
        return ids[(index + step).coerceIn(0, ids.size - 1)]
    }

    /** Un toucher ne répond que sur une AUTRE vignette, active : la courante ne rappelle rien et ne joue rien. */
    public fun <T> responds(tapped: T, selection: T?, isEnabled: Boolean): Boolean = isEnabled && tapped != selection

    /** Les vignettes montrées : toutes, ou seule la courante en solo (pendant qu'on filme). Sans courante, un solo n'a rien à montrer. */
    public fun <T> shown(tiles: List<MeeshyTile<T>>, selection: T?, isSolo: Boolean): List<MeeshyTile<T>> {
        if (!isSolo) return tiles
        if (selection == null) return emptyList()
        return tiles.filter { it.id == selection }
    }

    /** Le nom se lit sous CHAQUE vignette : `Each`, hors carrousel. Un carrousel ne lit que le nom de la courante, sous la bande : jamais deux fois le même. */
    public fun namesOnEachTile(names: MeeshyTileNames, layout: MeeshyTileStripLayout): Boolean =
        names == MeeshyTileNames.Each && !layout.isCarousel

    /** Le nom de la courante se lit seul, sous la bande : `Current`, ou un carrousel dont les noms ne sont pas tus. */
    public fun nameUnderStrip(names: MeeshyTileNames, layout: MeeshyTileStripLayout): Boolean =
        names == MeeshyTileNames.Current || (layout.isCarousel && names != MeeshyTileNames.None)
}

/**
 * Ce qui se passe quand une vignette est touchée : désactivée, rien ; la courante, rien (ni rappel ni haptique) ; sinon UN
 * impact (sauf [MeeshyTileHaptic.None]), puis le rappel. Une loi pure, testée sans écran.
 */
internal object MeeshyTileStripTrigger {
    fun <T> perform(
        tapped: T,
        selection: T?,
        isEnabled: Boolean,
        haptic: MeeshyTileHaptic,
        play: () -> Unit,
        onSelect: (T) -> Unit,
    ): Boolean {
        if (!MeeshyTileStripRule.responds(tapped, selection, isEnabled)) return false
        if (haptic != MeeshyTileHaptic.None) play()
        onSelect(tapped)
        return true
    }
}

// region Ce que le lecteur d'écran entend

public enum class MeeshyTileRole {
    /** Un bouton par vignette, sélectionné ou non. */
    Choice,

    /** UN élément qu'on ajuste d'un pas : le carrousel. */
    Adjustable,
}

public object MeeshyTileStripAccessibility {
    public fun role(layout: MeeshyTileStripLayout): MeeshyTileRole =
        if (layout.isCarousel) MeeshyTileRole.Adjustable else MeeshyTileRole.Choice

    /** La valeur d'un carrousel : le nom de la courante, vide sans courante. */
    public fun <T> value(tiles: List<MeeshyTile<T>>, selection: T?): String {
        if (selection == null) return ""
        return tiles.firstOrNull { it.id == selection }?.name.orEmpty()
    }
}

// endregion

/** Ce qui décide qu'une plage visible vaut un rappel : seulement quand elle change. Défiler d'un pixel ne dit rien. */
public class MeeshyTileVisibleRangeTracker {
    private var hasReported = false
    private var last: IntRange? = null

    public fun reports(range: IntRange?): Boolean {
        if (hasReported && last == range) return false
        hasReported = true
        last = range
        return true
    }
}
