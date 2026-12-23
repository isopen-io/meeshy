package me.meeshy.app.chat.export

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.card.PostCommentCardContent
import me.meeshy.sdk.model.imagine.CardFraming
import me.meeshy.sdk.model.imagine.CardIdentity
import me.meeshy.sdk.model.imagine.CardKind
import me.meeshy.sdk.model.imagine.CardLinkForm
import me.meeshy.sdk.model.imagine.CardMediaArrangement
import me.meeshy.sdk.model.imagine.CardMediaPlace
import me.meeshy.sdk.model.imagine.CardVisualPick
import me.meeshy.sdk.model.imagine.ImagerFacet
import me.meeshy.sdk.model.imagine.ImagerFacets
import me.meeshy.sdk.model.imagine.ImagerPart
import org.junit.Test

/** #25967 — du contenu et des choix de l'ouverture : ce que la carte peint, et ce que l'atelier offre d'en régler. */
class ImagerCardTest {

    private fun photo(id: String) = CardMedia(id, CardMediaKind.IMAGE, "https://cdn.test/$id.jpg", aspect = 1.5)
    private val address = "https://www.lemonde.fr/article/42?utm=x"

    private fun subject(
        text: String = "À lire $address ce soir",
        quote: String? = "Tu as vu ?",
        media: List<CardMedia> = listOf(photo("a"), photo("b")),
        hero: CardMedia? = null,
        thread: List<CardThreadLine> = emptyList(),
    ) = CardSubject(quote?.let { CardPart("Awa", it) }, CardPart("Koffi", text, thread = thread), sentAtMillis = 0, media = media, hero = hero)

    private fun card(
        subject: CardSubject = subject(),
        choices: ImagerChoices = ImagerChoices(),
        format: CardFormat = CardFormat.initial,
        linkImage: Boolean = false,
        backdrop: Boolean = false,
    ) = ImagerCards.of(subject, choices, format, linkImage, backdrop)

    @Test
    fun `an untouched card shows the quote, the words, the media and the link apart from the words`() {
        val card = card()

        assertThat(card.present).containsExactly(ImagerPart.QUOTE, ImagerPart.TEXT, ImagerPart.MEDIA, ImagerPart.LINK).inOrder()
        assertThat(card.subject.reply.text).isEqualTo("À lire ce soir")
        assertThat(card.link?.link?.address).isEqualTo("lemonde.fr/article/42")
        assertThat(card.link?.form).isEqualTo(CardLinkForm.CARD)
    }

    @Test
    fun `left in the text the address stays where it was written`() {
        val card = card(format = CardFormat.initial.copy(linkForm = CardLinkForm.TEXT))

        assertThat(card.subject.reply.text).isEqualTo("À lire $address ce soir")
        assertThat(card.link?.form).isEqualTo(CardLinkForm.TEXT)
    }

    @Test
    fun `a message that is only an address has no words to hide`() {
        val card = card(subject(text = address, media = emptyList(), quote = null))

        assertThat(card.present).containsExactly(ImagerPart.LINK)
        assertThat(card.subject.reply.text).isEmpty()
    }

    @Test
    fun `hidden parts leave the card, and the hero leaves with the media`() {
        val hidden = card(
            subject(hero = photo("hero")),
            ImagerChoices(hidden = listOf(ImagerPart.QUOTE, ImagerPart.TEXT, ImagerPart.MEDIA)),
        )

        assertThat(hidden.subject.quoted).isNull()
        assertThat(hidden.subject.reply.text).isEmpty()
        assertThat(hidden.subject.media).isEmpty()
        assertThat(hidden.subject.hero).isNull()
        assertThat(hidden.visuals).isEmpty()
        assertThat(hidden.link).isNotNull()
    }

    @Test
    fun `a hidden link leaves the words too, and nothing of it remains to set`() {
        val card = card(choices = ImagerChoices(hidden = listOf(ImagerPart.LINK)))

        assertThat(card.link).isNull()
        assertThat(card.subject.reply.text).isEqualTo("À lire ce soir")
        assertThat(facts(card).link).isFalse()
    }

    @Test
    fun `in a thread the address read is that of the targeted reply, the last one`() {
        val thread = listOf(CardThreadLine("voir https://exemple.fr", 0, "Awa", quoted = true), CardThreadLine(address, 1, "Koffi"))
        val card = card(subject(text = "fil", thread = thread, media = emptyList()))

        assertThat(card.link?.link?.host).isEqualTo("lemonde.fr")
        assertThat(card.subject.reply.thread.map { it.text }).containsExactly("Awa : voir https://exemple.fr", "Koffi").inOrder()

        val hidden = card(subject(text = "fil", thread = thread, media = emptyList()), ImagerChoices(hidden = listOf(ImagerPart.TEXT)))
        assertThat(hidden.subject.reply.thread).isEmpty()
        assertThat(hidden.subject.reply.text).isEmpty()
    }

    @Test
    fun `a withdrawn visual is no longer painted but can come back`() {
        val card = card(choices = ImagerChoices(pick = CardVisualPick(excluded = listOf("a"))))

        assertThat(card.subject.media.map { it.id }).containsExactly("b")
        assertThat(card.visuals.map { it.media.id to it.kept }).containsExactly("a" to false, "b" to true).inOrder()
        assertThat(facts(card).visuals).isEqualTo(1)
        assertThat(facts(card).withdrawn).isEqualTo(1)
        assertThat(ImagerFacets.sections(facts(card)).flatMap { it.facets }).contains(ImagerFacet.PICK)
    }

    @Test
    fun `when one visual shows, the featured one is named and is the only one to frame`() {
        val single = CardFormat.initial.copy(mediaArrangement = CardMediaArrangement.SINGLE)
        val card = card(choices = ImagerChoices(pick = CardVisualPick(featured = "b")), format = single)

        assertThat(card.exclusive).isTrue()
        assertThat(card.featured).isEqualTo("b")
        assertThat(card.framable).containsExactly("b")
        assertThat(card(format = CardFormat.initial).exclusive).isFalse()
    }

    @Test
    fun `everything the card crops can be framed, the hero first, then the backdrop and the image of a banner`() {
        val banner = CardFormat.initial.copy(linkForm = CardLinkForm.BANNER)

        assertThat(card(subject(hero = photo("hero")), format = banner, linkImage = true, backdrop = true).framable)
            .containsExactly("hero", "a", "b", CardBackdrop.MEDIA_ID, CardWebLink.MEDIA_ID).inOrder()
        assertThat(card(linkImage = true).framable).containsExactly("a", "b").inOrder()
    }

    @Test
    fun `the banner waits for its image, and the background for its place`() {
        val banner = CardFormat.initial.copy(linkForm = CardLinkForm.BANNER)
        assertThat(card(format = banner).link?.form).isEqualTo(CardLinkForm.CARD)
        assertThat(card(format = banner, linkImage = true).link?.form).isEqualTo(CardLinkForm.BANNER)

        val behind = CardFormat.initial.copy(linkForm = CardLinkForm.BACKDROP, mediaPlace = CardMediaPlace.BACKDROP)
        assertThat(card(format = behind, linkImage = true).link?.form).isEqualTo(CardLinkForm.CARD)
        assertThat(card(subject(media = emptyList()), format = behind, linkImage = true).link?.form).isEqualTo(CardLinkForm.BACKDROP)
        assertThat(card(subject(media = emptyList()), format = behind, linkImage = true, backdrop = true).link?.forms).doesNotContain(CardLinkForm.BACKDROP)
    }

    @Test
    fun `the background touched is the one that is painted`() {
        val behind = CardFormat.initial.copy(mediaPlace = CardMediaPlace.BACKDROP, linkForm = CardLinkForm.BACKDROP)

        assertThat(card(format = behind).background).isEqualTo("a")
        assertThat(card(format = behind, backdrop = true).background).isEqualTo(CardBackdrop.MEDIA_ID)
        assertThat(card(subject(media = emptyList()), format = behind, linkImage = true).background).isEqualTo(CardWebLink.MEDIA_ID)
        assertThat(card().background).isNull()
    }

    @Test
    fun `the facts say what the card paints, not what the content holds`() {
        val bare = CardFormat.initial.copy(replyIdentity = CardIdentity.HIDDEN, quotedIdentity = CardIdentity.HIDDEN, showDate = false, showConversationTitle = true, showTimes = false)

        assertThat(facts(card(format = bare), bare, title = null).header).isFalse()
        assertThat(facts(card(format = bare), bare, title = "Famille").header).isTrue()
        assertThat(facts(card(format = bare), bare).names).isFalse()
        assertThat(facts(card(choices = ImagerChoices(hidden = listOf(ImagerPart.QUOTE)))).quote).isFalse()
        assertThat(facts(card()).quote).isTrue()
    }

    @Test
    fun `a published content has a type, a message has none, and the hidden quote takes its support away`() {
        val comment = subject().copy(content = PostCommentCardContent("REEL", supportPainted = true, comment = true))

        assertThat(card().kind).isNull()
        assertThat(facts(card()).publication).isFalse()
        assertThat(card(comment).kind).isEqualTo(CardKind.REEL)
        assertThat(card(comment, ImagerChoices(hidden = listOf(ImagerPart.QUOTE))).kind).isEqualTo(CardKind.COMMENT)
        assertThat(facts(card(comment)).publication).isTrue()
    }

    @Test
    fun `a sound is a media the card shows, hides and says to the workshop`() {
        val sound = CardSound("s", "https://cdn.test/s.m4a", durationSeconds = 12.0)
        val alone = subject(text = "", media = emptyList(), quote = null).copy(sound = sound)

        assertThat(card(alone).present).containsExactly(ImagerPart.MEDIA)
        assertThat(facts(card(alone)).audio).isEqualTo(1)
        assertThat(card(subject().copy(sound = sound), ImagerChoices(hidden = listOf(ImagerPart.MEDIA))).subject.sound).isNull()
    }

    @Test
    fun `a Meeshy content is offered only when the address is one`() {
        assertThat(card().link?.forms).doesNotContain(CardLinkForm.CONTENT)
        val content = ImagerCards.of(subject(), ImagerChoices(), CardFormat.initial, linkImage = true, backdrop = false, linkContent = true)

        assertThat(content.link?.form).isEqualTo(CardLinkForm.CONTENT)
        assertThat(content.framable).contains(CardWebLink.MEDIA_ID)
    }

    @Test
    fun `framings follow their visual when another one leaves`() {
        val framing = CardFraming(2.0, 0.3, 0.5)
        val choices = ImagerChoices(framings = mapOf("b" to framing))

        assertThat(choices.framed("b", CardFraming.CENTERED).framings).isEmpty()
        assertThat(choices.framed("a", framing).framings.keys).containsExactly("a", "b")
        assertThat(choices.copy(pick = CardVisualPick(excluded = listOf("a"))).framings).containsExactly("b", framing)
    }

    @Test
    fun `the painter receives the link, the featured visual and the framings of this opening`() {
        val format = CardFormat.initial.copy(mediaPlace = CardMediaPlace.BACKDROP)
        val framing = CardFraming(2.0, 0.3, 0.5)
        val choices = ImagerChoices(pick = CardVisualPick(featured = "b"), framings = mapOf("b" to framing))
        val card = card(choices = choices, format = format)
        val base = CardInput.of(card.subject, format, handle = "moi", conversationTitle = null, anonymousLabel = "Anonyme", formatDate = { "" })
        val input = card.input(base, format, choices, CardLinkPreview("Le titre", null, null), backdrop = null)
        val measure: CardMeasure = { text, font -> text.length * font.size * 0.5 }
        val behind = CardLayoutEngine.layout(input, measure).backdrop.filterIsInstance<CardOp.Picture>().single()

        assertThat(behind.media.id).isEqualTo("b")
        assertThat(behind.framing).isEqualTo(framing)
        assertThat(input.webLink?.face?.title).isEqualTo("Le titre")

        val inText = format.copy(linkForm = CardLinkForm.TEXT)
        assertThat(card(format = inText).input(base, inText, choices, null, null).webLink).isNull()
    }

    private fun facts(card: ImagerCard, format: CardFormat = CardFormat.initial, title: String? = null) =
        card.facts(format, title, languages = 1, scrolls = false)
}
