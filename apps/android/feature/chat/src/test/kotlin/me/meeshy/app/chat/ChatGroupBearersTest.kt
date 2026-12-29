package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.component.bubble.BubbleBlurRevealSpec
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.sdk.translation.TranslationSuite
import org.junit.Test

private fun bubble(
    id: String,
    first: Boolean = false,
    last: Boolean = false,
    translatable: Boolean = true,
    deleted: Boolean = false,
    identity: Boolean = last,
    blur: BubbleBlurRevealSpec? = null,
) = BubbleContent(
    messageId = id,
    text = if (deleted) "" else "texte $id",
    isOutgoing = false,
    isTranslated = false,
    originalText = null,
    translation = if (translatable && !deleted) TranslationAction.Translate("fr", TranslationAction.State.READY) else TranslationAction.None,
    senderName = "Mégane",
    showSenderName = identity,
    isEdited = false,
    isDeleted = deleted,
    createdAtIso = null,
    isFirstInGroup = first,
    isLastInGroup = last,
    blurReveal = blur,
)

private fun List<BubbleContent>.idsWhere(predicate: (BubbleContent) -> Boolean) = filter(predicate).map { it.messageId }

class ChatGroupBearersTest {

    @Test
    fun `#24663 a group closed by a sticker keeps its translation on its last translatable message`() {
        val elected = ChatGroupBearers.elect(
            listOf(bubble("a", first = true), bubble("b"), bubble("sticker", last = true, translatable = false)),
        )

        assertThat(elected.idsWhere { it.bearsGroupTranslation }).containsExactly("b")
    }

    @Test
    fun `#24663 a group of which nothing is translatable carries no translation at all`() {
        val elected = ChatGroupBearers.elect(
            listOf(bubble("a", first = true, translatable = false), bubble("b", last = true, translatable = false)),
        )

        assertThat(elected.idsWhere { it.bearsGroupTranslation }).isEmpty()
    }

    @Test
    fun `#24663 a veiled message never bears the translation of its group`() {
        val veil = BubbleBlurRevealSpec(isViewOnce = false)
        val elected = ChatGroupBearers.elect(
            listOf(bubble("a", first = true), bubble("veiled", last = true, blur = veil)),
        )

        assertThat(elected.idsWhere { it.bearsGroupTranslation }).containsExactly("a")
    }

    @Test
    fun `#24663 each group elects its own bearer`() {
        val elected = ChatGroupBearers.elect(
            listOf(
                bubble("a1", first = true), bubble("a2", last = true, translatable = false),
                bubble("b1", first = true, last = true),
            ),
        )

        assertThat(elected.idsWhere { it.bearsGroupTranslation }).containsExactly("a1", "b1").inOrder()
    }

    @Test
    fun `#24664 a deleted head hands the group's identity header to the next live message`() {
        val elected = ChatGroupBearers.elect(
            listOf(bubble("gone", first = true, deleted = true), bubble("b"), bubble("c", last = true)),
        )

        assertThat(elected.idsWhere { it.headsGroupIdentity }).containsExactly("b")
        assertThat(elected.first { it.messageId == "gone" }.isFirstInGroup).isTrue()
    }

    @Test
    fun `#24664 a deleted tail hands the group's identity footer to the last live message`() {
        val elected = ChatGroupBearers.elect(
            listOf(bubble("a", first = true), bubble("b"), bubble("gone", last = true, deleted = true)),
        )

        assertThat(elected.idsWhere { it.showSenderName }).containsExactly("b")
    }

    @Test
    fun `#24664 an identity the conversation does not show is never handed over`() {
        val elected = ChatGroupBearers.elect(
            listOf(bubble("a", first = true), bubble("gone", last = true, deleted = true, identity = false)),
        )

        assertThat(elected.idsWhere { it.showSenderName }).isEmpty()
    }

    @Test
    fun `an intact group keeps its header on the first, its identity and its translation on the last`() {
        val group = listOf(bubble("a", first = true), bubble("b"), bubble("c", last = true))

        val elected = ChatGroupBearers.elect(group)

        assertThat(elected.idsWhere { it.headsGroupIdentity }).containsExactly("a")
        assertThat(elected.idsWhere { it.showSenderName }).containsExactly("c")
        assertThat(elected.idsWhere { it.bearsGroupTranslation }).containsExactly("c")
        assertThat(elected).isEqualTo(group)
    }

    @Test
    fun `#24663 the gesture of a mark is followed by the run its bearer belongs to`() {
        val bubbles = listOf(
            bubble("a1", first = true), bubble("a2"), bubble("a3", last = true),
            bubble("b1", first = true, last = true),
        )

        assertThat(ChatGroupBearers.followers(bubbles, "a2").map { it.id }).containsExactly("a1", "a2", "a3").inOrder()
        assertThat(ChatGroupBearers.followers(bubbles, "b1").map { it.id }).containsExactly("b1")
        assertThat(ChatGroupBearers.followers(bubbles, "ghost")).isEmpty()
    }

    private val failed = TranslationAction.Translate("fr", TranslationAction.State.FAILED)

    @Test
    fun `#26433 the failure of a member that does not bear the mark is told by its bearer, and only that member follows`() {
        val elected = ChatGroupBearers.elect(listOf(bubble("a", first = true).copy(translation = failed), bubble("b", last = true)))

        assertThat(elected.idsWhere { it.bearsGroupTranslation }).containsExactly("b")
        assertThat(elected.last().suiteMark).isEqualTo(TranslationSuite.Mark(bearer = "b", about = "a", action = failed))
        assertThat(elected.first().suiteMark).isNull()
        assertThat(ChatGroupBearers.followers(elected, "b")).containsExactly(TranslationSuite.Member("a", failed))
    }

    @Test
    fun `#26779 a voice whose player already offers the language leaves the mark to the text, and still follows it`() {
        val voice = bubble("v", last = true).copy(isTranslationOfferedByReader = true)
        val elected = ChatGroupBearers.elect(listOf(bubble("a", first = true), voice))

        assertThat(elected.idsWhere { it.bearsGroupTranslation }).containsExactly("a")
        assertThat(ChatGroupBearers.followers(elected, "a")).containsExactly(
            TranslationSuite.Member("a", TranslationAction.Translate("fr", TranslationAction.State.READY)),
            TranslationSuite.Member("v", TranslationAction.Translate("fr", TranslationAction.State.READY)),
        ).inOrder()
        assertThat(ChatGroupBearers.elect(listOf(voice.copy(isFirstInGroup = true))).idsWhere { it.bearsGroupTranslation }).isEmpty()
    }

    @Test
    fun `#26433 the request of a veiled message is never told by its group`() {
        val veiled = bubble("a", first = true, blur = BubbleBlurRevealSpec(isViewOnce = false)).copy(translation = failed)
        val elected = ChatGroupBearers.elect(listOf(veiled, bubble("b", last = true)))

        assertThat(elected.last().suiteMark).isNull()
        assertThat(ChatGroupBearers.followers(elected, "b").first { it.id == "a" }.action).isEqualTo(TranslationAction.None)
    }

    @Test
    fun `#26433 a mark leaves the bearer when nothing is left to tell`() {
        val telling = ChatGroupBearers.elect(listOf(bubble("a", first = true).copy(translation = failed), bubble("b", last = true)))
        val settled = ChatGroupBearers.elect(listOf(telling.first().copy(translation = TranslationAction.ShowOriginal), telling.last()))

        assertThat(settled.last().suiteMark).isNull()
    }
}
