package me.meeshy.app.push

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationCompat
import dagger.hilt.android.qualifiers.ApplicationContext
import me.meeshy.app.R
import me.meeshy.sdk.model.call.IncomingCallFullScreenLaw
import me.meeshy.sdk.model.call.IncomingCallFullScreenOutcome
import javax.inject.Inject

/**
 * L'invitation, faite UNE fois, à rétablir le plein écran des appels (Android 14+, #25753).
 *
 * Quand le droit `USE_FULL_SCREEN_INTENT` est retiré, l'appel sonne quand même en notification : l'app ne peut pas
 * ouvrir de boîte depuis l'arrière-plan, l'invitation est donc une notification discrète dont le toucher ouvre
 * l'écran système du droit. Elle est SILENCIEUSE : postée pendant que l'appel sonne, elle ne doit ni couvrir la
 * sonnerie ni chasser la bulle d'appel ; on la trouve dans le volet une fois l'appel passé. Le registre est posé AVANT
 * l'envoi : deux appels qui se croisent n'invitent pas deux fois.
 */
class FullScreenCallInvitation internal constructor(
    private val context: Context,
    private val sdkInt: Int,
    private val readRight: (NotificationManager) -> Boolean,
) {

    @Inject
    constructor(@ApplicationContext context: Context) :
        this(context, Build.VERSION.SDK_INT, { manager -> canUseFullScreenIntent(manager) })

    private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun alreadyMade(): Boolean = prefs.getBoolean(KEY_INVITED, false)

    /** Pose l'invitation si la loi la juge due ; rend ce que la loi a décidé. */
    fun offerIfDue(manager: NotificationManager): IncomingCallFullScreenOutcome {
        val outcome = IncomingCallFullScreenLaw.decide(sdkInt, readRight(manager), alreadyMade())
        if (outcome != IncomingCallFullScreenOutcome.NotificationAndInvite) return outcome
        if (!prefs.edit().putBoolean(KEY_INVITED, true).commit()) return IncomingCallFullScreenOutcome.NotificationOnly
        manager.notify(NOTIFICATION_ID, notification())
        return outcome
    }

    private fun notification(): Notification {
        val settings = Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:${context.packageName}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val tap = PendingIntent.getActivity(
            context,
            NOTIFICATION_ID,
            settings,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val title = context.getString(R.string.call_full_screen_invite_title)
        val body = context.getString(R.string.call_full_screen_invite_body)
        return NotificationCompat.Builder(context, NotificationChannelIds.CHANNEL_SYSTEM_V2)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setCategory(NotificationCompat.CATEGORY_RECOMMENDATION)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setSilent(true)
            .setAutoCancel(true)
            .setContentIntent(tap)
            .build()
    }

    companion object {
        const val NOTIFICATION_ID: Int = 0x6D_46_53
        private const val PREFS = "meeshy_call_full_screen_invitation"
        private const val KEY_INVITED = "invited"

        /**
         * Le droit tel que le système le dit. Avant l'API 34 il est accordé ; une lecture qui échoue ne vaut pas
         * refus (on n'invite pas sur un doute).
         */
        @android.annotation.SuppressLint("NewApi")
        fun canUseFullScreenIntent(manager: NotificationManager, sdkInt: Int = Build.VERSION.SDK_INT): Boolean {
            if (sdkInt < IncomingCallFullScreenLaw.PERMISSION_REVOCABLE_FROM_API) return true
            return runCatching { manager.canUseFullScreenIntent() }.getOrDefault(true)
        }
    }
}
