import XCTest
@testable import Meeshy
import MeeshySDK

/// **Les images et vidéos reçues s'enregistrent seules, une seule fois, dans
/// l'album Meeshy** (#8307, directive porteur 2026-09-27) — jamais un média
/// éphémère, flamme-œil, flouté, à vue unique ou chiffré ; interrupteur dans
/// Réglages › Médias, actif par défaut.
@MainActor
final class ReceivedMediaAutoSaverTests: XCTestCase {

    /// #9685 — l'image reçue part PAR FICHIER : ni relue en octets, ni décodée.
    func test_albumWriter_savesTheImageByFile_neverReadsItsBytes() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Services/ReceivedMediaAutoSaver.swift")
        let code = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
        XCTAssertTrue(code.contains("PhotoLibraryManager.shared.addImageFile(at: file"))
        XCTAssertFalse(code.contains("Data(contentsOf: file)"))
    }

    // MARK: - Fabriques

    private func photo(_ id: String = "p1", isBlurred: Bool = false, isViewOnce: Bool = false) -> MessageAttachment {
        MessageAttachment(id: id, messageId: "m1", fileName: "p.jpg", mimeType: "image/jpeg",
                          fileUrl: "https://staging.meeshy.me/\(id).jpg", isViewOnce: isViewOnce, isBlurred: isBlurred)
    }

    private func video(_ id: String = "v1") -> MessageAttachment {
        MessageAttachment(id: id, messageId: "m1", fileName: "v.mp4", mimeType: "video/mp4",
                          fileUrl: "https://staging.meeshy.me/\(id).mp4")
    }

    private func audio() -> MessageAttachment {
        MessageAttachment(id: "a1", messageId: "m1", fileName: "a.m4a", mimeType: "audio/mp4",
                          fileUrl: "https://staging.meeshy.me/a.m4a")
    }

    private func message(_ attachments: [MessageAttachment], isMe: Bool = false,
                         flags: MessageEffectFlags = []) -> Message {
        var message = Message(id: "m1", conversationId: "c1", senderId: isMe ? "me" : "autre",
                              content: "", attachments: attachments, isMe: isMe)
        message.effects.flags = flags
        return message
    }

    private func makeSUT(enabled: Bool = true, active: Bool = true, allowed: Bool = true,
                         outcome: ReceivedMediaSaveOutcome = .saved)
        -> (sut: ReceivedMediaAutoSaver, writer: SpyAlbumWriter, registry: AutoSavedAttachmentRegistry) {
        let writer = SpyAlbumWriter(outcome: outcome)
        let registry = AutoSavedAttachmentRegistry(defaults: UserDefaults(suiteName: "autosave-\(UUID().uuidString)")!)
        let sut = ReceivedMediaAutoSaver(isActive: active,
                                         setting: StubAutoSaveSetting(isEnabled: enabled),
                                         registry: registry, writer: writer,
                                         downloadAllowed: { _ in allowed },
                                         installation: FixedInstallationDate(.distantPast))
        return (sut, writer, registry)
    }

    private func settle() async {
        for _ in 0..<5 { await Task.yield(); try? await Task.sleep(nanoseconds: 10_000_000) }
    }

    // MARK: - La règle

    func test_policy_imageEtVidéoReçues_sontÉligibles_pasLAudio() {
        let eligible = ReceivedMediaAutoSavePolicy.eligibleMedia(in: message([photo(), video(), audio()]))
        XCTAssertEqual(eligible.map(\.id), ["p1", "v1"])
    }

    func test_policy_monPropreMessage_nEstJamaisEnregistré() {
        XCTAssertTrue(ReceivedMediaAutoSavePolicy.eligibleMedia(in: message([photo()], isMe: true)).isEmpty)
    }

    func test_policy_messageProtégé_nEstJamaisEnregistré() {
        for flags: MessageEffectFlags in [.blurred, .viewOnce, .ephemeral, [.ephemeral, .ephemeralAfterRead]] {
            XCTAssertTrue(ReceivedMediaAutoSavePolicy.eligibleMedia(in: message([photo()], flags: flags)).isEmpty,
                          "flags \(flags.rawValue)")
        }
    }

    /// La loi de sortie lit le message ET ses pièces, la plus restrictive gagne
    /// (#9573) : une pièce floutée ou à vue unique protège le message entier,
    /// sa voisine nette comprise.
    func test_policy_pièceProtégée_protègeToutLeMessage() {
        for protégée in [photo("flou", isBlurred: true), photo("unique", isViewOnce: true)] {
            let eligible = ReceivedMediaAutoSavePolicy.eligibleMedia(in: message([protégée, photo("net")]))
            XCTAssertTrue(eligible.isEmpty, "\(protégée.id) : rien du message ne rejoint l'album")
        }
    }

    func test_policy_flammeÀDurée_nEstJamaisEnregistrée() {
        var flamme = message([photo()], flags: .ephemeral)
        flamme.effects.ephemeralDuration = 300
        XCTAssertTrue(ReceivedMediaAutoSavePolicy.eligibleMedia(in: flamme).isEmpty)
    }

    // MARK: - L'orchestrateur

    func test_consider_enregistreUneSeuleFoisParPièce() async {
        let (sut, writer, _) = makeSUT()

        sut.consider([message([photo()])])
        sut.consider([message([photo()])])
        await settle()

        XCTAssertEqual(writer.savedIds, ["p1"], "le socket et l'ouverture revoient la même pièce : un seul enregistrement")
    }

    func test_consider_interrupteurCoupé_nEnregistreRien() async {
        let (sut, writer, _) = makeSUT(enabled: false)
        sut.consider([message([photo()])])
        await settle()
        XCTAssertTrue(writer.savedIds.isEmpty)
    }

    func test_consider_horsSession_nEnregistreRien() async {
        let (sut, writer, _) = makeSUT(active: false)
        sut.consider([message([photo()])])
        await settle()
        XCTAssertTrue(writer.savedIds.isEmpty)
    }

    func test_consider_échecPassager_rendLaPièce_quiRepartiraÀLaProchaineRéception() async {
        let (sut, writer, registry) = makeSUT(outcome: .failed)
        sut.consider([message([photo()])])
        await settle()
        XCTAssertTrue(registry.claim("p1"), "la pièce a été rendue au registre")
        XCTAssertEqual(writer.savedIds, ["p1"])
    }

    func test_consider_accèsRefusé_gardeLaPièce_aucuneBoucleDeDemande() async {
        let (sut, writer, _) = makeSUT(outcome: .denied)
        sut.consider([message([photo()])])
        await settle()
        sut.consider([message([photo()])])
        await settle()
        XCTAssertEqual(writer.savedIds, ["p1"], "un refus ne se redemande pas à chaque réception")
    }

    func test_consider_réseauInterdit_attendSansRéserver() async {
        let (sut, writer, registry) = makeSUT(allowed: false)
        sut.consider([message([video()])])
        await settle()
        XCTAssertTrue(writer.savedIds.isEmpty)
        XCTAssertTrue(registry.claim("v1"), "la vidéo n'est pas réservée : elle partira quand le réseau le permettra")
    }

    // MARK: - Le réglage (#14640) : la préférence serveur, coupée par défaut

    func test_userSetting_parDéfaut_estCoupé() {
        let sut = ReceivedMediaAutoSaveUserSetting(privacy: { .defaults })
        XCTAssertFalse(sut.isEnabled, "rien ne rejoint Photos tant que l'utilisateur ne l'a pas voulu")
    }

    func test_userSetting_suitLaPréférenceServeur() {
        var privacy = PrivacyPreferences.defaults
        let sut = ReceivedMediaAutoSaveUserSetting(privacy: { privacy })
        privacy.saveMediaToGallery = true
        XCTAssertTrue(sut.isEnabled)
        privacy.saveMediaToGallery = false
        XCTAssertFalse(sut.isEnabled)
    }

    func test_consider_réglageServeurParDéfaut_nEnregistreRien() async {
        let writer = SpyAlbumWriter(outcome: .saved)
        let sut = ReceivedMediaAutoSaver(isActive: true,
                                         setting: ReceivedMediaAutoSaveUserSetting(privacy: { .defaults }),
                                         registry: AutoSavedAttachmentRegistry(defaults: UserDefaults(suiteName: "autosave-\(UUID().uuidString)")!),
                                         writer: writer, downloadAllowed: { _ in true },
                                         installation: FixedInstallationDate(.distantPast))
        sut.consider([message([photo(), video()])])
        await settle()
        XCTAssertTrue(writer.savedIds.isEmpty)
    }

    // MARK: - La clé locale d'avant (#14640) : migrée une fois

    private func legacyDefaults(_ value: Bool?) -> UserDefaults {
        let defaults = UserDefaults(suiteName: "autosave-legacy-\(UUID().uuidString)")!
        if let value { defaults.set(value, forKey: ReceivedMediaAutoSaveLegacyMigration.key) }
        return defaults
    }

    func test_migration_activéeExplicitement_pousseVraiAuServeur_uneSeuleFois() async {
        let defaults = legacyDefaults(true)
        let sync = SpyGalleryPreferenceSync(refreshes: true)

        await ReceivedMediaAutoSaveLegacyMigration.run(defaults: defaults, sync: sync)
        await ReceivedMediaAutoSaveLegacyMigration.run(defaults: defaults, sync: sync)

        XCTAssertEqual(sync.enables, 1)
        XCTAssertNil(defaults.object(forKey: ReceivedMediaAutoSaveLegacyMigration.key))
    }

    func test_migration_coupéeExplicitement_nePousseRien_etOublieLaClé() async {
        let defaults = legacyDefaults(false)
        let sync = SpyGalleryPreferenceSync(refreshes: true)

        await ReceivedMediaAutoSaveLegacyMigration.run(defaults: defaults, sync: sync)

        XCTAssertEqual(sync.enables, 0)
        XCTAssertNil(defaults.object(forKey: ReceivedMediaAutoSaveLegacyMigration.key))
    }

    /// L'ancien défaut (vrai) n'était jamais écrit : une clé absente n'est pas un choix.
    func test_migration_cléAbsente_nePousseRien_niNeRelitLeServeur() async {
        let sync = SpyGalleryPreferenceSync(refreshes: true)

        await ReceivedMediaAutoSaveLegacyMigration.run(defaults: legacyDefaults(nil), sync: sync)

        XCTAssertEqual(sync.enables, 0)
        XCTAssertEqual(sync.refreshCount, 0)
    }

    /// La catégorie part ENTIÈRE au serveur : sans relecture fraîche, des valeurs
    /// locales périmées écraseraient ses voisines. La clé attend la session suivante.
    func test_migration_serveurInjoignable_gardeLaCléPourPlusTard() async {
        let defaults = legacyDefaults(true)
        let sync = SpyGalleryPreferenceSync(refreshes: false)

        await ReceivedMediaAutoSaveLegacyMigration.run(defaults: defaults, sync: sync)

        XCTAssertEqual(sync.enables, 0)
        XCTAssertEqual(defaults.object(forKey: ReceivedMediaAutoSaveLegacyMigration.key) as? Bool, true)
    }

    /// Réglages › Médias et Réglages › Confidentialité lisent et écrivent la MÊME préférence.
    func test_réglagesMédias_lisentLaPréférenceServeur_plusLaCléLocale() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Settings/Views/MediaDownloadSettingsView.swift")
        let code = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
        XCTAssertFalse(code.contains("@AppStorage(ReceivedMediaAutoSaveLegacyMigration.key)"))
        XCTAssertTrue(code.contains("preferences.privacy.saveMediaToGallery"))
        XCTAssertTrue(code.contains("$0.saveMediaToGallery ="))
    }

    // MARK: - #25142 — coupé par défaut, réglé par type (photo / vidéo)

    func test_types_parDéfaut_rienNEstEnregistré() {
        XCTAssertEqual(GallerySaveLaw.autoSaveTypes(master: false, photos: nil, videos: nil), .off)
        XCTAssertFalse(GalleryAutoSaveTypes.off.savesAny)
    }

    func test_types_préférenceServeurCoupée_lEmporteSurUnChoixLocal() {
        XCTAssertEqual(GallerySaveLaw.autoSaveTypes(master: false, photos: true, videos: true), .off)
    }

    func test_types_préférenceServeurSeule_vautPhotosEtVidéos() {
        XCTAssertEqual(GallerySaveLaw.autoSaveTypes(master: true, photos: nil, videos: nil), .all,
                       "un compte qui avait l'interrupteur unique garde les deux")
    }

    func test_types_chaqueTypeASonInterrupteur() {
        XCTAssertEqual(GallerySaveLaw.autoSaveTypes(master: true, photos: true, videos: false),
                       GalleryAutoSaveTypes(photos: true, videos: false))
        XCTAssertEqual(GallerySaveLaw.autoSaveTypes(master: true, photos: false, videos: true),
                       GalleryAutoSaveTypes(photos: false, videos: true))
    }

    func test_types_laLoiTrieParType() {
        let photosOnly = GalleryAutoSaveTypes(photos: true, videos: false)

        XCTAssertTrue(GallerySaveLaw.autoSaves(isVideo: false, types: photosOnly))
        XCTAssertFalse(GallerySaveLaw.autoSaves(isVideo: true, types: photosOnly))
        XCTAssertFalse(GallerySaveLaw.autoSaves(isVideo: false, types: .off))
    }

    private func typedSUT(_ types: GalleryAutoSaveTypes) -> (ReceivedMediaAutoSaver, SpyAlbumWriter) {
        let writer = SpyAlbumWriter(outcome: .saved)
        let sut = ReceivedMediaAutoSaver(isActive: true,
                                         setting: StubTypedAutoSaveSetting(types: types),
                                         registry: AutoSavedAttachmentRegistry(defaults: UserDefaults(suiteName: "autosave-\(UUID().uuidString)")!),
                                         writer: writer, downloadAllowed: { _ in true },
                                         installation: FixedInstallationDate(.distantPast))
        return (sut, writer)
    }

    func test_consider_photosSeules_laVidéoNEstPasEnregistrée_niRéservée() async {
        let (sut, writer) = typedSUT(GalleryAutoSaveTypes(photos: true, videos: false))

        sut.consider([message([photo(), video()])])
        await settle()

        XCTAssertEqual(writer.savedIds, ["p1"])
    }

    func test_consider_vidéosSeules_laPhotoNEstPasEnregistrée() async {
        let (sut, writer) = typedSUT(GalleryAutoSaveTypes(photos: false, videos: true))

        sut.consider([message([photo(), video()])])
        await settle()

        XCTAssertEqual(writer.savedIds, ["v1"])
    }

    func test_consider_typeRallumé_laPièceÉcartéeRepartÀLaProchaineRéception() async {
        let setting = StubTypedAutoSaveSetting(types: GalleryAutoSaveTypes(photos: true, videos: false))
        let writer = SpyAlbumWriter(outcome: .saved)
        let sut = ReceivedMediaAutoSaver(isActive: true, setting: setting,
                                         registry: AutoSavedAttachmentRegistry(defaults: UserDefaults(suiteName: "autosave-\(UUID().uuidString)")!),
                                         writer: writer, downloadAllowed: { _ in true },
                                         installation: FixedInstallationDate(.distantPast))
        sut.consider([message([video()])])
        await settle()

        setting.types = .all
        sut.consider([message([video()])])
        await settle()

        XCTAssertEqual(writer.savedIds, ["v1"], "écartée par le réglage, la vidéo n'avait pas été réservée")
    }

    func test_userSetting_litLeChoixParType_sousLaPréférenceServeur() {
        let defaults = UserDefaults(suiteName: "autosave-types-\(UUID().uuidString)")!
        var privacy = PrivacyPreferences.defaults
        let sut = ReceivedMediaAutoSaveUserSetting(privacy: { privacy }, defaults: defaults)
        XCTAssertEqual(sut.types, .off)

        privacy.saveMediaToGallery = true
        XCTAssertEqual(sut.types, .all)

        defaults.set(false, forKey: GalleryAutoSaveChoice.videosKey)
        XCTAssertEqual(sut.types, GalleryAutoSaveTypes(photos: true, videos: false))

        privacy.saveMediaToGallery = false
        XCTAssertEqual(sut.types, .off)
    }

    func test_réglagesMédias_portentUnInterrupteurParType() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Settings/Views/MediaDownloadSettingsView.swift")
        let code = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))

        XCTAssertTrue(code.contains("\"settings.media.autosave.photos\""))
        XCTAssertTrue(code.contains("\"settings.media.autosave.videos\""))
        XCTAssertTrue(code.contains("GallerySaveLaw.autoSaveTypes("))
    }

    func test_catalogue_lesChaînesDeLaGalerieExistentDansLesSeptLangues() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Localizable.xcstrings")
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let strings = try XCTUnwrap(root["strings"] as? [String: Any])
        let keys = ["media.save.alreadyInPhone.title", "media.save.alreadyInPhone.message",
                    "media.save.alreadyInPhone.viewInPhotos", "media.save.alreadyInPhone.saveCopy",
                    "media.tile.inPhone.a11y", "settings.media.autosave.photos", "settings.media.autosave.videos"]

        for key in keys {
            let entry = try XCTUnwrap(strings[key] as? [String: Any], key)
            let localizations = try XCTUnwrap(entry["localizations"] as? [String: Any], key)
            XCTAssertEqual(Set(localizations.keys), ["ar", "de", "en", "es", "fr", "it", "pt-BR"], key)
        }
        let title = try XCTUnwrap(((strings["media.save.alreadyInPhone.title"] as? [String: Any])?["localizations"]
            as? [String: [String: [String: String]]])?["fr"]?["stringUnit"]?["value"])
        XCTAssertEqual(title, "Déjà dans votre téléphone")
    }
}

@MainActor
private final class SpyGalleryPreferenceSync: GallerySavePreferenceSyncing {
    let refreshes: Bool
    private(set) var enables = 0
    private(set) var refreshCount = 0
    init(refreshes: Bool) { self.refreshes = refreshes }
    func refreshFromServer() async -> Bool { refreshCount += 1; return refreshes }
    func enableSaveToGallery() { enables += 1 }
}

private final class StubAutoSaveSetting: ReceivedMediaAutoSaveSetting {
    let isEnabled: Bool
    init(isEnabled: Bool) { self.isEnabled = isEnabled }
}

private final class SpyAlbumWriter: ReceivedMediaAlbumWriting, @unchecked Sendable {
    private let outcome: ReceivedMediaSaveOutcome
    private let recorder = Recorder()

    init(outcome: ReceivedMediaSaveOutcome) { self.outcome = outcome }

    var savedIds: [String] { recorder.ids }

    func save(_ attachment: MessageAttachment) async -> ReceivedMediaSaveOutcome {
        recorder.append(attachment.id)
        return outcome
    }

    private final class Recorder: @unchecked Sendable {
        private let lock = NSLock()
        private var stored: [String] = []
        var ids: [String] { lock.withLock { stored } }
        func append(_ id: String) { lock.withLock { stored.append(id) } }
    }
}

@MainActor
private final class StubTypedAutoSaveSetting: ReceivedMediaAutoSaveSetting {
    var types: GalleryAutoSaveTypes
    var isEnabled: Bool { types.savesAny }
    init(types: GalleryAutoSaveTypes) { self.types = types }
}
