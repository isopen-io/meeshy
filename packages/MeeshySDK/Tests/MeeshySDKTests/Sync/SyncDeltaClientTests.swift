import XCTest
@testable import MeeshySDK

/// LE CLIENT `/sync` (#5089) — l'URL, les créances, et les TROIS issues, jamais
/// fondues l'une dans l'autre. Chaque forme opposée ici est celle que
/// `routes/sync/index.ts` sert, et l'ordre des paramètres celui du client web
/// (`delta-client.ts`) : deux clients, UNE forme.
extension ISO8601DateFormatter {
    nonisolated(unsafe) static let avecFractionsDeTest: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()
}

final class SyncDeltaClientTests: XCTestCase {

    // MARK: - Mock (pattern maison : Result stubé + appels capturés)

    final class MockSyncDeltaTransport: SyncDeltaTransporting, @unchecked Sendable {
        var resultat: Result<(Data, HTTPURLResponse), Error> = .failure(URLError(.notConnectedToInternet))
        private(set) var requetes: [URLRequest] = []

        func executer(_ requete: URLRequest) async throws -> (Data, HTTPURLResponse) {
            requetes.append(requete)
            return try resultat.get()
        }
    }

    struct LigneDeTest: Decodable, Sendable, Equatable {
        let id: String
        /// Une `Date`, PAS une `String` : c'est elle qui oppose la stratégie de
        /// décodage de la maison — un témoin qui rangeait les instants dans des
        /// chaînes a laissé passer un `JSONDecoder()` nu (#4172 2b l'a payé).
        let lastMessageAt: Date?
    }

    private func reponse(_ statut: Int, entetes: [String: String] = [:]) -> HTTPURLResponse {
        HTTPURLResponse(
            url: URL(string: "https://gate.test/api/v1/sync")!,
            statusCode: statut,
            httpVersion: nil,
            headerFields: entetes
        )!
    }

    /// La disparition telle que la passerelle la sert (`syncTombstoneSchema`).
    private static let sortieServie = #"{ "id": "c9", "conversationId": "c9", "deletedAt": "2026-09-04T07:58:00.000Z" }"#

    private func corpsDeDelta(sorties: String = "[\(SyncDeltaClientTests.sortieServie)]") -> Data {
        Data("""
        {
          "success": true,
          "data": {
            "checkpoint": "2026-09-04T08:00:00.000Z",
            "checkpointSeq": 42,
            "hasGap": true,
            "hasMore": false,
            "collections": {
              "conversations": {
                "added": [{ "id": "c1", "lastMessageAt": "2026-09-04T07:59:00.000Z" }],
                "modified": [],
                "deleted": \(sorties),
                "truncated": false,
                "nextCursor": null
              }
            }
          }
        }
        """.utf8)
    }

    private func demande(
        _ transport: MockSyncDeltaTransport,
        requete: SyncDeltaRequest = SyncDeltaRequest(since: "2026-09-04T07:00:00.000Z", collections: ["conversations"]),
        creance: SyncDeltaCredential = .membre(jeton: "JWT.sonde")
    ) async -> SyncDeltaOutcome<LigneDeTest> {
        let client = SyncDeltaClient(baseURL: "https://gate.test", transport: transport)
        return await client.demandeLeDelta(requete, creance: creance, rangeant: LigneDeTest.self)
    }

    private func urlEnvoyee(_ transport: MockSyncDeltaTransport) -> URLComponents {
        URLComponents(url: transport.requetes[0].url!, resolvingAgainstBaseURL: false)!
    }

    private func parametre(_ transport: MockSyncDeltaTransport, _ nom: String) -> String? {
        urlEnvoyee(transport).queryItems?.first(where: { $0.name == nom })?.value
    }

    // MARK: - L'identité cliente (#7810)

    func test_requete_porteLIdentiteCliente_valeurPourValeur() async {
        let transport = MockSyncDeltaTransport()
        transport.resultat = .success((corpsDeDelta(), reponse(200)))

        _ = await demande(transport)

        let requete = transport.requetes[0]
        XCTAssertEqual(requete.value(forHTTPHeaderField: "X-Canvas-Caps"), "3")
        let identite = ClientInfoProvider.identityHeaders()
        XCTAssertFalse(identite.isEmpty)
        for (nom, valeur) in identite {
            XCTAssertEqual(requete.value(forHTTPHeaderField: nom), valeur, "en-tête \(nom)")
        }
    }

    func test_requete_laCreanceNEstPasEcraseeParLIdentite() async {
        let transport = MockSyncDeltaTransport()
        transport.resultat = .success((corpsDeDelta(), reponse(200)))

        _ = await demande(transport, creance: .invite(session: "sess.sonde"))

        XCTAssertEqual(transport.requetes[0].value(forHTTPHeaderField: "x-session-token"), "sess.sonde")
        XCTAssertEqual(transport.requetes[0].value(forHTTPHeaderField: "accept"), "application/json")
    }

    // MARK: - L'URL

    func test_url_porteSinceEtCollections_surLAdresseTypee() async {
        let transport = MockSyncDeltaTransport()
        transport.resultat = .success((corpsDeDelta(), reponse(200)))

        _ = await demande(transport)

        XCTAssertEqual(urlEnvoyee(transport).path, "/api/v1/sync")
        XCTAssertEqual(parametre(transport, "since"), "2026-09-04T07:00:00.000Z")
        XCTAssertEqual(parametre(transport, "collections"), "conversations")
    }

    func test_url_ometSeqScopeEtFields_quandLAppelantNEnAPas() async {
        let transport = MockSyncDeltaTransport()
        transport.resultat = .success((corpsDeDelta(), reponse(200)))

        _ = await demande(transport)

        XCTAssertNil(parametre(transport, "seq"))
        XCTAssertNil(parametre(transport, "scope"))
        XCTAssertNil(parametre(transport, "fields"))
        XCTAssertNil(parametre(transport, "conversationRow"))
    }

    /// #26660 — la demande de lignes complètes, et la réponse qui dit si elle a été honorée.
    private func lignesServies(_ forme: String) async throws -> (url: String?, complete: Bool) {
        let transport = MockSyncDeltaTransport()
        transport.resultat = .success((Data("""
        {"success":true,"data":{"collections":{"conversations":{\(forme)"added":[],"modified":[],"deleted":[]}}}}
        """.utf8), reponse(200)))
        let issue = await demande(transport, requete: SyncDeltaRequest(
            since: "s", collections: ["conversations"], conversationRow: .list
        ))
        guard case let .delta(delta, _) = issue else { throw URLError(.cannotParseResponse) }
        return (parametre(transport, "conversationRow"), delta.collections["conversations"]?.servesListRows == true)
    }

    func test_conversationRow_partDansLUrl_etLaReponseDitSiElleEstHonoree() async throws {
        let honoree = try await lignesServies("\"row\":\"list\",")
        let ancienne = try await lignesServies("")

        XCTAssertEqual(honoree.url, "list")
        XCTAssertTrue(honoree.complete)
        XCTAssertFalse(ancienne.complete, "une passerelle antérieure ignore la demande : ses lignes restent maigres")
    }

    func test_url_porteSeqScopeEtFields_quandLAppelantLesNomme() async {
        let transport = MockSyncDeltaTransport()
        transport.resultat = .success((corpsDeDelta(), reponse(200)))

        _ = await demande(
            transport,
            requete: SyncDeltaRequest(
                since: "s",
                collections: ["conversations", "messages"],
                scope: "c1",
                seq: 42,
                fields: ["conversations.id", "conversations.lastMessageAt"]
            )
        )

        XCTAssertEqual(parametre(transport, "collections"), "conversations,messages")
        XCTAssertEqual(parametre(transport, "scope"), "c1")
        XCTAssertEqual(parametre(transport, "seq"), "42")
        XCTAssertEqual(parametre(transport, "fields"), "conversations.id,conversations.lastMessageAt")
    }

    // MARK: - La base, telle que la production la passe (#6539)

    /// Le moteur construit le client avec `api.baseURL`, soit
    /// `MeeshyConfig.apiBaseURL` — une base qui PORTE déjà `/api/v1`. Les
    /// témoins d'URL ci-dessus passaient une ORIGINE nue (`https://gate.test`) :
    /// ils restaient verts pendant que l'app appelait `/api/v1/api/v1/sync`
    /// (82 × 404 en deux heures dans le Traefik de production, 2026-09-14).
    /// Un témoin d'URL se construit donc COMME le site d'appel réel.
    private func urlServie(base: String) async -> String {
        let transport = MockSyncDeltaTransport()
        transport.resultat = .success((corpsDeDelta(), reponse(200)))
        let client = SyncDeltaClient(baseURL: base, transport: transport)
        _ = await client.demandeLeDelta(
            SyncDeltaRequest(since: "s", collections: ["conversations"]),
            creance: .membre(jeton: "JWT.sonde"),
            rangeant: LigneDeTest.self
        )
        return transport.requetes.first?.url?.absoluteString ?? "<aucune requête partie>"
    }

    func test_url_surLaBaseDApiDeProduction_neDoubleJamaisLePrefixe() async {
        let url = await urlServie(base: "https://gate.meeshy.me/api/v1")

        XCTAssertTrue(url.hasPrefix("https://gate.meeshy.me/api/v1/sync?"), "URL servie : \(url)")
        XCTAssertEqual(url.components(separatedBy: "/api/v1").count - 1, 1, "un seul préfixe d'API — URL servie : \(url)")
    }

    func test_url_surUneBaseDApiAvecPort_garderLOrigineEtUnSeulPrefixe() async {
        let url = await urlServie(base: "http://localhost:3000/api/v1")

        XCTAssertTrue(url.hasPrefix("http://localhost:3000/api/v1/sync?"), "URL servie : \(url)")
    }

    /// #26651 — les fenêtres se demandent avec les lignes de liste, dans les langues du lecteur, et jamais sans elles.
    func test_url_windows_leaveWithTheListRowsOnly() async throws {
        let transport = MockSyncDeltaTransport()
        transport.resultat = .success((corpsDeDelta(), reponse(200)))
        let client = SyncDeltaClient(baseURL: "https://gate.meeshy.me/api/v1", transport: transport)
        for row in [SyncConversationRow.list, nil] {
            _ = await client.demandeLeDelta(
                SyncDeltaRequest(since: "s", collections: ["conversations"], conversationRow: row, windows: 30, languages: ["fr", "en"]),
                creance: .membre(jeton: "JWT.sonde"), rangeant: LigneDeTest.self
            )
        }

        let queries = transport.requetes.map { URLComponents(url: $0.url!, resolvingAgainstBaseURL: false)?.queryItems ?? [] }
        XCTAssertEqual(queries.first?.suffix(3).map { "\($0.name)=\($0.value ?? "")" }, ["conversationRow=list", "windows=30", "languages=fr,en"])
        XCTAssertEqual(queries.last?.contains { ["windows", "languages"].contains($0.name) }, false)
    }

    // MARK: - Les créances et le validateur

    func test_creanceDuMembre_partEnBearer_etLInviteEnSessionToken() async {
        let membre = MockSyncDeltaTransport()
        membre.resultat = .success((corpsDeDelta(), reponse(200)))
        _ = await demande(membre)
        XCTAssertEqual(membre.requetes[0].value(forHTTPHeaderField: "authorization"), "Bearer JWT.sonde")
        XCTAssertNil(membre.requetes[0].value(forHTTPHeaderField: "x-session-token"))

        let invite = MockSyncDeltaTransport()
        invite.resultat = .success((corpsDeDelta(), reponse(200)))
        _ = await demande(invite, creance: .invite(session: "session-tolu"))
        XCTAssertEqual(invite.requetes[0].value(forHTTPHeaderField: "x-session-token"), "session-tolu")
        XCTAssertNil(invite.requetes[0].value(forHTTPHeaderField: "authorization"))
    }

    func test_validateurDetenu_partEnIfNoneMatch_etSonAbsenceNEnvoieRien() async {
        let avec = MockSyncDeltaTransport()
        avec.resultat = .success((corpsDeDelta(), reponse(200)))
        _ = await demande(
            avec,
            requete: SyncDeltaRequest(since: "s", collections: ["conversations"], validateur: "\"v1\"")
        )
        XCTAssertEqual(avec.requetes[0].value(forHTTPHeaderField: "if-none-match"), "\"v1\"")

        let sans = MockSyncDeltaTransport()
        sans.resultat = .success((corpsDeDelta(), reponse(200)))
        _ = await demande(sans)
        XCTAssertNil(sans.requetes[0].value(forHTTPHeaderField: "if-none-match"))
    }

    // MARK: - Les trois issues

    func test_304_rendInchange_jamaisUnePanne() async {
        let transport = MockSyncDeltaTransport()
        transport.resultat = .success((Data(), reponse(304)))

        guard case .inchange = await demande(transport) else {
            return XCTFail("un 304 est « inchangé » — le fondre dans les pannes rend le cas invisible")
        }
    }

    func test_reseauTombe_estMuet_unRefusEstNomme_etUnCorpsIllisibleEstMuet() async {
        let tombe = MockSyncDeltaTransport()
        guard case .muet = await demande(tombe) else { return XCTFail("réseau tombé ⇒ muet") }

        // Un REFUS (4xx) n'est PLUS fondu dans le silence (#4172 critère 2) :
        // il porte son statut et le code du serveur — c'est la condition
        // NOMMÉE sur laquelle le repli du plein se déclenche.
        let refus = MockSyncDeltaTransport()
        refus.resultat = .success((Data("{\"success\":false,\"error\":{\"code\":\"UNSUPPORTED_COLLECTION\"}}".utf8), reponse(400)))
        guard case let .refuse(statut, code) = await demande(refus) else { return XCTFail("400 ⇒ refuse nommé") }
        XCTAssertEqual(statut, 400)
        XCTAssertEqual(code, "UNSUPPORTED_COLLECTION")

        let refusSansCorps = MockSyncDeltaTransport()
        refusSansCorps.resultat = .success((Data("{\"success\":false}".utf8), reponse(401)))
        guard case .refuse(401, nil) = await demande(refusSansCorps) else { return XCTFail("401 sans code ⇒ refuse(401, nil)") }

        let illisible = MockSyncDeltaTransport()
        illisible.resultat = .success((Data("pas du json".utf8), reponse(200)))
        guard case .muet = await demande(illisible) else { return XCTFail("corps illisible ⇒ muet") }

        let sansSucces = MockSyncDeltaTransport()
        sansSucces.resultat = .success((Data("{\"success\":false,\"data\":null}".utf8), reponse(200)))
        guard case .muet = await demande(sansSucces) else { return XCTFail("success:false ⇒ muet") }
    }

    func test_200_rendLeDelta_cadreEtLignesTypees_etLitLeValidateurServi() async {
        let transport = MockSyncDeltaTransport()
        transport.resultat = .success((corpsDeDelta(), reponse(200, entetes: ["Etag": "\"v2\""])))

        guard case let .delta(delta, validateur) = await demande(transport) else {
            return XCTFail("un 200 décodable rend le delta")
        }

        XCTAssertEqual(delta.checkpoint, "2026-09-04T08:00:00.000Z")
        XCTAssertEqual(delta.checkpointSeq, 42)
        XCTAssertTrue(delta.hasGap)
        XCTAssertFalse(delta.hasMore)
        XCTAssertEqual(
            delta.collections["conversations"]?.added,
            [LigneDeTest(id: "c1", lastMessageAt: ISO8601DateFormatter.avecFractionsDeTest.date(from: "2026-09-04T07:59:00.000Z"))]
        )
        XCTAssertEqual(delta.collections["conversations"]?.deleted, ["c9"])
        XCTAssertEqual(validateur, "\"v2\"")
    }

    // MARK: - Les disparitions (#26660)

    private func sortiesLues(_ sorties: String) async -> [String]? {
        let transport = MockSyncDeltaTransport()
        transport.resultat = .success((corpsDeDelta(sorties: sorties), reponse(200)))
        guard case let .delta(delta, _) = await demande(transport) else { return nil }
        return delta.collections["conversations"]?.deleted
    }

    /// Illisible, une seule disparition rendait la page entière muette, et la
    /// route historique relisait la liste à sa place.
    func test_sorties_objetDeLaPasserelleOuChaineNue_rendentLeursIdentifiants() async {
        let servies = await sortiesLues("[\(Self.sortieServie)]")
        let chaines = await sortiesLues(#"["c9"]"#)
        let melangees = await sortiesLues("[\"c8\", \(Self.sortieServie)]")

        XCTAssertEqual(servies, ["c9"])
        XCTAssertEqual(chaines, ["c9"])
        XCTAssertEqual(melangees, ["c8", "c9"])
    }

    /// Une disparition sans identifiant ne se perd pas en silence : la page est
    /// illisible, et la route historique reprend.
    func test_sorties_sansIdentifiant_rendentLaPageMuette() async {
        let lues = await sortiesLues(#"[{ "conversationId": "c9" }]"#)

        XCTAssertNil(lues)
    }
}
