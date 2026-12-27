package me.meeshy.app.navigation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.navigation.NavHostController
import me.meeshy.app.kernel.KernelPanelPage
import me.meeshy.core.kernel.kept.KernelKeptOrigin
import me.meeshy.ui.component.composer.ComposerKernelPage

/** L'onglet Kernel du panneau d'ajout (#24444) : la conversation ne connaît pas le coffre, l'application le lui prête. */
@Composable
internal fun rememberComposerKernelPage(navController: NavHostController): ComposerKernelPage = remember(navController) {
    { current, accent, onLeave, onClosePanel, onPick ->
        val openConversation = rememberKeptMessageOpener(navController)
        KernelPanelPage(
            current = current,
            accent = accent,
            onLeave = onLeave,
            onPick = onPick,
            onCreatePassword = { navController.navigateSingleTop(Routes.CHANGE_PASSWORD) },
            onOpenConversation = { origin ->
                onClosePanel()
                openConversation(origin)
            },
        )
    }
}

/**
 * D'un message gardé à sa conversation (#26055), par le même chemin qu'une notification touchée : les surfaces présentées
 * se referment, et le verrou d'une conversation se demande encore.
 */
@Composable
internal fun rememberKeptMessageOpener(navController: NavHostController): (KernelKeptOrigin) -> Unit {
    val navigator = LocalAppNavigator.current
    return remember(navigator, navController) {
        { origin ->
            if (navigator != null) {
                navigator.openConversation(origin.conversationId, origin.messageId)
            } else {
                navController.navigateSingleTop(Routes.chat(origin.conversationId, origin.messageId))
            }
        }
    }
}
