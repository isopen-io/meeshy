import XCTest
import GRDB
@testable import MeeshySDK

/// #24850 — tout ce que la fiche d'un profil montre sort du cache : un profil servi, gardé puis relu après une relance
/// (une autre instance du magasin sur la même base, mémoire vide), rend CHAQUE champ servi, à l'identique.
///
/// Le témoin ne recopie pas la liste des champs : il la lit par réflexion sur `MeeshyUser`. Un champ ajouté demain sans
/// sa valeur dans la fixture fait rougir `test_fixture_servesEveryStoredFieldOfTheProfile`, et un champ qu'un codeur
/// asymétrique perdrait au chemin du cache fait rougir le second témoin.
final class ProfileCacheRoundTripTests: XCTestCase {

    private static let servedProfile = """
    {
      "id": "64f000000000000000000001", "username": "carla", "email": "carla@example.org",
      "firstName": "Carla", "lastName": "Diaz", "displayName": "Carla D.", "bio": "Danse et code",
      "avatar": "https://cdn.example.org/a.jpg", "avatarThumbHash": "thumb-a",
      "banner": "https://cdn.example.org/b.jpg", "bannerThumbHash": "thumb-b", "role": "USER",
      "systemLanguage": "fr", "regionalLanguage": "es", "isOnline": true,
      "lastActiveAt": "2026-12-18T10:00:00.000Z", "createdAt": "2025-01-02T03:04:05.000Z",
      "updatedAt": "2026-12-18T09:00:00.000Z", "blockedUserIds": ["64f000000000000000000009"],
      "isActive": true, "deactivatedAt": "2026-01-01T00:00:00.000Z", "isAnonymous": false, "isMeeshyer": true,
      "phoneNumber": "+33600000000", "emailVerifiedAt": "2025-01-03T00:00:00.000Z",
      "phoneVerifiedAt": "2025-01-04T00:00:00.000Z", "customDestinationLanguage": "de",
      "autoTranslateEnabled": true, "deviceLocale": "en", "timezone": "Europe/Paris",
      "registrationCountry": "FR", "profileCompletionRate": 87, "signalIdentityKeyPublic": "BASE64KEY",
      "voicePublic": true, "voiceSampleUrl": "https://cdn.example.org/v.m4a", "voiceSampleDurationMs": 4200,
      "voiceQuality": 0.82,
      "activation": { "phase": "invite", "deadline": "2027-01-01T00:00:00.000Z", "missing": ["phone"] },
      "profileDecor": {
        "avatarRing": { "pack": "meeshy-rings", "item": "aurora", "origin": "builtin" },
        "banner": { "pack": "meeshy-banners", "item": "dune", "origin": "official", "contract": "abcdef0123456789.json" },
        "bannerFrame": { "pack": "meeshy-frames", "item": "gold", "origin": "community", "contract": "0123456789abcdef.json" }
      },
      "addresses": [
        { "id": "addr-1", "title": "Mon site", "url": "https://carla.example.org", "glyph": "site",
          "circle": "FRIEND", "position": 0, "isShown": true }
      ],
      "city": "Lyon", "cityCircle": "CLOSE", "profileAccentColor": "#6366F1",
      "lockedAddresses": [ { "circle": "CLOSE", "count": 2 } ],
      "openCommunities": [
        { "id": "c-1", "identifier": "danse-lyon", "name": "Danse Lyon", "avatar": "https://cdn.example.org/c.jpg",
          "memberCount": 42, "isMember": true }
      ],
      "acceptsFriendRequests": false
    }
    """

    private func makeDB() throws -> DatabaseQueue {
        let dbQueue = try DatabaseQueue(configuration: Configuration())
        try AppDatabase.runMigrations(on: dbQueue)
        return dbQueue
    }

    private func makeProfilesStore(db: DatabaseQueue) -> GRDBCacheStore<String, MeeshyUser> {
        GRDBCacheStore(policy: .userProfiles, db: db, namespace: "prof")
    }

    private func served() throws -> MeeshyUser {
        try JSONDecoder().decode(MeeshyUser.self, from: Data(Self.servedProfile.utf8))
    }

    private func canonicalJSON(_ user: MeeshyUser) throws -> [String: Any] {
        let data = try JSONEncoder().encode(user)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private func sorted(_ object: [String: Any]) throws -> String {
        let data = try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
        return String(decoding: data, as: UTF8.self)
    }

    func test_fixture_servesEveryStoredFieldOfTheProfile() throws {
        let user = try served()
        let stored = Mirror(reflecting: user).children.compactMap(\.label)
            .map { $0.hasPrefix("_") ? String($0.dropFirst()) : $0 }
        let servedKeys = try XCTUnwrap(
            JSONSerialization.jsonObject(with: Data(Self.servedProfile.utf8)) as? [String: Any]
        ).keys

        let missing = Set(stored).subtracting(servedKeys).sorted()

        XCTAssertEqual(missing, [], "un champ du profil sans valeur dans la fixture échapperait au témoin du cache")
    }

    func test_profileKeptInTheCache_isReadBackWholeAfterARelaunch() async throws {
        let db = try makeDB()
        let user = try served()
        try await makeProfilesStore(db: db).save([user], for: user.id)

        let relaunched = makeProfilesStore(db: db)
        let read = await relaunched.load(for: user.id)

        guard case .fresh(let cached, _) = read, let back = cached.first else {
            return XCTFail("attendu .fresh avec le profil, reçu \(read)")
        }
        let servedJSON = try canonicalJSON(user)
        let cachedJSON = try canonicalJSON(back)
        let served = try XCTUnwrap(
            JSONSerialization.jsonObject(with: Data(Self.servedProfile.utf8)) as? [String: Any]
        )
        XCTAssertEqual(Set(cachedJSON.keys), Set(served.keys), "aucun champ servi ne se perd au chemin du cache")
        XCTAssertEqual(try sorted(cachedJSON), try sorted(servedJSON), "chaque champ revient à l'identique")
        XCTAssertEqual(back.$city.wasServed, true, "« ville servie » survit à la relance")
        XCTAssertEqual(back.profileDecor?.bannerFrame?.contract, "0123456789abcdef.json")
        XCTAssertEqual(back.openCommunities?.items.first?.isMember, true)
        XCTAssertEqual(back.lockedAddresses?.groups.first?.count, 2)
    }
}
