package me.meeshy.sdk.model.syncpill

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #25340 — l'acte du Jeu passe dans la pastille, en famille GAME, le temps de se lire. */
class GameActPillAnnouncementsTest {

    @Test
    fun `an advance becomes one game entry, replaced by the next, gone after its time`() {
        val first = GameActPillAnnouncements().announce("a1", "Acte II · 3 sur 5", nowMs = 1_000)
        val second = first.announce("a2", "Acte II · 4 sur 5", nowMs = 2_000)

        assertThat(first.entries().single().category).isEqualTo(SyncPillCategory.GAME)
        assertThat(second.entries().map { it.literalLabel }).containsExactly("Acte II · 4 sur 5")
        assertThat(second.expire(2_000 + GameActPillAnnouncements.VISIBLE_MS).entries()).isEmpty()
    }

    @Test
    fun `an advance already shown is never replayed`() {
        val shown = GameActPillAnnouncements().announce("a1", "Acte I · 1 sur 3", nowMs = 0).expire(GameActPillAnnouncements.VISIBLE_MS)

        assertThat(shown.announce("a1", "Acte I · 1 sur 3", nowMs = 10).entries()).isEmpty()
    }
}
