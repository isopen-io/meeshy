package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable

/**
 * Les deux cibles d'un glisser : la copie en haut, le retrait en bas. Aucune autre : une cible existe si et seulement si
 * l'hôte passe son rappel. Miroir de `MeeshyDragTarget` (iOS).
 */
public enum class MeeshyDragTarget {
    Duplicate,
    Remove,
}

/** Le retour haptique de l'ENTRÉE dans une cible. [None] quand l'hôte joue le sien. Miroir de `MeeshyDragTargetsHaptic` (iOS). */
public enum class MeeshyDragTargetsHaptic {
    Medium,
    None,
}

/**
 * Les quatre noms accessibles, traduits par l'hôte : le nom de chaque cible au repos, puis celui qu'elle prend quand le
 * doigt la survole. Obligatoires et non vides : le kit ne porte aucun texte. Miroir de `MeeshyDragTargetsLabels` (iOS).
 */
@Immutable
public data class MeeshyDragTargetsLabels(
    val duplicate: String,
    val duplicateHot: String,
    val remove: String,
    val removeHot: String,
) {
    init {
        require(listOf(duplicate, duplicateHot, remove, removeHot).none { it.isEmpty() }) {
            "MeeshyDragTargets : les quatre noms accessibles sont obligatoires et non vides"
        }
    }

    public fun name(target: MeeshyDragTarget, isHot: Boolean): String = when (target) {
        MeeshyDragTarget.Duplicate -> if (isHot) duplicateHot else duplicate
        MeeshyDragTarget.Remove -> if (isHot) removeHot else remove
    }
}
