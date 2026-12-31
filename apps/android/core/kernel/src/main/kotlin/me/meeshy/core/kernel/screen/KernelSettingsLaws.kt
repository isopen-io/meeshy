package me.meeshy.core.kernel.screen

import java.time.LocalDate
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelSeparateFolder

/**
 * Les pages des réglages du Kernel ouvert (N12, N13), miroir des feuilles de `KernelSettingsView` (iOS). La destruction
 * (N14) n'en est pas une : l'écran racine l'héberge au-dessus de toute phase, pour qu'elle survive à la fermeture du
 * coffre qu'elle provoque (relecture de la PR #24478).
 */
public sealed interface KernelSettingsPage {
    /** N12 — changer le code, code propre par dossier, journal, détruire. */
    public data object Main : KernelSettingsPage
    public data object ChangeCode : KernelSettingsPage
    public data class OwnCode(val category: KernelCategory) : KernelSettingsPage
    /** Le code propre d'un genre gardé (#26896). */
    public data class KeptCode(val folder: KernelSeparateFolder) : KernelSettingsPage
    /** Son dossier est refermé : son code se demande avant de le retirer. Revenir y renonce. */
    public data class CategoryCodeRemoval(val category: KernelCategory) : KernelSettingsPage
    public data class KeptCodeRemoval(val folder: KernelSeparateFolder) : KernelSettingsPage
    /** N13 — le journal des tentatives. */
    public data object Journal : KernelSettingsPage
    /** La présentation revue (#23872) : elle se tourne et se referme, elle ne crée rien. */
    public data object Intro : KernelSettingsPage
}

/** Ce que l'interrupteur « code propre » d'un dossier déclenche. */
public sealed interface KernelOwnCodeToggle {
    public data class AskCode(val category: KernelCategory) : KernelOwnCodeToggle
    /** Le dossier est fermé : son code d'abord, ou celui du Kernel (#26902). */
    public data class AskItsCode(val category: KernelCategory) : KernelOwnCodeToggle
    public data class Remove(val category: KernelCategory) : KernelOwnCodeToggle
}

public object KernelSettingsLaw {

    /** Le retour système : une sous-page revient aux réglages ; les réglages se referment (`null`) sur l'accueil. */
    public fun back(page: KernelSettingsPage): KernelSettingsPage? = if (page == KernelSettingsPage.Main) null else KernelSettingsPage.Main

    /** Le sens de la transition : on s'enfonce quand le retour depuis [to] ramènerait à [from], on remonte sinon. */
    public fun deepens(from: KernelSettingsPage, to: KernelSettingsPage): Boolean = back(to) == from

    /** Activer le code propre d'un dossier demande ce code ; le retirer d'un dossier ouvert part tout de suite. */
    public fun ownCodeToggled(category: KernelCategory, enabled: Boolean, isReadable: Boolean = true): KernelOwnCodeToggle = when {
        enabled -> KernelOwnCodeToggle.AskCode(category)
        isReadable -> KernelOwnCodeToggle.Remove(category)
        else -> KernelOwnCodeToggle.AskItsCode(category)
    }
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
