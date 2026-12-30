package me.meeshy.app.conversations

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.filled.CloudOff
import androidx.compose.material.icons.filled.SearchOff
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import me.meeshy.feature.conversations.R
import me.meeshy.ui.component.kit.MeeshyStateBlock
import me.meeshy.ui.component.kit.MeeshyStateBlockAction
import me.meeshy.ui.component.kit.MeeshyStateBlockSize
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.bounceOnAppear
import me.meeshy.ui.theme.MeeshySpacing

@Composable
internal fun SkeletonList() {
    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        repeat(ConversationSkeletonMetrics.ROW_COUNT) { index -> ConversationSkeletonRow(index) }
    }
}

/** Hauteur de la carte d'état dans la liste : une ligne comme les autres, sous la tête (iOS `ConversationListEmptyState`). */
private val EMPTY_STATE_HEIGHT = 360.dp
private val COMPACT_TOP = 60.dp

/**
 * Les lignes de la branche [content], à la suite de la tête dans la MÊME liste : squelette, carte d'état ou, peuplée,
 * les lignes que [populated] ajoute. Une seule colonne défilante pour tous les états — la tête ne change jamais de
 * place (iOS `VStack` du `ScrollView`).
 */
internal fun LazyListScope.conversationListStateItems(
    content: ConversationListContent,
    onRetry: () -> Unit,
    onNewConversation: () -> Unit,
    populated: LazyListScope.() -> Unit,
) {
    when (content) {
        ConversationListContent.Skeleton -> item(key = "list-skeleton", contentType = "skeleton") { SkeletonList() }
        ConversationListContent.Populated -> populated()
        else -> EmptyStateVisual.of(content)?.let { visual ->
            item(key = "list-empty-state", contentType = "empty-state") {
                Box(Modifier.fillParentMaxWidth().height(EMPTY_STATE_HEIGHT)) {
                    EmptyStateCard(visual = visual, onRetry = onRetry, onNewConversation = onNewConversation)
                }
            }
        }
    }
}

/**
 * La carte d'état de la liste, dessinée par le bloc d'état du kit (K38) : le choix des mots et de l'icône est la loi
 * pure [EmptyStateVisual], le genre et la taille du bloc ses projections [stateBlockKind] / [stateBlockSize]. Elle
 * arrive par le rebond d'apparition quand la liste se vide ou échoue.
 */
@Composable
internal fun EmptyStateCard(
    visual: EmptyStateVisual,
    onRetry: () -> Unit,
    onNewConversation: () -> Unit = {},
) {
    val size = visual.stateBlockSize
    val compact = size == MeeshyStateBlockSize.Compact
    Box(
        modifier = Modifier.fillMaxSize().padding(
            start = MeeshySpacing.xl,
            end = MeeshySpacing.xl,
            top = if (compact) COMPACT_TOP else MeeshySpacing.xl,
            bottom = MeeshySpacing.xl,
        ),
        contentAlignment = if (compact) Alignment.TopCenter else Alignment.Center,
    ) {
        MeeshyStateBlock(
            kind = visual.stateBlockKind,
            title = stringResource(visual.title.resId()),
            glyph = visual.glyph.icon(),
            primary = visual.cta?.let { cta ->
                MeeshyStateBlockAction(stringResource(cta.resId())) {
                    if (cta == EmptyStateCopy.NewConversation) onNewConversation() else onRetry()
                }
            },
            size = size,
            modifier = Modifier.bounceOnAppear(),
        )
    }
}

private fun EmptyStateGlyph.icon() = when (this) {
    EmptyStateGlyph.Error -> Icons.Filled.CloudOff
    EmptyStateGlyph.NoResults, EmptyStateGlyph.SearchNoResults -> Icons.Filled.SearchOff
    EmptyStateGlyph.NoConversations -> Icons.AutoMirrored.Filled.Chat
    EmptyStateGlyph.NoArchive -> MeeshyIcons.Archive
    EmptyStateGlyph.NoProtected -> MeeshyIcons.Lock
}

private fun EmptyStateCopy.resId(): Int = when (this) {
    EmptyStateCopy.ErrorMessage -> R.string.conversations_error_subtitle
    EmptyStateCopy.Retry -> R.string.conversations_retry
    EmptyStateCopy.FilteredTitle -> R.string.conversations_no_results
    EmptyStateCopy.ColdTitle -> R.string.conversations_empty
    EmptyStateCopy.NewConversation -> R.string.empty_states_new_conversation
    EmptyStateCopy.SearchNoResultsTitle -> R.string.empty_states_search_no_results
    EmptyStateCopy.NoArchiveTitle -> R.string.conversations_shelf_archives_empty
    EmptyStateCopy.NoProtectedTitle -> R.string.conversations_shelf_protected_none
}
