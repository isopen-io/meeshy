package me.meeshy.sdk.call

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.CallVoicemailOffer
import me.meeshy.sdk.model.call.CallVoicemailOfferLaw
import org.junit.Test

class PendingVoicemailStoreTest {

    private class Clock(var now: Long = 1_000L)

    private fun store(clock: Clock = Clock()) = PendingVoicemailStore { clock.now }

    @Test
    fun `la conversation prend une fois l'appel laisse par l'ecran de fin`() {
        val store = store()
        store.leave(CallVoicemailOffer("conv-1", "call-1"))

        assertThat(store.take("conv-1")).isEqualTo("call-1")
        assertThat(store.take("conv-1")).isNull()
    }

    @Test
    fun `une autre conversation ne prend pas la demande, qui reste pour la sienne`() {
        val store = store()
        store.leave(CallVoicemailOffer("conv-1", "call-1"))

        assertThat(store.take("conv-2")).isNull()
        assertThat(store.take("conv-1")).isEqualTo("call-1")
    }

    @Test
    fun `une demande oubliee au-dela de la fenetre de la passerelle ne s'arme plus`() {
        val clock = Clock()
        val store = store(clock)
        store.leave(CallVoicemailOffer("conv-1", "call-1"))
        clock.now += CallVoicemailOfferLaw.ADMISSION_WINDOW_MILLIS + 1

        assertThat(store.take("conv-1")).isNull()
    }

    @Test
    fun `la derniere demande remplace la precedente`() {
        val store = store()
        store.leave(CallVoicemailOffer("conv-1", "call-1"))
        store.leave(CallVoicemailOffer("conv-1", "call-2"))

        assertThat(store.take("conv-1")).isEqualTo("call-2")
    }
}
