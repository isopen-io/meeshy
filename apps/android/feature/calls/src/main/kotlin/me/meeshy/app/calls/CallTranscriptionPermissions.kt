package me.meeshy.app.calls

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.call.CallPlaque
import me.meeshy.sdk.model.call.CallPlaqueKind
import me.meeshy.sdk.model.call.TranscriptionPermissionRoute
import me.meeshy.sdk.model.media.MediaPermissionState
import me.meeshy.sdk.model.speech.TranscriptionPermission
import javax.inject.Inject
import javax.inject.Singleton

/**
 * L'autorisation de transcrire MA voix (#24381, iOS `CallTranscriptionService.permission` + `requestPermission` +
 * la plaque `transcriptionPermission()`) : ce que l'appareil en dit, la demande système, et la demande posée dans
 * LA PLAQUE de l'appel. La loi qui choisit entre elles est [TranscriptionPermissionRoute].
 */
interface CallTranscriptionPermissions {
    fun read(): TranscriptionPermission

    suspend fun requestSystem(): TranscriptionPermission

    /** Pose la demande dans la plaque ; [answer] reçoit `true` si l'utilisateur accepte, `false` s'il décline. */
    fun ask(answer: (Boolean) -> Unit)

    /** Retire la demande si elle attend encore (fin d'appel). */
    fun cancelAsk()

    /** Aucune demande : l'autorisation est acquise (tests, et appels déjà passés par la porte du micro). */
    object Granted : CallTranscriptionPermissions {
        override fun read() = TranscriptionPermission.AUTHORIZED

        override suspend fun requestSystem() = TranscriptionPermission.AUTHORIZED

        override fun ask(answer: (Boolean) -> Unit) = Unit

        override fun cancelAsk() = Unit
    }
}

/**
 * Sur Android la reconnaissance se lit sur RECORD_AUDIO. La porte de l'appel ([CallPermissionGate]) l'a d'ordinaire
 * déjà accordé avant de composer ou de répondre, et la route est alors la capture ; mais un appel décroché hors de
 * l'écran (Telecom, la notification) peut se tenir sans micro. La demande système passe alors par la MÊME porte que
 * l'écran prête ([CallMicrophoneDoor]) : « Transcrire » ouvre quelque chose, comme sur iOS.
 */
@Singleton
class PlaqueCallTranscriptionPermissions @Inject constructor(
    @ApplicationContext private val context: Context,
    private val toasts: CallToastBus,
    private val door: CallMicrophoneDoor,
) : CallTranscriptionPermissions {
    override fun read(): TranscriptionPermission = TranscriptionPermission.fromRecordAudio(
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            MediaPermissionState.GRANTED
        } else {
            MediaPermissionState.NOT_DETERMINED
        },
    )

    override suspend fun requestSystem(): TranscriptionPermission {
        if (read() != TranscriptionPermission.AUTHORIZED) door.open()
        return read()
    }

    override fun ask(answer: (Boolean) -> Unit) {
        val plaque = CallPlaque(
            id = TranscriptionPermissionRoute.PLAQUE_ID,
            text = context.getString(R.string.call_transcription_permission_peer),
            kind = CallPlaqueKind.Request(
                accept = context.getString(R.string.call_transcription_permission_accept),
                decline = context.getString(R.string.call_transcription_permission_decline),
            ),
        )
        toasts.post(plaque, answer)
    }

    override fun cancelAsk() = toasts.dismiss(TranscriptionPermissionRoute.PLAQUE_ID)
}

@Module
@InstallIn(SingletonComponent::class)
interface CallTranscriptionPermissionsModule {
    @Binds
    fun bindPermissions(impl: PlaqueCallTranscriptionPermissions): CallTranscriptionPermissions
}
