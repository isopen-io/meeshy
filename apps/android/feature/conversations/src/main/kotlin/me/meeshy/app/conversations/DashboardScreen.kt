package me.meeshy.app.conversations

import me.meeshy.sdk.lang.displayed
import me.meeshy.sdk.model.displayedAvatar
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.filled.AddLink
import androidx.compose.material.icons.filled.ManageSearch
import androidx.compose.material.icons.filled.MarkChatUnread
import androidx.compose.material.icons.filled.People
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.feature.conversations.R
import java.util.Locale
import me.meeshy.sdk.lang.ReaderPrism
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.totalUnreadCount
import me.meeshy.sdk.theme.displayTitle
import me.meeshy.sdk.translation.TranslationDisplay.ContentKind
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.MeeshyUnreadBadge
import me.meeshy.ui.component.avatar.conversationPeekSlot
import me.meeshy.ui.component.conversationPeekSpoken
import me.meeshy.ui.component.kit.MeeshyMedallion
import me.meeshy.ui.component.kit.MeeshyMedallionFill
import me.meeshy.ui.component.kit.MeeshyMedallionKind
import me.meeshy.ui.component.kit.MeeshyMedallionSize
import me.meeshy.ui.component.peekerName
import me.meeshy.ui.component.rememberConversationPeekers
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.motion.pressable
import me.meeshy.ui.motion.staggeredAppear
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.component.chrome.MeeshyBackground
import me.meeshy.ui.component.chrome.MeeshyGlassSurface
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.component.chrome.leadingNavigationIcon
import me.meeshy.ui.component.chrome.leadingNavigationLabel

/** Les conversations les plus recentes montrees sur le tableau de bord. */
internal const val DASHBOARD_RECENT_COUNT: Int = 3

/**
 * Total de non-lus et selection des recentes — extraits purs, testables en JVM.
 * Le total delegue au SSOT partage `List<ApiConversation>.totalUnreadCount()`
 * (`:core:model`), aussi consomme par le widget ecran d'accueil.
 */
internal fun dashboardUnreadTotal(conversations: List<ApiConversation>): Int =
    conversations.totalUnreadCount()

internal fun dashboardRecents(conversations: List<ApiConversation>): List<ApiConversation> =
    conversations
        .sortedByDescending { ConversationRowTime.epochMillis(it) ?: Long.MIN_VALUE }
        .take(DASHBOARD_RECENT_COUNT)

/**
 * Tableau de bord — parite iOS `WidgetPreviewView` (icone `square.grid.2x2` de la
 * barre de recherche) : carte des non-lus, conversations recentes, actions
 * rapides. Les donnees viennent du meme [ConversationListViewModel] cache-first
 * que la liste : l'ecran s'affiche instantanement depuis le cache.
 */
@Composable
fun DashboardScreen(
    onBack: () -> Unit,
    onOpenConversation: (String) -> Unit,
    onNewConversation: () -> Unit,
    onGlobalSearch: () -> Unit,
    onShareLinks: () -> Unit,
    onContacts: () -> Unit,
    viewModel: ConversationListViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()

    MeeshyBackground {
        Column(
            modifier = Modifier
                .fillMaxSize()
                // Cet ecran n'a pas de Scaffold : depuis que le Scaffold racine ne
                // reserve plus les barres systeme (MeeshyApp.kt, contentWindowInsets
                // a zero), il pose lui-meme son inset. Le fond reste PLEIN ECRAN,
                // seul le CONTENU est retreci — c'est exactement la geometrie
                // d'avant, le degrade en plus.
                .systemBarsPadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = MeeshySpacing.lg),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onBack) {
                    Icon(
                        imageVector = leadingNavigationIcon(),
                        contentDescription = leadingNavigationLabel(stringResource(R.string.global_search_back)),
                        tint = MeeshyTheme.tokens.textPrimary,
                    )
                }
                Text(
                    text = stringResource(R.string.dashboard_title),
                    style = MaterialTheme.typography.headlineSmall,
                    color = MeeshyTheme.tokens.textPrimary,
                    fontWeight = FontWeight.Bold,
                )
            }

            Spacer(Modifier.padding(top = MeeshySpacing.sm))

            UnreadCard(unreadTotal = dashboardUnreadTotal(state.conversations))

            SectionTitle(stringResource(R.string.dashboard_recent))
            val previewLabels = lastMessagePreviewLabels()
            val nowMillis = remember { System.currentTimeMillis() }
            dashboardRecents(state.conversations).forEachIndexed { index, conversation ->
                RecentConversationRow(
                    conversation = conversation,
                    title = conversation.displayTitle(state.currentUserId),
                    avatarUrl = conversation.displayedAvatar(state.currentUserId),
                    preview = dashboardRecentPreview(
                        conversation = conversation,
                        currentUserId = state.currentUserId,
                        preferredLanguages = ReaderPrism.displayed(state.currentUser, ContentKind.MESSAGE, conversation.id),
                        labels = previewLabels,
                        nowMillis = nowMillis,
                    ),
                    onClick = { onOpenConversation(conversation.id) },
                    modifier = Modifier.staggeredAppear(index),
                )
            }

            SectionTitle(stringResource(R.string.dashboard_quick_actions))
            QuickActionRow(
                icon = Icons.AutoMirrored.Filled.Chat,
                tint = MeeshyPalette.Indigo500,
                label = stringResource(R.string.dashboard_action_new_conversation),
                onClick = onNewConversation,
                modifier = Modifier.staggeredAppear(0),
            )
            QuickActionRow(
                icon = Icons.Filled.ManageSearch,
                tint = MeeshyPalette.Info,
                label = stringResource(R.string.dashboard_action_search),
                onClick = onGlobalSearch,
                modifier = Modifier.staggeredAppear(1),
            )
            QuickActionRow(
                icon = Icons.Filled.AddLink,
                tint = MeeshyPalette.Success,
                label = stringResource(R.string.dashboard_action_share_links),
                onClick = onShareLinks,
                modifier = Modifier.staggeredAppear(2),
            )
            QuickActionRow(
                icon = Icons.Filled.People,
                tint = MeeshyPalette.Warning,
                label = stringResource(R.string.dashboard_action_contacts),
                onClick = onContacts,
                modifier = Modifier.staggeredAppear(3),
            )
            Spacer(Modifier.padding(bottom = MeeshySpacing.xl))
        }
    }
}

@Composable
private fun SectionTitle(text: String) {
    Text(
        text = text,
        style = MaterialTheme.typography.titleSmall,
        color = MeeshyTheme.tokens.textSecondary,
        modifier = Modifier.padding(top = MeeshySpacing.lg, bottom = MeeshySpacing.sm),
    )
}

@Composable
private fun UnreadCard(unreadTotal: Int) {
    val reduce = LocalReduceMotion.current
    MeeshyGlassSurface(
        shape = RoundedCornerShape(MeeshyRadius.lg),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            modifier = Modifier.padding(MeeshySpacing.lg),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            MeeshyMedallion(
                icon = Icons.Filled.MarkChatUnread,
                kind = if (unreadTotal > 0) MeeshyMedallionKind.Err else MeeshyMedallionKind.Ok,
                fill = MeeshyMedallionFill.Solid,
                size = MeeshyMedallionSize.S44,
            )
            Spacer(Modifier.width(MeeshySpacing.md))
            Column {
                AnimatedContent(
                    targetState = unreadTotal,
                    transitionSpec = {
                        meeshyContentTransform(
                            reduce,
                            (slideInVertically(MeeshyMotion.springFast()) + fadeIn(MeeshyMotion.springFast())) togetherWith
                                fadeOut(MeeshyMotion.springFast()),
                        )
                    },
                    label = "dashboard-unread-total",
                ) { total ->
                    Text(
                        text = total.toString(),
                        style = MaterialTheme.typography.headlineMedium,
                        color = MeeshyTheme.tokens.textPrimary,
                        fontWeight = FontWeight.Bold,
                    )
                }
                Text(
                    text = stringResource(R.string.dashboard_unread),
                    style = MaterialTheme.typography.bodySmall,
                    color = MeeshyTheme.tokens.textMuted,
                )
            }
        }
    }
}

@Composable
private fun RecentConversationRow(
    conversation: ApiConversation,
    title: String,
    avatarUrl: String?,
    preview: String?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    MeeshyGlassSurface(
        shape = RoundedCornerShape(MeeshyRadius.lg),
        modifier = modifier
            .fillMaxWidth()
            .padding(bottom = MeeshySpacing.sm)
            .pressable()
            .clip(RoundedCornerShape(MeeshyRadius.lg))
            .clickable(
                role = Role.Button,
                onClickLabel = stringResource(R.string.conversations_row_opens_conversation),
                onClick = onClick,
            ),
    ) {
        Row(
            modifier = Modifier.padding(MeeshySpacing.md),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val peekers = rememberConversationPeekers(conversation.id)
            val spokenPeek = conversationPeekSpoken(peekers, conversation::peekerName)
            MeeshyAvatar(
                name = title,
                size = 40.dp,
                imageUrl = avatarUrl,
                badges = conversationPeekSlot(peekers.isNotEmpty(), spokenPeek),
            )
            Spacer(Modifier.width(MeeshySpacing.md))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = title,
                    style = MaterialTheme.typography.titleSmall,
                    color = MeeshyTheme.tokens.textPrimary,
                    maxLines = 1,
                )
                if (preview != null) {
                    Text(
                        text = preview,
                        style = MaterialTheme.typography.bodySmall,
                        color = MeeshyTheme.tokens.textMuted,
                        maxLines = 1,
                    )
                }
            }
            MeeshyUnreadBadge(count = conversation.unreadCount, isDark = MeeshyTheme.isDark)
        }
    }
}

@Composable
private fun QuickActionRow(
    icon: ImageVector,
    tint: Color,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    MeeshyGlassSurface(
        shape = RoundedCornerShape(MeeshyRadius.lg),
        modifier = modifier
            .fillMaxWidth()
            .padding(bottom = MeeshySpacing.sm)
            .pressable()
            .clip(RoundedCornerShape(MeeshyRadius.lg))
            .clickable(role = Role.Button, onClickLabel = label, onClick = onClick),
    ) {
        Row(
            modifier = Modifier.padding(MeeshySpacing.md),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        ) {
            MeeshyMedallion(icon = icon, tint = tint, size = MeeshyMedallionSize.S36, fill = MeeshyMedallionFill.Solid)
            Text(
                text = label,
                style = MaterialTheme.typography.titleSmall,
                color = MeeshyTheme.tokens.textPrimary,
            )
        }
    }
}
