package me.meeshy.app.settings

import androidx.annotation.StringRes
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import me.meeshy.feature.settings.R
import me.meeshy.sdk.model.LanguageData
import me.meeshy.sdk.model.agent.AgentReplyLength
import me.meeshy.sdk.model.agent.AgentSettings
import me.meeshy.sdk.model.agent.AgentSettingsChange
import me.meeshy.sdk.model.agent.AgentTone
import me.meeshy.sdk.model.agent.AgentTopicRule
import me.meeshy.ui.component.LanguagePickerDialog
import me.meeshy.ui.component.LanguagePickerOption
import me.meeshy.ui.component.kit.MeeshyField
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.settings.SettingsCard
import me.meeshy.ui.component.settings.SettingsRow
import me.meeshy.ui.component.settings.SettingsSectionHeader
import me.meeshy.ui.component.settings.SettingsSeparator
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * « Sa façon de répondre » (iOS `AgentStyleSection`) : ton, longueur, langue, ce qui intéresse la personne et ce que
 * l'agent doit éviter. Aucun réglage n'est obligatoire ; la section rend UN changement à la fois.
 */
@Composable
internal fun AgentStyleSection(settings: AgentSettings, onChange: (AgentSettingsChange) -> Unit) {
    val tint = MeeshyPalette.Indigo400
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
        SettingsSectionHeader(title = stringResource(R.string.agent_style_section), icon = MeeshyIcons.Tune, color = tint)
        SettingsCard(tint = tint) {
            AgentMenuRow(
                icon = MeeshyIcons.Emoji,
                title = stringResource(R.string.agent_tone_title),
                tint = tint,
                value = settings.tone,
                options = AgentTone.entries.associateWith { stringResource(toneLabel(it)) },
                onChoose = { onChange(AgentSettingsChange.Tone(it)) },
            )
            SettingsSeparator(tint)
            AgentMenuRow(
                icon = MeeshyIcons.AlignLeft,
                title = stringResource(R.string.agent_length_title),
                tint = tint,
                value = settings.length,
                options = AgentReplyLength.entries.associateWith { stringResource(lengthLabel(it)) },
                onChoose = { onChange(AgentSettingsChange.Length(it)) },
            )
            SettingsSeparator(tint)
            AgentLanguageRow(settings.language, tint) { onChange(AgentSettingsChange.Language(it)) }
        }
        AgentTopicsCard(
            title = stringResource(R.string.agent_interests_title),
            prompt = stringResource(R.string.agent_interests_placeholder),
            icon = MeeshyIcons.HeartFilled,
            tint = MeeshyPalette.Success,
            topics = settings.interests,
        ) { onChange(AgentSettingsChange.Interests(it)) }
        AgentTopicsCard(
            title = stringResource(R.string.agent_avoid_title),
            prompt = stringResource(R.string.agent_avoid_placeholder),
            icon = MeeshyIcons.Block,
            tint = MeeshyPalette.Warning,
            topics = settings.avoid,
        ) { onChange(AgentSettingsChange.Avoid(it)) }
    }
}

@StringRes
private fun toneLabel(tone: AgentTone): Int = when (tone) {
    AgentTone.FRIENDLY -> R.string.agent_tone_friendly
    AgentTone.DIRECT -> R.string.agent_tone_direct
    AgentTone.FUNNY -> R.string.agent_tone_funny
    AgentTone.CALM -> R.string.agent_tone_calm
}

@StringRes
private fun lengthLabel(length: AgentReplyLength): Int = when (length) {
    AgentReplyLength.SHORT -> R.string.agent_length_short
    AgentReplyLength.MEDIUM -> R.string.agent_length_medium
    AgentReplyLength.LONG -> R.string.agent_length_long
}

@Composable
private fun <T> AgentMenuRow(
    icon: ImageVector,
    title: String,
    tint: Color,
    value: T,
    options: Map<T, String>,
    onChoose: (T) -> Unit,
) {
    var picking by rememberSaveable { mutableStateOf(false) }
    Box {
        AgentValueRow(icon, title, options[value].orEmpty(), tint) { picking = true }
        DropdownMenu(expanded = picking, onDismissRequest = { picking = false }) {
            options.forEach { (option, label) ->
                DropdownMenuItem(
                    text = { Text(label) },
                    onClick = {
                        picking = false
                        onChoose(option)
                    },
                    modifier = Modifier.semantics { selected = option == value },
                )
            }
        }
    }
}

@Composable
private fun AgentLanguageRow(code: String?, tint: Color, onChoose: (String?) -> Unit) {
    var picking by rememberSaveable { mutableStateOf(false) }
    val title = stringResource(R.string.agent_language_title)
    val ofMessage = stringResource(R.string.agent_language_message)
    AgentValueRow(MeeshyIcons.Globe, title, code?.let(LanguageData::autonym) ?: ofMessage, tint) { picking = true }
    if (!picking) return
    LanguagePickerDialog(
        titleText = title,
        options = listOf(LanguagePickerOption(code = null, label = ofMessage, isSelected = code == null)) +
            LanguageData.allLanguagesCommonFirst.map { LanguagePickerOption(it.code, it.nativeName, isSelected = it.code == code) },
        onSelect = {
            picking = false
            onChoose(it)
        },
        onDismiss = { picking = false },
        dismissButtonLabel = stringResource(R.string.settings_language_dialog_close),
    )
}

@Composable
private fun AgentValueRow(icon: ImageVector, title: String, value: String, tint: Color, onClick: () -> Unit) {
    SettingsRow(
        icon = icon,
        title = title,
        color = tint,
        value = value,
        modifier = Modifier.clickable(role = Role.DropdownList, onClick = onClick),
        trailing = {
            Text(text = value, style = MaterialTheme.typography.bodyMedium, color = MeeshyPalette.Indigo500)
        },
    )
}

/**
 * Une liste de sujets : ce qui est écrit, une croix pour retirer, un champ pour ajouter. Un sujet que la passerelle
 * refuserait ne part pas : le bouton s'éteint et la règle se lit dessous.
 */
@Composable
internal fun AgentTopicsCard(
    title: String,
    prompt: String,
    icon: ImageVector,
    tint: Color,
    topics: List<String>,
    onSave: (List<String>) -> Unit,
) {
    var draft by rememberSaveable { mutableStateOf("") }
    val extended = AgentTopicRule.adding(draft, topics)
    val add: () -> Unit = {
        if (extended != null) {
            draft = ""
            onSave(extended)
        }
    }
    SettingsCard(tint = tint) {
        SettingsRow(icon = icon, title = title, color = tint)
        topics.forEach { topic -> AgentTopicRow(topic) { onSave(topics.filterNot { it == topic }) } }
        if (topics.size < AgentTopicRule.MAX_COUNT) {
            Row(
                modifier = Modifier.padding(start = MeeshySpacing.lg, end = MeeshySpacing.xs, top = MeeshySpacing.xs, bottom = MeeshySpacing.sm),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                MeeshyField(
                    label = title,
                    text = draft,
                    onChange = { draft = it },
                    modifier = Modifier.weight(1f),
                    prompt = prompt,
                    tone = MeeshyGlassTone.Theme,
                    onSubmit = { add() },
                )
                IconButton(onClick = add, enabled = extended != null) {
                    Icon(
                        MeeshyIcons.AddCircleFilled,
                        contentDescription = stringResource(R.string.agent_topic_add),
                        tint = if (extended != null) MeeshyPalette.Indigo500 else MeeshyTheme.tokens.textMuted,
                    )
                }
            }
        }
        if (extended == null && draft.isNotBlank()) AgentLine(stringResource(R.string.agent_topic_limits), MeeshyIcons.Info)
    }
}

@Composable
private fun AgentTopicRow(topic: String, onRemove: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(start = MeeshySpacing.lg, end = MeeshySpacing.xs),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = topic,
            style = MaterialTheme.typography.bodyLarge,
            color = MeeshyTheme.tokens.textPrimary,
            modifier = Modifier.weight(1f),
        )
        IconButton(onClick = onRemove) {
            Icon(
                MeeshyIcons.CloseCircleFilled,
                contentDescription = stringResource(R.string.agent_topic_remove, topic),
                tint = MeeshyTheme.tokens.textMuted,
            )
        }
    }
}
