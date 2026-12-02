package me.meeshy.feature.kit

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** L'entrée K21 du catalogue : les onze états de la fiche, dans l'ordre, ceux qui se touchent et les vues de la planche. Miroir d'iOS. */
class KitCatalogK21Test {

    private val entry get() = MeeshyKitCatalog.listedEntry("K21")

    @Test
    fun `le catalogue porte les onze etats de la fiche`() {
        assertThat(entry?.name).isEqualTo("MeeshyTrimTrack")
        assertThat(entry?.states?.map { it.id }).containsExactly(
            "onde", "vignettes", "nue", "entiere", "precision", "retrait", "non-coupable", "sans-tete", "sans-releve", "desactivee", "theme",
        ).inOrder()
    }

    @Test
    fun `l'onde, les vignettes, la piste nue et le theme se touchent`() {
        assertThat(entry?.states?.filter { it.isTouchable }?.map { it.id }).containsExactly("onde", "vignettes", "nue", "theme")
    }

    @Test
    fun `chaque vue de la planche citee est celle de la fiche`() {
        assertThat(entry?.states?.mapNotNull { state -> state.boardView?.let { state.id to it } })
            .containsExactly("onde" to "A15", "vignettes" to "O8", "nue" to "C2")
    }

    @Test
    fun `les sources du catalogue de K21 n'ont ni couleur ni rayon en dur`() {
        val code = KitRepository.androidRoot
            .resolve("feature/kit/src/main/kotlin/me/meeshy/feature/kit/KitCatalogK21.kt")
            .readLines()
            .filterNot { it.trim().startsWith("//") || it.trim().startsWith("*") || it.trim().startsWith("/*") }
            .joinToString("\n")

        listOf("Color(0x", "Color.White", "Color.Black", "Color.Yellow", "RoundedCornerShape(1", "RoundedCornerShape(2", "0x").forEach {
            assertThat(code.contains(it)).isFalse()
        }
    }
}
