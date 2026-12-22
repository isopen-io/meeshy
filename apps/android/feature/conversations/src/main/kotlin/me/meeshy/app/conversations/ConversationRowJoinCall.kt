package me.meeshy.app.conversations

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.background
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import me.meeshy.feature.conversations.R
import me.meeshy.sdk.model.call.ActiveCallIdentity
import me.meeshy.ui.motion.bounceOnAppear
import me.meeshy.ui.motion.pressable
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing

/** Quand la ligne propose « Rejoindre » l'appel en cours de la conversation. */
internal object ConversationRowJoinCall {

    /**
     * Visible dès qu'un appel est en cours là, sauf si la ligne est verrouillée (son contenu est
     * masqué : on ne révèle pas qu'un appel y a lieu) ou si le pair est en train d'écrire (la rangée
     * dit déjà la frappe : un seul signal vivant à la fois).
     */
    fun isVisible(
        callInProgress: Boolean,
        isLocked: Boolean,
        isTyping: Boolean,
        presence: ActiveCallIdentity.Presence = ActiveCallIdentity.Presence.NotIn,
    ): Boolean = callInProgress && !isLocked && !isTyping && presence.showsListChip

    /** L'appareil est déjà dans l'appel : la ligne le dit (VoiceOver/TalkBack) et le geste ramène l'écran d'appel (#24244). */
    fun isInTheCall(presence: ActiveCallIdentity.Presence): Boolean = presence == ActiveCallIdentity.Presence.InTheCall
}

/** Le bouton « Rejoindre » à droite de la ligne du titre, à la place des non-lus (iOS `joinLiveCallButton`). */
@Composable
internal fun ConversationRowJoinButton(accent: Color, onClick: () -> Unit, inTheCall: Boolean = false) {
    val description = stringResource(if (inTheCall) R.string.row_in_call_a11y else R.string.row_join_call_a11y)
    val backHint = stringResource(R.string.row_in_call_back_hint)
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .bounceOnAppear()
            .padding(start = MeeshySpacing.sm)
            .heightIn(min = JOIN_TOUCH_HEIGHT)
            .pressable()
            .clickable(role = Role.Button, onClick = onClick)
            .semantics {
                role = Role.Button
                contentDescription = description
                if (inTheCall) stateDescription = backHint
            },
    ) {
        Text(
            text = stringResource(R.string.row_join_call),
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.SemiBold,
            color = MeeshyPalette.White,
            modifier = Modifier
                .clip(CircleShape)
                .background(accent)
                .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.xs),
        )
    }
}

private val JOIN_TOUCH_HEIGHT = 44.dp
