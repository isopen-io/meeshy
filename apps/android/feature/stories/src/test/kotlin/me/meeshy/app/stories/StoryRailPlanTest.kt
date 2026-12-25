package me.meeshy.app.stories

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * Membership of the story viewer's right-side rail — Android mirror of the
 * iOS StoryActionRailPlan rules. Translation is not one of its buttons: its mark sits
 * under the text it translates (#26316).
 */
class StoryRailPlanTest {

    @Test
    fun `a viewer sees the react button`() {
        assertThat(StoryRailPlan.resolve(isOwnStory = false).showsReact).isTrue()
    }

    @Test
    fun `the author never sees the react button`() {
        assertThat(StoryRailPlan.resolve(isOwnStory = true).showsReact).isFalse()
    }

    @Test
    fun `reply is offered on somebody else's story that can be answered, never on one's own`() {
        assertThat(StoryRailPlan.resolve(isOwnStory = false, canReply = true).showsReply).isTrue()
        assertThat(StoryRailPlan.resolve(isOwnStory = true, canReply = true).showsReply).isFalse()
        assertThat(StoryRailPlan.resolve(isOwnStory = false, canReply = false).showsReply).isFalse()
    }

    // #14313 — le rail d'iOS (`StoryActionRailPlan`) : Envoyer pour tous, Republier ou Vues selon l'auteur,
    // Composer chez autrui, Commentaires dès qu'il y en a un.

    @Test
    fun `send is offered to everyone, author included`() {
        assertThat(StoryRailPlan.resolve(isOwnStory = false).showsSend).isTrue()
        assertThat(StoryRailPlan.resolve(isOwnStory = true).showsSend).isTrue()
    }

    @Test
    fun `a viewer can repost, the author sees the views instead`() {
        val viewer = StoryRailPlan.resolve(isOwnStory = false)
        val author = StoryRailPlan.resolve(isOwnStory = true)
        assertThat(viewer.showsRepost to viewer.showsViews).isEqualTo(true to false)
        assertThat(author.showsRepost to author.showsViews).isEqualTo(false to true)
    }

    @Test
    fun `compose is offered on somebody else's story that can be composed from`() {
        assertThat(StoryRailPlan.resolve(isOwnStory = false, canCompose = true).showsCompose).isTrue()
        assertThat(StoryRailPlan.resolve(isOwnStory = true, canCompose = true).showsCompose).isFalse()
        assertThat(StoryRailPlan.resolve(isOwnStory = false, canCompose = false).showsCompose).isFalse()
    }

    @Test
    fun `comments show from the first comment, for everyone`() {
        assertThat(StoryRailPlan.resolve(isOwnStory = false, commentCount = 0).showsComments).isFalse()
        assertThat(StoryRailPlan.resolve(isOwnStory = false, commentCount = 1).showsComments).isTrue()
        assertThat(StoryRailPlan.resolve(isOwnStory = true, commentCount = 3).showsComments).isTrue()
    }

    @Test
    fun `the comment composer is pinned under somebody else's story only`() {
        assertThat(StoryRailPlan.resolve(isOwnStory = false).pinsCommentComposer).isTrue()
        assertThat(StoryRailPlan.resolve(isOwnStory = true).pinsCommentComposer).isFalse()
    }

    @Test
    fun `une story de Sang chez autrui n'offre pas de republication`() {
        assertThat(StoryRailPlan.resolve(isOwnStory = false, isRepublishable = false).showsRepost).isFalse()
        assertThat(StoryRailPlan.resolve(isOwnStory = false, isRepublishable = true).showsRepost).isTrue()
    }

    // #14717 — Son et Enregistrer rejoignent le rail, selon la story.

    @Test
    fun `the sound button needs an audible slide, for anybody`() {
        assertThat(StoryRailPlan.resolve(isOwnStory = false, hasAudibleSound = true).showsSound).isTrue()
        assertThat(StoryRailPlan.resolve(isOwnStory = true, hasAudibleSound = true).showsSound).isTrue()
        assertThat(StoryRailPlan.resolve(isOwnStory = false, hasAudibleSound = false).showsSound).isFalse()
    }

    @Test
    fun `save is the author's own, views too, and neither is offered to a viewer`() {
        val author = StoryRailPlan.resolve(isOwnStory = true)
        val viewer = StoryRailPlan.resolve(isOwnStory = false)
        assertThat(author.showsExport to author.showsViews).isEqualTo(true to true)
        assertThat(viewer.showsExport to viewer.showsViews).isEqualTo(false to false)
    }

    @Test
    fun `the author sees no react and no repost, a viewer sees both`() {
        val author = StoryRailPlan.resolve(isOwnStory = true)
        val viewer = StoryRailPlan.resolve(isOwnStory = false)
        assertThat(author.showsReact to author.showsRepost).isEqualTo(false to false)
        assertThat(viewer.showsReact to viewer.showsRepost).isEqualTo(true to true)
    }

    // #22636 — le marque-page rejoint le rail du lecteur, comme au fil et aux réels.

    @Test
    fun `the bookmark is offered to everyone, author included`() {
        assertThat(StoryRailPlan.resolve(isOwnStory = false).showsBookmark).isTrue()
        assertThat(StoryRailPlan.resolve(isOwnStory = true).showsBookmark).isTrue()
    }
}
