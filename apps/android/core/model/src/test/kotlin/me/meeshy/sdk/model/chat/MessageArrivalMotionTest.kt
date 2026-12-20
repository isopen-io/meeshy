package me.meeshy.sdk.model.chat

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class MessageArrivalMotionTest {

    private val now = 1_000_000L
    private val fresh: (String) -> Long? = { now - 1_000L }

    @Test
    fun `un message neuf en tete du fil est une arrivee en temps reel`() {
        val cause = MessageArrivalMotion.cause(setOf("a", "b"), listOf("c", "b", "a"), fresh, now)
        assertThat(cause).isEqualTo(MessageArrivalMotion.Cause.Realtime)
        assertThat(MessageArrivalMotion.arrival(setOf("a", "b"), listOf("c", "b", "a"), fresh, now)).isEqualTo("c")
    }

    @Test
    fun `une pose sans message neuf n'a pas de cause`() {
        assertThat(MessageArrivalMotion.cause(setOf("a", "b"), listOf("b", "a"), fresh, now)).isNull()
        assertThat(MessageArrivalMotion.arrival(setOf("a", "b"), listOf("b", "a"), fresh, now)).isNull()
    }

    @Test
    fun `l'ouverture du fil n'est pas une arrivee`() {
        assertThat(MessageArrivalMotion.cause(emptySet(), listOf("b", "a"), fresh, now))
            .isEqualTo(MessageArrivalMotion.Cause.FirstRender)
        assertThat(MessageArrivalMotion.arrival(emptySet(), listOf("b", "a"), fresh, now)).isNull()
    }

    @Test
    fun `une fenetre entierement neuve n'est pas une arrivee`() {
        assertThat(MessageArrivalMotion.cause(setOf("x", "y"), listOf("b", "a"), fresh, now))
            .isEqualTo(MessageArrivalMotion.Cause.FirstRender)
    }

    @Test
    fun `une page plus ancienne n'anime rien`() {
        assertThat(MessageArrivalMotion.cause(setOf("c", "b"), listOf("c", "b", "a"), fresh, now))
            .isEqualTo(MessageArrivalMotion.Cause.Pagination)
        assertThat(MessageArrivalMotion.arrival(setOf("c", "b"), listOf("c", "b", "a"), fresh, now)).isNull()
    }

    @Test
    fun `un message date de plus de trente secondes est un rattrapage`() {
        val stale: (String) -> Long? = { now - 30_001L }
        assertThat(MessageArrivalMotion.cause(setOf("a"), listOf("b", "a"), stale, now))
            .isEqualTo(MessageArrivalMotion.Cause.CatchUp)
        assertThat(MessageArrivalMotion.arrival(setOf("a"), listOf("b", "a"), stale, now)).isNull()
    }

    @Test
    fun `un message sans date est un rattrapage`() {
        assertThat(MessageArrivalMotion.cause(setOf("a"), listOf("b", "a"), { null }, now))
            .isEqualTo(MessageArrivalMotion.Cause.CatchUp)
    }

    @Test
    fun `la limite des trente secondes reste du temps reel`() {
        val edge: (String) -> Long? = { now - 30_000L }
        assertThat(MessageArrivalMotion.arrival(setOf("a"), listOf("b", "a"), edge, now)).isEqualTo("b")
    }

    @Test
    fun `une horloge d'appareil en retard sur le serveur reste du temps reel`() {
        val future: (String) -> Long? = { now + 60_000L }
        assertThat(MessageArrivalMotion.arrival(setOf("a"), listOf("b", "a"), future, now)).isEqualTo("b")
    }

    @Test
    fun `seul le plus recent d'un lot arrive en temps reel s'anime`() {
        assertThat(MessageArrivalMotion.arrival(setOf("a"), listOf("c", "b", "a"), fresh, now)).isEqualTo("c")
    }
}
