package me.meeshy.app.auth

import android.content.Context
import me.meeshy.sdk.auth.relaunchOnPersistedServer

/**
 * Relance l'app sur le serveur qui vient d'être choisi (sélecteur développeur/QA) ou sur celui du compte repris
 * (#21245). Sans cela, l'étiquette disait « staging » pendant que la connexion partait en production.
 */
internal fun restartToApplyServer(context: Context) = relaunchOnPersistedServer(context)
