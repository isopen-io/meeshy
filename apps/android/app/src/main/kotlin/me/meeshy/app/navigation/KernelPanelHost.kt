package me.meeshy.app.navigation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.navigation.NavHostController
import me.meeshy.app.kernel.KernelPanelPage
import me.meeshy.ui.component.composer.ComposerKernelPage

/** L'onglet Kernel du panneau d'ajout (#24444) : la conversation ne connaît pas le coffre, l'application le lui prête. */
@Composable
internal fun rememberComposerKernelPage(navController: NavHostController): ComposerKernelPage = remember(navController) {
    { current, accent, onLeave, onPick ->
        KernelPanelPage(
            current = current,
            accent = accent,
            onLeave = onLeave,
            onPick = onPick,
            onCreatePassword = { navController.navigateSingleTop(Routes.CHANGE_PASSWORD) },
        )
    }
}
