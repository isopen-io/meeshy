package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import org.junit.Test

/** Le sablier de l'en-tête replié (#26334) : à côté du retour s'il y tient, dessous sinon, et rien d'autre ne bouge. */
class ChatHeaderRowPlanTest {

    /** Une rangée de 320 : retour 40, appel et recherche 88, avatar 44, écarts de 8. Il y reste 124. */
    private fun plan(lifetime: Int?, width: Int = 320) =
        ChatHeaderRowPlan.of(width = width, gap = 8, back = 40, actions = 88, avatar = 44, lifetime = lifetime)

    @Test
    fun `without a lifetime the free zone takes all that is left`() {
        assertThat(plan(lifetime = null)).isEqualTo(ChatHeaderRowPlan(lifetimeBeside = false, freeWidth = 124))
    }

    @Test
    fun `a pill that fits stands beside the back button and takes its room from the free zone alone`() {
        assertThat(plan(lifetime = 56)).isEqualTo(ChatHeaderRowPlan(lifetimeBeside = true, freeWidth = 60))
        assertThat(plan(lifetime = 116)).isEqualTo(ChatHeaderRowPlan(lifetimeBeside = true, freeWidth = 0))
    }

    @Test
    fun `one pixel short, the pill goes below and the row keeps its free zone`() {
        assertThat(plan(lifetime = 117)).isEqualTo(ChatHeaderRowPlan(lifetimeBeside = false, freeWidth = 124))
    }

    @Test
    fun `a row already too full leaves no free zone and sends the pill below`() {
        assertThat(plan(lifetime = 56, width = 190)).isEqualTo(ChatHeaderRowPlan(lifetimeBeside = false, freeWidth = 0))
    }

    @Test
    fun `the pill never pushes the avatar further than the row without it`() {
        (196..420).forEach { width ->
            (20..140).forEach { lifetime ->
                val plan = plan(lifetime, width)
                val line = 40 + 88 + 44 + 3 * 8 + plan.freeWidth + if (plan.lifetimeBeside) lifetime + 8 else 0
                assertWithMessage("largeur $width, sablier $lifetime").that(line).isEqualTo(width)
            }
        }
    }
}
