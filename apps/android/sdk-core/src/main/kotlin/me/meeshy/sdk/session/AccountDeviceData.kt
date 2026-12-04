package me.meeshy.sdk.session

import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.Multibinds

/**
 * Ce qu'un module garde sur l'appareil AU NOM d'un compte, hors de Room et du coffre (iOS : le dossier du jeu
 * `MeeshyGame/<id>`, #10482). Quand ce compte est supprimé, [SessionRefusalCenter] demande à chaque gardien de l'effacer ;
 * aucun autre compte n'est touché. `true` quand il n'en reste rien.
 */
public fun interface AccountDeviceDataEraser {
    public fun erase(accountId: String): Boolean
}

@Module
@InstallIn(SingletonComponent::class)
internal interface AccountDeviceDataModule {
    @Multibinds
    fun erasers(): Set<@JvmSuppressWildcards AccountDeviceDataEraser>
}
