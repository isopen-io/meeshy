package me.meeshy.app.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import me.meeshy.feature.settings.R
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.component.kit.MeeshyNoteItem
import me.meeshy.ui.component.kit.MeeshyNoteList
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Ce qui part, vers qui, et comment l'arrêter : les mêmes phrases dans l'accord et dans l'écran. */
@Composable
internal fun agentDisclosure(provider: String?): List<MeeshyNoteItem> = listOf(
    MeeshyNoteItem(MeeshyIcons.Send, stringResource(R.string.agent_data_sent, agentProviderName(provider))),
    MeeshyNoteItem(MeeshyIcons.EyeOff, stringResource(R.string.agent_data_masked)),
    MeeshyNoteItem(MeeshyIcons.Lock, stringResource(R.string.agent_data_only)),
    MeeshyNoteItem(MeeshyIcons.Report, stringResource(R.string.agent_data_mistakes)),
    MeeshyNoteItem(MeeshyIcons.Hand, stringResource(R.string.agent_data_withdraw)),
)

/** Le nom du sous-traitant tel qu'il s'écrit ; un nom que cette version ne connaît pas se lit tel quel. */
@Composable
internal fun agentProviderName(provider: String?): String = when (provider) {
    null, "" -> stringResource(R.string.agent_provider_unknown)
    "anthropic" -> "Anthropic"
    "openai" -> "OpenAI"
    else -> provider
}

/** Le texte d'accord, lu AVANT d'accepter : rien n'est coché d'avance, et refermer la feuille ne vaut pas accord. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AgentConsentSheet(provider: String?, onAccept: () -> Unit, onCancel: () -> Unit) {
    ModalBottomSheet(
        onDismissRequest = onCancel,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = MeeshyTheme.tokens.backgroundPrimary,
    ) {
        AgentConsentContent(provider, onAccept, onCancel)
    }
}

@Composable
internal fun AgentConsentContent(provider: String?, onAccept: () -> Unit, onCancel: () -> Unit) {
    Column(Modifier.fillMaxWidth()) {
        Column(
            modifier = Modifier
                .weight(1f, fill = false)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = MeeshySpacing.xl, vertical = MeeshySpacing.lg),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg),
        ) {
            Icon(MeeshyIcons.Sparkles, contentDescription = null, tint = MeeshyPalette.Indigo500, modifier = Modifier.size(40.dp))
            Text(
                text = stringResource(R.string.agent_consent_title),
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
                color = MeeshyTheme.tokens.textPrimary,
                modifier = Modifier.semantics { heading() },
            )
            MeeshyNoteList(items = agentDisclosure(provider))
        }
        Column(Modifier.padding(MeeshySpacing.lg), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
            MeeshyButton(title = stringResource(R.string.agent_consent_accept), onClick = onAccept, width = MeeshyButtonWidth.Fill)
            MeeshyButton(
                title = stringResource(R.string.agent_consent_cancel),
                onClick = onCancel,
                kind = MeeshyButtonKind.Text,
                width = MeeshyButtonWidth.Fill,
            )
        }
    }
}
