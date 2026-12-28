package me.meeshy.app.kernel

import java.io.IOException
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.keep.KernelKeepAddress
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.sdk.media.CachedMediaSource
import me.meeshy.sdk.media.LocalMediaCaches

/**
 * Le média que l'appareil a DÉJÀ d'abord, le réseau seulement s'il manque (#24642) : l'image affichée, la vidéo ou le son
 * déjà joués se gardent hors ligne, sans rien retélécharger. Le cache se lit en flux vers la mémoire, sous la même borne
 * que le réseau ([KernelKeepReader]) ; aucun octet n'est recopié sur le disque. Une copie du cache coupée ou illisible
 * vaut une absence ; trop lourde, elle se dit sans être redemandée au réseau, qui rendrait le même média. Un média de la
 * pellicule ne passe ni par l'un ni par l'autre : il se lit par plages là où il est ([KernelDeviceMedia], #24617).
 */
class KernelKeepMediaFetcher internal constructor(
    private val device: KernelDeviceMedia,
    private val cache: CachedMediaSource,
    private val network: KernelKeepFetching,
) : KernelKeepFetching {

    @Inject
    constructor(
        device: ContentKernelDeviceMedia,
        network: KernelKeepHttpFetcher,
    ) : this(device, CachedMediaSource(LocalMediaCaches::open), network)

    override suspend fun fetch(request: KernelKeepRequest): KernelKeepFetch {
        if (KernelKeepAddress.isOnDevice(request.url)) return withContext(Dispatchers.IO) { device.read(request.url.trim()) }
        if (!KernelKeepAddress.isFetchable(request.url)) return KernelKeepFetch.Refused(KernelKeepRefusal.UNREADABLE)
        return withContext(Dispatchers.IO) { cached(request) } ?: network.fetch(request)
    }

    override suspend fun onDevice(request: KernelKeepRequest): KernelPlainSource? {
        if (!KernelKeepAddress.isFetchable(request.url)) return null
        return (withContext(Dispatchers.IO) { cached(request) } as? KernelKeepFetch.Read)?.source
    }

    private fun cached(request: KernelKeepRequest): KernelKeepFetch? {
        val read = try {
            cache.open(request.url.trim(), request.mimeType)?.use { KernelKeepReader.read(it.stream, it.length) }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: IOException) {
            null
        } catch (_: RuntimeException) {
            null
        }
        return read.takeUnless { it == KernelKeepFetch.Refused(KernelKeepRefusal.UNREADABLE) }
    }
}
