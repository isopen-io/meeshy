package me.meeshy.app.calls

import androidx.compose.animation.core.SpringSpec
import me.meeshy.sdk.model.call.CallDockMorph
import me.meeshy.sdk.model.call.CallElastic
import me.meeshy.sdk.model.call.DockRect
import me.meeshy.sdk.model.call.IncomingCallAnswer
import me.meeshy.sdk.model.call.IncomingCallChoices
import me.meeshy.sdk.model.call.IncomingPreAnswer
import me.meeshy.sdk.model.call.VideoFilterPreset
import me.meeshy.sdk.model.call.effects.CallEffectsModeRule
import me.meeshy.ui.theme.MeeshyMotion

/** Les contrôles de la grande bannière d'appel (iOS `CallInAppBannerControl`, phase entrante). */
enum class CallBannerControl { Microphone, Camera, Filter, Message, Decline, Answer }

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
    const val UP_LIMIT_DP = 140f
    private const val UP_RESISTANCE = 1.2f

    /**
     * Les contrôles d'un appel entrant, de gauche à droite : la caméra et le filtre n'existent qu'en vidéo. Sur Android
     * rien de la voix ne se règle avant le décroché (la chaîne audio porte bruit, écho et gain sans sélecteur) : un
     * filtre d'appel audio n'aurait que des puces inertes, il ne se dessine pas (#25501, `decisions.md` ADR-048).
     */
    fun controls(isVideo: Boolean): List<CallBannerControl> =
        listOf(CallBannerControl.Microphone) +
            (if (isVideo) listOf(CallBannerControl.Camera, CallBannerControl.Filter) else emptyList()) +
            listOf(CallBannerControl.Message, CallBannerControl.Decline, CallBannerControl.Answer)

    /** Ce que la bannière dessine (iOS `controls`, phase entrante) : [controls], sans « Message » quand le refus n'a nulle part où écrire. */
    fun shown(isVideo: Boolean, canReply: Boolean): List<CallBannerControl> =
        controls(isVideo).filter { canReply || it != CallBannerControl.Message }

    /** Le tiroir du filtre : les looks de l'image, en vidéo seulement ; vide en audio (le filtre n'y est pas dessiné). */
    fun filterTray(isVideo: Boolean): List<VideoFilterPreset> = if (isVideo) CallEffectsModeRule.colors else emptyList()

    /** La voix isolée par la chaîne audio se DIT dans le tiroir de la vidéo, comme un état : jamais comme une puce touchable. */
    fun statesVoiceIsolation(isVideo: Boolean): Boolean = isVideo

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

    /**
     * Vers le haut la carte suit le doigt jusqu'à une butée élastique (iOS `dragOffset`) ; vers le bas elle ne se déplace
     * pas : elle s'étire ([CallInAppBannerStretch]).
     */
    fun dragOffsetDp(translationDp: Float): Float =
        if (translationDp >= 0f) 0f else -CallElastic.rubberBand(-translationDp, UP_LIMIT_DP, coefficient = UP_RESISTANCE)

    /**
     * Lâchée sans rien décider, la carte revient sur un ressort, d'en haut comme d'en bas (iOS `settle`) ; sèche sous
     * « Réduire les animations ».
     */
    fun settlesBySpring(translationDp: Float, reduceMotion: Boolean): Boolean = !reduceMotion && translationDp != 0f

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

/**
 * **La poignée tirée vers le bas ÉTIRE la bannière vers le plein écran** (#24325, iOS `CallInAppBannerStretch`, #24303).
 * Son bas suit le doigt puis résiste, sans jamais dépasser la place qui reste sous elle ; en grandissant elle prend la
 * forme de l'écran : son rayon se redresse et ses marges s'effacent.
 */
object CallInAppBannerStretch {
    fun stretchDp(translationDp: Float, roomDp: Float): Float =
        CallElastic.rubberBand(translationDp, roomDp, coefficient = 1f)

    fun progress(stretchDp: Float, roomDp: Float): Float =
        if (roomDp <= 0f) 0f else (stretchDp / roomDp).coerceIn(0f, 1f)

    /** La part des marges de la carte qui reste : 1 au repos, 0 à la forme de l'écran. */
    fun marginScale(progress: Float): Float = 1f - progress.coerceIn(0f, 1f)

    fun cornerRadiusDp(progress: Float, restingDp: Float): Float = restingDp * marginScale(progress)

    fun roomDp(windowHeightDp: Float, cardBottomDp: Float): Float = (windowHeightDp - cardBottomDp).coerceAtLeast(0f)
}

/** Le cadre (px de la fenêtre) et le rayon où le doigt a laissé la carte. */
data class CallBannerOrigin(val frame: DockRect, val cornerRadiusPx: Float)

/**
 * Ce que l'écran d'appel applique à une progression du passage : la découpe ([frame], [cornerRadius]) et le contenu
 * agrandi de [scale] depuis le centre de la fenêtre puis déplacé de ([offsetX], [offsetY]) sur le centre du cadre.
 */
data class CallBannerRevealShape(
    val frame: DockRect,
    val cornerRadius: Float,
    val scale: Float,
    val offsetX: Float,
    val offsetY: Float,
)

/** **L'écran d'appel part du cadre étiré** (iOS `CallPipMorph.handOff` + `playExpansion`) : loi pure du passage. */
object CallBannerReveal {
    private const val EXPANSION_RESPONSE = 0.45f
    private const val EXPANSION_DAMPING = 0.82f

    /** « Réduire les animations » : rien ne se relaie, l'écran arrive par sa transition ordinaire. */
    fun handOff(origin: CallBannerOrigin, reduceMotion: Boolean): CallBannerOrigin? = origin.takeUnless { reduceMotion }

    /** iOS `CallPipMorph.expansionSpring` : l'amorti franc qui pose l'écran sans saut final. */
    fun expansion(): SpringSpec<Float> = MeeshyMotion.springFor(EXPANSION_RESPONSE, EXPANSION_DAMPING)

    /**
     * iOS `CallFormMorph.shape` : le cadre et le rayon vont de la carte (0) à la fenêtre (1), et le contenu remplit le
     * cadre, centré sur lui, sur la même progression. Bornée aux deux bouts : le ressort ne dépasse jamais la fenêtre.
     */
    fun shape(origin: CallBannerOrigin, width: Float, height: Float, progress: Float): CallBannerRevealShape {
        val frame = CallDockMorph.frame(origin.frame, DockRect(0f, 0f, width, height), progress)
        return CallBannerRevealShape(
            frame = frame,
            cornerRadius = CallDockMorph.cornerRadius(origin.cornerRadiusPx, 0f, progress),
            scale = contentScale(frame, width, height),
            offsetX = frame.x + frame.width / 2f - width / 2f,
            offsetY = frame.y + frame.height / 2f - height / 2f,
        )
    }

    /** L'échelle qui couvre [frame] sans bande vide, comme une vidéo qui remplit son cadre (iOS `contentScale`). */
    fun contentScale(frame: DockRect, width: Float, height: Float): Float =
        if (width <= 0f || height <= 0f) 1f else maxOf(frame.width / width, frame.height / height)
}
