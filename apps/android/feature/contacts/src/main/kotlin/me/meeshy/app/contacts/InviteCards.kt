package me.meeshy.app.contacts

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.Sms
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.friend.EmailAddressVerdict
import me.meeshy.sdk.model.friend.InviteAddressRules
import me.meeshy.sdk.model.friend.PhoneNumberVerdict
import me.meeshy.ui.component.chrome.MeeshyGlassSurface
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Les cartes « Inviter par e-mail » et « Inviter par SMS » (Découvrir, et dépliées sous la recherche de la vue
 * Amis). Envoyer reste désactivé tant que [InviteAddressRules] refuse la valeur ; l'aide sous le champ dit
 * pourquoi, une fois une `@` tapée ou le champ quitté, et TalkBack l'annonce.
 */
@Composable
internal fun EmailInviteCard(
    emailText: String,
    ownEmail: String?,
    isSending: Boolean,
    onEmailChanged: (String) -> Unit,
    onSend: () -> Unit,
) {
    var focusLeft by remember { mutableStateOf(false) }
    val verdict = InviteAddressRules.email(emailText, ownEmail)
    val help = when {
        !InviteAddressRules.showsEmailHelp(emailText, ownEmail, focusLeft) -> null
        verdict == EmailAddressVerdict.OWN_ADDRESS -> stringResource(R.string.contacts_invite_email_own)
        else -> stringResource(R.string.contacts_invite_email_incomplete)
    }
    InviteCard(Icons.Filled.Email, stringResource(R.string.contacts_discover_email_title)) {
        InviteField(
            value = emailText,
            onValueChange = onEmailChanged,
            placeholder = stringResource(R.string.contacts_discover_email_placeholder),
            keyboardOptions = KeyboardOptions(
                keyboardType = KeyboardType.Email,
                capitalization = KeyboardCapitalization.None,
                autoCorrectEnabled = false,
            ),
            send = InviteSend(
                label = stringResource(R.string.contacts_discover_email_send),
                description = stringResource(R.string.contacts_discover_email_send_a11y),
                enabled = verdict == EmailAddressVerdict.VALID && !isSending,
                disabledReason = stringResource(R.string.contacts_invite_email_send_disabled_a11y)
                    .takeIf { verdict != EmailAddressVerdict.VALID },
            ),
            help = help,
            onFocusLeft = { focusLeft = true },
            onSend = onSend,
        )
    }
}

@Composable
internal fun SmsInviteCard(phoneText: String, onPhoneChanged: (String) -> Unit, onSend: () -> Unit) {
    var focusLeft by remember { mutableStateOf(false) }
    val valid = InviteAddressRules.phone(phoneText) == PhoneNumberVerdict.VALID
    InviteCard(Icons.Filled.Sms, stringResource(R.string.contacts_discover_sms_title)) {
        InviteField(
            value = phoneText,
            onValueChange = onPhoneChanged,
            placeholder = stringResource(R.string.contacts_discover_sms_placeholder),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
            send = InviteSend(
                label = stringResource(R.string.contacts_discover_sms_send),
                description = stringResource(R.string.contacts_discover_sms_send_a11y),
                enabled = valid,
                disabledReason = stringResource(R.string.contacts_invite_sms_send_disabled_a11y).takeIf { !valid },
            ),
            help = stringResource(R.string.contacts_invite_phone_incomplete)
                .takeIf { InviteAddressRules.showsPhoneHelp(phoneText, focusLeft) },
            onFocusLeft = { focusLeft = true },
            onSend = onSend,
        )
    }
}

/** Le bouton Envoyer d'une carte : désactivé, il dit à TalkBack ce qui manque ([disabledReason]). */
private data class InviteSend(
    val label: String,
    val description: String,
    val enabled: Boolean,
    val disabledReason: String?,
)

@Composable
private fun InviteCard(icon: ImageVector, title: String, content: @Composable () -> Unit) {
    MeeshyGlassSurface(
        modifier = Modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.lg),
        shape = RoundedCornerShape(MeeshyRadius.lg),
    ) {
        Column(
            modifier = Modifier.padding(MeeshySpacing.mdPlus),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.smPlus),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus)) {
                Icon(icon, contentDescription = null, tint = MeeshyTheme.tokens.textPrimary, modifier = Modifier.size(18.dp))
                Text(title, fontSize = MeeshyFontSize.label, fontWeight = FontWeight.SemiBold, color = MeeshyTheme.tokens.textPrimary)
            }
            content()
        }
    }
}

@Composable
private fun InviteField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    keyboardOptions: KeyboardOptions,
    send: InviteSend,
    help: String?,
    onFocusLeft: () -> Unit,
    onSend: () -> Unit,
) {
    val tokens = MeeshyTheme.tokens
    var hadFocus by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.smPlus)) {
            Box(
                modifier = Modifier
                    .weight(1f)
                    .background(tokens.inputBackground, RoundedCornerShape(MeeshyRadius.sm))
                    .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.smPlus),
            ) {
                if (value.isEmpty()) Text(placeholder, color = tokens.textMuted, fontSize = MeeshyFontSize.label)
                BasicTextField(
                    value = value,
                    onValueChange = onValueChange,
                    singleLine = true,
                    textStyle = TextStyle(color = tokens.textPrimary, fontSize = MeeshyFontSize.label),
                    cursorBrush = SolidColor(MeeshyPalette.Indigo500),
                    keyboardOptions = keyboardOptions,
                    modifier = Modifier
                        .fillMaxWidth()
                        .onFocusChanged { focus ->
                            if (focus.isFocused) hadFocus = true else if (hadFocus) onFocusLeft()
                        },
                )
            }
            SendCapsule(send, onSend)
        }
        // Toujours posée (repliée quand vide) : la région vivante existe AVANT l'aide, TalkBack annonce son texte.
        Text(
            text = help.orEmpty(),
            color = tokens.errorInk,
            fontSize = MeeshyFontSize.caption,
            modifier = Modifier
                .then(if (help == null) Modifier.height(0.dp) else Modifier)
                .padding(horizontal = MeeshySpacing.xs)
                .semantics { liveRegion = LiveRegionMode.Polite },
        )
    }
}

@Composable
private fun SendCapsule(send: InviteSend, onSend: () -> Unit) {
    Box(
        modifier = Modifier
            .heightIn(min = MeeshyControlSize.minTouchTarget)
            .alpha(if (send.enabled) 1f else DISABLED_ALPHA)
            .background(MeeshyPalette.Indigo500, RoundedCornerShape(MeeshyRadius.pill))
            .clickable(enabled = send.enabled, role = Role.Button, onClick = onSend)
            .padding(horizontal = MeeshySpacing.mdPlus)
            .semantics {
                contentDescription = send.description
                send.disabledReason?.takeIf { !send.enabled }?.let { stateDescription = it }
            },
        contentAlignment = Alignment.Center,
    ) {
        Text(send.label, color = Color.White, fontSize = MeeshyFontSize.caption, fontWeight = FontWeight.SemiBold)
    }
}

/** Le lien que porte le SMS quand le compte n'a aucun lien de parrainage utilisable. */
internal const val SMS_DOWNLOAD_URL = "https://meeshy.me/download"

/** Le lien du SMS : celui de parrainage du compte s'il existe, sinon la page de téléchargement. */
internal fun smsInviteLink(referralLink: String?): String = referralLink?.takeIf { it.isNotBlank() } ?: SMS_DOWNLOAD_URL

/**
 * Ouvre l'application SMS sur [phoneNumber] (rogné) avec le message traduit et le lien de [smsInviteLink] ;
 * `false` quand aucune application ne répond (jamais de plantage).
 */
internal fun sendSmsInvite(context: Context, phoneNumber: String, referralLink: String?): Boolean =
    try {
        val message = context.getString(R.string.contacts_invite_sms_message, smsInviteLink(referralLink))
        context.startActivity(
            Intent(Intent.ACTION_SENDTO, Uri.fromParts("smsto", phoneNumber.trim(), null))
                .putExtra("sms_body", message)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        true
    } catch (_: ActivityNotFoundException) {
        false
    }
