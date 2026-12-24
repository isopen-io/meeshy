package me.meeshy.sdk.model.call

import kotlin.math.abs

/** La forme réduite d'un appel dans l'application : le bandeau du haut ou la vignette flottante. */
enum class CallReducedShape { Pill, Vignette }

/** Le lâcher de la vignette contre le bord haut. */
enum class CallVignetteRelease { Dock, Stay }

/** Le lâcher du bandeau tiré vers le bas. */
enum class CallPillRelease { Undock, Settle }

/**
 * **Un appel réduit n'a qu'une forme à la fois, et passe de l'une à l'autre par des gestes élastiques** (#24160,
 * iOS `CallReducedForm`). Lois PURES, en dp ; mêmes seuils qu'iOS (#24365) : la vignette ne se transforme qu'une
 * fois collée au bord haut et forcée au-delà, le bandeau ne se détache que tiré avec force.
 */
object CallReducedForm {
    /**
     * La bande, sous le haut de la zone sûre, que la vignette au repos laisse libre à l'en-tête de l'écran (iOS
     * `CallReducedForm.dockZone`, #24299). La poussée sous le doigt y entre encore : c'est le chemin vers le bandeau.
     */
    const val DOCK_ZONE_DP = 56f

    /** La course du doigt qui détache le bandeau en vignette. */
    const val UNDOCK_COURSE_DP = 160f

    /** La vignette détachée du bandeau se pose juste sous le haut (fraction de la hauteur sûre). */
    const val UNDOCKED_VERTICAL_FRACTION = 0.12f

    private const val VIGNETTE_ELASTIC_DP = 120f
    private const val PILL_ELASTIC_DP = 80f

    /** Réduire une VIDÉO mène à la vignette, un AUDIO au bandeau. */
    fun reducedMode(isVideo: Boolean): CallReducedShape =
        if (isVideo) CallReducedShape.Vignette else CallReducedShape.Pill

    /** [topEdge] : le haut de la vignette sous le doigt, mesuré depuis le haut de la zone sûre, négatif au-delà. */
    fun dockProgress(topEdge: Float): Float = CallDockMorph.progress(topEdge)

    fun vignetteRelease(topEdge: Float, predictedTopEdge: Float): CallVignetteRelease =
        if (-topEdge >= CallDockMorph.DOCK_COURSE_DP || -predictedTopEdge >= CallDockMorph.FLICK_COURSE_DP) {
            CallVignetteRelease.Dock
        } else {
            CallVignetteRelease.Stay
        }

    /** Le doigt mène la vignette jusqu'au bord haut ([room], la place qui l'en sépare), puis elle résiste. */
    fun elasticVerticalTranslation(translation: Float, room: Float): Float {
        val limit = -maxOf(room, 0f)
        if (translation >= limit) return translation
        return limit - CallElastic.rubberBand(limit - translation, VIGNETTE_ELASTIC_DP)
    }

    /** Le bandeau suit le doigt vers le bas avec résistance ; vers le haut il ne bouge pas. */
    fun pillPullOffset(translation: Float): Float =
        if (translation > 0f) CallElastic.rubberBand(translation, PILL_ELASTIC_DP) else 0f

    fun pillRelease(translation: Float, predicted: Float): CallPillRelease = when {
        translation <= 0f -> CallPillRelease.Settle
        translation >= UNDOCK_COURSE_DP || predicted >= UNDOCK_COURSE_DP * 1.5f -> CallPillRelease.Undock
        else -> CallPillRelease.Settle
    }
}

/** Un cadre en dp : la forme intermédiaire entre la vignette et le bandeau. */
data class DockRect(val x: Float, val y: Float, val width: Float, val height: Float)

/** #24309 — la vignette DEVIENT le bandeau sous le doigt, et le bandeau tiré redevient la vignette. */
object CallDockMorph {
    /** La poussée au-delà du bord haut qui fait de la vignette le bandeau. */
    const val DOCK_COURSE_DP = 48f

    /** La sur-course qu'un jet franc vers le haut promet au lâcher. */
    const val FLICK_COURSE_DP = 160f

    /** `maxOf` et non `coerceIn` : le bord touché (0) rend +0, jamais -0, que l'égalité des flottants distingue. */
    fun progress(topEdge: Float): Float = minOf(maxOf(-topEdge / DOCK_COURSE_DP, 0f), 1f)

    fun frame(vignette: DockRect, band: DockRect, progress: Float): DockRect {
        val p = progress.coerceIn(0f, 1f)
        return DockRect(
            x = vignette.x + (band.x - vignette.x) * p,
            y = vignette.y + (band.y - vignette.y) * p,
            width = vignette.width + (band.width - vignette.width) * p,
            height = vignette.height + (band.height - vignette.height) * p,
        )
    }

    fun cornerRadius(vignette: Float, band: Float, progress: Float): Float =
        vignette + (band - vignette) * progress.coerceIn(0f, 1f)

    /** Le visage du bandeau (« nom · durée ») apparaît sur la seconde moitié du passage. */
    fun bandFaceOpacity(progress: Float): Float = ((progress - 0.5f) * 2f).coerceIn(0f, 1f)

    /** L'image de l'autre s'efface avant que le visage du bandeau monte : jamais deux avatars empilés. */
    fun vignetteFaceOpacity(progress: Float): Float = 1f - ((progress - 0.25f) * 4f).coerceIn(0f, 1f)

    /** 1 au seuil où le lâcher détache le bandeau : la forme est alors déjà la vignette. */
    fun pullProgress(offset: Float): Float {
        val undocking = CallReducedForm.pillPullOffset(CallReducedForm.UNDOCK_COURSE_DP)
        return (offset / undocking).coerceIn(0f, 1f)
    }
}

/** La résistance des bords : le déplacement rendu croît de moins en moins vite, sans dépasser `dimension`. */
object CallElastic {
    private const val COEFFICIENT = 0.55f

    fun rubberBand(distance: Float, dimension: Float, coefficient: Float = COEFFICIENT): Float =
        if (distance <= 0f || dimension <= 0f) 0f else (1f - 1f / (distance * coefficient / dimension + 1f)) * dimension
}

/** Un glissé sur le bandeau se lit une fois, à son départ : vers le bas il TIRE, de côté il replie. */
enum class CallPillDragAxis {
    Pull,
    Swipe,
    ;

    companion object {
        fun of(dx: Float, dy: Float): CallPillDragAxis = if (dy > abs(dx)) Pull else Swipe
    }
}

/** **Ce que l'app montre d'un appel réduit, selon l'écran** (iOS `CallReducedPresence`) : une seule forme. */
enum class CallReducedPresence {
    Pill,
    Vignette,

    /** La conversation d'un appel audio : le compteur d'en-tête seul. */
    HeaderOnly,
    None,
    ;

    companion object {
        fun resolve(
            shape: CallReducedShape,
            isReduced: Boolean,
            isSystemPictureInPicture: Boolean,
            isInCallConversation: Boolean,
            isVideo: Boolean,
        ): CallReducedPresence = when {
            !isReduced || isSystemPictureInPicture -> None
            isInCallConversation && !isVideo -> HeaderOnly
            shape == CallReducedShape.Vignette -> Vignette
            else -> Pill
        }

        /** Un appel dont la conversation est inconnue n'est celle d'aucun écran. */
        fun isInCallConversation(visibleConversationId: String?, callConversationId: String?): Boolean =
            visibleConversationId != null && visibleConversationId == callConversationId
    }
}
