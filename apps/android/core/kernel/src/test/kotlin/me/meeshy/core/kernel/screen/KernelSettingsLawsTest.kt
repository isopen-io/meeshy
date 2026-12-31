package me.meeshy.core.kernel.screen

import com.google.common.truth.Truth.assertThat
import java.time.LocalDate
import me.meeshy.core.kernel.service.KernelAttemptRow
import me.meeshy.core.kernel.service.KernelCategory
import org.junit.Test

/** N12 à N14 sur Android (miroir de `KernelSettingsView` d'iOS) : où mène chaque rangée, ce que le retour défait. */
class KernelSettingsLawsTest {

    private val today = LocalDate.of(2026, 12, 18)

    @Test
    fun `le retour systeme ramene d'une sous-page aux reglages, puis referme les reglages`() {
        assertThat(KernelSettingsLaw.back(KernelSettingsPage.ChangeCode)).isEqualTo(KernelSettingsPage.Main)
        assertThat(KernelSettingsLaw.back(KernelSettingsPage.OwnCode(KernelCategory.VIDEO))).isEqualTo(KernelSettingsPage.Main)
        assertThat(KernelSettingsLaw.back(KernelSettingsPage.Journal)).isEqualTo(KernelSettingsPage.Main)
        assertThat(KernelSettingsLaw.back(KernelSettingsPage.Intro)).isEqualTo(KernelSettingsPage.Main)
        assertThat(KernelSettingsLaw.back(KernelSettingsPage.Main)).isNull()
    }

    @Test
    fun `une page s'enfonce quand on y entre depuis les reglages, et remonte quand le retour y ramene`() {
        assertThat(KernelSettingsLaw.deepens(from = KernelSettingsPage.Main, to = KernelSettingsPage.Journal)).isTrue()
        assertThat(KernelSettingsLaw.deepens(from = KernelSettingsPage.Main, to = KernelSettingsPage.OwnCode(KernelCategory.IMAGE))).isTrue()
        assertThat(KernelSettingsLaw.deepens(from = KernelSettingsPage.ChangeCode, to = KernelSettingsPage.Main)).isFalse()
        assertThat(KernelSettingsLaw.deepens(from = KernelSettingsPage.Journal, to = KernelSettingsPage.Main)).isFalse()
    }

    @Test
    fun `activer le code propre d'un dossier demande son code, le retirer d'un dossier ouvert part tout de suite`() {
        assertThat(KernelSettingsLaw.ownCodeToggled(KernelCategory.AUDIO, enabled = true))
            .isEqualTo(KernelOwnCodeToggle.AskCode(KernelCategory.AUDIO))
        assertThat(KernelSettingsLaw.ownCodeToggled(KernelCategory.AUDIO, enabled = false))
            .isEqualTo(KernelOwnCodeToggle.Remove(KernelCategory.AUDIO))
        assertThat(KernelSettingsLaw.ownCodeToggled(KernelCategory.AUDIO, enabled = false, isReadable = false))
            .isEqualTo(KernelOwnCodeToggle.AskItsCode(KernelCategory.AUDIO))
    }

    @Test
    fun `la ligne d'une tentative dit le lieu, l'IP partielle puis l'appareil, sans les absents`() {
        val full = KernelAttemptRow(kind = "unlock", success = false, at = "2026-12-13T10:00:00.000Z", device = "Pixel 9", location = "Lyon, FR", ip = "81.2.x.x")
        val bare = KernelAttemptRow(kind = "unlock", success = true, at = "2026-12-13T10:00:00.000Z", device = " ", location = null, ip = "81.2.x.x")

        assertThat(KernelJournalLaw.place(full)).isEqualTo("Lyon, FR · 81.2.x.x · Pixel 9")
        assertThat(KernelJournalLaw.place(bare)).isEqualTo("81.2.x.x")
    }

    @Test
    fun `un nouveau code se saisit puis se confirme, et seul le second envoi rend le code`() {
        val first = KernelNewCodeEntry().receive("975318", today)
        assertThat(first.saved).isNull()
        assertThat(first.entry.confirming).isTrue()
        assertThat(first.entry.rejection).isNull()

        val second = first.entry.receive("975318", today)
        assertThat(second.saved).isEqualTo("975318")
        assertThat(second.entry.confirming).isFalse()
    }

    @Test
    fun `un code trivial est refuse et compte un refus, sans quitter l'etape`() {
        val rejected = KernelNewCodeEntry().receive("123456", today)

        assertThat(rejected.saved).isNull()
        assertThat(rejected.entry.rejection).isEqualTo(KernelCodeRejection.SEQUENCE)
        assertThat(rejected.entry.rejections).isEqualTo(1)
        assertThat(rejected.entry.confirming).isFalse()

        val confirming = KernelNewCodeEntry().receive("975318", today).entry
        val shortWhileConfirming = confirming.receive("12", today)
        assertThat(shortWhileConfirming.entry.confirming).isTrue()
        assertThat(shortWhileConfirming.entry.rejection).isEqualTo(KernelCodeRejection.TOO_SHORT)
    }

    @Test
    fun `une date de naissance est refusee a la creation comme au changement de code`() {
        assertThat(KernelNewCodeEntry().receive("14071992", today).entry.rejection).isEqualTo(KernelCodeRejection.DATE)
        assertThat(KernelNewCodeEntry().receive("140792", today).entry.rejection).isEqualTo(KernelCodeRejection.DATE)
    }

    @Test
    fun `deux codes differents reprennent depuis le debut`() {
        val confirming = KernelNewCodeEntry().receive("975318", today).entry

        val mismatch = confirming.receive("975319", today)

        assertThat(mismatch.saved).isNull()
        assertThat(mismatch.entry.rejection).isEqualTo(KernelCodeRejection.MISMATCH)
        assertThat(mismatch.entry.confirming).isFalse()
        assertThat(mismatch.entry.receive("975319", today).saved).isNull()
    }

    @Test
    fun `la saisie ne dit jamais le code dans un journal`() {
        val confirming = KernelNewCodeEntry().receive("975318", today).entry

        assertThat(confirming.toString()).doesNotContain("975318")
    }
}
