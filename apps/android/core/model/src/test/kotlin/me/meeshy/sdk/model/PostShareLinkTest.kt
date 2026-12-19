package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.deeplink.ContentLinkTarget
import org.junit.Test

class PostShareLinkTest {

    @Test
    fun `the web link of a post is its canonical address, the one iOS and the web emit`() {
        assertThat(PostShareLink.webLink("6650c0ffee0000000000abcd"))
            .isEqualTo("https://meeshy.me/post/6650c0ffee0000000000abcd")
    }

    @Test
    fun `each kind is shared at its own canonical address`() {
        val id = "6650c0ffee0000000000abcd"
        assertThat(PostShareLink.webLink(id, PostType.POST)).isEqualTo("https://meeshy.me/post/$id")
        assertThat(PostShareLink.webLink(id, PostType.REEL)).isEqualTo("https://meeshy.me/reel/$id")
        assertThat(PostShareLink.webLink(id, PostType.STORY)).isEqualTo("https://meeshy.me/story/$id")
        assertThat(PostShareLink.webLink(id, PostType.STATUS)).isEqualTo("https://meeshy.me/mood/$id")
    }

    @Test
    fun `what is shared is read back as the content of its kind, and the former feeds-post link is still read`() {
        val id = "6650c0ffee0000000000abcd"
        PostType.entries.forEach { type ->
            assertThat(ContentLinkTarget.of(PostShareLink.webLink(id, type))).isEqualTo(ContentLinkTarget.Content(id, type))
        }
        assertThat(ContentLinkTarget.of("https://meeshy.me/feeds/post/$id")).isEqualTo(ContentLinkTarget.Content(id, null))
    }

    @Test
    fun `the web link never leaks an uninterpolated template`() {
        val link = PostShareLink.webLink("abc123")

        assertThat(link).doesNotContain("$")
        assertThat(link).doesNotContain("{")
        assertThat(link).endsWith("/abc123")
    }

    @Test
    fun `an unusual id is percent-encoded as one path segment`() {
        assertThat(PostShareLink.webLink("a b/c")).isEqualTo("https://meeshy.me/post/a%20b%2Fc")
    }

    @Test
    fun `both receiving segments stay - the former feeds-post one and the one the gateway mints`() {
        assertThat(PostShareLink.CANONICAL_SEGMENT).isEqualTo("feeds/post")
        assertThat(PostShareLink.LEGACY_SEGMENT).isEqualTo("post")
    }
}
