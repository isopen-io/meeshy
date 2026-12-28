package me.meeshy.sdk.net

import kotlinx.coroutines.asContextElement
import kotlinx.coroutines.withContext
import me.meeshy.sdk.model.net.ClientCapability
import me.meeshy.sdk.model.net.SurfaceIdentityRefOptIn
import okhttp3.Request

/**
 * La capacité que porte la lecture EN COURS (#26651, miroir de `ClientCapabilities.announcing` iOS), tenue par la coroutine
 * qui la demande. Retrofit construit l'appel OkHttp sur le fil de l'appelant, où [MutationIdCallFactory] la lit : aucune
 * méthode d'API n'a à la recevoir, et une lecture qui ne sait pas compléter une personne réduite ne l'annonce jamais.
 */
internal object SurfaceIdentityAnnouncement {
    private val current = ThreadLocal<ClientCapability?>()

    fun element(capability: ClientCapability) = current.asContextElement(capability)

    /** La requête étiquetée [SurfaceIdentityRefOptIn] quand sa lecture en annonce une ; inchangée sinon. */
    fun stamped(request: Request): Request {
        val capability = current.get() ?: return request
        return request.newBuilder().tag(SurfaceIdentityRefOptIn::class.java, SurfaceIdentityRefOptIn(capability)).build()
    }
}

/**
 * Exécute [read] en annonçant [capability], une capacité d'identités réduites : CHAQUE requête qu'elle construit part avec. La
 * page rendue peut porter des personnes réduites, que l'appelant complète avant de s'en servir.
 */
public suspend fun <T> announcing(capability: ClientCapability, read: suspend () -> T): T =
    withContext(SurfaceIdentityAnnouncement.element(capability)) { read() }
