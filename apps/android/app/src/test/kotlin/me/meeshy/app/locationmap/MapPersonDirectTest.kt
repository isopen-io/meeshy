package me.meeshy.app.locationmap

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.app.contacts.SuggestionWriteStrings
import me.meeshy.sdk.conversation.DirectOpenResult
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import org.junit.Test

/** Écrire ou appeler une personne touchée sur la carte (#22546) passe par son direct, ouvert ou créé. */
class MapPersonDirectTest {
    private val strings = object : SuggestionWriteStrings {
        override fun queued() = "en file"
        override fun failed() = "échec"
    }

    private fun direct(result: DirectOpenResult, toasts: FeedbackToastCenter = FeedbackToastCenter()) =
        MapPersonDirect(open = { result }, toasts = toasts, strings = strings)

    @Test
    fun `un direct ouvert rend sa conversation`() = runTest {
        assertThat(direct(DirectOpenResult.Opened("c1", created = false)).conversationWith("u2")).isEqualTo("c1")
    }

    @Test
    fun `un direct mis en file ne rend rien et le dit`() = runTest {
        val toasts = FeedbackToastCenter()

        assertThat(direct(DirectOpenResult.Queued, toasts).conversationWith("u2")).isNull()
        assertThat(toasts.current.value?.message).isEqualTo("en file")
        assertThat(toasts.current.value?.kind).isEqualTo(FeedbackToastKind.INFO)
    }

    @Test
    fun `un direct refuse ne rend rien et le dit`() = runTest {
        val toasts = FeedbackToastCenter()

        assertThat(direct(DirectOpenResult.Failed, toasts).conversationWith("u2")).isNull()
        assertThat(toasts.current.value?.kind).isEqualTo(FeedbackToastKind.ERROR)
    }

    @Test
    fun `une ouverture qui casse est un echec dit, jamais un plantage`() = runTest {
        val toasts = FeedbackToastCenter()
        val broken = MapPersonDirect(open = { error("réseau") }, toasts = toasts, strings = strings)

        assertThat(broken.conversationWith("u2")).isNull()
        assertThat(toasts.current.value?.message).isEqualTo("échec")
    }
}
