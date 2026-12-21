package me.meeshy.app.calls

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flow
import me.meeshy.sdk.model.call.CallSignalRetryPolicy
import javax.inject.Inject
import javax.inject.Singleton

/**
 * La couture du chien de garde « l'offre n'est jamais venue » (iOS `scheduleSdpOfferTimeout`) : [countdown] émet UNE
 * fois, au bout de [CallSignalRetryPolicy.OFFER_NEVER_CAME_TIMEOUT_MS], tant qu'il est collecté. L'appelé qui a décroché
 * sans offre attend un appelant qui ne vient pas : sans lui seule la borne de connexion de 45 s le délivrait.
 */
interface CallOfferWatchdog {
    fun countdown(): Flow<Unit>

    companion object {
        /** Sans chien de garde : le comportement d'avant lui. */
        val None: CallOfferWatchdog = object : CallOfferWatchdog {
            override fun countdown(): Flow<Unit> = emptyFlow()
        }
    }
}

/** Production : une émission après les 30 s réelles. */
@Singleton
class RealCallOfferWatchdog @Inject constructor() : CallOfferWatchdog {
    override fun countdown(): Flow<Unit> = flow {
        delay(CallSignalRetryPolicy.OFFER_NEVER_CAME_TIMEOUT_MS)
        emit(Unit)
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface CallOfferWatchdogModule {
    @Binds
    fun bindCallOfferWatchdog(impl: RealCallOfferWatchdog): CallOfferWatchdog
}
