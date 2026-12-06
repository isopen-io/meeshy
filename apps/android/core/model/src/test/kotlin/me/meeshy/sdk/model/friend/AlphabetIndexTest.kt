package me.meeshy.sdk.model.friend

import com.google.common.truth.Truth.assertThat
import java.util.Locale
import org.junit.Test

/** L'index alphabétique d'une liste de personnes (vue Amis v2, C1–C5) : rangement, rail, lettre visée, pas TalkBack. */
class AlphabetIndexTest {

    private val fr = Locale.FRENCH

    private fun names(groups: List<AlphabetGroup<String>>) = groups.map { it.letter to it.items }

    @Test
    fun `le rail porte A a Z puis diese, dans cet ordre`() {
        assertThat(AlphabetIndex.LETTERS).hasSize(27)
        assertThat(AlphabetIndex.LETTERS.first()).isEqualTo("A")
        assertThat(AlphabetIndex.LETTERS[25]).isEqualTo("Z")
        assertThat(AlphabetIndex.LETTERS.last()).isEqualTo(AlphabetIndex.OTHER)
    }

    @Test
    fun `la lettre d'un nom replie accents et casse`() {
        assertThat(AlphabetIndex.letterOf("Émile")).isEqualTo("E")
        assertThat(AlphabetIndex.letterOf("éric")).isEqualTo("E")
        assertThat(AlphabetIndex.letterOf("Ça va")).isEqualTo("C")
        assertThat(AlphabetIndex.letterOf("  zoé")).isEqualTo("Z")
        assertThat(AlphabetIndex.letterOf("Ørjan")).isEqualTo("O")
        assertThat(AlphabetIndex.letterOf("Œdipe")).isEqualTo("O")
        assertThat(AlphabetIndex.letterOf("Ælis")).isEqualTo("A")
    }

    @Test
    fun `ce qui ne commence pas par une lettre latine se range sous diese`() {
        assertThat(AlphabetIndex.letterOf("42 rue")).isEqualTo(AlphabetIndex.OTHER)
        assertThat(AlphabetIndex.letterOf("😀 Léa")).isEqualTo(AlphabetIndex.OTHER)
        assertThat(AlphabetIndex.letterOf("Юлия")).isEqualTo(AlphabetIndex.OTHER)
        assertThat(AlphabetIndex.letterOf("نور")).isEqualTo(AlphabetIndex.OTHER)
        assertThat(AlphabetIndex.letterOf("")).isEqualTo(AlphabetIndex.OTHER)
        assertThat(AlphabetIndex.letterOf("   ")).isEqualTo(AlphabetIndex.OTHER)
        assertThat(AlphabetIndex.letterOf("@léa")).isEqualTo(AlphabetIndex.OTHER)
    }

    @Test
    fun `les groupes suivent le rail, diese en dernier, sans groupe vide`() {
        val groups = AlphabetIndex.groups(listOf("Zoé", "42", "Émile", "adam", "Ève", "Bob"), fr) { it }

        assertThat(names(groups)).containsExactly(
            "A" to listOf("adam"),
            "B" to listOf("Bob"),
            "E" to listOf("Émile", "Ève"),
            "Z" to listOf("Zoé"),
            "#" to listOf("42"),
        ).inOrder()
    }

    @Test
    fun `dans un groupe, l'ordre de la langue ignore accents et casse`() {
        val groups = AlphabetIndex.groups(listOf("eve", "Élodie", "Emma", "étienne", "Eric"), fr) { it }

        assertThat(groups.single().items).containsExactly("Élodie", "Emma", "Eric", "étienne", "eve").inOrder()
    }

    @Test
    fun `les nombres se lisent comme des nombres`() {
        val groups = AlphabetIndex.groups(listOf("Ami 10", "Ami 2", "Ami 1"), fr) { it }

        assertThat(groups.single().items).containsExactly("Ami 1", "Ami 2", "Ami 10").inOrder()
    }

    @Test
    fun `deux noms egaux gardent l'ordre servi`() {
        data class P(val id: String, val name: String)
        val groups = AlphabetIndex.groups(listOf(P("2", "Léa"), P("1", "lea"), P("3", "Léa")), fr) { it.name }

        assertThat(groups.single().items.map { it.id }).containsExactly("2", "1", "3").inOrder()
    }

    @Test
    fun `les lettres remplies sont celles des groupes`() {
        val groups = AlphabetIndex.groups(listOf("Zoé", "Bob", "123"), fr) { it }

        assertThat(AlphabetIndex.filled(groups)).containsExactly("B", "Z", "#").inOrder()
    }

    @Test
    fun `le rail se cache pendant une recherche et sous le seuil`() {
        assertThat(AlphabetIndex.showsRail(entries = AlphabetIndex.MINIMUM_ENTRIES, isSearching = false)).isTrue()
        assertThat(AlphabetIndex.showsRail(entries = AlphabetIndex.MINIMUM_ENTRIES - 1, isSearching = false)).isFalse()
        assertThat(AlphabetIndex.showsRail(entries = 200, isSearching = true)).isFalse()
    }

    @Test
    fun `une lettre vide mene a la suivante qui a des entrees, sinon a la derniere remplie`() {
        val filled = listOf("B", "E", "M")

        assertThat(AlphabetIndex.target("B", filled)).isEqualTo("B")
        assertThat(AlphabetIndex.target("A", filled)).isEqualTo("B")
        assertThat(AlphabetIndex.target("C", filled)).isEqualTo("E")
        assertThat(AlphabetIndex.target("N", filled)).isEqualTo("M")
        assertThat(AlphabetIndex.target("#", filled)).isEqualTo("M")
        assertThat(AlphabetIndex.target("N", listOf("B", "#"))).isEqualTo("#")
        assertThat(AlphabetIndex.target("A", emptyList())).isNull()
        assertThat(AlphabetIndex.target("?", filled)).isNull()
    }

    @Test
    fun `la lettre sous le doigt se borne au rail`() {
        val height = 270f

        assertThat(AlphabetIndex.letterAt(0f, height)).isEqualTo("A")
        assertThat(AlphabetIndex.letterAt(9.9f, height)).isEqualTo("A")
        assertThat(AlphabetIndex.letterAt(10f, height)).isEqualTo("B")
        assertThat(AlphabetIndex.letterAt(269f, height)).isEqualTo("#")
        assertThat(AlphabetIndex.letterAt(-40f, height)).isEqualTo("A")
        assertThat(AlphabetIndex.letterAt(900f, height)).isEqualTo("#")
        assertThat(AlphabetIndex.letterAt(50f, 0f)).isEqualTo("A")
    }

    @Test
    fun `le centre d'une lettre est au milieu de sa case`() {
        assertThat(AlphabetIndex.centerOf("A", 270f)).isWithin(0.001f).of(5f)
        assertThat(AlphabetIndex.centerOf("#", 270f)).isWithin(0.001f).of(265f)
    }

    @Test
    fun `talkback passe d'une lettre remplie a sa voisine, sans sortir du rail`() {
        val filled = listOf("B", "E", "#")

        assertThat(AlphabetIndex.step(null, 1, filled)).isEqualTo("B")
        assertThat(AlphabetIndex.step(null, -1, filled)).isEqualTo("#")
        assertThat(AlphabetIndex.step("B", 1, filled)).isEqualTo("E")
        assertThat(AlphabetIndex.step("E", 1, filled)).isEqualTo("#")
        assertThat(AlphabetIndex.step("#", 1, filled)).isEqualTo("#")
        assertThat(AlphabetIndex.step("B", -1, filled)).isEqualTo("B")
        assertThat(AlphabetIndex.step("C", 1, filled)).isEqualTo("B")
        assertThat(AlphabetIndex.step("B", 1, emptyList())).isNull()
    }

    @Test
    fun `chaque en-tete de lettre a sa place dans la liste, apres ce qui la precede`() {
        val groups = AlphabetIndex.groups(listOf("Bob", "Bea", "Zoé", "Éva"), fr) { it }

        assertThat(AlphabetIndex.headerIndices(groups, leading = 2))
            .containsExactly("B", 2, "E", 5, "Z", 7)
    }
}
