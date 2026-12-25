package me.meeshy.app.kernel

import android.content.Context
import android.net.Uri
import android.os.ParcelFileDescriptor
import dagger.hilt.android.qualifiers.ApplicationContext
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.Channels
import java.nio.channels.FileChannel
import javax.inject.Inject
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.core.kernel.keep.KernelRangedSource

/** Lit un média que l'appareil partage par son adresse `content:` : la pellicule, une pièce déjà ouverte ici. */
fun interface KernelDeviceMedia {
    fun read(address: String): KernelKeepFetch
}

/**
 * Un média de l'appareil se garde PAR PLAGES, sans copie ni sur le disque ni en mémoire (#24617, #24620) : son accès,
 * ouvert une fois, vit jusqu'à la fin de la garde. Seule la borne du Kernel le refuse. Une source qui ne sait pas dire sa
 * taille se lit en mémoire, bornée comme le réseau.
 */
class ContentKernelDeviceMedia @Inject constructor(@ApplicationContext private val context: Context) : KernelDeviceMedia {
    override fun read(address: String): KernelKeepFetch = try {
        context.contentResolver.openFileDescriptor(Uri.parse(address), "r")?.let { descriptor ->
            val size = descriptor.statSize
            KernelDeviceRanges.of(ParcelFileDescriptor.AutoCloseInputStream(descriptor).channel, size)
        } ?: KernelKeepFetch.Refused(KernelKeepRefusal.UNREADABLE)
    } catch (_: IOException) {
        KernelKeepFetch.Refused(KernelKeepRefusal.UNREADABLE)
    } catch (_: RuntimeException) {
        KernelKeepFetch.Refused(KernelKeepRefusal.UNREADABLE)
    }
}

/** Ce qu'un accès ouvert rend : ses plages quand sa taille est sue, son flux borné sinon. Un refus referme l'accès. */
internal object KernelDeviceRanges {
    fun of(channel: FileChannel, size: Long): KernelKeepFetch = when {
        size > KernelCrypto.MAX_PLAIN_SIZE -> {
            channel.close()
            KernelKeepFetch.Refused(KernelKeepRefusal.TOO_LARGE)
        }
        size > 0 -> KernelKeepFetch.Read(
            KernelRangedSource(size, { position, into, at -> channel.read(ByteBuffer.wrap(into, at, into.size - at), position) }, channel::close),
        )
        else -> channel.use { KernelKeepReader.read(Channels.newInputStream(it), declaredLength = null) }
    }
}
