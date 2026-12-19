import XCTest
import UIKit
import MeeshySDK
@testable import Meeshy

/// **Une prise en retouche ne se perd pas avec l'app** (OPUS-16) : copiée dans le
/// brouillon dès l'ouverture de la retouche, relue au relancement, effacée à
/// « Terminé » ou à l'abandon — sans fichier orphelin.
@MainActor
final class ComposerPendingTakeTests: XCTestCase {

    private var dossier: URL!
    private var store: ComposerPendingTakeStore!
    private let compte = ComposerAutosaveAccount(userId: "u1", serverOrigin: "https://staging.meeshy.me")!
    private let autre = ComposerAutosaveAccount(userId: "u2", serverOrigin: "https://staging.meeshy.me")!

    override func setUp() async throws {
        try await super.setUp()
        dossier = FileManager.default.temporaryDirectory
            .appendingPathComponent("pending-take-\(UUID().uuidString)", isDirectory: true)
        store = ComposerPendingTakeStore(root: dossier.appendingPathComponent("brouillon", isDirectory: true),
                                         restoreRoot: dossier.appendingPathComponent("session", isDirectory: true))
        try FileManager.default.createDirectory(at: dossier.appendingPathComponent("session", isDirectory: true),
                                                withIntermediateDirectories: true)
    }

    override func tearDown() async throws {
        store.waitForPendingWrites()
        try? FileManager.default.removeItem(at: dossier)
        try await super.tearDown()
    }

    // MARK: - Fixtures

    private static func jpeg(width: Int = 30, height: Int = 40) -> Data {
        let image = UIImage(cgImage: ComposerCapturePhaseTests.photo(width: width, height: height))
        return image.jpegData(compressionQuality: 0.9)!
    }

    private func video(_ contenu: String = "film") throws -> URL {
        let url = dossier.appendingPathComponent("prise-\(UUID().uuidString).MOV")
        try Data(contenu.utf8).write(to: url)
        return url
    }

    private var tiroir: URL {
        ComposerPendingTakeRule.directory(root: dossier.appendingPathComponent("brouillon", isDirectory: true),
                                          account: compte)
    }

    private func fichiersDuTiroir() -> [String] {
        ((try? FileManager.default.contentsOfDirectory(atPath: tiroir.path)) ?? []).sorted()
    }

    // MARK: - La loi

    func test_laRetoucheQuiSOuvre_gardeLaPrise() {
        XCTAssertEqual(ComposerPendingTakeRule.step(from: .capturing, to: .editing(.photo)), .keep(.photo))
        let url = URL(fileURLWithPath: "/tmp/a.mov")
        XCTAssertEqual(ComposerPendingTakeRule.step(from: .capturing, to: .editing(.video(url))), .keep(.video(url)))
    }

    func test_laRetoucheQuiSeFerme_effaceLaCopie() {
        XCTAssertEqual(ComposerPendingTakeRule.step(from: .editing(.photo), to: .capturing), .clear)
        XCTAssertEqual(ComposerPendingTakeRule.step(from: .editing(.video(URL(fileURLWithPath: "/tmp/a.mov"))),
                                                    to: .capturing), .clear)
    }

    func test_sansChangementDeRetouche_rienNeBouge() {
        XCTAssertEqual(ComposerPendingTakeRule.step(from: .capturing, to: .capturing), .none)
        XCTAssertEqual(ComposerPendingTakeRule.step(from: .editing(.photo), to: .editing(.photo)), .none)
    }

    func test_leNomDuFichier_estUnNom_etGardeLExtension() {
        let nomVideo = ComposerPendingTakeRule.fileName(for: .video(URL(fileURLWithPath: "/tmp/x/a.MOV")), id: "id")
        XCTAssertEqual(nomVideo, "Meeshy_id.mov")
        let nomPhoto = ComposerPendingTakeRule.fileName(for: .photo(Self.jpeg()), id: "id")
        XCTAssertEqual(nomPhoto, "Meeshy_id.jpg", "l'extension se lit dans les octets")
        XCTAssertFalse(nomPhoto.contains("/"))
    }

    // MARK: - Le cycle de vie du fichier

    func test_unePhotoGardee_seRelitOctetPourOctet() {
        let octets = Self.jpeg()
        store.keep(.photo(octets), account: compte)
        XCTAssertEqual(store.restore(account: compte), .photo(octets))
        XCTAssertEqual(fichiersDuTiroir().count, 2, "la prise et son manifeste, rien d'autre")
    }

    func test_leManifeste_designeUnNomDeFichier_jamaisUneURLDeTmp() throws {
        store.keep(.video(try video()), account: compte)
        store.waitForPendingWrites()
        let json = try Data(contentsOf: tiroir.appendingPathComponent(ComposerPendingTakeRule.manifestName))
        let manifeste = try MeeshyCoders.decoder(.persistence).decode(ComposerPendingTakeManifest.self, from: json)
        XCTAssertEqual(manifeste.kind, ComposerPendingTakeRule.videoKind)
        XCTAssertFalse(manifeste.file.contains("/"))
        XCTAssertTrue(FileManager.default.fileExists(atPath: tiroir.appendingPathComponent(manifeste.file).path))
    }

    func test_uneVideoGardee_survitAuFichierTemporaireEfface() throws {
        let source = try video("la prise")
        store.keep(.video(source), account: compte)
        store.waitForPendingWrites()
        try FileManager.default.removeItem(at: source)
        guard case .video(let copie)? = store.restore(account: compte) else { return XCTFail("aucune vidéo relue") }
        XCTAssertNotEqual(copie, source)
        XCTAssertEqual(try Data(contentsOf: copie), Data("la prise".utf8))
    }

    func test_laCopieRelue_peutPartirSansToucherLaGardee() throws {
        store.keep(.video(try video("une")), account: compte)
        guard case .video(let copie)? = store.restore(account: compte) else { return XCTFail("aucune vidéo relue") }
        try FileManager.default.removeItem(at: copie)
        guard case .video(let encore)? = store.restore(account: compte) else {
            return XCTFail("la retouche rouverte a effacé la prise gardée")
        }
        XCTAssertEqual(try Data(contentsOf: encore), Data("une".utf8))
    }

    func test_uneSecondePrise_remplaceLaPremiere_sansOrphelin() throws {
        store.keep(.video(try video("première")), account: compte)
        store.keep(.photo(Self.jpeg()), account: compte)
        store.waitForPendingWrites()
        XCTAssertEqual(fichiersDuTiroir().count, 2, "un seul fichier de prise : \(fichiersDuTiroir())")
        guard case .photo? = store.restore(account: compte) else { return XCTFail("la dernière prise gagne") }
    }

    func test_effacer_neLaisseAucunFichier() throws {
        store.keep(.video(try video()), account: compte)
        store.clear(account: compte)
        store.waitForPendingWrites()
        XCTAssertNil(store.restore(account: compte))
        XCTAssertFalse(FileManager.default.fileExists(atPath: tiroir.path), "aucun fichier orphelin")
    }

    func test_unePriseNestRelueQueSousSonCompte() {
        store.keep(.photo(Self.jpeg()), account: compte)
        XCTAssertNil(store.restore(account: autre))
        XCTAssertNotNil(store.restore(account: compte))
    }

    func test_unManifesteSansFichier_neRelitRien() throws {
        store.keep(.photo(Self.jpeg()), account: compte)
        store.waitForPendingWrites()
        for nom in fichiersDuTiroir() where nom != ComposerPendingTakeRule.manifestName {
            try FileManager.default.removeItem(at: tiroir.appendingPathComponent(nom))
        }
        XCTAssertNil(store.restore(account: compte))
    }

    // MARK: - Le guet de la session

    private func sessionGuettee(compte: ComposerAutosaveAccount?) -> ComposerCaptureSession {
        let session = ComposerCaptureSession(stage: .armed)
        ComposerPendingTakeWatch.attach(to: session, store: store, account: { compte })
        return session
    }

    func test_laPhotoEnRetouche_estGardeeDesSonArrivee() {
        let session = sessionGuettee(compte: compte)
        let octets = Self.jpeg()
        session.beginEditing(photo: UIImage(data: octets)!, data: octets)
        XCTAssertEqual(store.restore(account: compte), .photo(octets),
                       "une app tuée maintenant retrouve la prise au relancement")
    }

    func test_abandonnerLaRetouche_effaceLaCopie() {
        let session = sessionGuettee(compte: compte)
        let octets = Self.jpeg()
        session.beginEditing(photo: UIImage(data: octets)!, data: octets)
        session.cancelEditing()
        store.waitForPendingWrites()
        XCTAssertNil(store.restore(account: compte))
        XCTAssertFalse(FileManager.default.fileExists(atPath: tiroir.path))
    }

    func test_laRetoucheRemise_effaceLaCopie() {
        let session = sessionGuettee(compte: compte)
        let octets = Self.jpeg()
        session.beginEditing(photo: UIImage(data: octets)!, data: octets)
        // « Terminé » quitte l'édition PUIS remet (`deliverEdited`) ; le viseur se range ensuite.
        session.leaveEditing()
        session.finishCapture()
        store.waitForPendingWrites()
        XCTAssertNil(store.restore(account: compte))
    }

    func test_leViseurFermeEnRetouche_effaceLaCopie() {
        let session = sessionGuettee(compte: compte)
        let octets = Self.jpeg()
        session.beginEditing(photo: UIImage(data: octets)!, data: octets)
        session.disarm()
        store.waitForPendingWrites()
        XCTAssertNil(store.restore(account: compte))
    }

    func test_laVideoEnRetouche_estGardee() async throws {
        let lecteur = MockComposerLoopPlayer(duration: 3)
        let session = ComposerCaptureSession(stage: .armed, loopPlayerFactory: { _ in lecteur })
        ComposerPendingTakeWatch.attach(to: session, store: store, account: { [compte] in compte })
        let source = try video("vidéo")
        await session.beginEditing(video: source)
        guard case .video(let copie)? = store.restore(account: compte) else { return XCTFail("vidéo non gardée") }
        XCTAssertEqual(try Data(contentsOf: copie), Data("vidéo".utf8))
    }

    func test_sansCompte_rienNestEcrit() {
        let session = sessionGuettee(compte: nil)
        let octets = Self.jpeg()
        session.beginEditing(photo: UIImage(data: octets)!, data: octets)
        store.waitForPendingWrites()
        XCTAssertFalse(FileManager.default.fileExists(atPath: tiroir.path))
    }

    // MARK: - La réouverture

    func test_laPriseGardee_rouvreLaRetouche_avecSesOctets() async {
        let session = ComposerCaptureSession(stage: .armed)
        let octets = Self.jpeg()
        let ouverte = await ComposerPendingTakeResume.open(.photo(octets), in: session, store: store, account: compte)
        XCTAssertTrue(ouverte)
        XCTAssertEqual(session.phase, .editing(.photo))
        XCTAssertEqual(session.editPhotoData, octets, "l'EXIF de la prise suit le rendu final")
    }

    func test_unePriseIllisible_quitteLeBrouillon() async {
        store.keep(.photo(Data("pas une image".utf8)), account: compte)
        store.waitForPendingWrites()
        let session = ComposerCaptureSession(stage: .armed)
        let ouverte = await ComposerPendingTakeResume.open(.photo(Data("pas une image".utf8)), in: session,
                                                           store: store, account: compte)
        XCTAssertFalse(ouverte)
        store.waitForPendingWrites()
        XCTAssertNil(store.restore(account: compte), "elle ne reviendrait qu'à chaque lancement")
    }

    // MARK: - Le câblage

    func test_lesViseursDeLaCamera_guettentLeurSession_etLeCoverRouvreLaPrise() throws {
        let chaud = try ComposerCaptureTakesTests.code("Meeshy/Features/Main/Components/CameraWarmKeeper.swift")
        XCTAssertTrue(chaud.contains("ComposerPendingTakeWatch.attach(to: session)"),
                      "le viseur plein écran et la scène du composer gardent leur prise")
        let cover = try ComposerCaptureTakesTests.code("Meeshy/Features/Stories/Views/StoryTrayActions.swift")
        XCTAssertTrue(cover.contains("ComposerPendingTakeStore.shared.restore(account: compte)"))
        XCTAssertTrue(cover.contains("ComposerPendingTakeCover(take: reprise)"))
        let piece = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ConversationPieceRetouch.swift")
        XCTAssertFalse(piece.contains("ComposerPendingTakeWatch"),
                       "une pièce déjà au message n'est pas une prise : rien à garder")
    }
}
