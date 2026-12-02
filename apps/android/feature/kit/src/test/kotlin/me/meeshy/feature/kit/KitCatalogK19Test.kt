package me.meeshy.feature.kit

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** L'entrée K19 du catalogue : les dix états de la fiche, dans l'ordre, et celui qui se touche. Miroir d'iOS. */
class KitCatalogK19Test {

    private val entry get() = MeeshyKitCatalog.listedEntry("K19")

    @Test
    fun `le catalogue porte les dix etats de la fiche`() {
        assertThat(entry?.name).isEqualTo("MeeshyTileStrip")
        assertThat(entry?.states?.map { it.id }).containsExactly(
            "bande", "bande-deborde", "bande-milieu", "carrousel", "grille", "plein", "attente", "desactive", "solo", "theme",
        ).inOrder()
    }

    @Test
    fun `seule la bande se touche`() {
        assertThat(entry?.states?.filter { it.isTouchable }?.map { it.id }).containsExactly("bande")
    }

    @Test
    fun `chaque vue de la planche citee est celle de la fiche`() {
        assertThat(entry?.states?.mapNotNull { state -> state.boardView?.let { state.id to it } })
            .containsExactly("bande" to "O6", "carrousel" to "A10", "grille" to "S4", "plein" to "A2")
    }

    @Test
    fun `les sources du catalogue de K19 n'ont ni couleur ni rayon en dur`() {
        val code = KitRepository.androidRoot
            .resolve("feature/kit/src/main/kotlin/me/meeshy/feature/kit/KitCatalogK19.kt")
            .readLines()
            .filterNot { it.trim().startsWith("//") || it.trim().startsWith("*") || it.trim().startsWith("/*") }
            .joinToString("\n")

        listOf("Color(0x", "Color.White", "Color.Black", "RoundedCornerShape(1", "RoundedCornerShape(2", "0x").forEach {
            assertThat(code.contains(it)).isFalse()
        }
    }
}
