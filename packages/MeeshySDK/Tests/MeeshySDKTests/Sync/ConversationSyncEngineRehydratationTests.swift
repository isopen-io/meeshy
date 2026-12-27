import Combine
import XCTest
@testable import MeeshySDK

/// LA LIGNE DE LISTE APRÈS UN RÉVEIL (#7787).
///
/// `/sync` sert des lignes MAIGRES : `lastMessageAt` avance, mais ni l'aperçu,
/// ni sa carte du Prisme, ni les non-lus. Une conversation qui a reçu des
/// messages pendant l'arrière-plan remontait donc en tête avec l'ANCIEN texte,
/// et le watermark avançait par-dessus : la fenêtre n'était jamais relue.
///
/// Ces témoins opposent au moteur ce que la route RICHE (`GET /conversations`)
/// sert, et lisent le cache après coup.
final class ConversationSyncEngineRehydratationTests: XCTestCase {

    private typealias MockSync = ConversationSyncEngineDeltaViaSyncTests.MockSyncDeltaClient

    private var mockAPI: MockAPIClient!
    private var mockSync: MockSync!
    private var mockService: MockConversationService!
    private var mockSocket: MockMessageSocket!
    private var engine: ConversationSyncEngine!
    private var watermarkAvant: Date!

    private static let depart = Date(timeIntervalSince1970: 1_788_512_400)

    override func setUp() {
        super.setUp()
        mockAPI = MockAPIClient()
        mockAPI.authToken = "jeton-de-test"
        mockSync = MockSync()
        mockService = MockConversationService()
        mockSocket = MockMessageSocket()
        engine = ConversationSyncEngine(
            cache: .shared,
            conversationService: mockService,
            messageService: MockMessageService(),
            messageSocket: mockSocket,
            socialSocket: MockSocialSocket(),
            api: mockAPI,
            syncDelta: mockSync
        )
        UserDefaults.standard.set(Date(), forKey: "me.meeshy.lastFullReconcileAt")
        watermarkAvant = engine.lastSyncTimestamp
        engine.lastSyncTimestamp = Self.depart
    }

    override func tearDown() {
        engine.lastSyncTimestamp = watermarkAvant
        mockAPI.reset()
        super.tearDown()
    }

    // MARK: - Fabriques

    private static func date(_ iso: String) -> Date {
        WireDate.date(from: iso)!
    }

    private func semeLAncienEtat() async {
        await CacheCoordinator.shared.conversations.invalidate(for: "list")
        var ancienne = MeeshyConversation(
            id: "c1", identifier: "equipe-lagos", type: .group,
            lastMessageAt: Self.date("2026-09-04T10:00:00.000Z"), unreadCount: 5
        )
        ancienne.title = "Équipe Lagos"
        ancienne.lastMessagePreview = "On se cale à 15 h ?"
        ancienne.lastMessageTranslations = ["es": "¿Nos vemos a las 15?"]
        try? await CacheCoordinator.shared.conversations.save([ancienne], for: "list")
    }

    private func ligneMaigreJSON(lastMessageAt: String = "2026-09-04T11:59:00.000Z") -> String {
        """
        {
          "id": "c1",
          "type": "group",
          "identifier": "equipe-lagos",
          "title": "Équipe Lagos",
          "isActive": true,
          "memberCount": 5,
          "lastMessageAt": "\(lastMessageAt)",
          "createdAt": "2026-08-01T10:00:00.000Z",
          "updatedAt": "2026-09-04T11:59:30.000Z"
        }
        """
    }

    /// `forme` : ce que la passerelle dit avoir honoré de `conversationRow` (#26660).
    private func deltaJSON(ligne: String, cle: String = "modified", forme: String? = nil) -> String {
        """
        {
          "checkpoint": "2026-09-04T12:00:00.000Z",
          "checkpointSeq": 42,
          "hasGap": false,
          "hasMore": false,
          "collections": {
            "conversations": {
              \(forme.map { "\"row\": \"\($0)\"," } ?? "")
              "added": [\(cle == "added" ? ligne : "")],
              "modified": [\(cle == "modified" ? ligne : "")],
              "deleted": []
            }
          }
        }
        """
    }

    private static let ligneRicheJSON = """
    {
      "id": "c1",
      "type": "group",
      "identifier": "equipe-lagos",
      "title": "Équipe Lagos",
      "isActive": true,
      "memberCount": 5,
      "lastMessageAt": "2026-09-04T11:59:00.000Z",
      "createdAt": "2026-08-01T10:00:00.000Z",
      "updatedAt": "2026-09-04T11:59:30.000Z",
      "unreadCount": 7,
      "lastMessageOriginalLanguage": "fr",
      "lastMessageTranslations": { "es": "El tren sale a las 16" },
      "lastMessage": {
        "id": "m9",
        "content": "Le train part à 16 h",
        "createdAt": "2026-09-04T11:59:00.000Z",
        "sender": { "id": "p2", "userId": "u2", "displayName": "Awa" }
      }
    }
    """

    private func ligneRiche() -> APIConversation {
        try! MeeshyCoders.decoder(.api).decode(APIConversation.self, from: Data(Self.ligneRicheJSON.utf8))
    }

    private func pageRiche() -> OffsetPaginatedAPIResponse<[APIConversation]> {
        OffsetPaginatedAPIResponse<[APIConversation]>(
            success: true, data: [ligneRiche()],
            pagination: OffsetPagination(total: 1, hasMore: false, limit: 100, offset: 0),
            error: nil
        )
    }

    private func c1() async -> MeeshyConversation? {
        let liste = await CacheCoordinator.shared.conversations.load(for: "list").snapshot() ?? []
        return liste.first(where: { $0.id == "c1" })
    }

    // MARK: - Le delta du réveil

    func test_delta_activiteAvancee_laLigneMontreLeDernierMessageEtSesNonLus() async {
        await semeLAncienEtat()
        mockSync.scripte = .delta(json: deltaJSON(ligne: ligneMaigreJSON()), validateur: nil)
        mockAPI.stub("/conversations", result: pageRiche())

        let succes = await engine.syncSinceLastCheckpoint()

        XCTAssertTrue(succes)
        let ligne = await c1()
        XCTAssertEqual(ligne?.lastMessagePreview, "Le train part à 16 h",
            "la conversation remontée doit dire son DERNIER message, pas celui d'avant l'arrière-plan")
        XCTAssertEqual(ligne?.lastMessageTranslations?["es"], "El tren sale a las 16",
            "la carte du Prisme voyage avec l'aperçu")
        XCTAssertEqual(ligne?.userState.unreadCount, 7, "le compteur suit les messages reçus")
        let since = mockAPI.lastRequest?.queryItems?.first(where: { $0.name == "updatedSince" })?.value
        XCTAssertNotNil(since, "la réhydratation passe par la route riche, bornée par une fenêtre")
        XCTAssertLessThan(WireDate.date(from: since ?? "")!, Self.date("2026-09-04T11:59:30.000Z"),
            "la fenêtre doit couvrir la ligne réhydratée (borne serveur STRICTE)")
    }

    func test_delta_conversationInconnue_arriveAvecSonApercu() async {
        await CacheCoordinator.shared.conversations.invalidate(for: "list")
        try? await CacheCoordinator.shared.conversations.save(
            [MeeshyConversation(id: "c0", identifier: "autre", type: .group, lastMessageAt: Self.depart, unreadCount: 0)],
            for: "list"
        )
        mockSync.scripte = .delta(json: deltaJSON(ligne: ligneMaigreJSON(), cle: "added"), validateur: nil)
        mockAPI.stub("/conversations", result: pageRiche())

        _ = await engine.syncSinceLastCheckpoint()

        let ligne = await c1()
        XCTAssertEqual(ligne?.lastMessagePreview, "Le train part à 16 h",
            "une conversation née pendant l'arrière-plan ne s'affiche pas sans aperçu")
    }

    func test_delta_sansActivite_neRappellePasLaRouteRiche() async {
        await semeLAncienEtat()
        mockSync.scripte = .delta(
            json: deltaJSON(ligne: ligneMaigreJSON(lastMessageAt: "2026-09-04T10:00:00.000Z")),
            validateur: nil
        )

        _ = await engine.syncSinceLastCheckpoint()

        XCTAssertEqual(mockAPI.requestCount, 0, "une ligne sans nouvelle activité, pas plus récente que le cache, n'a rien à réhydrater")
        let ligne = await c1()
        XCTAssertEqual(ligne?.lastMessagePreview, "On se cale à 15 h ?")
    }

    func test_delta_rehydratationEnEchec_laFenetreResteRejouable() async {
        await semeLAncienEtat()
        mockSync.scripte = .delta(json: deltaJSON(ligne: ligneMaigreJSON()), validateur: nil)
        mockAPI.stubError("/conversations", error: URLError(.networkConnectionLost))

        let succes = await engine.syncSinceLastCheckpoint()

        XCTAssertFalse(succes, "un aperçu resté périmé n'est pas un rattrapage réussi")
        XCTAssertEqual(engine.lastSyncTimestamp, Self.depart,
            "le watermark ne doit pas passer par-dessus une fenêtre dont les aperçus n'ont pas été lus")
    }

    func test_deltaEnEchec_leSignalSuivantRetenteSansAttendreLAntiRafale() async {
        await semeLAncienEtat()
        mockSync.scripte = .delta(json: deltaJSON(ligne: ligneMaigreJSON()), validateur: nil)
        mockAPI.stubError("/conversations", error: URLError(.networkConnectionLost))
        _ = await engine.syncSinceLastCheckpoint()

        mockAPI.reset()
        mockAPI.authToken = "jeton-de-test"
        mockAPI.stub("/conversations", result: pageRiche())
        let succes = await engine.syncSinceLastCheckpoint()

        XCTAssertTrue(succes,
            "au réveil, le premier essai tombe souvent sur un réseau pas encore rétabli : le signal suivant doit retenter")
        let ligne = await c1()
        XCTAssertEqual(ligne?.lastMessagePreview, "Le train part à 16 h")
    }

    // MARK: - La ligne complète servie par `/sync` (#26660)

    func test_delta_ligneComplete_repeintLaListeSansSecondeRequete() async {
        await semeLAncienEtat()
        mockSync.scripte = .delta(json: deltaJSON(ligne: Self.ligneRicheJSON, forme: "list"), validateur: nil)

        let succes = await engine.syncSinceLastCheckpoint()

        XCTAssertTrue(succes)
        XCTAssertEqual(mockSync.demandes.map(\.conversationRow), [.list])
        XCTAssertEqual(mockAPI.requestCount, 0, "la ligne servie est complète : la route riche n'a rien à ajouter")
        let ligne = await c1()
        XCTAssertEqual(ligne?.lastMessagePreview, "Le train part à 16 h")
        XCTAssertEqual(ligne?.lastMessageTranslations?["es"], "El tren sale a las 16")
        XCTAssertEqual(ligne?.userState.unreadCount, 7)
        XCTAssertEqual(engine.lastSyncTimestamp, Self.date("2026-09-04T12:00:00.000Z"))
    }

    func test_delta_ligneComplete_conversationInconnue_entreSansSecondeRequete() async {
        await CacheCoordinator.shared.conversations.invalidate(for: "list")
        try? await CacheCoordinator.shared.conversations.save(
            [MeeshyConversation(id: "c0", identifier: "autre", type: .group, lastMessageAt: Self.depart, unreadCount: 0)],
            for: "list"
        )
        mockSync.scripte = .delta(json: deltaJSON(ligne: Self.ligneRicheJSON, cle: "added", forme: "list"), validateur: nil)

        _ = await engine.syncSinceLastCheckpoint()

        XCTAssertEqual(mockAPI.requestCount, 0)
        let ligne = await c1()
        XCTAssertEqual(ligne?.lastMessagePreview, "Le train part à 16 h")
    }

    /// Même règle que pour la route riche (#18936) : la réponse lue avant
    /// l'événement ne fait pas reculer la ligne.
    func test_delta_ligneComplete_unMessageRecuPendantLaRequete_resteLAffiche() async {
        await semeLAncienEtat()
        mockSync.scripte = .delta(json: deltaJSON(ligne: Self.ligneRicheJSON, forme: "list"), validateur: nil)
        mockSync.pendantLaRequete = {
            await CacheCoordinator.shared.conversations.update(for: "list") { liste in
                ConversationListLastMessage.applying(
                    .bumped(at: Self.date("2026-09-04T12:00:30.000Z"), id: "m10", preview: "On part ?"),
                    conversationId: "c1", to: liste
                ) ?? liste
            }
        }

        _ = await engine.syncSinceLastCheckpoint()

        let ligne = await c1()
        XCTAssertEqual(ligne?.lastMessageId, "m10")
        XCTAssertEqual(ligne?.lastMessagePreview, "On part ?")
        XCTAssertEqual(ligne?.userState.unreadCount, 7, "le reste de la ligne vient de la réponse")
    }

    /// La réconciliation complète n'a presque rien à relire : elle garde les
    /// lignes maigres plutôt que de faire recomposer toute la liste.
    func test_plein_demandeLesLignesMaigres() async {
        await semeLAncienEtat()
        mockSync.scripte = .delta(
            json: deltaJSON(ligne: ligneMaigreJSON(lastMessageAt: "2026-09-04T10:00:00.000Z")), validateur: nil
        )

        _ = await engine.fullSync()

        XCTAssertEqual(mockSync.demandes.map(\.conversationRow), [nil])
    }

    // MARK: - La réaction et l'appel survenus app fermée (#7631)

    /// Le cache tient la ligne telle qu'à la fermeture de l'app : même dernier
    /// message que ce que `/sync` sert, modifiée pour la dernière fois AVANT
    /// la ligne servie, et un appel alors en cours.
    private func semeLaLigneDUnAppelEnCours() async {
        await CacheCoordinator.shared.conversations.invalidate(for: "list")
        var ancienne = MeeshyConversation(
            id: "c1", identifier: "equipe-lagos", type: .group,
            lastMessageAt: Self.date("2026-09-04T11:59:00.000Z"),
            updatedAt: Self.date("2026-09-04T11:00:00.000Z"),
            unreadCount: 0
        )
        ancienne.title = "Équipe Lagos"
        ancienne.lastMessagePreview = "Le train part à 16 h"
        ancienne.activeCall = ConversationActiveCall(
            id: "appel-1", kind: "audio", participantCount: 2,
            startedAt: Self.date("2026-09-04T11:05:00.000Z")
        )
        try? await CacheCoordinator.shared.conversations.save([ancienne], for: "list")
    }

    private func pageRiche(json: String) -> OffsetPaginatedAPIResponse<[APIConversation]> {
        let ligne = try! MeeshyCoders.decoder(.api).decode(APIConversation.self, from: Data(json.utf8))
        return OffsetPaginatedAPIResponse<[APIConversation]>(
            success: true, data: [ligne],
            pagination: OffsetPagination(total: 1, hasMore: false, limit: 100, offset: 0),
            error: nil
        )
    }

    private func ligneRicheSansAppelAvecReaction() -> String {
        """
        {
          "id": "c1",
          "type": "group",
          "identifier": "equipe-lagos",
          "title": "Équipe Lagos",
          "isActive": true,
          "memberCount": 5,
          "lastMessageAt": "2026-09-04T11:59:00.000Z",
          "createdAt": "2026-08-01T10:00:00.000Z",
          "updatedAt": "2026-09-04T11:59:30.000Z",
          "unreadCount": 0,
          "lastMessage": {
            "id": "m9",
            "content": "Le train part à 16 h",
            "createdAt": "2026-09-04T11:59:00.000Z",
            "sender": { "id": "p2", "userId": "u2", "displayName": "Awa" }
          },
          "activeCall": null,
          "lastReaction": {
            "emoji": "🎉",
            "reactorId": "p3",
            "reactorUserId": "u3",
            "reactorName": "Kofi",
            "messageId": "m9",
            "targetSenderId": "p2",
            "targetSenderUserId": "u2",
            "excerpt": "Le train part à 16 h",
            "createdAt": "2026-09-04T11:59:20.000Z"
          }
        }
        """
    }

    func test_delta_appelTermineAppFermee_laLigneNeLAfficheplus() async {
        await semeLaLigneDUnAppelEnCours()
        mockSync.scripte = .delta(json: deltaJSON(ligne: ligneMaigreJSON()), validateur: nil)
        mockAPI.stub("/conversations", result: pageRiche(json: ligneRicheSansAppelAvecReaction()))

        let succes = await engine.syncSinceLastCheckpoint()

        XCTAssertTrue(succes)
        let ligne = await c1()
        XCTAssertNil(ligne?.activeCall,
            "un appel terminé pendant que l'app était fermée ne s'affiche plus « en cours » au démarrage")
        XCTAssertGreaterThan(mockAPI.requestCount, 0,
            "la ligne modifiée sans nouveau message se relit par la route riche")
    }

    func test_delta_reactionRecueAppFermee_laLigneLaMontre() async {
        await semeLaLigneDUnAppelEnCours()
        mockSync.scripte = .delta(json: deltaJSON(ligne: ligneMaigreJSON()), validateur: nil)
        mockAPI.stub("/conversations", result: pageRiche(json: ligneRicheSansAppelAvecReaction()))

        _ = await engine.syncSinceLastCheckpoint()

        let ligne = await c1()
        XCTAssertEqual(ligne?.lastReaction?.emoji, "🎉",
            "une réaction reçue app fermée apparaît au démarrage")
        XCTAssertEqual(ligne?.lastReaction?.reactorName, "Kofi")
    }

    func test_delta_ligneQueLeCacheTientDeja_neRappellePasLaRouteRiche() async {
        await semeLaLigneDUnAppelEnCours()
        let dejaVue = """
        {
          "id": "c1",
          "type": "group",
          "identifier": "equipe-lagos",
          "title": "Équipe Lagos",
          "isActive": true,
          "memberCount": 5,
          "lastMessageAt": "2026-09-04T11:59:00.000Z",
          "createdAt": "2026-08-01T10:00:00.000Z",
          "updatedAt": "2026-09-04T11:00:00.000Z"
        }
        """
        mockSync.scripte = .delta(json: deltaJSON(ligne: dejaVue), validateur: nil)

        _ = await engine.syncSinceLastCheckpoint()

        XCTAssertEqual(mockAPI.requestCount, 0,
            "une ligne qui n'est pas plus récente que le cache n'a rien à réhydrater")
        let ligne = await c1()
        XCTAssertEqual(ligne?.activeCall?.id, "appel-1")
    }

    // MARK: - Un message reçu PENDANT la requête (#18936)

    /// La route riche se lit avant le cache, et les événements vivent sur une autre file que les
    /// rattrapages : un `message:new` appliqué pendant la requête était écrasé par l'aperçu, plus
    /// ancien, que la réponse portait — la ligne reculait.
    func test_rehydrate_whenMessageNewLandsDuringFetch_keepsNewerFacet() async {
        await semeLAncienEtat()
        mockSync.scripte = .delta(json: deltaJSON(ligne: ligneMaigreJSON()), validateur: nil)
        mockAPI.stub("/conversations", result: pageRiche())
        let porte = RequeteRetenue()
        mockAPI.beforeResponse = { endpoint, queryItems in
            guard endpoint == "/conversations", queryItems?.contains(where: { $0.name == "updatedSince" }) == true
            else { return }
            await porte.entreEtAttend()
        }
        let moteur: ConversationSyncEngine = engine
        await moteur.startSocketRelay()

        let rattrapage = Task { await moteur.syncSinceLastCheckpoint() }
        await porte.attendQuOnEntre()
        mockSocket.messageReceived.send(TestFactories.makeAPIMessage(
            id: "m10", conversationId: "c1", senderId: "u2",
            content: "On part ?", createdAt: Self.date("2026-09-04T12:00:30.000Z")
        ))
        let peinte = await attends { await self.c1()?.lastMessageId == "m10" }
        await porte.relache()
        let succes = await rattrapage.value
        await moteur.stopSocketRelay()

        XCTAssertTrue(peinte, "précondition : l'événement a peint la ligne pendant la requête")
        XCTAssertTrue(succes)
        let ligne = await c1()
        XCTAssertEqual(ligne?.lastMessageId, "m10", "la réponse lue AVANT l'événement ne fait pas reculer la ligne")
        XCTAssertEqual(ligne?.lastMessagePreview, "On part ?")
        XCTAssertEqual(ligne?.lastMessageAt, Self.date("2026-09-04T12:00:30.000Z"))
        XCTAssertEqual(ligne?.userState.unreadCount, 7, "le reste de la ligne vient toujours de la route riche")
    }

    /// Non-régression du même mécanisme : sans événement pendant la requête, la ligne servie gagne en
    /// entier, y compris quand son dernier message, supprimé pendant la coupure, la fait RECULER — le
    /// cas même qui justifie la réhydratation (« ne garder que plus récent » le bloquerait).
    func test_rehydrate_lastMessageDeletedDuringTheOutage_rowStillRecedes() async {
        await CacheCoordinator.shared.conversations.invalidate(for: "list")
        var ligneEnCache = MeeshyConversation(
            id: "c1", identifier: "equipe-lagos", type: .group,
            lastMessageAt: Self.date("2026-09-04T11:59:00.000Z"), unreadCount: 0
        )
        ligneEnCache.title = "Équipe Lagos"
        ligneEnCache.lastMessageId = "m9"
        ligneEnCache.lastMessagePreview = "Le train part à 16 h"
        try? await CacheCoordinator.shared.conversations.save([ligneEnCache], for: "list")
        mockSync.scripte = .delta(
            json: deltaJSON(ligne: ligneMaigreJSON(lastMessageAt: "2026-09-04T11:58:00.000Z")),
            validateur: nil
        )
        mockAPI.stub("/conversations", result: pageRiche(json: ligneRicheApresSuppression()))

        let succes = await engine.syncSinceLastCheckpoint()

        XCTAssertTrue(succes)
        let ligne = await c1()
        XCTAssertEqual(ligne?.lastMessageId, "m8", "le message supprimé laisse la place au précédent")
        XCTAssertEqual(ligne?.lastMessagePreview, "J'arrive")
        XCTAssertEqual(ligne?.lastMessageAt, Self.date("2026-09-04T11:58:00.000Z"), "la ligne recule")
    }

    private func ligneRicheApresSuppression() -> String {
        """
        {
          "id": "c1",
          "type": "group",
          "identifier": "equipe-lagos",
          "title": "Équipe Lagos",
          "isActive": true,
          "memberCount": 5,
          "lastMessageAt": "2026-09-04T11:58:00.000Z",
          "createdAt": "2026-08-01T10:00:00.000Z",
          "updatedAt": "2026-09-04T12:05:00.000Z",
          "unreadCount": 0,
          "lastMessage": {
            "id": "m8",
            "content": "J'arrive",
            "createdAt": "2026-09-04T11:58:00.000Z",
            "sender": { "id": "p2", "userId": "u2", "displayName": "Awa" }
          }
        }
        """
    }

    private func attends(timeout: TimeInterval = 2, _ condition: () async -> Bool) async -> Bool {
        let echeance = Date().addingTimeInterval(timeout)
        while Date() < echeance {
            if await condition() { return true }
            try? await Task.sleep(nanoseconds: 10_000_000)
        }
        return await condition()
    }

    // MARK: - Les messages préchargés par l'extension de notification

    func test_messagesPrecharges_peignentLaLigneDesLeReveil_sansReseau() async {
        await semeLAncienEtat()
        let recu = TestFactories.makeAPIMessage(
            id: "m9", conversationId: "c1", senderId: "u2",
            content: "Le train part à 16 h", createdAt: Self.date("2026-09-04T11:59:00.000Z")
        )
        let plusAncien = TestFactories.makeAPIMessage(
            id: "m8", conversationId: "c1", senderId: "u2",
            content: "J'arrive", createdAt: Self.date("2026-09-04T11:58:00.000Z")
        )

        await engine.peintLesMessagesPrecharges([recu, plusAncien])

        let ligne = await c1()
        XCTAssertEqual(ligne?.lastMessagePreview, "Le train part à 16 h",
            "le DERNIER des messages préchargés peint la ligne, quel que soit l'ordre du lot")
        XCTAssertEqual(ligne?.lastMessageAt, Self.date("2026-09-04T11:59:00.000Z"))
        XCTAssertEqual(mockAPI.requestCount, 0, "aucun réseau : la ligne est juste dès l'ouverture")
    }

    func test_messagesPrecharges_conversationInconnue_attendLaRouteRiche() async {
        await semeLAncienEtat()
        let recu = TestFactories.makeAPIMessage(
            id: "m1", conversationId: "c-neuve", senderId: "u2",
            content: "Salut", createdAt: Self.date("2026-09-04T11:59:00.000Z")
        )

        await engine.peintLesMessagesPrecharges([recu])

        let liste = await CacheCoordinator.shared.conversations.load(for: "list").snapshot() ?? []
        XCTAssertFalse(liste.contains { $0.id == "c-neuve" },
            "une ligne n'entre que riche : pas de conversation fabriquée depuis un seul message")
    }

    // MARK: - Le plein

    func test_pleinAFroid_lesLignesPortentLeurApercu() async {
        await CacheCoordinator.shared.conversations.invalidate(for: "list")
        mockSync.scripte = .delta(json: deltaJSON(ligne: ligneMaigreJSON(), cle: "added"), validateur: nil)
        mockService.listResult = .success(pageRiche())

        let succes = await engine.fullSync()

        XCTAssertTrue(succes)
        let ligne = await c1()
        XCTAssertEqual(ligne?.lastMessagePreview, "Le train part à 16 h",
            "une installation neuve ne peint pas une liste sans aperçus")
        XCTAssertEqual(ligne?.userState.unreadCount, 7)
    }

    func test_pleinAChaud_activiteAvancee_rehydrateLaLigne() async {
        await semeLAncienEtat()
        mockSync.scripte = .delta(json: deltaJSON(ligne: ligneMaigreJSON()), validateur: nil)
        mockAPI.stub("/conversations", result: pageRiche())

        let succes = await engine.fullSync()

        XCTAssertTrue(succes)
        let ligne = await c1()
        XCTAssertEqual(ligne?.lastMessagePreview, "Le train part à 16 h",
            "la réconciliation par /sync ne doit pas figer l'ancien aperçu d'une conversation active")
    }
}

/// Retient la requête de la route riche le temps d'y glisser un événement (#18936).
private actor RequeteRetenue {
    private var entree = false
    private var relachee = false
    private var attenteDEntree: [CheckedContinuation<Void, Never>] = []
    private var attenteDeRelache: [CheckedContinuation<Void, Never>] = []

    func entreEtAttend() async {
        entree = true
        attenteDEntree.forEach { $0.resume() }
        attenteDEntree = []
        guard !relachee else { return }
        await withCheckedContinuation { attenteDeRelache.append($0) }
    }

    func attendQuOnEntre() async {
        guard !entree else { return }
        await withCheckedContinuation { attenteDEntree.append($0) }
    }

    func relache() {
        relachee = true
        attenteDeRelache.forEach { $0.resume() }
        attenteDeRelache = []
    }
}
