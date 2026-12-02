package me.meeshy.ui.component.kit

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.node.GlobalPositionAwareModifierNode
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.node.ModifierNodeElement

/** Le rôle d'une ligne : la ligne [Destructive] est TOUJOURS rangée en dernier par le kit. Pendant iOS : `MeeshyObjectMenuRole`. */
public enum class MeeshyObjectMenuRole {
    Normal,
    Destructive,
}

/** Le bord de l'ancre où le menu se pose de préférence ; il bascule de l'autre côté quand la place manque. */
public enum class MeeshyObjectMenuEdge {
    Above,
    Below,
}

/**
 * L'alignement horizontal : [End] pose le bord de fin du menu près de celui de la référence (le (…) en fin de pilule),
 * [Center] le centre sur le contrôle (un point : clic droit, touche Menu).
 */
public enum class MeeshyObjectMenuAlignment {
    End,
    Center,
}

/** Le fond derrière le menu : [Clear] ne se voit pas mais absorbe le toucher, [Dim] pose le voile doux sur tout le conteneur. */
public enum class MeeshyObjectMenuBackdrop {
    Clear,
    Dim,
}

/** Le retour haptique du choix d'une ligne ; [None] quand l'hôte joue le sien. */
public enum class MeeshyObjectMenuHaptic {
    Light,
    None,
}

/** Le rôle d'une vue ancre : le contrôle (…) qui ouvre le menu, ou la surface de verre qui le porte. */
public enum class MeeshyObjectMenuAnchorRole {
    Control,
    Surface,
}

/**
 * **Une ligne du menu** : une valeur, donc comparable et stable pour Compose. Ni rappel ni état : l'hôte reçoit l'[id]
 * choisi. Un titre vide retire la ligne ; sans [icon], le titre seul, sans trou ; [hint] est l'indication lue par le
 * lecteur d'écran. Pendant iOS : `MeeshyObjectMenuItem`.
 */
@Immutable
public data class MeeshyObjectMenuItem(
    public val id: String,
    public val title: String,
    public val icon: ImageVector? = null,
    public val role: MeeshyObjectMenuRole = MeeshyObjectMenuRole.Normal,
    public val hint: String? = null,
)

/**
 * **Où le menu s'ancre**, en pixels de la racine : le contrôle qui l'ouvre, et la surface de verre qui le porte (jamais
 * recouverte : le menu se pose à côté d'elle, pas dessus). Un point (clic droit, touche Menu) est un contrôle sans taille.
 */
@Immutable
public data class MeeshyObjectMenuAnchor(
    public val control: Rect,
    public val surface: Rect? = null,
) {
    public constructor(point: Offset) : this(control = Rect(point, Size.Zero))
}

/**
 * **L'ancre du menu, tenue par l'hôte** : les cadres du (…) et de sa surface, publiés par
 * [meeshyObjectMenuAnchor] dans les coordonnées de la racine, et le focus que le menu rend au (…) en se fermant. Une vue
 * ancre qui quitte la composition retire son cadre : une ancre disparue ferme le menu. Pendant iOS :
 * `MeeshyObjectMenuAnchorKey`.
 */
@Stable
public class MeeshyObjectMenuAnchorState internal constructor() {

    /** Le cadre du contrôle, en pixels de la racine ; `null` tant qu'il n'est pas posé, ou une fois disparu. */
    public var control: Rect? by mutableStateOf(null)
        internal set

    /** Le cadre de la surface de verre qui porte le contrôle ; `null` sans surface. */
    public var surface: Rect? by mutableStateOf(null)
        internal set

    /** Le focus du (…) : rendu au contrôle à la fermeture du menu. */
    public val focusRequester: FocusRequester = FocusRequester()

    /** Ancre le menu à un point de la racine (clic droit, touche Menu) : un contrôle sans taille, sans surface. */
    public fun anchorAt(point: Offset) {
        anchorAt(MeeshyObjectMenuAnchor(point))
    }

    /**
     * Ancre le menu à des cadres connus de l'hôte, en pixels de la racine, quand le (…) n'est pas une vue qui porte
     * [meeshyObjectMenuAnchor]. Pendant iOS : le paramètre `anchor:` de `.meeshyObjectMenu(...)`.
     */
    public fun anchorAt(anchor: MeeshyObjectMenuAnchor) {
        control = anchor.control
        surface = anchor.surface
    }

    internal fun publish(role: MeeshyObjectMenuAnchorRole, bounds: Rect) {
        when (role) {
            MeeshyObjectMenuAnchorRole.Control -> if (control != bounds) control = bounds
            MeeshyObjectMenuAnchorRole.Surface -> if (surface != bounds) surface = bounds
        }
    }

    internal fun withdraw(role: MeeshyObjectMenuAnchorRole) {
        when (role) {
            MeeshyObjectMenuAnchorRole.Control -> control = null
            MeeshyObjectMenuAnchorRole.Surface -> surface = null
        }
    }
}

/** L'ancre d'un menu d'objet : à garder chez l'hôte, qui la remet à [MeeshyObjectMenuHost]. */
@Composable
public fun rememberMeeshyObjectMenuAnchorState(): MeeshyObjectMenuAnchorState = remember { MeeshyObjectMenuAnchorState() }

/**
 * Déclare cette vue comme le contrôle (…) qui ouvre le menu, ou comme la surface de verre qui le porte
 * ([MeeshyObjectMenuAnchorRole.Surface]). Le cadre n'est publié qu'à la pose, jamais par image de défilement du menu.
 * Le contrôle porte le focus que le menu lui rend : poser ce modificateur AVANT le `clickable` du (…). Pendant iOS :
 * `.meeshyObjectMenuAnchor(_:)`.
 */
public fun Modifier.meeshyObjectMenuAnchor(
    state: MeeshyObjectMenuAnchorState,
    role: MeeshyObjectMenuAnchorRole = MeeshyObjectMenuAnchorRole.Control,
): Modifier {
    val published = this.then(MeeshyObjectMenuAnchorElement(state, role))
    return if (role == MeeshyObjectMenuAnchorRole.Control) published.focusRequester(state.focusRequester) else published
}

private data class MeeshyObjectMenuAnchorElement(
    val state: MeeshyObjectMenuAnchorState,
    val role: MeeshyObjectMenuAnchorRole,
) : ModifierNodeElement<MeeshyObjectMenuAnchorNode>() {
    override fun create(): MeeshyObjectMenuAnchorNode = MeeshyObjectMenuAnchorNode(state, role)

    override fun update(node: MeeshyObjectMenuAnchorNode) {
        node.state = state
        node.role = role
    }
}

private class MeeshyObjectMenuAnchorNode(
    var state: MeeshyObjectMenuAnchorState,
    var role: MeeshyObjectMenuAnchorRole,
) : Modifier.Node(), GlobalPositionAwareModifierNode {

    override fun onGloballyPositioned(coordinates: LayoutCoordinates) {
        if (coordinates.isAttached) state.publish(role, coordinates.boundsInRoot())
    }

    override fun onDetach() {
        state.withdraw(role)
    }
}
