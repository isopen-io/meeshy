package me.meeshy.sdk.playback

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** « Lecture automatique » (#26782) : éteinte tant que personne n'a choisi, retenue d'une ouverture à l'autre, partie avec le compte. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AudioFullscreenAutoplayStoreTest {

    private val context: Context get() = ApplicationProvider.getApplicationContext()

    @Test
    fun `sans choix, elle est desactivee`() {
        assertThat(SharedPreferencesAudioFullscreenAutoplayStore(context).isOn.value).isFalse()
    }

    @Test
    fun `le choix est retenu d une ouverture a l autre, dans les deux sens`() {
        SharedPreferencesAudioFullscreenAutoplayStore(context).set(true)
        assertThat(SharedPreferencesAudioFullscreenAutoplayStore(context).isOn.value).isTrue()

        SharedPreferencesAudioFullscreenAutoplayStore(context).set(false)
        assertThat(SharedPreferencesAudioFullscreenAutoplayStore(context).isOn.value).isFalse()
    }

    @Test
    fun `la deconnexion emporte le choix du compte`() = runTest {
        val store = SharedPreferencesAudioFullscreenAutoplayStore(context)
        store.set(true)

        store.clear()

        assertThat(store.isOn.value).isFalse()
        assertThat(SharedPreferencesAudioFullscreenAutoplayStore(context).isOn.value).isFalse()
    }
}
