package me.meeshy.sdk.model.chat

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ThreadSettleTest {

    private val now = 1_000_000L
    private val fresh: (String) -> Long? = { now }

    private fun frame(key: String, top: Float, height: Float = 50f) = ThreadRowFrame(key, top, height)

    private fun trigger(
        previousRows: List<String>?,
        rows: List<String>,
        previousCarriers: Set<String> = emptySet(),
        carriers: Set<String> = emptySet(),
        flatRows: Boolean = true,
        createdAtMillis: (String) -> Long? = fresh,
    ) = ThreadSettle.trigger(previousRows, rows, previousCarriers, carriers, createdAtMillis, now, flatRows)

    @Test
    fun `la premiere pose du fil ne declenche rien`() {
        assertThat(trigger(null, listOf("b", "a"), carriers = setOf("b"))).isNull()
    }

    @Test
    fun `une arrivee en temps reel declenche la pose et nomme le message`() {
        assertThat(trigger(listOf("a"), listOf("b", "a"))).isEqualTo(ThreadSettleTrigger(arrival = "b"))
    }

    @Test
    fun `l'arrivee se joue aussi en bulles`() {
        assertThat(trigger(listOf("a"), listOf("b", "a"), flatRows = false)).isEqualTo(ThreadSettleTrigger(arrival = "b"))
    }

    @Test
    fun `un changement de porteur declenche la pose sans arrivee en Script et en Focal`() {
        val armed = trigger(listOf("b", "a"), listOf("b", "a"), previousCarriers = setOf("a"), carriers = setOf("b"))
        assertThat(armed).isEqualTo(ThreadSettleTrigger(arrival = null))
    }

    @Test
    fun `en bulles un changement de porteur ne declenche rien`() {
        val armed = trigger(
            listOf("b", "a"), listOf("b", "a"), previousCarriers = setOf("a"), carriers = setOf("b"), flatRows = false,
        )
        assertThat(armed).isNull()
    }

    @Test
    fun `une pose identique ne declenche rien`() {
        assertThat(trigger(listOf("b", "a"), listOf("b", "a"), setOf("b"), setOf("b"))).isNull()
    }

    @Test
    fun `un rattrapage ne declenche rien`() {
        assertThat(trigger(listOf("a"), listOf("b", "a"), createdAtMillis = { now - 120_000L })).isNull()
    }

    @Test
    fun `une arrivee ne se resout que lorsque sa rangee est posee dans la fenetre`() {
        val without = listOf(frame("a", -50f))
        val with = listOf(frame("b", -60f, 60f), frame("a", -110f))
        assertThat(ThreadSettle.resolves("b", without, layoutChanged = true)).isFalse()
        assertThat(ThreadSettle.resolves("b", with, layoutChanged = false)).isTrue()
    }

    @Test
    fun `un changement de porteur se resout des que la liste a refait sa mise en page`() {
        val rows = listOf(frame("b", -60f, 60f), frame("a", -110f))
        assertThat(ThreadSettle.resolves(null, rows, layoutChanged = false)).isFalse()
        assertThat(ThreadSettle.resolves(null, rows, layoutChanged = true)).isTrue()
    }

    @Test
    fun `le haut d'une rangee se lit depuis le bas dans un fil renverse`() {
        assertThat(ThreadSettle.rowTop(offset = 0, size = 40, reverseLayout = true)).isEqualTo(-40f)
        assertThat(ThreadSettle.rowTop(offset = 40, size = 60, reverseLayout = true)).isEqualTo(-100f)
        assertThat(ThreadSettle.rowTop(offset = 40, size = 60, reverseLayout = false)).isEqualTo(40f)
    }

    @Test
    fun `le message part du bord bas du fil et ses voisines repartent de leur ancienne place`() {
        val plan = ThreadSettle.plan(
            before = listOf(frame("a", -50f), frame("z", -100f)),
            after = listOf(frame("b", -60f, 60f), frame("a", -110f), frame("z", -160f)),
            arrival = "b",
            viewportHeight = 800f,
            composerBand = 70f,
            reduceMotion = false,
        )
        assertThat(plan.translation("b", 0f)).isEqualTo(130f)
        assertThat(plan.translation("a", 0f)).isEqualTo(60f)
        assertThat(plan.translation("z", 0f)).isEqualTo(60f)
        listOf("b", "a", "z").forEach { assertThat(plan.translation(it, 1f)).isWithin(0.01f).of(0f) }
    }

    @Test
    fun `la course du message est bornee a une demi-fenetre`() {
        val plan = ThreadSettle.plan(
            before = emptyList(),
            after = listOf(frame("b", -700f, 700f)),
            arrival = "b",
            viewportHeight = 800f,
            composerBand = 70f,
            reduceMotion = false,
        )
        assertThat(plan.translation("b", 0f)).isEqualTo(400f)
    }

    @Test
    fun `l'escorte d'une voisine ne depasse jamais la fenetre`() {
        val plan = ThreadSettle.plan(
            before = listOf(frame("a", -50f)),
            after = listOf(frame("b", -2_000f, 2_000f), frame("a", -2_050f)),
            arrival = "b",
            viewportHeight = 800f,
            composerBand = 0f,
            reduceMotion = false,
        )
        assertThat(plan.translation("a", 0f)).isEqualTo(800f)
    }

    @Test
    fun `le message se revele sur les 40 premiers pour cent et ses voisines restent pleines`() {
        val plan = ThreadSettle.plan(
            before = listOf(frame("a", -50f)),
            after = listOf(frame("b", -60f, 60f), frame("a", -110f)),
            arrival = "b",
            viewportHeight = 800f,
            composerBand = 0f,
            reduceMotion = false,
        )
        assertThat(plan.alpha("b", 0f)).isEqualTo(0f)
        assertThat(plan.alpha("b", 0.2f)).isWithin(0.001f).of(0.5f)
        assertThat(plan.alpha("b", 0.4f)).isWithin(0.001f).of(1f)
        assertThat(plan.alpha("a", 0f)).isEqualTo(1f)
    }

    @Test
    fun `la pose suit la courbe sans rebond`() {
        val plan = ThreadSettle.plan(
            before = listOf(frame("a", -50f)),
            after = listOf(frame("b", -100f, 100f), frame("a", -150f)),
            arrival = "b",
            viewportHeight = 800f,
            composerBand = 0f,
            reduceMotion = false,
        )
        val course = (0..20).map { plan.translation("a", it / 20f) }
        course.forEach { assertThat(it).isAtLeast(-0.01f) }
        course.zipWithNext().forEach { (x, y) -> assertThat(y).isAtMost(x + 0.01f) }
        assertThat(plan.translation("a", 0.5f)).isWithin(1f).of(100f * (1f - ThreadSettleCurve.eased(0.5f)))
    }

    @Test
    fun `un message arrive hors de la fenetre ne deplace rien`() {
        val plan = ThreadSettle.plan(
            before = listOf(frame("a", -50f)),
            after = listOf(frame("a", -50f)),
            arrival = "b",
            viewportHeight = 800f,
            composerBand = 70f,
            reduceMotion = false,
        )
        assertThat(plan.translation("a", 0f)).isEqualTo(0f)
        assertThat(plan.translation("b", 0f)).isEqualTo(0f)
    }

    @Test
    fun `les drapeaux passent sous le dernier message - lui seul glisse et l'ancien porteur ne bouge pas`() {
        val plan = ThreadSettle.plan(
            before = listOf(frame("b", -40f, 40f), frame("a", -100f, 60f)),
            after = listOf(frame("b", -60f, 60f), frame("a", -100f, 40f)),
            arrival = null,
            viewportHeight = 800f,
            composerBand = 70f,
            reduceMotion = false,
        )
        assertThat(plan.translation("b", 0f)).isEqualTo(20f)
        assertThat(plan.translation("a", 0f)).isEqualTo(0f)
        assertThat(plan.alpha("b", 0f)).isEqualTo(1f)
    }

    @Test
    fun `une rangee qui se resserre descend depuis son ancienne place`() {
        val plan = ThreadSettle.plan(
            before = listOf(frame("b", -40f, 40f), frame("a", -100f, 60f), frame("z", -150f)),
            after = listOf(frame("b", -40f, 40f), frame("a", -80f, 40f), frame("z", -130f)),
            arrival = null,
            viewportHeight = 800f,
            composerBand = 0f,
            reduceMotion = false,
        )
        assertThat(plan.translation("a", 0f)).isEqualTo(-20f)
        assertThat(plan.translation("z", 0f)).isEqualTo(-20f)
        assertThat(plan.translation("b", 0f)).isEqualTo(0f)
    }

    @Test
    fun `une rangee qui entre dans la fenetre suit sa voisine la plus proche`() {
        val plan = ThreadSettle.plan(
            before = listOf(frame("b", -40f, 40f), frame("a", -100f, 60f)),
            after = listOf(frame("b", -40f, 40f), frame("a", -80f, 40f), frame("y", -130f)),
            arrival = null,
            viewportHeight = 800f,
            composerBand = 0f,
            reduceMotion = false,
        )
        assertThat(plan.translation("y", 0f)).isEqualTo(-20f)
    }

    @Test
    fun `ce qu'une rangee a parcouru tient ses anciens drapeaux sur place`() {
        val plan = ThreadSettle.plan(
            before = listOf(frame("a", -100f, 60f)),
            after = listOf(frame("a", -80f, 40f)),
            arrival = null,
            viewportHeight = 800f,
            composerBand = 0f,
            reduceMotion = false,
        )
        listOf(0f, 0.1f, 0.3f, 1f).forEach { f ->
            assertThat(plan.translation("a", f) + plan.traveled("a", f)).isWithin(0.001f).of(-20f)
        }
        assertThat(plan.traveled("a", 0f)).isWithin(0.001f).of(0f)
    }

    @Test
    fun `sous animations reduites rien ne se deplace et le message se fond`() {
        val plan = ThreadSettle.plan(
            before = listOf(frame("a", -50f)),
            after = listOf(frame("b", -60f, 60f), frame("a", -110f)),
            arrival = "b",
            viewportHeight = 800f,
            composerBand = 70f,
            reduceMotion = true,
        )
        listOf(0f, 0.3f, 1f).forEach { f ->
            assertThat(plan.translation("b", f)).isEqualTo(0f)
            assertThat(plan.translation("a", f)).isEqualTo(0f)
            assertThat(plan.traveled("a", f)).isEqualTo(0f)
        }
        assertThat(plan.alpha("b", 0f)).isEqualTo(0f)
        assertThat(plan.alpha("b", 0.5f)).isWithin(0.001f).of(0.5f)
        assertThat(plan.alpha("b", 1f)).isEqualTo(1f)
        assertThat(plan.alpha("a", 0f)).isEqualTo(1f)
    }

    @Test
    fun `des mesures degenerees rendent le repos`() {
        val plan = ThreadSettle.plan(
            before = listOf(frame("a", Float.NaN)),
            after = listOf(frame("b", -60f, Float.NaN), frame("a", -110f)),
            arrival = "b",
            viewportHeight = Float.NaN,
            composerBand = Float.NaN,
            reduceMotion = false,
        )
        assertThat(plan.translation("b", 0f)).isEqualTo(0f)
        assertThat(plan.translation("a", 0f)).isEqualTo(0f)
    }

    @Test
    fun `le repos ne deplace ni ne voile aucune rangee`() {
        assertThat(ThreadSettlePlan.REST.translation("a", 0f)).isEqualTo(0f)
        assertThat(ThreadSettlePlan.REST.alpha("a", 0f)).isEqualTo(1f)
        assertThat(ThreadSettlePlan.REST.traveled("a", 0.5f)).isEqualTo(0f)
    }
}
