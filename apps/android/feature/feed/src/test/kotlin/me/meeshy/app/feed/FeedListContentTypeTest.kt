package me.meeshy.app.feed

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.StoryItem
import org.junit.Test

/**
 * #21922 — la carte d'un réel et celle d'une publication n'ont pas la même forme : la liste du fil ne recycle jamais
 * l'une dans l'autre, sinon chaque échange recompose la carte entière en plein défilement.
 */
class FeedListContentTypeTest {

    @Test
    fun `une carte de reel et une carte de publication ne partagent pas leur type de ligne`() {
        val post = feedPostPresentation(id = "texte")
        val reel = feedPostPresentation(id = "reel").copy(isReel = true, reelCover = ReelCover.Scene(StoryItem(id = "reel")))

        assertThat(reel.feedContentType()).isNotEqualTo(post.feedContentType())
    }

    @Test
    fun `deux publications partagent leur type de ligne`() {
        assertThat(feedPostPresentation(id = "a").feedContentType()).isEqualTo(feedPostPresentation(id = "b").feedContentType())
    }
}
