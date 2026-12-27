package me.meeshy.app.calls

import android.content.Context
import android.os.Build
import android.os.PowerManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import me.meeshy.sdk.model.call.AdaptiveBitrateLaw
import me.meeshy.sdk.model.call.CallQualityTick
import me.meeshy.sdk.model.call.CallVideoBudget
import me.meeshy.sdk.model.call.CallVideoEncodingLadder
import me.meeshy.sdk.model.call.ThermalState
import me.meeshy.sdk.model.call.VideoQualityLevel
import me.meeshy.sdk.model.call.VideoSurvivalState

/**
 * La boucle adaptative de l'émetteur vidéo (#13767), miroir de iOS `WebRTCService.adjustBitrate` et de la survie
 * vidéo de `CallManager` : chaque tick de qualité passe par [CallVideoEncodingLadder] ; l'encodeur de la caméra n'est
 * réécrit que quand l'échelle le dit, et la survie (gel au plancher, dégel au palier courant) est propagée au
 * maillage. Couper la caméra dégèle tout de suite (iOS `reset` → `unfreezeVideoAfterSurvival`).
 *
 * L'estimation de bande passante borne le PALIER (iOS `CallReliabilityPolicy.effectiveQualityLevel`), jamais la
 * survie (#21044) : sa chauffe de 30 s part de la connexion du média et repart à chaque reconnexion
 * ([mediaConnected], iOS `startQualityMonitor`) ; avant toute connexion, elle est ignorée.
 *
 * La survie n'avance que sur un appel connecté (#21043) : un tick reçu hors [isConnected] (« Reconnexion… », principal
 * parti d'un groupe) déplace encore le palier, comme iOS `adjustBitrate` que rien ne garde, mais n'ouvre ni ne lève
 * aucun gel, comme iOS `didCollectStats` qui ne nourrit `videoSurvivalController` qu'en `.connected`.
 */
internal class CallVideoEncodingController(
    private val ticks: Flow<CallQualityTick>,
    private val thermal: () -> ThermalState,
    private val apply: (budget: CallVideoBudget, frozen: Boolean) -> Unit,
    private val onSurvivalFloor: (frozen: Boolean) -> Unit,
    private val isConnected: () -> Boolean,
    private val nowSeconds: () -> Double = { System.nanoTime() / NANOS_PER_SECOND },
) {
    private var ladder = CallVideoEncodingLadder()
    private var userWantsVideo = false
    private var job: Job? = null
    private var mediaConnectedAtSeconds: Double? = null

    fun begin(scope: CoroutineScope, wantsVideo: Boolean) {
        end()
        userWantsVideo = wantsVideo
        job = ticks.onEach(::onTick).launchIn(scope)
    }

    /** Le média vient de se connecter, ou de se reconnecter : la chauffe de l'estimation de bande passante repart. */
    fun mediaConnected() {
        mediaConnectedAtSeconds = nowSeconds()
    }

    fun setUserWantsVideo(enabled: Boolean) {
        userWantsVideo = enabled
        if (!enabled) releaseSurvival()
    }

    /** Le lien qui a décidé le gel n'existe plus, ou la caméra est coupée : la vidéo dégèle tout de suite. */
    fun releaseSurvival() {
        val wasFrozen = ladder.isFrozen
        ladder = ladder.copy(survival = VideoSurvivalState.INITIAL)
        if (!wasFrozen) return
        apply(ladder.budget, false)
        onSurvivalFloor(false)
    }

    /** Réécrit l'encodeur au palier courant, sous un plafond qui a changé (profil de données, #8697). */
    fun reapply() = apply(ladder.budget, ladder.isFrozen)

    fun end() {
        job?.cancel()
        job = null
        ladder = CallVideoEncodingLadder()
        userWantsVideo = false
        mediaConnectedAtSeconds = null
    }

    private fun onTick(tick: CallQualityTick) {
        val now = nowSeconds()
        val heuristic = VideoQualityLevel.from(tick.rttMs, tick.packetLossPercent / PERCENT)
        val sample = AdaptiveBitrateLaw.effectiveLevel(
            heuristic = heuristic,
            availableOutgoingBitrateBps = tick.availableOutgoingBitrateBps,
            isSendingVideo = userWantsVideo,
            secondsSinceMonitorStart = mediaConnectedAtSeconds?.let { now - it } ?: 0.0,
        )
        val step = ladder.recording(sample, thermal(), now, userWantsVideo, survivalSample = heuristic.takeIf { isConnected() })
        ladder = step.ladder
        if (step.reapply) apply(ladder.budget, ladder.isFrozen)
        if (step.frozenChanged) onSurvivalFloor(ladder.isFrozen)
    }

    private companion object {
        const val NANOS_PER_SECOND = 1_000_000_000.0
        const val PERCENT = 100.0
    }
}

/** L'état thermique de l'appareil (Android 10+), `NOMINAL` sans capteur — iOS `ProcessInfo.thermalState`. */
internal fun Context.callThermalState(): ThermalState {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return ThermalState.NOMINAL
    val status = runCatching { getSystemService(PowerManager::class.java)?.currentThermalStatus }.getOrNull()
    return status?.let(ThermalState::fromAndroidThermalStatus) ?: ThermalState.NOMINAL
}
