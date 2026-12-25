package me.meeshy.ui.component.composer

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.staticCompositionLocalOf
import me.meeshy.sdk.model.composer.ComposerPanelSearchOutcome

/**
 * La recherche du panneau d'ajout, remise à la page de son onglet (#26246, iOS `ComposerPanelQuery`) : le panneau tient le champ
 * et le texte, la page filtre ce qu'elle montre. Une page hors du panneau n'en reçoit pas et garde son propre champ.
 *
 * [onEverywhere] : chercher dans tout l'onglet, ou revenir à la puce. [nothing] : ce qui se dit sans résultat, avec le nom de
 * la puce. [onSearchable] : la page dit quand elle a de quoi chercher ; un coffre fermé n'a pas de champ (iOS `onSearchable`).
 * [onPrompt] : l'invite que la page impose au champ (« Search KLIPY »), `null` pour celle de l'onglet.
 */
@Stable
public class ComposerPanelPageSearch(
    public val text: () -> String,
    public val isEverywhere: () -> Boolean,
    public val onWrite: (String) -> Unit,
    public val onEverywhere: (Boolean) -> Unit,
    public val nothing: @Composable (outcome: ComposerPanelSearchOutcome, filterName: String) -> Unit,
    public val onSearchable: (Boolean) -> Unit = {},
    public val onPrompt: (String?) -> Unit = {},
)

public val LocalComposerPanelPageSearch = staticCompositionLocalOf<ComposerPanelPageSearch?> { null }
