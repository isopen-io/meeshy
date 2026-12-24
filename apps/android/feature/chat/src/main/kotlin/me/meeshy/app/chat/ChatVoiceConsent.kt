package me.meeshy.app.chat

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import me.meeshy.feature.chat.R
import me.meeshy.sdk.attachment.TranscriptionConsentRefusal
import me.meeshy.sdk.attachment.TranscriptionConsentRefusals
import me.meeshy.sdk.model.composer.PendingAttachmentType
import me.meeshy.sdk.model.composer.PendingAttachmentsState
import me.meeshy.sdk.model.media.OutgoingAttachmentRules
import me.meeshy.sdk.voice.VoiceConsentGateProviding
import me.meeshy.ui.component.bubble.BubbleContent

/**
 * Le consentement vocal vu du fil (iOS `ConversationViewModel.voiceConsentMissing` + `grantVoiceAutoTranslationConsent`) :
 * lu au chargement et RELU à chaque retour au premier plan — un consentement donné dans les Réglages retire aussitôt la
 * note sous mes vocaux. L'octroi depuis le popup d'envoi est OPTIMISTE : la note tombe avant la réponse, et un octroi
 * refusé la restaure et le dit ([grantFailures]). Le popup d'envoi ne se propose qu'une fois par ouverture du fil ; un
 * « Transcrire » refusé faute d'accord ([refusal]) l'ouvre aussi, et la demande repart une fois l'accord CONFIRMÉ.
 */
@HiltViewModel
class ChatVoiceConsentViewModel @Inject constructor(
    private val gate: VoiceConsentGateProviding,
    private val refusals: TranscriptionConsentRefusals,
) : ViewModel() {

    private val _missing = MutableStateFlow(false)
    val missing: StateFlow<Boolean> = _missing.asStateFlow()

    private val _grantFailures = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    val grantFailures: SharedFlow<Unit> = _grantFailures.asSharedFlow()

    /** La transcription qui attend l'accord ; `null` : aucune. */
    val refusal: StateFlow<TranscriptionConsentRefusal?> = refusals.refusal

    private val _granting = MutableStateFlow(false)

    /** L'accord donné depuis l'envoi se règle : le popup reste ouvert et muet, l'envoi est déjà décidé. */
    val granting: StateFlow<Boolean> = _granting.asStateFlow()

    private var promptedThisSession = false
    private var reading: Job? = null

    fun refresh() {
        reading?.cancel()
        if (gate.isKnownGranted) {
            _missing.value = false
            return
        }
        reading = viewModelScope.launch { _missing.value = gate.fetchMissing() }
    }

    /** `true` quand l'envoi doit d'abord proposer le consentement : un audio part, il manque, et le fil ne l'a pas proposé. */
    fun claimSendPrompt(hasAudio: Boolean): Boolean {
        if (!OutgoingAttachmentRules.shouldPromptVoiceConsent(hasAudio, _missing.value, promptedThisSession)) return false
        promptedThisSession = true
        return true
    }

    /**
     * Accorde, puis [andSend] : la passerelle lit l'accord en traitant le vocal, il doit donc l'y précéder. L'envoi n'en
     * dépend pas — refus, panne ou silence au-delà de [SEND_WAITS_AT_MOST_MS], le vocal part. Un seul envoi attend à la
     * fois : le popup reste devant le fil ([granting]), qu'on ne quitte ni ne modifie avant que le vocal soit parti.
     */
    fun grantThenSend(andSend: () -> Unit) {
        if (!_granting.compareAndSet(expect = false, update = true)) return
        val granted = grant()
        viewModelScope.launch {
            withTimeoutOrNull(SEND_WAITS_AT_MOST_MS) { granted.join() }
            _granting.value = false
            andSend()
        }
    }

    /** Accorde, puis relance une fois la transcription refusée ; un octroi refusé l'abandonne. */
    fun grantThenTranscribe(refusal: TranscriptionConsentRefusal) {
        val granting = grant()
        viewModelScope.launch {
            if (granting.await()) refusals.resume(refusal) else refusals.dismiss()
        }
    }

    fun dismissRefusal() = refusals.dismiss()

    override fun onCleared() = refusals.dismiss()

    private fun grant(): Deferred<Boolean> {
        reading?.cancel()
        val before = _missing.value
        _missing.value = false
        return viewModelScope.async {
            try {
                gate.grant()
                true
            } catch (cancellation: CancellationException) {
                throw cancellation
            } catch (_: Exception) {
                _missing.value = before
                _grantFailures.tryEmit(Unit)
                false
            }
        }
    }

    private companion object {
        const val SEND_WAITS_AT_MOST_MS = 2_000L
    }
}

/**
 * Ce que l'écran du fil sait du consentement vocal : [missing] alimente la note sous MES vocaux, [openSettings] ouvre la
 * configuration de la voix (gestion du profil, ou l'assistant), [claimSendPrompt], [grantThenSend] et [granting] portent le
 * popup d'envoi.
 * Un fil chiffré de bout en bout reçoit [NONE] : le serveur n'y transcrit rien, il n'y a aucun accord à demander.
 */
@Immutable
internal class ChatVoiceConsentBinding(
    val missing: Boolean,
    val openSettings: () -> Unit,
    val claimSendPrompt: (hasAudio: Boolean) -> Boolean,
    val grantThenSend: (andSend: () -> Unit) -> Unit,
    val granting: Boolean = false,
) {
    companion object {
        val NONE = ChatVoiceConsentBinding(missing = false, openSettings = {}, claimSendPrompt = { false }, grantThenSend = { send -> send() })
    }
}

/** La note de consentement ne se pose que sur MON message qui porte un audio ; toute autre bulle reste la même instance. */
internal fun BubbleContent.withVoiceConsent(missing: Boolean): BubbleContent =
    if (!isOutgoing || audios.isEmpty() || voiceConsentMissing == missing) this else copy(voiceConsentMissing = missing)

internal val PendingAttachmentsState.hasAudio: Boolean get() = items.any { it.type == PendingAttachmentType.AUDIO }

/**
 * Le popup de l'envoi d'un audio sans consentement (iOS `ConversationVoiceConsentAlert`) : « Activer » accorde puis envoie,
 * « Plus tard » envoie tel quel, « Configurer » ouvre la configuration de la voix sans rien envoyer — le plateau reste
 * intact, le vocal attend. Refermé sans choix ([onDismiss]), rien ne part : le prochain envoi part sans popup. [granting] :
 * l'accord est en route, plus aucun choix ne se prend et le popup ne se ferme pas.
 */
@Composable
internal fun ChatVoiceConsentDialog(
    onAccept: () -> Unit,
    onLater: () -> Unit,
    onConfigure: () -> Unit,
    onDismiss: () -> Unit,
    granting: Boolean = false,
) {
    AlertDialog(
        onDismissRequest = { if (!granting) onDismiss() },
        title = { Text(stringResource(R.string.chat_voice_consent_title)) },
        text = { Text(stringResource(R.string.chat_voice_consent_message)) },
        confirmButton = {
            TextButton(onClick = onAccept, enabled = !granting) { Text(stringResource(R.string.chat_voice_consent_accept)) }
        },
        dismissButton = {
            TextButton(onClick = onConfigure, enabled = !granting) { Text(stringResource(R.string.chat_voice_consent_configure)) }
            TextButton(onClick = onLater, enabled = !granting) { Text(stringResource(R.string.chat_voice_consent_later)) }
        },
    )
}
