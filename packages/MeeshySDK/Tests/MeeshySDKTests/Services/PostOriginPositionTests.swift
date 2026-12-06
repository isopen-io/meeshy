import XCTest
@testable import MeeshySDK

/// LA VILLE D'ORIGINE DES PUBLICATIONS (spec du 2026-12-06 § 1) : la coordonnée ne part jamais plus fine que la
/// grille CITY, le corps la porte sur les deux voies (en ligne, durable), une ligne d'outbox d'avant décode encore, le
/// réglage est activé par défaut, et la carte lit la source du point.
final class PostOriginPositionTests: XCTestCase {

    private func json<T: Encodable>(_ value: T) throws -> [String: Any] {
        let data = try JSONEncoder().encode(value)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    // MARK: - L'arrondi

    func test_init_roundsToTheCityGrid() throws {
        let origin = try XCTUnwrap(PostOriginPosition(latitude: 48.8973, longitude: 2.2531, city: "Courbevoie", countryCode: "fr"))

        XCTAssertEqual(origin.latitude, 48.9, accuracy: 1e-9)
        XCTAssertEqual(origin.longitude, 2.3, accuracy: 1e-9)
        XCTAssertEqual(origin.city, "Courbevoie")
        XCTAssertEqual(origin.countryCode, "FR")
    }

    func test_init_negativeNearZero_hasNoNegativeZero() throws {
        let origin = try XCTUnwrap(PostOriginPosition(latitude: -0.04, longitude: -0.04))

        XCTAssertEqual(origin.latitude.sign, .plus)
        XCTAssertEqual(origin.longitude, 0)
    }

    func test_init_invalidCoordinate_isNil() {
        XCTAssertNil(PostOriginPosition(latitude: 91, longitude: 0))
        XCTAssertNil(PostOriginPosition(latitude: 0, longitude: .nan))
    }

    func test_init_blankCityAndBadCountry_areDropped() throws {
        let origin = try XCTUnwrap(PostOriginPosition(latitude: 1, longitude: 1, city: "   ", countryCode: "FRA"))

        XCTAssertNil(origin.city)
        XCTAssertNil(origin.countryCode)
    }

    func test_encode_omitsAbsentKeys() throws {
        let origin = try XCTUnwrap(PostOriginPosition(latitude: 48.9, longitude: 2.3))

        let object = try json(origin)

        XCTAssertEqual(Set(object.keys), ["latitude", "longitude"])
    }

    // MARK: - Les deux corps

    func test_createPostRequest_carriesOriginPosition_andOmitsItWhenNil() throws {
        let origin = PostOriginPosition(latitude: 48.8973, longitude: 2.2531, city: "Courbevoie", countryCode: "FR")

        let withOrigin = try json(CreatePostRequest(content: "x", originPosition: origin))
        let without = try json(CreatePostRequest(content: "x"))

        let served = try XCTUnwrap(withOrigin["originPosition"] as? [String: Any])
        XCTAssertEqual(served["latitude"] as? Double, 48.9)
        XCTAssertEqual(served["city"] as? String, "Courbevoie")
        XCTAssertNil(without["originPosition"])
    }

    func test_createStoryRequest_carriesOriginPosition() throws {
        let origin = PostOriginPosition(latitude: 45.76, longitude: 4.83, city: "Lyon", countryCode: "FR")

        let object = try json(CreateStoryRequest(content: "x", originPosition: origin))

        XCTAssertEqual((object["originPosition"] as? [String: Any])?["longitude"] as? Double, 4.8)
    }

    // MARK: - La voie durable

    func test_createPostPayload_rowWrittenBeforeTheCity_stillDecodes() throws {
        let row = Data("""
        {"clientMutationId":"cmid_1","content":"Un post d'avant","attachmentIds":[],"visibility":"PUBLIC","type":"POST"}
        """.utf8)

        let payload = try JSONDecoder().decode(CreatePostPayload.self, from: row)

        XCTAssertNil(payload.originPosition)
        XCTAssertEqual(payload.content, "Un post d'avant")
    }

    func test_createPostPayload_roundTripsTheOrigin_andSurvivesUploadProgress() throws {
        let origin = PostOriginPosition(latitude: 48.9, longitude: 2.3, city: "Courbevoie", countryCode: "FR")
        let payload = CreatePostPayload(clientMutationId: "c", content: "x", attachmentIds: [], visibility: "PUBLIC",
                                        originPosition: origin)

        let back = try JSONDecoder().decode(CreatePostPayload.self, from: JSONEncoder().encode(payload))

        XCTAssertEqual(back.originPosition, origin)
        XCTAssertEqual(payload.withUploadedMedia([]).originPosition, origin)
    }

    // MARK: - Le réglage

    func test_attachCityToPublications_defaultsToTrue_andRoundTrips() throws {
        XCTAssertTrue(PrivacyPreferences.defaults.attachCityToPublications)
        XCTAssertTrue(try JSONDecoder().decode(PrivacyPreferences.self, from: Data("{}".utf8)).attachCityToPublications)

        var prefs = PrivacyPreferences.defaults
        prefs.attachCityToPublications = false
        let data = try JSONEncoder().encode(prefs)

        XCTAssertEqual(try json(prefs)["attachCityToPublications"] as? Bool, false)
        XCTAssertFalse(try JSONDecoder().decode(PrivacyPreferences.self, from: data).attachCityToPublications)
    }

    // MARK: - La carte

    private func nearby(_ extra: String) throws -> NearbyPost {
        let payload = """
        {"id":"p1","type":"POST","content":"x","createdAt":"2026-12-06T10:00:00Z","author":{"id":"a1","username":"alice"},
         "geoPoint":{"type":"Point","coordinates":[2.3,48.9]},"geoPrecision":"CITY"\(extra)}
        """
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(NearbyPost.self, from: Data(payload.utf8))
    }

    func test_nearby_originSource_readsTheCity() throws {
        let post = try nearby(#","geoSource":"ORIGIN","originCity":"Courbevoie","originCountryCode":"FR""#)

        XCTAssertEqual(post.geoSource, .origin)
        XCTAssertEqual(post.originCity, "Courbevoie")
        XCTAssertEqual(post.originCountryCode, "FR")
    }

    func test_nearby_absentOrUnknownSource_isAPlace() throws {
        XCTAssertEqual(try nearby("").geoSource, .place)
        XCTAssertEqual(try nearby(#","geoSource":"MOON""#).geoSource, .place)
        XCTAssertEqual(try nearby(#","geoSource":42"#).geoSource, .place)
    }
}
