package me.meeshy.app.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.poll.PollComposition
import me.meeshy.sdk.model.poll.PollCreateOutcome
import me.meeshy.sdk.model.poll.PollDraft
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * L'onglet Sondage du panneau d'ajout (#24440) : le formulaire, tout de suite. Le brouillon est à [polls], donc il survit à
 * l'onglet, à la hauteur et à la rotation. [current] : l'onglet est montré,
 * TalkBack l'annonce. [onSent] : le sondage est parti, un brouillon neuf attend la prochaine ouverture.
 */
@Composable
internal fun PollComposePage(current: Boolean, polls: ChatPollController, accent: Color, onSent: () -> Unit) {
    val composition by polls.composition.collectAsStateWithLifecycle()
    val latestOnSent by rememberUpdatedState(onSent)
    val drafting = remember { booleanArrayOf(false) }
    LaunchedEffect(composition == null) {
        if (composition == null) {
            if (drafting[0]) latestOnSent()
            polls.open()
        }
        drafting[0] = true
    }
    val title = stringResource(R.string.poll_compose_title)
    composition?.let {
        PollComposeForm(
            composition = it,
            accent = accent,
            onEdit = polls::edit,
            onSend = polls::send,
            modifier = if (current) Modifier.semantics { paneTitle = title } else Modifier,
        )
    }
}

/**
 * LE FORMULAIRE D'UN SONDAGE (#21277) — miroir de `PollComposeSheet` en ligne (iOS) : la question, de deux à dix options,
 * « Plusieurs réponses » et « Vote anonyme », qui défilent ; « Envoyer » et ce qui l'empêche restent posés dessous. Toute
 * décision (bornes, doublon, envoi possible, échec à dire) vient de [PollComposition] ; le formulaire ne fait que la rendre.
 */
@Composable
internal fun PollComposeForm(
    composition: PollComposition,
    accent: Color,
    onEdit: ((PollDraft) -> PollDraft) -> Unit,
    onSend: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val draft = composition.draft
    val editable = !composition.sending
    Column(modifier.fillMaxSize()) {
        Column(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = MeeshySpacing.lg),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        ) {
            OutlinedTextField(
                value = draft.question,
                onValueChange = { value -> onEdit { it.withQuestion(value) } },
                enabled = editable,
                modifier = Modifier.fillMaxWidth(),
                label = { Text(stringResource(R.string.poll_compose_question)) },
                placeholder = { Text(stringResource(R.string.poll_compose_question_placeholder)) },
                maxLines = QUESTION_MAX_LINES,
            )
            Text(
                text = stringResource(R.string.poll_compose_options),
                style = MaterialTheme.typography.labelLarge,
                color = MeeshyTheme.tokens.textSecondary,
                modifier = Modifier
                    .padding(top = MeeshySpacing.sm)
                    .semantics { heading() },
            )
            draft.options.forEachIndexed { index, option ->
                PollOptionField(
                    position = index + 1,
                    value = option,
                    enabled = editable,
                    removable = draft.canRemoveOption,
                    onChange = { value -> onEdit { it.withOption(index, value) } },
                    onRemove = { onEdit { it.withoutOption(index) } },
                )
            }
            if (draft.canAddOption) {
                TextButton(onClick = { onEdit { it.withOptionAdded() } }, enabled = editable) {
                    Icon(MeeshyIcons.Add, contentDescription = null, tint = accent)
                    Text(
                        text = stringResource(R.string.poll_compose_add_option),
                        color = accent,
                        modifier = Modifier.padding(start = MeeshySpacing.xs),
                    )
                }
            }
            PollSettingRow(
                label = stringResource(R.string.poll_compose_multiple),
                checked = draft.multipleChoice,
                enabled = editable,
                accent = accent,
                onChange = { checked -> onEdit { it.copy(multipleChoice = checked) } },
            )
            PollSettingRow(
                label = stringResource(R.string.poll_compose_anonymous),
                checked = draft.anonymous,
                enabled = editable,
                accent = accent,
                onChange = { checked -> onEdit { it.copy(anonymous = checked) } },
            )
        }
        composeNotice(duplicate = draft.verdict().duplicate, failure = composition.failure)?.let { notice ->
            Text(
                text = stringResource(notice),
                style = MaterialTheme.typography.bodySmall,
                color = MeeshyPalette.Error,
                modifier = Modifier
                    .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.xs)
                    .semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
        Button(
            onClick = onSend,
            enabled = composition.canSend,
            colors = ButtonDefaults.buttonColors(containerColor = accent),
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.xs)
                .testTag(POLL_COMPOSE_SEND_TAG),
        ) {
            Text(stringResource(if (composition.sending) R.string.poll_compose_sending else R.string.common_send))
        }
    }
}

internal const val POLL_COMPOSE_SEND_TAG = "poll-compose-send"

/** Le texte à dire sous le formulaire : le doublon d'abord (il empêche l'envoi), sinon ce qui a manqué au dernier envoi. */
internal fun composeNotice(duplicate: Boolean, failure: PollCreateOutcome?): Int? = when {
    duplicate -> R.string.poll_compose_duplicate
    failure == PollCreateOutcome.OFFLINE -> R.string.poll_compose_offline
    failure == PollCreateOutcome.REFUSED -> R.string.poll_compose_refused
    else -> null
}

@Composable
private fun PollOptionField(
    position: Int,
    value: String,
    enabled: Boolean,
    removable: Boolean,
    onChange: (String) -> Unit,
    onRemove: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        OutlinedTextField(
            value = value,
            onValueChange = onChange,
            enabled = enabled,
            modifier = Modifier.weight(1f),
            label = { Text(stringResource(R.string.poll_compose_option, position)) },
            singleLine = true,
        )
        if (removable) {
            IconButton(onClick = onRemove, enabled = enabled) {
                Icon(
                    imageVector = MeeshyIcons.Close,
                    contentDescription = stringResource(R.string.poll_compose_remove_option, position),
                    tint = MeeshyTheme.tokens.textSecondary,
                )
            }
        }
    }
}

/** Une bascule du sondage : la rangée entière se touche et s'annonce comme un interrupteur. */
@Composable
private fun PollSettingRow(
    label: String,
    checked: Boolean,
    enabled: Boolean,
    accent: Color,
    onChange: (Boolean) -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .toggleable(value = checked, enabled = enabled, role = Role.Switch, onValueChange = onChange)
            .padding(vertical = MeeshySpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(text = label, color = MeeshyTheme.tokens.textPrimary, modifier = Modifier.weight(1f))
        Switch(
            checked = checked,
            onCheckedChange = null,
            enabled = enabled,
            colors = SwitchDefaults.colors(checkedTrackColor = accent),
            modifier = Modifier.clearAndSetSemantics { },
        )
    }
}

private const val QUESTION_MAX_LINES = 4
