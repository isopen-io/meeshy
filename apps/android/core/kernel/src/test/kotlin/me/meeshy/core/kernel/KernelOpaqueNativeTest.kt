package me.meeshy.core.kernel

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.opaque.KernelOpaqueFailure
import me.meeshy.core.kernel.opaque.KernelOpaqueNative
import org.junit.Assert.assertThrows
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test

/**
 * La liaison UniFFI charge bien la bibliothèque HÔTE construite depuis `packages/KernelOpaque/rust`. Hors CI, un
 * poste sans cargo saute ces témoins en le disant ; sous CI ils ROUGISSENT : une suite sautée est verte, et c'est
 * ainsi qu'une APK sans client OPAQUE passerait sans que personne le voie.
 */
class KernelOpaqueNativeTest {
    private val native = KernelOpaqueNative()

    @Before
    fun requireTheHostLibrary() = runTest {
        val available = native.isAvailable()
        if (System.getenv("CI") == "true") {
            assertThat(available).isTrue()
        } else {
            assumeTrue("libkernel_opaque_ffi hôte absente (jna.library.path) : témoins sautés hors CI", available)
        }
    }

    @Test
    fun `une inscription commence par une requete OPRF de 32 octets`() = runTest {
        val started = native.startRegistration("482913")

        assertThat(KernelBase64Url.decode(started.request)).hasLength(32)
        assertThat(started.state).isNotEmpty()
        assertThat(started.request).doesNotContain("=")
    }

    @Test
    fun `deux debuts pour le meme code ne se ressemblent pas`() = runTest {
        assertThat(native.startLogin("482913").request).isNotEqualTo(native.startLogin("482913").request)
    }

    @Test
    fun `une reponse malformee est un refus d'encodage, jamais un plantage`() = runTest {
        val started = native.startLogin("482913")
        val error = runCatching { native.finishLogin("482913", started.state, "!!!") }.exceptionOrNull()

        assertThat(error).isInstanceOf(KernelOpaqueFailure::class.java)
        assertThat((error as KernelOpaqueFailure).reason).isEqualTo(KernelOpaqueFailure.Reason.ENCODING)
    }

    @Test
    fun `une reponse bien encodee mais fausse est un refus du protocole`() = runTest {
        val started = native.startLogin("482913")
        val error = runCatching { native.finishLogin("482913", started.state, KernelBase64Url.encode(ByteArray(16))) }.exceptionOrNull()

        assertThat((error as KernelOpaqueFailure).reason).isEqualTo(KernelOpaqueFailure.Reason.PROTOCOL)
    }
}
