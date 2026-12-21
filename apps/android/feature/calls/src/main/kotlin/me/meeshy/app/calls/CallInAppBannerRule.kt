package me.meeshy.app.calls

import me.meeshy.sdk.model.call.IncomingCallAnswer
import me.meeshy.sdk.model.call.IncomingCallChoices
import me.meeshy.sdk.model.call.IncomingPreAnswer
import me.meeshy.sdk.model.call.VideoFilterPreset
import me.meeshy.sdk.model.call.effects.CallEffectsModeRule

/** Les contrôles de la grande bannière d'appel (iOS `CallInAppBannerControl`, phase entrante). */
enum class CallBannerControl { Microphone, Camera, Filter, Message, Decline, Answer }

/** Une entrée du tiroir du filtre (iOS `CallInAppBannerFilterEntry`) : la voix d'abord, puis les looks de l'image. */
sealed interface CallBannerFilterEntry {
    data object VoiceIsolation : CallBannerFilterEntry

    data class Look(val preset: VideoFilterPreset) : CallBannerFilterEntry
}

/** Ce que fait le lâcher de la poignée (iOS `CallInAppBannerDrag`). */
enum class CallBannerDrag { Open, Stow, Settle }

/** La forme réduite d'un appel décroché depuis la bannière : audio ⇒ bandeau, vidéo ⇒ vignette. */
enum class CallBannerReduction { Pill, Vignette }

/**
 * **Au premier plan, un appel entrant paraît dans une grande bannière, pas en plein écran** (#23185, iOS
 * `CallInAppBannerRule`). Loi PURE : seuils du glissé, contrôles, forme réduite après le décroché. La bannière,
 * l'hôte et leurs tests la lisent ; aucun seuil ne se redéclare ailleurs.
 *
 * Le glissé en dp : vers le bas, ≥ 200 dp (ou un jet dont la suite prévue dépasse la course de 280 dp) DÉCROCHE et
 * ouvre le plein écran ; vers le haut, ≥ 24 dp (ou une suite prévue de 80 dp) RANGE l'appel sans le refuser.
 */
object CallInAppBannerRule {
    const val OPEN_LONG_PULL_DP = 200f
    const val OPEN_FLICK_SURPLUS_DP = 280f
    const val STOW_COURSE_DP = 24f
    const val STOW_PREDICTED_DP = 80f
    const val FLICK_HORIZON_SECONDS = 0.25f

    /** Les contrôles d'un appel entrant, de gauche à droite : la caméra n'existe qu'en vidéo. */
    fun controls(isVideo: Boolean): List<CallBannerControl> =
        listOf(CallBannerControl.Microphone) +
            (if (isVideo) listOf(CallBannerControl.Camera) else emptyList()) +
            listOf(CallBannerControl.Filter, CallBannerControl.Message, CallBannerControl.Decline, CallBannerControl.Answer)

    /**
     * Ce que la bannière dessine (iOS `controls`, phase entrante) : tout, filtre compris — avant le décroché il est
     * offert à TOUT appel, la voix se règle aussi —, et sans « Message » quand le refus n'a nulle part où écrire
     * ([CallDeclineReplyTarget] nul).
     */
    fun shown(isVideo: Boolean, canReply: Boolean): List<CallBannerControl> =
        controls(isVideo).filter { canReply || it != CallBannerControl.Message }

    /**
     * Le tiroir du filtre (iOS `filterTray`) : la voix d'abord (l'isolation vocale, déjà portée par la chaîne audio de
     * l'appel), puis les looks de l'image quand l'appel est vidéo.
     */
    fun filterTray(isVideo: Boolean): List<CallBannerFilterEntry> =
        listOf<CallBannerFilterEntry>(CallBannerFilterEntry.VoiceIsolation) +
            (if (isVideo) CallEffectsModeRule.colors.map { CallBannerFilterEntry.Look(it) } else emptyList())

    /** Un look choisi allume le contrôle du filtre ; le naturel le laisse au repos (iOS `selectedFilter == .natural`). */
    fun filterIsLit(selected: VideoFilterPreset): Boolean = selected != VideoFilterPreset.Natural

    /** L'avatar de l'appelant cède sa place à sa vidéo dès qu'elle joue derrière la sonnerie, jamais avant (P17.1). */
    fun showsAvatar(previewPlaysVideo: Boolean): Boolean = IncomingCallChoices.showsCallerDisc(previewPlaysVideo)

    /**
     * La marge latérale de la rangée des contrôles : celle de la carte ([marginDp]), rognée juste assez pour que chacun
     * des [controls] garde sa cible ([targetDp]) quand la fenêtre est étroite. Six contrôles en vidéo (le filtre compris)
     * ne tiennent pas leurs 48 dp dans une fenêtre de 320 dp avec la marge entière ; jamais une marge négative.
     */
    fun controlsInsetDp(rowWidthDp: Float, controls: Int, targetDp: Float, marginDp: Float): Float =
        ((rowWidthDp - controls * targetDp) / 2f).coerceIn(0f, marginDp)

    /** La suite prévue du geste : sa course plus ce que la vitesse parcourrait encore pendant l'horizon. */
    fun predicted(translationDp: Float, velocityDpPerSecond: Float): Float =
        translationDp + velocityDpPerSecond * FLICK_HORIZON_SECONDS

    fun dragOutcome(translationDp: Float, predictedTranslationDp: Float): CallBannerDrag = when {
        translationDp >= OPEN_LONG_PULL_DP || predictedTranslationDp - translationDp >= OPEN_FLICK_SURPLUS_DP -> CallBannerDrag.Open
        translationDp <= -STOW_COURSE_DP || predictedTranslationDp <= -STOW_PREDICTED_DP -> CallBannerDrag.Stow
        else -> CallBannerDrag.Settle
    }

    /** « Répondre » ne demande la caméra que pour un appel vidéo répondu tel qu'offert (caméra laissée allumée). */
    fun asksCamera(choice: IncomingPreAnswer, isVideo: Boolean): Boolean =
        isVideo && choice.route(isVideo) == IncomingPreAnswer.Route.AsOffered

    /**
     * La forme que prend l'appel décroché depuis la bannière (iOS `IncomingCallAnswer.answer(…, landing:)`) : la
     * vignette seulement quand MA vidéo part ; sans vidéo choisie, caméra refusée ou appel audio, le bandeau ; `null`
     * quand le micro refusé a raccroché.
     */
    fun landing(choice: IncomingPreAnswer, isVideo: Boolean, answer: IncomingCallAnswer): CallBannerReduction? = when {
        answer == IncomingCallAnswer.HangUp -> null
        answer == IncomingCallAnswer.Answer && asksCamera(choice, isVideo) -> CallBannerReduction.Vignette
        else -> CallBannerReduction.Pill
    }

    /** La bannière se montre pour un appel qui sonne, hors de l'écran d'appel, tant qu'on ne l'a pas rangée. */
    fun showsBanner(status: CallStatus, onCallScreen: Boolean, stowed: Boolean): Boolean =
        status == CallStatus.INCOMING && !onCallScreen && !stowed

    /** Rangé, l'appel qui sonne reste dans le bandeau d'appel réduit ; le toucher y ramène la bannière. */
    fun showsStowedPill(status: CallStatus, onCallScreen: Boolean, stowed: Boolean): Boolean =
        status == CallStatus.INCOMING && !onCallScreen && stowed
}
