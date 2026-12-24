package me.meeshy.sdk.kernel

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Singleton
import me.meeshy.core.datastore.SecretVault
import me.meeshy.core.kernel.deposit.KernelDepositPins
import me.meeshy.sdk.model.security.SecureStore
import me.meeshy.sdk.session.AccountDeviceDataEraser

/** L'épingle de l'ajout au Kernel sans code (#25158) : une instance pour l'écran, la feuille d'ajout et la déconnexion. */
@Module
@InstallIn(SingletonComponent::class)
internal object KernelDepositPinsModule {
    @Provides
    @Singleton
    fun providesKernelDepositPins(@SecretVault vault: SecureStore): KernelDepositPins = KernelDepositPins(vault)

    /** Un compte supprimé quitte l'appareil : son épingle aussi. */
    @Provides
    @IntoSet
    fun providesKernelDepositPinsEraser(pins: KernelDepositPins): AccountDeviceDataEraser = AccountDeviceDataEraser { account ->
        pins.forget(account)
        true
    }
}
