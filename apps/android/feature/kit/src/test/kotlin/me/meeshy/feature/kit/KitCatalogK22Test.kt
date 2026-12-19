package me.meeshy.feature.kit

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** L'entrée K22 du catalogue : les dix états de la fiche, dans l'ordre, et celui qui se touche. Miroir d'iOS. */
class KitCatalogK22Test {

    private val entry get() = MeeshyKitCatalog.listedEntry("K22")

    @Test
    fun `le catalogue porte les dix etats de la fiche`() {
        assertThat(entry?.name).isEqualTo("MeeshyTimelineFrise")
        assertThat(entry?.states?.map { it.id }).containsExactly(
            "repos", "aimante", "choisie", "zoomee", "verrouillee", "vide", "lecture-seule", "sans-tete", "desactivee", "theme",
        ).inOrder()
    }

    @Test
    fun `seule la piste choisie se touche`() {
        assertThat(entry?.states?.filter { it.isTouchable }?.map { it.id }).containsExactly("choisie")
    }

    @Test
    fun `chaque vue de la planche citee est celle de la fiche`() {
        assertThat(entry?.states?.mapNotNull { state -> state.boardView?.let { state.id to it } })
            .containsExactly("repos" to "I3", "aimante" to "S8", "choisie" to "S9")
    }

    @Test
    fun `les sources du catalogue de K22 n'ont ni couleur ni rayon en dur`() {
        val code = KitRepository.androidRoot
            .resolve("feature/kit/src/main/kotlin/me/meeshy/feature/kit/KitCatalogK22.kt")
            .readLines()
            .filterNot { it.trim().startsWith("//") || it.trim().startsWith("*") || it.trim().startsWith("/*") }
            .joinToString("\n")

        listOf("Color(0x", "Color.White", "Color.Black", "RoundedCornerShape(1", "RoundedCornerShape(2", "0x").forEach {
            assertThat(code.contains(it)).isFalse()
        }
    }
}
