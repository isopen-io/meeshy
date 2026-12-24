package me.meeshy.sdk.kernel

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton
import me.meeshy.core.datastore.SecretVault
import me.meeshy.core.kernel.deposit.KernelDepositPins
import me.meeshy.sdk.model.security.SecureStore

/** L'épingle de l'ajout au Kernel sans code (#25158) : une instance pour l'écran, la feuille d'ajout et la déconnexion. */
@Module
@InstallIn(SingletonComponent::class)
internal object KernelDepositPinsModule {
    @Provides
    @Singleton
    fun providesKernelDepositPins(@SecretVault vault: SecureStore): KernelDepositPins = KernelDepositPins(vault)
}
