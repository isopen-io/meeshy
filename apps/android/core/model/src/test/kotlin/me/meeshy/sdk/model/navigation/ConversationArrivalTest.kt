package me.meeshy.sdk.model.navigation

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ConversationArrivalTest {
    private fun arrival(current: String?, messageId: String?) =
        ConversationArrival.decide(listOf("conversations", current), "chat/c1", messageId)

    @Test
    fun `un message de la conversation ouverte s'y rejoint, qu'elle ait ete ouverte sur lui ou non`() {
        listOf("chat/c1", "chat/c1?messageId=m0", "chat/c1?messageId=m1").forEach { current ->
            assertThat(arrival(current, "m1")).isEqualTo(ConversationArrival.LandOn("m1"))
        }
    }

    @Test
    fun `sans message, la conversation ouverte reste comme elle est`() {
        listOf("chat/c1", "chat/c1?messageId=m1").forEach { current ->
            listOf(null, " ").forEach { assertThat(arrival(current, it)).isEqualTo(ConversationArrival.Stay) }
        }
    }

    @Test
    fun `ailleurs, la conversation s'ouvre`() {
        listOf(null, "", "conversations", "chat/c2", "chat/c12?messageId=m1", "chat/c1/info", "settings/kernel").forEach { current ->
            assertThat(arrival(current, "m1")).isEqualTo(ConversationArrival.Open)
        }
    }

    /** #26637 — une notification touchée pendant qu'un autre écran la couvre : on y revient, on n'en empile pas une copie. */
    @Test
    fun `ouverte sous un autre ecran, on y revient et on rejoint le message`() {
        listOf("chat/c1", "chat/c1?messageId=m0").forEach { opened ->
            listOf(listOf("profile/u1"), listOf("chat/c2?messageId=m1", "settings/kernel")).forEach { above ->
                val stack = listOf("conversations", opened) + above

                assertThat(ConversationArrival.decide(stack, "chat/c1", "m1")).isEqualTo(ConversationArrival.ReturnTo("m1"))
                assertThat(ConversationArrival.decide(stack, "chat/c1", " ")).isEqualTo(ConversationArrival.ReturnTo(null))
            }
        }
    }

    @Test
    fun `aucun ecran, la conversation s'ouvre`() {
        assertThat(ConversationArrival.decide(emptyList(), "chat/c1", "m1")).isEqualTo(ConversationArrival.Open)
    }
}
