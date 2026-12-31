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
    /** La session du coffre, quand le code est celui d'un dossier, ou celui du Kernel pour un dossier au code oublié. */
    private val session: String?,
    /** Ce dossier au code oublié (#26902). */
    private val recover: String?,
    private val position: KernelAlertPosition?,
) {
    class Passed(val grant: KernelSessionGrant, val exportKey: String)

    /** L'essai est parti avec la panne : une ouverture entière se refait, une seule fois. `null` : on est sorti entre-temps. */
    suspend fun passed(login: KernelOpaqueStarted, isInside: () -> Boolean): Passed? {
        opened(login)?.let { return it }
        if (!isInside()) return null
        return opened(opaque.startLogin(code)) ?: throw KernelServiceError.ServerSilent(retryAfterMs = null)
    }

    /**
     * `null` : le code est juste, mais son essai est parti avec une panne (#26665) ; un autre peut partir. Un code faux lève
     * toujours le refus servi, même sans réponse : son échec a pu être compté, il ne se déclare pas une seconde fois.
     */
    private suspend fun opened(login: KernelOpaqueStarted): Passed? {
        val started = service.unlockStart(target, login.request, session)
        val done = opaque.finishLogin(code, login.state, started.loginResponse) ?: throw service.unlockAbort(started.loginId, position)
        return try {
            Passed(service.unlockFinish(started.loginId, done.finishRequest, session, position, recover), done.exportKey)
        } catch (silent: KernelServiceError.ServerSilent) {
            if (silent.retryAfterMs != null) throw silent
            null
        }
    }
}
