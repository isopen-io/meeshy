package me.meeshy.app.stories

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.feature.stories.R
import me.meeshy.sdk.model.composer.ComposerFormatLabel
import me.meeshy.sdk.audio.ComposerVoiceCapture
import me.meeshy.sdk.audio.MediaRecorderEngine
import me.meeshy.sdk.model.waveform.VoiceEncodingProfile
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.media.readMediaUploadItem
import me.meeshy.sdk.model.AudioKind
import me.meeshy.sdk.model.composer.sound.ComposerAudioRole
import me.meeshy.sdk.model.composer.sound.ComposerSoundRoles
import me.meeshy.ui.component.kit.MeeshyProgressRing
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing

/**
 * La feuille « Son de la story » (#13848, iOS `MeeshyComposerHost+Sound` + `AudioPostComposerView`) : les sons de la
 * diapo et leurs réglages (rôle, volume, langue, transcription, rognage, atténuation des vidéos), puis UNE page de sources
 * (#23057) — « Créer un son » en tête, la bibliothèque posée dessous, les fichiers derrière « Parcourir… ». Elle réduit
 * la scène au-dessus d'elle. Poser un son la referme d'un seul geste (« Utiliser », « Ajouter »), comme sur iOS ; OK la
 * ferme après un réglage.
 */
@Composable
internal fun StorySoundSheet(
    state: StoryComposerUiState,
    composer: StoryComposerViewModel,
    onDone: () -> Unit,
    viewModel: StorySoundSheetViewModel = hiltViewModel(),
) {
    val sheet by viewModel.state.collectAsStateWithLifecycle()
    val recorder = rememberStorySoundRecorder(onTake = viewModel::onTake)
    val importFile = rememberStorySoundImport(viewModel::onImport)
    Column(Modifier.fillMaxWidth()) {
        StorySoundSheetHeader(
            onDone = {
                viewModel.onDone(ComposerSoundRoles.automatic(state.selectedSlideAudio), composer::onPlaceSendingSound)
                onDone()
            },
        )
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = MeeshySpacing.lg),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        ) {
            StorySoundTracks(state, composer, suggestionsAround = viewModel::suggestionsAround)
            val take = sheet.take
            when {
                recorder.isRecording -> StorySoundRecordingCard(recorder)
                sheet.importing -> StorySoundImportingRow()
                take != null -> StorySoundTakeCard(
                    sheet = sheet,
                    take = take,
                    automatic = ComposerSoundRoles.automatic(state.selectedSlideAudio),
                    viewModel = viewModel,
                    onAdd = { automatic ->
                        viewModel.onAdd(automatic, composer::onPlaceSendingSound)
                        onDone()
                    },
                )
                state.canBorrowSound -> StorySoundSources(
                    onRecord = recorder.request,
                    onFiles = importFile,
                    library = { browse ->
                        SoundShelfLibrary(
                            onUse = { sound ->
                                composer.onBorrowSound(sound)
                                onDone()
                            },
                            headingAccessory = browse,
                        )
                    },
                )
                else -> SheetNotice(stringResource(state.soundCapRefusal))
            }
            if (recorder.denied) SheetNotice(stringResource(R.string.story_sound_sheet_mic_denied))
            sheet.failure?.let { SheetNotice(stringResource(it.message)) }
        }
    }
}

private val SoundSheetFailure.message: Int
    get() = when (this) {
        SoundSheetFailure.IMPORT -> R.string.story_sound_sheet_import_failed
    }

/** Le titre et OK — la feuille n'a rien à annuler : chaque réglage s'applique à la scène (et se défait par l'historique). */
@Composable
private fun StorySoundSheetHeader(onDone: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(start = MeeshySpacing.lg, end = MeeshySpacing.sm).heightIn(min = 48.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            formatLabel(ComposerFormatLabel.SOUND_SHEET_TITLE),
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.weight(1f).semantics { heading() },
        )
        TextButton(onClick = onDone) { Text(stringResource(R.string.stories_audience_picker_done), fontWeight = FontWeight.SemiBold) }
    }
}

/**
 * La page des sources d'un son (#23057, iOS `AudioPostComposerView`) : « Créer un son » en tête, puis la bibliothèque
 * ([library], qui reçoit « Parcourir… » pour son en-tête), les fichiers étant la troisième source. Plus de page à part
 * pour la bibliothèque : elle se lit sous le micro.
 */
@Composable
internal fun StorySoundSources(
    onRecord: () -> Unit,
    onFiles: () -> Unit,
    library: @Composable (browse: @Composable () -> Unit) -> Unit,
) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        OutlinedButton(
            onClick = onRecord,
            modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp),
            contentPadding = PaddingValues(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.sm),
        ) {
            Icon(MeeshyIcons.Mic, contentDescription = null)
            Text(
                stringResource(R.string.story_sound_sheet_source_record),
                style = MaterialTheme.typography.labelLarge,
                maxLines = 1,
                modifier = Modifier.padding(start = MeeshySpacing.sm),
            )
        }
        library { StorySoundBrowseButton(onFiles) }
    }
}

/** « Parcourir… » : les fichiers, derrière l'en-tête de la bibliothèque — joignables quelle que soit sa longueur. */
@Composable
private fun StorySoundBrowseButton(onFiles: () -> Unit) {
    TextButton(onClick = onFiles, modifier = Modifier.heightIn(min = 48.dp)) {
        Icon(MeeshyIcons.Folder, contentDescription = null)
        Text(
            stringResource(R.string.story_sound_sheet_browse),
            style = MaterialTheme.typography.labelLarge,
            maxLines = 1,
            modifier = Modifier.padding(start = MeeshySpacing.xs),
        )
    }
}

@Composable
internal fun SheetNotice(text: String) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

/** L'enregistrement en cours : sa durée, Arrêter. */
@Composable
private fun StorySoundRecordingCard(recorder: StorySoundRecorder) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(MeeshyIcons.Mic, contentDescription = null, tint = MaterialTheme.colorScheme.error)
        Text(
            stringResource(R.string.story_sound_sheet_recording, clockOf(recorder.elapsedSeconds)),
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.weight(1f).padding(horizontal = MeeshySpacing.sm),
        )
        IconButton(onClick = recorder.stop) {
            Icon(MeeshyIcons.StopCircle, contentDescription = stringResource(R.string.story_sound_sheet_stop))
        }
    }
}

/** Le fichier choisi se copie : son anneau tient la place des sources jusqu'à ce que le son paraisse (#26812). */
@Composable
internal fun StorySoundImportingRow() {
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically) {
        MeeshyProgressRing(progress = null, label = null, diameter = 32.dp)
        Text(
            stringResource(me.meeshy.ui.R.string.media_preparing),
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.padding(start = MeeshySpacing.sm),
        )
    }
}

private fun clockOf(seconds: Double): String {
    val whole = seconds.toInt().coerceAtLeast(0)
    return "%d:%02d".format(whole / 60, whole % 60)
}

/** Le micro de la feuille : il vit avec elle et ne lui survit jamais (quitter la feuille jette la prise en cours). */
internal class StorySoundRecorder(
    val isRecording: Boolean,
    val elapsedSeconds: Double,
    val denied: Boolean,
    val request: () -> Unit,
    val stop: () -> Unit,
)

@Composable
private fun rememberStorySoundRecorder(onTake: (MediaUploadItem, Float?) -> Unit): StorySoundRecorder {
    val context = LocalContext.current
    val capture = remember {
        ComposerVoiceCapture(
            File(context.cacheDir, RECORDINGS),
            { MediaRecorderEngine(context, VoiceEncodingProfile.of(VoiceEncodingProfile.Kind.STORY_SOUND)) },
        )
    }
    var session by remember { mutableStateOf(capture.session) }
    var denied by remember { mutableStateOf(false) }
    val deliver by rememberUpdatedState(onTake)
    fun start() {
        denied = false
        capture.start { session = capture.session }
        session = capture.session
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) start() else denied = true
    }
    DisposableEffect(capture) { onDispose { capture.cancel() } }
    LaunchedEffect(session.isRecording) {
        while (session.isRecording) {
            delay(TICK_MS)
            capture.tick(TICK_MS / 1000.0)
            session = capture.session
        }
    }
    return StorySoundRecorder(
        isRecording = session.isRecording,
        elapsedSeconds = session.elapsedSeconds,
        denied = denied,
        request = { if (context.hasMic()) start() else permission.launch(Manifest.permission.RECORD_AUDIO) },
        stop = {
            capture.finish { take ->
                take?.let { deliver(recordedStorySound(it.file, it.durationSeconds), it.durationSeconds.toFloat()) }
            }
            session = capture.session
        },
    )
}

/** La prise du micro de la feuille Son : un vocal, et il le déclare à l'envoi (#21810). */
internal fun recordedStorySound(file: File, durationSeconds: Double): MediaUploadItem =
    MediaUploadItem.onDisk(file, file.name, RECORDED_MIME, (durationSeconds * 1000).toLong()).declaredAs(AudioKind.VOICE)

private fun Context.hasMic(): Boolean =
    ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

/** « Fichiers » : un son choisi par le sélecteur du système, copié dans le cache privé avant d'être préparé. */
@Composable
private fun rememberStorySoundImport(onImport: suspend (read: suspend () -> MediaUploadItem?) -> Unit): () -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val receive by rememberUpdatedState(onImport)
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        uri ?: return@rememberLauncherForActivityResult
        scope.launch { receive { withContext(Dispatchers.IO) { context.readMediaUploadItem(uri) } } }
    }
    return { picker.launch(arrayOf("audio/*")) }
}

private const val RECORDINGS = "story-sounds"
private const val RECORDED_MIME = "audio/mp4"
private const val TICK_MS = 100L
