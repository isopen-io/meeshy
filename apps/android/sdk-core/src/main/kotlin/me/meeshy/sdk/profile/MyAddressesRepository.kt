package me.meeshy.sdk.profile

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.flow.updateAndGet
import me.meeshy.sdk.model.profile.MyAddress
import me.meeshy.sdk.model.profile.MyAddresses
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.MyAddressesApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.session.PerAccountCache
import javax.inject.Inject
import javax.inject.Singleton

/**
 * « Mes adresses » de la face Liens, cache-first : la dernière liste lue se peint d'abord ([cached]), puis [refresh] la revalide
 * en silence. Un serveur qui ne les sert pas encore (404) rend une liste VIDE — la section n'apparaît simplement pas ; un échec
 * réseau rend `null` et garde la liste d'avant (hors ligne, « inconnu » n'est pas « aucune »). Vidée à la déconnexion, et une
 * lecture partie avant la déconnexion ne remplit jamais le cache du compte suivant : chaque [clear] ouvre une nouvelle époque.
 */
@Singleton
class MyAddressesRepository @Inject constructor(
    private val api: MyAddressesApi,
) : PerAccountCache {

    private data class Held(val epoch: Long = 0, val addresses: List<MyAddress>? = null)

    private val held = MutableStateFlow(Held())

    /** La liste du compte, dernière valeur comprise : les écritures optimistes de [MyAddressesWriter] s'y posent aussi. */
    val addresses: Flow<List<MyAddress>?> = held.map { it.addresses }.distinctUntilChanged()

    fun cached(): List<MyAddress>? = held.value.addresses

    /** L'époque du compte : change à chaque déconnexion, pour qu'une écriture partie avant ne remplisse pas le suivant. */
    fun epoch(): Long = held.value.epoch

    /** Pose [list] si le compte est celui de [epoch] ; rend `false` (rien posé) s'il s'est déconnecté entre-temps. */
    fun put(list: List<MyAddress>, epoch: Long): Boolean {
        return held.updateAndGet { if (it.epoch == epoch) it.copy(addresses = list) else it }.epoch == epoch
    }

    suspend fun refresh(): List<MyAddress>? {
        val epoch = held.value.epoch
        val read: List<MyAddress> = when (val result = apiCall { api.list() }) {
            is NetworkResult.Success -> MyAddresses.decode(result.data.addresses)
            is NetworkResult.Failure -> if (result.error.httpStatus == NOT_FOUND) emptyList() else return null
        }
        return read.takeIf { put(read, epoch) }
    }

    override suspend fun clear() {
        held.update { Held(epoch = it.epoch + 1) }
    }

    private companion object {
        const val NOT_FOUND = 404
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal abstract class MyAddressesCacheModule {
    @Binds
    @IntoSet
    abstract fun bindAccountCache(repository: MyAddressesRepository): PerAccountCache
}
