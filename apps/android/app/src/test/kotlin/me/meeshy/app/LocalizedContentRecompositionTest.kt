package me.meeshy.app

import android.content.Context
import android.content.res.Configuration
import android.graphics.Rect
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.Locale

/** Ce que le contenu localisé a vu à chacune de ses compositions. */
private class SeenContexts {
    val contexts = mutableListOf<Context>()
    val configurations = mutableListOf<Configuration>()
}

@Composable
private fun LocalizedProbe(seen: SeenContexts) {
    seen.contexts += LocalContext.current
    seen.configurations += LocalConfiguration.current
}

/**
 * La fenêtre réédite sa configuration au démarrage, à l'identique (#22232). `LocalContext` est un local statique :
 * un contexte neuf recompose TOUT l'arbre sans qu'aucun écran ne puisse sauter.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class LocalizedContentRecompositionTest {

    @get:Rule
    val compose = createComposeRule()

    private fun mount(languageCode: String?, seen: SeenContexts): MutableState<Configuration> {
        val window = mutableStateOf(Configuration(ApplicationProvider.getApplicationContext<Context>().resources.configuration))
        compose.setContent {
            CompositionLocalProvider(LocalConfiguration provides window.value) {
                LocalizedContent(languageCode = languageCode) { LocalizedProbe(seen) }
            }
        }
        compose.waitForIdle()
        return window
    }

    /** La fenêtre change ses bornes (rideau levé, barres posées) : rien que les ressources lisent. */
    private fun Configuration.withWindowBounds(right: Int): Configuration = Configuration(this).also { copy ->
        val window = Configuration::class.java.getField("windowConfiguration").get(copy)
        window.javaClass.getMethod("setAppBounds", Rect::class.java).invoke(window, Rect(0, 0, right, 1_000))
    }

    @Test
    fun `une configuration dont seule la fenetre change ne recompose pas le contenu localise`() {
        val seen = SeenContexts()
        val window = mount("fr", seen)

        compose.runOnIdle { window.value = window.value.withWindowBounds(right = 1_080) }
        compose.waitForIdle()

        assertThat(seen.contexts).hasSize(1)
    }

    @Test
    fun `sans langue choisie une configuration dont seule la fenetre change ne recompose pas le contenu`() {
        val seen = SeenContexts()
        val window = mount(null, seen)

        compose.runOnIdle { window.value = window.value.withWindowBounds(right = 1_080) }
        compose.waitForIdle()

        assertThat(seen.contexts).hasSize(1)
    }

    @Test
    fun `une langue forcee ne recompose pas le contenu quand la fenetre s aligne sur elle`() {
        val seen = SeenContexts()
        val window = mount("fr", seen)

        compose.runOnIdle { window.value = Configuration(window.value).apply { setLocale(Locale.GERMAN) } }
        compose.waitForIdle()

        assertThat(seen.contexts).hasSize(1)
    }

    @Test
    fun `un vrai changement de configuration atteint toujours le contenu`() {
        val seen = SeenContexts()
        val window = mount("fr", seen)

        compose.runOnIdle {
            window.value = Configuration(window.value).apply {
                uiMode = (uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or Configuration.UI_MODE_NIGHT_YES
            }
        }
        compose.waitForIdle()

        assertThat(seen.configurations.last().uiMode and Configuration.UI_MODE_NIGHT_MASK).isEqualTo(Configuration.UI_MODE_NIGHT_YES)
        assertThat(seen.configurations.last().locales[0].language).isEqualTo("fr")
        assertThat(seen.contexts.last()).isNotSameInstanceAs(seen.contexts.first())
    }
}
