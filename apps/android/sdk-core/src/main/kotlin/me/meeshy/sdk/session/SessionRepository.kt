package me.meeshy.sdk.session

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.withContext
import me.meeshy.sdk.model.AvatarBannerApply
import me.meeshy.sdk.model.ImageUploadTarget
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.ProfileEditApply
import me.meeshy.sdk.model.ProfileGuard
import me.meeshy.sdk.model.ProfileSnapshot
import me.meeshy.sdk.model.ServedProfileDecor
import me.meeshy.sdk.model.UpdateProfileRequest
import me.meeshy.sdk.model.auth.SessionOrigin
import me.meeshy.sdk.model.profile.OwnProfileSync
import me.meeshy.sdk.model.profile.ProfileUpdatedEvent
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.SessionTransitionFlags
import me.meeshy.sdk.net.TokenStore
import me.meeshy.sdk.net.api.AuthApi
import me.meeshy.sdk.net.apiCall
import java.util.concurrent.atomic.AtomicLong
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Holds the signed-in identity for the whole app (ARCHITECTURE.md §3).
 *
 * [currentUser] is a [MeeshyUser] for **both** registered and anonymous
 * sessions — the model carries `isAnonymous` and implements the Prisme
 * [me.meeshy.sdk.lang.LanguageResolver.ContentLanguagePreferences], so every
 * feature reads identity and content-language preferences from one source.
 */
@Singleton
class SessionRepository @Inject constructor(
    private val authApi: AuthApi,
    private val tokenStore: TokenStore,
    private val transition: SessionTransitionFlags,
    private val pendingProfileEdits: PendingProfileEdits = PendingProfileEdits.NONE,
    private val identities: SignedInIdentityStore = SignedInIdentityStore.NONE,
) {
    constructor(authApi: AuthApi, tokenStore: TokenStore) : this(authApi, tokenStore, SessionTransitionFlags())

    /** Horloge de la limite d'une relecture par minute ; remplaçable par les tests. */
    internal var nowMillis: () -> Long = System::currentTimeMillis

    /**
     * #22174 — où l'identité gardée se relit ET se publie. Hors du fil appelant : au démarrage à froid, le fil principal
     * est pris des secondes par la composition, et la liste attendait le lecteur derrière elle. Remplaçable par les tests.
     */
    internal var restoreOn: CoroutineDispatcher = Dispatchers.IO

    /** Changer de génération et écrire l'identité, ou vérifier la génération et publier l'identité gardée : jamais entrelacés. */
    private val identityTransition = Any()

    /** Le départ de la dernière lecture du compte, tant qu'elle n'a pas échoué : la fenêtre d'une minute court de là. */
    @Volatile
    private var lastRevalidatedAtMillis: Long? = null

    /** Le rang de départ de chaque lecture du compte, pris avec sa fenêtre : la dernière partie, et elle seule, la tient. */
    private val startedReads = AtomicLong()

    /**
     * Le rang de la dernière lecture publiée, ou de la dernière partie quand une SESSION s'ouvre ([adopt] : connexion,
     * preuve par le lien) : une réponse partie avant est plus ancienne et ne la remplace pas. Une écriture d'un seul
     * champ ([paintProfileImage], [applyProfileEdit]) ne prend pas rang : une lecture en vol, celle d'une preuve
     * acceptée comprise, garde tout ce que cette écriture ne dit pas.
     */
    @Volatile
    private var publishedRead = 0L

    private val _currentUser = MutableStateFlow<MeeshyUser?>(null)

    private val _hasResolvedStoredSession = MutableStateFlow(false)

    /**
     * Faux jusqu'à la fin de la restauration, vrai ensuite — succès OU échec définitif, et
     * hors ligne avec une identité en cache (cache-first : l'écran de connexion ne s'affiche
     * jamais sur une simple panne réseau). Une seule transition faux -> vrai par processus.
     */
    val hasResolvedStoredSession: StateFlow<Boolean> = _hasResolvedStoredSession.asStateFlow()

    private val _sessionOrigin = MutableStateFlow<SessionOrigin?>(null)

    /** D'où vient la session ouverte (fête d'arrivée, permission de notification). */
    val sessionOrigin: StateFlow<SessionOrigin?> = _sessionOrigin.asStateFlow()

    /** The signed-in identity, or `null` when no session is active. */
    val currentUser: StateFlow<MeeshyUser?> = _currentUser.asStateFlow()

    val currentUserId: String?
        get() = _currentUser.value?.id

    /** Le compte INSCRIT du moment ; `null` sans session et pour un invité de lien, qui n'a ni préférences ni consentements. */
    val registeredAccountId: Flow<String?> = _currentUser.map { user -> user?.takeUnless { it.isAnonymous == true }?.id }

    /**
     * Adopt the identity returned by a fresh login or register. Mirrors the id into
     * [TokenStore.userId] alongside the in-memory publish — the persisted copy is
     * what a cold, widget-triggered process (which never runs this app's normal
     * startup flow) reads back.
     */
    fun adopt(user: MeeshyUser, origin: SessionOrigin = SessionOrigin.LOGIN) {
        synchronized(identityTransition) {
            if (tokenStore.userId != user.id) {
                transition.bumpGeneration()
                lastRevalidatedAtMillis = null
            }
            publishedRead = startedReads.get()
            _currentUser.value = user
        }
        tokenStore.userId = user.id
        identities.remember(user)
        _sessionOrigin.value = origin
        _hasResolvedStoredSession.value = true
    }

    /**
     * Applies a profile edit onto the signed-in identity for an instant optimistic
     * paint (ARCHITECTURE.md §4). Merges via [ProfileEditApply] so the local result
     * matches the gateway `PATCH /users/me` exactly, then republishes so every
     * surface observing [currentUser] re-renders. Inert when no session is active.
     */
    fun applyProfileEdit(request: UpdateProfileRequest) {
        val current = _currentUser.value ?: return
        publish(ProfileEditApply.apply(current, request))
    }

    /**
     * Peint sur l'identité tenue l'image qui vient d'être envoyée, avant sa confirmation, et rend celle qu'elle remplace.
     * Sans effet hors session.
     */
    fun paintProfileImage(target: ImageUploadTarget, url: String): String? = synchronized(identityTransition) {
        val current = _currentUser.value ?: return null
        publish(AvatarBannerApply.apply(current, target, url))
        AvatarBannerApply.imageOf(current, target)
    }

    /** Remet [replaced] là où [painted] a été peinte puis refusée, sauf si une autre image a pris sa place entre-temps. */
    fun restoreProfileImage(target: ImageUploadTarget, painted: String, replaced: String?) {
        synchronized(identityTransition) {
            val current = _currentUser.value ?: return
            if (AvatarBannerApply.imageOf(current, target) != painted) return
            publish(AvatarBannerApply.apply(current, target, replaced))
        }
    }

    /**
     * Rétablit le cliché d'avant une édition abandonnée (retour arrière de l'optimisme). Sans effet
     * hors session ou si [snapshot] est celui d'un autre compte.
     */
    fun restoreProfileSnapshot(snapshot: MeeshyUser) {
        val current = _currentUser.value ?: return
        if (current.id != snapshot.id) return
        publish(snapshot)
    }

    /**
     * Adopte la réponse du serveur à une mutation de MON profil en la FUSIONNANT sur l'identité
     * locale ([ProfileSnapshot.mergingServerUser] : voicePublic, décor et activation survivent), puis
     * réapplique les éditions encore en attente — sauf [deliveredCmid], celle qui vient de partir —
     * pour qu'une confirmation ne remplace jamais un état optimiste plus récent. Sans effet hors
     * session, pour un autre compte, ou si la session a changé pendant la lecture de la file.
     */
    suspend fun adoptMerging(server: MeeshyUser, deliveredCmid: String? = null) {
        val generation = transition.generation
        if (_currentUser.value?.id != server.id) return
        val pending = pendingEditsFor(server.id, deliveredCmid)
        if (generation != transition.generation) return
        val current = _currentUser.value ?: return
        if (current.id != server.id) return
        publish(ProfileGuard.fold(ProfileSnapshot.mergingServerUser(server, current), pending))
    }

    private suspend fun pendingEditsFor(userId: String, excludingCmid: String? = null): List<UpdateProfileRequest> = try {
        pendingProfileEdits.pendingFor(userId, excludingCmid)
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        emptyList()
    }

    /**
     * #18924 — `profile:updated` : MON profil, tel que la ligne le porte après une écriture faite sur un autre de mes
     * appareils (langues, nom, photo, bannière). L'instantané s'applique sur l'identité tenue ([OwnProfileSync.applied]) —
     * jamais celui d'un autre compte, ni un instantané PROUVÉ plus ancien que le `updatedAt` tenu — puis les éditions de
     * CET appareil encore en file se réappliquent par-dessus, comme pour une réponse du serveur. `true` : publié.
     */
    suspend fun applyOwnProfile(event: ProfileUpdatedEvent): Boolean {
        val generation = transition.generation
        val held = _currentUser.value ?: return false
        if (OwnProfileSync.applied(held, event) == null) return false
        val pending = pendingEditsFor(held.id)
        if (generation != transition.generation) return false
        val current = _currentUser.value ?: return false
        val applied = OwnProfileSync.applied(current, event) ?: return false
        publish(ProfileGuard.fold(applied, pending))
        return true
    }

    /**
     * Publie le décor de profil de SOI (fusion : aucun autre champ de [MeeshyUser] ne bouge) pour
     * que chaque surface qui observe [currentUser] se repeigne au toucher. Sans effet hors session.
     */
    fun applyProfileDecor(decor: ServedProfileDecor) {
        val current = _currentUser.value ?: return
        publish(current.copy(profileDecor = decor))
    }

    /**
     * Re-hydrates the identity from the gateway on app start. Clears the
     * identity when no token is held; a network failure leaves the current
     * value untouched (offline-tolerant). The server answer is merged onto the
     * local identity and every profile edit still pending in the outbox is
     * re-applied on top — a restart before confirmation never loses an edit.
     *
     * Deux lectures peuvent se croiser : la dernière PARTIE gagne, quel que soit l'ordre d'arrivée, et elle seule tient
     * la fenêtre de [revalidateIfStale]. Une photo ou une bannière peinte depuis le départ de la lecture reste en place,
     * sauf si la passerelle en a servi une depuis : la plus récente des deux gagne alors.
     */
    suspend fun refresh() {
        val generation = transition.generation
        val read = startRead()
        var published = false
        try {
            if (!tokenStore.isAuthenticated) {
                clear()
                return
            }
            restoreRemembered(generation)
            val atDeparture = _currentUser.value
            val result = apiCall { authApi.me() }
            if (generation != transition.generation) return
            if (result is NetworkResult.Success) {
                val server = result.data.user
                val pending = pendingEditsFor(server.id)
                published = synchronized(identityTransition) {
                    val current = generation == transition.generation && read > publishedRead
                    if (current) {
                        publishedRead = read
                        val held = _currentUser.value
                        val merged = ProfileSnapshot.mergingServerUser(server, held)
                        _currentUser.value = ProfileGuard.fold(
                            AvatarBannerApply.keepingImagesPaintedSince(atDeparture, held, merged),
                            pending,
                        )
                    }
                    current
                }
                if (!published) return
                tokenStore.userId = server.id
                _currentUser.value?.let(identities::remember)
                if (_sessionOrigin.value == null) _sessionOrigin.value = SessionOrigin.RESTORED
            }
        } finally {
            if (!published) closeWindowOf(read)
            _hasResolvedStoredSession.value = true
        }
    }

    /**
     * La relecture de mon profil quand une surface s'ouvre (#26652) : au plus UNE par minute, et sans effet hors session.
     * Une lecture qui a échoué ou que son écran a abandonnée ne compte pas : la surface suivante la retente. Après une
     * écriture, c'est [refresh].
     */
    suspend fun revalidateIfStale() {
        val last = lastRevalidatedAtMillis
        if (last != null && nowMillis() - last < REVALIDATION_WINDOW_MILLIS) return
        refresh()
    }

    /**
     * Prend rang et ouvre la fenêtre d'un seul geste, au départ : une lecture que le coffre retarde ne la rouvre pas
     * après l'échec d'une plus récente.
     */
    private fun startRead(): Long = synchronized(identityTransition) {
        lastRevalidatedAtMillis = nowMillis()
        startedReads.incrementAndGet()
    }

    /** La lecture [read] n'a rien publié : la surface suivante relit, sauf si une lecture plus récente tient la fenêtre. */
    private fun closeWindowOf(read: Long) = synchronized(identityTransition) {
        if (read == startedReads.get()) lastRevalidatedAtMillis = null
    }

    private fun publish(user: MeeshyUser) {
        _currentUser.value = user
        identities.remember(user)
    }

    /**
     * Démarrage à froid : l'identité gardée du compte des jetons se sert avant la relecture du serveur, qui la remplace
     * si elle aboutit — hors ligne, l'app garde le nom, l'avatar et les langues du compte au lieu d'un compte sans nom.
     */
    private suspend fun restoreRemembered(generation: Long) {
        if (identities === SignedInIdentityStore.NONE) return
        withContext(restoreOn) { publishRemembered(generation) }
    }

    private suspend fun publishRemembered(generation: Long) {
        if (_currentUser.value != null) return
        val userId = tokenStore.userId?.takeIf { it.isNotBlank() } ?: return
        val remembered = identities.recall(userId) ?: return
        val published = synchronized(identityTransition) {
            val current = generation == transition.generation && _currentUser.value == null && remembered.id == userId
            if (current) _currentUser.value = remembered
            current
        }
        if (published) _hasResolvedStoredSession.value = true
    }

    /** Efface du coffre le profil gardé pour [userId], le compte qui quitte l'appareil ; les autres comptes gardent le leur. */
    suspend fun forgetIdentity(userId: String) = identities.forget(userId)

    /** Drop the identity on logout / account switch. */
    fun clear() {
        synchronized(identityTransition) {
            transition.bumpGeneration()
            _currentUser.value = null
            lastRevalidatedAtMillis = null
        }
        _sessionOrigin.value = null
        tokenStore.userId = null
    }

    private companion object {
        const val REVALIDATION_WINDOW_MILLIS = 60_000L
    }
}
