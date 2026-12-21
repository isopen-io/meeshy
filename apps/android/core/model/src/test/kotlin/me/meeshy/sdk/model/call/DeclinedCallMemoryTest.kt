package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class DeclinedCallMemoryTest {

    private fun offer(callId: String, invited: Boolean = false) =
        WaitingCall(callId = callId, callerId = "u1", callerName = "Ana", isVideo = false, isInvitation = invited)

    @Test
    fun `une sonnerie relue pour un appel refuse est tue`() {
        val memory = DeclinedCallMemory().apply { remember("c1") }
        assertThat(memory.silences(offer("c1"))).isTrue()
    }

    @Test
    fun `un appel jamais refuse sonne`() {
        val memory = DeclinedCallMemory().apply { remember("c1") }
        assertThat(memory.silences(offer("c2"))).isFalse()
    }

    @Test
    fun `une invitation explicite resonne meme un appel refuse`() {
        val memory = DeclinedCallMemory().apply { remember("c1") }
        assertThat(memory.silences(offer("c1", invited = true))).isFalse()
    }

    @Test
    fun `la memoire est bornee et oublie le plus ancien refus`() {
        val memory = DeclinedCallMemory()
        (1..DeclinedCallMemory.MAX_REMEMBERED + 1).forEach { memory.remember("c$it") }
        assertThat(memory.silences(offer("c1"))).isFalse()
        assertThat(memory.silences(offer("c2"))).isTrue()
        assertThat(memory.silences(offer("c${DeclinedCallMemory.MAX_REMEMBERED + 1}"))).isTrue()
    }

    @Test
    fun `un refus repete redevient le plus recent`() {
        val memory = DeclinedCallMemory()
        (1..DeclinedCallMemory.MAX_REMEMBERED).forEach { memory.remember("c$it") }
        memory.remember("c1")
        memory.remember("c-new")
        assertThat(memory.silences(offer("c1"))).isTrue()
        assertThat(memory.silences(offer("c2"))).isFalse()
    }

    @Test
    fun `un identifiant blanc n est pas retenu`() {
        val memory = DeclinedCallMemory().apply { remember(" ") }
        assertThat(memory.silences(offer(" "))).isFalse()
    }
}
