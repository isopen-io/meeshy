package me.meeshy.app.navigation

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.lifecycle.HasDefaultViewModelProviderFactory
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import com.google.common.truth.Truth.assertThat
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlin.reflect.KClass
import androidx.lifecycle.viewmodel.CreationExtras

class RootProbeViewModel : ViewModel()

/** Un propriétaire dont la fabrique par défaut COÛTE (Hilt y bâtit la carte de toutes ses clés) : on compte ses demandes. */
private class CountingOwner : ViewModelStoreOwner, HasDefaultViewModelProviderFactory {
    override val viewModelStore = ViewModelStore()
    var factoryRequests = 0
    override val defaultViewModelProviderFactory: ViewModelProvider.Factory
        get() {
            factoryRequests++
            return object : ViewModelProvider.Factory {
                @Suppress("UNCHECKED_CAST")
                override fun <T : ViewModel> create(modelClass: KClass<T>, extras: CreationExtras): T = RootProbeViewModel() as T
            }
        }
}

/**
 * Les ViewModels de la racine sont pris UNE fois par propriétaire (#22566) : `MeeshyApp` se recompose à chaque
 * navigation, et chaque `hiltViewModel()` y redemandait la fabrique de l'activité, que Hilt reconstruit à chaque fois.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ActivityViewModelsTest {

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun `recomposer la racine ne redemande pas la fabrique et rend la meme instance que viewModel`() {
        val owner = CountingOwner()
        var tick by mutableIntStateOf(0)
        val seen = mutableListOf<RootProbeViewModel>()
        var shared: RootProbeViewModel? = null
        compose.setContent {
            CompositionLocalProvider(LocalViewModelStoreOwner provides owner) {
                @Suppress("UNUSED_EXPRESSION") tick
                seen += rememberActivityViewModel<RootProbeViewModel>()
                if (shared == null) shared = viewModel<RootProbeViewModel>()
            }
        }
        repeat(3) {
            tick++
            compose.waitForIdle()
        }

        assertThat(seen.size).isAtLeast(4)
        assertThat(seen.distinct()).containsExactly(shared)
        assertThat(owner.factoryRequests).isAtMost(2)
    }
}
