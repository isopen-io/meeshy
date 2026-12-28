package me.meeshy.core.kernel.vault

import me.meeshy.core.kernel.opaque.KernelOpaqueClient
import me.meeshy.core.kernel.opaque.KernelOpaqueStarted
import me.meeshy.core.kernel.service.KernelAlertPosition
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.service.KernelServiceProviding
import me.meeshy.core.kernel.service.KernelSessionGrant

/** Un code envoyé se vérifie : l'ouverture, la preuve calculée ici, puis sa fin ou l'échec déclaré. */
internal class KernelCodeCheck(
    private val service: KernelServiceProviding,
    private val opaque: KernelOpaqueClient,
    private val code: String,
    private val target: String,
    /** La session du coffre, quand le code est celui d'un dossier. */
    private val session: String?,
    private val position: KernelAlertPosition?,
) {
    class Passed(val grant: KernelSessionGrant, val exportKey: String)

    /**
     * `null` : le code est juste, mais son essai est parti avec une panne (#26665) ; un autre peut partir. Un code faux lève
     * toujours le refus servi, même sans réponse : son échec a pu être compté, il ne se déclare pas une seconde fois.
     */
    suspend fun opened(login: KernelOpaqueStarted): Passed? {
        val started = service.unlockStart(target, login.request, session)
        val done = opaque.finishLogin(code, login.state, started.loginResponse) ?: throw service.unlockAbort(started.loginId, position)
        return try {
            Passed(service.unlockFinish(started.loginId, done.finishRequest, session, position), done.exportKey)
        } catch (silent: KernelServiceError.ServerSilent) {
            if (silent.retryAfterMs != null) throw silent
            null
        }
    }
}
