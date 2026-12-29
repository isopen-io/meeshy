package me.meeshy.app.chat

import android.net.Uri
import android.view.View
import androidx.core.view.ContentInfoCompat
import androidx.core.view.OnReceiveContentListener
import androidx.core.view.ViewCompat
import me.meeshy.sdk.model.paste.PastedContentRouter
import me.meeshy.sdk.model.paste.PastedKind

/**
 * Le récepteur de contenu riche du composeur (GIF et autocollants de clavier, image ou fichier collés) : miroir de
 * `ComposerPasteInterceptor` (iOS). Tout ce qui porte une adresse devient une PIÈCE via [onPickUris], AVANT toute copie
 * (#26812) — jamais un chemin dans le champ : le plateau montre sa tuile, la copie, et refuse en le nommant un média trop
 * lourd ou illisible. Le texte brut n'est pas pris (il revient au champ, qui décide d'insérer ou de plier en `.txt`).
 */
internal class PasteContentReceiver(
    private val onPickUris: (uris: List<Uri>, mimeType: String?) -> Unit,
    private val onPastedText: () -> Unit = {},
) : OnReceiveContentListener {

    /** Le clavier retire l'accès à ses adresses quand le contenu qui les porte est ramassé : les derniers restent tenus, le temps de leur copie. */
    private val held = ArrayDeque<ContentInfoCompat>()

    override fun onReceiveContent(view: View, payload: ContentInfoCompat): ContentInfoCompat? {
        val clip = payload.clip
        val mimes = (0 until clip.description.mimeTypeCount).map { clip.description.getMimeType(it) }
        if (PastedContentRouter.classify(mimes) == PastedKind.Text) return payload.also { onPastedText() }
        val parts = payload.partition { it.uri != null }
        val received = parts.first ?: return parts.second
        val uris = (0 until received.clip.itemCount).mapNotNull { received.clip.getItemAt(it).uri }
        if (uris.isNotEmpty()) {
            if (held.size >= MAX_HELD) held.removeFirst()
            held.addLast(payload)
            onPickUris(uris, mimes.firstOrNull())
        }
        return parts.second
    }

    internal companion object {
        private const val MAX_HELD = 10
        val MIME_TYPES: Array<String> = arrayOf("image/*", "video/*", "audio/*", "application/*", "text/uri-list")

        fun install(view: View, receiver: PasteContentReceiver) =
            ViewCompat.setOnReceiveContentListener(view, MIME_TYPES, receiver)

        fun uninstall(view: View) = ViewCompat.setOnReceiveContentListener(view, null, null)
    }
}
