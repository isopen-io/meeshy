package me.meeshy.app.contacts.circles

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.model.relation.UnifiedMapFocus
import org.junit.Test

/**
 * Ce que la carte unifiée monte (#21929, #22645), iso `UnifiedMapStage` et `UnifiedMapRailModel` (iOS) : aucun état vide
 * (#21420) — sans personne localisée, ni rail ni feuille, et une personne attendue qui ne partage pas ne monte rien ;
 * avec, le rail au bord de tête, moi d'abord, déplié côté amis et replié en poignée côté publications.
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
    fun `la feuille d'une personne parait quand on la choisit et qu'elle est localisee`() {
        assertThat(LocationMapStagePlan.of(listOf(pin("ana")), focusUserId = null, selectedId = null).showsPersonSheet).isFalse()
        assertThat(LocationMapStagePlan.of(listOf(pin("ana")), focusUserId = null, selectedId = "ana").showsPersonSheet).isTrue()
    }

    @Test
    fun `une personne attendue qui ne partage pas ne monte aucune feuille, la carte seule (#21420)`() {
        val plan = LocationMapStagePlan.of(emptyList(), focusUserId = "lina", selectedId = "lina")

        assertThat(plan.showsPersonSheet).isFalse()
        assertThat(plan.rail).isEmpty()
    }

    @Test
    fun `cote amis, le rail est deplie et la densite s'attenue derriere les amis localises`() {
        val plan = LocationMapStagePlan.of(listOf(pin("ana")), focusUserId = null, selectedId = null, focus = UnifiedMapFocus.FRIENDS)

        assertThat(plan.railExpanded).isTrue()
        assertThat(plan.densityOpacity).isEqualTo(0.3)
        assertThat(plan.peopleOpacity).isEqualTo(1.0)
    }

    @Test
    fun `cote publications, le rail se replie en poignee et les epingles d'amis s'attenuent`() {
        val plan = LocationMapStagePlan.of(listOf(pin("ana"), pin("bob"), pin("cid")), focusUserId = null, selectedId = null, focus = UnifiedMapFocus.PUBLICATIONS)

        assertThat(plan.railExpanded).isFalse()
        assertThat(plan.densityOpacity).isEqualTo(1.0)
        assertThat(plan.peopleOpacity).isEqualTo(0.55)
        assertThat(plan.handle).isEqualTo(LocationMapRailHandle(leadId = "ana", others = 2))
    }

    @Test
    fun `sans ami localise, la densite reste pleine meme cote amis`() {
        val plan = LocationMapStagePlan.of(emptyList(), focusUserId = null, selectedId = null, focus = UnifiedMapFocus.FRIENDS)

        assertThat(plan.densityOpacity).isEqualTo(1.0)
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

    @Test
    fun `avec ma position, le rail va du plus pres au plus loin, puis les partages finis estompes (#22646)`() {
        val near = pin("near").copy(point = GeoPoint(48.851, 2.35))
        val far = pin("far").copy(point = GeoPoint(48.95, 2.35))

        val plan = LocationMapStagePlan.of(listOf(far, near), focusUserId = null, selectedId = null, own = GeoPoint(48.85, 2.35), ended = listOf("sofia"))

        assertThat(plan.rail.map { it.id }).containsExactly(LocationMapStagePlan.ME, "near", "far", "sofia").inOrder()
        assertThat(plan.rail.single { it.isEnded }.id).isEqualTo("sofia")
        assertThat(plan.handle.leadId).isEqualTo("near")
    }

    @Test
    fun `un partage fini sans personne localisee garde le rail, sans feuille (#22646)`() {
        val plan = LocationMapStagePlan.of(emptyList(), focusUserId = null, selectedId = null, ended = listOf("sofia"))

        assertThat(plan.rail.map { it.id }).containsExactly(LocationMapStagePlan.ME, "sofia").inOrder()
        assertThat(plan.showsPersonSheet).isFalse()
    }
}
