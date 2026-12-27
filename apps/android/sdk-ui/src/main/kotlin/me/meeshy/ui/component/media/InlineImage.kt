package me.meeshy.ui.component.media

import android.net.Uri
import coil.ImageLoader
import coil.decode.DataSource
import coil.decode.ImageSource
import coil.fetch.FetchResult
import coil.fetch.Fetcher
import coil.fetch.SourceResult
import coil.key.Keyer
import coil.request.Options
import okio.Buffer
import okio.ByteString.Companion.decodeBase64

private const val SCHEME = "data"
private const val BASE64_MARK = ";base64,"

/**
 * Une image portée par sa propre adresse (`data:image/…;base64,…`), comme celle qu'un aperçu de lien reçoit de la passerelle
 * (#26656). Coil 2 ne lit pas ces adresses. Rien n'est écrit sur le disque : les octets restent en mémoire.
 */
internal class InlineImageFetcher(private val address: String, private val options: Options) : Fetcher {

    override suspend fun fetch(): FetchResult? {
        val mark = address.indexOf(BASE64_MARK).takeIf { it > 0 } ?: return null
        val bytes = address.substring(mark + BASE64_MARK.length).decodeBase64() ?: return null
        return SourceResult(
            source = ImageSource(Buffer().write(bytes), options.context),
            mimeType = address.substring(SCHEME.length + 1, mark),
            dataSource = DataSource.MEMORY,
        )
    }

    internal class Factory : Fetcher.Factory<Uri> {
        override fun create(data: Uri, options: Options, imageLoader: ImageLoader): Fetcher? =
            if (data.scheme == SCHEME) InlineImageFetcher(data.toString(), options) else null
    }
}

/** La clé de mémoire d'une image portée par son adresse : jamais l'adresse entière, qui EST l'image. */
internal class InlineImageKeyer : Keyer<Uri> {
    override fun key(data: Uri, options: Options): String? =
        if (data.scheme == SCHEME) data.toString().let { "inline-image:${it.length}:${it.hashCode()}" } else null
}
