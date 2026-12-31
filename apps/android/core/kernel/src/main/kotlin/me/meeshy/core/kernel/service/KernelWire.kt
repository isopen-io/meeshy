package me.meeshy.core.kernel.service

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import me.meeshy.core.kernel.KernelAttemptPolicy
import me.meeshy.core.kernel.screen.KernelCodeKind

/** Les modèles du fil `/me/kernel`, miroirs de `KernelService.swift`. Les dates restent les chaînes ISO servies. */
@Serializable
public enum class KernelCategory {
    IMAGE, VIDEO, DOCUMENT, AUDIO;

    public companion object {
        /** La catégorie déduite d'un type MIME (modifiable par l'utilisateur). */
        public fun inferred(mimeType: String): KernelCategory = when {
            mimeType.startsWith("image/") -> IMAGE
            mimeType.startsWith("video/") -> VIDEO
            mimeType.startsWith("audio/") -> AUDIO
            else -> DOCUMENT
        }
    }
}

@Serializable
public enum class KernelCategoryMode { INHERITED, OWN_CODE }

@Serializable
public data class KernelStatus(
    val state: State,
    val vaultId: String? = null,
    val epoch: Int? = null,
    val ready: Boolean? = null,
    val consecutiveFailures: Int? = null,
    val lockedUntil: String? = null,
    /** La fin d'une pause due à des ouvertures interrompues (#26124), jamais à des codes faux ; absente d'une passerelle plus ancienne. */
    val unlockRetryAt: String? = null,
    val attemptInProgress: Boolean? = null,
    val attemptsBeforeNextConsequence: Int? = null,
    val nextConsequence: String? = null,
    val nextPauseMs: Double? = null,
    val nextFailureDestroys: Boolean? = null,
    val destroyAt: Int? = null,
    val categories: List<Category>? = null,
    val destroyedAt: String? = null,
    val reason: String? = null,
    /** L'état des dossiers hors des quatre catégories, Kernel actif seulement. */
    val folders: List<Folder>? = null,
    /** Ce que la passerelle sait garder hors des quatre catégories, dans tous les états. Absent : une passerelle plus ancienne. */
    val supportedFolders: List<String>? = null,
    val deposit: KernelDepositStatus? = null,
    /** La forme du code du COFFRE (#22929) ; `null` : personne ne l'a dite, ou cette version ne la connaît pas. */
    val codeKind: KernelCodeKind? = null,
    /** Le propriétaire a accepté que sa position entre dans les alertes (#22777) ; `null` : la passerelle ne sait pas le faire. */
    val alertPosition: Boolean? = null,
) {
    /** [folder] reste un texte brut : un dossier d'une version plus récente ne rend pas l'état illisible. */
    @Serializable
    public data class Folder(
        val folder: String,
        val ready: Boolean,
        val itemCount: Int,
        /** Un texte brut, comme le nom : [OWN_CODE], ou autre chose. */
        val mode: String? = null,
        /** Voir [Category.recoverable]. */
        val recoverable: Boolean? = null,
    ) {
        public companion object {
            public const val OWN_CODE: String = "OWN_CODE"
        }
    }

    @Serializable
    public enum class State {
        @SerialName("NONE") NO_VAULT,
        ACTIVE,
        DESTROYED,
    }

    @Serializable
    public data class Category(
        val category: KernelCategory,
        val mode: KernelCategoryMode,
        val itemCount: Int,
        /** À code propre : le code du Kernel peut-il remplacer celui-ci (#26902) ? `null` : sans code propre, ou une passerelle qui compte encore les codes de dossier. */
        val recoverable: Boolean? = null,
    )

    /** `null` : le code de ce dossier ne se remplace pas ici ; `false` : il faut d'abord l'ouvrir une fois avec le sien. */
    public fun recoverable(target: String): Boolean? =
        categories?.firstOrNull { it.category.name == target }?.recoverable ?: folders?.firstOrNull { it.folder == target }?.recoverable

    /** Un code faux de [target] avance-t-il le compteur ? Celui du Kernel (`null`) toujours ; celui d'un dossier, sur une passerelle d'avant #26902 seulement. */
    public fun countsCode(target: String?): Boolean = target == null || recoverable(target) == null

    /** Le même état une fois un code juste accepté : la passerelle vient de remettre les essais à zéro et de lever les pauses. */
    public fun afterRightCode(): KernelStatus {
        val limit = destroyAt ?: KernelAttemptPolicy.DESTROY_AT
        val next = KernelAttemptPolicy.attemptsBeforeNextConsequence(failures = 0, destroyAt = limit)
        return copy(
            consecutiveFailures = 0,
            lockedUntil = null,
            unlockRetryAt = null,
            attemptsBeforeNextConsequence = next.attempts,
            nextConsequence = next.consequence.wire,
            nextPauseMs = next.lockForMs.toDouble(),
            nextFailureDestroys = KernelAttemptPolicy.nextFailureDestroys(failures = 0, destroyAt = limit),
        )
    }
}

@Serializable
public data class KernelSessionGrant(
    val sessionToken: String,
    val expiresAt: String,
    val epoch: Int,
    val target: String? = null,
    val wrappedMasterKey: String? = null,
    val categories: List<CategoryKey>? = null,
    val folders: List<FolderKey>? = null,
    val deposit: KernelDepositGrant? = null,
    /** Le code du Kernel redonné pour un dossier au code oublié (#26902). */
    val recovery: Recovery? = null,
) {
    @Serializable
    public data class FolderKey(val folder: String, val wrappedKey: String? = null, val recoverable: Boolean? = null)

    @Serializable
    public data class CategoryKey(val category: KernelCategory, val mode: KernelCategoryMode, val wrappedKey: String? = null, val recoverable: Boolean? = null)

    /** La clé du dossier, scellée sous la clé maîtresse. */
    @Serializable
    public data class Recovery(val folder: String, val recoveryKey: String)

    /** La clé servie d'un dossier dont la passerelle n'a pas encore la copie ; `null` : rien à déposer. */
    public fun wrappedKeyWithoutCopy(folder: String): String? =
        categories?.firstOrNull { it.category.name == folder && it.recoverable == false }?.wrappedKey
            ?: folders?.firstOrNull { it.folder == folder && it.recoverable == false }?.wrappedKey

    override fun toString(): String = "KernelSessionGrant(epoch=$epoch, target=$target)"
}

@Serializable
public data class KernelUnlockFailure(
    val consecutiveFailures: Int,
    val lockedUntil: String?,
    val destroyed: Boolean,
    val attemptsBeforeNextConsequence: Int,
    val nextFailureDestroys: Boolean,
)

@Serializable
public data class KernelItemRow(
    val id: String,
    /** L'identifiant tiré par l'appareil : la DEK est scellée sous lui. */
    override val clientItemId: String,
    val category: KernelCategory,
    val cipherSize: Long,
    val partCount: Int,
    val encryptedManifest: String,
    override val wrappedDek: String = "",
    val createdAt: String,
    val origin: String? = null,
    override val depositSeal: String? = null,
    override val depositKeyId: String? = null,
    /** Un appareil ouvert n'a pas su l'ouvrir. */
    val unreadable: Boolean = false,
) : KernelSealedRow {
    override val isDeposit: Boolean get() = origin == DEPOSIT_ORIGIN
}

@Serializable
public data class KernelAttemptRow(
    /** Absent d'une passerelle ancienne : la ligne reste, sans nom. */
    val kind: String? = null,
    val success: Boolean,
    val at: String,
    val device: String? = null,
    val location: String? = null,
    val ip: String? = null,
)

@Serializable
public data class KernelWrappedCategory(val category: KernelCategory, val wrappedKey: String)

/** `epoch` : celle du coffre que l'enregistrement crée, à renvoyer à la fin ; `null` sur une passerelle qui ne la sert pas. */
@Serializable
public data class KernelSetupStarted(val registrationResponse: String, val epoch: Int? = null)

/** L'ouverture d'essai d'un code proposé (#26067) ; `wrappedKey` est la clé telle que la passerelle l'a REÇUE. */
@Serializable
public data class KernelCodeTrial(
    val wrappedKey: String,
    val loginResponse: String,
    val trialToken: String,
    /** À la création : les clés de dossier telles que la passerelle les a reçues (#26438). */
    val categories: List<KernelWrappedCategory>? = null,
)

/** Ce que l'appareil joint à la fin : le code proposé a ouvert une fois. */
@Serializable
public data class KernelCodeProof(val trialToken: String, val finishLoginRequest: String)

/** Ce qu'une création propose : identique à l'essai et à la fin, sinon la passerelle refuse. */
public data class KernelSetupProposal(
    val registrationRecord: String,
    val wrappedMasterKey: String,
    val categories: List<KernelWrappedCategory>,
    val epoch: Int?,
    val codeKind: KernelCodeKind? = null,
)

@Serializable
public data class KernelUnlockStarted(val loginId: String, val loginResponse: String, val expiresAt: String)

/** Les refus du Kernel, lus dans le corps de l'erreur. */
public sealed class KernelServiceError : Exception() {
    public data object Unavailable : KernelServiceError()
    public data object NoVault : KernelServiceError()
    public data object AlreadyExists : KernelServiceError()
    public data object Destroyed : KernelServiceError()
    public data class Locked(val until: String?, val failures: Int) : KernelServiceError()
    /** [interrupted] : une pause après des ouvertures interrompues, jusqu'à [until] ; sinon, une autre ouverture est en cours. */
    public data class AttemptInProgress(val interrupted: Boolean, val until: String? = null) : KernelServiceError()
    public data class WrongCode(val failure: KernelUnlockFailure) : KernelServiceError()
    /**
     * La base du serveur manque pendant la vérification d'un code (#26665) : rien ne dit si le code est juste. [retryAfterMs] : quand
     * refaire la même demande ; `null` : l'essai est parti avec la panne, il faut en ouvrir un autre.
     */
    public data class ServerSilent(val retryAfterMs: Long?) : KernelServiceError()
    public data object SessionRequired : KernelServiceError()
    public data object InvalidPassword : KernelServiceError()
    /** Le compte n'a pas encore de mot de passe : il faut en créer un avant d'effacer (#26091). */
    public data object PasswordNotSet : KernelServiceError()
    public data object TooManyAttempts : KernelServiceError()
    /** Trop de changements de code en une heure, essais compris. Rien n'a changé. */
    public data object TooManyCodeChanges : KernelServiceError()
    /** Le Kernel est plein : ni le code ni un nouvel essai n'y changent rien. */
    public data object VaultFull : KernelServiceError()
    /** Un autre appareil a changé le réglage : [current] est celui de la base, à vérifier avant de le croire. */
    public data class DepositSettingConflict(val current: KernelDepositSettingReply) : KernelServiceError()
    /** « Demander le code à chaque ajout » est activé : cet ajout ne se fait qu'avec le code. */
    public data object DepositCodeRequired : KernelServiceError()
    /** Le jeton de cet ajout ne vaut plus rien : échu, remplacé, ou l'ajout est déjà validé. */
    public data object DepositTokenInvalid : KernelServiceError()
    public data class Invalid(val code: String?, val reason: String? = null) : KernelServiceError()
    public data class Server(val status: Int) : KernelServiceError()
    public data object AccountSessionExpired : KernelServiceError()
}

/** La position jointe à un essai de code (#22777), en degrés et en mètres : pour l'alerte seulement, ni gardée ni journalisée. */
@Serializable
public data class KernelAlertPosition(val latitude: Double, val longitude: Double, val accuracy: Double? = null) {
    override fun toString(): String = "KernelAlertPosition(…)"
}
