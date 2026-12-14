package me.meeshy.app.widget

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * Pure URI builder for a Quick Reply tap — `meeshy://conversation/{id}?draft={text}`. Navigation decodes the
 * `draft` query argument once (`Uri.decode`, which reads `+` literally), so a space travels as `%20`, never `+` (#23906).
 */
class QuickReplyDeepLinkTest {

    @Test
    fun `builds a plain-text draft URI`() {
        assertThat(QuickReplyDeepLink.uri("c1", "OK")).isEqualTo("meeshy://conversation/c1?draft=OK")
    }

    @Test
    fun `encodes spaces in the draft text as percent-20, never as a plus`() {
        assertThat(QuickReplyDeepLink.uri("c1", "Call me")).isEqualTo("meeshy://conversation/c1?draft=Call%20me")
    }

    @Test
    fun `encodes a literal plus sign so it never round-trips as a space`() {
        assertThat(QuickReplyDeepLink.uri("c1", "a+b")).isEqualTo("meeshy://conversation/c1?draft=a%2Bb")
    }

    @Test
    fun `encodes emoji`() {
        assertThat(QuickReplyDeepLink.uri("c1", "👍")).isEqualTo("meeshy://conversation/c1?draft=%F0%9F%91%8D")
    }

    @Test
    fun `embeds the conversation id verbatim`() {
        assertThat(QuickReplyDeepLink.uri("conv-42", "OK")).startsWith("meeshy://conversation/conv-42?")
    }
}
