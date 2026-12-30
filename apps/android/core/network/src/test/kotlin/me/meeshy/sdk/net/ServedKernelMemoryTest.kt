package me.meeshy.sdk.net

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** #23919 — ce qu'un serveur sert se retient par origine, et survit au processus. */
@RunWith(RobolectricTestRunner::class)
class ServedKernelMemoryTest {

    private fun memory(origin: String = "https://gate.meeshy.me") =
        SharedPrefsServedKernelMemory(ApplicationProvider.getApplicationContext<Context>(), origin)

    @Test
    fun `nothing is known before the first answer`() {
        assertThat(memory().isServed()).isFalse()
    }

    @Test
    fun `a served Kernel is remembered by the next launch, for this server only`() {
        memory().learn(served = true)

        assertThat(memory().isServed()).isTrue()
        assertThat(memory("https://staging.meeshy.me").isServed()).isFalse()
    }

    @Test
    fun `a Kernel the server no longer serves is forgotten`() {
        memory().learn(served = true)

        memory().learn(served = false)

        assertThat(memory().isServed()).isFalse()
    }

    @Test
    fun `what the server says is followed live`() {
        val memory = memory("https://live.meeshy.me")

        memory.learn(served = true)
        assertThat(memory.served.value).isTrue()

        memory.learn(served = false)
        assertThat(memory.served.value).isFalse()
    }
}
