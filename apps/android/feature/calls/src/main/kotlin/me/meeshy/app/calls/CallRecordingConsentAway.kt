package me.meeshy.app.calls

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.compose.ui.res.stringResource
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.android.EntryPointAccessors
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import me.meeshy.feature.calls.R
import me.meeshy.sdk.call.CallRecordingController
import me.meeshy.sdk.model.call.CallRecordingKind
import me.meeshy.sdk.model.call.CallRecordingPhase
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import javax.inject.Inject
import javax.inject.Singleton

/**
 * #24265 — la demande d'enregistrement quand l'écran d'appel n'est pas en grand (capsule, vignette, autre écran), miroir de
 * iOS `CallRecordingConsentAway` (#24226) : une feuille posée sur toute l'app, comme la question de position. En plein écran,
 * la carte du bandeau suffit ([CallRecordingConsentOverlay]). Fail-closed : fermer la feuille ne répond RIEN, et sans réponse
 * rien ne s'enregistre (la passerelle expire la demande).
 */
internal object CallRecordingConsentAway {
    data class Question(val recordingId: String, val requesterName: String, val kind: CallRecordingKind)

    fun question(
        phase: CallRecordingPhase,
        kind: CallRecordingKind,
        requesterName: String,
        callReduced: Boolean,
        dismissedRecordingId: String?,
    ): Question? {
        if (!callReduced || !CallRecordingPresenter.asksConsent(phase)) return null
        val recordingId = phase.recordingId?.takeIf { it.isNotEmpty() && it != dismissedRecordingId } ?: return null
        return Question(recordingId, requesterName, kind)
    }
}

/** Les actions de la notification de la demande. Une action ne répond qu'à la demande EN COURS, encore sans réponse. */
internal object CallRecordingConsentNotification {
    const val ACTION_ACCEPT = "me.meeshy.app.calls.action.RECORDING_ACCEPT"
    const val ACTION_REFUSE = "me.meeshy.app.calls.action.RECORDING_REFUSE"
    const val EXTRA_RECORDING_ID = "recordingId"
    const val CHANNEL_ID = "call_recording_consent"

    /** `true` accepte, `false` refuse, `null` ne répond rien (autre action, autre demande, demande close, déjà répondu). */
    fun answer(action: String?, recordingId: String?, phase: CallRecordingPhase): Boolean? {
        if (recordingId.isNullOrEmpty()) return null
        val pending = phase as? CallRecordingPhase.Pending ?: return null
        if (pending.recordingId != recordingId || !pending.mustAnswer) return null
        return when (action) {
            ACTION_ACCEPT -> true
            ACTION_REFUSE -> false
            else -> null
        }
    }

    fun notificationId(recordingId: String): Int = "call.recording.consent.$recordingId".hashCode()
}

interface CallRecordingConsentPoster {
    fun post(recordingId: String, requesterName: String, kind: CallRecordingKind)
    fun remove(recordingId: String)
}

/** Suit la demande d'accord : app en arrière-plan, elle part UNE fois en notification ; la question close, elle se retire. */
@Singleton
class CallRecordingConsentNotifier @Inject constructor(
    private val poster: CallRecordingConsentPoster,
) {
    private var postedRecordingId: String? = null

    @Synchronized
    fun update(phase: CallRecordingPhase, kind: CallRecordingKind, requesterName: String, appActive: Boolean) {
        val recordingId = phase.recordingId?.takeIf { CallRecordingPresenter.asksConsent(phase) }
        if (recordingId == null) return withdraw()
        if (postedRecordingId == recordingId || appActive) return
        withdraw()
        postedRecordingId = recordingId
        poster.post(recordingId, requesterName, kind)
    }

    private fun withdraw() {
        val recordingId = postedRecordingId ?: return
        postedRecordingId = null
        poster.remove(recordingId)
    }
}

@Singleton
class AndroidCallRecordingConsentPoster @Inject constructor(
    @ApplicationContext private val context: Context,
) : CallRecordingConsentPoster {

    override fun post(recordingId: String, requesterName: String, kind: CallRecordingKind) {
        if (!mayNotify()) return
        ensureChannel()
        val who = requesterName.ifBlank { context.getString(R.string.call_recording_someone) }
        val body = context.getString(
            if (kind == CallRecordingKind.VIDEO) R.string.call_recording_ask_video else R.string.call_recording_ask,
            who,
        )
        val notification = NotificationCompat.Builder(context, CallRecordingConsentNotification.CHANNEL_ID)
            .setSmallIcon(android.R.drawable.sym_action_call)
            .setContentTitle(context.getString(R.string.call_recording_start))
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setLocalOnly(true)
            .setAutoCancel(false)
            .setContentIntent(openApp())
            .addAction(action(CallRecordingConsentNotification.ACTION_REFUSE, R.string.call_recording_refuse, recordingId, secured = false))
            .addAction(action(CallRecordingConsentNotification.ACTION_ACCEPT, R.string.call_recording_accept, recordingId, secured = true))
            .build()
        NotificationManagerCompat.from(context).notify(CallRecordingConsentNotification.notificationId(recordingId), notification)
    }

    override fun remove(recordingId: String) {
        NotificationManagerCompat.from(context).cancel(CallRecordingConsentNotification.notificationId(recordingId))
    }

    private fun mayNotify(): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            return false
        }
        return NotificationManagerCompat.from(context).areNotificationsEnabled()
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        manager.createNotificationChannel(
            NotificationChannel(
                CallRecordingConsentNotification.CHANNEL_ID,
                context.getString(R.string.call_recording_start),
                NotificationManager.IMPORTANCE_HIGH,
            ).apply { setShowBadge(false) },
        )
    }

    /** Accepter exige le déverrouillage (iOS `.authenticationRequired`) ; Refuser répond sans ouvrir l'app. */
    private fun action(action: String, labelRes: Int, recordingId: String, secured: Boolean): NotificationCompat.Action {
        val intent = Intent(context, CallRecordingConsentReceiver::class.java)
            .setAction(action)
            .setPackage(context.packageName)
            .putExtra(CallRecordingConsentNotification.EXTRA_RECORDING_ID, recordingId)
        val pending = PendingIntent.getBroadcast(
            context,
            (action + recordingId).hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Action.Builder(0, context.getString(labelRes), pending)
            .setAuthenticationRequired(secured)
            .build()
    }

    private fun openApp(): PendingIntent {
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
            ?: Intent().setPackage(context.packageName)
        launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        return PendingIntent.getActivity(context, OPEN_REQUEST_CODE, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private companion object {
        const val OPEN_REQUEST_CODE = 7425
    }
}

@EntryPoint
@InstallIn(SingletonComponent::class)
interface CallRecordingConsentEntryPoint {
    fun recording(): CallRecordingController
}

/** Refuser et Accepter de la notification : répondent sans ouvrir l'app, et seulement à la demande en cours. */
class CallRecordingConsentReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val recordingId = intent.getStringExtra(CallRecordingConsentNotification.EXTRA_RECORDING_ID)
        val controller = controllerProvider(context)
        val accepted = CallRecordingConsentNotification.answer(intent.action, recordingId, controller.state.value.phase)
        if (recordingId != null) {
            NotificationManagerCompat.from(context).cancel(CallRecordingConsentNotification.notificationId(recordingId))
        }
        if (accepted != null) controller.answer(accepted)
    }

    internal companion object {
        /** Résout le contrôleur depuis le graphe Hilt ; remplaçable en test. */
        var controllerProvider: (Context) -> CallRecordingController = { context ->
            EntryPointAccessors.fromApplication(context.applicationContext, CallRecordingConsentEntryPoint::class.java).recording()
        }
    }
}

@HiltViewModel
class CallRecordingConsentAwayViewModel @Inject constructor(
    private val recording: CallRecordingController,
    val notifier: CallRecordingConsentNotifier,
) : ViewModel() {
    val state = recording.state

    fun answer(accepted: Boolean) {
        recording.answer(accepted)
    }
}

/**
 * Monté UNE fois à la racine (`MeeshyApp`), au-dessus de la navigation : présente la feuille quand l'appel est réduit
 * ([callReduced]) et tient la notification quand l'app n'est plus au premier plan. Ne dessine rien d'autre.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CallRecordingConsentAwayHost(
    callReduced: Boolean,
    participantNames: Map<String, String>,
    viewModel: CallRecordingConsentAwayViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val appActive = rememberAppActive()
    val requesterName = state.phase.requesterName(participantNames)
    var dismissedRecordingId by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(state.phase, state.kind, requesterName, appActive) {
        viewModel.notifier.update(state.phase, state.kind, requesterName, appActive)
    }
    val question = CallRecordingConsentAway.question(state.phase, state.kind, requesterName, callReduced, dismissedRecordingId)
        ?: return
    ModalBottomSheet(
        onDismissRequest = { dismissedRecordingId = question.recordingId },
        containerColor = MeeshyPalette.Indigo950,
    ) {
        Box(Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = MeeshySpacing.lg)) {
            CallRecordingConsentCard(
                requesterName = question.requesterName,
                kind = question.kind,
                onAnswer = viewModel::answer,
            )
        }
    }
}

@Composable
private fun rememberAppActive(): Boolean {
    val owner = LocalLifecycleOwner.current
    var active by remember(owner) { mutableStateOf(owner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) }
    DisposableEffect(owner) {
        val observer = LifecycleEventObserver { source, _ -> active = source.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) }
        owner.lifecycle.addObserver(observer)
        onDispose { owner.lifecycle.removeObserver(observer) }
    }
    return active
}
