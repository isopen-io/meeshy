package me.meeshy.feature.kit

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** L'entrée K17 du catalogue : les onze états de la fiche, dans l'ordre, et ceux qui se touchent. Miroir d'iOS. */
class KitCatalogK17Test {

    private val entry get() = MeeshyKitCatalog.listedEntry("K17")

    @Test
    fun `le catalogue porte les onze etats de la fiche`() {
        assertThat(entry?.name).isEqualTo("MeeshyKeyboardDock")
        assertThat(entry?.states?.map { it.id }).containsExactly(
            "barre", "outil-ouvert", "panneau", "bande", "deux-actions", "sans-outil", "coche",
            "desactive", "clair", "sans-clavier", "large",
        ).inOrder()
    }

    @Test
    fun `seuls les cinq etats qui ont une vue de saisie se touchent`() {
        assertThat(entry?.states?.filter { it.isTouchable }?.map { it.id })
            .containsExactly("barre", "outil-ouvert", "panneau", "bande", "deux-actions").inOrder()
    }

    @Test
    fun `chaque vue de la planche citee est celle de la fiche`() {
        assertThat(entry?.states?.mapNotNull { state -> state.boardView?.let { state.id to it } })
            .containsExactly("barre" to "A1", "outil-ouvert" to "A3", "panneau" to "A2", "bande" to "A5", "deux-actions" to "S7", "large" to "O11")
    }

    @Test
    fun `les sources du catalogue de K17 n'ont ni couleur ni rayon en dur`() {
        val code = KitRepository.androidRoot
            .resolve("feature/kit/src/main/kotlin/me/meeshy/feature/kit/KitCatalogK17.kt")
            .readLines()
            .filterNot { it.trim().startsWith("//") || it.trim().startsWith("*") || it.trim().startsWith("/*") }
            .joinToString("\n")

        listOf("Color(0x", "Color.White", "Color.Black", "RoundedCornerShape(1", "RoundedCornerShape(2", "0x").forEach {
            assertThat(code.contains(it)).isFalse()
        }
    }
}
