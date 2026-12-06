package me.meeshy.sdk.net.api

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import me.meeshy.sdk.net.MeeshyApi

/** L'interface REST d'« En commun » ([UserInCommonApi]), sur le client authentifié partagé. */
@Module
@InstallIn(SingletonComponent::class)
internal object UserInCommonRoutesModule {

    @Provides
    fun providesUserInCommonApi(api: MeeshyApi): UserInCommonApi = api.service(UserInCommonApi::class.java)
}
