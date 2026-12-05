package me.meeshy.app.motion

import android.Manifest
import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.location.ActivityRecognition
import com.google.android.gms.location.ActivityTransition
import com.google.android.gms.location.ActivityTransitionRequest
import me.meeshy.sdk.model.motion.ActivityTransitionReadings
import me.meeshy.sdk.model.motion.MotionPermissionRule
import timber.log.Timber

/**
 * Le branchement Play Services de [ActivityTransitionMotionSource] : `requestActivityTransitionUpdates` vers un
 * `PendingIntent` EXPLICITE (Android 14 l'exige d'un intent modifiable) qui vise [MotionTransitionReceiver], non exporté.
 */
internal class PlayServicesActivityTransitionPort(context: Context) : ActivityTransitionPort {
    private val context = context.applicationContext
    private val client by lazy { ActivityRecognition.getClient(this.context) }

    override val servicesPresent: Boolean by lazy {
        GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(this.context) == ConnectionResult.SUCCESS
    }

    override fun permissionGranted(): Boolean =
        Build.VERSION.SDK_INT < MotionPermissionRule.MIN_SDK_FOR_PERMISSION ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACTIVITY_RECOGNITION) == PackageManager.PERMISSION_GRANTED

    @SuppressLint("MissingPermission")
    override fun request(onOutcome: (Boolean) -> Unit) {
        if (!permissionGranted()) return onOutcome(false)
        val request = ActivityTransitionRequest(
            ActivityTransitionReadings.requested().map { spec ->
                ActivityTransition.Builder().setActivityType(spec.activityType).setActivityTransition(spec.transitionType).build()
            },
        )
        runCatching {
            client.requestActivityTransitionUpdates(request, pendingIntent())
                .addOnSuccessListener { onOutcome(true) }
                .addOnFailureListener { error ->
                    Timber.w(error, "Activity transition request refused")
                    onOutcome(false)
                }
        }.onFailure { error ->
            Timber.w(error, "Activity transition request failed")
            onOutcome(false)
        }
    }

    @SuppressLint("MissingPermission")
    override fun remove() {
        runCatching { client.removeActivityTransitionUpdates(pendingIntent()) }
            .onFailure { Timber.w(it, "Activity transition removal failed") }
    }

    private fun pendingIntent(): PendingIntent {
        val intent = Intent(context, MotionTransitionReceiver::class.java).setAction(MotionTransitionReceiver.ACTION_TRANSITIONS)
        val mutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
        return PendingIntent.getBroadcast(context, REQUEST_CODE, intent, PendingIntent.FLAG_UPDATE_CURRENT or mutable)
    }

    private companion object {
        const val REQUEST_CODE = 18742
    }
}
