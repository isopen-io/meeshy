package me.meeshy.core.kernel.screen

import java.time.LocalDate
import me.meeshy.core.kernel.service.KernelAttemptRow
import me.meeshy.core.kernel.service.KernelCategory

/** Les pages des réglages du Kernel ouvert (N12 à N14), miroir des feuilles de `KernelSettingsView` (iOS). */
public sealed interface KernelSettingsPage {
    /** N12 — changer le code, code propre par dossier, journal, détruire. */
    public data object Main : KernelSettingsPage
    public data object ChangeCode : KernelSettingsPage
    public data class OwnCode(val category: KernelCategory) : KernelSettingsPage
    /** N13 — le journal des tentatives. */
    public data object Journal : KernelSettingsPage
    /** N14 — la destruction volontaire. */
    public data object Destroy : KernelSettingsPage
}

/** Ce que l'interrupteur « code propre » d'un dossier déclenche. */
public sealed interface KernelOwnCodeToggle {
    public data class AskCode(val category: KernelCategory) : KernelOwnCodeToggle
    public data class Remove(val category: KernelCategory) : KernelOwnCodeToggle
}

public object KernelSettingsLaw {

    /** Le retour système : une sous-page revient aux réglages ; les réglages se referment (`null`) sur l'accueil. */
    public fun back(page: KernelSettingsPage): KernelSettingsPage? = if (page == KernelSettingsPage.Main) null else KernelSettingsPage.Main

    /** Activer le code propre d'un dossier demande ce code ; le retirer part tout de suite. */
    public fun ownCodeToggled(category: KernelCategory, enabled: Boolean): KernelOwnCodeToggle =
        if (enabled) KernelOwnCodeToggle.AskCode(category) else KernelOwnCodeToggle.Remove(category)

    /** N13 — sous la date : le lieu, l'IP partielle, l'appareil, dans cet ordre et sans les absents. */
    public fun attemptDetail(row: KernelAttemptRow): String =
        listOfNotNull(row.location, row.ip, row.device).filter { it.isNotBlank() }.joinToString(" · ")
}

/**
 * La saisie d'un nouveau code telle que l'écran la montre (N1, N9, N12) : le flux de [KernelNewCodeFlow], l'étape
 * montrée (saisie ou confirmation) et le dernier refus. La création et les réglages partagent cette loi ; seul un
 * second envoi identique rend le code ([Next.saved]).
 */
public data class KernelNewCodeEntry(
    val flow: KernelNewCodeFlow = KernelNewCodeFlow(),
    val confirming: Boolean = false,
    val rejection: KernelCodeRejection? = null,
    val rejections: Int = 0,
) {
    public data class Next(val entry: KernelNewCodeEntry, val saved: String?) {
        override fun toString(): String = "Next($entry, saved=${saved != null})"
    }

    public fun receive(code: String, today: LocalDate = LocalDate.now()): Next {
        val received = flow.receive(code, today)
        return when (val step = received.step) {
            KernelNewCodeFlow.Step.Confirm -> Next(copy(flow = received.flow, confirming = true, rejection = null), null)
            is KernelNewCodeFlow.Step.Rejected -> Next(
                copy(
                    flow = received.flow,
                    confirming = confirming && step.reason != KernelCodeRejection.MISMATCH,
                    rejection = step.reason,
                    rejections = rejections + 1,
                ),
                null,
            )
            is KernelNewCodeFlow.Step.Save -> Next(copy(flow = received.flow, confirming = false, rejection = null), step.code)
        }
    }

    override fun toString(): String = "KernelNewCodeEntry(confirming=$confirming, rejection=$rejection, rejections=$rejections)"
}
