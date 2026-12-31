package me.meeshy.core.kernel.vault

import java.time.Instant
import java.time.format.DateTimeParseException
import me.meeshy.core.kernel.KernelBase64Url
import me.meeshy.core.kernel.service.KernelAttemptRow
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.service.KernelStatus

/** L'état du Kernel vu par l'app : ce que l'écran rend à chaque instant (miroir de `KernelPhase` d'iOS). */
public sealed interface KernelPhase {
    public data object Loading : KernelPhase
    public data object Unavailable : KernelPhase
    public data object Intro : KernelPhase
    public data class Locked(val info: KernelLockInfo) : KernelPhase
    public data class PausedUntil(val untilEpochMs: Long, val failures: Int, val interrupted: Boolean = false) : KernelPhase
    public data class Destroyed(val atEpochMs: Long?, val cause: KernelDestroyCause) : KernelPhase
    public data object Open : KernelPhase
    public data class Failed(val problem: KernelProblem) : KernelPhase
}

public data class KernelLockInfo(
    val failures: Int,
    val attemptsBeforeNextConsequence: Int,
    val nextConsequenceIsDestroy: Boolean,
    val nextPauseMs: Long,
    val nextFailureDestroys: Boolean,
) {
    public companion object {
        /** Le code d'un dossier : aucun essai ne se compte (#26902). */
        public val UNCOUNTED: KernelLockInfo = KernelLockInfo(0, 0, nextConsequenceIsDestroy = false, nextPauseMs = 0, nextFailureDestroys = false)
    }
}

/** Pourquoi le Kernel a été effacé ; une raison que cette version ne connaît pas ne se prête à personne. */
public enum class KernelDestroyCause {
    FAILURES, REQUEST, UNKNOWN;

    public companion object {
        public fun of(reason: String?): KernelDestroyCause = when (reason) {
            "FAILURES" -> FAILURES
            "USER_REQUEST", "EMAIL_LINK" -> REQUEST
            else -> UNKNOWN
        }
    }
}

/** Ce qu'un échec dit à l'utilisateur ; l'écran le traduit dans sa langue. */
public enum class KernelProblem { UNAVAILABLE, LOCKED, PASSWORD, PASSWORD_NOT_SET, TOO_MANY_ATTEMPTS, TOO_MANY_CODE_CHANGES, CATEGORY_CLOSED, CODE_NOT_PROVEN, DESTROYED, INTERRUPTED, OPENING_IN_PROGRESS, NOT_RESPONDING, FULL, APART_NOT_EMPTIED, FOLDER_NOT_RECOVERABLE, GENERIC }

/**
 * L'issue d'une création (N1). `UNCONFIRMED` : la requête finale est partie et sa réponse s'est perdue — seul cas
 * où l'état relu peut dire « créé par moi ». Un refus de la passerelle est `FAILED`.
 */
public enum class KernelCreateOutcome { CREATED, CREATED_BUT_LOCKED, UNCONFIRMED, FAILED }

public sealed interface KernelUnlockOutcome {
    public data object Opened : KernelUnlockOutcome
    public data class Wrong(val info: KernelLockInfo) : KernelUnlockOutcome
    public data class Paused(val untilEpochMs: Long) : KernelUnlockOutcome
    public data object Destroyed : KernelUnlockOutcome
    /** Un échec de plus effacerait le Kernel et personne ne l'a accepté : le code n'est pas parti (#26547). */
    public data object LastTry : KernelUnlockOutcome
    /** Un essai occupe déjà la place, et le serveur dit quand elle se libère (#26664). [interrupted] : après plusieurs ouvertures interrompues. */
    public data class Waiting(val untilEpochMs: Long, val interrupted: Boolean) : KernelUnlockOutcome
    public data class Failed(val problem: KernelProblem) : KernelUnlockOutcome
}

/** Une catégorie à code propre pas encore ouverte dans cette session : on demande son code, on ne verrouille pas tout. */
public class KernelCategoryClosed(public val category: KernelCategory) : Exception("kernel category closed")

/** Le Kernel a été quitté pendant l'opération : ce qu'elle rapporte est jeté. */
public class KernelLeftDuringOperation : Exception("kernel left during operation")

/** Le journal lu (N13) : ses lignes, ou ce qui a empêché de le lire — que l'écran du journal tient lui-même. */
public sealed interface KernelAttemptsRead {
    public data class Rows(val rows: List<KernelAttemptRow>) : KernelAttemptsRead
    public data class Failed(val problem: KernelProblem) : KernelAttemptsRead
}

/** `kernel:state` reçu : sa raison et l'origine que l'appareil auteur avait jointe à sa requête. */
public data class KernelStateEvent(val reason: String, val origin: String?)

public object KernelPhases {

    public fun phase(status: KernelStatus, isOpen: Boolean, now: Long): KernelPhase = when (status.state) {
        KernelStatus.State.NO_VAULT -> KernelPhase.Intro
        KernelStatus.State.DESTROYED -> KernelPhase.Destroyed(epochMs(status.destroyedAt), KernelDestroyCause.of(status.reason))
        KernelStatus.State.ACTIVE -> {
            val until = epochMs(status.lockedUntil)
            val retryAt = epochMs(status.unlockRetryAt)
            when {
                status.ready != true -> KernelPhase.Intro
                until != null && until > now -> KernelPhase.PausedUntil(until, status.consecutiveFailures ?: 0)
                isOpen -> KernelPhase.Open
                retryAt != null && retryAt > now -> KernelPhase.PausedUntil(retryAt, status.consecutiveFailures ?: 0, interrupted = true)
                else -> KernelPhase.Locked(lockInfo(status))
            }
        }
    }

    /**
     * La pause ou l'effacement que porte un refus, en heure de l'appareil ; `null` s'il n'en porte pas, ou que la pause est
     * passée. Une attente due à des ouvertures interrompues ne ferme pas un Kernel déjà ouvert.
     */
    public fun served(error: KernelServiceError, isOpen: Boolean, now: Long): KernelPhase? = when (error) {
        is KernelServiceError.WrongCode ->
            if (error.failure.destroyed) KernelPhase.Destroyed(now, KernelDestroyCause.FAILURES)
            else paused(error.failure.lockedUntil, error.failure.consecutiveFailures, now)
        is KernelServiceError.Locked -> paused(error.until, error.failures, now)
        is KernelServiceError.AttemptInProgress ->
            if (error.interrupted && !isOpen) paused(error.until, failures = 0, now)?.copy(interrupted = true) else null
        is KernelServiceError.Destroyed -> KernelPhase.Destroyed(null, KernelDestroyCause.UNKNOWN)
        else -> null
    }

    /** Une ouverture n'a pas eu lieu : l'attente que le serveur chiffre, sauf si l'écran de pause ([phase]) la compte déjà. */
    public fun unopened(error: KernelServiceError, phase: KernelPhase, now: Long): KernelUnlockOutcome {
        val pending = error as? KernelServiceError.AttemptInProgress
        val until = epochMs(pending?.until)
        if (pending == null || until == null || until <= now || phase is KernelPhase.PausedUntil) return KernelUnlockOutcome.Failed(problem(error))
        return KernelUnlockOutcome.Waiting(until, pending.interrupted)
    }

    private fun paused(until: String?, failures: Int, now: Long): KernelPhase.PausedUntil? =
        epochMs(until)?.takeIf { it > now }?.let { KernelPhase.PausedUntil(it, failures) }

    /**
     * Ce qui retient un code, l'état tout juste relu ; `null` : il peut partir (#26547). [isRead] faux : l'état n'a pas
     * répondu, rien ne dit si cet essai serait le dernier.
     */
    public fun heldBack(state: KernelVaultState, isRead: Boolean, lastTryAccepted: Boolean): KernelUnlockOutcome? {
        val unknown = KernelUnlockOutcome.Failed(if (state.phase == KernelPhase.Unavailable) KernelProblem.UNAVAILABLE else KernelProblem.GENERIC)
        val status = state.status
        if (!isRead || status == null) return unknown
        return when (val phase = state.phase) {
            is KernelPhase.Locked, KernelPhase.Open -> KernelUnlockOutcome.LastTry.takeIf { lockInfo(status).nextFailureDestroys && !lastTryAccepted }
            is KernelPhase.PausedUntil -> KernelUnlockOutcome.Paused(phase.untilEpochMs)
            is KernelPhase.Destroyed -> KernelUnlockOutcome.Destroyed
            KernelPhase.Loading, KernelPhase.Unavailable, KernelPhase.Intro, is KernelPhase.Failed -> unknown
        }
    }

    public fun lockInfo(status: KernelStatus): KernelLockInfo = KernelLockInfo(
        failures = status.consecutiveFailures ?: 0,
        attemptsBeforeNextConsequence = status.attemptsBeforeNextConsequence ?: 0,
        nextConsequenceIsDestroy = status.nextConsequence == "destroy",
        nextPauseMs = (status.nextPauseMs ?: 0.0).toLong(),
        nextFailureDestroys = status.nextFailureDestroys ?: false,
    )

    /**
     * Après l'envoi de setupFinish, seule une réponse de la passerelle qui REFUSE prouve que rien n'a été créé. Un
     * transport coupé, une réponse illisible ou un 5xx peuvent suivre une création appliquée : on relit l'état.
     */
    public fun mayHaveBeenApplied(error: Throwable): Boolean = when (error) {
        is KernelServiceError.Unavailable -> true
        is KernelServiceError.Server -> error.status >= 500 || error.status == 0
        is KernelServiceError -> false
        else -> true
    }

    public fun problem(error: Throwable): KernelProblem = when (error) {
        is KernelServiceError.Unavailable -> KernelProblem.UNAVAILABLE
        is KernelServiceError.SessionRequired -> KernelProblem.LOCKED
        is KernelServiceError.InvalidPassword -> KernelProblem.PASSWORD
        is KernelServiceError.PasswordNotSet -> KernelProblem.PASSWORD_NOT_SET
        is KernelServiceError.TooManyAttempts -> KernelProblem.TOO_MANY_ATTEMPTS
        is KernelServiceError.TooManyCodeChanges -> KernelProblem.TOO_MANY_CODE_CHANGES
        is KernelCategoryClosed -> KernelProblem.CATEGORY_CLOSED
        is KernelApartNotEmptied -> KernelProblem.APART_NOT_EMPTIED
        is KernelCodeNotProven -> KernelProblem.CODE_NOT_PROVEN
        is KernelServiceError.Destroyed -> KernelProblem.DESTROYED
        is KernelServiceError.AttemptInProgress -> if (error.interrupted) KernelProblem.INTERRUPTED else KernelProblem.OPENING_IN_PROGRESS
        is KernelServiceError.ServerSilent -> KernelProblem.NOT_RESPONDING
        is KernelServiceError.VaultFull -> KernelProblem.FULL
        else -> KernelProblem.GENERIC
    }

    /** Une date ISO servie, en millisecondes ; illisible ou absente ⇒ `null`. */
    public fun epochMs(iso: String?): Long? = iso?.let {
        try {
            Instant.parse(it).toEpochMilli()
        } catch (_: DateTimeParseException) {
            null
        }
    }
}

/**
 * L'écho de ses propres actions : la passerelle diffuse `kernel:state` à TOUS les appareils du compte, celui qui
 * agit compris. Seul un événement qui porte une origine tirée ICI, pour la même raison et dans la fenêtre, est
 * absorbé ; sans origine, tout événement verrouille. Une requête en échec retire son origine.
 */
public class KernelOwnEchoes {
    private data class Expected(val reason: String, val origin: String, val at: Long)

    private val expected = mutableListOf<Expected>()
    private val absorbed = ArrayDeque<String>()

    @Synchronized
    public fun expect(reason: String, origin: String, at: Long) {
        expected += Expected(reason, origin, at)
    }

    @Synchronized
    public fun cancel(origin: String) {
        expected.removeAll { it.origin == origin }
    }

    @Synchronized
    public fun absorb(reason: String, origin: String?, now: Long): Boolean {
        expected.removeAll { now - it.at > WINDOW_MS }
        val index = expected.indexOfFirst { it.reason == reason && it.origin == origin }
        if (origin == null || index < 0) return false
        expected.removeAt(index)
        absorbed.addLast(origin)
        while (absorbed.size > 8) absorbed.removeFirst()
        return true
    }

    @Synchronized
    public fun wasAbsorbed(origin: String): Boolean = origin in absorbed

    public companion object {
        public const val WINDOW_MS: Long = 30_000

        /** 128 bits aléatoires en base64url : jamais un secret, seulement un nom pour reconnaître son écho. */
        public fun newOrigin(): String = KernelBase64Url.encode(java.security.SecureRandom().let { r -> ByteArray(16).also(r::nextBytes) })
    }
}

/** K3 — la minute des dossiers à code propre dont on vient de sortir. */
public class KernelCategoryGrace : KernelFolderGrace<KernelCategory>() {
    public companion object {
        public const val DURATION_MS: Long = 60_000
    }
}

/** La même minute pour tout dossier à code propre, de médias ou d'un genre gardé. */
public open class KernelFolderGrace<K : Any> {
    private val leftAt = mutableMapOf<K, Long>()

    @Synchronized public fun left(category: K, at: Long) { leftAt[category] = at }

    @Synchronized public fun entered(category: K) { leftAt.remove(category) }

    @Synchronized public fun expired(now: Long): Set<K> = leftAt.filterValues { now - it >= KernelCategoryGrace.DURATION_MS }.keys.toSet()

    @Synchronized public fun drop(categories: Set<K>) { categories.forEach(leftAt::remove) }

    @Synchronized public fun reset() { leftAt.clear() }

    @Synchronized public fun nextDeadline(): Long? = leftAt.values.minOrNull()?.plus(KernelCategoryGrace.DURATION_MS)
}
