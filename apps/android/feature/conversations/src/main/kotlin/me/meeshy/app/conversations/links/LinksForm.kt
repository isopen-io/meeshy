package me.meeshy.app.conversations.links

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.dismiss
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import me.meeshy.ui.component.MeeshyInfoNote
import me.meeshy.ui.component.MeeshyInfoNoteButton
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonSize
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.motion.meeshyEnter
import me.meeshy.ui.motion.meeshyExit
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Un champ de feuille de création : son libellé au-dessus, le libellé aussi porté par le champ (lecteur d'écran). */
@Composable
internal fun LinkField(
    label: String,
    value: String,
    onValueChange: (String) -> Unit,
    accent: Color,
    modifier: Modifier = Modifier,
    placeholder: String? = null,
    keyboardType: KeyboardType = KeyboardType.Text,
    lowercase: Boolean = false,
    singleLine: Boolean = true,
    note: MeeshyInfoNote? = null,
    openNoteId: String? = null,
    onOpenNoteIdChange: (String?) -> Unit = {},
) {
    val expanded = note != null && openNoteId == note.id
    val reduce = LocalReduceMotion.current
    val close = { note?.let { onOpenNoteIdChange(MeeshyInfoNote.closed(openNoteId, it.id)) } }
    Column(
        modifier.onPreviewKeyEvent { event ->
            val isEscape = expanded && event.key == Key.Escape && event.type == KeyEventType.KeyUp
            if (isEscape) close()
            isEscape
        },
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus),
    ) {
        Text(label, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = MeeshyTheme.tokens.textPrimary)
        OutlinedTextField(
            value = value,
            onValueChange = onValueChange,
            modifier = Modifier.fillMaxWidth().semantics { contentDescription = label },
            placeholder = placeholder?.let { { Text(it, color = MeeshyTheme.tokens.textMuted) } },
            singleLine = singleLine,
            keyboardOptions = KeyboardOptions(
                keyboardType = keyboardType,
                capitalization = if (lowercase) KeyboardCapitalization.None else KeyboardCapitalization.Sentences,
            ),
            trailingIcon = note?.let { infoNote ->
                {
                    MeeshyInfoNoteButton(
                        note = infoNote,
                        expanded = expanded,
                        onToggle = { onOpenNoteIdChange(MeeshyInfoNote.toggled(openNoteId, infoNote.id)) },
                        tint = MeeshyTheme.tokens.textSecondary,
                    )
                }
            },
        )
        note?.let { infoNote ->
            AnimatedVisibility(
                visible = expanded,
                enter = meeshyEnter(reduce, expandVertically(MeeshyMotion.springDefault()) + fadeIn(MeeshyMotion.springDefault())),
                exit = meeshyExit(reduce, shrinkVertically(MeeshyMotion.springFast()) + fadeOut(MeeshyMotion.springFast())),
            ) {
                Text(
                    text = infoNote.text,
                    style = MaterialTheme.typography.bodySmall,
                    color = MeeshyTheme.tokens.textSecondary,
                    modifier = Modifier.semantics { dismiss { close(); true } },
                )
            }
        }
    }
}

/** Le bouton de validation d'une feuille, du kit : grisé tant que le formulaire est invalide, occupé pendant l'envoi. */
@Composable
internal fun LinkPrimaryButton(
    text: String,
    enabled: Boolean,
    isLoading: Boolean,
    accent: Color,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    MeeshyButton(
        title = text,
        onClick = onClick,
        modifier = modifier,
        kind = MeeshyButtonKind.Accent,
        tint = accent,
        size = MeeshyButtonSize.S50,
        width = MeeshyButtonWidth.Fill,
        isPending = isLoading,
        enabled = enabled,
    )
}

/** La ligne d'erreur d'une feuille : elle se déplie au ressort Meeshy et garde son dernier message pendant qu'elle se replie. */
@Composable
internal fun AnimatedLinkFormError(message: String?) {
    val reduce = LocalReduceMotion.current
    var last by remember { mutableStateOf(message.orEmpty()) }
    LaunchedEffect(message) { if (message != null) last = message }
    AnimatedVisibility(
        visible = message != null,
        enter = meeshyEnter(reduce, expandVertically(MeeshyMotion.springDefault()) + fadeIn(MeeshyMotion.springDefault())),
        exit = meeshyExit(reduce, shrinkVertically(MeeshyMotion.springFast()) + fadeOut(MeeshyMotion.springFast())),
    ) {
        LinkFormError(message ?: last)
    }
}

@Composable
private fun LinkFormError(message: String) {
    Text(
        text = message,
        style = MaterialTheme.typography.bodySmall,
        fontWeight = FontWeight.Medium,
        color = MeeshyTheme.tokens.error,
        modifier = Modifier.padding(horizontal = MeeshySpacing.xs),
    )
}
