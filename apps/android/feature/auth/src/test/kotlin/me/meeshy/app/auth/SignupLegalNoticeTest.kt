package me.meeshy.app.auth

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class SignupLegalNoticeTest {

    @Test
    fun `the two groups of words are the links, the rest of the sentence is plain`() {
        val segments = SignupLegalNotice.segments(
            format = "By continuing, you agree to the %1\$s and the %2\$s.",
            terms = "terms of use",
            privacy = "privacy policy",
        )

        assertThat(segments).containsExactly(
            SignupLegalSegment("By continuing, you agree to the ", null),
            SignupLegalSegment("terms of use", SignupLegalLink.Terms),
            SignupLegalSegment(" and the ", null),
            SignupLegalSegment("privacy policy", SignupLegalLink.Privacy),
            SignupLegalSegment(".", null),
        ).inOrder()
    }

    @Test
    fun `a language that names the privacy policy first keeps each link on its own words`() {
        val segments = SignupLegalNotice.segments(format = "%2\$s, %1\$s", terms = "T", privacy = "P")

        assertThat(segments).containsExactly(
            SignupLegalSegment("P", SignupLegalLink.Privacy),
            SignupLegalSegment(", ", null),
            SignupLegalSegment("T", SignupLegalLink.Terms),
        ).inOrder()
    }

    @Test
    fun `a sentence that lost a slot still reads whole, without inventing a link`() {
        val segments = SignupLegalNotice.segments(format = "Accept the %1\$s.", terms = "terms", privacy = "privacy")

        assertThat(segments.joinToString("") { it.text }).isEqualTo("Accept the terms.")
        assertThat(segments.mapNotNull { it.link }).containsExactly(SignupLegalLink.Terms)
    }
}
