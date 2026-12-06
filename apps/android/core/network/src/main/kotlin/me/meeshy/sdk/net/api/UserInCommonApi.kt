package me.meeshy.sdk.net.api

import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.profile.InCommonWire
import me.meeshy.sdk.net.routes.ApiRoutesUsers
import retrofit2.http.GET
import retrofit2.http.Path
import retrofit2.http.Query

/** « En commun » (#19414) — miroir de `UsersEndpoint.byIdInCommon` d'iOS. */
interface UserInCommonApi {
    /**
     * Ce que je partage avec [userId] : communautés, amis et médias, chacune gardée par le cercle commun côté passerelle
     * (une partie verrouillée ne porte que son cercle). [parts] liste les parties demandées ; [mediaKind] demande la page
     * de médias d'un seul type (`null` : la première page, tous types mêlés).
     */
    @GET(ApiRoutesUsers.BY_ID_IN_COMMON)
    suspend fun inCommon(
        @Path("id") userId: String,
        @Query("parts") parts: String = ALL_PARTS,
        @Query("mediaKind") mediaKind: String? = null,
    ): ApiResponse<InCommonWire>

    companion object {
        const val ALL_PARTS: String = "communities,friends,media"
        const val MEDIA_PART: String = "media"
    }
}
