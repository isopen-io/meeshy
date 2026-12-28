package me.meeshy.ui.component.media

import android.net.Uri
import coil.ImageLoader
import coil.annotation.ExperimentalCoilApi
import coil.fetch.Fetcher
import coil.request.ImageRequest
import coil.request.Options
import me.meeshy.sdk.model.SizedImage

/**
 * Demande une image à la taille de sa case (#26656). La variante élue est l'adresse demandée au réseau et la clé en
 * mémoire : revenir sur une photo déjà vue la peint sans attendre. Au moment d'aller la chercher, et hors du fil
 * principal, une copie que le disque tient déjà passe avant le réseau : l'auteur revoit la photo qu'il vient d'envoyer
 * ([CoilUploadedImageCache]), et une photo déjà téléchargée en entier se revoit hors ligne.
 */
public fun ImageRequest.Builder.sized(image: SizedImage): ImageRequest.Builder =
    data(image.url).apply { if (image.variants.isNotEmpty()) fetcherFactory(OnDeviceFirst(image)) }

/** Le disque tient-il l'image servie à [url] ? Une lecture de fichier : jamais depuis le fil principal. */
@OptIn(ExperimentalCoilApi::class)
internal fun ImageLoader.holdsOnDisk(url: String): Boolean = diskCache?.openSnapshot(url)?.use { true } ?: false

private data class OnDeviceFirst(private val image: SizedImage) : Fetcher.Factory<Uri> {
    override fun create(data: Uri, options: Options, imageLoader: ImageLoader): Fetcher = Fetcher {
        val shown = image.displayedUrl(imageLoader::holdsOnDisk)
        imageLoader.components.newFetcher(Uri.parse(shown), options, imageLoader)?.first?.fetch()
    }
}
