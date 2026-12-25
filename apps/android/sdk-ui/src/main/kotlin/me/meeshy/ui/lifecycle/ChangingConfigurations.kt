package me.meeshy.ui.lifecycle

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import me.meeshy.ui.component.permission.findActivity

/** L'activité se recrée (langue, thème, taille du texte) : son ON_STOP n'est pas un départ en arrière-plan (#13667). */
@Composable
public fun rememberIsChangingConfigurations(): () -> Boolean {
    val context = LocalContext.current
    return remember(context) { { context.findActivity()?.isChangingConfigurations == true } }
}
