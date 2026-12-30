package me.meeshy.app.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import dagger.hilt.android.EntryPointAccessors
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import me.meeshy.sdk.audio.MediaRecorderEngine
import me.meeshy.sdk.model.PermissionNature
import me.meeshy.sdk.model.media.CaptureLimitLaw
import me.meeshy.sdk.model.media.CaptureLimitTick
import me.meeshy.sdk.model.media.CaptureLimits
import me.meeshy.sdk.model.ongoing.VoiceRecordingBackgroundLaw
import me.meeshy.sdk.model.waveform.AudioRecordingSettings
import me.meeshy.sdk.model.waveform.VoiceRecordingSession
import me.meeshy.sdk.recording.AudioRecorderEntryPoint
import me.meeshy.sdk.recording.AudioRecordingProviding
import me.meeshy.sdk.recording.AudioRecordingResult
import me.meeshy.sdk.recording.DefaultAudioRecorder
import me.meeshy.ui.component.permission.PermissionFlow
import me.meeshy.ui.component.permission.rememberPermissionFlow
import me.meeshy.ui.component.recording.LocalVoiceRecordingHost
import me.meeshy.ui.haptics.rememberMeeshyHaptics

/**
 * L'enregistrement vocal du composeur vu de la barre : l'état de la prise et ses trois portes. La barre ne lit que
 * [isRecording] ; la prise elle-même (durée, niveaux), réécrite dix fois par seconde, se lit à la demande par [session] et
 * [shownSession], dans les seules feuilles qui la montrent ou au moment d'un geste — jamais dans la portée de la barre,
 * qui se rejouerait sinon à chaque tick avec son champ.
 */
internal class ComposerVoiceHandle(
    val isRecording: Boolean,
    /** La prise en cours, telle que l'enregistreur la tient. */
    val session: () -> VoiceRecordingSession,
    /** La dernière prise VIVANTE : la bande et la plaque gardent son compteur pendant qu'elles s'effacent. */
    val shownSession: () -> VoiceRecordingSession,
    val request: () -> Unit,
    val cancel: () -> Unit,
    /** ■ : la prise rejoint le plateau, d'un coup léger. */
    val finish: () -> Unit,
    /** Relâcher, Envoyer ou Retour : la prise part, d'un coup moyen (iOS `sendRecording`), jamais doublé du léger de ■. */
    val finishForSend: () -> Unit,
    /** La porte du micro : la feuille d'explication ou la carte « Accès au micro refusé », rendue par `PermissionFlowHost`. */
    val permissions: PermissionFlow,
    /** Le plafond de la prise (#21184) : le compte à rebours s'affiche sur ses dix dernières secondes. */
    val limitSeconds: Double = CaptureLimits.VOICE_RECORDING_MAX_SECONDS,
)

/** L'enregistreur de la barre : `null` (le défaut) = celui du dépôt ; un témoin y pose un faux pour piloter une prise. */
internal val LocalComposerVoiceRecorder = staticCompositionLocalOf<(() -> AudioRecordingProviding)?> { null }

/**
 * Le cycle de vie complet de l'enregistrement (permission micro, prise, métronome, sortie
 * de l'écran : la prise continue si le service de premier plan la tient, sinon elle est posée dans le tiroir), sorti de `ChatComposer` pour que la barre ne soit qu'un assemblage. Une prise
 * terminée rejoint le plateau par copie hors du fil principal (iOS `stopRecordingToAttachment`).
 */
@Composable
internal fun rememberComposerVoice(
    onStageVoiceFile: ((File) -> Unit)?,
    onPickFile: (file: File, fileName: String, mimeType: String?) -> Unit,
    newRecorder: (() -> AudioRecordingProviding)? = LocalComposerVoiceRecorder.current,
    conversationTitle: String = "",
    conversationId: String? = null,
): ComposerVoiceHandle {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val haptics = rememberMeeshyHaptics()
    val recordingHost = LocalVoiceRecordingHost.current
    val permissions = rememberPermissionFlow()
    val publishedTake = remember { AtomicBoolean(false) }
    val recorder = remember { (newRecorder ?: { sharedRecorder(context) })() }
    var recording by remember { mutableStateOf(recorder.session) }
    var shown by remember { mutableStateOf(recorder.session) }
    val isRecording by remember { derivedStateOf { recording.isRecording } }
    val liveSession = remember { { recording } }
    val shownSession = remember { { shown } }

    fun publish() {
        val now = recorder.session
        recording = now
        if (now.isRecording) shown = now
    }

    fun deliver(result: AudioRecordingResult?) {
        val file = result?.file ?: return
        val stage = onStageVoiceFile
        if (stage != null) return stage(file)
        if (file.length() > 0L) onPickFile(file, file.name, result.mimeType) else file.delete()
    }

    fun start() {
        recorder.start { live ->
            publish()
            if (live) {
                haptics.light()
                publishedTake.set(true)
                recordingHost.updateTake(conversationTitle, emptyList(), conversationId)
                recordingHost.publish(System.currentTimeMillis())
            }
        }
        publish()
    }

    fun finishTake(feedback: () -> Unit = haptics::light) {
        recorder.finish(::deliver)
        publish()
        feedback()
    }

    fun cancelTake() {
        recorder.cancel()
        publish()
        haptics.light()
    }

    val latestDeliver by rememberUpdatedState(::deliver)
    DisposableEffect(recorder) {
        recorder.onInterrupted = { kept ->
            latestDeliver(kept)
            publish()
        }
        onDispose {
            recorder.onInterrupted = null
            recorder.abandon { latestDeliver(it) }
            if (publishedTake.getAndSet(false)) recordingHost.retire()
        }
    }
    LaunchedEffect(recordingHost) {
        recordingHost.stopRequests.collect { if (recorder.session.isRecording) finishTake() }
    }
    LaunchedEffect(recordingHost) {
        recordingHost.cancelRequests.collect { if (recorder.session.isRecording) cancelTake() }
    }
    LaunchedEffect(isRecording) {
        if (!isRecording && publishedTake.getAndSet(false)) recordingHost.retire()
    }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) {
        val leaving = VoiceRecordingBackgroundLaw.Input(recorder.session.isRecording, recordingHost.keepsRecordingInBackground)
        if (VoiceRecordingBackgroundLaw.onAppLeft(leaving) == VoiceRecordingBackgroundLaw.Decision.AbandonToTray) {
            recorder.abandon(::deliver)
            publish()
        }
    }
    LaunchedEffect(isRecording) {
        while (recorder.session.isRecording) {
            delay(100)
            val before = recorder.session.elapsedSeconds
            recorder.tick(0.1)
            publish()
            if (publishedTake.get()) recordingHost.updateTake(conversationTitle, recorder.session.levels.takeLast(LEVEL_WINDOW), conversationId)
            when (CaptureLimitLaw.onTick(before, recorder.session.elapsedSeconds, CaptureLimits.VOICE_RECORDING_MAX_SECONDS)) {
                CaptureLimitTick.COUNTDOWN_ENTERED -> haptics.warning()
                CaptureLimitTick.LIMIT_REACHED -> finishTake()
                CaptureLimitTick.NONE -> Unit
            }
        }
    }
    return ComposerVoiceHandle(
        isRecording = isRecording,
        session = liveSession,
        shownSession = shownSession,
        request = { scope.launch { if (permissions.ensure(PermissionNature.MICROPHONE)) start() } },
        cancel = ::cancelTake,
        finish = { finishTake() },
        finishForSend = { finishTake(feedback = haptics::medium) },
        permissions = permissions,
    )
}

/** L'enregistreur partagé du dépôt (session, focus, garde d'appel) ; hors Hilt, un enregistreur isolé du même moteur. */
private fun sharedRecorder(context: android.content.Context): AudioRecordingProviding {
    val app = context.applicationContext
    val factory = runCatching {
        EntryPointAccessors.fromApplication(app, AudioRecorderEntryPoint::class.java).audioRecorderFactory()
    }.getOrNull()
    return factory?.create(AudioRecordingSettings.standard) ?: DefaultAudioRecorder(
        settings = AudioRecordingSettings.standard,
        directory = File(app.cacheDir, "voice"),
        engineFactory = { MediaRecorderEngine(app, it.profile) },
    )
}

/** Les mesures récentes dont la notification fait la moyenne (une seconde de micro). */
private const val LEVEL_WINDOW = 10
