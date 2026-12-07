package me.meeshy.app.reels

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostMedia
import org.junit.Test

class ReelServedEngagementTest {

    private val shown: ReelPresentation = ReelBuilder.build(
        listOf(
            ApiPost(
                id = "r1", type = "REEL", likeCount = 2, isLikedByMe = false, bookmarkCount = 1, isBookmarkedByMe = false,
                viewCount = 10, commentCount = 1, content = "Légende",
                media = listOf(ApiPostMedia(id = "m1", mimeType = "video/mp4", fileUrl = "https://cdn.test/r1.mp4")),
            ),
        ),
        mediaBaseUrl = null,
    ).single()

    @Test
    fun `the served counts, my like and my bookmark replace the cached ones, the media and caption stay`() {
        val served = ApiPost(
            id = "r1", likeCount = 9, isLikedByMe = true, bookmarkCount = 3, isBookmarkedByMe = true,
            viewCount = 120, impressionCount = 300, commentCount = 4, repostCount = 2, shareCount = 5,
        )

        val refreshed = ReelServedEngagement.refreshed(shown, served)

        assertThat(refreshed.likeCount).isEqualTo(9)
        assertThat(refreshed.isLiked).isTrue()
        assertThat(refreshed.bookmarkCount).isEqualTo(3)
        assertThat(refreshed.isBookmarked).isTrue()
        assertThat(refreshed.viewCount).isEqualTo(120)
        assertThat(refreshed.impressionCount).isEqualTo(300)
        assertThat(refreshed.commentCount).isEqualTo(4)
        assertThat(refreshed.repostCount).isEqualTo(2)
        assertThat(refreshed.shareCount).isEqualTo(5)
        assertThat(refreshed.videoUrl).isEqualTo(shown.videoUrl)
        assertThat(refreshed.caption).isEqualTo(shown.caption)
    }

    @Test
    fun `a partial reply never makes a zero - what it does not carry keeps the cached value`() {
        assertThat(ReelServedEngagement.refreshed(shown, ApiPost(id = "r1"))).isEqualTo(shown)
    }

    @Test
    fun `a reply for another post changes nothing`() {
        assertThat(ReelServedEngagement.refreshed(shown, ApiPost(id = "r2", likeCount = 99))).isEqualTo(shown)
    }
}
