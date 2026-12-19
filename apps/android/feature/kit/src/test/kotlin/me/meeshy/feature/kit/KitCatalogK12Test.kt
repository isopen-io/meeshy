package me.meeshy.feature.kit

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** L'entrée K12 du catalogue : les treize états de la fiche, dans l'ordre. Miroir d'iOS. */
class KitCatalogK12Test {

    private val entry get() = MeeshyKitCatalog.listedEntry("K12")

    @Test
    fun `le catalogue porte les treize etats de la fiche`() {
        assertThat(entry?.name).isEqualTo("MeeshyEdgeRails")
        assertThat(entry?.states?.map { it.id }).containsExactly(
            "compact", "compact-coller", "compact-actif", "compact-clair", "viseur", "defile", "libelle",
            "libelle-etroit", "libelle-serre", "selection", "libelle-actif", "grise", "presse",
        ).inOrder()
    }

    @Test
    fun `les rails ne parlent a personne au catalogue, aucun etat ne se touche`() {
        assertThat(entry?.states?.filter { it.isTouchable }).isEmpty()
    }

    @Test
    fun `chaque vue de la planche citee est celle de la fiche`() {
        assertThat(entry?.states?.mapNotNull { state -> state.boardView?.let { state.id to it } }).containsExactly(
            "compact" to "R3", "compact-coller" to "R3", "compact-actif" to "R3", "viseur" to "A8",
            "libelle" to "I1", "libelle-etroit" to "I4", "selection" to "I2", "grise" to "I3",
        )
    }

    @Test
    fun `les sources du catalogue de K12 n'ont ni couleur ni rayon en dur`() {
        val code = KitRepository.androidRoot
            .resolve("feature/kit/src/main/kotlin/me/meeshy/feature/kit/KitCatalogK12.kt")
            .readLines()
            .filterNot { it.trim().startsWith("//") || it.trim().startsWith("*") || it.trim().startsWith("/*") }
            .joinToString("\n")

        listOf("Color(0x", "Color.White", "Color.Black", "RoundedCornerShape(1", "RoundedCornerShape(2", "0x").forEach {
            assertThat(code.contains(it)).isFalse()
        }
    }
}
