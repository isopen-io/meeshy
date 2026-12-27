package me.meeshy.sdk.model.presence

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiParticipant
import org.junit.Test
import java.time.ZoneOffset
import java.util.Locale

/** « Qui épie ? » (#26295) : qui l'on sait nommer, la ligne de l'en-tête, l'heure d'un épiage. */
class ConversationPeekSubjectTest {

    private val participants = listOf(
        ApiParticipant(id = "p0", userId = "me", displayName = "Moi"),
        ApiParticipant(id = "p1", userId = "awa", displayName = "Awa", avatar = "a.jpg"),
        ApiParticipant(id = "p2", userId = "kofi", displayName = " ", username = "kofi_k"),
        ApiParticipant(id = "p3", userId = null, displayName = "Invité"),
        ApiParticipant(id = "p4", userId = "muet"),
    )

    @Test
    fun `un groupe nomme ses membres depuis ce que la ligne porte deja, et n'a pas de pair`() {
        val subject = ConversationPeekSubject.of(ApiConversation(id = "g", type = "group", participants = participants), "Saveurs", "me")

        assertThat(subject.peerUserId).isNull()
        assertThat(subject.name).isEqualTo("Saveurs")
        assertThat(subject.member("awa")).isEqualTo(PeekMember("awa", "Awa", "a.jpg"))
        assertThat(subject.nameOf("kofi")).isEqualTo("kofi_k")
        assertThat(subject.nameOf("muet")).isNull()
        assertThat(subject.nameOf("inconnu")).isNull()
    }

    @Test
    fun `un direct a un pair, jamais le lecteur`() {
        val direct = ApiConversation(id = "d", type = "direct", participants = participants.take(2))

        assertThat(ConversationPeekSubject.of(direct, "Awa", "me").peerUserId).isEqualTo("awa")
        assertThat(ConversationPeekSubject.of(direct, "Awa", "me").avatarUrl).isEqualTo("a.jpg")
        assertThat(ConversationPeekSubject.of(direct, "Awa", null).peerUserId).isNull()
    }

    @Test
    fun `la ligne dit un nom, deux noms, puis le nombre`() {
        val names = mapOf("a" to "Awa", "k" to "Kofi", "n" to "Nadia")

        assertThat(PeekLine.of(emptySet(), names::get)).isNull()
        assertThat(PeekLine.of(setOf("a"), names::get)).isEqualTo(PeekLine.One("Awa"))
        assertThat(PeekLine.of(linkedSetOf("a", "k"), names::get)).isEqualTo(PeekLine.Two("Awa", "Kofi"))
        assertThat(PeekLine.of(setOf("a", "k", "n"), names::get)).isEqualTo(PeekLine.Count(3))
    }

    @Test
    fun `un nom inconnu ne s'invente pas, on dit combien`() {
        assertThat(PeekLine.of(setOf("x")) { null }).isEqualTo(PeekLine.Count(1))
        assertThat(PeekLine.of(setOf("a", "x")) { if (it == "a") "Awa" else null }).isEqualTo(PeekLine.Count(2))
    }

    @Test
    fun `l'heure se lit seule le jour meme, avec sa date passe minuit`() {
        val day = 86_400_000L
        val at = 18 * 3_600_000L + 12 * 60_000L

        assertThat(PeekClock.label(at, at + 60_000L, ZoneOffset.UTC, Locale.FRANCE)).isEqualTo("18:12")
        assertThat(PeekClock.label(at, at + day, ZoneOffset.UTC, Locale.FRANCE)).isEqualTo("01/01/1970 18:12")
    }
}
