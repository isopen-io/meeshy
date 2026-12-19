package me.meeshy.ui.component.kit

/** Pourquoi un toucher ne choisit pas : l'élément est déjà dans la zone de l'hôte, ou le plafond de l'hôte est atteint. */
public enum class MeeshyAddPanelRefusal { Committed, Full }

/**
 * **La sélection du panneau d'ajout (K56)**, cumulée entre onglets et entre sources (loi 4) : ce que la zone de l'hôte
 * tient déjà ([committed]), puis ce qu'on vient de choisir ([picked]), dans l'ordre du choix, jusqu'au plafond de l'hôte
 * ([cap], `null` sans plafond). Un élément porte le numéro de sa place dans la zone : la zone d'abord, puis la sélection en
 * cours, là où l'hôte la posera. Pendant iOS : `MeeshyAddPanelSelection`.
 */
public data class MeeshyAddPanelSelection<T>(
    val committed: List<T> = emptyList(),
    val picked: List<T> = emptyList(),
    val cap: Int? = null,
) {
    private val pending: List<T> get() = picked.filterNot { it in committed }

    /** Les éléments de la zone et ceux choisis, chacun une fois. */
    public val count: Int get() = committed.size + pending.size

    /** Ce qui reste avant le plafond ; `null` sans plafond. */
    public val remaining: Int? get() = cap?.let { maxOf(0, it - count) }

    public val isFull: Boolean get() = remaining == 0

    /** Le numéro d'un élément dans la zone ; `null` s'il n'est ni dans la zone, ni choisi. */
    public fun number(id: T): Int? {
        val committedRank = committed.indexOf(id)
        if (committedRank >= 0) return committedRank + 1
        val pendingRank = pending.indexOf(id)
        return if (pendingRank >= 0) committed.size + pendingRank + 1 else null
    }

    /** Toucher un élément : il se choisit, se retire, ou se refuse. Retirer passe avant le plafond : un panneau plein se vide. */
    public fun toggled(id: T): MeeshyAddPanelToggle<T> = when {
        id in committed -> MeeshyAddPanelToggle.Refused(MeeshyAddPanelRefusal.Committed)
        id in picked -> MeeshyAddPanelToggle.Unpicked(copy(picked = picked.filterNot { it == id }))
        isFull -> MeeshyAddPanelToggle.Refused(MeeshyAddPanelRefusal.Full)
        else -> copy(picked = picked + id).let { next -> MeeshyAddPanelToggle.Picked(next, next.number(id) ?: next.count) }
    }
}

/** Ce qu'un toucher a fait de la sélection. */
public sealed interface MeeshyAddPanelToggle<T> {
    /** La sélection suivante ; `null` quand le toucher est refusé (rien ne change). */
    public val selection: MeeshyAddPanelSelection<T>?

    /** Le numéro que l'élément vient de prendre ; `null` s'il n'a pas été choisi. */
    public val number: Int?

    public data class Picked<T>(override val selection: MeeshyAddPanelSelection<T>, override val number: Int) : MeeshyAddPanelToggle<T>

    public data class Unpicked<T>(override val selection: MeeshyAddPanelSelection<T>) : MeeshyAddPanelToggle<T> {
        override val number: Int? get() = null
    }

    public data class Refused<T>(val reason: MeeshyAddPanelRefusal) : MeeshyAddPanelToggle<T> {
        override val selection: MeeshyAddPanelSelection<T>? get() = null
        override val number: Int? get() = null
    }
}
