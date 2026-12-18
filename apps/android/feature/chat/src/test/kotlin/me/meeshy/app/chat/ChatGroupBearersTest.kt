package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.component.bubble.BubbleBlurRevealSpec
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.bubble.LanguageChip
import org.junit.Test

private val translated = listOf(
    LanguageChip(code = "en", info = null, isOriginal = true, isActive = false),
    LanguageChip(code = "fr", info = null, isOriginal = false, isActive = true),
)

private fun bubble(
    id: String,
    first: Boolean = false,
    last: Boolean = false,
    strip: List<LanguageChip> = translated,
    deleted: Boolean = false,
    identity: Boolean = last,
    blur: BubbleBlurRevealSpec? = null,
) = BubbleContent(
    messageId = id,
    text = if (deleted) "" else "texte $id",
    isOutgoing = false,
    isTranslated = strip.size > 1,
    originalText = null,
    languageStrip = if (deleted) emptyList() else strip,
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
    fun `#24663 a group closed by a sticker keeps its flags on its last translatable message`() {
        val elected = ChatGroupBearers.elect(
            listOf(bubble("a", first = true), bubble("b"), bubble("sticker", last = true, strip = emptyList())),
        )

        assertThat(elected.idsWhere { it.bearsGroupFlags }).containsExactly("b")
    }

    @Test
    fun `#24663 a group of which nothing is translatable carries no flags at all`() {
        val elected = ChatGroupBearers.elect(
            listOf(bubble("a", first = true, strip = emptyList()), bubble("b", last = true, strip = emptyList())),
        )

        assertThat(elected.idsWhere { it.bearsGroupFlags }).isEmpty()
    }

    @Test
    fun `#24663 a veiled message never bears the flags of its group`() {
        val veil = BubbleBlurRevealSpec(isViewOnce = false)
        val elected = ChatGroupBearers.elect(
            listOf(bubble("a", first = true), bubble("veiled", last = true, blur = veil)),
        )

        assertThat(elected.idsWhere { it.bearsGroupFlags }).containsExactly("a")
    }

    @Test
    fun `#24663 each group elects its own bearer`() {
        val elected = ChatGroupBearers.elect(
            listOf(
                bubble("a1", first = true), bubble("a2", last = true, strip = emptyList()),
                bubble("b1", first = true, last = true),
            ),
        )

        assertThat(elected.idsWhere { it.bearsGroupFlags }).containsExactly("a1", "b1").inOrder()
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
    fun `an intact group keeps its header on the first, its identity and its flags on the last`() {
        val group = listOf(bubble("a", first = true), bubble("b"), bubble("c", last = true))

        val elected = ChatGroupBearers.elect(group)

        assertThat(elected.idsWhere { it.headsGroupIdentity }).containsExactly("a")
        assertThat(elected.idsWhere { it.showSenderName }).containsExactly("c")
        assertThat(elected.idsWhere { it.bearsGroupFlags }).containsExactly("c")
        assertThat(elected).isEqualTo(group)
    }

    @Test
    fun `#24663 the members of a group are the run its bearer belongs to`() {
        val bubbles = listOf(
            bubble("a1", first = true), bubble("a2"), bubble("a3", last = true),
            bubble("b1", first = true, last = true),
        )

        assertThat(ChatGroupBearers.members(bubbles, "a2")).containsExactly("a1", "a2", "a3").inOrder()
        assertThat(ChatGroupBearers.members(bubbles, "b1")).containsExactly("b1")
        assertThat(ChatGroupBearers.members(bubbles, "ghost")).isEmpty()
    }
}
