package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiParticipant
import org.junit.Test

/**
 * #21148 — « Appeler » depuis la liste remet à l'hôte l'identité du pair, pour que la porte « peut-être au volant »
 * (#18754) lise son état servi avant de composer l'appel ; un groupe n'offre pas l'appel.
 */
class ConversationRowCallTest {

    private fun conversation(type: String) = ApiConversation(
        id = "c1",
        identifier = "c1",
        type = type,
        title = "Awa",
        participants = listOf(ApiParticipant(id = "p-me", userId = "me"), ApiParticipant(id = "p-awa", userId = "awa")),
    )

    @Test
    fun `appeler un direct depuis la liste remet le pair a l'hote`() {
        val calls = mutableListOf<Triple<String, String, String?>>()
        val navigation = ConversationRowNavigation(onCall = { id, name, peer -> calls += Triple(id, name, peer) })

        ConversationRowActions().withNavigation(navigation, conversation("direct"), "me").onCall!!.invoke()

        assertThat(calls.single().first).isEqualTo("c1")
        assertThat(calls.single().third).isEqualTo("awa")
    }

    @Test
    fun `un groupe n'offre pas l'appel`() {
        val navigation = ConversationRowNavigation(onCall = { _, _, _ -> })

        assertThat(ConversationRowActions().withNavigation(navigation, conversation("group"), "me").onCall).isNull()
    }
}
