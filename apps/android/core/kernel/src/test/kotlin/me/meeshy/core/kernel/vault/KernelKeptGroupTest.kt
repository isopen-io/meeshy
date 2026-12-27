package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.kept.KernelKeptLink
import me.meeshy.core.kernel.screen.KernelHomeChip
import org.junit.Test

/** #26081 — les messages gardés se rangent par conversation d'origine, miroir de `KernelKeptGroup` d'iOS. */
class KernelKeptGroupTest {
    private fun entry(id: String, conversation: String?, title: String? = null): KernelKeptEntry {
        val summary = conversation?.let { KernelKeptSummary.Message("Awa", null, "text", id, 0, it, title) } ?: KernelKeptSummary.Newer
        return KernelKeptEntry(id, null, summary, "c-$id")
    }

    @Test
    fun `la conversation gardee le plus recemment d'abord, sous son dernier nom, le reste a la fin`() {
        val groups = KernelKeptGroup.arrange(
            listOf(entry("1", null), entry("2", "b"), entry("3", "a", "Randonnée"), entry("4", "b", "Famille"), entry("5", "b", "Ancien nom")),
        )

        assertThat(groups.map { it.conversationId }).containsExactly("b", "a", null).inOrder()
        assertThat(groups.map { group -> group.entries.map { it.id } }).containsExactly(listOf("2", "4", "5"), listOf("3"), listOf("1")).inOrder()
        assertThat(groups.map { it.title }).containsExactly("Famille", "Randonnée", null).inOrder()
        assertThat(KernelKeptGroup.arrange(emptyList())).isEmpty()
    }

    @Test
    fun `un message, une version plus recente et un element illisible se montrent dans Conversations`() {
        listOf(entry("1", "a").summary, KernelKeptSummary.Newer, KernelKeptSummary.Unreadable).forEach {
            assertThat(KernelHomeChip.holding(it)).isEqualTo(KernelHomeChip.CONVERSATIONS)
        }
        val post = KernelKeptSummary.Link(KernelKeptLink(KernelKeptLink.Post("p", "REEL"), "2026-12-23T10:00:00.000Z"))
        assertThat(KernelHomeChip.holding(post)).isEqualTo(KernelHomeChip.PUBLICATIONS)
    }
}
