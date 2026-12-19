package me.meeshy.app.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import java.text.NumberFormat
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.conversationinfo.ConversationTypeKind
import me.meeshy.sdk.model.game.GameGroupChallengeLaw
import me.meeshy.sdk.model.game.GroupChallengeChoiceFailure
import me.meeshy.sdk.model.game.GroupChallengeOffer
import me.meeshy.sdk.model.game.GroupChallengeProgressView
import me.meeshy.sdk.model.game.GroupChallengeRefusal
import me.meeshy.sdk.model.game.GroupChallengeView
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyOpacity
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * La section « Défi du groupe » de la fiche Conversation (#21074, iso de `ConversationGroupChallengeSection` iOS),
 * montée sous les épinglés. Elle se tait hors d'un groupe, sous « Jeu masqué » et tant qu'aucune semaine n'est lue.
 *
 * L'AVANCÉE (#21212, iso d'iOS #21193) : sous le défi choisi, une barre commune (décorative, cachée à TalkBack) et UNE
 * phrase qui dit le groupe et ma part — c'est elle que TalkBack lit. Fini, le défi se dit relevé ; le signe des aïeux
 * ne paraît qu'à qui a contribué. Personne n'est nommé : la passerelle ne sert la part de personne d'autre.
 */
@Composable
internal fun ConversationGroupChallengeSection(
    conversationId: String,
    kind: ConversationTypeKind?,
    accentColor: Color,
    viewModel: ConversationGroupChallengeViewModel = hiltViewModel(key = "conversation-group-challenge"),
) {
    LaunchedEffect(conversationId, kind) { viewModel.start(conversationId, kind) }
    val state by viewModel.state.collectAsStateWithLifecycle()
    ConversationGroupChallengeContent(
        state = state,
        accentColor = accentColor,
        onChoose = viewModel::choose,
    )
}

/** Le rendu, sans ViewModel : la vue que la loi rend, le hors-ligne et ce qu'un choix refusé dit. */
@Composable
internal fun ConversationGroupChallengeContent(
    state: ConversationGroupChallengeState,
    accentColor: Color,
    onChoose: (String) -> Unit,
) {
    val haptics = LocalHapticFeedback.current
    when (val view = state.view) {
        GroupChallengeView.Hidden -> Unit
        is GroupChallengeView.Chosen -> GroupChallengeFrame(state.feedback) {
            GroupChallengeChosenCard(view.offer, view.progress, accentColor)
        }
        is GroupChallengeView.Choose -> GroupChallengeFrame(state.feedback) {
            Text(
                text = stringResource(R.string.group_challenge_intro),
                fontSize = MeeshyFontSize.small,
                color = MeeshyTheme.tokens.textSecondary,
            )
            val enabled = state.online && !state.busy
            view.proposals.forEach { offer ->
                GroupChallengeOfferButton(offer = offer, enabled = enabled) {
                    haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                    onChoose(offer.key)
                }
            }
            if (!state.online) {
                Text(
                    text = stringResource(R.string.group_challenge_offline),
                    fontSize = MeeshyFontSize.small,
                    color = MeeshyTheme.tokens.textSecondary,
                    modifier = Modifier.testTag("conversation-group-challenge-offline"),
                )
            }
        }
    }
}

@Composable
private fun GroupChallengeFrame(feedback: GroupChallengeChoiceFailure?, rows: @Composable () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.sm)
            .testTag("conversation-group-challenge"),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        Text(
            text = stringResource(R.string.group_challenge_section).uppercase(LocalConfiguration.current.locales[0]),
            fontSize = MeeshyFontSize.small,
            fontWeight = FontWeight.SemiBold,
            color = MeeshyTheme.tokens.textSecondary,
            modifier = Modifier.semantics { heading() },
        )
        rows()
        // Un choix qui ne passe pas se dit aussi à TalkBack, qui ne voit pas la ligne paraître.
        feedback?.let {
            Text(
                text = groupChallengeFeedbackText(it),
                fontSize = MeeshyFontSize.small,
                color = MeeshyTheme.tokens.textSecondary,
                modifier = Modifier
                    .semantics { liveRegion = LiveRegionMode.Polite }
                    .testTag("conversation-group-challenge-feedback"),
            )
        }
    }
}

/** Les deux lignes d'un défi : son nom, puis la part de chacun et la cible commune. */
@Composable
private fun GroupChallengeOfferLines(name: String, targets: String) {
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs)) {
        Text(
            text = name,
            fontSize = MeeshyFontSize.label,
            fontWeight = FontWeight.SemiBold,
            color = MeeshyTheme.tokens.textPrimary,
        )
        Text(text = targets, fontSize = MeeshyFontSize.small, color = MeeshyTheme.tokens.textSecondary)
    }
}

@Composable
private fun GroupChallengeOfferButton(offer: GroupChallengeOffer, enabled: Boolean, onPick: () -> Unit) {
    val name = groupChallengeName(offer.key)
    val targets = groupChallengeTargets(offer)
    val label = stringResource(R.string.group_challenge_choose, name)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clip(RoundedCornerShape(MeeshySpacing.smPlus))
            .background(MeeshyTheme.tokens.textPrimary.copy(alpha = 0.06f))
            .clickable(enabled = enabled, onClick = onPick)
            .alpha(if (enabled) 1f else 0.5f)
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.md)
            .clearAndSetSemantics {
                contentDescription = label
                stateDescription = targets
                role = Role.Button
                if (enabled) onClick(label = label) { onPick(); true } else disabled()
            }
            .testTag("conversation-group-challenge-offer-${offer.key}"),
    ) {
        GroupChallengeOfferLines(name = name, targets = targets)
    }
}

/**
 * Le défi retenu. Avec son avancée, il se nomme puis dit où en est le groupe ; sans (une passerelle qui ne la sert
 * pas), il garde sa ligne de cibles.
 */
@Composable
private fun GroupChallengeChosenCard(offer: GroupChallengeOffer, progress: GroupChallengeProgressView?, accentColor: Color) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, accentColor, RoundedCornerShape(MeeshySpacing.smPlus))
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.md)
            .semantics(mergeDescendants = true) {}
            .testTag("conversation-group-challenge-chosen-${offer.key}"),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        Text(
            text = stringResource(R.string.group_challenge_chosen),
            fontSize = MeeshyFontSize.small,
            fontWeight = FontWeight.SemiBold,
            color = accentColor,
        )
        if (progress == null) {
            GroupChallengeOfferLines(name = groupChallengeName(offer.key), targets = groupChallengeTargets(offer))
        } else {
            Text(
                text = groupChallengeName(offer.key),
                fontSize = MeeshyFontSize.label,
                fontWeight = FontWeight.SemiBold,
                color = MeeshyTheme.tokens.textPrimary,
            )
            GroupChallengeProgressLines(progress = progress, accentColor = accentColor)
        }
    }
}

/** La barre commune, puis la phrase du groupe et de ma part ; fini, le défi relevé, et le signe à qui a contribué. */
@Composable
private fun GroupChallengeProgressLines(progress: GroupChallengeProgressView, accentColor: Color) {
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs)) {
        GroupChallengeProgressBar(ratio = progress.ratio, accentColor = accentColor)
        Text(
            text = groupChallengeProgressText(progress),
            fontSize = MeeshyFontSize.small,
            color = MeeshyTheme.tokens.textMuted,
            modifier = Modifier.testTag("conversation-group-challenge-progress"),
        )
        if (progress.done) {
            Text(
                text = stringResource(R.string.group_challenge_done),
                fontSize = MeeshyFontSize.small,
                fontWeight = FontWeight.SemiBold,
                color = accentColor,
                modifier = Modifier.testTag("conversation-group-challenge-done"),
            )
        }
        if (progress.sign) {
            Text(
                text = stringResource(R.string.group_challenge_sign),
                fontSize = MeeshyFontSize.small,
                color = MeeshyTheme.tokens.textPrimary,
                modifier = Modifier.testTag("conversation-group-challenge-sign"),
            )
        }
    }
}

/** Décorative : la phrase dit déjà l'avancée. Aucune animation de largeur, la barre se pose à sa valeur. */
@Composable
private fun GroupChallengeProgressBar(ratio: Double, accentColor: Color) {
    val shape = RoundedCornerShape(percent = 50)
    Box(
        modifier = Modifier
            .padding(top = MeeshySpacing.xxs)
            .fillMaxWidth()
            .height(6.dp)
            .clip(shape)
            .background(MeeshyTheme.tokens.textPrimary.copy(alpha = MeeshyOpacity.faint))
            .clearAndSetSemantics {},
    ) {
        Box(
            modifier = Modifier
                .fillMaxHeight()
                .fillMaxWidth(ratio.coerceIn(0.0, 1.0).toFloat())
                .clip(shape)
                .background(accentColor),
        )
    }
}

/** Un défi qu'un serveur plus récent servirait, et que ce client ne connaît pas, garde un nom générique. */
@Composable
private fun groupChallengeName(key: String): String = stringResource(
    when (GameGroupChallengeLaw.namedTemplate(key)) {
        "group-messages" -> R.string.group_challenge_template_group_messages
        "group-voice" -> R.string.group_challenge_template_group_voice
        "group-reactions" -> R.string.group_challenge_template_group_reactions
        "group-prism" -> R.string.group_challenge_template_group_prism
        else -> R.string.group_challenge_template_unknown
    },
)

@Composable
private fun groupChallengeTargets(offer: GroupChallengeOffer): String {
    val format = NumberFormat.getIntegerInstance(LocalConfiguration.current.locales[0])
    return stringResource(R.string.group_challenge_targets, format.format(offer.partTarget), format.format(offer.commonTarget))
}

/** Une phrase, lue telle quelle par TalkBack : le groupe, puis ma part, chacun contre sa cible. */
@Composable
private fun groupChallengeProgressText(progress: GroupChallengeProgressView): String {
    val format = NumberFormat.getIntegerInstance(LocalConfiguration.current.locales[0])
    return stringResource(
        R.string.group_challenge_progress,
        format.format(progress.total),
        format.format(progress.commonTarget),
        format.format(progress.mine),
        format.format(progress.partTarget),
    )
}

@Composable
private fun groupChallengeFeedbackText(feedback: GroupChallengeChoiceFailure): String = stringResource(
    when (feedback) {
        is GroupChallengeChoiceFailure.Refused -> when (feedback.reason) {
            GroupChallengeRefusal.NOT_MEMBER -> R.string.group_challenge_refusal_not_member
            GroupChallengeRefusal.NOT_A_GROUP -> R.string.group_challenge_refusal_not_a_group
            GroupChallengeRefusal.ALREADY_CHOSEN -> R.string.group_challenge_refusal_already_chosen
            GroupChallengeRefusal.NOT_OFFERED -> R.string.group_challenge_refusal_not_offered
            null -> R.string.group_challenge_refusal_generic
        }
        GroupChallengeChoiceFailure.Other -> R.string.group_challenge_refusal_generic
    },
)
