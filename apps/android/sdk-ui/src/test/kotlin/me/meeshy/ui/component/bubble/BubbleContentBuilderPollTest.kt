package me.meeshy.ui.component.bubble

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiMessage
import org.junit.Test

/** #21277 — une bulle sait qu'elle porte un sondage : sa question reste son texte, la carte se pose dessous. */
class BubbleContentBuilderPollTest {

    private class Prefs(override val systemLanguage: String?) : LanguageResolver.ContentLanguagePreferences {
        override val regionalLanguage: String? = null
        override val customDestinationLanguage: String? = null
    }

    private fun build(messageType: String) =
        BubbleContentBuilder.build(
            message = ApiMessage(
                id = "m1",
                conversationId = "c1",
                senderId = "p1",
                content = "On mange où ?",
                originalLanguage = "fr",
                messageType = messageType,
            ),
            currentUserId = "me",
            preferences = Prefs("fr"),
            readerLanguage = "fr",
            readerTimeZoneId = "Europe/Paris",
        )

    @Test
    fun `un message de type poll fait une bulle de sondage dont le texte est la question`() {
        val content = build("poll")

        assertThat(content.isPoll).isTrue()
        assertThat(content.text).isEqualTo("On mange où ?")
    }

    @Test
    fun `un message texte n'est pas un sondage`() {
        assertThat(build("text").isPoll).isFalse()
    }
}
