package me.meeshy.app.calls

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.delay
import me.meeshy.feature.calls.R
import me.meeshy.sdk.call.PendingVoicemailStore
import me.meeshy.sdk.model.call.CallEndedChoice
import me.meeshy.sdk.model.call.CallEndedChoices
import me.meeshy.sdk.model.call.CallReducedEnding
import me.meeshy.sdk.model.call.CallVoicemailOffer
import me.meeshy.sdk.model.call.CallVoicemailOfferLaw
import me.meeshy.sdk.model.call.EndedCallFacts
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyMotionRecipe
import me.meeshy.ui.theme.MeeshyMotionToken
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshySpacing

/** Le pont de l'écran de fin vers [PendingVoicemailStore] : la demande survit à l'écran et rejoint la conversation. */
@HiltViewModel
class CallVoicemailViewModel @Inject constructor(
    private val store: PendingVoicemailStore,
) : ViewModel() {
    fun leave(offer: CallVoicemailOffer) = store.leave(offer)
}

/** L'offre « Laisser un message » de l'appel qui vient de finir (#21180) ; `null` quand la loi n'en propose pas. */
@Composable
internal fun rememberCallVoicemailOffer(state: CallUiState, viewModel: CallViewModel, config: CallConfig): CallVoicemailOffer? {
    val call = viewModel.activeConfig.takeUnless { it == CallConfig.EMPTY } ?: config
    val reading by viewModel.voicemailSeal.reading.collectAsState()
    return remember(state.isEnded, state.endReason, state.durationLabel, viewModel.activeCallId, reading) {
        endedVoicemailOffer(state, viewModel, call)
    }
}

private fun endedVoicemailOffer(state: CallUiState, viewModel: CallViewModel, call: CallConfig): CallVoicemailOffer? {
    if (!state.isEnded) return null
    return CallVoicemailOfferLaw.offer(
        EndedCallFacts(
            reason = state.endReason,
            isOutgoing = call.isOutgoing,
            isGroupCall = viewModel.isGroupCall,
            wasConnected = state.durationLabel != null,
            conversationId = call.conversationId,
            callId = viewModel.activeCallId,
            isSealed = viewModel.voicemailSeal.reading.value.sealedIn(call.conversationId),
        ),
    )
}

/**
 * #25692 — l'appel qui vient de finir PROPOSE-t-il quelque chose (« Réessayer », « Laisser un message ») ? Lu hors de
 * l'écran d'appel par l'hôte de l'appel réduit : si oui, la vignette ne dit pas la fin, l'écran de fin se reprend.
 */
fun CallViewModel.endProposes(): Boolean {
    val ended = this.state.value
    if (!ended.isEnded) return false
    return CallReducedEnding.endProposes(ended.canRetry, endedVoicemailOffer(ended, this, activeConfig))
}

/** L'offre telle que l'écran la montre : retirée après [CallVoicemailOfferLaw.OFFER_MILLIS], même si le panneau reste. */
@Composable
internal fun rememberShownVoicemailOffer(offer: CallVoicemailOffer?): CallVoicemailOffer? {
    var shown by remember(offer) { mutableStateOf(offer != null) }
    LaunchedEffect(offer) {
        if (offer == null) return@LaunchedEffect
        delay(CallVoicemailOfferLaw.OFFER_MILLIS)
        shown = false
    }
    return offer?.takeIf { shown }
}

/**
 * La rangée de fin d'appel (iOS `CallEndedActions` / `CallVoicemailPanel.offerRow`) : deux capsules du même gabarit,
 * l'action utile à gauche, « Fermer » à droite. Rien quand la loi [CallEndedChoices] ne propose rien. Un état de la rangée
 * cède la place au suivant en fondu enchaîné sur le jeton `morph` (iOS `.animation(.morph)` + `.transition(.opacity)`) : le
 * retrait de l'offre de message fait paraître « Réessayer » sans saut ; fondu court quand on réduit les animations.
 */
@Composable
internal fun CallEndedChoicesRow(
    choices: List<CallEndedChoice>,
    onRetry: () -> Unit,
    onLeave: () -> Unit,
    onClose: () -> Unit,
) {
    val reduceMotion = rememberCallReduceMotion()
    AnimatedContent(
        targetState = choices,
        transitionSpec = {
            meeshyContentTransform(reduceMotion, fadeIn(CHOICES_MORPH) togetherWith fadeOut(CHOICES_MORPH))
                .using(SizeTransform(clip = false))
        },
        contentAlignment = Alignment.Center,
        label = "call-ended-choices",
    ) { shown ->
        if (shown.isNotEmpty()) CallEndedChoicesPills(shown, onRetry = onRetry, onLeave = onLeave, onClose = onClose)
    }
}

@Composable
private fun CallEndedChoicesPills(
    choices: List<CallEndedChoice>,
    onRetry: () -> Unit,
    onLeave: () -> Unit,
    onClose: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.lg),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        choices.forEach { choice ->
            when (choice) {
                CallEndedChoice.Retry -> CallEndedGlassCapsule(
                    label = stringResource(R.string.call_action_retry),
                    icon = MeeshyIcons.Refresh,
                    tint = CallPalette.Accept,
                    onClick = onRetry,
                    modifier = Modifier.weight(1f, fill = false),
                )
                CallEndedChoice.LeaveMessage -> CallEndedGlassCapsule(
                    label = stringResource(R.string.call_action_leave_voicemail),
                    icon = MeeshyIcons.Mic,
                    tint = CallPalette.Accept,
                    onClick = onLeave,
                    modifier = Modifier.weight(1f, fill = false),
                )
                CallEndedChoice.Close -> CallEndedGlassCapsule(
                    label = stringResource(R.string.call_action_close),
                    icon = MeeshyIcons.Close,
                    tint = CallPalette.Decline,
                    onClick = onClose,
                )
            }
        }
    }
}

/** Le ressort `morph` de la table (iOS `MeeshyMotion.morph`), en spec finie pour le fondu enchaîné de la rangée. */
private val CHOICES_MORPH = MeeshyMotionRecipe.resolve(MeeshyMotionToken.Morph, reduce = false).let { values ->
    MeeshyMotion.springFor<Float>(requireNotNull(values.response), requireNotNull(values.damping))
}

/**
 * Une capsule de la fin d'appel (iOS `meeshyGlass(in: Capsule(), tint:, isInteractive: true)`) : le verre de l'appel
 * teinté, icône et libellé blancs, 48 dp de haut, lue comme un bouton par TalkBack. Le libellé est à 14 sp : iOS part de 16 pt
 * et descend jusqu'à 12,8 (`minimumScaleFactor(0.8)`) ; à 14 sp, les deux capsules tiennent côte à côte sur 360 dp.
 */
@Composable
internal fun CallEndedGlassCapsule(
    label: String,
    icon: ImageVector,
    tint: Color,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    CallGlassPlate(
        shape = CircleShape,
        tint = tint,
        liquid = true,
        modifier = modifier
            .defaultMinSize(minHeight = 48.dp)
            .clickable(onClickLabel = label, role = Role.Button, onClick = onClick),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.md),
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(icon, contentDescription = null, tint = CallPalette.inkOn(tint), modifier = Modifier.size(CAPSULE_ICON))
            Text(
                text = label,
                style = MaterialTheme.typography.bodyMedium,
                fontSize = MeeshyFontSize.label,
                fontWeight = FontWeight.SemiBold,
                color = CallPalette.inkOn(tint),
                maxLines = 1,
                softWrap = false,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

private val CAPSULE_ICON = 20.dp
