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
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.android.EntryPointAccessors
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch
import me.meeshy.feature.calls.R
import me.meeshy.sdk.call.CallRecordingController
import me.meeshy.sdk.model.call.CallRecordingKind
import me.meeshy.sdk.model.call.CallRecordingPhase
import me.meeshy.sdk.model.call.CallRecordingState
import javax.inject.Inject
import javax.inject.Singleton

/**
 * #24265 — la demande d'enregistrement en notification, miroir de iOS `CallRecordingConsentNotification` (#24226) :
 * Refuser et Accepter répondent sans ouvrir l'app (l'appel la garde vivante). Fail-closed : une action ne répond qu'à la
 * demande EN COURS, encore sans réponse.
 */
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

/** Ce qui poste et retire la notification locale de la demande (iOS `CallRecordingConsentNotificationPosting`). */
interface CallRecordingConsentPoster {
    fun post(recordingId: String, requesterName: String, kind: CallRecordingKind)
    fun remove(recordingId: String)
}

/**
 * Suit la demande d'accord : app hors du premier plan, elle part UNE fois en notification ; la question close, elle se
 * retire. Il suit LUI-MÊME l'enregistrement (iOS l'attache au contrôleur) : une interface arrêtée ne recompose plus, et une
 * demande arrivée app déjà en arrière-plan serait sinon perdue. L'hôte racine ne lui remet que ce que seule l'interface
 * connaît : l'app est-elle au premier plan, et l'annuaire de l'appel. Un chat que la notification de l'appel tait n'y
 * nomme personne non plus ([CallNamePrivacy.isSilentOutside]).
 */
@Singleton
class CallRecordingConsentNotifier internal constructor(
    private val poster: CallRecordingConsentPoster,
    recording: Flow<CallRecordingState>,
    private val privacy: CallNamePrivacy,
    private val conversationId: () -> String?,
    scope: CoroutineScope,
) {
    @Inject
    constructor(poster: CallRecordingConsentPoster, recording: CallRecordingController, privacy: CallNamePrivacy) :
        this(poster, recording.state, privacy, { recording.host?.conversationId }, CoroutineScope(SupervisorJob() + Dispatchers.Default))

    private val appActive = MutableStateFlow(true)
    private val participantNames = MutableStateFlow<Map<String, String>>(emptyMap())
    private var postedRecordingId: String? = null

    init {
        scope.launch {
            combine(recording, appActive, participantNames) { state, active, names ->
                Triple(state, active, state.phase.requesterName(names))
            }.collect { (state, active, requesterName) ->
                try {
                    update(state.phase, state.kind, requesterName, active)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    // un poste refusé par le système ne doit pas éteindre le suivi
                }
            }
        }
    }

    fun onAppActive(active: Boolean) {
        appActive.value = active
    }

    fun onParticipantNames(names: Map<String, String>) {
        participantNames.value = names
    }

    private fun update(phase: CallRecordingPhase, kind: CallRecordingKind, requesterName: String, appActive: Boolean) {
        val recordingId = phase.recordingId?.takeIf { CallRecordingPresenter.asksConsent(phase) }
        if (recordingId == null) return withdraw()
        if (postedRecordingId == recordingId || appActive) return
        withdraw()
        postedRecordingId = recordingId
        poster.post(recordingId, shownOutside(requesterName), kind)
    }

    /** Un demandeur sans nom se lit « un participant » ([callRecordingWords]). Conversation inconnue : personne n'est nommé. */
    private fun shownOutside(requesterName: String): String =
        requesterName.takeIf { conversationId()?.takeIf(String::isNotBlank)?.let(privacy::isSilentOutside) == false }.orEmpty()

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
        val body = context.callRecordingWords(requesterName, kind).ask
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
