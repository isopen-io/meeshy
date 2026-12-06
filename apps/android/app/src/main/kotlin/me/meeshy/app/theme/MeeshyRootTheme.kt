package me.meeshy.app.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import me.meeshy.sdk.model.AppThemeMode
import me.meeshy.sdk.model.SystemBarsAppearance
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Le thème de la racine, posé SOUS le contenu localisé : il lit la configuration que celui-ci dédoublonne, jamais celle
 * que la fenêtre réédite à l'identique au démarrage, donc la racine ne se recompose pas une seconde fois (#22232). Les
 * icônes de la barre d'état suivent le thème CHOISI dans l'app, pas seulement celui du système (#13666).
 */
@Composable
internal fun MeeshyRootTheme(
    themeMode: AppThemeMode,
    onSystemBars: (SystemBarsAppearance) -> Unit,
    content: @Composable () -> Unit,
) {
    val systemBars = SystemBarsAppearance.of(themeMode, isSystemInDarkTheme())
    DisposableEffect(systemBars) {
        onSystemBars(systemBars)
        onDispose {}
    }
    MeeshyTheme(darkTheme = systemBars.darkTheme, content = content)
}
