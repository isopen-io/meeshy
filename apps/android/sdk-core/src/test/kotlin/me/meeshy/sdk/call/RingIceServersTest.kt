package me.meeshy.sdk.call

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.SocketIceServer
import org.junit.Test

/** La mémoire des relais de sonnerie (#13815) : par appel, bornée, sans effet pour un jeu vide. */
class RingIceServersTest {

    private fun relay(n: Int) = listOf(SocketIceServer(urls = listOf("turn:r$n"), username = "u", credential = "p"))

    @Test
    fun `a ring's relays come back for its call and for no other`() {
        val ring = RingIceServers().apply { remember("c1", relay(1)) }

        assertThat(ring.servers("c1")).isEqualTo(relay(1))
        assertThat(ring.servers("c2")).isEmpty()
        assertThat(ring.servers("")).isEmpty()
    }

    @Test
    fun `an empty set or a blank call id remembers nothing, and an empty set never erases a served one`() {
        val ring = RingIceServers()
        ring.remember("", relay(1))
        ring.remember("c1", relay(1))
        ring.remember("c1", emptyList())

        assertThat(ring.servers("")).isEmpty()
        assertThat(ring.servers("c1")).isEqualTo(relay(1))
    }

    @Test
    fun `a newer set for the same call replaces the older`() {
        val ring = RingIceServers().apply { remember("c1", relay(1)); remember("c1", relay(2)) }

        assertThat(ring.servers("c1")).isEqualTo(relay(2))
    }

    @Test
    fun `only the most recent rings are kept`() {
        val ring = RingIceServers()
        (1..12).forEach { ring.remember("c$it", relay(it)) }

        assertThat(ring.servers("c1")).isEmpty()
        assertThat(ring.servers("c4")).isEmpty()
        assertThat(ring.servers("c5")).isEqualTo(relay(5))
        assertThat(ring.servers("c12")).isEqualTo(relay(12))
    }
}
