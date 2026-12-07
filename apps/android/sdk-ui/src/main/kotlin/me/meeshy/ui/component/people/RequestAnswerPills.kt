package me.meeshy.ui.component.people

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonSize
import me.meeshy.ui.theme.MeeshySpacing

/** Les étiquettes de test des deux réponses à une demande reçue. */
public object RequestAnswerPillsTags {
    public const val DECLINE: String = "request-answer-decline"
    public const val ACCEPT: String = "request-answer-accept"
}

/**
 * LES DEUX RÉPONSES À UNE DEMANDE REÇUE, EN TOUTES LETTRES (vue Amis v3, O2, #22741) : « Refuser » en pastille douce puis
 * « Accepter » en pastille principale — deux boutons du kit, lisibles, à la place des deux ronds à glyphe. Chacun se lit
 * à TalkBack par sa phrase complète ([declineDescription], [acceptDescription] : « Accepter la demande de Léa »), et
 * garde la cible de 48 dp du bouton du kit.
 *
 * [accept] remplace la pastille « Accepter » quand accepter demande un autre geste (le rituel du Sang).
 */
@Composable
public fun RequestAnswerPills(
    acceptLabel: String,
    declineLabel: String,
    acceptDescription: String,
    declineDescription: String,
    onAccept: () -> Unit,
    onDecline: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    accept: (@Composable () -> Unit)? = null,
) {
    Row(
        modifier = modifier,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        MeeshyButton(
            title = declineLabel,
            onClick = onDecline,
            modifier = Modifier.testTag(RequestAnswerPillsTags.DECLINE).spokenAs(declineLabel, declineDescription, enabled, onDecline),
            kind = MeeshyButtonKind.Tinted,
            size = MeeshyButtonSize.S36,
            enabled = enabled,
        )
        if (accept != null) {
            accept()
        } else {
            MeeshyButton(
                title = acceptLabel,
                onClick = onAccept,
                modifier = Modifier.testTag(RequestAnswerPillsTags.ACCEPT).spokenAs(acceptLabel, acceptDescription, enabled, onAccept),
                kind = MeeshyButtonKind.Primary,
                size = MeeshyButtonSize.S36,
                enabled = enabled,
            )
        }
    }
}

/**
 * Le bouton se lit par sa phrase complète, en UN élément ; son libellé court, celui qu'on voit, reste son texte (la
 * phrase a la priorité à la lecture).
 */
private fun Modifier.spokenAs(label: String, description: String, enabled: Boolean, action: () -> Unit): Modifier = clearAndSetSemantics {
    text = AnnotatedString(label)
    contentDescription = description
    role = Role.Button
    if (enabled) {
        onClick {
            action()
            true
        }
    } else {
        disabled()
    }
}
