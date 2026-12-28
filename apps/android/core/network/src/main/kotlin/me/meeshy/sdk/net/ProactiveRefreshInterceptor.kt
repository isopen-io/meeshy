package me.meeshy.sdk.net

import okhttp3.Interceptor
import okhttp3.Response

/**
 * Renouvelle AVANT l'envoi un JWT échu ([SessionRefresher.jwtToRenewBefore]) pour ce qui ne passe pas par
 * [RenewingCallFactory] : la poignée de main de la socket, un appel bloquant, l'envoi qui repart après une preuve d'adresse
 * (le jeton a pu échoir pendant que la personne tapait son code). Un appel de Retrofit arrive ici sous un jeton déjà frais.
 *
 * L'attente s'arrête avec l'appel, et un échec ne bloque pas l'envoi : le 401 prendra le relais.
 */
public class ProactiveRefreshInterceptor(private val refresher: SessionRefresher) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        refresher.jwtToRenewBefore(request)?.let { expired ->
            refresher.renewBlocking(expired, sentUnderGeneration = null) { chain.call().isCanceled() }
        }
        return chain.proceed(request)
    }
}
