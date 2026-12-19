package me.meeshy.ui.component.people

import com.google.common.truth.Truth.assertThat
import java.util.Locale
import org.junit.Test

class FriendSuggestionReasonTextTest {

    @Test
    fun `a shared language is named in the interface language, not in its own`() {
        assertThat(sharedLanguageName("es", Locale.FRENCH)).isEqualTo("espagnol")
        assertThat(sharedLanguageName("fr", Locale.ENGLISH)).isEqualTo("French")
    }

    @Test
    fun `a blank code stays blank rather than inventing a language`() {
        assertThat(sharedLanguageName("", Locale.ENGLISH)).isEmpty()
    }
}
