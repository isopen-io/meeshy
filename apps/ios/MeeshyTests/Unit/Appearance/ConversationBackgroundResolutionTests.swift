import Combine
import CoreGraphics
import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// #10631 — quel fond peindre : ce qui ne se lit pas retombe sur le fond signature du
/// type de la conversation (#24350), la photo se retrouve sans réseau, « Réduire la
/// transparence » force un voile ≥ 0,6.
@MainActor
final class ConversationBackgroundResolutionTests: XCTestCase {

    /// La résolution d'un direct, sauf mention : le type ne change que le repli.
    private func resolve(_ appearance: ConversationAppearance?, type: Conversation.ConversationType = .direct, isDark: Bool = false,
                         catalog: AppearanceCatalog = .shared,
                         served: any ServedAppearanceProviding = ServedAppearanceStore.shared) -> ConversationBackgroundResolution {
        ConversationBackgroundResolution.resolve(appearance, conversationType: type, isDark: isDark, catalog: catalog, served: served)
    }

    private func designKey(_ resolution: ConversationBackgroundResolution) -> String? {
        guard case .design(let design) = resolution else { return nil }
        return design.key
    }

    // MARK: Le fond signature de chaque type (#24350)

    func test_resolve_withoutAppearance_isTheSignatureOfTheType() {
        XCTAssertEqual(designKey(resolve(nil)), "signature-prisme")
        XCTAssertEqual(designKey(resolve(.default, isDark: true)), "signature-prisme")
    }

    func test_resolve_eachTypeGetsItsOwnSignature() {
        XCTAssertEqual(designKey(resolve(nil, type: .direct)), "signature-prisme")
        XCTAssertEqual(designKey(resolve(nil, type: .group)), "signature-bulles")
        XCTAssertEqual(designKey(resolve(nil, type: .public)), "signature-constellation")
        XCTAssertEqual(designKey(resolve(nil, type: .global)), "signature-routes")
        XCTAssertEqual(designKey(resolve(nil, type: .broadcast)), "signature-diffusion")
    }

    /// Un type que la table ne nomme pas se lit comme un direct (`defaultWallpaperFor`, `@meeshy/shared`).
    func test_resolve_aTypeTheTableDoesNotName_readsAsDirect() {
        XCTAssertEqual(designKey(resolve(nil, type: .community)), "signature-prisme")
        XCTAssertEqual(designKey(resolve(nil, type: .channel)), "signature-prisme")
        XCTAssertEqual(designKey(resolve(nil, type: .bot)), "signature-prisme")
    }

    /// Le dégradé Signature d'origine ne revient que si le catalogue n'a pas le fond du type.
    func test_resolve_withoutTheTypesDesignInTheCatalog_isTheLegacySignature() {
        XCTAssertEqual(resolve(nil, type: .group, catalog: .empty), .signature)
        XCTAssertEqual(ConversationBackgroundResolution.typeSignature(.broadcast, catalog: .empty), .signature)
    }

    func test_resolve_knownDesign_returnsTheBundledModel() {
        let appearance = ConversationAppearance(background: .design(pack: "heritages", design: "zellige"))
        XCTAssertEqual(designKey(resolve(appearance, type: .group)), "zellige", "un modèle du catalogue embarqué se résout sans réseau, et le choix gagne sur le type")
    }

    func test_resolve_unknownDesignOrPack_fallsBackToTheSignatureOfTheType() {
        XCTAssertEqual(designKey(resolve(ConversationAppearance(background: .design(pack: "heritages", design: "futur")), type: .group)), "signature-bulles")
        XCTAssertEqual(designKey(resolve(ConversationAppearance(background: .design(pack: "inconnu", design: "zellige")), type: .broadcast)), "signature-diffusion")
    }

    func test_resolve_chosenSolid_winsOverTheSignatureOfTheType() {
        XCTAssertEqual(resolve(ConversationAppearance(background: .solid(color: "indigo")), type: .group), .solid(hex: "#EEF0FF"))
    }

    func test_chosen_isNilWithoutAReadableChoice() {
        XCTAssertNil(ConversationBackgroundResolution.chosen(nil, isDark: false))
        XCTAssertNil(ConversationBackgroundResolution.chosen(.default, isDark: false))
        XCTAssertNil(ConversationBackgroundResolution.chosen(ConversationAppearance(background: .design(pack: "heritages", design: "futur")), isDark: false))
        XCTAssertNil(ConversationBackgroundResolution.chosen(ConversationAppearance(background: .solid(color: "fuchsia")), isDark: false))
        XCTAssertNotNil(ConversationBackgroundResolution.chosen(ConversationAppearance(background: .design(pack: "essentiels", design: "signature-bulles")), isDark: false),
                        "un fond signature CHOISI est un choix")
    }

    /// #16264 — un pack de fonds NON embarqué se peint depuis son contrat servi, déjà sur l'appareil.
    private final class MockServedAppearance: ServedAppearanceProviding, @unchecked Sendable {
        var contracts: [String: ServedAppearanceContract] = [:]
        var sources: [String: String] = [:]
        var changes: AnyPublisher<Void, Never> { Empty().eraseToAnyPublisher() }
        func contract(src: String) -> ServedAppearanceContract? { contracts[src] }
        func contractSource(domain: PackDomain, slug: String) -> String? { sources["\(domain.rawValue)/\(slug)"] }
        func load(src: String) async -> ServedAppearanceContract? { contracts[src] }
        func prepare(domain: PackDomain, installed: [ShopPack]) async {}
        func prepare(domain: PackDomain, slug: String) async -> ServedAppearanceContract? { nil }
    }

    func test_resolve_aServedDesign_paintsFromItsContract_andAnAbsentContractIsSignature() {
        let designs = AppearanceCatalog.shared.wallpaperPacks.first { $0.slug == "heritages" }?.designs ?? []
        let served = MockServedAppearance()
        let appearance = ConversationAppearance(background: .design(pack: "fonds-servis", design: "zellige"))
        XCTAssertEqual(designKey(resolve(appearance, served: served)), "signature-prisme", "en attendant le contrat, le fond signature du type")

        served.contracts["0123456789abcdef.json"] = .wallpaper(designs)
        served.sources["wallpaper/fonds-servis"] = "0123456789abcdef.json"
        XCTAssertEqual(designKey(resolve(appearance, served: served)), "zellige", "un modèle servi, sur l'appareil, se peint comme l'embarqué")
        XCTAssertTrue(ConversationBackgroundResolution.needsServedWallpaper(appearance, served: MockServedAppearance()))
        XCTAssertFalse(ConversationBackgroundResolution.needsServedWallpaper(appearance, served: served))
        XCTAssertFalse(ConversationBackgroundResolution.needsServedWallpaper(ConversationAppearance(background: .design(pack: "heritages", design: "zellige")),
                                                                             served: MockServedAppearance()), "l'embarqué ne se télécharge jamais")
    }

    func test_resolve_solid_followsTheColorScheme() {
        let appearance = ConversationAppearance(background: .solid(color: "indigo"))
        XCTAssertEqual(resolve(appearance), .solid(hex: "#EEF0FF"))
        XCTAssertEqual(resolve(appearance, isDark: true), .solid(hex: "#14152E"))
        XCTAssertEqual(designKey(resolve(ConversationAppearance(background: .solid(color: "fuchsia")))), "signature-prisme", "une couleur hors gamme se lit comme aucun choix")
    }

    func test_resolve_photo_keepsAttachmentVeilAndBlur() {
        let appearance = ConversationAppearance(background: .photo(attachmentId: "64b7f0c2a1b2c3d4e5f60718", veil: 0.4, blur: 6))
        XCTAssertEqual(resolve(appearance, type: .group), .photo(attachmentId: "64b7f0c2a1b2c3d4e5f60718", veil: 0.4, blur: 6))
    }

    func test_effectiveVeil_underReducedTransparency_isAtLeastSixTenths() {
        XCTAssertEqual(ConversationBackgroundResolution.effectiveVeil(0.2, reduceTransparency: true), 0.6)
        XCTAssertEqual(ConversationBackgroundResolution.effectiveVeil(0.7, reduceTransparency: true), 0.7)
        XCTAssertEqual(ConversationBackgroundResolution.effectiveVeil(0.2, reduceTransparency: false), 0.2)
    }

    func test_effectiveAccent_personalWins_otherwiseTheComputedOne() {
        let chosen = ConversationAppearance(accent: "corail")
        XCTAssertEqual(ConversationBackgroundResolution.effectiveAccentHex(chosen, computedHex: "#123456", isDark: false), "#E0604E")
        XCTAssertEqual(ConversationBackgroundResolution.effectiveAccentHex(chosen, computedHex: "#123456", isDark: true), "#F38B7B")
        XCTAssertEqual(ConversationBackgroundResolution.effectiveAccentHex(.default, computedHex: "#123456", isDark: false), "#123456")
        XCTAssertEqual(ConversationBackgroundResolution.effectiveAccentHex(nil, computedHex: "#123456", isDark: false), "#123456")
    }

    // MARK: Photo

    func test_photo_knownAttachmentWinsOverMemoryAndFallback() throws {
        let remembered = ConversationBackgroundPhoto(thumbnailUrl: "t-old", fullUrl: "f-old", thumbHash: nil)
        let attachment = MeeshyMessageAttachment.image()
        let photo = ConversationBackgroundPhoto.resolve(attachmentId: attachment.id, known: attachment, remembered: remembered, serverOrigin: "https://gate.test")
        XCTAssertEqual(photo.fullUrl, attachment.fileUrl)
    }

    /// #26656 — le fond du fil et ses deux aperçus demandaient la vignette ET l'original de plusieurs mégaoctets.
    func test_photo_asksTheServedFormThatCoversTheScreen_neverTheOriginal() {
        let variants = [640, 1080, 1920].map { MeeshyImageVariant(width: $0, height: $0, url: "https://cdn.test/\($0).webp", size: $0) }
        func photo(_ served: [MeeshyImageVariant]?, thumbHash: String?) -> ConversationBackgroundPhoto {
            ConversationBackgroundPhoto(MeeshyMessageAttachment(
                mimeType: "image/jpeg", fileUrl: "https://cdn.test/original.jpg", width: 4032, height: 3024,
                thumbnailUrl: "https://cdn.test/thumb.jpg", thumbHash: thumbHash, imageVariants: served
            ), isOnDevice: { _ in false })
        }

        XCTAssertEqual(photo(variants, thumbHash: "h"),
                       ConversationBackgroundPhoto(thumbnailUrl: nil, fullUrl: "https://cdn.test/1920.webp", thumbHash: "h"))
        XCTAssertEqual(photo(nil, thumbHash: nil),
                       ConversationBackgroundPhoto(thumbnailUrl: "https://cdn.test/thumb.jpg", fullUrl: "https://cdn.test/original.jpg", thumbHash: nil),
                       "une passerelle qui ne sert pas de variantes garde l'original sous sa vignette")
    }

    func test_photo_memoryBeatsTheDownloadRoute() {
        let remembered = ConversationBackgroundPhoto(thumbnailUrl: "t", fullUrl: "f", thumbHash: "h")
        XCTAssertEqual(ConversationBackgroundPhoto.resolve(attachmentId: "a1", known: nil, remembered: remembered, serverOrigin: "https://gate.test"), remembered)
    }

    func test_photo_unknownAttachment_usesTheDownloadRouteWhichChecksMembership() {
        let photo = ConversationBackgroundPhoto.resolve(attachmentId: "64b7f0c2a1b2c3d4e5f60718", known: nil, remembered: nil, serverOrigin: "https://gate.test")
        XCTAssertEqual(photo.fullUrl, "https://gate.test/api/v1/attachments/64b7f0c2a1b2c3d4e5f60718")
        XCTAssertNil(photo.thumbnailUrl)
    }

    func test_photoMemory_roundTrips_andIsBounded() throws {
        let suite = "appearance-memory-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let memory = ConversationBackgroundPhotoMemory(defaults: defaults)
        XCTAssertNil(memory.photo(for: "a0"))
        for index in 0..<30 {
            memory.remember(ConversationBackgroundPhoto(thumbnailUrl: nil, fullUrl: "f\(index)", thumbHash: nil), for: "a\(index)")
        }
        XCTAssertNil(memory.photo(for: "a0"), "la plus ancienne sort quand la mémoire est pleine")
        XCTAssertEqual(memory.photo(for: "a29")?.fullUrl, "f29")
    }

    // MARK: - La profondeur du fond sous le fil (#24363)

    /// Au repos (le bas du fil), le fond est à sa place.
    func test_depth_atTheBottomOfTheThread_doesNotMoveTheBackdrop() {
        XCTAssertEqual(AppearanceTileDrift.translation(travel: ThreadBackdropDepth.travel(distanceFromVisualBottom: 0), period: 520), 0)
    }

    /// Remonter l'historique fait DESCENDRE les messages : le fond descend avec eux, quatre fois moins
    /// vite — `-(course mod période)`, la boucle tombant sur la même image de la tuile.
    func test_depth_followsTheThreadAtAQuarterOfItsSpeed() {
        XCTAssertEqual(ThreadBackdropDepth.travel(distanceFromVisualBottom: 400), -100)
        XCTAssertEqual(AppearanceTileDrift.translation(travel: ThreadBackdropDepth.travel(distanceFromVisualBottom: 400), period: 460), -360, accuracy: 0.0001,
                       "-360 dans une tuile de 460 : la même image qu'une descente de 100")
    }

    func test_depth_loopsEveryFourTilePeriodsOfScroll() {
        let period: CGFloat = 520
        for distance in stride(from: 0.0, through: 6_000.0, by: 125.0) {
            let here = AppearanceTileDrift.translation(travel: ThreadBackdropDepth.travel(distanceFromVisualBottom: CGFloat(distance)), period: period)
            let loopLater = AppearanceTileDrift.translation(travel: ThreadBackdropDepth.travel(distanceFromVisualBottom: CGFloat(distance) + period * 4), period: period)
            XCTAssertEqual(here, loopLater, accuracy: 0.0001, "distance \(distance)")
        }
    }

    /// #25917 — la course du fil est celle de la TUILE (0,25, la dérive du contrat) ; une couche de
    /// profondeur la suit à SA dérive : à 0,125, la moitié du chemin de la tuile.
    func test_depth_aDepthLayerFollowsTheThreadAtItsOwnDrift() {
        XCTAssertEqual(ThreadBackdropDepth.factor, AppearanceTileDrift.tileRate)
        let tileTravel = ThreadBackdropDepth.travel(distanceFromVisualBottom: 400)
        let layerTravel = tileTravel * AppearanceTileDrift.relativeRate(ofDrift: 0.125)
        XCTAssertEqual(layerTravel, -50, accuracy: 0.0001, "400 points de fil, dérive 0,125 : 50 points de couche")
        XCTAssertEqual(tileTravel * AppearanceTileDrift.relativeRate(ofDrift: 0), 0, "une couche sans dérive reste fixe")
    }

    func test_depth_underReduceMotion_theBackdropStaysStill() {
        let source = AppearanceTileDriftSource()
        XCTAssertNil(ThreadBackdropDepth.drift(source, reduceMotion: true))
        XCTAssertTrue(ThreadBackdropDepth.drift(source, reduceMotion: false) === source)
        XCTAssertNil(ThreadBackdropDepth.drift(nil, reduceMotion: false))
    }

    /// Seule une tuile DROITE dérive : la scène, le dégradé, la couleur et la photo restent fixes.
    func test_depth_onlyAStraightTileHasAPeriod() throws {
        let prisme = try XCTUnwrap(designKey(resolve(nil)).flatMap { AppearanceCatalog.shared.wallpaper(pack: "essentiels", design: $0) })
        XCTAssertEqual(AppearanceTileDrift.period(of: prisme), 520)
        let aurore = try XCTUnwrap(AppearanceCatalog.shared.wallpaper(pack: "essentiels", design: "signature-aurore"))
        XCTAssertNil(AppearanceTileDrift.period(of: aurore))
        let horizon = try XCTUnwrap(AppearanceCatalog.shared.wallpaper(pack: "illustrations", design: "horizon"))
        XCTAssertNil(AppearanceTileDrift.period(of: horizon))
    }

    // MARK: - La couche Lottie du fond (#10638) : quand animer est une décision de l'app

    func test_animatesLottieLayer_followsTheConversationChoice_andStopsInLowPowerMode() {
        XCTAssertTrue(ConversationBackgroundResolution.animatesLottieLayer(ConversationAppearance(animate: true), lowPowerMode: false))
        XCTAssertTrue(ConversationBackgroundResolution.animatesLottieLayer(nil, lowPowerMode: false), "sans choix, le défaut anime")
        XCTAssertFalse(ConversationBackgroundResolution.animatesLottieLayer(ConversationAppearance(animate: false), lowPowerMode: false))
        XCTAssertFalse(ConversationBackgroundResolution.animatesLottieLayer(ConversationAppearance(animate: true), lowPowerMode: true))
    }
}
