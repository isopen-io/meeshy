package me.meeshy.app.chat.export

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.imagine.CardIdentity
import me.meeshy.sdk.model.imagine.CardNameMask
import org.junit.Test

/**
 * #26088 § 7 — sous un masque, le vrai nom et le pseudo n'arrivent JAMAIS au peintre : ni dans un bloc, ni dans un fil, ni sous un
 * visuel, ni dans un titre. La carte entière est relue, pas le champ qu'on vient de garder.
 */
class CardNamingTest {

    private val measure: CardMeasure = { text, font -> text.length * font.size * 0.5 }
    private val veiled = CardIdentity.entries.filterNot { it.revealsAuthor }

    private fun photo(id: String, author: CardMediaAuthor) = CardMedia(id, CardMediaKind.IMAGE, "https://cdn.test/$id.jpg", aspect = 1.5, author = author)

    private val message = CardSubject(
        quoted = CardPart("Koffi Mensah", "Tu viens ?", "koffi"),
        reply = CardPart("Awa Diallo", "Oui, demain", "awa"),
        sentAtMillis = 0,
        media = listOf(photo("a", CardMediaAuthor("Awa Diallo", "awa")), photo("q", CardMediaAuthor("Koffi Mensah", "koffi", quoted = true))),
    )

    private val thread = message.copy(
        reply = CardPart(
            "Fil de commentaires", "", heading = true,
            thread = listOf(
                CardThreadLine("Magnifique", 0, "Koffi Mensah", "koffi", quoted = true),
                CardThreadLine("2 réponses", 1),
                CardThreadLine("Oui, demain", 1, "Awa Diallo", "awa"),
            ),
        ),
    )

    private fun input(subject: CardSubject, format: CardFormat, title: String? = "Sortie", whole: CardSubject = subject) = CardInput.of(
        subject, format.copy(showConversationTitle = true, showsMediaAuthor = true), handle = "moi", conversationTitle = title,
        anonymousLabel = "Anonyme", formatDate = { "D" }, whole = whole,
    )

    /** Tout ce qu'une carte peut dire : ses opérations, ses entrées, et ce que le partage en lit. */
    private fun everything(input: CardInput): String = input.toString() + CardLayoutEngine.layout(input, measure).ops.toString()

    @Test
    fun `whatever the mask, neither the name nor the handle reaches the painter`() {
        for (identity in veiled) for (subject in listOf(message, thread)) {
            val said = everything(input(subject, CardFormat.initial.copy(replyIdentity = identity, quotedIdentity = identity)))
            listOf("Awa", "Diallo", "awa", "Koffi", "Mensah", "koffi").forEach { assertThat(said).doesNotContain(it) }
        }
    }

    @Test
    fun `masking one block leaves the other as it was, its media credit included`() {
        val card = input(message, CardFormat.initial.copy(quotedIdentity = CardIdentity.BLUR))

        assertThat(card.reply.author).isEqualTo("Awa Diallo")
        assertThat(card.quoted?.author).isEqualTo("Anonyme")
        assertThat(card.quoted?.mask).isEqualTo(CardNameMask.BLUR)
        assertThat(card.credits["a"]?.text).isEqualTo("Awa Diallo")
        assertThat(card.credits["q"]?.mask).isEqualTo(CardNameMask.BLUR)
        assertThat(everything(card)).doesNotContain("Koffi")
    }

    @Test
    fun `the lines around a targeted reply follow the quote`() {
        val card = input(thread, CardFormat.initial.copy(quotedIdentity = CardIdentity.ANONYMOUS))

        assertThat(card.reply.thread.map { it.text }).containsExactly("Anonyme : Magnifique", "2 réponses", "Awa Diallo : Oui, demain").inOrder()
        assertThat(card.reply.author).isEqualTo("Fil de commentaires")
    }

    @Test
    fun `a title that is the name of a hidden author is not painted, even when its block is hidden`() {
        val veiledReply = CardFormat.initial.copy(replyIdentity = CardIdentity.STRIKE)
        assertThat(input(message, veiledReply, title = " awa diallo ").title).isNull()
        assertThat(input(message, veiledReply, title = "Sortie").title).isEqualTo("Sortie")

        val veiledQuote = CardFormat.initial.copy(quotedIdentity = CardIdentity.STRIKE)
        assertThat(input(message.copy(quoted = null, media = emptyList()), veiledQuote, title = "Koffi Mensah", whole = message).title).isNull()
    }

    @Test
    fun `a discussion whose title names a hidden author falls back to the default title`() {
        val discussion = CardSubject(
            quoted = null, sentAtMillis = 0,
            reply = CardPart(
                "Awa Diallo", "", heading = true, fallbackHeading = "Discussion",
                thread = listOf(CardThreadLine("Salut", 0, "Awa Diallo", "awa"), CardThreadLine("Coucou", 0, "Moi", "moi")),
            ),
        )
        val card = input(discussion, CardFormat.initial.copy(replyIdentity = CardIdentity.PARTICLES), title = "Awa Diallo")

        assertThat(card.reply.author).isEqualTo("Discussion")
        assertThat(card.reply.text).isEqualTo("Anonyme : Salut\nAnonyme : Coucou")
        assertThat(everything(card)).doesNotContain("Awa")
    }

    @Test
    fun `a hidden author leaves no name line and an anonymous one leaves no mask`() {
        val hidden = CardLayoutEngine.layout(input(message, CardFormat.initial.copy(replyIdentity = CardIdentity.HIDDEN, quotedIdentity = CardIdentity.HIDDEN)), measure)
        assertThat(hidden.regions.map { it.part }).containsNoneOf(CardPartId.AUTHOR, CardPartId.QUOTED_AUTHOR)

        val anonymous = CardLayoutEngine.layout(input(message, CardFormat.initial.copy(replyIdentity = CardIdentity.ANONYMOUS)), measure)
        assertThat(anonymous.ops.filterIsInstance<CardOp.Text>().flatMap { it.masks }).isEmpty()
        assertThat(anonymous.regions.map { it.part }).containsAtLeast(CardPartId.AUTHOR, CardPartId.QUOTED_AUTHOR)
    }

    @Test
    fun `the mask covers exactly the word that stands for the name`() {
        val format = CardFormat.initial.copy(replyIdentity = CardIdentity.STRIKE, quotedIdentity = CardIdentity.STRIKE)
        for (placement in CardAuthorPlacement.entries) for (subject in listOf(message, thread)) {
            val layout = CardLayoutEngine.layout(input(subject, format.copy(authorPlacement = placement)), measure)
            val covered = layout.ops.filterIsInstance<CardOp.Text>().flatMap { op -> op.masks.map { op.text.substring(it.from, it.to) } }
            assertThat(covered).isNotEmpty()
            assertThat(covered.toSet()).containsExactly("Anonyme")
        }
    }
}
