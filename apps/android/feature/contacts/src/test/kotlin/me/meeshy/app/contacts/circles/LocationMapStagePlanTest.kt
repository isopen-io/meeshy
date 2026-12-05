package me.meeshy.app.contacts.circles

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import org.junit.Test

/**
 * Ce que la carte unifiée monte (#21929), iso `UnifiedMapStage` et `UnifiedMapRailModel` (iOS) : aucun état vide
 * (#21420) — sans personne localisée, ni rail ni feuille ; avec, le rail au bord de tête, moi d'abord.
 */
class LocationMapStagePlanTest {
    private fun pin(id: String) = SharedLocationPin(
        userId = id,
        point = GeoPoint(48.85, 2.35),
        radiusMeters = 0.0,
        precision = SharedLocationPrecision.EXACT,
        circle = null,
        name = id,
        initials = id.take(1).uppercase(),
        deadlineMillis = 0L,
    )

    @Test
    fun `sans personne localisee ni personne attendue, ni rail ni feuille, la carte seule`() {
        val plan = LocationMapStagePlan.of(pins = emptyList(), focusUserId = null, selectedId = null)

        assertThat(plan.rail).isEmpty()
        assertThat(plan.showsPersonSheet).isFalse()
    }

    @Test
    fun `avec des personnes, le rail porte moi puis chacune, et la choisie est marquee`() {
        val plan = LocationMapStagePlan.of(pins = listOf(pin("ana"), pin("bob")), focusUserId = null, selectedId = "bob")

        assertThat(plan.rail.map { it.id }).containsExactly(LocationMapStagePlan.ME, "ana", "bob").inOrder()
        assertThat(plan.rail.first().isMe).isTrue()
        assertThat(plan.rail.single { it.isSelected }.id).isEqualTo("bob")
    }

    @Test
    fun `la feuille d'une personne parait quand on la choisit, ou quand on l'attend`() {
        assertThat(LocationMapStagePlan.of(listOf(pin("ana")), focusUserId = null, selectedId = null).showsPersonSheet).isFalse()
        assertThat(LocationMapStagePlan.of(listOf(pin("ana")), focusUserId = null, selectedId = "ana").showsPersonSheet).isTrue()
        assertThat(LocationMapStagePlan.of(emptyList(), focusUserId = "lina", selectedId = "lina").showsPersonSheet).isTrue()
    }

    @Test
    fun `une personne attendue et localisee qu'on relache rend la carte, sans pretendre qu'elle ne partage pas`() {
        val plan = LocationMapStagePlan.of(listOf(pin("lina")), focusUserId = "lina", selectedId = null)

        assertThat(plan.showsPersonSheet).isFalse()
    }

    @Test
    fun `une personne choisie dont la position n'est pas servie ne garde pas la feuille`() {
        val plan = LocationMapStagePlan.of(listOf(pin("ana")), focusUserId = null, selectedId = "parti")

        assertThat(plan.showsPersonSheet).isFalse()
    }
}
