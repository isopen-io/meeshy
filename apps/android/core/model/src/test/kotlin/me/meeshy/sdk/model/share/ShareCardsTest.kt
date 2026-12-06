package me.meeshy.sdk.model.share

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ShareCardsTest {
    @Test
    fun `a story leaves as its composed sentence and carries its direct address and author`() {
        val card = ShareCards.story("s1", authorId = "u1", messageText = "🔗 Story de Léa : https://meeshy.me/story/s1")
        assertThat(card.kind).isEqualTo(ShareCardKind.STORY)
        assertThat(card.url).isEqualTo("https://meeshy.me/story/s1")
        assertThat(card.messageText).isEqualTo("🔗 Story de Léa : https://meeshy.me/story/s1")
        assertThat(card.authorId).isEqualTo("u1")
    }

    @Test
    fun `a post and a reel each leave at the canonical address of their kind`() {
        assertThat(ShareCards.post("p1", "Mon post").messageText).isEqualTo("https://meeshy.me/post/p1")
        assertThat(ShareCards.post("p1", "Mon post").url).isEqualTo("https://meeshy.me/post/p1")
        assertThat(ShareCards.reel("r1", "Mon réel").url).isEqualTo("https://meeshy.me/reel/r1")
        assertThat(ShareCards.reel("r1", "Mon réel").messageText).isEqualTo("https://meeshy.me/reel/r1")
        assertThat(ShareCards.reel("r1", "Mon réel").kind).isEqualTo(ShareCardKind.REEL)
    }

    @Test
    fun `a post leaves as its sentence like a story, and its tracked link replaces the address inside it`() {
        val card = ShareCards.post("p1", "Mon post", messageText = "🔗 Publication de Léa : https://meeshy.me/post/p1")
        assertThat(card.messageText).isEqualTo("🔗 Publication de Léa : https://meeshy.me/post/p1")
        assertThat(TrackedShareCard.withLink(card, "https://meeshy.me/l/abc").messageText).isEqualTo("🔗 Publication de Léa : https://meeshy.me/l/abc")
    }

    @Test
    fun `an identifier is encoded in the story address`() {
        assertThat(ShareCards.storyUrl("a b/c")).isEqualTo("https://meeshy.me/story/a+b%2Fc")
    }

    @Test
    fun `a card plans with its kind offers and travels as one text message with the caption`() {
        val card = ShareCards.profile("u1", "Léa", "https://meeshy.me/u/lea", "Profil de Léa : https://meeshy.me/u/lea")
        val built = ShareOutgoingBuilder.build(ShareSubject.Card(card), emptySet(), caption = "à suivre", chosenDurationSeconds = null)
        assertThat((built as ShareOutgoingResult.Ready).messages.map { it.content })
            .containsExactly("à suivre\nProfil de Léa : https://meeshy.me/u/lea")
    }

    @Test
    fun `the card of a content in a conversation leaves for the send sheet with its genre, address and sentence`() {
        val reel = ShareCards.content(me.meeshy.sdk.model.PostType.REEL, "r1", "Matin", authorId = "u1", url = "https://meeshy.me/reel/r1", messageText = "🔗 Réel de Léa : https://meeshy.me/reel/r1")
        assertThat(reel.kind).isEqualTo(ShareCardKind.REEL)
        assertThat(reel.url).isEqualTo("https://meeshy.me/reel/r1")
        assertThat(reel.messageText).isEqualTo("🔗 Réel de Léa : https://meeshy.me/reel/r1")
        assertThat(ShareCards.content(me.meeshy.sdk.model.PostType.STORY, "s1", "", null, "https://meeshy.me/story/s1", "x").kind).isEqualTo(ShareCardKind.STORY)
        assertThat(ShareCards.content(me.meeshy.sdk.model.PostType.STATUS, "m1", "", null, "https://meeshy.me/mood/m1", "x").kind).isEqualTo(ShareCardKind.POST)
        assertThat(ShareCards.content(me.meeshy.sdk.model.PostType.POST, "p1", "", null, "https://meeshy.me/post/p1", "x").kind).isEqualTo(ShareCardKind.POST)
    }
}
