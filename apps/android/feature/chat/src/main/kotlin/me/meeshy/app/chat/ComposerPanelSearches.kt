package me.meeshy.app.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.composer.ComposerPanelQuery
import me.meeshy.sdk.model.composer.ComposerPanelSearchOutcome
import me.meeshy.ui.R as UiR
import me.meeshy.ui.component.composer.ComposerDrawerTab
import me.meeshy.ui.component.composer.ComposerPanelPageSearch
import me.meeshy.ui.component.kit.MeeshyAddPanelRoom
import me.meeshy.ui.component.kit.MeeshyAddPanelSearch
import me.meeshy.ui.component.kit.MeeshySkeleton
import me.meeshy.ui.component.kit.MeeshySkeletonShape
import me.meeshy.ui.component.kit.MeeshyStateArt
import me.meeshy.ui.component.kit.MeeshyStateBlock
import me.meeshy.ui.component.kit.MeeshyStateBlockAction
import me.meeshy.ui.component.kit.MeeshyStateBlockKind
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing

/**
 * Le texte cherché dans chaque onglet du panneau d'ajout, le temps du panneau ouvert (#26246), et les onglets où l'on cherche
 * partout : « Chercher partout » tient tant qu'un texte est écrit, puis rend la puce d'avant.
 */
@Stable
internal class ComposerPanelSearches {
    private val texts = mutableStateMapOf<ComposerDrawerTab, String>()
    private val everywhere = mutableStateMapOf<ComposerDrawerTab, Unit>()
    private val searchable = mutableStateMapOf<ComposerDrawerTab, Unit>()
    private val prompts = mutableStateMapOf<ComposerDrawerTab, String>()

    fun text(tab: ComposerDrawerTab): String = texts[tab].orEmpty()

    fun write(tab: ComposerDrawerTab, text: String) {
        if (text.isEmpty()) clear(tab) else texts[tab] = text
    }

    fun clear(tab: ComposerDrawerTab) {
        texts.remove(tab)
        everywhere.remove(tab)
    }

    fun searchEverywhere(tab: ComposerDrawerTab) {
        everywhere[tab] = Unit
    }

    fun leaveEverywhere(tab: ComposerDrawerTab) {
        everywhere.remove(tab)
    }

    fun isEverywhere(tab: ComposerDrawerTab): Boolean = tab in everywhere && !ComposerPanelQuery(text(tab)).isEmpty

    /** L'onglet dont la page a de quoi chercher : un Kernel fermé ou vide n'a pas de champ (#24444). */
    fun isSearchable(tab: ComposerDrawerTab): Boolean = tab in searchable

    fun reset() {
        texts.clear()
        everywhere.clear()
    }

    /** Ce que la page de [tab] reçoit du champ du panneau. */
    fun pageSearch(tab: ComposerDrawerTab, tint: Color): ComposerPanelPageSearch = ComposerPanelPageSearch(
        text = { text(tab) },
        isEverywhere = { isEverywhere(tab) },
        onWrite = { write(tab, it) },
        onEverywhere = { if (it) searchEverywhere(tab) else leaveEverywhere(tab) },
        onSearchable = { if (it) searchable[tab] = Unit else searchable.remove(tab) },
        onPrompt = { if (it == null) prompts.remove(tab) else prompts[tab] = it },
        nothing = { outcome, filterName ->
            when (outcome) {
                ComposerPanelSearchOutcome.ELSEWHERE -> ComposerPanelFoundElsewhere(filterName, tint) { searchEverywhere(tab) }
                ComposerPanelSearchOutcome.NOTHING -> ComposerPanelNothingFound(tint) { clear(tab) }
                ComposerPanelSearchOutcome.READING, ComposerPanelSearchOutcome.LIST -> ComposerPanelReading()
            }
        },
    )

    fun field(tab: ComposerDrawerTab, label: String): MeeshyAddPanelSearch =
        MeeshyAddPanelSearch(label = prompts[tab] ?: label, text = { text(tab) }, onChange = { write(tab, it) })
}

@Composable
internal fun ComposerPanelSearches.rememberPageSearch(tab: ComposerDrawerTab, tint: Color): ComposerPanelPageSearch =
    remember(this, tab, tint) { pageSearch(tab, tint) }

/** Les champs des onglets dont l'hôte sert la page ([pages]) ; Contact et Meeshy donnent le leur dès qu'ils ont quoi chercher. */
@Composable
internal fun ComposerPanelSearches.fields(
    contact: MeeshyAddPanelSearch?,
    files: MeeshyAddPanelSearch?,
    pages: Set<ComposerDrawerTab>,
): Map<ComposerDrawerTab, MeeshyAddPanelSearch> {
    val prompts = mapOf(
        ComposerDrawerTab.Stickers to stringResource(UiR.string.sticker_sheet_search_prompt),
        ComposerDrawerTab.Emoji to stringResource(UiR.string.emoji_search),
        ComposerDrawerTab.Location to stringResource(R.string.location_search_placeholder),
        ComposerDrawerTab.Kernel to stringResource(R.string.kernel_search),
        ComposerDrawerTab.Gallery to stringResource(R.string.composer_gallery_search_placeholder),
    )
    return prompts.filterKeys { it in pages }.mapValues { (tab, prompt) -> field(tab, prompt) } +
        listOfNotNull(contact?.let { ComposerDrawerTab.Contact to it }, files?.let { ComposerDrawerTab.Meeshy to it })
}

/** La place du panneau : le champ s'ouvre au-dessus de la hauteur où le (+) l'ouvre. */
internal fun ComposerPanelSizeState.searchRoom(): MeeshyAddPanelRoom =
    MeeshyAddPanelRoom(height = { detents?.let(::heightDp) ?: 0f }, resting = { detents?.compact ?: 0f })

/** Rien dans ce filtre, mais ailleurs dans l'onglet : le dire et l'ouvrir d'un toucher, le texte gardé (iOS `ComposerPanelNothingFound`). */
@Composable
internal fun ComposerPanelFoundElsewhere(filterName: String, tint: Color, onEverywhere: () -> Unit) {
    ComposerPanelNothing(
        title = stringResource(R.string.composer_panel_search_empty_in_filter, filterName),
        action = MeeshyStateBlockAction(title = stringResource(R.string.composer_panel_search_everywhere), perform = onEverywhere),
        tint = tint,
    )
}

/** Rien nulle part : effacer la recherche. */
@Composable
internal fun ComposerPanelNothingFound(tint: Color, onClear: () -> Unit) {
    ComposerPanelNothing(
        title = stringResource(R.string.composer_panel_search_no_results),
        action = MeeshyStateBlockAction(title = stringResource(R.string.common_clear_search), perform = onClear),
        tint = tint,
    )
}

@Composable
private fun ComposerPanelNothing(title: String, action: MeeshyStateBlockAction, tint: Color) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        MeeshyStateBlock(
            kind = MeeshyStateBlockKind.Empty,
            title = title,
            primary = action,
            art = MeeshyStateArt.Glyph,
            glyph = MeeshyIcons.Search,
            tint = tint,
            announces = false,
        )
    }
}

/** Une liste qui se lit : des rangées vides, jamais « rien ». */
@Composable
internal fun ComposerPanelReading() {
    Column(
        Modifier.fillMaxSize().padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.sm),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
    ) {
        repeat(3) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
                MeeshySkeleton(MeeshySkeletonShape.Circle(40f))
                MeeshySkeleton(MeeshySkeletonShape.Line(0.5f), Modifier.weight(1f))
            }
        }
    }
}
