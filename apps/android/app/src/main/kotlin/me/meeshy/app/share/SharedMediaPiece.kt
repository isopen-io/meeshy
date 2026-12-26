package me.meeshy.app.share

import android.net.Uri
import android.provider.MediaStore
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.share.ShareStagingResult

/**
 * Ce qui dit que deux partages portent la MÊME photo (#25158) : son identifiant MediaStore, sans la requête que chaque app y
 * ajoute. L'adresse d'un autre fournisseur peut resservir pour un autre contenu : elle n'identifie rien.
 */
internal object SharedMediaPiece {
    fun of(uri: Uri): String? =
        uri.takeIf { it.authority == MediaStore.AUTHORITY }?.buildUpon()?.clearQuery()?.fragment(null)?.build()?.toString()

    /** L'identité de chaque copie de [items], rangées comme les [results] réussis dont elles viennent. */
    fun of(items: List<MediaUploadItem>, results: List<ShareStagingResult>, shared: List<Uri>): Map<MediaUploadItem, String> {
        val copied = results.sortedBy { it.index }.filter { it.outcome.isSuccess }.map { shared[it.index] }
        return items.zip(copied).mapNotNull { (item, uri) -> of(uri)?.let { item to it } }.toMap()
    }
}
