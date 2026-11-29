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
 * L'estimation de bande passante sortante borne le palier ([AdaptiveBitrateLaw.effectiveLevel]) quand la caméra
 * part et que la chauffe comptée depuis la connexion du média est passée ([restartBandwidthWarmup], iOS
 * `startQualityMonitor` → `qualityMonitorStartDate`) ; tant que le média n'est pas connecté, elle est ignorée.
 * Allumer la caméra en plein appel réarme la chauffe (l'estimation est encore celle de l'audio), et une vidéo figée au
 * plancher ignore l'estimation : GCC, limité par ce plancher, n'y mesure plus le lien, et le dégel dépend du RTT ;
 * le dégel réarme la chauffe, pour que l'estimation encore plafonnée au plancher ne regèle pas aussitôt.
 */
internal class CallVideoEncodingController(
    private val ticks: Flow<CallQualityTick>,
    private val thermal: () -> ThermalState,
    private val apply: (budget: CallVideoBudget, frozen: Boolean) -> Unit,
    private val onSurvivalFloor: (frozen: Boolean) -> Unit,
    private val nowSeconds: () -> Double = { System.nanoTime() / NANOS_PER_SECOND },
) {
    private var ladder = CallVideoEncodingLadder()
    private var userWantsVideo = false
    private var monitorStartedAtSeconds: Double? = null
    private var job: Job? = null

    fun begin(scope: CoroutineScope, wantsVideo: Boolean) {
        end()
        userWantsVideo = wantsVideo
        job = ticks.onEach(::onTick).launchIn(scope)
    }

    fun setUserWantsVideo(enabled: Boolean) {
        if (enabled && !userWantsVideo && monitorStartedAtSeconds != null) restartBandwidthWarmup()
        userWantsVideo = enabled
        if (enabled || !ladder.isFrozen) return
        ladder = ladder.copy(survival = VideoSurvivalState.INITIAL)
        apply(ladder.budget, false)
        onSurvivalFloor(false)
    }

    /** Le média est connecté, ou reconnecté : la chauffe de l'estimation de bande passante repart de maintenant. */
    fun restartBandwidthWarmup() {
        monitorStartedAtSeconds = nowSeconds()
    }

    /** Réécrit l'encodeur au palier courant, sous un plafond qui a changé (profil de données, #8697). */
    fun reapply() = apply(ladder.budget, ladder.isFrozen)

    fun end() {
        job?.cancel()
        job = null
        ladder = CallVideoEncodingLadder()
        userWantsVideo = false
        monitorStartedAtSeconds = null
    }

    private fun onTick(tick: CallQualityTick) {
        val now = nowSeconds()
        val sample = AdaptiveBitrateLaw.effectiveLevel(
            heuristic = VideoQualityLevel.from(tick.rttMs, tick.packetLossPercent / PERCENT),
            availableOutgoingBitrateBps = tick.availableOutgoingBitrateBps,
            isSendingVideo = userWantsVideo && !ladder.isFrozen,
            secondsSinceMonitorStart = monitorStartedAtSeconds?.let { now - it } ?: 0.0,
        )
        val step = ladder.recording(sample, thermal(), now, userWantsVideo)
        ladder = step.ladder
        if (step.frozenChanged && !ladder.isFrozen && monitorStartedAtSeconds != null) monitorStartedAtSeconds = now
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
