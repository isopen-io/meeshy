package me.meeshy.core.kernel.opaque

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import uniffi.kernel_opaque_ffi.KernelOpaqueException

/**
 * Le client OPAQUE NATIF : `packages/KernelOpaque/rust` (opaque-ke 4.0.1, Argon2id 64 Mio), le même que celui
 * d'iOS, lié par UniFFI (`uniffi/kernel_opaque_ffi`, généré) et chargé par JNA. L'Argon2id coûte : tout passe
 * hors du fil principal. Un build sans la bibliothèque rend [KernelOpaqueFailure.Reason.UNAVAILABLE], jamais
 * un plantage.
 */
public class KernelOpaqueNative(private val dispatcher: CoroutineDispatcher = Dispatchers.Default) : KernelOpaqueClient {

    /** La bibliothèque se charge-t-elle dans ce build ? Un échange d'aveuglement OPRF, sans Argon2id. */
    public suspend fun isAvailable(): Boolean = try {
        startRegistration(PROBE)
        true
    } catch (_: KernelOpaqueFailure) {
        false
    }

    override suspend fun startRegistration(code: String): KernelOpaqueStarted = native {
        val r = uniffi.kernel_opaque_ffi.startRegistration(code)
        KernelOpaqueStarted(r.clientRegistrationState, r.registrationRequest)
    }

    override suspend fun finishRegistration(code: String, state: String, response: String): KernelOpaqueRegistered = native {
        val r = uniffi.kernel_opaque_ffi.finishRegistration(code, state, response)
        KernelOpaqueRegistered(r.registrationRecord, r.exportKey)
    }

    override suspend fun startLogin(code: String): KernelOpaqueStarted = native {
        val r = uniffi.kernel_opaque_ffi.startLogin(code)
        KernelOpaqueStarted(r.clientLoginState, r.startLoginRequest)
    }

    override suspend fun finishLogin(code: String, state: String, response: String): KernelOpaqueLoggedIn? = native {
        uniffi.kernel_opaque_ffi.finishLogin(code, state, response)?.let { KernelOpaqueLoggedIn(it.finishLoginRequest, it.exportKey) }
    }

    private suspend fun <T> native(block: () -> T): T = withContext(dispatcher) {
        try {
            block()
        } catch (_: KernelOpaqueException.Encoding) {
            throw KernelOpaqueFailure(KernelOpaqueFailure.Reason.ENCODING)
        } catch (_: KernelOpaqueException) {
            throw KernelOpaqueFailure(KernelOpaqueFailure.Reason.PROTOCOL)
        } catch (_: LinkageError) {
            throw KernelOpaqueFailure(KernelOpaqueFailure.Reason.UNAVAILABLE)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: RuntimeException) {
            // Une erreur interne d'UniFFI (panique Rust, tampon illisible) n'est pas une OPAQUE réussie : elle
            // devient un refus typé, jamais une exception qui remonte jusqu'à un écran (audit #23850).
            throw KernelOpaqueFailure(KernelOpaqueFailure.Reason.UNAVAILABLE)
        }
    }

    private companion object {
        const val PROBE = "probe"
    }
}
