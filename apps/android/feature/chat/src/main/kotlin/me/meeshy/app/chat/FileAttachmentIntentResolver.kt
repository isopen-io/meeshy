package me.meeshy.app.chat

import android.content.Intent
import android.net.Uri
import me.meeshy.sdk.model.MimeTypeResolver

/**
 * Mime -> intent resolution for opening/sharing a downloaded FILE attachment
 * (document / code / archive). Pure and Android-native: no viewer/QuickLook
 * equivalent exists on Android, so the OS is handed the job via
 * `ACTION_VIEW`/`ACTION_SEND` and picks whatever app declares the mime type —
 * the same "let the platform decide" posture iOS takes with `QLPreviewController`
 * falling back to `UIActivityViewController` for unsupported types.
 *
 * Mime resolution itself delegates to [MimeTypeResolver] (`:core:model`) — the
 * single source of truth for extension<->mime, already the SDK's forward table —
 * rather than re-deriving a second one here.
 */
object FileAttachmentIntentResolver {

    /** The mime type to advertise for [fileName], preferring a real declared [mimeType]. */
    fun resolveMimeType(mimeType: String?, fileName: String?): String =
        MimeTypeResolver.resolve(mimeType, fileName.orEmpty())

    /**
     * `ACTION_VIEW` on [fileUri] typed as the resolved mime — the caller must grant read
     * permission on [fileUri] itself (a `content://` URI from `DownloadManager` already
     * carries it; a `FileProvider` URI needs `FLAG_GRANT_READ_URI_PERMISSION`, added here
     * defensively either way since granting it on a self-owned `content://` URI is a no-op).
     */
    fun viewIntent(fileUri: Uri, mimeType: String?, fileName: String?): Intent =
        Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(fileUri, resolveMimeType(mimeType, fileName))
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }

    /**
     * Only a file the system itself handed back (`content://`, a finished download of a CLEAR attachment) is lent to
     * another app. A `file://` path would leak the storage layout (and is refused by the platform), and a sealed
     * (end-to-end) piece is never downloaded in the clear, so it never reaches here (#13496).
     */
    fun canHandOff(scheme: String?): Boolean = scheme.equals("content", ignoreCase = true)

    /** A chooser over `ACTION_SEND` for [fileUri], followed by the [caption] shown with it (#25346) — the "Partager" counterpart to [viewIntent]. */
    fun shareIntent(fileUri: Uri, mimeType: String?, fileName: String?, caption: String? = null): Intent {
        val send = Intent(Intent.ACTION_SEND).apply {
            type = resolveMimeType(mimeType, fileName)
            putExtra(Intent.EXTRA_STREAM, fileUri)
            if (!caption.isNullOrBlank()) putExtra(Intent.EXTRA_TEXT, caption)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        return Intent.createChooser(send, fileName)
    }

    /** Un numéro de carte de visite réduit à ce qu'un composeur accepte : chiffres, `+` initial, `*` et `#` ; `null` sinon. */
    fun dialableNumber(raw: String?): String? {
        val trimmed = raw.orEmpty().trim()
        val plus = if (trimmed.startsWith("+")) "+" else ""
        val digits = trimmed.filter { it.isDigit() || it == '*' || it == '#' }
        return (plus + digits).takeIf { digits.any(Char::isDigit) }
    }

    /** `ACTION_DIAL` : ouvre le composeur, sans jamais lancer l'appel (aucune permission, l'utilisateur confirme). */
    fun dialIntent(number: String): Intent? = dialableNumber(number)?.let {
        Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", it, null)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}
