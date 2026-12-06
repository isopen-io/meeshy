package me.meeshy.app.motion

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import com.google.android.gms.location.ActivityTransitionResult
import dagger.hilt.android.AndroidEntryPoint
import javax.inject.Inject
import me.meeshy.sdk.model.motion.ActivityTransitionSample

/**
 * Les transitions que Play Services livre (#21147), remises à [ActivityTransitionMotionSource]. Non exporté : seul le
 * `PendingIntent` de l'app le vise. Rien d'autre ne se fait ici : le rapport part du moteur (`MotionMonitor`).
 */
@AndroidEntryPoint
class MotionTransitionReceiver : BroadcastReceiver() {

    @Inject
    lateinit var source: ActivityTransitionMotionSource

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_TRANSITIONS || !ActivityTransitionResult.hasResult(intent)) return
        val events = ActivityTransitionResult.extractResult(intent)?.transitionEvents.orEmpty()
        source.deliver(
            samples = events.map { ActivityTransitionSample(it.activityType, it.transitionType, it.elapsedRealTimeNanos) },
            nowElapsedNanos = SystemClock.elapsedRealtimeNanos(),
            nowMillis = System.currentTimeMillis(),
        )
    }

    companion object {
        const val ACTION_TRANSITIONS = "me.meeshy.app.motion.action.TRANSITIONS"
    }
}
