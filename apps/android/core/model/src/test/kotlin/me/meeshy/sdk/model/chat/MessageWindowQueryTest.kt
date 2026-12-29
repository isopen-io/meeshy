package me.meeshy.sdk.model.chat

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class MessageWindowQueryTest {

    private val window = listOf("api", "v1", "conversations", "c1", "messages")

    private fun additions(
        vararg named: String,
        method: String = "GET",
        path: List<String> = window,
        languages: List<String> = listOf("fr", "en"),
    ) = MessageWindowQuery.additions(method, path, named.toSet(), languages)

    @Test
    fun `la page recente demande les langues du lecteur et renonce au decompte`() {
        assertThat(additions()).containsExactly("languages", "fr,en", "total", "false")
        assertThat(additions("offset", "limit")).containsExactly("languages", "fr,en", "total", "false")
    }

    @Test
    fun `une lecture par curseur ne demande que les langues, elle ne compte deja rien`() {
        listOf("before", "after", "around").forEach { cursor ->
            assertThat(additions(cursor, "limit")).containsExactly("languages", "fr,en")
        }
    }

    @Test
    fun `les fenetres jointes a la liste se demandent dans les memes langues, une synchro sans fenetre ne demande rien`() {
        val sync = listOf("api", "v1", "sync")
        assertThat(MessageWindowQuery.additions("GET", sync, setOf("since", "windows"), listOf("fr", "en"))).containsExactly("languages", "fr,en")
        assertThat(MessageWindowQuery.additions("GET", sync, setOf("since"), listOf("fr", "en"))).isEmpty()
    }

    @Test
    fun `ce que l appelant a pose n est jamais remplace`() {
        assertThat(additions("languages", "total")).isEmpty()
        assertThat(additions("languages", "view")).containsExactly("total", "false")
    }

    @Test
    fun `sans langue connue la passerelle sert toutes les traductions`() {
        assertThat(additions(languages = emptyList())).containsExactly("total", "false")
    }

    @Test
    fun `aucune autre route ne change`() {
        listOf(
            listOf("api", "v1", "conversations", "c1", "messages", "search"),
            listOf("api", "v1", "conversations", "c1", "messages", "m1", "receipts"),
            listOf("api", "v1", "conversations", "c1"),
            listOf("api", "v1", "conversations", "", "messages"),
            listOf("api", "v1", "messages"),
            listOf("messages"),
        ).forEach { assertThat(additions(path = it)).isEmpty() }
        assertThat(additions(method = "POST")).isEmpty()
    }

    @Test
    fun `les langues du lecteur commencent par celle de l interface et suivent son prisme sans doublon`() {
        assertThat(MessageWindowQuery.readerLanguages("de", listOf("fr", "en-US", "de"))).containsExactly("de", "fr", "en").inOrder()
        assertThat(MessageWindowQuery.readerLanguages(null, listOf("fr", ""))).containsExactly("fr")
        assertThat(MessageWindowQuery.readerLanguages(null, emptyList())).isEmpty()
    }

    @Test
    fun `la liste ne depasse jamais le plafond du contrat`() {
        val many = (0 until 30).map { "${'a' + it / 26}${'a' + it % 26}" }
        assertThat(MessageWindowQuery.readerLanguages("fr", many)).hasSize(MessageWindowQuery.MAX_LANGUAGES)
    }

    @Test
    fun `une page dit les langues pour lesquelles elle a ete demandee, comme la requete les ecrit`() {
        assertThat(MessageWindowQuery.languagesAsked(listOf("fr", "es"))).isEqualTo(additions(languages = listOf("fr", "es"))["languages"])
        assertThat(MessageWindowQuery.languagesAsked(emptyList())).isNull()
    }

    @Test
    fun `une page couvre un lecteur qui n a gagne aucune langue, quel que soit leur ordre`() {
        assertThat(MessageWindowQuery.covers(held = "de,fr,es", asked = "fr,es")).isTrue()
        assertThat(MessageWindowQuery.covers(held = "fr,es", asked = "es,fr")).isTrue()
    }

    @Test
    fun `une langue gagnee, meme au dernier rang, n est pas couverte`() {
        assertThat(MessageWindowQuery.covers(held = "fr,es", asked = "fr,es,de")).isFalse()
        assertThat(MessageWindowQuery.covers(held = "fr", asked = "es")).isFalse()
        assertThat(MessageWindowQuery.covers(held = "fil", asked = "fi")).isFalse()
    }

    @Test
    fun `une page sans filtre couvre tout le monde, un lecteur inconnu ne fait rien relire`() {
        assertThat(MessageWindowQuery.covers(held = null, asked = "fr,es")).isTrue()
        assertThat(MessageWindowQuery.covers(held = "fr,es", asked = null)).isTrue()
    }
}
