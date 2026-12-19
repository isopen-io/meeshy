package me.meeshy.feature.kit

import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.component.kit.MeeshyDragTarget
import me.meeshy.ui.component.kit.MeeshyKitCatalogBackdrop
import org.junit.Test

/** L'entrée K25 du catalogue : les cinq états de la fiche, dans l'ordre, aucun ne se touche. Miroir d'iOS. */
class KitCatalogK25Test {

    private val entry get() = MeeshyKitCatalog.listedEntry("K25")

    @Test
    fun `le catalogue porte les cinq etats de la fiche`() {
        assertThat(entry?.name).isEqualTo("MeeshyDragTargets")
        assertThat(entry?.states?.map { it.id }).containsExactly(
            "glisse", "poubelle-chaude", "duplication-chaude", "poubelle-seule", "scene-claire",
        ).inOrder()
    }

    @Test
    fun `aucun etat ne se touche, la scene porte le geste`() {
        assertThat(entry?.states?.filter { it.isTouchable }).isEmpty()
    }

    @Test
    fun `chaque vue de la planche citee est celle de la fiche`() {
        assertThat(entry?.states?.mapNotNull { state -> state.boardView?.let { state.id to it } })
            .containsExactly("glisse" to "O3", "poubelle-chaude" to "O12")
    }

    @Test
    fun `seule la scene claire se pose sur un fond clair`() {
        assertThat(entry?.states?.filter { it.backdrop == MeeshyKitCatalogBackdrop.Light }?.map { it.id }).containsExactly("scene-claire")
    }

    @Test
    fun `chaque etat fige la cible survolee et les cibles offertes comme la planche`() {
        assertThat(KitDragTargetsSetting.of("poubelle-chaude").hovered).isEqualTo(MeeshyDragTarget.Remove)
        assertThat(KitDragTargetsSetting.of("duplication-chaude").hovered).isEqualTo(MeeshyDragTarget.Duplicate)
        assertThat(KitDragTargetsSetting.of("glisse").hovered).isNull()
        assertThat(KitDragTargetsSetting.of("poubelle-seule").offersDuplicate).isFalse()
        assertThat(KitDragTargetsSetting.of("scene-claire").isLightScene).isTrue()
        assertThat(KitDragTargetsSetting.of("glisse").offersDuplicate).isTrue()
    }

    @Test
    fun `les sources du catalogue de K25 n'ont ni couleur ni rayon en dur`() {
        val code = KitRepository.androidRoot
            .resolve("feature/kit/src/main/kotlin/me/meeshy/feature/kit/KitCatalogK25.kt")
            .readLines()
            .filterNot { it.trim().startsWith("//") || it.trim().startsWith("*") || it.trim().startsWith("/*") }
            .joinToString("\n")

        listOf("Color(0x", "Color.White", "Color.Black", "RoundedCornerShape(1", "RoundedCornerShape(2", "0x").forEach {
            assertThat(code.contains(it)).isFalse()
        }
    }
}
