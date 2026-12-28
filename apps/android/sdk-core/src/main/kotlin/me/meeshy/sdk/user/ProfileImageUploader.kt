package me.meeshy.sdk.user

import javax.inject.Inject
import kotlin.coroutines.cancellation.CancellationException
import me.meeshy.sdk.media.MediaRepository
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.AvatarBannerApply
import me.meeshy.sdk.model.AvatarBannerUpload
import me.meeshy.sdk.model.ImageUploadTarget
import me.meeshy.sdk.model.ImageUploadValidation
import me.meeshy.sdk.model.ImageUploadValidator
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.AccountTicket
import me.meeshy.sdk.session.SessionRepository

/** Ce qu'un envoi d'avatar ou de bannière a donné. */
sealed interface ProfileImageUploadOutcome {
    /** L'image est en ligne et le profil la porte : [url] est l'adresse servie. */
    data class Applied(val url: String) : ProfileImageUploadOutcome
    data class Rejected(val reason: ImageUploadValidation.Reason) : ProfileImageUploadOutcome
    data object UploadFailed : ProfileImageUploadOutcome
    data object UpdateFailed : ProfileImageUploadOutcome
}

/**
 * Le trajet UNIQUE « envoyer les octets → peindre l'image sur la session → confirmer par le PATCH avatar/bannière →
 * fusionner l'identité servie, ou remettre l'image d'avant », partagé par l'édition du profil et la carte d'onboarding
 * « Montre-toi » (#17238). Seule l'image bouge, jamais un cliché de l'identité entière : ce qu'une lecture du compte a
 * publié pendant l'envoi (adresse prouvée, langue) y reste. Chaque écriture passe sous le TICKET de compte pris au choix
 * ([AccountFence.commit], #13568). Ne libère jamais l'item : son appelant en décide (il peut le garder pour
 * « Réessayer »). Ne lève que l'annulation.
 */
class ProfileImageUploader @Inject constructor(
    private val mediaRepository: MediaRepository,
    private val userRepository: UserRepository,
    private val sessionRepository: SessionRepository,
    private val fence: AccountFence,
) {
    /** La raison du refus d'une image avant tout réseau, ou `null` si elle peut partir. */
    fun validate(target: ImageUploadTarget, item: MediaUploadItem): ImageUploadValidation.Reason? {
        val size = item.sizeBytes.coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
        return when (val validation = ImageUploadValidator.validateCompressed(target, size, item.mimeType)) {
            is ImageUploadValidation.Rejected -> validation.reason
            ImageUploadValidation.Accepted -> null
        }
    }

    /** Valide puis envoie, le ticket étant pris MAINTENANT. */
    suspend fun upload(target: ImageUploadTarget, item: MediaUploadItem): ProfileImageUploadOutcome {
        validate(target, item)?.let { return ProfileImageUploadOutcome.Rejected(it) }
        return send(target, item, fence.ticket())
    }

    /** Envoie une image déjà validée ; [ticket] est celui du moment du choix. */
    suspend fun send(target: ImageUploadTarget, item: MediaUploadItem, ticket: AccountTicket): ProfileImageUploadOutcome {
        val uploaded = served { mediaRepository.upload(listOf(item)) } ?: return ProfileImageUploadOutcome.UploadFailed
        val url = AvatarBannerUpload.firstUploadedUrl(uploaded) ?: return ProfileImageUploadOutcome.UploadFailed
        val replaced = fence.commit(ticket) { sessionRepository.paintProfileImage(target, url) }
        val confirmed = served { confirm(target, url) }
        if (confirmed == null) {
            fence.commit(ticket) { sessionRepository.restoreProfileImage(target, painted = url, replaced = replaced) }
            return ProfileImageUploadOutcome.UpdateFailed
        }
        fence.commit(ticket) { keep(confirmed) }
        return ProfileImageUploadOutcome.Applied(
            AvatarBannerApply.imageOf(confirmed, target)?.takeIf { it.isNotBlank() } ?: url,
        )
    }

    private suspend fun keep(confirmed: MeeshyUser) {
        if (sessionRepository.currentUser.value == null) {
            sessionRepository.adopt(confirmed)
        } else {
            sessionRepository.adoptMerging(confirmed)
        }
    }

    private suspend fun confirm(target: ImageUploadTarget, url: String) = when (target) {
        ImageUploadTarget.AVATAR -> userRepository.updateAvatar(url)
        ImageUploadTarget.BANNER -> userRepository.updateBanner(url)
    }

    /** Ce que [call] a servi, ou `null` s'il a échoué, exception comprise. */
    private suspend fun <T : Any> served(call: suspend () -> NetworkResult<T>): T? =
        try {
            when (val result = call()) {
                is NetworkResult.Success -> result.data
                is NetworkResult.Failure -> null
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            null
        }
}
