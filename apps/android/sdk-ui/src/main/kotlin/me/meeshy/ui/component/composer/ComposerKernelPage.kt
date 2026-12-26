package me.meeshy.ui.component.composer

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import me.meeshy.core.kernel.vault.KernelPickEvent
import me.meeshy.ui.component.kernel.LocalKernelKeep

/** Ce que reçoit l'hôte d'une pièce choisie dans le Kernel : elle s'annonce, avance, puis arrive en mémoire ou échoue. */
public typealias ComposerKernelDelivery = (KernelPickEvent) -> Unit

/**
 * My Kernel dans son onglet du panneau d'ajout (#24444, iOS `MyKernelPage`) : l'application fournit la page, qu'aucun
 * module de conversation ne connaît. `current` : la page est à l'écran ; dès qu'elle ne l'est plus, le coffre se verrouille.
 * `accent` est celui de la conversation ; `onLeave` (« Sortir ») rend l'onglet d'avant, le panneau restant ouvert ;
 * `onClosePanel` le referme quand la page mène à une autre conversation.
 */
public typealias ComposerKernelPage = @Composable (
    current: Boolean,
    accent: Color,
    onLeave: () -> Unit,
    onClosePanel: () -> Unit,
    onPick: ComposerKernelDelivery,
) -> Unit

public val LocalComposerKernelPage = staticCompositionLocalOf<ComposerKernelPage?> { null }

/** Le Kernel est-il servi à ce compte ? La porte est celle d'« Ajouter au Kernel » : compte inscrit, client OPAQUE, `/me/kernel`. */
@Composable
public fun composerKernelServed(): Boolean {
    val keeping = LocalKernelKeep.current
    LaunchedEffect(keeping) { keeping.refresh() }
    val available by keeping.isAvailable.collectAsState()
    return available
}
