package me.meeshy.sdk.session

/**
 * #22012 — le démontage de session, construit à la PREMIÈRE purge et non à l'injection. Son graphe (la base, chaque
 * cache par compte) était assemblé sur le fil principal de `Application.onCreate` par tout ce qui tient un
 * [SessionTeardown] (`AuthRepository`, donc le centre des refus de session) : environ 30 % de l'injection de
 * l'Application, pour un objet qui ne sert qu'à la déconnexion. Chaque purge part vers la même purge du démontage
 * résolu ; il n'est résolu qu'une fois.
 */
public class DeferredSessionTeardown(resolve: () -> SessionTeardown) : SessionTeardown {
    private val target: SessionTeardown by lazy(LazyThreadSafetyMode.SYNCHRONIZED, resolve)

    override suspend fun wipe() {
        target.wipe()
    }

    override suspend fun wipeAfterServerInvalidation() {
        target.wipeAfterServerInvalidation()
    }

    override suspend fun wipeIfStillSignedOut(stillSignedOut: () -> Boolean): Boolean =
        target.wipeIfStillSignedOut(stillSignedOut)
}
