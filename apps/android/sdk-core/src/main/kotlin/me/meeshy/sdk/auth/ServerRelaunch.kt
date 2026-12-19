package me.meeshy.sdk.auth

import android.content.Context
import android.content.Intent

/**
 * Relance l'app sur le serveur persisté. Le client réseau, le socket et les adresses des médias sont dérivés UNE fois
 * par processus du serveur choisi (`NetworkModule.providesMeeshyConfig`) : seul un nouveau processus les aligne tous —
 * après un changement d'environnement au sélecteur, ou la reprise d'un compte gardé dans le sien (#21245).
 */
fun relaunchOnPersistedServer(context: Context) {
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    val component = launch.component ?: return
    context.startActivity(Intent.makeRestartActivityTask(component))
    Runtime.getRuntime().exit(0)
}
