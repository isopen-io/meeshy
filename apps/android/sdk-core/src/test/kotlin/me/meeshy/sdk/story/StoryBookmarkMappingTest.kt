package me.meeshy.sdk.story

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiPost
import org.junit.Test

/** Le marque-page servi d'une story voyage jusqu'au lecteur (#22636) : MON marque-page et le compte, tels que servis. */
class StoryBookmarkMappingTest {

    @Test
    fun `a story carries my bookmark and its served bookmark count`() {
        val item = ApiPost(id = "s1", type = "STORY", isBookmarkedByMe = true, bookmarkCount = 4).toStoryItem()

        assertThat(item.isBookmarkedByMe).isTrue()
        assertThat(item.bookmarkCount).isEqualTo(4)
    }

    @Test
    fun `a payload silent on bookmarks says nothing rather than zero`() {
        val item = ApiPost(id = "s2", type = "STORY").toStoryItem()

        assertThat(item.isBookmarkedByMe).isNull()
        assertThat(item.bookmarkCount).isNull()
    }
}
