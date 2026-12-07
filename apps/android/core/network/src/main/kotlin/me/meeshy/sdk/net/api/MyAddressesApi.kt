package me.meeshy.sdk.net.api

import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.profile.MyAddressBody
import me.meeshy.sdk.model.profile.MyAddressDeleted
import me.meeshy.sdk.model.profile.MyAddressOrderBody
import me.meeshy.sdk.model.profile.MyAddressWire
import me.meeshy.sdk.model.profile.MyAddressesPayload
import me.meeshy.sdk.net.routes.ApiRoutesUsers
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path

/** « Mes adresses » (#18863) : ce que le propriétaire déclare sur sa fiche, lu et écrit depuis la face Liens. */
interface MyAddressesApi {
    @GET(ApiRoutesUsers.ME_ADDRESSES)
    suspend fun list(): ApiResponse<MyAddressesPayload>

    @POST(ApiRoutesUsers.ME_ADDRESSES)
    suspend fun create(@Body body: MyAddressBody): ApiResponse<MyAddressWire>

    @PATCH(ApiRoutesUsers.ME_ADDRESSES_BY_ID)
    suspend fun update(@Path("id") id: String, @Body body: MyAddressBody): ApiResponse<MyAddressWire>

    @DELETE(ApiRoutesUsers.ME_ADDRESSES_BY_ID)
    suspend fun delete(@Path("id") id: String): ApiResponse<MyAddressDeleted>

    @PUT(ApiRoutesUsers.ME_ADDRESSES_ORDER)
    suspend fun reorder(@Body body: MyAddressOrderBody): ApiResponse<MyAddressesPayload>
}
