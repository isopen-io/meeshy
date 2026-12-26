package me.meeshy.sdk.composer

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** #22603 — l'absence des publications se retient par serveur, survit au processus, et expire. */
@RunWith(RobolectricTestRunner::class)
class SharedPrefsSceneLibraryMemoryTest {

    private var clock = 1_800_000_000_000L

    private fun memory(origin: String = "https://gate.meeshy.me") =
        SharedPrefsSceneLibraryMemory(ApplicationProvider.getApplicationContext<Context>(), origin) { clock }

    @Test
    fun `an unknown server is not absent`() {
        assertThat(memory().isAbsent()).isFalse()
    }

    @Test
    fun `an absence is remembered by the next launch, for this server only`() {
        memory().learn(absent = true)

        assertThat(memory().isAbsent()).isTrue()
        assertThat(memory("https://gate.staging.meeshy.me").isAbsent()).isFalse()
    }

    @Test
    fun `an absence expires, so a route deployed since is seen again`() {
        memory().learn(absent = true)

        clock += SIX_HOURS - 1
        assertThat(memory().isAbsent()).isTrue()
        clock += 1
        assertThat(memory().isAbsent()).isFalse()
    }

    @Test
    fun `a route that answers clears the absence`() {
        memory().learn(absent = true)

        memory().learn(absent = false)

        assertThat(memory().isAbsent()).isFalse()
    }

    private companion object {
        const val SIX_HOURS = 6 * 3_600_000L
    }
}
