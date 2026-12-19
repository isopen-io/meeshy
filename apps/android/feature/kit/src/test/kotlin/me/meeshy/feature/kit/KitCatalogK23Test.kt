package me.meeshy.feature.kit

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** L'entrée K23 du catalogue : les neuf états de la fiche, dans l'ordre, aucun ne se touche. Miroir d'iOS. */
class KitCatalogK23Test {

    private val entry get() = MeeshyKitCatalog.listedEntry("K23")

    @Test
    fun `le catalogue porte les neuf etats de la fiche`() {
        assertThat(entry?.name).isEqualTo("MeeshySelectionFeedback")
        assertThat(entry?.states?.map { it.id }).containsExactly(
            "choisi-sticker", "choisi-texte", "choisi-media", "glisse-centre", "glisse-croix",
            "glisse-libre", "deux-doigts", "contour-candidates", "scene-claire",
        ).inOrder()
    }

    @Test
    fun `aucun etat ne se touche, le halo et les reperes ne prennent aucun toucher`() {
        assertThat(entry?.states?.filter { it.isTouchable }).isEmpty()
    }

    @Test
    fun `chaque vue de la planche citee est celle de la fiche`() {
        assertThat(entry?.states?.mapNotNull { state -> state.boardView?.let { state.id to it } })
            .containsExactly(
                "choisi-sticker" to "O1", "choisi-texte" to "O14", "choisi-media" to "O15",
                "glisse-centre" to "O3", "deux-doigts" to "O11",
            )
    }

    @Test
    fun `seule la scene claire se pose sur un fond clair`() {
        assertThat(entry?.states?.filter { it.backdrop == me.meeshy.ui.component.kit.MeeshyKitCatalogBackdrop.Light }?.map { it.id })
            .containsExactly("scene-claire")
    }

    @Test
    fun `seul l'etat deux doigts porte les doigts de la planche`() {
        assertThat(entry?.states?.filter { KitSelectionSetting.of(it.id).hasFingers }?.map { it.id }).containsExactly("deux-doigts")
    }

    @Test
    fun `les sources du catalogue de K23 n'ont ni couleur ni rayon en dur`() {
        val code = KitRepository.androidRoot
            .resolve("feature/kit/src/main/kotlin/me/meeshy/feature/kit/KitCatalogK23.kt")
            .readLines()
            .filterNot { it.trim().startsWith("//") || it.trim().startsWith("*") || it.trim().startsWith("/*") }
            .joinToString("\n")

        listOf("Color(0x", "Color.White", "Color.Black", "RoundedCornerShape(1", "RoundedCornerShape(2", "0x").forEach {
            assertThat(code.contains(it)).isFalse()
        }
    }
}
