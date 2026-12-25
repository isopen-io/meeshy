import XCTest
import MeeshySDK
@testable import Meeshy

/// #26356 — l'adresse d'une pièce de fond est signée et ÉCHOIT : la copie de l'appareil se peint tout de suite, la
/// passerelle est relue une fois par ouverture, et ce qui manque se remplace par ce qu'elle vient de servir.
@MainActor
final class ConversationBackgroundPieceTests: XCTestCase {

    private static let now = Date(timeIntervalSince1970: 1_796_000_000)
    private static let attachmentId = "6a2c0f3e9b1d4c5e6f708192"

    private static func signed(until deadline: Int, _ file: String = "fond.jpg") -> String {
        "/api/v1/attachments/signed/\(attachmentId).p1.\(deadline).mac0123/2026%2F12%2F\(file)"
    }

    private static let valid = signed(until: 1_796_021_600)
    private static let expired = signed(until: 1_795_990_000)

    private func photo(_ fullUrl: String, thumbnail: String? = nil, thumbHash: String? = "empreinte") -> ConversationBackgroundPhoto {
        ConversationBackgroundPhoto(thumbnailUrl: thumbnail, fullUrl: fullUrl, thumbHash: thumbHash)
    }

    // MARK: - La fiche, telle que `GET /attachments/:id/metadata` la rend

    private func piece(_ attachment: String) throws -> ConversationBackgroundPiece? {
        let body = Data(#"{"success":true,"data":{"attachment":\#(attachment)}}"#.utf8)
        return try JSONDecoder().decode(APIResponse<ConversationBackgroundPieceCard>.self, from: body).data.piece
    }

    func test_card_ofADepositedFile_isPaintable_andNamesNoMessage() throws {
        let thumbnail = Self.signed(until: 1_796_021_600, "fond_thumb.jpg")
        let served = try piece(#"""
        {"id":"\#(Self.attachmentId)","mimeType":"image/jpeg","fileSize":482133,"fileUrl":"\#(Self.valid)","thumbnailUrl":"\#(thumbnail)","thumbHash":"empreinte","width":1080,"height":1920,"duration":null,"isEncrypted":false,"createdAt":"2026-12-24T10:00:00.000Z"}
        """#)

        XCTAssertEqual(served, ConversationBackgroundPiece(photo: photo(Self.valid, thumbnail: thumbnail), byteSize: 482_133, isDeposited: true))
    }

    func test_card_ofAMessagePiece_belongsToItsMessage() throws {
        let served = try XCTUnwrap(piece(#"""
        {"id":"\#(Self.attachmentId)","messageId":"6a2c0f3e9b1d4c5e6f708111","mimeType":"image/jpeg","fileSize":482133,"fileUrl":"\#(Self.valid)","thumbnailUrl":null,"thumbHash":null,"isEncrypted":false}
        """#))

        XCTAssertFalse(served.isDeposited, "elle part avec son message : l'appareil n'en demande pas de copie")
        XCTAssertEqual(served.photo, photo(Self.valid, thumbHash: nil))
    }

    /// Déposée et pas encore choisie comme fond, elle est servie par la fiche des messages, avec un `messageId` vide.
    func test_card_ofAFileNoMessageCarriesYet_isDeposited() throws {
        let served = try XCTUnwrap(piece(#"{"id":"a","messageId":"","fileUrl":"\#(Self.valid)","isEncrypted":false}"#))
        XCTAssertTrue(served.isDeposited)
    }

    /// Sans clé de pièce sur l'appareil, une pièce chiffrée ne se peint pas (#10706).
    func test_card_encryptedOrWithoutAnAddress_hasNothingToPaint() throws {
        XCTAssertNil(try piece(#"{"id":"a","fileUrl":"\#(Self.valid)","isEncrypted":true}"#))
        XCTAssertNil(try piece(#"{"id":"a","fileUrl":"","isEncrypted":false}"#))
        XCTAssertNil(try piece(#"{"id":"a"}"#))
    }

    // MARK: - Ce qui se peint sans attendre la passerelle

    private func firstPaint(known: ConversationBackgroundPhoto? = nil, remembered: ConversationBackgroundPhoto? = nil,
                            onDevice: Set<String> = []) -> ConversationBackgroundPhoto? {
        ConversationBackgroundPhoto.firstPaint(known: known, remembered: remembered, now: Self.now, isOnDevice: onDevice.contains)
    }

    func test_firstPaint_aCopyOnTheDevice_isPainted_evenAtAnExpiredAddress() {
        XCTAssertEqual(firstPaint(remembered: photo(Self.expired), onDevice: [Self.expired]), photo(Self.expired))
        XCTAssertEqual(firstPaint(known: photo(Self.valid), remembered: photo(Self.expired), onDevice: [Self.expired]), photo(Self.expired),
                       "la copie passe avant une adresse à télécharger")
    }

    func test_firstPaint_aThreadPiece_isPaintedWhileItsAddressHolds() {
        XCTAssertEqual(firstPaint(known: photo(Self.valid)), photo(Self.valid))
    }

    /// Une adresse échue sans copie serait refusée : elle ne se demande pas, l'empreinte tient la place.
    func test_firstPaint_anExpiredAddressWithoutACopy_isNeverRequested() {
        XCTAssertEqual(firstPaint(known: photo(Self.expired)), photo(""))
    }

    /// La copie d'un fichier déposé se demande avec sa fiche : charger avant elle ne garderait rien.
    func test_firstPaint_aRememberedAddressWithoutACopy_waitsForTheCard() {
        XCTAssertEqual(firstPaint(remembered: photo(Self.valid)), photo(""))
    }

    func test_firstPaint_nothingKnown_isNothing() {
        XCTAssertNil(firstPaint())
        XCTAssertNil(firstPaint(remembered: photo(Self.valid, thumbHash: nil)))
    }

    /// Une image ne se lit pas dans un fichier vidéo.
    func test_picture_ofAVideo_isItsThumbnail_neverItsFile() {
        let film = photo("film.mp4", thumbnail: "vignette.jpg")
        XCTAssertEqual(film.picture(isVideo: true), photo("vignette.jpg"))
        XCTAssertEqual(film.picture(isVideo: false), film)
        XCTAssertEqual(photo("film.mp4").picture(isVideo: true), photo(""), "sans vignette, l'empreinte seule")
    }

    // MARK: - L'image à l'écran

    func test_opening_asksOnce_thenOnlyForWhatIsMissing() {
        var picture = ConversationBackgroundPicture()
        XCTAssertTrue(picture.open(photo(Self.valid)))
        picture.served(photo(Self.valid))
        XCTAssertFalse(picture.open(photo(Self.valid)), "relue une fois : le réseau qui change ne la redemande pas")
        _ = picture.failed()
        XCTAssertTrue(picture.open(nil), "l'image n'est pas venue : le réseau de retour la redemande")
    }

    func test_whatIsOnScreen_isNotReplacedByTheServedAddress() {
        var picture = ConversationBackgroundPicture()
        _ = picture.open(photo(Self.expired))
        picture.served(photo(Self.valid))
        XCTAssertEqual(picture.photo, photo(Self.expired))
        XCTAssertEqual(picture.attempt, 0)
    }

    func test_aMissingPicture_isPaintedAtTheServedAddress() {
        var picture = ConversationBackgroundPicture()
        _ = picture.open(photo(""))
        picture.served(photo(Self.valid))
        XCTAssertEqual(picture.photo, photo(Self.valid))
    }

    /// La même adresse est resservie dans l'heure : l'image doit repartir quand même.
    func test_aFailedPicture_isLoadedAgain_evenAtTheSameAddress() {
        var picture = ConversationBackgroundPicture()
        _ = picture.open(photo(Self.valid))
        XCTAssertTrue(picture.failed())
        picture.served(photo(Self.valid))
        XCTAssertEqual(picture.photo, photo(Self.valid))
        XCTAssertEqual(picture.attempt, 1)
    }

    /// Une fiche qui répond et un fichier qui ne vient jamais ne se relancent pas l'un l'autre.
    func test_aFileThatNeverComes_isAskedAgainOnce_perOpening() {
        var picture = ConversationBackgroundPicture()
        _ = picture.open(photo(Self.valid))
        XCTAssertTrue(picture.failed())
        picture.served(photo(Self.valid))
        XCTAssertFalse(picture.failed())
        XCTAssertTrue(picture.open(nil))
        XCTAssertTrue(picture.failed())
    }

    func test_withoutAnAnswer_theCheckedRoute_isTheLastResort() {
        var picture = ConversationBackgroundPicture()
        _ = picture.open(photo(""))
        picture.unanswered(photo("/api/v1/attachments/a"))
        XCTAssertEqual(picture.photo, photo("/api/v1/attachments/a"))
        picture.unanswered(photo("/api/v1/attachments/b"))
        XCTAssertEqual(picture.photo, photo("/api/v1/attachments/a"))
    }

    // MARK: - Ce que l'appareil retient d'une réponse

    func test_refresh_keepsTheFreshAddress_forgetsAPieceThatIsGone_andWaitsOutAnOutage() async throws {
        let suite = "background-piece-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let memory = ConversationBackgroundPhotoMemory(defaults: defaults)
        let card = ConversationBackgroundPieceCard(attachment: .init(
            messageId: nil, fileUrl: Self.valid, thumbnailUrl: nil, thumbHash: "empreinte", fileSize: 12, isEncrypted: false
        ))

        let fresh = await ConversationBackgroundPieces.refresh(Self.attachmentId, isVideo: false, probe: .init { _ in card }, memory: memory)
        XCTAssertEqual(fresh, .fresh(ConversationBackgroundPiece(photo: photo(Self.valid), byteSize: 12, isDeposited: true)))
        XCTAssertEqual(memory.photo(for: Self.attachmentId), photo(Self.valid))

        let outage = await ConversationBackgroundPieces.refresh(
            Self.attachmentId, isVideo: false, probe: .init { _ in throw URLError(.notConnectedToInternet) }, memory: memory
        )
        XCTAssertEqual(outage, .unavailable)
        XCTAssertEqual(memory.photo(for: Self.attachmentId), photo(Self.valid))

        let gone = await ConversationBackgroundPieces.refresh(
            Self.attachmentId, isVideo: false, probe: .init { _ in throw APIError.serverError(404, nil) }, memory: memory
        )
        XCTAssertEqual(gone, .gone)
        XCTAssertNil(memory.photo(for: Self.attachmentId), "une pièce perdue ne se repeint pas de mémoire")
    }
}
