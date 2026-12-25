package me.meeshy.sdk.appearance

import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.sdk.model.appearance.AppearancePackDomain
import me.meeshy.sdk.model.appearance.InstalledPackSummary
import me.meeshy.sdk.model.appearance.WallpaperPackOptions
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.PackApi
import me.meeshy.sdk.net.api.detail
import me.meeshy.sdk.net.api.installed
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.session.PerAccountCache

/**
 * Les packs de fonds installés et possédés (`GET /packs/wallpaper/installed`) — cache d'abord : la dernière liste lue
 * pour CE compte se repeint aussitôt à la réouverture du sélecteur (`InstalledWallpapersMemo` d'iOS), la relecture
 * réseau la remplace. Une panne ne conclut rien (`null` : les packs installés d'office) ; un 404 (ancien serveur) ⇒ aucun pack.
 * Les packs servis non embarqués de la liste chargent leur contrat (#16265) : ils se peignent dans le sélecteur ET au fond du fil.
 */
@Singleton
class WallpaperPackRepository @Inject constructor(
    private val api: PackApi,
    private val served: ServedAppearanceContractStore,
) : PerAccountCache {

    @Volatile
    private var memo: List<InstalledPackSummary>? = null

    /** La dernière liste lue pour ce compte, sans réseau. */
    val cached: List<InstalledPackSummary>? get() = memo

    suspend fun refresh(): List<InstalledPackSummary>? {
        val list = when (val result = apiCall { api.installed(AppearancePackDomain.WALLPAPER) }) {
            is NetworkResult.Success -> result.data.packs
            is NetworkResult.Failure -> WallpaperPackOptions.installedFromFailure(result.error.httpStatus)
        }
        if (list != null) memo = list
        served.sync(AppearancePackDomain.WALLPAPER, list)
        return list
    }

    /**
     * Le fond posé pour tous vient d'un pack que le lecteur n'a pas (#26356) : son contrat se lit sur la fiche du pack, qui
     * se peint alors sans jamais se proposer. Une panne garde le fond du type jusqu'à la prochaine ouverture du fil.
     */
    suspend fun lend(slug: String) {
        val detail = (apiCall { api.detail(AppearancePackDomain.WALLPAPER, slug) } as? NetworkResult.Success)?.data
        detail?.contract?.let { served.lend(slug, it) }
    }

    override suspend fun clear() {
        memo = null
    }
}

@Module
@InstallIn(SingletonComponent::class)
abstract class WallpaperPackModule {
    @Binds
    @IntoSet
    abstract fun bindWallpaperPackAccountCache(impl: WallpaperPackRepository): PerAccountCache

    companion object {
        @Provides
        @Singleton
        fun providePackApi(api: MeeshyApi): PackApi = api.service(PackApi::class.java)
    }
}
