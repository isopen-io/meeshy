package me.meeshy.ui.component.lottie

import androidx.test.core.app.ApplicationProvider
import android.content.Context
import com.airbnb.lottie.LottieDrawable
import com.google.common.truth.Truth.assertThat
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Chaque Lottie embarqué se DESSINE : `LottieDrawable.setComposition` construit les couches que la première image
 * peindra. Un film qui se décode mais dont une couche ne se construit pas fait tomber l'app au premier dessin
 * (S8, Android 9, #21988 : le fil de Talkie Deux plantait dès que son décor était réellement dessiné).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BundledLottieDrawTest {

    private val context: Context = ApplicationProvider.getApplicationContext()

    private fun bundledFilms(): List<String> =
        listOf("appearance-lottie", "mee_stickers").flatMap { dir ->
            (context.assets.list(dir) ?: emptyArray()).filter { it.endsWith(".json") }.map { "$dir/$it" }
        }

    @Test
    fun everyBundledFilmBuildsItsLayers() {
        val films = bundledFilms()
        assertThat(films).isNotEmpty()

        val failing = films.mapNotNull { path ->
            val film = context.assets.open(path).use { LottieLayerSource.decodeFilm(it.readBytes()) }
                ?: return@mapNotNull null
            runCatching { LottieDrawable().setComposition(film.composition) }
                .exceptionOrNull()
                ?.let { "$path : ${it::class.simpleName} ${it.message}" }
        }

        assertThat(failing).isEmpty()
    }
}
