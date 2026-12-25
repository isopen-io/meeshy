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
    private func resolve(_ appearance: ConversationAppearance?, shared: SharedConversationBackground? = nil,
                         type: Conversation.ConversationType = .direct, isDark: Bool = false,
                         catalog: AppearanceCatalog = .shared,
                         served: any ServedAppearanceProviding = ServedAppearanceStore.shared) -> ConversationBackgroundResolution {
        ConversationBackgroundResolution.resolve(appearance, shared: shared, conversationType: type, isDark: isDark, catalog: catalog, served: served)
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
        XCTAssertNil(ConversationBackgroundResolution.chosen(nil, shared: nil, isDark: false))
        XCTAssertNil(ConversationBackgroundResolution.chosen(.default, shared: nil, isDark: false))
        XCTAssertNil(ConversationBackgroundResolution.chosen(ConversationAppearance(background: .design(pack: "heritages", design: "futur")), shared: nil, isDark: false))
        XCTAssertNil(ConversationBackgroundResolution.chosen(ConversationAppearance(background: .solid(color: "fuchsia")), shared: nil, isDark: false))
        XCTAssertNotNil(ConversationBackgroundResolution.chosen(ConversationAppearance(background: .design(pack: "essentiels", design: "signature-bulles")), shared: nil, isDark: false),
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
        XCTAssertTrue(ConversationBackgroundResolution.needsServedWallpaper(appearance, shared: nil, served: MockServedAppearance()))
        XCTAssertFalse(ConversationBackgroundResolution.needsServedWallpaper(appearance, shared: nil, served: served))
        XCTAssertFalse(ConversationBackgroundResolution.needsServedWallpaper(ConversationAppearance(background: .design(pack: "heritages", design: "zellige")),
                                                                             shared: nil, served: MockServedAppearance()), "l'embarqué ne se télécharge jamais")
        XCTAssertTrue(ConversationBackgroundResolution.needsServedWallpaper(nil, shared: SharedConversationBackground(.design(pack: "fonds-servis", design: "zellige")),
                                                                            served: MockServedAppearance()), "le fond de tous se charge comme le mien")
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

    // MARK: Le fond de tous (#26356)

    private let sharedSable = SharedConversationBackground(.solid(color: "sable"))

    func test_resolve_withoutAChoiceOfMine_paintsTheBackgroundOfEveryone() {
        let sable = resolve(ConversationAppearance(background: .solid(color: "sable")))
        XCTAssertEqual(resolve(nil, shared: sharedSable, type: .group), sable)
        XCTAssertEqual(resolve(ConversationAppearance(accent: "corail"), shared: sharedSable, type: .group), sable, "un accent choisi n'est pas un fond choisi")
        XCTAssertNotNil(ConversationBackgroundResolution.chosen(nil, shared: sharedSable, isDark: false), "un fond commun est un fond choisi")
    }

    func test_resolve_myChoice_winsOverTheBackgroundOfEveryone() {
        XCTAssertEqual(resolve(ConversationAppearance(background: .solid(color: "indigo")), shared: sharedSable), .solid(hex: "#EEF0FF"))
    }

    /// La Signature choisie par-dessus un fond commun est un MODÈLE : `.signature` veut dire « rien de choisi ».
    func test_resolve_theSignatureIChose_hidesTheBackgroundOfEveryone() {
        let explicit = ConversationBackground.explicitSignature(forConversationType: Conversation.ConversationType.group.rawValue)
        XCTAssertEqual(designKey(resolve(ConversationAppearance(background: explicit), shared: sharedSable, type: .group)), "signature-bulles")
    }

    func test_resolve_aBackgroundOfEveryoneThatDoesNotRead_isTheSignatureOfTheType() {
        XCTAssertEqual(designKey(resolve(nil, shared: SharedConversationBackground(.design(pack: "inconnu", design: "zellige")), type: .group)), "signature-bulles")
    }

    /// Loi 6 de la planche : « Commun » d'abord, et seulement s'il y a un fond commun.
    func test_baseTiles_everyoneComesFirst_onlyWhenThereIsSuchABackground() {
        XCTAssertEqual(ConversationBackgroundBaseTile.offered(shared: nil), [.signature])
        XCTAssertEqual(ConversationBackgroundBaseTile.offered(shared: sharedSable), [.shared, .signature])
    }

    func test_baseTiles_everyoneFollowsTheSharedBackground_signatureHidesIt() {
        let sable = resolve(nil, shared: sharedSable, type: .group)
        let everyone = ConversationBackgroundBaseTile.shared.background(shared: sharedSable, conversationType: .group)
        XCTAssertEqual(resolve(ConversationAppearance(background: everyone), shared: sharedSable, type: .group), sable)

        let mine = ConversationBackgroundBaseTile.signature.background(shared: sharedSable, conversationType: .group)
        XCTAssertEqual(designKey(resolve(ConversationAppearance(background: mine), shared: sharedSable, type: .group)), "signature-bulles")
        XCTAssertNotEqual(everyone, mine, "une seule des deux tuiles est cochée")
    }

    /// Sans fond commun, « Signature » reste « rien de choisi » : le fond suit celui qu'on posera pour tous.
    func test_baseTiles_withoutABackgroundOfEveryone_signatureIsNoChoice() {
        XCTAssertEqual(ConversationBackgroundBaseTile.signature.background(shared: nil, conversationType: .group), .signature)
    }

    // MARK: Vidéo (#26356)

    func test_resolve_video_keepsAttachmentVeilAndBlur_andItsPieceIsTheOneOfAPhoto() {
        let video = ConversationBackground.video(attachmentId: "64b7f0c2a1b2c3d4e5f60718", veil: 0.4, blur: 6)
        XCTAssertEqual(resolve(ConversationAppearance(background: video)), .video(attachmentId: "64b7f0c2a1b2c3d4e5f60718", veil: 0.4, blur: 6))
        XCTAssertEqual(resolve(nil, shared: SharedConversationBackground(video)).attachmentId, "64b7f0c2a1b2c3d4e5f60718")
        XCTAssertEqual(ConversationBackgroundResolution.photo(attachmentId: "a", veil: 0, blur: 0).attachmentId, "a")
        XCTAssertNil(ConversationBackgroundResolution.solid(hex: "#EEF0FF").attachmentId)
        XCTAssertNil(ConversationBackgroundResolution.signature.attachmentId)
    }

    /// Une image ne se lit pas dans un fichier vidéo : l'image fixe est la vignette de la pièce.
    func test_still_isTheThumbnail_neverTheVideoFile() {
        var clip = MeeshyMessageAttachment.video(durationMs: 4_000)
        clip.thumbnailUrl = "https://gate.test/vignette.jpg"
        XCTAssertEqual(ConversationBackgroundPhoto.still(attachmentId: clip.id, known: clip, remembered: nil, serverOrigin: "https://gate.test"),
                       ConversationBackgroundPhoto(thumbnailUrl: nil, fullUrl: "https://gate.test/vignette.jpg", thumbHash: clip.thumbHash))

        let remembered = ConversationBackgroundPhoto(thumbnailUrl: "t.jpg", fullUrl: "film.mp4", thumbHash: "h")
        let kept = ConversationBackgroundPhoto.still(attachmentId: "a1", known: nil, remembered: remembered, serverOrigin: "https://gate.test")
        XCTAssertEqual(kept, ConversationBackgroundPhoto(thumbnailUrl: nil, fullUrl: "t.jpg", thumbHash: "h"))

        let unknown = ConversationBackgroundPhoto.still(attachmentId: "64b7f0c2a1b2c3d4e5f60718", known: nil, remembered: nil, serverOrigin: "https://gate.test")
        XCTAssertEqual(unknown.fullUrl, "https://gate.test/api/v1/attachments/64b7f0c2a1b2c3d4e5f60718/thumbnail")
    }

    /// L'image fixe sous « Réduire les animations », en économie d'énergie (ou en chaleur) et en économie de données.
    func test_video_playsOnlyWhenNothingAsksForAStillImage() {
        XCTAssertTrue(ConversationBackgroundVideoLaw.plays(decorationAllowed: true, reduceMotion: false, network: .wifi))
        XCTAssertTrue(ConversationBackgroundVideoLaw.plays(decorationAllowed: true, reduceMotion: false, network: .goodCellular))
        XCTAssertTrue(ConversationBackgroundVideoLaw.plays(decorationAllowed: true, reduceMotion: false, network: .offline), "le fichier est sur l'appareil")
        XCTAssertFalse(ConversationBackgroundVideoLaw.plays(decorationAllowed: false, reduceMotion: false, network: .wifi))
        XCTAssertFalse(ConversationBackgroundVideoLaw.plays(decorationAllowed: true, reduceMotion: true, network: .wifi))
        XCTAssertFalse(ConversationBackgroundVideoLaw.plays(decorationAllowed: true, reduceMotion: false, network: .badCellular))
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
