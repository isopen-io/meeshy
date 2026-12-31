package me.meeshy.core.kernel.screen

import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.vault.KernelLockInfo
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.core.kernel.vault.KernelUnlockOutcome

/** N3 — ce que le pavé annonce après un échec : les essais avant la prochaine pause, ou avant la destruction. */
public sealed interface KernelRemaining {
    public data class BeforePause(val attempts: Int, val pauseMs: Long) : KernelRemaining
    public data class BeforeDestroy(val attempts: Int) : KernelRemaining
}

/** Ce que l'écran dit d'une création restée en suspens (N1). */
public enum class KernelCreatedNotice { UNCONFIRMED, LOCKED }

/** L'alerte posée sous le pavé après un essai. */
public sealed interface KernelUnlockWarning {
    public data object Wrong : KernelUnlockWarning
    public data class Problem(val problem: KernelProblem) : KernelUnlockWarning
    /** Le pavé attend l'heure dite, puis redevient utilisable (#26664). */
    public data class Wait(val untilEpochMs: Long, val interrupted: Boolean) : KernelUnlockWarning
}

/** N3 + N4 + N5 — miroir des fonctions statiques de `KernelUnlockView` (iOS). */
public object KernelUnlockLaw {

    /** Ouvrir le coffre pour le PARCOURIR précharge ses Récents sous les points qui ondulent ; un dossier, non. */
    public fun warmsRecents(category: KernelCategory?): Boolean = category == null

    public fun remaining(info: KernelLockInfo): KernelRemaining? {
        if (info.failures <= 0) return null
        val attempts = info.attemptsBeforeNextConsequence
        return if (info.nextConsequenceIsDestroy) KernelRemaining.BeforeDestroy(attempts) else KernelRemaining.BeforePause(attempts, info.nextPauseMs)
    }

    /** N3 et N5 lisent la MÊME ligne : l'échec que l'essai vient de rendre, tant que l'hôte n'a pas relu d'état. */
    public fun lockLine(host: KernelLockInfo, lastFailure: KernelLockInfo?): KernelLockInfo = lastFailure ?: host

    /** Une création non confirmée ne se dit jamais « la tienne » : le Kernel trouvé peut venir d'un autre appareil. */
    public fun createdNotice(createdWhileLeaving: Boolean, unconfirmed: Boolean): KernelCreatedNotice? = when {
        unconfirmed -> KernelCreatedNotice.UNCONFIRMED
        createdWhileLeaving -> KernelCreatedNotice.LOCKED
        else -> null
    }

    /** `null` ⇒ l'alerte en place ne change pas (pause, destruction : l'hôte change d'écran). */
    public fun warning(outcome: KernelUnlockOutcome): KernelUnlockWarning? = when (outcome) {
        is KernelUnlockOutcome.Wrong -> KernelUnlockWarning.Wrong
        is KernelUnlockOutcome.Failed -> KernelUnlockWarning.Problem(outcome.problem)
        is KernelUnlockOutcome.Waiting -> KernelUnlockWarning.Wait(outcome.untilEpochMs, outcome.interrupted)
        KernelUnlockOutcome.Opened, KernelUnlockOutcome.Destroyed, KernelUnlockOutcome.LastTry, is KernelUnlockOutcome.Paused -> null
    }

    public fun failure(outcome: KernelUnlockOutcome): KernelLockInfo? = (outcome as? KernelUnlockOutcome.Wrong)?.info

    /** N5 — l'écran plein avant l'essai qui détruirait, que l'utilisateur franchit une fois. */
    public fun showsFinalWarning(line: KernelLockInfo, confirmed: Boolean): Boolean = line.nextFailureDestroys && !confirmed

    /** N4 — ce qui reste de la pause, compté à la demande. */
    public fun pauseLeftMs(untilEpochMs: Long, now: Long): Long = maxOf(0L, untilEpochMs - now)

    /** L'attente dite au-dessus du pavé, arrondie vers le haut pour ne jamais inviter à revenir trop tôt : des minutes, puis des heures. */
    public fun wait(leftMs: Long): KernelWait {
        val unitMs = if (leftMs > HOUR_MS) HOUR_MS else MINUTE_MS
        return KernelWait(amount = ((leftMs + unitMs - 1) / unitMs).toInt(), inHours = unitMs == HOUR_MS)
    }

    private const val MINUTE_MS = 60_000L
    private const val HOUR_MS = 3_600_000L
}

/** Une attente en une seule unité : « 2 minutes », « 3 heures ». */
public data class KernelWait(val amount: Int, val inHours: Boolean)

/** Ce que la passerelle a dit de `/me/kernel` : servi, absent (route ou fonction éteinte), ou pas encore su. */
public enum class KernelServed { SERVED, NOT_SERVED, UNKNOWN }

/** L'entrée « My Kernel » des réglages de sécurité — miroir de `KernelEntryAvailability` (iOS). */
public object KernelEntryAvailability {

    /** Un coffre absent (`NoVault`) est un Kernel SERVI : il reste à le créer. Une panne du serveur n'apprend rien. */
    public fun verdict(error: Throwable?): KernelServed = when (error) {
        null -> KernelServed.SERVED
        KernelServiceError.Unavailable -> KernelServed.NOT_SERVED
        is KernelServiceError.Server -> if (error.status >= SERVER_FAILURE) KernelServed.UNKNOWN else KernelServed.SERVED
        is KernelServiceError -> KernelServed.SERVED
        else -> KernelServed.UNKNOWN
    }

    /** Un client sans OPAQUE embarqué n'ouvre jamais le Kernel, quoi que serve la passerelle. */
    public fun isShown(served: KernelServed, hasClient: Boolean): Boolean = hasClient && served == KernelServed.SERVED

    private const val SERVER_FAILURE = 500
}

/**
 * Détruire le Kernel (N14) est sans retour : le geste ne part qu'une fois ses conditions remplies, et une seule fois ;
 * l'écran éteint le bouton ET revérifie au toucher. L'aveu de la création (N1) est tenu par `KernelSetupFlow`.
 */
public object KernelConfirmLaw {

    public fun mayDestroy(word: String, expected: String, password: String, submitting: Boolean): Boolean =
        !submitting && expected.isNotEmpty() && word == expected && password.isNotEmpty()
}
