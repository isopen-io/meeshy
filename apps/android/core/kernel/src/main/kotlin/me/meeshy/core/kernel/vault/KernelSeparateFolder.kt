package me.meeshy.core.kernel.vault

import me.meeshy.core.kernel.kept.KernelKeptLink
import me.meeshy.core.kernel.service.KernelStatus

/** Un genre gardé qui peut avoir son propre dossier et son propre code (#26896). [folder] : le nom que la passerelle lui donne. */
public enum class KernelSeparateFolder(public val folder: String) {
    MESSAGES("KEPT_MESSAGE"),
    PUBLICATIONS("KEPT_POST"),
    COMMUNITIES("KEPT_COMMUNITY"),
    ;

    /** Seul ce qui se lit a un genre : un élément illisible ou plus récent reste où il est. */
    public fun holds(summary: KernelKeptSummary): Boolean = when (summary) {
        is KernelKeptSummary.Message -> this == MESSAGES
        is KernelKeptSummary.Link -> when (summary.link.target) {
            is KernelKeptLink.Post -> this == PUBLICATIONS
            is KernelKeptLink.Community -> this == COMMUNITIES
        }
        KernelKeptSummary.Newer, KernelKeptSummary.Unreadable -> false
    }
}

/** Cette passerelle sait garder ce genre à part. */
public fun KernelStatus.separates(folder: KernelSeparateFolder): Boolean = supportedFolders?.contains(folder.folder) == true

public fun KernelStatus.separate(folder: KernelSeparateFolder): KernelStatus.Folder? = folders?.firstOrNull { it.folder == folder.folder }

/** Un mode que cette version ne connaît pas n'est pas un code propre. */
public fun KernelStatus.hasOwnCode(folder: KernelSeparateFolder): Boolean = separate(folder)?.mode == KernelStatus.Folder.OWN_CODE

/** Des éléments de ce dossier n'ont pas pu en sortir : son code reste. */
public class KernelApartNotEmptied : Exception("kernel separate folder not emptied")

/** Ce que « retirer le code » d'un genre gardé à part a donné. */
public sealed interface KernelOwnCodeRemoval {
    public data object Removed : KernelOwnCodeRemoval

    /** Le dossier est refermé : seul son code le rouvre, et sans lui rien ne se retire. */
    public data object NeedsItsCode : KernelOwnCodeRemoval
    public data class Refused(val problem: KernelProblem) : KernelOwnCodeRemoval
}

/** Les genres à part : ceux dont le code a été donné, et ce qui n'a pas pu revenir au dossier commun, qui se montre avec lui. */
public data class KernelApartState(
    val open: Map<KernelSeparateFolder, KernelKeptState> = emptyMap(),
    val stuck: List<KernelKeptEntry> = emptyList(),
) {
    public fun completing(common: KernelKeptState): KernelKeptState =
        if (stuck.isEmpty()) common else common.copy(entries = common.entries + stuck, held = common.held + stuck.map { it.id })
}
