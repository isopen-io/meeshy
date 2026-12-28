package me.meeshy.sdk.user

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.profile.ProfileCacheRepository

/** Le nom et les images d'une personne, tels qu'une vignette, une bannière ou l'intro d'un anneau les montre (#26655). */
object PublicIdentity {
    const val FIELDS: String = "id,username,firstName,lastName,displayName,avatar,avatarThumbHash,banner,bannerThumbHash"

    /** [card] au nom et aux images de [identity] ; tout le reste de la fiche gardée demeure. */
    fun onto(card: MeeshyUser, identity: MeeshyUser): MeeshyUser = card.copy(
        username = identity.username,
        firstName = identity.firstName,
        lastName = identity.lastName,
        displayName = identity.displayName,
        avatar = identity.avatar,
        avatarThumbHash = identity.avatarThumbHash ?: card.avatarThumbHash.takeIf { identity.avatar == card.avatar },
        banner = identity.banner,
        bannerThumbHash = identity.bannerThumbHash ?: card.bannerThumbHash.takeIf { identity.banner == card.banner },
    )
}

/** L'identité d'une personne, cache d'abord ; `null` quand rien n'est gardé et que le réseau ne répond pas. */
fun interface PublicIdentityReading {
    suspend fun identity(userId: String): MeeshyUser?
}

/**
 * Le cache d'abord, que `user:updated` repeint ; à défaut une lecture étroite, rangée pour la fois suivante. Une identité
 * vieille d'un jour se relit — un changement manqué hors ligne ne reste pas affiché — et sert encore si le réseau manque.
 */
class PublicIdentityReader internal constructor(
    private val profiles: ProfileCacheRepository,
    private val users: UserRepository,
    private val nowMillis: () -> Long,
) : PublicIdentityReading {

    @Inject
    constructor(profiles: ProfileCacheRepository, users: UserRepository) : this(profiles, users, System::currentTimeMillis)

    override suspend fun identity(userId: String): MeeshyUser? {
        val kept = profiles.cachedIdentity(userId)
        if (kept != null && nowMillis() - kept.fetchedAt < FRESH_MILLIS) return kept.value
        return served(userId) ?: kept?.value
    }

    /** L'identité gardée, quel que soit son âge ; sans réseau. */
    suspend fun kept(userId: String): MeeshyUser? = profiles.cachedIdentity(userId)?.value

    /** L'identité du serveur, rangée pour le compte qui l'a demandée ; `null` sans réponse. */
    suspend fun served(userId: String): MeeshyUser? {
        val ticket = profiles.ticket()
        return users.getPublicIdentity(userId).getOrNull()?.also { profiles.storeIdentity(it, ticket) }
    }

    private companion object {
        const val FRESH_MILLIS = 24 * 60 * 60 * 1_000L
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface PublicIdentityModule {
    @Binds
    fun publicIdentityReading(reader: PublicIdentityReader): PublicIdentityReading
}
