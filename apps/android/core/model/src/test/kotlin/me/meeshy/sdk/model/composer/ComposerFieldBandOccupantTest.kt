package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.translation.ConversationTranslationOffer
import org.junit.Test

/**
 * UNE seule bande au-dessus de la barre, à l'emplacement des options de l'éphémère (décision 1 du 2026-12-07), et UNE
 * chose l'occupe à la fois : mentions > options d'un outil > détail d'une protection > emojis du texte (décision 2).
 * Jumeau d'iOS `ComposerFieldBandOccupant.resolve` (#24430).
 */
class ComposerFieldBandOccupantTest {

    private fun resolve(
        recording: Boolean = false,
        panelOpen: Boolean = false,
        optionsOpen: Boolean = false,
        mentionsOpen: Boolean = false,
        mentionTyped: Boolean = false,
        noticeShowing: Boolean = false,
        translationOffer: ConversationTranslationOffer = ConversationTranslationOffer.None,
        textEmojis: List<String> = listOf("🎂"),
        emojisAtRest: Boolean = true,
        engaged: Boolean = true,
    ) = ComposerFieldBandOccupant.resolve(
        recording = recording,
        panelOpen = panelOpen,
        optionsOpen = optionsOpen,
        mentionsOpen = mentionsOpen,
        mentionTyped = mentionTyped,
        noticeShowing = noticeShowing,
        translationOffer = translationOffer,
        textEmojis = textEmojis,
        emojisAtRest = emojisAtRest,
        engaged = engaged,
    )

    @Test
    fun `mentions come before the protection detail, which comes before the emojis of the text`() {
        assertThat(resolve(mentionsOpen = true, noticeShowing = true)).isEqualTo(ComposerFieldBandOccupant.Mentions)
        assertThat(resolve(noticeShowing = true)).isEqualTo(ComposerFieldBandOccupant.ProtectionNotice)
        assertThat(resolve()).isEqualTo(ComposerFieldBandOccupant.TextEmojis(listOf("🎂")))
        assertThat(resolve(textEmojis = emptyList())).isEqualTo(ComposerFieldBandOccupant.Empty)
    }

    @Test
    fun `the open options of a tool hold the band before the detail and the emojis`() {
        assertThat(resolve(optionsOpen = true, noticeShowing = true)).isEqualTo(ComposerFieldBandOccupant.ToolOptions)
        assertThat(resolve(optionsOpen = true, mentionsOpen = true)).isEqualTo(ComposerFieldBandOccupant.Mentions)
    }

    @Test
    fun `a voice take or an open panel empties the band`() {
        assertThat(resolve(recording = true, mentionsOpen = true, noticeShowing = true)).isEqualTo(ComposerFieldBandOccupant.Empty)
        assertThat(resolve(panelOpen = true, optionsOpen = true)).isEqualTo(ComposerFieldBandOccupant.Empty)
    }

    @Test
    fun `a mention typed while the host shows its own list leaves the band empty, never two bands stacked`() {
        assertThat(resolve(mentionTyped = true, noticeShowing = true)).isEqualTo(ComposerFieldBandOccupant.Empty)
    }

    @Test
    fun `a host over a media shows no emoji row at rest, the row comes once the bar is engaged`() {
        assertThat(resolve(emojisAtRest = false, engaged = false)).isEqualTo(ComposerFieldBandOccupant.Empty)
        assertThat(resolve(emojisAtRest = false, engaged = true)).isEqualTo(ComposerFieldBandOccupant.TextEmojis(listOf("🎂")))
    }

    @Test
    fun `a host over a media still shows an armed protection at rest`() {
        assertThat(resolve(noticeShowing = true, emojisAtRest = false, engaged = false))
            .isEqualTo(ComposerFieldBandOccupant.ProtectionNotice)
    }

    @Test
    fun `#26427 the offer to translate comes after the protection detail and before the emojis`() {
        val offer = ConversationTranslationOffer.Offer
        assertThat(resolve(translationOffer = offer, noticeShowing = true)).isEqualTo(ComposerFieldBandOccupant.ProtectionNotice)
        assertThat(resolve(translationOffer = offer, optionsOpen = true)).isEqualTo(ComposerFieldBandOccupant.ToolOptions)
        assertThat(resolve(translationOffer = offer)).isEqualTo(ComposerFieldBandOccupant.TranslationOffer(offer))
        assertThat(resolve(translationOffer = offer, recording = true)).isEqualTo(ComposerFieldBandOccupant.Empty)
    }
}
