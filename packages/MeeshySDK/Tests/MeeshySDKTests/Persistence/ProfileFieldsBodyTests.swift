import XCTest
@testable import MeeshySDK

/// **Le corps d'une édition de profil se FUSIONNE clé par clé** (#24933), et
/// c'est le contrat que `SettingsActionQueue` tenait avant d'être réunie dans
/// la file unique. Le perdre ferait qu'un second enregistrement hors ligne
/// jetterait en silence le champ que le premier était seul à porter.
final class ProfileFieldsBodyTests: XCTestCase {

    private func object(_ data: Data) throws -> [String: Any] {
        try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    // MARK: - Fusion

    func test_merged_newestWinsPerKey() throws {
        let merged = ProfileFieldsBody.merged(
            previous: Data(#"{"displayName":"Ancien","bio":"Ancienne bio"}"#.utf8),
            incoming: Data(#"{"displayName":"Nouveau"}"#.utf8)
        )

        let fields = try object(merged)
        XCTAssertEqual(fields["displayName"] as? String, "Nouveau")
    }

    /// LE TÉMOIN QUI COMPTE. Un enregistrement OMET les champs intacts : la bio
    /// effacée au premier enregistrement n'est plus mentionnée au second, et un
    /// remplacement en bloc la perdrait — le serveur ne l'apprendrait jamais.
    func test_merged_keyTheIncomingNeverMentions_survives() throws {
        let merged = ProfileFieldsBody.merged(
            previous: Data(#"{"bio":""}"#.utf8),
            incoming: Data(#"{"displayName":"Nouveau"}"#.utf8)
        )

        let fields = try object(merged)
        XCTAssertEqual(fields["bio"] as? String, "", "une bio effacée par l'enregistrement précédent doit survivre")
        XCTAssertEqual(fields["displayName"] as? String, "Nouveau")
    }

    func test_merged_unreadableSide_yieldsTheIncomingVerbatim() {
        let incoming = Data(#"{"displayName":"Nouveau"}"#.utf8)

        XCTAssertEqual(
            ProfileFieldsBody.merged(previous: Data("pas du json".utf8), incoming: incoming),
            incoming,
            "une charge illisible ne doit pas faire perdre la dernière intention de l'utilisateur"
        )
    }

    /// Une valeur `null` explicite est une INTENTION (« remets ce champ à
    /// null ») : la fusion la garde comme n'importe quelle autre valeur.
    func test_merged_explicitNull_isAValueLikeAnyOther() throws {
        let merged = ProfileFieldsBody.merged(
            previous: Data(#"{"profileAccentColor":"indigo"}"#.utf8),
            incoming: Data(#"{"profileAccentColor":null}"#.utf8)
        )

        let fields = try object(merged)
        XCTAssertTrue(fields.keys.contains("profileAccentColor"))
        XCTAssertTrue(fields["profileAccentColor"] is NSNull, "l'accent remis à l'automatique part en null")
    }

    // MARK: - Ce qui porte une édition

    func test_carriesAnEdit_isFalseForEmptyUnreadableOrAbsent() {
        XCTAssertFalse(ProfileFieldsBody.carriesAnEdit(nil))
        XCTAssertFalse(ProfileFieldsBody.carriesAnEdit(Data("{}".utf8)))
        XCTAssertFalse(ProfileFieldsBody.carriesAnEdit(Data("pas du json".utf8)))
        XCTAssertFalse(ProfileFieldsBody.carriesAnEdit(Data("[]".utf8)), "un tableau n'est pas un corps de champs")
    }

    func test_carriesAnEdit_isTrueForOneField() {
        XCTAssertTrue(ProfileFieldsBody.carriesAnEdit(Data(#"{"bio":""}"#.utf8)))
    }

    // MARK: - Les clés que le schéma strict refuse

    /// `updateUserProfileSchema` est `.strict()` : une clé qu'il ne déclare pas
    /// rejette la requête ENTIÈRE en 400, emportant les champs légitimes du
    /// même corps. L'avatar part par sa propre route.
    func test_carriesAKeyTheSchemaRefuses_catchesAvatarKeys() {
        for key in ProfileFieldsBody.keysTheStrictSchemaRefuses {
            let body = Data(#"{"displayName":"Bob","\#(key)":"https://x/a.png"}"#.utf8)
            XCTAssertTrue(
                ProfileFieldsBody.carriesAKeyTheSchemaRefuses(body),
                "`\(key)` dans ce corps fait rejeter le PATCH entier"
            )
        }
    }

    func test_carriesAKeyTheSchemaRefuses_isFalseForALegitimateBody() {
        XCTAssertFalse(
            ProfileFieldsBody.carriesAKeyTheSchemaRefuses(Data(#"{"displayName":"Bob","bio":"Salut"}"#.utf8))
        )
    }
}
