package me.meeshy.app.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.feature.settings.R
import me.meeshy.sdk.model.agent.AgentAssistantState
import me.meeshy.sdk.model.agent.AgentSettingsChange
import me.meeshy.ui.component.chrome.CollapsibleHeaderPage
import me.meeshy.ui.component.chrome.MeeshyBackground
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.component.kit.MeeshyNote
import me.meeshy.ui.component.kit.MeeshyNoteKind
import me.meeshy.ui.component.kit.MeeshyNoteLead
import me.meeshy.ui.component.kit.MeeshyNoteList
import me.meeshy.ui.component.kit.MeeshyNoteSize
import me.meeshy.ui.component.settings.SettingsCard
import me.meeshy.ui.component.settings.SettingsSectionHeader
import me.meeshy.ui.component.skeleton.SkeletonShape
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.formColumnWidth

private val SkeletonCardHeight = 108.dp
private const val SKELETON_CARDS = 3

/**
 * « Agent Meeshy » dans les Réglages (#24284, iOS `AgentSettingsView`) : ce qu'est l'agent, l'interrupteur, sa façon de
 * répondre, ce qui part et vers qui, et « Oublier notre échange ». Un réglage n'apparaît que lorsqu'il a un effet.
 */
@Composable
fun AgentSettingsScreen(
    onBack: () -> Unit,
    onOpenConversation: (String) -> Unit,
    viewModel: AgentSettingsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val open by rememberUpdatedState(onOpenConversation)
    var confirmsForget by rememberSaveable { mutableStateOf(false) }
    val actions = remember(viewModel) {
        AgentSettingsActions(
            onRetry = viewModel::load,
            onToggle = viewModel::toggle,
            onWrite = viewModel::write,
            onChange = viewModel::change,
            onForget = { confirmsForget = true },
        )
    }
    LaunchedEffect(viewModel) { viewModel.openConversation.collect { open(it) } }

    MeeshyBackground {
        CollapsibleHeaderPage(
            title = stringResource(R.string.agent_title),
            onBack = onBack,
            titleColor = MeeshyTheme.tokens.textPrimary,
            backArrowColor = MeeshyPalette.Indigo500,
            backgroundColor = MeeshyTheme.tokens.backgroundPrimary,
        ) {
            AgentSettingsContent(state, actions)
        }
    }

    if (state.isConsentPresented) {
        AgentConsentSheet(
            provider = state.agent?.provider,
            onAccept = viewModel::acceptConsent,
            onCancel = viewModel::dismissConsent,
        )
    }
    if (confirmsForget) {
        AgentForgetConfirmation(
            onConfirm = {
                confirmsForget = false
                viewModel.forgetExchange()
            },
            onDismiss = { confirmsForget = false },
        )
    }
}

/** Les gestes de l'écran, relayés à son ViewModel ; le contenu n'en connaît aucun autre. */
internal data class AgentSettingsActions(
    val onRetry: () -> Unit = {},
    val onToggle: (Boolean) -> Unit = {},
    val onWrite: () -> Unit = {},
    val onChange: (AgentSettingsChange) -> Unit = {},
    val onForget: () -> Unit = {},
)

@Composable
internal fun AgentSettingsContent(state: AgentSettingsUiState, actions: AgentSettingsActions) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .formColumnWidth()
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.md),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xl),
    ) {
        SettingsOrientation(stringResource(R.string.agent_intro))
        val agent = state.agent
        when {
            agent != null -> {
                AgentSwitchCard(agent, canSwitch = state.canSwitch, canWrite = state.canWrite, actions = actions)
                if (agent.granted) AgentStyleSection(agent.settings, actions.onChange)
                AgentDataSection(agent, canForget = !state.isForgetting, onForget = actions.onForget)
            }
            state.loadState == AgentLoadState.UNAVAILABLE -> AgentLoadFailure(actions.onRetry)
            state.loadState == AgentLoadState.LOADING -> AgentSettingsSkeleton()
        }
        Spacer(Modifier.height(MeeshySpacing.xl))
    }
}

@Composable
private fun AgentSwitchCard(agent: AgentAssistantState, canSwitch: Boolean, canWrite: Boolean, actions: AgentSettingsActions) {
    val tint = MeeshyPalette.Indigo500
    SettingsCard(tint = tint) {
        NotificationToggleRow(
            label = stringResource(R.string.agent_switch_title),
            checked = agent.granted,
            onCheckedChange = actions.onToggle,
            enabled = canSwitch,
            icon = MeeshyIcons.Sparkles,
            color = tint,
            subtitle = stringResource(if (agent.granted) R.string.agent_switch_on else R.string.agent_switch_off),
        )
        if (!agent.available) {
            AgentLine(stringResource(if (agent.granted) R.string.agent_unavailable_on else R.string.agent_unavailable_off), MeeshyIcons.Info)
        }
        if (agent.granted) {
            AgentLine(stringResource(R.string.agent_quota, agent.quota.remaining, agent.quota.limit), MeeshyIcons.TextBubble)
            MeeshyButton(
                title = stringResource(R.string.agent_write),
                onClick = actions.onWrite,
                modifier = Modifier.padding(MeeshySpacing.md),
                icon = MeeshyIcons.Edit,
                width = MeeshyButtonWidth.Fill,
                enabled = canWrite,
            )
        }
    }
}

/** Une phrase d'état sous une rangée. */
@Composable
internal fun AgentLine(text: String, icon: ImageVector) {
    MeeshyNote(
        text = text,
        modifier = Modifier.padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.sm),
        lead = MeeshyNoteLead.Icon(icon),
        size = MeeshyNoteSize.Compact,
    )
}

@Composable
private fun AgentDataSection(agent: AgentAssistantState, canForget: Boolean, onForget: () -> Unit) {
    val tint = MeeshyPalette.Info
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
        SettingsSectionHeader(title = stringResource(R.string.agent_data_section), icon = MeeshyIcons.Hand, color = tint)
        SettingsCard(tint = tint) {
            MeeshyNoteList(items = agentDisclosure(agent.provider), modifier = Modifier.padding(MeeshySpacing.md), size = MeeshyNoteSize.Compact)
        }
        if (agent.conversationId != null) {
            MeeshyButton(
                title = stringResource(R.string.agent_forget_action),
                onClick = onForget,
                icon = MeeshyIcons.Delete,
                kind = MeeshyButtonKind.Text,
                width = MeeshyButtonWidth.Fill,
                isDestructive = true,
                enabled = canForget,
            )
        }
    }
}

/** Rien en mémoire et la lecture n'a pas abouti : la cause et « Réessayer ». */
@Composable
private fun AgentLoadFailure(onRetry: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
        MeeshyNote(text = stringResource(R.string.agent_load_failed), kind = MeeshyNoteKind.Warn)
        MeeshyButton(title = stringResource(R.string.agent_load_retry), onClick = onRetry, kind = MeeshyButtonKind.Outline)
    }
}

/** Première ouverture, rien en mémoire : la forme de l'écran, jamais un rond qui tourne. */
@Composable
private fun AgentSettingsSkeleton() {
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg)) {
        repeat(SKELETON_CARDS) {
            SkeletonShape(modifier = Modifier.fillMaxWidth(), height = SkeletonCardHeight, cornerRadius = MeeshyRadius.lg)
        }
    }
}

@Composable
internal fun AgentForgetConfirmation(onConfirm: () -> Unit, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.agent_forget_title)) },
        text = { Text(stringResource(R.string.agent_forget_message)) },
        confirmButton = {
            TextButton(onClick = onConfirm) { Text(stringResource(R.string.agent_forget_confirm), color = MeeshyPalette.Error) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(stringResource(R.string.agent_forget_cancel)) }
        },
    )
}
