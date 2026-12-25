package me.meeshy.app.chat.options

import androidx.annotation.StringRes
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.conversationoptions.ConversationTranslationChoice
import me.meeshy.ui.component.settings.SettingsRow
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme

/** « Traduction » : ce que cette conversation montre par défaut. Jumeau de `ConversationTranslationDisplayRow.swift`. */
@Composable
internal fun ConversationTranslationRow(
    choice: ConversationTranslationChoice,
    color: Color,
    onSelect: (ConversationTranslationChoice) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Box {
        SettingsRow(
            icon = MeeshyIcons.Translate,
            title = stringResource(R.string.conversation_options_translation),
            color = color,
            value = stringResource(choice.label),
            modifier = Modifier.clickable(role = Role.DropdownList) { open = true },
        ) {
            Text(stringResource(choice.label), fontSize = 14.sp, color = MeeshyTheme.tokens.textMuted)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            ConversationTranslationChoice.entries.forEach { entry ->
                DropdownMenuItem(
                    text = { Text(stringResource(entry.label)) },
                    trailingIcon = {
                        if (entry == choice) Icon(MeeshyIcons.Check, contentDescription = null, modifier = Modifier.size(18.dp))
                    },
                    modifier = Modifier.semantics { selected = entry == choice },
                    onClick = {
                        open = false
                        onSelect(entry)
                    },
                )
            }
        }
    }
}

@get:StringRes
private val ConversationTranslationChoice.label: Int
    get() = when (this) {
        ConversationTranslationChoice.INHERIT -> R.string.conversation_options_translation_inherit
        ConversationTranslationChoice.TRANSLATED -> R.string.conversation_options_translation_translated
        ConversationTranslationChoice.ORIGINAL -> R.string.conversation_options_translation_original
    }
