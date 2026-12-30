package me.meeshy.ui.component.composer

import android.content.Context
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalContext
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import me.meeshy.sdk.media.MediaIntake
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.media.displayNameOf
import me.meeshy.sdk.media.takeMediaUploadItem
import me.meeshy.sdk.model.AudioKind
import me.meeshy.sdk.model.waveform.AudioRecordingSettings

/**
 * Une pièce choisie, AVANT sa copie (#26812) : l'hôte la montre aussitôt à [address] — l'adresse où sa vignette se lit,
 * `null` pour un fichier que l'application vient de produire —, demande ce qu'elle est ([describe]), puis sa copie ([read],
 * `null` si elle ne se lit pas). [discard] rend ce qu'une pièce refusée laisserait sur le disque.
 */
public class ComposerPickedMedia(
    public val address: String? = null,
    public val described: Description = Description(fileName = "", mimeType = ""),
    public val describe: suspend () -> Description = { described },
    public val discard: () -> Unit = {},
    public val read: suspend () -> MediaUploadItem?,
) {
    /** Le nom et le type annoncés ; vides tant que le fournisseur n'a pas répondu. */
    public data class Description(val fileName: String, val mimeType: String)

    public companion object {
        internal fun chosen(context: Context, uri: Uri): ComposerPickedMedia = ComposerPickedMedia(
            address = uri.toString(),
            describe = {
                withContext(Dispatchers.IO) {
                    val resolver = context.contentResolver
                    Description(fileName = resolver.displayNameOf(uri).orEmpty(), mimeType = runCatching { resolver.getType(uri) }.getOrNull().orEmpty())
                }
            },
            read = { context.takeMediaUploadItem(uri) },
        )

        internal fun produced(context: Context, file: File, fileName: String, mimeType: String): ComposerPickedMedia = ComposerPickedMedia(
            described = Description(fileName, mimeType),
            discard = { file.delete() },
            read = { MediaIntake.whileWanted(MediaIntake::release) { MediaIntake.adopt(file, context.cacheDir, fileName, mimeType) } },
        )

        /** Une prise du micro : un vocal, et il le déclare à l'envoi (#21810). */
        internal fun voice(context: Context, file: File): ComposerPickedMedia = ComposerPickedMedia(
            described = Description(file.name, VOICE_MIME_TYPE),
            discard = { file.delete() },
            read = {
                MediaIntake.whileWanted(MediaIntake::release) {
                    MediaIntake.adopt(file, context.cacheDir, file.name, VOICE_MIME_TYPE)?.declaredAs(AudioKind.VOICE)
                }
            },
        )
    }
}

/**
 * Ce que le composeur universel remet à une surface qui reçoit des [MediaUploadItem] (#14265) : une URI choisie
 * (photothèque) ou un fichier produit (prise vocale, photo ou vidéo retouchée) la rejoint AU MOMENT du choix, sans rien
 * lire ici ; c'est l'hôte qui mène les copies, pour qu'elles survivent à une rotation de l'écran.
 */
@Stable
public class ComposerMediaIntake internal constructor(
    public val onUris: (List<Uri>) -> Unit,
    public val onFile: (file: File, fileName: String, mimeType: String?) -> Unit,
    public val onVoice: (file: File) -> Unit,
)

@Composable
public fun rememberComposerMediaIntake(onPicked: (List<ComposerPickedMedia>) -> Unit): ComposerMediaIntake {
    val context = LocalContext.current.applicationContext
    val deliver by rememberUpdatedState(onPicked)
    return remember(context) {
        ComposerMediaIntake(
            onUris = { uris -> deliver(uris.map { ComposerPickedMedia.chosen(context, it) }) },
            onFile = { file, fileName, mimeType ->
                deliver(listOf(ComposerPickedMedia.produced(context, file, fileName, mimeType ?: GENERIC_MIME_TYPE)))
            },
            onVoice = { file -> if (file.length() > 0L) deliver(listOf(ComposerPickedMedia.voice(context, file))) else file.delete() },
        )
    }
}

private const val GENERIC_MIME_TYPE = "application/octet-stream"

/** Ce que l'enregistreur du composeur écrit. */
private val VOICE_MIME_TYPE = AudioRecordingSettings.standard.mimeType
