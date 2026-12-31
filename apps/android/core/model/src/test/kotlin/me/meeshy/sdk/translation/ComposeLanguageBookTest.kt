package me.meeshy.sdk.translation

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Le carnet des langues retenues (#26727) : une langue par conversation, la dernière écrite, et un plafond. */
class ComposeLanguageBookTest {

    @Test
    fun `a conversation never written in remembers nothing`() {
        assertThat(ComposeLanguageBook().languageOf("c1")).isNull()
    }

    @Test
    fun `each conversation keeps the last language written in it`() {
        val book = ComposeLanguageBook().remembering("c1", "fr").remembering("c2", "es").remembering("c1", "en")

        assertThat(book.languageOf("c1")).isEqualTo("en")
        assertThat(book.languageOf("c2")).isEqualTo("es")
        assertThat(book.languages.keys).containsExactly("c2", "c1").inOrder()
    }

    @Test
    fun `past the cap the conversation written in longest ago is forgotten first`() {
        val full = (1..ComposeLanguageBook.MAX_CONVERSATIONS).fold(ComposeLanguageBook()) { book, i -> book.remembering("c$i", "fr") }

        val book = full.remembering("c1", "en").remembering("new", "es")

        assertThat(book.languages).hasSize(ComposeLanguageBook.MAX_CONVERSATIONS)
        assertThat(book.languageOf("c1")).isEqualTo("en")
        assertThat(book.languageOf("c2")).isNull()
        assertThat(book.languageOf("new")).isEqualTo("es")
    }

    @Test
    fun `a blank conversation or language is not remembered`() {
        val book = ComposeLanguageBook().remembering("c1", "fr")

        assertThat(book.remembering(" ", "en")).isSameInstanceAs(book)
        assertThat(book.remembering("c1", "")).isSameInstanceAs(book)
    }

    @Test
    fun `a book read back from its stored entries is the same book, in the same order`() {
        val book = ComposeLanguageBook().remembering("c1", "fr").remembering("c2", "es").remembering("c1", "en")

        val reread = ComposeLanguageBook(LinkedHashMap(book.languages))

        assertThat(reread).isEqualTo(book)
        assertThat(reread.remembering("c2", "de").languages.keys).containsExactly("c1", "c2").inOrder()
    }
}
