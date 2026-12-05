package me.meeshy.sdk.model.conversationlist

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.accessibility.TapTargetGeometry
import org.junit.Test

class ConversationHeaderMetricsTest {

    @Test
    fun `l'action principale garde 44 dp, les secondaires s'allegent a 36 dp`() {
        assertThat(ConversationHeaderMetrics.diameterDp(ConversationHeaderAction.NEW_CONVERSATION)).isEqualTo(44f)
        ConversationHeaderAction.entries.filterNot { it.isPrimary }.forEach {
            assertThat(ConversationHeaderMetrics.diameterDp(it)).isEqualTo(36f)
        }
    }

    @Test
    fun `seules les secondaires portent la marge qui ecarte leurs cibles`() {
        assertThat(ConversationHeaderMetrics.marginDp(ConversationHeaderAction.NEW_CONVERSATION)).isEqualTo(0f)
        assertThat(ConversationHeaderMetrics.marginDp(ConversationHeaderAction.FRIENDS)).isEqualTo(2f)
    }

    @Test
    fun `deux disques secondaires voisins sont espaces d'au moins 48 dp de centre a centre`() {
        val a = ConversationHeaderAction.FRIENDS_MAP
        val b = ConversationHeaderAction.FRIENDS

        assertThat(ConversationHeaderMetrics.pitchDp(a, b)).isAtLeast(TapTargetGeometry.MIN_DP)
    }

    @Test
    fun `aucune paire de voisins de l'en-tete ne chevauche ses zones de toucher`() {
        val actions = conversationHeaderActions(canUnlockAll = true, hasMasterPin = true)

        actions.zipWithNext().forEach { (a, b) ->
            assertThat(ConversationHeaderMetrics.neighboursOverlap(a, b)).isFalse()
        }
    }
}
