package me.meeshy.ui.component.kit

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.vector.ImageVector

/**
 * Un onglet du panneau d'ajout : une puce du kit (K04) et le poids de sa page. Une page lourde ([defersMount]) attend sa
 * première visite, ou d'être la voisine d'un panneau posé ([MeeshyAddPanelRule.isMounted]). Pendant iOS :
 * `MeeshyAddPanelTab`.
 */
@Immutable
public data class MeeshyAddPanelTab<T>(
    val id: T,
    val title: String,
    val icon: ImageVector? = null,
    val accessibilityLabel: String? = null,
    val defersMount: Boolean = false,
) {
    public val chip: MeeshyChip<T> get() = MeeshyChip(id = id, title = title, icon = icon, accessibilityLabel = accessibilityLabel)
}

/**
 * Le verbe de l'hôte (« Poser (3) » en feuille, « Envoyer (2) » sous la barre, quand le panneau a pris la place du clavier) :
 * un titre déjà traduit et l'action. Pendant iOS : `MeeshyAddPanelVerb`.
 */
public class MeeshyAddPanelVerb(
    public val title: String,
    public val isEnabled: Boolean = true,
    public val perform: () -> Unit,
)

/**
 * Les filtres qu'un onglet pose en haut du panneau : des puces K04 qu'il tient. La sélection est la sienne, il l'applique
 * dans [onChange] ; une puce d'action (la caméra de la Galerie, G5) rappelle [onAction]. Pendant iOS :
 * `MeeshyAddPanelFilters`. [trailing] : le bouton de l'onglet au bout de la même rangée, à droite ; il suffit à la montrer.
 */
public class MeeshyAddPanelFilters(
    public val chips: List<MeeshyChip<String>>,
    public val selection: Set<String>,
    public val label: String,
    public val mode: MeeshyChipRowMode = MeeshyChipRowMode.Single,
    public val onChange: (next: Set<String>, tapped: String) -> Unit = { _, _ -> },
    public val onAction: (tapped: String) -> Unit = {},
    public val trailing: (@Composable () -> Unit)? = null,
)

/**
 * Les repères qu'un onglet donne à la poignée de défilement rapide : la liste, le repère que la liste montre ([current]), le
 * nom de la poignée pour TalkBack et le saut que l'onglet fait vers un repère ([onMark]). L'onglet fournit les repères ; la
 * poignée est celle du panneau (loi 1). Pendant iOS : `MeeshyAddPanelMarks`.
 */
public class MeeshyAddPanelMarks(
    public val marks: List<MeeshyAddPanelMark>,
    public val current: String?,
    public val label: String,
    public val onMark: (MeeshyAddPanelMark) -> Unit,
) {
    /** Le rang du repère que la liste montre ; `null` s'il n'en montre aucun servi. */
    public val currentIndex: Int? get() = current?.let { id -> marks.indexOfFirst { it.id == id }.takeIf { it >= 0 } }
}
