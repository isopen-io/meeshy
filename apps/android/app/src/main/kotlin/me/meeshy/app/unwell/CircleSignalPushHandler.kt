package me.meeshy.app.unwell

import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.app.battery.ForegroundProbe
import me.meeshy.app.push.IncomingPush
import me.meeshy.sdk.model.unwell.UnwellContract
import me.meeshy.sdk.unwell.UnwellStore

/**
 * Les pushes du signal neutre d'un Sang (#18749, « je ne me sens pas bien »), avant le chemin des messages. Le push est
 * NEUTRE (`circle_signal` : « {nom} a besoin de toi », aucun mot de santé chez Google), et le client n'en compose JAMAIS
 * un autre :
 * - `circle_signal` app OUVERTE : avalé — `unwell:declared` a déjà fait défiler la SyncPill et peint l'état ; app fermée,
 *   la bannière servie part comme tout push ;
 * - `circle_signal_cleared` : l'état de la personne nommée disparaît TOUJOURS, comme à `unwell:cleared` ; app ouverte,
 *   aucune bannière ; app fermée, elle REMPLACE le signal sous la même clé.
 */
@Singleton
class CircleSignalPushHandler internal constructor(
    private val clear: (String) -> Unit,
    private val foreground: ForegroundProbe,
) {
    @Inject
    constructor(store: UnwellStore, foreground: ForegroundProbe) : this(store::clearFromPush, foreground)

    /** `true` quand le push est traité ici ; `false` laisse passer le chemin suivant. */
    fun handle(push: IncomingPush): Boolean {
        val type = push.payload.type ?: push.data["type"]
        UnwellContract.clearedUserId(push.data)?.let(clear)
        return type in UnwellContract.PUSH_TYPES && foreground.isForeground()
    }
}
