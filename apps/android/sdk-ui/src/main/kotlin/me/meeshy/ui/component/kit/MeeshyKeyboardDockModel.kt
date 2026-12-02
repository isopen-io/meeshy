package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.vector.ImageVector

/**
 * Ce que le champ montre sous la barre : le clavier du système, ou le panneau d'un outil. Jamais les deux. Miroir de
 * `MeeshyKeyboardDockInput` (iOS).
 */
@Immutable
public sealed interface MeeshyKeyboardDockInput {
    public data object Keyboard : MeeshyKeyboardDockInput

    public data class Panel(public val id: String) : MeeshyKeyboardDockInput

    /** L'identifiant du panneau ouvert ; `null` quand le clavier est levé. */
    public val panelId: String? get() = (this as? Panel)?.id
}

/**
 * Un outil de la barre : un panneau qui prend la place du clavier, ou une action simple ([opensPanel] faux). L'identifiant
 * est opaque, le nom est obligatoire et jamais peint (il vit dans l'accessibilité). Miroir de `MeeshyKeyboardDockItem` (iOS).
 */
@Immutable
public data class MeeshyKeyboardDockItem(
    public val id: String,
    public val label: String,
    public val icon: ImageVector,
    public val opensPanel: Boolean = true,
    public val isEnabled: Boolean = true,
    public val hint: String? = null,
    public val value: String? = null,
)

/**
 * La validation « OK » : son texte, le nom dit au lecteur d'écran, l'action. K17 ne termine rien lui-même.
 *
 * Comparable sur ses VALEURS : la fermeture n'en fait pas partie, un hôte qui l'écrit en ligne ne recompose pas la barre.
 * Miroir de `MeeshyKeyboardDockConfirm` (iOS).
 */
@Immutable
public class MeeshyKeyboardDockConfirm(
    public val title: String,
    public val label: String,
    public val action: () -> Unit,
    public val hint: String? = null,
    public val isEnabled: Boolean = true,
) {
    init {
        require(title.isNotEmpty()) { "MeeshyKeyboardDockConfirm : le titre est obligatoire et non vide" }
        require(label.isNotEmpty()) { "MeeshyKeyboardDockConfirm : le nom dit est obligatoire et non vide" }
    }

    /** L'action part une fois ; rien si la validation est désactivée. */
    public fun perform() {
        if (isEnabled) action()
    }

    override fun equals(other: Any?): Boolean =
        other is MeeshyKeyboardDockConfirm && title == other.title && label == other.label && hint == other.hint &&
            isEnabled == other.isEnabled

    override fun hashCode(): Int = listOf(title, label, hint, isEnabled).hashCode()
}

/**
 * La place que le dock occupe, publiée à l'hôte une fois par mouvement du clavier : l'hôte réduit sa scène de [reserve]
 * (le dock, de son bord haut au bas de la fenêtre, plus l'écart de scène ; 0 quand rien ne recouvre), dans le mouvement
 * de [durationMs]. Android n'annonce pas les claviers flottants : [isFloating] reste faux. Miroir de
 * `MeeshyKeyboardDockPlace` (iOS).
 */
@Immutable
public data class MeeshyKeyboardDockPlace(
    public val reserve: Float,
    public val keyboard: Float,
    public val durationMs: Int,
    public val isFloating: Boolean,
)

/** Une valeur par mouvement : une place identique à la précédente n'est pas republiée. */
public class MeeshyKeyboardDockPlaceGate {
    private var last: MeeshyKeyboardDockPlace? = null

    /** La place à publier, ou `null` si elle est celle déjà publiée. */
    public fun publish(place: MeeshyKeyboardDockPlace): MeeshyKeyboardDockPlace? {
        if (place == last) return null
        last = place
        return place
    }
}
