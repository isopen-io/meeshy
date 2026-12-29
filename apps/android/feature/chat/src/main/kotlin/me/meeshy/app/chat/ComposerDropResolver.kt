package me.meeshy.app.chat

import android.content.ClipData
import android.net.Uri

/** Ce qu'un dépôt apporte (miroir de `ComposerIngest`, iOS) : des médias à leur adresse, des textes, des éléments vides. */
internal data class ComposerDrop(val uris: List<Uri>, val texts: List<String>, val unreadable: Int)

/**
 * Trie un dépôt sans rien copier (#26812) : ce qui porte une adresse part au plateau, qui montre sa tuile aussitôt, la copie
 * et refuse en le nommant un dossier, un fichier vide, trop lourd ou mort ; le reste est du texte, ou rien qui se lise.
 */
internal object ComposerDropResolver {
    fun resolve(clip: ClipData): ComposerDrop {
        val items = (0 until clip.itemCount).map(clip::getItemAt)
        val bare = items.filter { it.uri == null }.map { it.text?.toString().orEmpty() }
        return ComposerDrop(
            uris = items.mapNotNull { it.uri },
            texts = bare.filter { it.isNotEmpty() },
            unreadable = bare.count { it.isEmpty() },
        )
    }
}
