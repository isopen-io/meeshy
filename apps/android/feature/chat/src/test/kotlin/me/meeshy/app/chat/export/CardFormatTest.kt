package me.meeshy.app.chat.export

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.imagine.CardIdentity
import me.meeshy.sdk.model.imagine.CardKindBadge
import me.meeshy.sdk.model.imagine.CardLinkForm
import me.meeshy.sdk.model.imagine.CardLinkPlace
import me.meeshy.sdk.model.imagine.CardMediaArrangement
import me.meeshy.sdk.model.imagine.CardMediaPlace
import org.junit.Test

class CardFormatTest {

    private class MemoryStore : CardPreferenceStore {
        val values = mutableMapOf<String, String>()
        override fun string(key: String): String? = values[key]
        override fun putString(key: String, value: String) { values[key] = value }
    }

    @Test
    fun `the initial format is the default template with authors shown`() {
        val format = CardFormat.initial
        assertThat(format.template).isEqualTo(CardTemplates.defaultId)
        assertThat(format.replyIdentity).isEqualTo(CardIdentity.NAME)
        assertThat(format.quotedIdentity).isEqualTo(CardIdentity.NAME)
        assertThat(format.showsMediaAuthor).isFalse()
        assertThat(format.showDate).isFalse()
        assertThat(format.aspect).isEqualTo(CardAspect.AUTO)
    }

    @Test
    fun `a format survives serialization`() {
        val format = CardFormat(
            template = CardTemplateId(CardPaletteId.PECHE, CardTypefaceId.PLUME, CardLinkId.FIL),
            showConversationTitle = true, showDate = true, showTimes = true,
            replyIdentity = CardIdentity.PARTICLES, quotedIdentity = CardIdentity.HANDLE, kindBadge = CardKindBadge.ICON,
            aspect = CardAspect.PORTRAIT, authorPlacement = CardAuthorPlacement.AFTER, tilt = CardTilt.RIGHT,
            headerOrientation = CardHeaderOrientation.STACKED, mediaPlace = CardMediaPlace.LEFT, mediaArrangement = CardMediaArrangement.WAVE,
            linkForm = CardLinkForm.BANNER, linkPlace = CardLinkPlace.ABOVE,
            showsMediaAuthor = true, soundStyle = CardSoundStyle.SPECTRUM, showsTranscript = false, showsTimer = false, transcriptTypeface = CardTypefaceId.MACHINE,
            showForwarder = true,
        )
        assertThat(CardFormat.parse(format.serialized)).isEqualTo(format)
    }

    @Test
    fun `a damaged or foreign value reads as no format, never an exception`() {
        assertThat(CardFormat.parse(null)).isNull()
        assertThat(CardFormat.parse("")).isNull()
        assertThat(CardFormat.parse("{not json")).isNull()
        assertThat(CardFormat.parse("""{"template":"nope.nope.nope","showConversationTitle":false,"showAuthors":true,"showDate":false,"anonymizeQuoted":false,"anonymizeReply":false}""")).isNull()
    }

    @Test
    fun `a format saved by iOS before the frame options reads with the standard disposition`() {
        val stored = """{"template":"minuit.affiche.fleche","showConversationTitle":false,"showAuthors":true,"showDate":true,"anonymizeQuoted":false,"anonymizeReply":false,"scales":{"reply":1.2},"audioStyle":"wave"}"""
        val parsed = CardFormat.parse(stored)!!
        assertThat(parsed.template.rawValue).isEqualTo("minuit.affiche.fleche")
        assertThat(parsed.showDate).isTrue()
        assertThat(parsed.aspect).isEqualTo(CardAspect.AUTO)
        assertThat(parsed.tilt).isEqualTo(CardTilt.NONE)
    }

    @Test
    fun `a format saved before the workshop knew media and links reads with their defaults`() {
        val parsed = requireNotNull(
            CardFormat.parse(
                """{"template":"lagon.futur.filet","showConversationTitle":true,"showAuthors":true,"showDate":false,"anonymizeQuoted":false,"anonymizeReply":false,"aspect":"square"}""",
            ),
        )
        assertThat(parsed.headerOrientation).isEqualTo(CardHeaderOrientation.HORIZONTAL)
        assertThat(parsed.mediaPlace).isEqualTo(CardMediaPlace.ABOVE)
        assertThat(parsed.mediaArrangement).isEqualTo(CardMediaArrangement.MOSAIC)
        assertThat(parsed.linkForm).isEqualTo(CardLinkForm.CONTENT)
        assertThat(parsed.linkPlace).isEqualTo(CardLinkPlace.BELOW)
    }

    @Test
    fun `the media and link choices use the keys of iOS and the web, and an unknown one falls back`() {
        val saved = CardFormat.initial.copy(mediaPlace = CardMediaPlace.RIGHT, mediaArrangement = CardMediaArrangement.SINE, linkForm = CardLinkForm.CHIP, linkPlace = CardLinkPlace.ABOVE)
        listOf(""""mediaLayout":"right"""", """"mediaArrangement":"sine"""", """"linkForm":"chip"""", """"linkPlace":"above"""", """"headerOrientation":"horizontal"""")
            .forEach { assertThat(saved.serialized).contains(it) }

        val foreign = requireNotNull(CardFormat.parse(saved.serialized.replace("\"right\"", "\"mosaic\"").replace("\"chip\"", "\"poster\"")))
        assertThat(foreign.mediaPlace).isEqualTo(CardMediaPlace.ABOVE)
        assertThat(foreign.linkForm).isEqualTo(CardLinkForm.CONTENT)
    }

    @Test
    fun `the default format is written to and read from the store`() {
        val store = MemoryStore()
        assertThat(CardFormat.readDefault(store)).isNull()
        val format = CardFormat.initial.copy(showDate = true)
        CardFormat.writeDefault(format, store)
        assertThat(CardFormat.readDefault(store)).isEqualTo(format)
        assertThat(store.values.keys).containsExactly("meeshy.export.message-card.default-format")
    }

    @Test
    fun `the elements offer the title only when the conversation has one, then the date and the times`() {
        val format = CardFormat.initial
        assertThat(format.elementToggles(hasConversationTitle = false)).containsExactly(CardToggle.SHOW_DATE, CardToggle.SHOW_TIMES).inOrder()
        assertThat(format.elementToggles(hasConversationTitle = true))
            .containsExactly(CardToggle.SHOW_CONVERSATION_TITLE, CardToggle.SHOW_DATE, CardToggle.SHOW_TIMES).inOrder()
    }

    @Test
    fun `a format saved with the old switches reads as one treatment per block`() {
        fun parsed(authors: Boolean, handles: Boolean, quoted: Boolean, reply: Boolean) = requireNotNull(
            CardFormat.parse(
                """{"template":"lagon.futur.filet","showConversationTitle":false,"showDate":false,"showAuthors":$authors,"useHandles":$handles,"anonymizeQuoted":$quoted,"anonymizeReply":$reply}""",
            ),
        ).let { it.quotedIdentity to it.replyIdentity }

        assertThat(parsed(authors = true, handles = false, quoted = false, reply = false)).isEqualTo(CardIdentity.NAME to CardIdentity.NAME)
        assertThat(parsed(authors = true, handles = true, quoted = true, reply = false)).isEqualTo(CardIdentity.ANONYMOUS to CardIdentity.HANDLE)
        assertThat(parsed(authors = false, handles = true, quoted = false, reply = false)).isEqualTo(CardIdentity.HIDDEN to CardIdentity.HIDDEN)
    }

    @Test
    fun `an unreadable treatment never brings a name back`() {
        val saved = CardFormat.initial.copy(replyIdentity = CardIdentity.BLUR, quotedIdentity = CardIdentity.STRIKE).serialized
        val foreign = requireNotNull(CardFormat.parse(saved.replace("\"blur\"", "\"mosaic\"")))

        assertThat(foreign.replyIdentity).isEqualTo(CardIdentity.ANONYMOUS)
        assertThat(foreign.quotedIdentity).isEqualTo(CardIdentity.STRIKE)
    }

    @Test
    fun `a block changes its treatment without touching the other`() {
        val format = CardFormat.initial.withIdentity(quoted = true, CardIdentity.BLUR)

        assertThat(format.identityOf(quoted = true)).isEqualTo(CardIdentity.BLUR)
        assertThat(format.identityOf(quoted = false)).isEqualTo(CardIdentity.NAME)
    }

    @Test
    fun `a template whose connector the model does not offer leaves the model`() {
        val bubbles = CardModels.builtIn.first { it.offeredLinks.size < CardLinkId.entries.size }
        val dressed = bubbles.applied(CardFormat.initial)
        val inside = dressed.template.with(link = bubbles.offeredLinks.last())
        val outside = dressed.template.with(link = CardLinkId.entries.first { it !in bubbles.offeredLinks })

        assertThat(dressed.dressed(inside).model).isEqualTo(bubbles.id)
        assertThat(dressed.dressed(outside).model).isNull()
        assertThat(dressed.dressed(outside).template).isEqualTo(outside)
    }

    @Test
    fun `a random draw keeps the connector of the chosen model`() {
        val model = CardModels.builtIn.first { it.offeredLinks.size < CardLinkId.entries.size }
        val drawn = CardTemplateId(CardPaletteId.CITRON, CardTypefaceId.MACHINE, CardLinkId.entries.first { it != model.link })
        val shuffled = model.applied(CardFormat.initial).shuffled(drawn)

        assertThat(shuffled.model).isEqualTo(model.id)
        assertThat(shuffled.template).isEqualTo(drawn.with(link = model.link))
        assertThat(CardFormat.initial.copy(model = null).shuffled(drawn).template).isEqualTo(drawn)
    }

    @Test
    fun `every toggle keeps a place in the workshop`() {
        val format = CardFormat.initial
        val offered = format.elementToggles(hasConversationTitle = true, hasForwarder = true) + format.nameToggles(hasMediaAuthors = true) + format.soundToggles(hasTranscript = true)
        assertThat(offered).containsExactlyElementsIn(CardToggle.entries)
    }

    @Test
    fun `a toggle reads and writes its own field only`() {
        val toggled = CardFormat.initial.with(CardToggle.SHOW_DATE, true)
        assertThat(toggled[CardToggle.SHOW_DATE]).isTrue()
        assertThat(toggled[CardToggle.SHOW_TIMES]).isFalse()
        assertThat(CardFormat.initial[CardToggle.SHOW_DATE]).isFalse()
    }

    @Test
    fun `each saved card counts once for its template and the popular ones lead the showcase`() {
        val store = MemoryStore()
        val chosen = CardTemplateId(CardPaletteId.CITRON, CardTypefaceId.MACHINE, CardLinkId.BULLES)
        CardUsage.record(chosen, store)
        CardUsage.record(chosen, store)
        assertThat(CardUsage.read(store)).containsExactly(chosen, 2)
        val popular = CardUsage.popular(CardUsage.read(store), count = 8)
        assertThat(popular).hasSize(1 + CardTemplates.featured.size)
        assertThat(popular.first()).isEqualTo(chosen)
        assertThat(popular.drop(1)).containsExactlyElementsIn(CardTemplates.featured).inOrder()
    }

    @Test
    fun `a damaged usage value reads as empty`() {
        val store = MemoryStore().apply { putString("meeshy.export.message-card.usage", "[1,2") }
        assertThat(CardUsage.read(store)).isEmpty()
    }
}
