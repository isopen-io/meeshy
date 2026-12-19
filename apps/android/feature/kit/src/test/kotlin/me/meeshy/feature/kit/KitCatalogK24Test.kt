package me.meeshy.feature.kit

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** L'entrée K24 du catalogue : les onze états de la fiche, dans l'ordre, ceux qui se touchent et leurs vues. Miroir d'iOS. */
class KitCatalogK24Test {

    private val entry get() = MeeshyKitCatalog.listedEntry("K24")

    @Test
    fun `le catalogue porte les onze etats de la fiche`() {
        assertThat(entry?.name).isEqualTo("MeeshyContextLines")
        assertThat(entry?.states?.map { it.id }).containsExactly(
            "son", "son-vocal", "references", "references-lieu", "references-debord",
            "puce", "puce-claire", "puce-hors-scene", "puce-chrono", "puce-disque", "theme",
        ).inOrder()
    }

    @Test
    fun `ce qui se touche est ce qui porte une action`() {
        assertThat(entry?.states?.filter { it.isTouchable }?.map { it.id }).containsExactly(
            "son", "references", "puce", "puce-claire", "puce-hors-scene", "puce-disque",
        ).inOrder()
    }

    @Test
    fun `chaque vue de la planche citee est celle de la fiche`() {
        assertThat(entry?.states?.mapNotNull { state -> state.boardView?.let { state.id to it } }).containsExactly(
            "son" to "R2", "references" to "R2", "references-lieu" to "A18", "puce" to "R2",
            "puce-claire" to "R13", "puce-hors-scene" to "I4", "puce-chrono" to "A9",
        ).inOrder()
    }

    @Test
    fun `les sources du catalogue de K24 n'ont ni couleur ni rayon en dur`() {
        val code = KitRepository.androidRoot
            .resolve("feature/kit/src/main/kotlin/me/meeshy/feature/kit/KitCatalogK24.kt")
            .readLines()
            .filterNot { it.trim().startsWith("//") || it.trim().startsWith("*") || it.trim().startsWith("/*") }
            .joinToString("\n")

        listOf("Color(0x", "Color.White", "Color.Black", "RoundedCornerShape(", "0x").forEach {
            assertThat(code.contains(it)).isFalse()
        }
    }
}
