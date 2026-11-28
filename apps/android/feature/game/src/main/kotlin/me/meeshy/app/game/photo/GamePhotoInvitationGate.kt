package me.meeshy.app.game.photo

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull

/*
 * L'INVITATION À IMMORTALISER, À L'ÉCRAN (#20755, tranche Android de #20643) — iso de `GamePhotoInvitationGate` et de
 * `GamePhotoInvitationFeed` (iOS, #20818), eux-mêmes miroirs de `photoAlertContextFree` et de `GamePhotoAlertHost` du web
 * (#10174). Le modèle ([GamePhotoInvitations], #20783) tient la file, la mémoire et l'accusé ; ce fichier dit QUAND
 * l'invitation se lit et QUAND elle paraît, et nourrit la file de chaque lecture du CACHE du jeu.
 */

/** QUAND l'invitation se lit et QUAND elle paraît. */
object GamePhotoInvitationGate {

    /** La bannière s'efface seule : l'étape reste dans la file et au carnet (`PHOTO_ALERT_BANNER_MS`). */
    const val BANNER_MILLIS: Long = 8_000L

    /** Ce que l'écran fait en ce moment. */
    data class Context(
        /** Un écran principal : ni un fil, ni Progression, ni une page du jeu, ni le lecteur de réels. */
        val hosted: Boolean,
        val callLive: Boolean,
        /** Le composer ou une story occupe l'écran. */
        val composerOrStoryOpen: Boolean,
        val onboarding: Boolean,
        /** Une célébration du jeu occupe l'écran ([me.meeshy.sdk.game.GameMomentPresence]). */
        val momentOnScreen: Boolean,
    )

    /** Le jeu se lit pour l'invitation : un compte connecté, ni « Jeu masqué » ni « Célébrations » coupées. */
    fun reads(userId: String?, offersPhotos: Boolean): Boolean = !userId.isNullOrEmpty() && offersPhotos

    /** L'invitation peut paraître maintenant. Sinon elle attend, sans rien perdre. */
    fun isFree(context: Context): Boolean =
        context.hosted && !context.callLive && !context.composerOrStoryOpen && !context.onboarding && !context.momentOnScreen

    /** Ce qui est à l'écran pour le compte connecté ; l'invitation d'un autre compte ne paraît jamais. */
    fun shown(invitation: PendingPhotoInvitation?, userId: String?, reads: Boolean, context: Context): PendingPhotoInvitation? =
        invitation?.takeIf { reads && isFree(context) && it.userId == userId }

    /** La phrase de reprise : seulement quand l'étape PROPOSÉE n'est pas celle qu'on annonce. */
    fun resumes(invitation: PendingPhotoInvitation): Boolean = invitation.propose.id != invitation.announce.id

    /** La bannière : ce qui est montré, tant que la feuille ne l'a pas prise et qu'elle ne s'est pas effacée. */
    fun banner(shown: PendingPhotoInvitation?, sheetOpen: Boolean, fadedId: String?): PendingPhotoInvitation? =
        shown?.takeIf { !sheetOpen && it.id != fadedId }
}

/**
 * Nourrit la file de chaque lecture du CACHE du jeu (`EngagementProgressRepository.observeCachedGame`) : à l'ouverture,
 * puis à chaque écriture du cache. Aucune requête ne part pour l'invitation. Un changement de compte, « Jeu masqué » ou
 * « Célébrations » coupées retirent l'invitation tenue ([forget], soit [GamePhotoInvitations.forget]) et ne lisent plus
 * rien ; [observe] reçoit chaque bloc lu pour le compte qui lit, soit [GamePhotoInvitations.observe].
 */
object GamePhotoInvitationFeed {

    suspend fun <G : Any> follow(
        userId: Flow<String?>,
        offersPhotos: Flow<Boolean>,
        game: Flow<G?>,
        forget: (String?) -> Unit,
        observe: suspend (String, G) -> Unit,
    ) {
        combine(userId, offersPhotos) { id, offers -> id.takeIf { GamePhotoInvitationGate.reads(id, offers) } }
            .distinctUntilChanged()
            .collectLatest { reader ->
                forget(reader)
                reader ?: return@collectLatest
                game.filterNotNull().collect { observe(reader, it) }
            }
    }
}
