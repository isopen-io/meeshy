package me.meeshy.app.navigation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner

/**
 * Le ViewModel de la racine, pris UNE fois par propriétaire (#22566). `hiltViewModel()` redemande à chaque composition
 * la fabrique par défaut de l'activité, et Hilt y reconstruit la carte de TOUTES ses clés de ViewModel ; `MeeshyApp`
 * se recompose à chaque navigation (elle lit l'entrée courante), d'où une dizaine de reconstructions par retour sur la
 * liste. Même magasin, même clé par défaut, même fabrique : c'est la même instance que `hiltViewModel()` rend.
 */
@Composable
inline fun <reified VM : ViewModel> rememberActivityViewModel(): VM {
    val owner = checkNotNull(LocalViewModelStoreOwner.current) { "Aucun ViewModelStoreOwner à la racine" }
    return remember(owner) { ViewModelProvider(owner)[VM::class.java] }
}
