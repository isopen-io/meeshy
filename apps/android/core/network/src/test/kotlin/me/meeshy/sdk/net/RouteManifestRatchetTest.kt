package me.meeshy.sdk.net

import com.google.common.truth.Truth.assertThat
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.sdk.net.api.RepositoryRoot
import me.meeshy.sdk.net.api.RetrofitRouteSources
import org.junit.Test

/**
 * Le cliquet de CLASSEMENT (#11817) : chaque route que la passerelle expose est
 * soit IMPLÉMENTÉE (une interface Retrofit la déclare), soit OPS-ONLY
 * (`packages/shared/api/ops-only-routes.ts`), soit nommée dans
 * `route-classification.json` — hors périmètre mobile, ou à porter.
 *
 * Son jumeau `api.RouteManifestRatchetTest` garde l'autre sens : tout ce
 * qu'Android appelle existe au manifeste.
 *
 * Le seul chiffre qui compte est [TO_PORT_CEILING] : la dette « à porter » ne peut
 * que rétrécir. Porter une route la retire du JSON ET abaisse le plafond ; en
 * ajouter une exige de relever le plafond, donc de le dire en revue.
 */
class RouteManifestRatchetTest {

    private companion object {
        /**
         * 253 : 286 (dev 280 + six routes des lens, #11271) moins les 34 routes « à porter » que les
         * interfaces des liens, du suivi de liens, de l'affiliation, des médias, de l'annuaire, des
         * hashtags et des packs déclarent depuis la vague du 2026-10-23, plus `GET /u/:username`
         * qui y revient : c'est un alias du profil public, qu'aucune interface ne vise (#4161, #4250).
         * 254 : plus `GET /attachments/:attachmentId/subtitles/:lang`, servie par la passerelle depuis
         * #11329 et sans interface Retrofit encore.
         * 262 : plus les huit routes de l'annuaire E2EE par appareil (#3706 : appareils, pré-clés,
         * enveloppes), servies par la passerelle et que l'E2EE Android ne vise pas encore.
         * 263 : plus `DELETE /conversations/:conversationId/encryption` (#12522 : désactivation du
         * régime de chiffrement), servie par la passerelle et sans interface Retrofit encore côté Android.
         * 262 : moins `DELETE /e2ee/devices/:deviceId`, que porte `E2eeDeviceApi` (#13014, « Mes appareils
         * chiffrés ») ; `GET /e2ee/devices`, servie dans le même lot, y naît déjà implémentée.
         * 266 : plus quatre routes de l'étagère des ambiances de capture (#10169 : catalogue, détail,
         * installation et retrait), servies par la passerelle ; Android les portera avec ses ambiances
         * (#13093). `GET /packs/capture-frame/installed` naît implémentée par `packs/{domain}/installed`.
         * 267 : plus `POST /e2ee/conversations/:conversationId/signals` (#13142 : la route unique des
         * signaux chiffrés d'une conversation e2ee), servie par la passerelle et appelée par iOS ;
         * Android la portera avec ses signaux chiffrés (#13202).
         * 265 : moins `GET /me/onboarding` et `PATCH /me/onboarding` (#13268 : le parcours d'accueil),
         * que porte `OnboardingApi.kt` depuis 76d43a11aa.
         * 264 : moins `GET /me/preferences/audio` (#13240 : la transcription automatique des vocaux
         * entrants), que porte `PreferencesApi.getAudio`.
         * 258 : moins `GET /me/game/league/week`, `GET /me/game/league/friends`, `GET /me/game/privacy`,
         * `POST /me/game/league/consent` et `PUT /me/game/privacy` (#13326 : les pages Joute et Réglages du jeu),
         * que porte `GameApi.kt`.
         * 257 : moins `PUT /me/game/visibility` (#13326 : « Jeu masqué » ferme les quatre visibilités à « moi seul »,
         * comme iOS `closeEverything`), que porte `GameApi.setVisibility`.
         * 250 : moins les sept ÉCRITURES du jeu qui touchent un solde (#13325, #13346) — `POST /me/game/missions/:missionId/reroll`,
         * `chest/claim`, `flame/freezes`, `flame/relight`, `season/steps/:step/claim`, `season/seal` et `prestige` —
         * que porte `GameApi.kt`, chacune avec son identifiant d'idempotence.
         * 245 : moins `PUT /me/game/showcase/order`, `PUT /me/game/league/pseudonym`, `POST /me/game/duo/invite`,
         * `POST /me/game/duo/:duoId/accept` et `POST /me/game/duo/:duoId/abandon` (#13347 : ranger la vitrine, l'alliance et
         * le nom de joute), que porte `GameApi.kt`, chacune avec son identifiant d'idempotence.
         * 241 : moins `GET /sounds/mine`, `GET /stories/audio`, `PATCH /sounds/:id` et `DELETE /sounds/:id`
         * (#13428 : l'étagère des sons du composeur), que porte `SoundLibraryApi.kt`.
         * 238 : moins `GET /conversations/:conversationId/encryption-status`, `POST …/encryption` et
         * `DELETE …/encryption` (#13463 : la fiche Chiffrement d'une conversation), que porte
         * `ConversationEncryptionApi.kt`.
         * 237 : moins `GET /conversations/:id/engagement` (#13297 : la Flamme de l'en-tête du fil), que porte
         * `ConversationEngagementApi.kt`.
         * 236 : moins `DELETE /attachments/:attachmentId` (#13596 : supprimer UNE pièce d'un message), que porte
         * `MediaApi.delete`.
         * 235 : moins `GET /users/:userId/game` (#13498 : le niveau et le rang d'un autre membre sur sa bannière, selon
         * SES réglages), que porte `GameApi.userGame`.
         * 230 : moins `GET /packs/shop` et les quatre `POST /packs/<domaine>/:slug/purchase` (#13625 : la Boutique des packs,
         * achat confirmé par le serveur), que porte `PackApi`.
         * 229 : moins `GET /conversations/:id/card` (#13672 : la carte d'un lien direct de conversation dans
         * une bulle), que porte `LinkDetailApi.directCard`.
         * 208 : moins l'installation et le retrait d'un pack (`PUT` / `DELETE /packs/<domaine>/:slug/install`) et la
         * boutique d'un domaine (`GET /packs/<domaine>`, le repli d'un ancien serveur) (#13641), que porte `PackApi` ; le
         * motif `{domain}` couvre aussi les domaines que l'écran n'offre pas (capture-frame, glory-frame, lens).
         * 207 : moins `POST /me/game/guide/seen` (#13885 : la ligne de Mee et sa feuille sur la première page
         * Progression), que porte `GameApi.markGuideSeen`.
         * 205 : moins `POST /conversations/:id/messages/after-read/consume` et `POST …/messages/:messageId/consume`
         * (#13995 : la flamme-œil consommée à la sortie, la vue unique consommée à la fermeture), que porte `MessageApi`.
         * 199 : moins les six routes que `StickerPackApi` et `SharedTranslationApi` déclarent par les constantes du
         * catalogue généré (`ApiRoutesStickerPacks`, `ApiRoutesConversations`) : le scanner ne lisait que les chemins
         * écrits en littéral et les croyait donc « à porter ». Il résout désormais `ApiRoutesX.NOM` (#13998, qui
         * branche `RelationsApi` par `ApiRoutesRelations.BY_USER_ID`).
         * 198 : moins `GET /mentions/suggestions` (#14053 : la liste « @ » fait remonter les personnes du
         * contexte d'une conversation ou d'un post), que porte `MentionsApi.suggestions`.
         * 201 : plus les trois routes des cercles que la passerelle sert (`GET /relations`,
         * `POST /relations/:userId/level`, `POST /relations/:userId/ritual`, #13933) et que l'écran des cercles d'Android
         * portera (ui-cercles) : à porter, pas hors périmètre.
         * 199 : moins `GET /relations` et `POST /relations/:userId/ritual` (#13938 : « Mes cercles » et le rituel du
         * Sang), que porte `RelationsApi`. `POST /relations/:userId/level` (baisser un lien, #14228) reste à porter.
         * 204 : plus les cinq routes du Bring et du réglage par personne (`GET|POST /bring/:userId`,
         * `DELETE /bring/:bringId`, `GET|PUT /relations/:userId/settings`, #13936), servies par la passerelle et
         * que le sous-lot `proche-bring@android` portera.
         * 203 : moins `GET /sync` (#14512 : la synchro rapatrie le delta par la route unifiée), que porte `SyncApi`.
         * 204 : plus `POST /conversations/:id/message-request/accept` (#14107 : « Accepter » une demande de message),
         * servie par la passerelle avant le tour client ; Android la portera avec sa boîte de demandes.
         * 205 : plus `GET /messages/search` (8a734141de : la recherche trouve les messages du lecteur), servie par la
         * passerelle ; l'écran de recherche globale d'Android la portera.
         * 192 : moins douze routes du jeu et du décor (#14563 : la vitrine d'un autre membre, les archives de saison et de
         * semaine de ligue, le calendrier, les cadres d'atmosphère, les trois routes des moments photo et les quatre des
         * autocollants), que portent `GameApi.kt` et `ProfileDecorApi.kt`.
         * 191 : moins `POST /relations/:userId/level` (#14910 : rétrograder un lien ou l'annuler depuis le profil), que
         * porte `RelationsApi.lower`.
         * 151 : moins les dix-neuf routes `/voice/…` et les deux de `/me/consents` (#15085 : le profil vocal, le consentement
         * au clonage et la traduction vocale suivie par job), que portent `VoiceApi` et `ConsentsApi`.
         * 150 : moins `PATCH /guest-sessions/me`, la sonde de session d'invité que porte `GuestSessionApi.me` (elle partait en GET,
         * verbe que la passerelle ne sert pas).
         * 143 : moins sept routes que des lots fusionnés le 2026-11-03 ont implémentées : les cinq lectures
         * `GET /me/preferences/{application,document,encryption,message,video}` (`PreferencesApi`),
         * `GET /user/deleted-conversations` et `POST /user-preferences/communities/reorder`.
         * 127 : moins les seize routes du chat que `ConversationChatRestApi` et `MessageChatRestApi` déclarent depuis
         * #15470 (accusés de réception et de lecture, masquer et restaurer pour moi, fil, épinglés, statut, capture,
         * nouveau lien, invitation, débannissement, vider l'historique) : le lot les a portées sans les retirer d'ici.
         * 126 : moins `GET /messages/:messageId/translations` (l'explorateur de langues d'un message lit toutes ses traductions),
         * que porte `MessageChatRestApi.translations`.
         * 128 : plus `GET /publishers/:slug` et `GET /publishers/me` (#16378 : un éditeur de packs est un compte Meeshy
         * vérifié), servies par la passerelle ; la boutique d'Android les portera. `GET /publishers/admin` est console.
         * 129 : plus `GET /publishers/:slug/page` (#16433 : la page éditeur nomme le profil qui édite) ; iOS la porte,
         * Android la portera avec sa page éditeur.
         * 128 : moins `DELETE /bring/:bringId` (#13936, `proche-bring@android` : arrêter un Bring d'un geste), que porte
         * `BringApi.stop`.
         * 124 : moins `GET|POST /bring/:userId` et `GET|PUT /relations/:userId/settings` (#16617 : faire sonner un ami depuis
         * sa fiche, et bloquer ses Bring depuis la fiche d'un lien), que portent `BringApi` et `RelationsApi`.
         * 125 : plus `POST /conversations/external` (#17117 : ouvrir une conversation chiffrée de bout en bout avec un ami
         * WhatsApp, derrière un drapeau éteint en production) ; le lot clients du chantier #17007 la portera.
         * 130 : plus les cinq routes de la position du Sang (#13937, derrière un drapeau éteint) — `POST /me/location/blood`,
         * `DELETE /me/location/history`, `GET /me/location/consultations`, `PUT /me/location/blood-settings` et
         * `GET /relations/:userId/location/history` —, servies par la passerelle ; `sang-position-historique@android` les portera.
         * 131 : plus `GET /relations/locations/mine` (#18389 : la liste de MES destinataires, que chaque appareil du compte
         * relit quand la passerelle annonce que son partage a changé) ; le recalage d'Android la portera (#18578).
         * 130 : moins `GET /relations/locations/mine`, que porte `RelationsApi.ownSharedLocation` (#18578 : le centre de
         * partage Android se recale sur la liste que la passerelle sert).
         * 133 : plus `GET`/`POST /e2ee/devices/self/verifications` et `POST /e2ee/devices/self/verifications/ack` (#19080,
         * vérification d'appareil E2EE servie par la passerelle) ; #19189 les portera.
         * 138 : plus les cinq routes « Mes adresses » sous `/users/me/addresses` (lecture, création, modification,
         * suppression, ordre — lot `serveur-mes-adresses` de #18857) ; la face Liens Android (#18889) les portera.
         * 139 : plus `GET /users/:id/in-common` (#19231 : nos communautés, nos amis et nos médias en commun sur la
         * fiche d'un autre) ; la fiche Android du chantier #18857 la portera.
         * 147 : plus les huit routes de la part serveur du profil (#19200–#19207, PR #19316) — invitations par
         * e-mail (liste, relance, désinscription), statistiques du lien de profil, échange de contact sans
         * contact (création, acceptation), demande de position Sang et mode fantôme ; la fiche Android du
         * chantier #18857 les portera.
         * 146 : moins `GET /users/me/addresses`, que porte `MyAddressesApi` (#18889 : la rangée « Mes adresses » de la face
         * Liens) ; création, modification, suppression et ordre restent à porter.
         * 158 : plus les douze routes servies par la PR #19509 (contrat client du profil, #18857) — stories à la une, demandes
         * d'entrée et entrées d'une communauté, réglages du fantôme et du Sang — servies avant leurs écrans Android.
         * 155 : moins les trois routes des demandes d'entrée d'une communauté (liste, accepter, refuser), que porte
         * `CommunityApi` (#20078 : les intendants lisent et tranchent les demandes sur Android).
         * 157 : plus les deux routes du défi de groupe de la semaine (#21062, lecture et choix), servies avant leur écran
         * Android ; #21074 les portera.
         * 158 : plus `POST /auth/sessions/revoke` (#21192 : fermer une sélection de ses sessions) — un vrai écran
         * mobile à porter, pas un outil d'exploitation ; `POST /admin/users/:userId/sessions/revoke`, servie par le
         * même lot, rejoint ops-only (console d'administration web).
         * 156 : moins les deux routes du défi de groupe de la semaine, que porte `GameApi` (#21074 : un groupe voit ses
         * trois défis de la semaine et en choisit un en un geste, sur Android).
         * 161 : plus les cinq routes des sondages (#12638 : créer, lire, voter, retirer son vote, clore), servies
         * avant leur écran Android ; #21277 les portera.
         * 180 : plus les dix-huit routes du coffre My Kernel (`/me/kernel/…`) et `GET /me/media-library` (#21480 :
         * coffre chiffré de bout en bout et source « Scènes » du sélecteur), servies par la passerelle et portées
         * par iOS d'abord ; Android les portera avec son coffre.
         * 187 : plus les sept routes du SOS (`/me/sos…`, `POST /relations/:userId/sos/ack`, #14148 : un appui long envoie
         * un SOS et sa position à ses Sangs et à son Atome), servies par la passerelle avant leur écran Android.
         * 182 : moins les cinq routes des sondages, que porte `PollApi` (#21277 : sur Android, on compose un sondage,
         * on vote dans le fil et « Voir les résultats » ouvre ses résultats en direct).
         * 184 : plus `POST /relations/:userId/battery/ask` et `POST /relations/battery/asks/:askId/answer` (« Tu as la charge ? »,
         * 1a3f8eeeb), servies par la passerelle ; leurs chemins sont dans `ApiRoutesRelations` mais aucune interface Retrofit ne les vise encore.
         * 181 : moins `GET /users/:id/in-common`, que porte `UserInCommonApi` (#19414 : la Vitrine d'un autre dit ses
         * conversations, communautés, amis et médias en commun), et moins ces deux routes de batterie, que porte `BatteryApi`
         * (#19566 : « Tu as la charge ? » sur Android, demande et réponse Oui / Non).
         * 177 : moins les quatre écritures de « Mes adresses » (`POST` / `PATCH` / `DELETE /users/me/addresses…` et `PUT
         * /users/me/addresses/order`, #22381 : depuis la face Liens, on ajoute, modifie, masque, supprime et réordonne ses adresses).
         * 174 : moins `GET` / `POST /e2ee/devices/self/verifications` et `POST …/verifications/ack` (#19189 : le relais de la
         * confirmation d'un appareil par code), que porte `E2eeDeviceVerificationApi` pour le client `RetrofitE2eeDeviceVerificationClient`.
         * 175 : plus `GET /users/me/contents/summary` (#19398 : les trois comptes de « Mes contenus »), servie par la
         * passerelle avant son écran Android ; #18594 la portera.
         * 174 : moins `POST /relations/:userId/location/request` (#22569 : « Demander à prolonger » un partage de position
         * depuis la fiche de la carte), que porte `RelationsApi.requestLocation`.
         * 175 : plus `POST /directory/friend-requests/:id/remind` (#22743 : relancer une demande d'ami de la vue Amis v3),
         * servie par la passerelle avant son écran Android ; #22741 la portera.
         * 178 : plus `GET /gifs/search`, `GET /gifs/trending` (#22999) et `GET /integrations` (#22989) — la recherche
         * de GIF KLIPY et la distribution de sa clé par plateforme (KLIPY_ANDROID_API_KEY déjà provisionnée) ;
         * Android portera son sélecteur de GIF avec le panneau d'ajout.
         * 179 : plus `GET /sticker-combinations` (#22861 : la table des combinaisons de stickers des packs de
         * créateurs), servie par la passerelle et lue par iOS ; #22938 la portera avec la fusion des stickers à deux.
         * 180 : plus `GET /sticker-packs/submissions/rules` (#22860 : ce que la passerelle accepte d'un dépôt de pack),
         * lue par l'éditeur de pack du web ; Android la portera avec son dépôt de pack.
         * 182 : plus `GET /sticker-packs/:slug/revisions/:rev` et `GET /sticker-packs/installed/revisions` (#23143,
         * #23144 : le manifeste d'une version immuable de pack et les versions installées, qui font lire un sticker
         * par sa référence), servies par la passerelle et lues par iOS (#23147) ; #23226 les portera.
         * 185 : plus `POST /stickers`, `POST /stickers/resolve` et `DELETE /stickers/:id` (#23143 : la bibliothèque de
         * stickers d'un compte, téléversée une fois et désignée par un identifiant opaque), servies par la passerelle
         * avant ses clients ; #23227 les portera.
         * 188 : plus `POST /relations/:userId/location/ask`, `POST /relations/location/asks/:askId/answer` et
         * `DELETE /relations/:userId/location/known` (#23175 : « Tu es où ? », servies par la passerelle et
         * appelées par iOS) ; #23305 les portera (#23299).
         * 190 : plus `GET /stickers/:id` et `GET /stickers/file/:token` (#23143 : un sticker de bibliothèque ne se lit
         * que par qui le voit cité, par une adresse signée courte) ; #23227 les portera.
         * 191 : plus `POST /stickers/legacy-identities` (une identité de sticker héritée se traduit en référence,
         * servie par la passerelle avant ses clients) ; #23227 la portera avec la bibliothèque.
         * 190 : moins `POST /relations/:userId/location/ask`, portée par `RelationsApi.askLocation` (#23317 : « Tu es
         * où ? » sur la fiche d'un ami) ; la réponse et le retrait restent à #23305.
         * 191 : plus `GET /conversations/:id/participants/banned` (#23697 : la liste des bannis que le modérateur lit
         * pour lever un bannissement), servie par la passerelle et lue par le web ; #23697 la portera avec le geste.
         * 190 : moins `GET /conversations/:id/participants/banned`, portée par `ConversationChatRestApi.bannedParticipants`
         * (#23697 : la section « Bannis » de la feuille des membres).
         * 189 : moins `GET /publishers/:slug/page`, portée par `PackPublisherApi.page` (#24018 : la fiche d'un créateur
         * nomme le profil qui l'édite et son site, puis ouvre ses trois boutiques).
         * 191 : plus `POST /auth/phone/whatsapp-challenge` et `GET /auth/phone/whatsapp-challenge/:challengeId` (#24088 :
         * vérifier son numéro en envoyant un message WhatsApp), servies par la passerelle avant ses clients ; #24092 les
         * portera.
         * 192 : plus `POST /posts/:postId/comments/:commentId/transcribe` (#24200 : la voix d'un commentaire se fait
         * transcrire à la demande), servie par la passerelle et appelée par iOS ; #24205 la portera.
         * 194 : plus `GET /e2ee/relay-features` et `POST /e2ee/conversations/:conversationId/live-location/points`
         * (#25059 : les capacités du relais chiffré et les points d'une position partagée en direct dans une
         * conversation e2ee), servies par la passerelle et appelées par iOS ; l'E2EE Android ne les vise pas encore.
         * 196 : plus `GET /me/kernel/items/:id` et `POST /me/kernel/folders` (#26055 : les dossiers gardés du
         * Kernel), servies par la passerelle avant ses clients ; #26055 les portera.
         * 205 : plus les neuf routes de dépôt du Kernel (`/me/kernel/deposit…`, #25158 : ajouter sans code), déclarées
         * par la passerelle et fermées (503) avant leurs clients ; #25158 les portera.
         * 196 : moins ces neuf routes, portées (#25158) : `KernelService` les appelle à travers `KernelTransport`.
         * 195 : moins `GET /attachments/:attachmentId/metadata`, portée (#23090) : l'adresse d'un fichier se redemande avant sa copie.
         * 194 : moins `GET /attachments/search`, portée (#23090) : les pièces de mes conversations, dans le panneau d'ajout.
         * 197 : plus `GET /translation-display`, `GET /translation-requests` et `POST /translation-requests`
         * (#26312 : lire l'original ou la traduction, et retrouver une traduction demandée), servies par la
         * passerelle avant ses clients ; #26313 les portera en branchant la feuille de traduction.
         * 194 : moins ces trois-là, portées (#26314) : les règles d'affichage servies et les demandes de traduction.
         * 191 : moins `GET /integrations`, portée par `IntegrationsApi` (#22993), et les deux routes du relais /gifs, déprécié,
         * qu'Android n'appellera jamais.
         * 192 : plus `POST /me/kernel/items/move` (#26896 : ranger un genre gardé à part), servie par la passerelle avant ses
         * clients.
         * 191 : moins `POST /me/kernel/items/move` (#26896), que porte `KernelService.moveKeptItems` par `KernelTransport`.
         */
        const val TO_PORT_CEILING = 191
        val VERB_STATUSES = setOf("hors-perimetre-mobile", "ops-only", "a-porter", "implementee-par-url-serveur", "implementee-par-transport")
    }

    private data class Route(val verb: String, val path: String) {
        val key: String get() = "$verb $path"
        val segments: List<String> get() = RetrofitRouteSources.canonical(path)
    }

    private val root: File get() = RepositoryRoot.containing("services/gateway/route-manifest.json")

    private fun manifest(): List<Route> =
        Json.parseToJsonElement(File(root, "services/gateway/route-manifest.json").readText())
            .jsonObject.getValue("routes").jsonArray
            .map { it as JsonObject }
            .map { Route(it.getValue("method").jsonPrimitive.content.uppercase(), it.getValue("path").jsonPrimitive.content) }

    private fun opsOnly(): Set<String> {
        val source = File(root, "packages/shared/api/ops-only-routes.ts").readText()
        return Regex("""method:\s*'(\w+)',\s*path:\s*'([^']+)'""").findAll(source)
            .map { "${it.groupValues[1].uppercase()} ${it.groupValues[2]}" }
            .toSet()
    }

    private data class Category(val status: String, val routes: List<String>)

    private fun classification(): JsonObject {
        val stream = checkNotNull(javaClass.classLoader?.getResourceAsStream("route-classification.json")) {
            "route-classification.json introuvable dans les ressources de test"
        }
        return Json.parseToJsonElement(stream.bufferedReader().readText()).jsonObject
    }

    private fun categories(): List<Category> =
        classification().getValue("categories").jsonArray.map { it as JsonObject }.map { category ->
            Category(
                status = category.getValue("status").jsonPrimitive.content,
                routes = category.getValue("routes").jsonArray.map { it.jsonPrimitive.content },
            )
        }

    private fun implemented(route: Route): Boolean =
        RetrofitRouteSources.declared().any { declared ->
            val wanted = RetrofitRouteSources.canonical("api/v1/${declared.path}")
            declared.verb == route.verb && wanted.size == route.segments.size &&
                wanted.indices.all { wanted[it] == "*" || wanted[it] == route.segments[it] }
        }

    @Test
    fun `the scan sees the manifest, the ops-only list and the classification`() {
        assertThat(manifest().size).isAtLeast(500)
        assertThat(opsOnly()).isNotEmpty()
        assertThat(categories().sumOf { it.routes.size }).isAtLeast(100)
    }

    @Test
    fun `every manifest route is implemented, ops-only or classified`() {
        val classified = categories().flatMap { it.routes }.toSet()
        val ops = opsOnly()

        val unclassified = manifest()
            .filter { it.key !in ops && it.key !in classified }
            .filterNot(::implemented)

        assertThat(unclassified.map { it.key }).isEmpty()
    }

    @Test
    fun `a classified route that is implemented, ops-only or unknown must leave the list`() {
        val served = manifest().associateBy { it.key }
        val ops = opsOnly()

        val stale = categories().flatMap { it.routes }.filter { key ->
            val route = served[key]
            route == null || key in ops || implemented(route)
        }

        assertThat(stale).isEmpty()
    }

    @Test
    fun `the rest of admin and socketio is classified ops-only with a written reason`() {
        val opsOnly = categories().filter { it.status == "ops-only" }
        val classified = opsOnly.flatMap { it.routes }
        val reasons = classification().getValue("categories").jsonArray.map { it as JsonObject }
            .filter { it.getValue("status").jsonPrimitive.content == "ops-only" }
            .map { it.getValue("reason").jsonPrimitive.content }

        assertThat(reasons.all { it.length > 20 }).isTrue()
        val leftover = categories().filter { it.status != "ops-only" }.flatMap { it.routes }
            .filter { it.contains(" /api/v1/admin/") || it.contains("socketio") }
        assertThat(leftover).isEmpty()
        assertThat(classified.any { it.contains("/admin/") }).isTrue()
        assertThat(classified.any { it.contains("socketio") }).isTrue()
    }

    @Test
    fun `no route is classified twice and every status is known`() {
        val all = categories().flatMap { it.routes }

        assertThat(all.groupBy { it }.filterValues { it.size > 1 }.keys).isEmpty()
        assertThat(categories().map { it.status }.toSet() - VERB_STATUSES).isEmpty()
    }

    @Test
    fun `the to-port debt can only shrink`() {
        val toPort = categories().filter { it.status == "a-porter" }.sumOf { it.routes.size }

        assertThat(toPort).isAtMost(TO_PORT_CEILING)
        assertThat(toPort).isAtLeast(TO_PORT_CEILING)
    }

    @Test
    fun `an Api interface that takes a server-rendered Url is a named exception with its reason`() {
        val named = classification().getValue("retrofitExceptions").jsonArray.map { it as JsonObject }
        val namedFiles = named.map { it.getValue("file").jsonPrimitive.content }
        val withUrl = RetrofitRouteSources.apiSourceFiles()
            .filter { Regex("""@Url\b""").containsMatchIn(it.readText()) }
            .map { it.name }

        assertThat(withUrl).containsExactlyElementsIn(namedFiles)
        assertThat(named.map { it.getValue("reason").jsonPrimitive.content }.all { it.length > 20 }).isTrue()
    }

    @Test
    fun `routes served through a transport all have their template in KernelRoute`() {
        val templates = Regex(""""(me/[^"]+)"""")
            .findAll(File(root, "apps/android/core/kernel/src/main/kotlin/me/meeshy/core/kernel/service/KernelTransport.kt").readText())
            .map { RetrofitRouteSources.canonical("api/v1/${it.groupValues[1]}") }.toSet()
        val viaTransport = categories().filter { it.status == "implementee-par-transport" }.flatMap { it.routes }

        assertThat(viaTransport).isNotEmpty()
        assertThat(viaTransport.filter { RetrofitRouteSources.canonical(it.substringAfter(' ')) !in templates }).isEmpty()
    }

    @Test
    fun `routes served by a server-rendered url all belong to a named exception`() {
        val viaUrl = categories().filter { it.status == "implementee-par-url-serveur" }
        assertThat(viaUrl).isNotEmpty()
        assertThat(viaUrl.flatMap { it.routes }.all { it.contains("/uploads/") }).isTrue()
    }
}
