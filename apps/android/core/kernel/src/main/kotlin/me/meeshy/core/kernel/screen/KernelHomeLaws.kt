package me.meeshy.core.kernel.screen

import java.util.Locale
import me.meeshy.core.kernel.kept.KernelKeptLink
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelKeptSummary
import me.meeshy.core.kernel.vault.KernelPhase

/**
 * K2 (#22450, refait par #23820) : les puces du Kernel ouvert FILTRENT un seul contenu — « Récents » (photos et
 * vidéos), les liens gardés (#26059), puis un type par dossier —, et « Réglages », épinglée hors du défilement, ouvre les réglages.
 */
public enum class KernelHomeChip(public val folder: KernelCategory?) {
    RECENTS(null),
    PUBLICATIONS(null),
    COMMUNITIES(null),
    IMAGES(KernelCategory.IMAGE),
    VIDEOS(KernelCategory.VIDEO),
    DOCUMENTS(KernelCategory.DOCUMENT),
    MUSIC(KernelCategory.AUDIO),
    SETTINGS(null);

    /** Une puce qui change ce que l'accueil montre ; « Réglages » ouvre une feuille. */
    public val filters: Boolean get() = this != SETTINGS

    /** Photos et vidéos en grille ; documents et musique en liste. */
    public val showsGrid: Boolean get() = this == RECENTS || this == IMAGES || this == VIDEOS

    /** Des cartes relues en direct, pas des fichiers. */
    public val showsLinks: Boolean get() = this == PUBLICATIONS || this == COMMUNITIES

    public companion object {
        public val scrolling: List<KernelHomeChip> = listOf(RECENTS, PUBLICATIONS, COMMUNITIES, IMAGES, VIDEOS, DOCUMENTS, MUSIC)

        /** Une passerelle qui ne garde pas de lien n'a pas leurs puces. */
        public fun scrolling(servesKept: Boolean): List<KernelHomeChip> = scrolling.filter { servesKept || !it.showsLinks }

        /** La puce où une ligne du dossier gardé se range ; `null` : aucune ne la montre encore. */
        public fun holding(summary: KernelKeptSummary): KernelHomeChip? = when ((summary as? KernelKeptSummary.Link)?.link?.target) {
            is KernelKeptLink.Post -> PUBLICATIONS
            is KernelKeptLink.Community -> COMMUNITIES
            null -> null
        }

        /** Hors du défilement, au bout de la rangée : ce qui ouvre une feuille plutôt qu'un contenu. */
        public val pinned: List<KernelHomeChip> = listOf(SETTINGS)
        public val HOME: KernelHomeChip = RECENTS
    }
}

/** Toucher un élément (#23117, #23821) : gérer ouvre la visionneuse ; choisir le montre avant de l'envoyer ; en sélection, un toucher coche. */
public enum class KernelEntryTouch {
    VIEW, PREVIEW_TO_SEND, TOGGLE;

    public companion object {
        public fun resolve(picking: Boolean, selecting: Boolean): KernelEntryTouch = when {
            selecting -> TOGGLE
            picking -> PREVIEW_TO_SEND
            else -> VIEW
        }
    }
}

/** La durée posée sur la vignette d'une vidéo : `0:12`, `1:02`, `1:02:03`. */
public object KernelDuration {
    public fun label(durationMs: Long): String {
        val total = maxOf(durationMs, 0) / 1000
        val hours = total / 3600
        val minutes = total % 3600 / 60
        val seconds = total % 60
        return if (hours > 0) String.format(Locale.ROOT, "%d:%02d:%02d", hours, minutes, seconds) else String.format(Locale.ROOT, "%d:%02d", minutes, seconds)
    }
}

public object KernelRootLaw {
    /** L'assistant N0 → N2d : un Kernel à créer, ou une création en cours. */
    public fun showsSetup(phase: KernelPhase, settingUp: Boolean): Boolean = settingUp || phase == KernelPhase.Intro
}

/**
 * Le retour système dans My Kernel (#23917) : il défait d'abord ce qui est posé par-dessus le coffre, un niveau à la
 * fois, dans cet ordre. [CLOSE] seul referme le Kernel : l'écran n'intercepte alors rien.
 */
public enum class KernelBack {
    CANCEL_DESTROY, END_SELECTION, LEAVE_FOLDER, LEAVE_ASSISTANT, CLOSE;

    public companion object {
        public fun resolve(
            confirmingDestroy: Boolean = false,
            selecting: Boolean = false,
            shown: KernelHomeChip = KernelHomeChip.HOME,
            recreating: Boolean = false,
        ): KernelBack = when {
            confirmingDestroy -> CANCEL_DESTROY
            selecting -> END_SELECTION
            shown != KernelHomeChip.HOME -> LEAVE_FOLDER
            recreating -> LEAVE_ASSISTANT
            else -> CLOSE
        }
    }
}
