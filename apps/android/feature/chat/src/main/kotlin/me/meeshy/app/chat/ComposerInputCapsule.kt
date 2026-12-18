package me.meeshy.app.chat

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.composer.ComposerOneLineGeometry
import me.meeshy.ui.component.message.MessageComposerCapsule
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Le champ de saisie, capsule de VERRE (iOS `textInputField`) : rayon 22, 44 dp au minimum, 1 à 5 lignes en police
 * 16. Il PORTE les portes de la ligne (planche du 2026-12-17, A1) : à gauche le micro (au repos seulement) et la
 * baguette, à droite l'emoji, (@) et la photo ou la langue — ce que [ComposerOneLineLayout] y place. Au repos le
 * liseré liquide, au focus la bordure 1,5 en dégradé accent -> indigo 600 et une échelle 1,02. La touche Retour
 * envoie toujours (décision 16). La capsule elle-même est [MessageComposerCapsule] (:sdk-ui), partagée avec les
 * commentaires (#13988).
 */
@Composable
internal fun ComposerInputCapsule(
    value: TextFieldValue,
    onValueChange: (TextFieldValue) -> Unit,
    accentColor: Color,
    onSend: () -> Unit,
    modifier: Modifier = Modifier,
    showMic: Boolean = false,
    fieldWand: (@Composable () -> Unit)? = null,
    fieldTrailing: (@Composable () -> Unit)? = null,
    iconTint: Color = MeeshyTheme.tokens.textSecondary,
    protectionTint: Color? = null,
    onRequestVoice: () -> Unit = {},
    focusRequester: FocusRequester = remember { FocusRequester() },
    onFocusChange: (Boolean) -> Unit = {},
    placeholder: String? = null,
    fieldModifier: Modifier = Modifier,
) {
    val micLabel = stringResource(R.string.chat_record_voice)
    MessageComposerCapsule(
        value = value,
        onValueChange = onValueChange,
        accentColor = accentColor,
        placeholder = placeholder ?: stringResource(R.string.chat_message_placeholder),
        onSend = onSend,
        modifier = modifier,
        protectionTint = protectionTint,
        leading = if (showMic || fieldWand != null) {
            {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (showMic) {
                        Box(
                            modifier = Modifier
                                .size(ComposerOneLineGeometry.FIELD_DOOR_DP.dp)
                                .clip(CircleShape)
                                .clickable(role = Role.Button, onClick = onRequestVoice)
                                .semantics { contentDescription = micLabel },
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(MeeshyIcons.Mic, contentDescription = null, tint = iconTint, modifier = Modifier.size(19.dp))
                        }
                    }
                    fieldWand?.invoke()
                }
            }
        } else {
            null
        },
        hidesLeadingOnFocus = false,
        trailing = fieldTrailing,
        focusRequester = focusRequester,
        onFocusChange = onFocusChange,
        fieldModifier = fieldModifier,
    )
}
