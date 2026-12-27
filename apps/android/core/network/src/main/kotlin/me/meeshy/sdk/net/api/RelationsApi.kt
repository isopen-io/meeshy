package me.meeshy.sdk.net.api

import kotlinx.serialization.Serializable
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.relation.ListeningCategoryShareBody
import me.meeshy.sdk.model.relation.NewsNotifyBody
import me.meeshy.sdk.model.relation.BringBlockBody
import me.meeshy.sdk.model.relation.TalkieBlockBody
import me.meeshy.sdk.model.relation.TogetherBlockBody
import me.meeshy.sdk.model.relation.NowPlayingSnapshotWire
import me.meeshy.sdk.model.relation.GroupedPersonSettingsWire
import me.meeshy.sdk.model.relation.RelationPersonSettings
import me.meeshy.sdk.model.relation.RelationLink
import me.meeshy.sdk.model.relation.RelationLinkWire
import me.meeshy.sdk.model.relation.RelationProgressWire
import me.meeshy.sdk.model.relation.RelationRitualBody
import me.meeshy.sdk.model.relation.RelationRitualStep
import me.meeshy.sdk.model.relation.RelationsConfig
import me.meeshy.sdk.model.relation.LocationAskAck
import me.meeshy.sdk.model.relation.LocationAskBody
import me.meeshy.sdk.model.relation.RelationCheckAnswerAck
import me.meeshy.sdk.model.relation.RelationCheckAnswerBody
import me.meeshy.sdk.model.relation.RelationCheckAskAck
import me.meeshy.sdk.model.relation.RelationCheckAskBody
import me.meeshy.sdk.model.relation.RelativeStatesWire
import me.meeshy.sdk.model.relation.SharedLocationOwnSnapshotWire
import me.meeshy.sdk.model.relation.SharedLocationRequestAck
import me.meeshy.sdk.model.relation.SharedLocationRequestBody
import me.meeshy.sdk.model.relation.SharedLocationSnapshotWire
import me.meeshy.sdk.net.routes.ApiRoutesRelations
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * La réponse de `GET /relations/:userId` (#13998) : le niveau EFFECTIF du lien du lecteur avec [userId], tel que la
 * passerelle le sert. [effectiveLevel] reste la chaîne brute (`PUBLIC`, `COMMUNITY`, `ACQUAINTANCE`, `FRIEND`, `CLOSE`,
 * `BLOOD`) : un niveau ajouté au serveur avant la mise à jour de l'app n'est pas fatal. `PUBLIC` dit aussi « bloqué » et
 * « inconnu » — voulu côté serveur.
 */
@Serializable
data class RelationLevelResponse(
    val userId: String,
    val effectiveLevel: String,
    /** Élargissement #14910 : `false` quand je ne peux pas demander de monter maintenant. Absent ⇒ comportement d'avant. */
    val canRaise: Boolean? = null,
    /** Élargissement #14910 : l'échéance ISO du cool-down de remontée, ou `null`. */
    val raiseBlockedUntil: String? = null,
    /**
     * Élargissement #16623 : le niveau auquel la passerelle juge les outils de cercle (le Bring) — le lien réel, sauf entre
     * deux comptes de l'équipe (Sang sans lien). Absent ⇒ retomber sur [effectiveLevel] ; aucun rôle n'est servi.
     */
    val accessLevel: String? = null,
    /** Mon accord, la date, la progression et l'éligibilité du lien (#26653) ; absents d'une passerelle plus ancienne. */
    val grantedByMe: String? = null,
    val since: String? = null,
    val progress: RelationProgressWire? = null,
    val eligibleFor: String? = null,
) {
    /** Le lien entier que cette lecture porte ; `null` quand la passerelle n'en sert que le niveau. */
    fun link(): RelationLink? =
        grantedByMe?.let { RelationLinkWire(userId, effectiveLevel, it, since, progress, eligibleFor).toLink() }
}

/** Le corps de `POST /relations/:userId/level` (#14910) : le cran visé, strictement sous mon accord ; `PUBLIC` annule le lien. */
@Serializable
data class RelationLowerBody(val level: String)

/** Le corps de `PUT /relations/:userId/blood-bundle` (#20362) : la version de la liste de ce que le Sang ouvre, que l'écran a montrée. */
@Serializable
data class BloodBundleBody(val version: String)

/** La réponse de `PUT /relations/:userId/blood-bundle` (#20362) : l'accord au palier est posé, le Sang est verrouillé. */
@Serializable
data class BloodBundleAcceptance(
    val userId: String,
    val bloodBundleAccepted: Boolean,
    val version: String,
    val lockedByLevel: Boolean,
)

/** Les cercles — miroir de `RelationsEndpoint` d'iOS (`RelationsService.swift`, #13938). */
interface RelationsApi {
    /** Le niveau de lien avec une personne. */
    @GET(ApiRoutesRelations.BY_USER_ID)
    suspend fun byUserId(@Path("userId") userId: String): ApiResponse<RelationLevelResponse>

    /**
     * « Mes cercles » : chaque lien d'au moins Connaissance, avec sa progression et son éligibilité. [expand] =
     * `identity` y joint le nom et l'avatar de chaque personne (#26653) ; [ifNoneMatch] rejoue l'ETag de la dernière
     * liste lue : un 304 dit que rien n'a bougé. L'ETag vaut pour la forme demandée, donc un seul appelant le garde.
     */
    @GET(ApiRoutesRelations.ROOT)
    suspend fun links(
        @Header("If-None-Match") ifNoneMatch: String? = null,
        @Query("expand") expand: String? = null,
    ): Response<ApiResponse<List<RelationLinkWire>>>

    /**
     * Les états partagés de mes liens, en une réponse (#26659) : [kinds] nomme les états à lire, séparés par des virgules
     * (`RelativeStatesWire.query`). Un bloc refusé ou en panne est absent, jamais vide.
     */
    @GET(ApiRoutesRelations.STATES)
    suspend fun states(@Query("kinds") kinds: String): ApiResponse<RelativeStatesWire>

    /** Ce que mes Proches et mes Sangs écoutent en ce moment, tronqué par la passerelle à ce qu'ils me partagent (#16686). */
    @GET(ApiRoutesRelations.NOW_PLAYING)
    suspend fun nowPlaying(): ApiResponse<NowPlayingSnapshotWire>

    /**
     * Les positions qu'on me partage en ce moment (#16985), tronquées par la passerelle à la précision que chaque émetteur
     * m'a donnée et filtrées par [bbox] (`minLon,minLat,maxLon,maxLat`, `SharedLocationBounds.queryValue`) ; `null` = toute
     * la carte.
     */
    @GET(ApiRoutesRelations.LOCATIONS)
    suspend fun sharedLocations(@Query("bbox") bbox: String? = null): ApiResponse<SharedLocationSnapshotWire>

    /**
     * MON partage en cours, tel que la passerelle le sert (#18389) : qui, à quelle précision, jusqu'à quand — jamais une
     * position. Chaque appareil du compte s'y recale à chaque socket accrochée et à chaque annonce (#18578).
     */
    @GET(ApiRoutesRelations.LOCATIONS_MINE)
    suspend fun ownSharedLocation(): ApiResponse<SharedLocationOwnSnapshotWire>

    /**
     * « Demander à prolonger » / « Redemander » (#19204, #22646) : `{ kind: 'extend' | 'reask' }`, adressée à l'émetteur
     * [userId]. Dès Ami ; une par paire et par fenêtre ; rien ne change tant qu'il ne partage pas lui-même.
     */
    @POST(ApiRoutesRelations.BY_USER_ID_LOCATION_REQUEST)
    suspend fun requestLocation(
        @Path("userId") userId: String,
        @Body body: SharedLocationRequestBody,
    ): ApiResponse<SharedLocationRequestAck>

    /**
     * « Tu es où ? » (#23175, #23317) : demande sa position à [userId], dès Ami, une fois par paire toutes les 30 minutes
     * (`SHARED_LOCATION_REQUEST_TOO_SOON`). Seul son « Oui » renvoie la sienne.
     */
    @POST(ApiRoutesRelations.BY_USER_ID_LOCATION_ASK)
    suspend fun askLocation(
        @Path("userId") userId: String,
        @Body body: LocationAskBody,
    ): ApiResponse<LocationAskAck>

    /**
     * « Tu vas bien ? » / « Dispo pour un appel ? » (#25268, #25270) : `{ kind: 'wellbeing' | 'call' }` adressée à [userId].
     * La loi de la paire décide ; une par paire et par type toutes les 10 minutes (`RELATION_CHECK_TOO_SOON`).
     */
    @POST(ApiRoutesRelations.BY_USER_ID_CHECK_ASK)
    suspend fun askCheck(
        @Path("userId") userId: String,
        @Body body: RelationCheckAskBody,
    ): ApiResponse<RelationCheckAskAck>

    /** Répondre à une demande reçue (#25268) : `{ answer: 'fine' | 'available' | 'not-now' }`, une fois, du seul sollicité. */
    @POST(ApiRoutesRelations.CHECKS_BY_ASK_ID_ANSWER)
    suspend fun answerCheck(
        @Path("askId") askId: String,
        @Body body: RelationCheckAnswerBody,
    ): ApiResponse<RelationCheckAnswerAck>

    /** Les niveaux, leurs libellés des sept langues et leurs icônes. */
    @GET(ApiRoutesRelations.CONFIG)
    suspend fun config(): ApiResponse<RelationsConfig>

    /** Baisser MON accord d'un lien (#14910) : rétrograder d'un cran, ou annuler le lien avec `PUBLIC`. Rend la vue du lien. */
    @POST(ApiRoutesRelations.BY_USER_ID_LEVEL)
    suspend fun lower(@Path("userId") userId: String, @Body body: RelationLowerBody): ApiResponse<RelationLinkWire>

    /** Les réglages que JE pose pour l'autre (#13936, #13935, #16836) : `bringBlocked`, `talkieBlocked`, `listeningCategoryShared`. */
    @GET(ApiRoutesRelations.BY_USER_ID_SETTINGS)
    suspend fun settings(@Path("userId") userId: String): ApiResponse<RelationPersonSettings>

    /**
     * La même lecture, avec en plus ce que je règle pour cette personne dans chaque domaine d'appareil et mon niveau d'accès
     * (#26646) : [include] nomme les domaines, séparés par des virgules (`PersonSettingsDomain.query`). Une passerelle plus
     * ancienne répond 200 SANS `domains`.
     */
    @GET(ApiRoutesRelations.BY_USER_ID_SETTINGS)
    suspend fun groupedSettings(
        @Path("userId") userId: String,
        @Query("include") include: String,
    ): ApiResponse<GroupedPersonSettingsWire>

    /** Bloquer (ou non) les Bring de cette personne vers moi ; l'autre n'en est pas prévenu. Rend les réglages servis. */
    @PUT(ApiRoutesRelations.BY_USER_ID_SETTINGS)
    suspend fun setBringBlocked(@Path("userId") userId: String, @Body body: BringBlockBody): ApiResponse<RelationPersonSettings>

    /** Couper (ou non) le talkie de cette personne vers moi (#16675) : sa voix arrive alors en message vocal. */
    @PUT(ApiRoutesRelations.BY_USER_ID_SETTINGS)
    suspend fun setTalkieBlocked(@Path("userId") userId: String, @Body body: TalkieBlockBody): ApiResponse<RelationPersonSettings>

    /** Couper (ou non) les invitations « regarder ou écouter ensemble » de cette personne (#17023) ; elle n'en est pas prévenue. */
    @PUT(ApiRoutesRelations.BY_USER_ID_SETTINGS)
    suspend fun setTogetherBlocked(@Path("userId") userId: String, @Body body: TogetherBlockBody): ApiResponse<RelationPersonSettings>

    /** Accorder (ou retirer) « Ce que j'écoute » à cette personne (#16836) : refusé par défaut, l'autre n'en est pas prévenu. */
    @PUT(ApiRoutesRelations.BY_USER_ID_SETTINGS)
    suspend fun setListeningCategoryShared(
        @Path("userId") userId: String,
        @Body body: ListeningCategoryShareBody,
    ): ApiResponse<RelationPersonSettings>

    /** Être prévenu (ou non) des nouveautés de cette personne, hors du cran de son cercle (#23464) ; elle n'en est pas prévenue. */
    @PUT(ApiRoutesRelations.BY_USER_ID_SETTINGS)
    suspend fun setNewsNotify(@Path("userId") userId: String, @Body body: NewsNotifyBody): ApiResponse<RelationPersonSettings>

    /** Le rituel du Sang : `start` ouvre ou rejoint, `hold` se rejoue tant qu'on tient l'écran, `confirm` scelle. */
    @POST(ApiRoutesRelations.BY_USER_ID_RITUAL)
    suspend fun ritual(@Path("userId") userId: String, @Body body: RelationRitualBody): ApiResponse<RelationRitualStep>

    /** Accepter l'accord au palier d'un Sang déjà scellé (#20362) : `409 RELATION_BLOOD_BUNDLE_OUTDATED` si la version est périmée. */
    @PUT(ApiRoutesRelations.BY_USER_ID_BLOOD_BUNDLE)
    suspend fun acceptBloodBundle(@Path("userId") userId: String, @Body body: BloodBundleBody): ApiResponse<BloodBundleAcceptance>
}
