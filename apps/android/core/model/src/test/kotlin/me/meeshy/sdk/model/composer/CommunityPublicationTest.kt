package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.PostType
import org.junit.Test

class CommunityPublicationTest {

    @Test
    fun `a post or a reel composed in a community leaves with it`() {
        assertThat(CommunityPublication.destination("c1", PostType.POST)).isEqualTo("c1")
        assertThat(CommunityPublication.destination("c1", PostType.REEL)).isEqualTo("c1")
    }

    @Test
    fun `a story or a mood never lands in a community`() {
        assertThat(CommunityPublication.destination("c1", PostType.STORY)).isNull()
        assertThat(CommunityPublication.destination("c1", PostType.STATUS)).isNull()
    }

    @Test
    fun `without a community nothing is declared`() {
        assertThat(CommunityPublication.destination(null, PostType.POST)).isNull()
        assertThat(CommunityPublication.destination("", PostType.POST)).isNull()
        assertThat(CommunityPublication.destination("  ", PostType.REEL)).isNull()
    }
}
