package me.meeshy.feature.kit

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** L'entrée K10 du catalogue : les treize états de la fiche, dans l'ordre, aucun ne se touche. Miroir d'iOS. */
class KitCatalogK10Test {

    private val entry get() = MeeshyKitCatalog.listedEntry("K10")

    @Test
    fun `le catalogue porte les treize etats de la fiche`() {
        assertThat(entry?.name).isEqualTo("MeeshyGlassPill")
        assertThat(entry?.states?.map { it.id }).containsExactly(
            "repos-vide", "repos", "ouvert", "clair", "en-cours", "objet", "texte",
            "retouche-video", "agrandie", "sans-rangee", "repartie", "defilement", "retrait",
        ).inOrder()
    }

    @Test
    fun `la pilule ne porte aucun geste, aucun etat ne se touche`() {
        assertThat(entry?.states?.filter { it.isTouchable }).isEmpty()
    }

    @Test
    fun `chaque vue de la planche citee est celle de la fiche`() {
        assertThat(entry?.states?.mapNotNull { state -> state.boardView?.let { state.id to it } }).containsExactly(
            "repos-vide" to "R1", "repos" to "R2", "ouvert" to "R3", "clair" to "R13", "en-cours" to "P1", "objet" to "O1",
            "texte" to "O14", "retouche-video" to "C2", "agrandie" to "S5", "sans-rangee" to "R12", "retrait" to "R4",
        )
    }

    @Test
    fun `les sources du catalogue de K10 n'ont ni couleur ni rayon en dur`() {
        val code = KitRepository.androidRoot
            .resolve("feature/kit/src/main/kotlin/me/meeshy/feature/kit/KitCatalogK10.kt")
            .readLines()
            .filterNot { it.trim().startsWith("//") || it.trim().startsWith("*") || it.trim().startsWith("/*") }
            .joinToString("\n")

        listOf("Color(0x", "Color.White", "Color.Black", "RoundedCornerShape(1", "RoundedCornerShape(2", "0x").forEach {
            assertThat(code.contains(it)).isFalse()
        }
    }
}
