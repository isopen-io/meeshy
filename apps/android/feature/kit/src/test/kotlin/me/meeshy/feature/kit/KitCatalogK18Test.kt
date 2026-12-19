package me.meeshy.feature.kit

import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.component.kit.MeeshyKitCatalogBackdrop
import org.junit.Test

/** L'entrée K18 du catalogue : les huit états de la fiche, dans l'ordre d'iOS, l'objet de O2 qui se touche. Miroir d'iOS. */
class KitCatalogK18Test {

    private val entry get() = MeeshyKitCatalog.listedEntry("K18")

    @Test
    fun `le catalogue porte les huit etats de la fiche`() {
        assertThat(entry?.name).isEqualTo("MeeshyObjectMenu")
        assertThat(entry?.states?.map { it.id }).containsExactly(
            "objet", "media", "verrouille", "en-tete", "dessous", "defile", "clair", "point",
        ).inOrder()
    }

    @Test
    fun `seul l'objet de O2 se touche`() {
        assertThat(entry?.states?.filter { it.isTouchable }?.map { it.id }).containsExactly("objet")
    }

    @Test
    fun `la vue de la planche citee est O2`() {
        assertThat(entry?.states?.mapNotNull { state -> state.boardView?.let { state.id to it } })
            .containsExactly("objet" to "O2")
    }

    @Test
    fun `seul l'etat clair pose le menu sur une scene claire`() {
        assertThat(entry?.states?.filter { it.backdrop == MeeshyKitCatalogBackdrop.Light }?.map { it.id })
            .containsExactly("clair")
    }

    @Test
    fun `les sources du catalogue de K18 n'ont ni couleur ni rayon en dur`() {
        val code = KitRepository.androidRoot
            .resolve("feature/kit/src/main/kotlin/me/meeshy/feature/kit/KitCatalogK18.kt")
            .readLines()
            .filterNot { it.trim().startsWith("//") || it.trim().startsWith("*") || it.trim().startsWith("/*") }
            .joinToString("\n")

        listOf("Color(0x", "Color.White", "Color.Black", "RoundedCornerShape(1", "RoundedCornerShape(2", "0x").forEach {
            assertThat(code.contains(it)).isFalse()
        }
    }
}
