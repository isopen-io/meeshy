package me.meeshy.sdk.model.voice

import me.meeshy.sdk.model.VoiceProfile

/** Les quatre étapes de l'assistant de création du profil vocal — miroir de `VoiceProfileWizardStep` (iOS), dans le même ordre. */
enum class VoiceWizardStep {
    CONSENT,
    RECORDING,
    PROCESSING,
    COMPLETE;

    /** Un segment de la barre de progression s'allume jusqu'à l'étape courante comprise. */
    fun isReached(current: VoiceWizardStep): Boolean = ordinal <= current.ordinal
}

/** Les deux alertes de l'assistant : jamais un message libre, l'écran choisit le libellé localisé. */
enum class VoiceWizardError { CONSENT, UPLOAD }

/**
 * L'état de l'assistant (iOS `VoiceProfileWizardViewModel`), réduit par des fonctions pures : l'écran n'en est que la
 * projection, le modèle de vue n'y branche que le réseau.
 */
data class VoiceWizardState(
    val step: VoiceWizardStep = VoiceWizardStep.CONSENT,
    val consentGiven: Boolean = false,
    val isLoading: Boolean = false,
    val uploadedCount: Int = 0,
    val totalToUpload: Int = 0,
    val profile: VoiceProfile? = null,
    val error: VoiceWizardError? = null,
) {
    val canContinueFromConsent: Boolean get() = consentGiven && !isLoading

    val uploadFraction: Float
        get() = if (totalToUpload <= 0) 0f else (uploadedCount.toFloat() / totalToUpload).coerceIn(0f, 1f)

    /** L'envoi de l'accord commence ; rien ne change sans accord coché ou pendant un envoi. L'âge n'est pas demandé (#26323). */
    fun consentSubmitted(): VoiceWizardState =
        if (consentGiven && !isLoading) copy(isLoading = true, error = null) else this

    fun consentGranted(): VoiceWizardState = copy(step = VoiceWizardStep.RECORDING, isLoading = false, error = null)

    fun consentFailed(): VoiceWizardState = copy(isLoading = false, error = VoiceWizardError.CONSENT)

    fun uploadStarted(total: Int): VoiceWizardState =
        copy(step = VoiceWizardStep.PROCESSING, uploadedCount = 0, totalToUpload = total, error = null)

    fun sampleUploaded(): VoiceWizardState = copy(uploadedCount = uploadedCount + 1)

    fun uploadCompleted(profile: VoiceProfile?): VoiceWizardState = copy(step = VoiceWizardStep.COMPLETE, profile = profile)

    fun uploadFailed(): VoiceWizardState = copy(step = VoiceWizardStep.RECORDING, error = VoiceWizardError.UPLOAD)

    fun errorDismissed(): VoiceWizardState = copy(error = null)
}
