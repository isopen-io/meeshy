package me.meeshy.app.callavailability

import android.app.NotificationManager
import android.content.Context
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.app.battery.ForegroundProbe
import me.meeshy.app.push.IncomingPush
import me.meeshy.sdk.callavailability.CallAvailabilityStore
import me.meeshy.sdk.model.callavailability.CallAvailabilityContract

/**
 * Les pushes « dispo pour un appel » (#18743), avant le chemin des messages. Le serveur compose et traduit la bannière ;
 * le client n'en compose JAMAIS une autre :
 * - `call_availability` app OUVERTE : avalé — `call-availability:updated` a déjà fait défiler la SyncPill ; app fermée,
 *   la bannière servie part par le chemin des messages, indexée par la personne ([CallAvailabilityContract.bannerKey]) ;
 * - `call_availability_ended` : le statut de la personne nommée disparaît TOUJOURS ; app ouverte, aucune bannière et la
 *   bannière déjà livrée de la pose est retirée ; app fermée, la bannière de fin la REMPLACE sous le même index.
 */
@Singleton
class CallAvailabilityPushHandler internal constructor(
    private val clear: (String) -> Unit,
    private val retireBanner: (Int) -> Unit,
    private val foreground: ForegroundProbe,
) {
    @Inject
    constructor(store: CallAvailabilityStore, @ApplicationContext context: Context, foreground: ForegroundProbe) : this(
        store::clearFromPush,
        { index -> (context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager)?.cancel(index) },
        foreground,
    )

    /** `true` quand le push est traité ici ; `false` laisse passer le chemin suivant. */
    fun handle(push: IncomingPush): Boolean {
        val type = push.payload.type ?: push.data["type"]
        if (type !in CallAvailabilityContract.PUSH_TYPES) return false
        val open = foreground.isForeground()
        CallAvailabilityContract.endedUserId(push.data)?.let { userId ->
            clear(userId)
            if (open) retireBanner(CallAvailabilityContract.bannerKeyOf(userId).hashCode())
        }
        return open
    }
}
