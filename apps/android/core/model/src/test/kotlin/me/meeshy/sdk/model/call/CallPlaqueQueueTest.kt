package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Spec de la file de la plaque d'appel — miroir de `CallPlaqueQueueTests.swift` (iOS #24192). */
class CallPlaqueQueueTest {

    private fun announcement(id: String, text: String = id) = CallPlaque(id, text)

    private fun request(id: String) = CallPlaque(id, id, CallPlaqueKind.Request(accept = "Autoriser", decline = "Refuser"))

    private fun waiting(id: String) = CallPlaque(id, id, CallPlaqueKind.Waiting(cancel = "Annuler"))

    private fun queue(vararg plaques: CallPlaque) = plaques.fold(CallPlaqueQueue()) { acc, p -> acc.enqueuing(p) }

    @Test
    fun `an empty queue shows nothing`() {
        assertThat(CallPlaqueQueue().current).isNull()
        assertThat(CallPlaqueQueue().count).isEqualTo(0)
    }

    @Test
    fun `announcements come out in the order they were posted`() {
        val q = queue(announcement("a"), announcement("b"), announcement("c"))

        assertThat(q.current?.id).isEqualTo("a")
        assertThat(q.dismissing("a").current?.id).isEqualTo("b")
        assertThat(q.ids()).containsExactly("a", "b", "c").inOrder()
    }

    @Test
    fun `a request goes ahead of the announcements that wait, never ahead of the plaque on show`() {
        val q = queue(announcement("a"), announcement("b"), request("r"))

        assertThat(q.ids()).containsExactly("a", "r", "b").inOrder()
        assertThat(q.current?.id).isEqualTo("a")
    }

    @Test
    fun `a request does not jump a request already waiting`() {
        val q = queue(announcement("a"), request("r1"), announcement("b"), request("r2"))

        assertThat(q.ids()).containsExactly("a", "r1", "r2", "b").inOrder()
    }

    @Test
    fun `a request posted on an empty queue is shown at once`() {
        assertThat(queue(request("r")).current?.id).isEqualTo("r")
    }

    @Test
    fun `a request goes last when only requests wait`() {
        assertThat(queue(request("r1"), request("r2")).ids()).containsExactly("r1", "r2").inOrder()
    }

    @Test
    fun `the same id replaces the words in place, without a second plaque`() {
        val q = queue(announcement("a", "one"), announcement("b"), announcement("a", "two"))

        assertThat(q.count).isEqualTo(2)
        assertThat(q.current?.text).isEqualTo("two")
        assertThat(q.ids()).containsExactly("a", "b").inOrder()
    }

    @Test
    fun `dismissing an unknown id changes nothing`() {
        val q = queue(announcement("a"))

        assertThat(q.dismissing("zz")).isEqualTo(q)
    }

    @Test
    fun `an announcement leaves by itself after four seconds, a request or a wait never`() {
        assertThat(announcement("a").autoDismissAfterMillis).isEqualTo(4_000L)
        assertThat(request("r").autoDismissAfterMillis).isNull()
        assertThat(waiting("w").autoDismissAfterMillis).isNull()
        assertThat(waiting("w").isRequest).isTrue()
    }

    /**
     * #24230 — une question qui attend DERRIÈRE la plaque montrée (une annonce qui ne part qu'une fois dessinée) se lit
     * quand même : c'est elle qui garde la pilule et qui se montre au-dessus d'un mode, sans quoi l'annonce, jamais
     * dessinée, ne partirait jamais et la question resterait cachée.
     */
    @Test
    fun `the question waiting behind the shown plaque is found, a wait or an announcement is not one`() {
        val behind = queue(announcement("a"), waiting("w"), request("r"))

        assertThat(behind.current?.id).isEqualTo("a")
        assertThat(behind.question?.id).isEqualTo("r")
        assertThat(queue(announcement("a"), waiting("w")).question).isNull()
        assertThat(CallPlaqueQueue().question).isNull()
    }
}
