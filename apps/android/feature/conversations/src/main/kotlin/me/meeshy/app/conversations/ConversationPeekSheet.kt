package me.meeshy.app.conversations

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.feature.conversations.R
import me.meeshy.sdk.model.chrome.ListTailFollow
import me.meeshy.sdk.model.conversationlist.ConversationPreviewPhase
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.ReportsConversationPeeking
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonKind
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshySpec
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.hexColor

/**
 * **L'aperçu de conversation ouvert depuis la bannière de notification** (iOS `ConversationView(previewMode:)`
 * dans une feuille `.large/.medium`) : les derniers messages au Prisme du lecteur, un composeur simple, et
 * « ouvrir la conversation complète », en tête, qui FERME la feuille (c'est [onOpenFullConversation] qui diffère la
 * navigation de 100 ms côté hôte, pour qu'aucune course présentation/fermeture ne se joue).
 *
 * Affichée, elle dit « j'épie » (#26259) : rien n'est marqué lu tant que le lecteur n'écrit pas ou n'ouvre pas vraiment.
 *
 * Publique : la bannière vit dans `:feature:notifications`, la feuille dans `:feature:conversations` et c'est
 * `:app` qui les marie (jamais feature -> feature).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ConversationPeekSheet(
    conversationId: String,
    onDismiss: () -> Unit,
    onOpenFullConversation: () -> Unit,
    modifier: Modifier = Modifier,
    viewModel: ConversationPeekViewModel = hiltViewModel(),
) {
    LaunchedEffect(conversationId) { viewModel.open(conversationId) }
    ReportsConversationPeeking(conversationId)
    DisposableEffect(conversationId, viewModel) { onDispose { viewModel.closed(conversationId) } }
    val state by viewModel.state.collectAsStateWithLifecycle()
    val accent = state.accentHex?.let { hexColor(it, MeeshyPalette.Indigo500) } ?: MeeshyPalette.Indigo500
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        modifier = modifier,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = false),
        containerColor = MeeshyTheme.tokens.backgroundPrimary,
    ) {
        Column(Modifier.fillMaxWidth().heightIn(min = 320.dp).imePadding().navigationBarsPadding()) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.lg),
                horizontalArrangement = Arrangement.End,
            ) {
                MeeshyGlassButton(
                    icon = MeeshyIcons.OpenInFull,
                    label = stringResource(R.string.conversation_peek_open_full),
                    onClick = onOpenFullConversation,
                    kind = MeeshyGlassButtonKind.Soft,
                    tint = accent,
                    size = MeeshyGlassButtonSize.S36,
                )
            }
            Box(Modifier.weight(1f, fill = false).fillMaxWidth()) {
                PeekMessages(state, accent)
            }
            PeekComposer(
                state = state,
                accent = accent,
                onDraftChange = viewModel::onDraftChange,
                onSend = viewModel::send,
            )
        }
    }
}

@Composable
private fun PeekMessages(state: ConversationPeekUiState, accent: Color) {
    when (state.phase) {
        ConversationPreviewPhase.Loading -> Centered { CircularProgressIndicator(Modifier.padding(MeeshySpacing.lg)) }
        ConversationPreviewPhase.Empty -> Centered { PeekNote(stringResource(R.string.conversation_peek_empty)) }
        ConversationPreviewPhase.Unavailable -> Centered { PeekNote(stringResource(R.string.conversation_peek_unavailable)) }
        ConversationPreviewPhase.Sealed -> Centered { PeekNote(stringResource(R.string.conversation_peek_sealed)) }
        ConversationPreviewPhase.Loaded -> {
            val listState = rememberLazyListState()
            val reduce = LocalReduceMotion.current
            var followed by remember { mutableIntStateOf(0) }
            LaunchedEffect(state.lines.size) {
                val count = state.lines.size
                if (ListTailFollow.follows(count)) {
                    if (ListTailFollow.glides(followed, count, reduce)) {
                        listState.animateScrollToItem(count - 1)
                    } else {
                        listState.scrollToItem(count - 1)
                    }
                }
                followed = count
            }
            LazyColumn(
                state = listState,
                modifier = Modifier.fillMaxWidth(),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(MeeshySpacing.lg),
                verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
            ) {
                items(state.lines, key = { it.id }, contentType = { it.isMine }) { line ->
                    PeekBubble(
                        line = line,
                        accent = accent,
                        modifier = Modifier.animateItem(
                            fadeInSpec = meeshySpec(reduce, MeeshyMotion.springBouncy()),
                            placementSpec = meeshySpec(reduce, MeeshyMotion.springDefault()),
                        ),
                    )
                }
            }
        }
    }
}

@Composable
private fun Centered(content: @Composable () -> Unit) {
    Box(Modifier.fillMaxWidth().heightIn(min = 160.dp), contentAlignment = Alignment.Center) { content() }
}

@Composable
private fun PeekNote(text: String) {
    Text(text, style = MaterialTheme.typography.bodyMedium, color = MeeshyTheme.tokens.textSecondary)
}

@Composable
private fun PeekBubble(line: PeekLine, accent: Color, modifier: Modifier = Modifier) {
    val tokens = MeeshyTheme.tokens
    Row(modifier.fillMaxWidth(), horizontalArrangement = if (line.isMine) Arrangement.End else Arrangement.Start) {
        Column(
            Modifier
                .background(if (line.isMine) accent else tokens.backgroundSecondary, RoundedCornerShape(16.dp))
                .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.sm),
        ) {
            if (!line.isMine && line.senderName != null) {
                Text(line.senderName, style = MaterialTheme.typography.labelSmall, color = tokens.textSecondary)
            }
            Text(
                text = if (line.isSealed) stringResource(R.string.conversation_peek_sealed_message) else line.text,
                style = MaterialTheme.typography.bodyMedium,
                color = if (line.isMine) Color.White else tokens.textPrimary,
            )
        }
    }
}

@Composable
private fun PeekComposer(
    state: ConversationPeekUiState,
    accent: Color,
    onDraftChange: (String) -> Unit,
    onSend: () -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        OutlinedTextField(
            value = state.draft,
            onValueChange = onDraftChange,
            modifier = Modifier.weight(1f),
            enabled = !state.composerLocked,
            maxLines = 4,
            isError = state.sendFailed,
            placeholder = {
                Text(
                    stringResource(
                        if (state.composerLocked) R.string.conversation_peek_composer_locked else R.string.conversation_peek_placeholder,
                    ),
                )
            },
            shape = RoundedCornerShape(20.dp),
        )
        MeeshyGlassButton(
            icon = MeeshyIcons.Send,
            label = stringResource(R.string.conversation_peek_send),
            onClick = onSend,
            enabled = state.canSend,
            kind = MeeshyGlassButtonKind.Active,
            tint = accent,
            size = MeeshyGlassButtonSize.S44,
        )
    }
}
