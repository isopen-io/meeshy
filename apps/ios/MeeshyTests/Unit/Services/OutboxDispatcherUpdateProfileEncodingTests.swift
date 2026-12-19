import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// Le contrat de corps derrière `OutboxDispatcher.dispatchUpdateProfile` —
/// l'envoi réseau lui-même s'éprouve au point d'intégration (`apps/ios/CLAUDE.md`,
/// ce fichier n'a pas d'autre précédent de simulation réseau).
///
/// Depuis #24933, le corps de `PATCH /users/me` n'est plus RECOMPOSÉ ici : il
/// part en octets, tels que l'enfileur les a écrits. Ce qui reste à épingler est
/// ce que le dispatcher DÉCIDE — et la décision n'a pas changé de raison :
/// `updateUserProfileSchema` est `.strict()` et ne déclare ni `avatar` ni
/// `avatarUrl`, si bien qu'une telle clé rejette la requête ENTIÈRE en 400 et
/// emporte avec elle les champs légitimes du même corps.
final class OutboxDispatcherUpdateProfileEncodingTests: XCTestCase {

    private func encodeToJSON<T: Encodable>(_ value: T) throws -> String {
        let data = try JSONEncoder().encode(value)
        return try XCTUnwrap(String(data: data, encoding: .utf8))
    }

    // MARK: - Le corps de PATCH /users/me

    /// L'ancien `UpdateProfileFieldsBody` ne déclarait que `displayName` et
    /// `bio` : c'est ce qui faisait perdre neuf des douze champs d'un
    /// `UpdateProfileRequest`. Le témoin de non-régression est donc désormais
    /// qu'un champ QUELCONQUE traverse sans être nommé nulle part.
    func test_updateProfileRequest_encodesEveryTouchedField_andOmitsTheUntouchedOnes() throws {
        let request = UpdateProfileRequest(
            firstName: "Camille",
            displayName: "Camille R.",
            systemLanguage: "fr",
            voicePublic: true,
            city: "Lyon"
        )

        let json = try encodeToJSON(request)

        for champ in ["firstName", "displayName", "systemLanguage", "voicePublic", "city"] {
            XCTAssertTrue(json.contains("\"\(champ)\""), "`\(champ)` doit voyager : il a été édité")
        }
        XCTAssertFalse(json.contains("\"bio\""), "un champ intact est OMIS, jamais envoyé à null")
        XCTAssertFalse(
            ProfileFieldsBody.carriesAKeyTheSchemaRefuses(try JSONEncoder().encode(request)),
            "`UpdateProfileRequest` n'a aucune clé d'avatar — c'est ce qui rend ce corps envoyable tel quel"
        )
    }

    func test_anUntouchedRequest_carriesNoEdit() throws {
        let fields = try JSONEncoder().encode(UpdateProfileRequest())

        XCTAssertFalse(
            ProfileFieldsBody.carriesAnEdit(fields),
            "rien d'édité ⇒ rien à envoyer : le dispatcher saute le PATCH au lieu d'un aller-retour à vide"
        )
    }

    // MARK: - UpdateProfileAvatarBody (PATCH /users/me/avatar)

    func test_updateProfileAvatarBody_encodesAvatarKey() throws {
        let body = UpdateProfileAvatarBody(avatar: "https://cdn.meeshy.me/avatars/new.jpg")

        let data = try JSONEncoder().encode(body)
        let decoded = try JSONDecoder().decode([String: String].self, from: data)

        XCTAssertEqual(decoded["avatar"], "https://cdn.meeshy.me/avatars/new.jpg")
        XCTAssertEqual(decoded.count, 1, "Avatar dispatch must carry only the avatar key, matching updateAvatarSchema")
    }

    // MARK: - Le site unique d'enfilage

    /// `ProfileSaveTransport` est le SEUL chemin par lequel une édition entre en
    /// file (#24933) : la vue et la migration des lignes gravées y passent
    /// toutes deux. Le témoin éprouve la composition sans base SQLite.
    func test_profileSaveTransport_handsTheEncodedRequestToTheQueue() async throws {
        let charges = Charges()
        let transport = ProfileSaveTransport(enqueue: { await charges.append($0) })

        let accepté = await transport.queue(UpdateProfileRequest(bio: "Salut"))

        XCTAssertTrue(accepté)
        let reçues = await charges.all
        XCTAssertEqual(reçues.count, 1)
        let fields = try XCTUnwrap(reçues[0].fields)
        XCTAssertTrue(ProfileFieldsBody.carriesAnEdit(fields))
        XCTAssertTrue(
            try XCTUnwrap(String(data: fields, encoding: .utf8)).contains("\"bio\""),
            "le corps remis à la file est celui de la requête, pas une recomposition"
        )
        XCTAssertTrue(ClientMutationId.isValid(reçues[0].clientMutationId))
    }

    /// Une file qui refuse ⇒ `false`, et c'est le SEUL cas où l'appelant défait
    /// son optimiste. Rendre `true` sur un refus laisserait à l'écran une
    /// édition que personne n'enverra jamais.
    func test_profileSaveTransport_reportsARefusal() async {
        let transport = ProfileSaveTransport(enqueue: { _ in throw OfflineQueueError.poolNotConfigured })

        let accepté = await transport.queue(UpdateProfileRequest(bio: "Salut"))

        XCTAssertFalse(accepté)
    }

    private actor Charges {
        private(set) var all: [UpdateProfilePayload] = []
        func append(_ payload: UpdateProfilePayload) { all.append(payload) }
    }
}
