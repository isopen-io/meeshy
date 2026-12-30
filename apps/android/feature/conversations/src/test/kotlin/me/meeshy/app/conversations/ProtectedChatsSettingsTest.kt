package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.model.lock.LockPinError
import org.junit.Test

class ProtectedChatsSettingsTest {

    private val locks = InMemoryConversationLockStore().apply { setMasterPin("123456") }
    private val settings = ProtectedChatsSettings(locks)

    private fun type(pin: String) = pin.forEach { settings.onDigit(it - '0') }

    @Test
    fun `the first code is set without any other`() {
        settings.open()

        assertThat(settings.state.value).isEqualTo(ProtectedChatsSettingsState.Open)
        assertThat(settings.setCode("sesame")).isTrue()
        assertThat(locks.isProtectedCode("sesame")).isTrue()
    }

    @Test
    fun `once set, it neither changes nor goes without the main pin`() {
        locks.setProtectedCode("sesame")
        settings.open()
        assertThat(settings.state.value).isInstanceOf(ProtectedChatsSettingsState.Guarded::class.java)

        assertThat(settings.setCode("ouvre-toi")).isFalse()
        settings.removeCode()
        type("000000")

        assertThat((settings.state.value as ProtectedChatsSettingsState.Guarded).prompt.error).isEqualTo(LockPinError.MASTER_PIN_INCORRECT)
        assertThat(locks.isProtectedCode("sesame")).isTrue()
    }

    @Test
    fun `the main pin opens the settings of the code`() {
        locks.setProtectedCode("sesame")
        settings.open()

        type("123456")
        assertThat(settings.state.value).isEqualTo(ProtectedChatsSettingsState.Open)
        settings.removeCode()

        assertThat(locks.asksProtectedCode.value).isFalse()
    }

    @Test
    fun `closed, the sheet writes nothing`() {
        settings.open()
        settings.close()

        assertThat(settings.setCode("sesame")).isFalse()
        assertThat(locks.asksProtectedCode.value).isFalse()
    }
}
