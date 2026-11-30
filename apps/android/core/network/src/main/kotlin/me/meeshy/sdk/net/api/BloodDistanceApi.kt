package me.meeshy.sdk.net.api

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.blooddistance.BloodDistanceSnapshotWire
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.routes.ApiRoutesRelations
import retrofit2.http.GET

/**
 * La distance d'un Sang (#18752) — la seule route REST du contrat (`routes/relations/distances.ts`), adressée par le
 * registre GÉNÉRÉ [ApiRoutesRelations]. Aucun rapport montant, aucun réglage : la passerelle la calcule.
 */
interface BloodDistanceApi {
    /** Le rattrapage à chaque (re)connexion : les distances qu'on me sert (vide hors position du Sang). */
    @GET(ApiRoutesRelations.DISTANCES)
    suspend fun snapshot(): ApiResponse<BloodDistanceSnapshotWire>
}

/** L'interface REST de la distance d'un Sang ([BloodDistanceApi]), sur le client authentifié partagé. */
@Module
@InstallIn(SingletonComponent::class)
internal object BloodDistanceRoutesModule {
    @Provides
    fun providesBloodDistanceApi(api: MeeshyApi): BloodDistanceApi = api.service(BloodDistanceApi::class.java)
}
