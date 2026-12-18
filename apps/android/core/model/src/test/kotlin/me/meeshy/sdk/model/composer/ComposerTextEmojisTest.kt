package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * Loi 9 de la barre de saisie (#22483, Android #24430) : la bande au-dessus du champ porte la dizaine d'emojis que le
 * texte appelle, le dernier mot d'abord, PUIS la rangée habituelle — jamais à sa place (décision 8). Jumeau des témoins
 * iOS `ComposerTextEmojisTests`.
 */
class ComposerTextEmojisTest {

    private val recents = listOf("😂", "❤️", "👍")

    private fun suggestions(text: String, recents: List<String> = this.recents, defaults: List<String> = emptyList()) =
        ComposerTextEmojis.suggestions(ComposerTextReading.of(text), recents, defaults)

    @Test
    fun `the open row on an empty field serves the usual row`() {
        assertThat(suggestions("   ", defaults = listOf("🔥"))).containsExactly("😂", "❤️", "👍", "🔥").inOrder()
    }

    @Test
    fun `at rest the row does not show, and a text without a word that calls an emoji does not bring it`() {
        assertThat(ComposerTextEmojis.band(ComposerTextReading.of(""), railOpen = false, recents, listOf("🔥"))).isEmpty()
        assertThat(ComposerTextEmojis.band(ComposerTextReading.of("xqzw"), railOpen = false, recents, listOf("🔥"))).isEmpty()
    }

    @Test
    fun `touching the emoji icon serves the usual row`() {
        assertThat(ComposerTextEmojis.band(ComposerTextReading.of(""), railOpen = true, recents, listOf("🔥")))
            .containsExactly("😂", "❤️", "👍", "🔥").inOrder()
    }

    @Test
    fun `a word that calls an emoji brings the row, its emoji first, with the usual ones after`() {
        val band = ComposerTextEmojis.band(ComposerTextReading.of("un gâteau"), railOpen = false, recents, emptyList())

        assertThat(band.first()).isEqualTo("🍰")
        assertThat(band).contains("😂")
    }

    @Test
    fun `a french word finds its emoji`() {
        assertThat(suggestions("Joyeux anniversaire").first()).isEqualTo("🎂")
    }

    @Test
    fun `the seven languages find the cake`() {
        listOf("gâteau", "cake", "pastel", "Kuchen", "torta", "bolo", "كعكة").forEach { word ->
            assertThat(suggestions(word, recents = emptyList())).contains("🍰")
        }
    }

    @Test
    fun `accents and case do not matter`() {
        assertThat(suggestions("GÂTEAU", recents = emptyList()).first()).isEqualTo("🍰")
    }

    @Test
    fun `a plural finds its singular`() {
        assertThat(suggestions("des fleurs", recents = emptyList())).contains("🌹")
    }

    @Test
    fun `the last word typed comes first`() {
        val emojis = suggestions("pizza puis café", recents = emptyList())

        assertThat(emojis.first()).isEqualTo("☕")
        assertThat(emojis).contains("🍕")
    }

    @Test
    fun `unicode names cover what the table does not name`() {
        UnicodeEmojiNames.index
        assertThat(suggestions("a penguin", recents = emptyList())).contains("🐧")
    }

    @Test
    fun `without a match the recents come`() {
        assertThat(suggestions("xqzw", defaults = listOf("🔥"))).containsExactly("😂", "❤️", "👍", "🔥").inOrder()
    }

    @Test
    fun `without a match and with few recents the row is full, recents first`() {
        val emojis = suggestions("xqzw", defaults = ComposerTextEmojis.EVERYDAY)

        assertThat(emojis).hasSize(ComposerTextEmojis.LIMIT)
        assertThat(emojis.take(3)).containsExactlyElementsIn(recents).inOrder()
        assertThat(emojis.toSet()).hasSize(emojis.size)
    }

    @Test
    fun `at most ten are drawn from the text, without duplicates`() {
        val text = "fête bravo anniversaire gâteau amour bisou merci photo plage soleil musique café pizza"
        val emojis = suggestions(text, recents = emptyList())

        assertThat(emojis).hasSize(ComposerTextEmojis.LIMIT)
        assertThat(emojis.toSet()).hasSize(emojis.size)
    }

    /** Seuls les dix premiers emojis distincts, depuis la fin, servent : la lecture s'arrête là, au lieu de tout chercher à chaque frappe. */
    @Test
    fun `a long text is read from its end only until ten emojis are found, its first words are never looked up`() {
        val text = "gâteau fête bravo anniversaire amour bisou merci photo plage soleil musique café pizza"
        val reading = ComposerTextReading.of(text)

        assertThat(reading.emojis).hasSize(ComposerTextEmojis.LIMIT)
        assertThat(reading.emojis)
            .containsExactlyElementsIn(ComposerTextEmojis.unique(ComposerTextEmojis.cues(text).flatMap { it.emojis }).take(ComposerTextEmojis.LIMIT))
            .inOrder()
        assertThat(reading.cues.map { it.word }).doesNotContain("gâteau")
    }

    /** Une marque combinante reste avec sa lettre (iOS découpe par grappe de graphèmes) : elle ne coupe jamais un mot. */
    @Test
    fun `a word written with its arabic short vowels still finds its emoji`() {
        assertThat(ComposerTextReading.of("\u0643\u064E\u0639\u0643\u0629").emojis).contains("🍰")
    }

    @Test
    fun `a decomposed accent does not cut the word`() {
        assertThat(ComposerTextReading.of("un ga\u0302teau").emojis).contains("🍰")
    }

    @Test
    fun `the emojis of the text come first, then the usual row, never replaced`() {
        val emojis = suggestions("joyeux anniversaire", defaults = ComposerTextEmojis.EVERYDAY)
        val contextual = ComposerTextReading.of("joyeux anniversaire").emojis
        val usual = suggestions("xqzw", defaults = ComposerTextEmojis.EVERYDAY)

        assertThat(emojis.take(contextual.size)).containsExactlyElementsIn(contextual).inOrder()
        assertThat(emojis.drop(contextual.size)).containsExactlyElementsIn(usual.filterNot { it in contextual }).inOrder()
    }

    @Test
    fun `happy birthday puts the cake then the party first`() {
        assertThat(suggestions("joyeux anniversaire", defaults = ComposerTextEmojis.EVERYDAY).take(2))
            .containsExactly("🎂", "🎉").inOrder()
    }

    @Test
    fun `joyeux alone does not call the party`() {
        assertThat(ComposerTextReading.of("joyeux").emojis).doesNotContain("🎉")
    }

    @Test
    fun `the band holds at most twice the limit`() {
        val text = "fête bravo anniversaire gâteau amour bisou merci photo plage soleil musique café pizza"

        assertThat(suggestions(text, recents = emptyList(), defaults = ComposerTextEmojis.EVERYDAY).size)
            .isAtMost(ComposerTextEmojis.BAND_LIMIT)
        assertThat(ComposerTextEmojis.BAND_LIMIT).isEqualTo(2 * ComposerTextEmojis.LIMIT)
    }

    @Test
    fun `the reading keeps the word as written, accents included`() {
        val reading = ComposerTextReading.of("Un GÂTEAU !")

        assertThat(reading.cues.first().word).isEqualTo("GÂTEAU")
        assertThat(reading.emojis.first()).isEqualTo("🍰")
        assertThat(ComposerTextReading.of("   ").isBlank).isTrue()
    }

    @Test
    fun `an emoji of the text already among the usual ones shows once`() {
        val emojis = suggestions("joyeux anniversaire", recents = listOf("🎂", "😂"), defaults = ComposerTextEmojis.EVERYDAY)

        assertThat(emojis.count { it == "🎂" }).isEqualTo(1)
        assertThat(emojis.first()).isEqualTo("🎂")
        assertThat(emojis.toSet()).hasSize(emojis.size)
    }

    @Test
    fun `bravo congratulates, it never angers`() {
        val emojis = ComposerTextReading.of("merci bravo").emojis

        assertThat(emojis.first()).isEqualTo("🎉")
        assertThat(emojis).doesNotContain("😡")
    }

    @Test
    fun `the text is read once per keystroke, whatever the number of readers`() {
        val memo = ComposerTextReadingMemo()

        val first = memo.reading("joyeux anniversaire")
        val again = memo.reading("joyeux anniversaire")
        memo.reading("joyeux anniversaire !")

        assertThat(again).isSameInstanceAs(first)
        assertThat(memo.computations).isEqualTo(2)
    }

    @Test
    fun `reading a text before the names table is ready never builds it, and a later reading finds the names`() {
        org.junit.Assume.assumeTrue(UnicodeEmojiNames.indexIfReady() == null)

        val before = ComposerTextEmojis.matches("penguin")

        assertThat(UnicodeEmojiNames.indexIfReady()).isNull()
        assertThat(before).doesNotContain("🐧")
        UnicodeEmojiNames.index
        assertThat(ComposerTextEmojis.matches("penguin")).contains("🐧")
    }
}
