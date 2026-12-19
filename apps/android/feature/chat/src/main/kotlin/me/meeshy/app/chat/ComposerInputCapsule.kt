package me.meeshy.app.chat

import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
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
    holdState: ComposerHoldState? = null,
) {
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
                    if (showMic) ComposerMicDoor(iconTint = iconTint, onRequestVoice = onRequestVoice, holdState = holdState)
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

/**
 * Le micro du champ. Tenu par une zone de maintien ([holdState]), il ne porte aucun geste TACTILE lui-même : il publie sa
 * place, et la rangée qui le contient joue le maintien (iOS `ComposerMicHoldDoor`, #24433). Le lecteur d'écran l'active
 * comme un bouton, et un clavier matériel ou un D-pad l'atteignent et l'activent comme un bouton : tous lancent une prise
 * mains libres. Quitter le champ efface sa place : un appui là où il était ne démarre rien.
 */
@Composable
private fun ComposerMicDoor(iconTint: Color, onRequestVoice: () -> Unit, holdState: ComposerHoldState?) {
    val micLabel = stringResource(R.string.chat_record_voice)
    if (holdState != null) {
        DisposableEffect(holdState) { onDispose { holdState.micBounds = null } }
    }
    val keyboard = remember { MutableInteractionSource() }
    val gesture = if (holdState == null) {
        Modifier.clickable(role = Role.Button, onClick = onRequestVoice)
    } else {
        Modifier.composerMicHoldDoor(holdState)
            .onKeyEvent { event ->
                if (event.key !in MIC_ACTIVATION_KEYS) return@onKeyEvent false
                if (event.type == KeyEventType.KeyUp) onRequestVoice()
                true
            }
            .focusable(interactionSource = keyboard)
            .indication(keyboard, LocalIndication.current)
            .semantics {
                role = Role.Button
                onClick { onRequestVoice(); true }
            }
    }
    Box(
        modifier = Modifier
            .size(ComposerOneLineGeometry.FIELD_DOOR_DP.dp)
            .clip(CircleShape)
            .then(gesture)
            .semantics { contentDescription = micLabel },
        contentAlignment = Alignment.Center,
    ) {
        Icon(MeeshyIcons.Mic, contentDescription = null, tint = iconTint, modifier = Modifier.size(19.dp))
    }
}

/** Les touches qui activent un bouton au clavier ou au D-pad, comme `clickable`. */
private val MIC_ACTIVATION_KEYS = setOf(Key.Enter, Key.NumPadEnter, Key.DirectionCenter, Key.Spacebar)
