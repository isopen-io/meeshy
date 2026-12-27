package me.meeshy.core.kernel.screen

import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.service.KernelAttemptRow
import org.junit.Test

/** #21623 — chaque ligne du journal nomme son événement, dit son issue et montre un appareil lisible (miroir de `KernelJournalTests`). */
class KernelJournalLawsTest {

    private val served = listOf(
        "KERNEL_CREATED", "KERNEL_UNLOCKED", "KERNEL_UNLOCK_FAILED", "KERNEL_UNLOCK_INTERRUPTED", "KERNEL_INTERRUPTED_NOTICE", "KERNEL_LOCKED",
        "KERNEL_CODE_CHANGED", "KERNEL_CATEGORY_CODE_CHANGED", "KERNEL_DEPOSIT_SETTING_CHANGED", "KERNEL_DESTROY_PASSWORD_BLOCKED",
        "KERNEL_DESTROYED", "KERNEL_DESTROYED_BY_OWNER",
    )

    private fun outcome(kind: String?, success: Boolean) =
        KernelJournalLaw.outcome(KernelAttemptRow(kind = kind, success = success, at = "2026-12-25T10:00:00.000Z"))

    @Test
    fun `chaque type que la passerelle ecrit a son evenement`() {
        val events = served.map { KernelJournalEvent.of(it) }

        assertThat(events).doesNotContain(KernelJournalEvent.UNKNOWN)
        assertThat(events.toSet()).hasSize(served.size)
    }

    @Test
    fun `l'issue se dit, sauf la ou rien n'a reussi ni echoue`() {
        assertThat(outcome("KERNEL_UNLOCKED", success = true)).isEqualTo(KernelJournalOutcome.SUCCEEDED)
        assertThat(outcome("KERNEL_UNLOCK_FAILED", success = false)).isEqualTo(KernelJournalOutcome.FAILED)
        assertThat(outcome("KERNEL_DEPOSIT_SETTING_CHANGED", success = true)).isEqualTo(KernelJournalOutcome.SUCCEEDED)
        val neither = listOf("KERNEL_LOCKED", "KERNEL_DESTROYED", "KERNEL_DESTROYED_BY_OWNER", "KERNEL_UNLOCK_INTERRUPTED", "KERNEL_INTERRUPTED_NOTICE")
        assertThat(neither.flatMap { listOfNotNull(outcome(it, success = false), outcome(it, success = true)) }).isEmpty()
    }

    @Test
    fun `un type inconnu est neutre, un type absent garde l'issue`() {
        assertThat(KernelJournalEvent.of("KERNEL_AUTRE")).isEqualTo(KernelJournalEvent.UNKNOWN)
        assertThat(outcome("KERNEL_AUTRE", success = true)).isNull()
        assertThat(KernelJournalEvent.of(null)).isNull()
        assertThat(outcome(null, success = false)).isEqualTo(KernelJournalOutcome.FAILED)
    }

    /** #24492 — la passerelle sert le modèle, le système et l'app : rien n'en est retiré, comme sur iPhone. */
    @Test
    fun `l'appareil servi se montre en entier`() {
        val labels = listOf(
            "iPhone 14 Pro · iOS 18.2 · Meeshy 3.4", "iPhone15,2 · iOS 18.2", "Pixel 8 · Android 15 · Meeshy 3.4",
            "Apple Macintosh · Mac OS 10.15.7 · Chrome 130.0", "Windows 10",
        )

        assertThat(labels.map(KernelJournalLaw::device)).isEqualTo(labels)
        val row = KernelAttemptRow(kind = "KERNEL_UNLOCKED", success = true, at = "2026-12-25T10:00:00.000Z", device = labels.first(), location = "Douala")
        assertThat(KernelJournalLaw.place(row)).isEqualTo("Douala · iPhone 14 Pro · iOS 18.2 · Meeshy 3.4")
    }

    @Test
    fun `l'agent brut d'une ligne d'avant se reduit, et l'illisible se montre tel quel`() {
        val labels = mapOf(
            "Meeshy/842 CFNetwork/3826.500 Darwin/25.1.0" to "Meeshy · iOS",
            "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/604.1" to "Safari · iPhone",
            "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36" to "Chrome · Android",
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 Edg/130.0" to "Edge · Mac",
            "okhttp/4.12.0" to "Android",
            "inconnu" to "inconnu",
        )

        assertThat(labels.keys.associateWith { KernelJournalLaw.device(it) }).isEqualTo(labels)
    }
}
