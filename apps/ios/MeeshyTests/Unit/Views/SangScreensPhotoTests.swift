import Combine
import XCTest
import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// Les photos des écrans du mode Sang (#25874), sur des personnes inventées et sans réseau. Chaque état se lit
/// en clair et en sombre, puis sur un petit et un grand iPhone, en très grand texte, animations réduites et de droite
/// à gauche.
@MainActor
final class SangScreensPhotoTests: XCTestCase {

    private static let screen = CGSize(width: 402, height: 874)
    private static let small = CGSize(width: 375, height: 667)
    private static let large = CGSize(width: 440, height: 956)

    private func attach(_ image: UIImage, named name: String) {
        let attachment = XCTAttachment(image: image)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        XCTAssertGreaterThan(image.size.width * image.size.height, 0)
    }

    private func photograph<Content: View>(_ content: Content, named name: String, style: UIUserInterfaceStyle,
                                                size: CGSize = screen) throws {
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else {
            throw XCTSkip("aucune scène de fenêtre : la photo \(name) ne peut pas être prise")
        }
        let theme = ThemeManager.shared
        let before = theme.mode
        theme.mode = style == .dark ? .dark : .light
        defer { theme.mode = before }
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(origin: .zero, size: size)
        window.overrideUserInterfaceStyle = style
        // Hors d'une scène SwiftUI, `scenePhase` vaut « arrière-plan » : le bouclier du Kernel floutait toute la photo.
        let host = UIHostingController(rootView: content.environment(\.scenePhase, .active))
        host.view.frame = window.bounds
        window.rootViewController = host
        window.isHidden = false
        defer { window.isHidden = true }
        host.view.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(2))
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        attach(image, named: name)
    }

    /// Monte l'écran, touche le contrôle qui annonce `label`, puis photographie ce qui en résulte.
    private func photograph<Content: View>(_ content: Content, afterTapping label: String, named name: String) throws {
        let screen = RenderedScreen(content.environment(\.scenePhase, .active))
        defer { screen.dismount() }
        XCTAssertTrue(screen.activate(labeled: label), "« \(label) » introuvable sur \(name)")
        RunLoop.main.run(until: Date().addingTimeInterval(2))
        let data = try XCTUnwrap(screen.snapshotPNG())
        attach(try XCTUnwrap(UIImage(data: data)), named: name)
    }

    private func page<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xl) {
            content()
            Spacer(minLength: 0)
        }
        .padding(MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.xxl)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Color(uiColor: .systemBackground))
    }

    // MARK: - Ce qui est photographié

    private func fallBanner() -> some View {
        page { OwnFallBanner(answer: { false }) }
    }

    private func batteryAsk() -> some View {
        let asker = BatteryAsker(id: "awa", username: "awa", displayName: "Awa Diallo")
        return BatteryAskSheet(ask: BatteryAsked(askId: "demande", askedAt: Date(), asker: asker),
                               own: BatteryReport(level: 62, charging: false, lowPower: false, measuredAt: Date()),
                               answer: { _ in .failed }, close: {})
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color(uiColor: .systemBackground))
    }

    /// La question à la hauteur où sa feuille s'ouvre.
    private func batterySheet() -> some View {
        VStack(spacing: 0) {
            Color(uiColor: .secondarySystemBackground)
            batteryAsk().frame(height: 595)
        }
        .ignoresSafeArea(edges: .top)
    }

    private func batteryPulls() -> some View {
        let inbox = BatteryPullInbox()
        inbox.hold(BatteryPullRequested(requestedAt: Date(),
                                        requestedBy: BatteryPullRequester(id: "awa", displayName: "Awa Diallo", circle: .blood)))
        return page { BatteryPullRequestsCard(inbox: inbox, send: { _ in false }) }
    }

    /// Un Bring qui sonne : `images` rend ce que chaque adresse charge, et rien d'autre (une adresse absente échoue).
    private func bringRing(id: String = "bring", name: String = "Awa Diallo", images: [String: UIImage] = [:],
                           banner: String? = nil, photo: String? = nil, message: BringMessage? = nil, isChoosing: Bool = false) -> some View {
        let ring = BringRing(bringId: id, fromUserId: "awa", toUserId: "moi", sentAt: "", expiresAt: "", message: message)
        return BringRingView(incoming: BringIncoming(ring: ring, name: name, avatarURL: photo, bannerURL: banner,
                                                     deadline: Date().addingTimeInterval(120)),
                             isChoosing: isChoosing, onStop: {}, onReply: { _ in }, loadImage: { images[$0] })
    }

    /// Une image inventée : un ciel, un soleil et des collines — claire comme la neige, ou sombre comme la nuit.
    private static func landscape(bright: Bool, size: CGSize = CGSize(width: 1500, height: 700)) -> UIImage {
        UIGraphicsImageRenderer(size: size).image { context in
            let sky: [UIColor] = bright ? [.white, UIColor(red: 1, green: 0.93, blue: 0.8, alpha: 1)]
                : [UIColor(red: 0.02, green: 0.03, blue: 0.1, alpha: 1), UIColor(red: 0.1, green: 0.08, blue: 0.25, alpha: 1)]
            let gradient = CGGradient(colorsSpace: nil, colors: sky.map(\.cgColor) as CFArray, locations: nil)!
            context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 0, y: size.height), options: [])
            (bright ? UIColor(red: 1, green: 0.8, blue: 0.35, alpha: 1) : UIColor(white: 0.9, alpha: 1)).setFill()
            context.cgContext.fillEllipse(in: CGRect(x: size.width * 0.52, y: size.height * 0.14, width: 130, height: 130))
            for (index, tone) in [0.86, 0.72, 0.58].enumerated() {
                (bright ? UIColor(red: tone, green: tone + 0.08, blue: tone + 0.12, alpha: 1)
                    : UIColor(red: tone * 0.1, green: tone * 0.12, blue: tone * 0.3, alpha: 1)).setFill()
                let hills = UIBezierPath()
                let base = size.height * (0.5 + 0.14 * CGFloat(index))
                hills.move(to: CGPoint(x: 0, y: size.height))
                for x in stride(from: CGFloat(0), through: size.width, by: 10) {
                    hills.addLine(to: CGPoint(x: x, y: base + 60 * sin(x / 130 + CGFloat(index) * 2)))
                }
                hills.addLine(to: CGPoint(x: size.width, y: size.height))
                hills.fill()
            }
        }
    }

    /// Un portrait inventé, carré comme une photo de profil.
    private static func portrait() -> UIImage {
        UIGraphicsImageRenderer(size: CGSize(width: 900, height: 900)).image { context in
            UIColor(red: 0.95, green: 0.72, blue: 0.45, alpha: 1).setFill()
            context.fill(CGRect(x: 0, y: 0, width: 900, height: 900))
            UIColor(red: 0.13, green: 0.38, blue: 0.42, alpha: 1).setFill()
            context.cgContext.fillEllipse(in: CGRect(x: 170, y: 610, width: 560, height: 560))
            UIColor(red: 0.16, green: 0.1, blue: 0.09, alpha: 1).setFill()
            context.cgContext.fillEllipse(in: CGRect(x: 270, y: 150, width: 360, height: 400))
            UIColor(red: 0.5, green: 0.31, blue: 0.22, alpha: 1).setFill()
            context.cgContext.fillEllipse(in: CGRect(x: 310, y: 240, width: 280, height: 380))
        }
    }

    private func kernelKind() -> some View {
        KernelSetupKindChoice(kind: .alphanumeric, choose: { _ in }, onContinue: {})
            .padding(.top, MeeshySpacing.xxl)
            .background(Color(uiColor: .systemBackground))
    }

    /// Un coffre sans session ni réseau : lire un élément y échoue, comme après un verrouillage.
    private func lockedVault() throws -> KernelVaultModel {
        KernelVaultModel(service: MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3)), opaque: nil)
    }

    private func kernelViewer() throws -> some View {
        let row = try KernelVaultModelTests.entry(id: "document").row
        let manifest = KernelManifest(name: "vacances.jpg", mimeType: "image/jpeg", plainSize: 2_400_000)
        return KernelViewerView(model: try lockedVault(), entry: KernelEntry(id: "document", row: row, manifest: manifest))
    }

    private func kernelSetup() throws -> some View {
        let model = try lockedVault()
        model.setupFlow.start()
        return KernelSetupView(model: model, onClose: {})
            .padding(.top, MeeshySpacing.xxl)
            .background(Color(uiColor: .systemBackground))
    }

    private func kernelTiles() throws -> some View {
        let row = try KernelVaultModelTests.entry(id: "video").row
        let entries = [7_000, 42_000, 185_000].map { duration in
            KernelEntry(id: "video-\(duration)", row: row,
                        manifest: KernelManifest(name: "video.mov", mimeType: "video/quicktime", plainSize: 10,
                                                 durationMs: duration))
        }
        return page {
            KernelSettingsEntry()
            HStack(spacing: MeeshySpacing.xs) {
                ForEach(entries) { KernelSealedTile(entry: $0) }
            }
        }
    }

    // MARK: - Au repos, en clair et en sombre

    func test_chute() throws {
        try photograph(fallBanner(), named: "sang-chute-clair", style: .light)
        try photograph(fallBanner(), named: "sang-chute-sombre", style: .dark)
    }

    /// « Je vais bien » est sous les mots et prend toute la largeur : il ne leur dispute plus la place.
    func test_chute_leBoutonEstSousLeTexte_surTouteLaLargeur() throws {
        let screen = RenderedScreen(fallBanner())
        defer { screen.dismount() }
        let text = try XCTUnwrap(screen.frame(of: "fall.own.subtitle"))
        let button = try XCTUnwrap(screen.frame(of: "fall.own.ok"))
        XCTAssertGreaterThanOrEqual(button.minY, text.maxY)
        XCTAssertGreaterThan(button.width, Self.screen.width * 0.75)
    }

    /// La question de batterie dit qui demande et ce qui partira.
    func test_batterie_ditLaPersonne_etMaChargeActuelle() {
        let screen = RenderedScreen(batteryAsk())
        defer { screen.dismount() }
        XCTAssertTrue(screen.says(BatteryAskWording.title(name: "Awa Diallo")))
        XCTAssertTrue(screen.says(BatteryAskWording.ownLevel))
        XCTAssertTrue(screen.says("62"))
    }

    func test_chute_surToutAppareil() throws {
        try photograph(fallBanner(), named: "sang-chute-petit", style: .light, size: Self.small)
        try photograph(fallBanner().environment(\.dynamicTypeSize, .accessibility5), named: "sang-chute-texte-geant", style: .dark)
        try photograph(fallBanner().environment(\.layoutDirection, .rightToLeft), named: "sang-chute-droite-a-gauche", style: .light)
    }

    func test_batterie() throws {
        try photograph(batterySheet(), named: "sang-batterie-clair", style: .light)
        try photograph(batterySheet(), named: "sang-batterie-sombre", style: .dark)
        try photograph(batteryAsk().environment(\.dynamicTypeSize, .accessibility5), named: "sang-batterie-texte-geant", style: .light)
    }

    func test_batterieDemandee() throws {
        try photograph(batteryPulls(), named: "sang-batterie-envoi-clair", style: .light)
        try photograph(batteryPulls(), named: "sang-batterie-envoi-sombre", style: .dark)
        try photograph(batteryPulls().environment(\.dynamicTypeSize, .accessibility5), named: "sang-batterie-envoi-texte-geant", style: .light)
    }

    func test_sonnerie_sansImage() throws {
        try photograph(bringRing(), named: "sang-sonnerie-sans-image-clair", style: .light)
        try photograph(bringRing(), named: "sang-sonnerie-sans-image-sombre", style: .dark)
        try photograph(bringRing(id: "bring-7"), named: "sang-sonnerie-sans-image-autre-bring", style: .light)
    }

    func test_sonnerie_banniere() throws {
        let images = ["claire": Self.landscape(bright: true), "sombre": Self.landscape(bright: false), "photo": Self.portrait()]
        try photograph(bringRing(images: images, banner: "claire", photo: "photo"), named: "sang-sonnerie-banniere-claire", style: .light)
        try photograph(bringRing(images: images, banner: "sombre", photo: "photo"), named: "sang-sonnerie-banniere-sombre", style: .dark)
    }

    func test_sonnerie_photoSeule_etBanniereQuiNeChargePas() throws {
        let images = ["photo": Self.portrait()]
        try photograph(bringRing(images: images, photo: "photo"), named: "sang-sonnerie-photo-seule", style: .light)
        try photograph(bringRing(images: images, banner: "absente", photo: "photo"),
                       named: "sang-sonnerie-banniere-en-echec", style: .dark)
    }

    func test_sonnerie_surToutAppareil() throws {
        let images = ["claire": Self.landscape(bright: true)]
        let long = "Marie-Antoinette de la Rochefoucauld"
        try photograph(bringRing(name: long), named: "sang-sonnerie-petit-nom-long", style: .light, size: Self.small)
        try photograph(bringRing(images: images, banner: "claire"), named: "sang-sonnerie-grand", style: .light, size: Self.large)
        try photograph(bringRing(images: images, banner: "claire").environment(\.dynamicTypeSize, .accessibility5),
                       named: "sang-sonnerie-texte-geant", style: .light)
        try photograph(bringRing().environment(\.dynamicTypeSize, .accessibility5),
                       named: "sang-sonnerie-texte-geant-petit", style: .dark, size: Self.small)
        try photograph(bringRing().environment(\.meeshyForceReduceMotion, true), named: "sang-sonnerie-animations-reduites", style: .light)
        try photograph(bringRing().environment(\.layoutDirection, .rightToLeft), named: "sang-sonnerie-droite-a-gauche", style: .light)
    }

    func test_sonnerie_avecUnMessage() throws {
        let images = ["claire": Self.landscape(bright: true)]
        try photograph(bringRing(message: .needHelp), named: "sang-sonnerie-message-clair", style: .light)
        try photograph(bringRing(message: .callMe), named: "sang-sonnerie-message-sombre", style: .dark)
        try photograph(bringRing(images: images, banner: "claire", message: .whereAreYou), named: "sang-sonnerie-message-banniere", style: .light)
        try photograph(bringRing(message: .needHelp).environment(\.dynamicTypeSize, .accessibility5),
                       named: "sang-sonnerie-message-texte-geant", style: .light, size: Self.small)
    }

    func test_sonnerie_menuOuvert() throws {
        let images = ["claire": Self.landscape(bright: true)]
        try photograph(bringRing(message: .needHelp, isChoosing: true), named: "sang-sonnerie-menu-clair", style: .light)
        try photograph(bringRing(isChoosing: true), named: "sang-sonnerie-menu-sombre", style: .dark)
        try photograph(bringRing(images: images, banner: "claire", isChoosing: true), named: "sang-sonnerie-menu-banniere", style: .light, size: Self.large)
        try photograph(bringRing(name: "Marie-Antoinette de la Rochefoucauld", isChoosing: true),
                       named: "sang-sonnerie-menu-petit", style: .light, size: Self.small)
        try photograph(bringRing(isChoosing: true).environment(\.dynamicTypeSize, .accessibility5),
                       named: "sang-sonnerie-menu-texte-geant", style: .dark, size: Self.small)
        try photograph(bringRing(isChoosing: true).environment(\.layoutDirection, .rightToLeft),
                       named: "sang-sonnerie-menu-droite-a-gauche", style: .light)
    }

    private func bringSend() -> some View {
        BringSendSheet(userId: "awa", name: "Awa Diallo", onSend: { _ in }, onClose: {})
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color(uiColor: .systemBackground))
    }

    /// La confirmation à la hauteur où sa feuille s'ouvre.
    private func bringSendOpened(height: CGFloat) -> some View {
        VStack(spacing: 0) {
            Color(uiColor: .secondarySystemBackground)
            bringSend().frame(height: height)
        }
        .ignoresSafeArea(edges: .top)
    }

    func test_bring_confirmationDEnvoi() throws {
        try photograph(bringSendOpened(height: BringSendSheet.height), named: "sang-bring-envoi-clair", style: .light)
        try photograph(bringSendOpened(height: BringSendSheet.height), named: "sang-bring-envoi-sombre", style: .dark)
        try photograph(bringSendOpened(height: BringSendSheet.height), named: "sang-bring-envoi-petit", style: .light, size: Self.small)
        try photograph(bringSend().environment(\.dynamicTypeSize, .accessibility5), named: "sang-bring-envoi-texte-geant", style: .light)
    }

    private func ringingScreen(isChoosing: Bool, played: @escaping (String) -> Void) -> RenderedScreen {
        let ring = BringRing(bringId: "bring", fromUserId: "awa", toUserId: "moi", sentAt: "", expiresAt: "")
        return RenderedScreen(BringRingView(
            incoming: BringIncoming(ring: ring, name: "Awa", avatarURL: nil, deadline: Date().addingTimeInterval(120)),
            isChoosing: isChoosing, onStop: { played("arrêt") }, onReply: { played($0.rawValue) }, loadImage: { _ in nil }))
    }

    func test_sonnerie_toucherArreter_neRepondRien() {
        var played: [String] = []
        let screen = ringingScreen(isChoosing: false) { played.append($0) }
        defer { screen.dismount() }

        XCTAssertTrue(screen.says(BringRingWording.question), "VoiceOver lit la question")
        XCTAssertTrue(screen.activate(labeled: BringRingWording.stop))
        XCTAssertEqual(played, ["arrêt"])
    }

    /// Ouvrir puis refermer les réponses n'arrête rien et ne répond rien.
    func test_sonnerie_ouvrirPuisFermerLesReponses_neFaitRien() {
        var played: [String] = []
        let screen = ringingScreen(isChoosing: false) { played.append($0) }
        defer { screen.dismount() }

        XCTAssertTrue(screen.perform(action: BringRingWording.reply, on: BringRingWording.stop))
        RunLoop.main.run(until: Date().addingTimeInterval(1))
        XCTAssertTrue(screen.says(BringPhrases.text(.coming)))
        XCTAssertTrue(screen.activate(labeled: BringRingWording.closeReplies))
        RunLoop.main.run(until: Date().addingTimeInterval(1))

        XCTAssertTrue(played.isEmpty)
    }

    /// VoiceOver lit un seul « Arrêter », et l'invite à maintenir ne se dit pas.
    func test_sonnerie_unSeulBoutonPourVoiceOver() {
        let screen = ringingScreen(isChoosing: false) { _ in }
        defer { screen.dismount() }
        XCTAssertEqual(screen.labels.filter { $0 == BringRingWording.stop }.count, 1)
        XCTAssertFalse(screen.says(BringRingWording.holdToReply))
    }

    /// Petit iPhone, nom long, réponses ouvertes : l'annonce tient sans défiler, et le nom se lit
    /// en entier au-dessus du panneau.
    func test_sonnerie_petitIphone_nomLong_seLitEnEntier() throws {
        func scrolling(in view: UIView) -> [CGRect] {
            let own = (view as? UIScrollView).flatMap { $0.contentSize.height > $0.bounds.height + 1 ? $0.convert($0.bounds, to: nil) : nil }
            return [own].compactMap { $0 } + view.subviews.flatMap(scrolling)
        }
        let name = "Marie-Antoinette de la Rochefoucauld"
        for isChoosing in [false, true] {
            let screen = RenderedScreen(bringRing(name: name, isChoosing: isChoosing).environment(\.scenePhase, .active), size: Self.small)
            defer { screen.dismount() }
            let title = try XCTUnwrap(screen.frame(labeled: BringRingWording.title(name: name)))
            let below = try XCTUnwrap(screen.frame(labeled: isChoosing ? BringRingWording.yourReply : BringPhrases.spoken(.ok)))
            XCTAssertLessThanOrEqual(title.maxY, below.minY)
            // Seules les douze réponses du panneau défilent ; l'annonce, jamais.
            XCTAssertTrue(scrolling(in: screen.root).allSatisfy { isChoosing && $0.minY >= below.maxY }, "l'annonce défile, réponses ouvertes : \(isChoosing)")
        }
    }

    /// Le portrait reste, sur le plus petit iPhone et avec un nom long, réponses ouvertes comprises.
    func test_sonnerie_lePortraitResteDansTousLesCas() {
        for size in [Self.small, Self.screen, Self.large] {
            let steps = BringRingLayout.ladder(height: size.height)
            XCTAssertTrue((steps + [.choosing(height: size.height)]).allSatisfy { ($0.avatar ?? 0) >= 44 })
            XCTAssertEqual(steps.map(\.titleSize), steps.map(\.titleSize).sorted(by: >), "du plus ample au plus serré")
        }
        XCTAssertEqual(BringRingLayout.stopDiameter(isChoosing: false, height: Self.small.height), 96)
        XCTAssertEqual(BringRingLayout.stopDiameter(isChoosing: false, height: Self.screen.height), 120)
    }

    // MARK: - L'envoi

    private func sendFlow(_ outcome: BringSendOutcome, closed: @escaping () -> Void) async -> (RenderedScreen, MockBringService) {
        let service = MockBringService()
        service.availabilityResult = .success(BringAvailability(userId: "awa", available: true, perDay: 3, remainingToday: 3))
        service.sendOutcome = outcome
        let center = BringCenter(service: service, people: FakeCirclePeople(), ringer: FakeBringRinger(),
                                 ringEvents: Empty().eraseToAnyPublisher(), stoppedEvents: Empty().eraseToAnyPublisher())
        let bring = ProfileBringViewModel(userId: "awa", service: service, center: center)
        await bring.load()
        return (RenderedScreen(BringSendFlow(bring: bring, name: "Awa", onClose: closed)), service)
    }

    func test_bring_doubleToucher_nEnvoieQuUnBring() async throws {
        var closes = 0
        let sent = BringSent(bringId: "b1", toUserId: "awa", sentAt: "",
                             expiresAt: ISO8601DateFormatter().string(from: Date().addingTimeInterval(120)), perDay: 3, remainingToday: 2)
        let (screen, service) = await sendFlow(.sent(sent)) { closes += 1 }
        defer { screen.dismount() }

        screen.activate(labeled: BringPhrases.text(BringMessage.callMe))
        screen.activate(labeled: BringPhrases.text(BringMessage.callMe), borne: 0.2)
        try await Task.sleep(nanoseconds: 300_000_000)
        screen.activate(labeled: BringPhrases.text(.needHelp), borne: 0.2)
        try await Task.sleep(nanoseconds: 300_000_000)

        XCTAssertEqual(service.sentMessages, [.callMe])
        XCTAssertEqual(closes, 1)
    }

    func test_bring_envoiRate_leDitDansLaFeuille_quiResteOuverte_etSeReessaie() async throws {
        var closes = 0
        let (screen, service) = await sendFlow(.failed) { closes += 1 }
        defer { screen.dismount() }

        screen.activate(labeled: BringPhrases.text(.needHelp))
        try await Task.sleep(nanoseconds: 500_000_000)
        XCTAssertEqual(closes, 0)
        XCTAssertTrue(screen.identifiers.contains("bring.confirm.failure"))
        attach(try XCTUnwrap(screen.snapshotPNG().flatMap(UIImage.init(data:))), named: "sang-bring-envoi-echec")

        screen.activate(labeled: ProfileBringWording.confirmSend)
        try await Task.sleep(nanoseconds: 500_000_000)
        XCTAssertEqual(service.sentMessages, [.needHelp, nil])
    }

    /// La rangée sous la main : une réponse est coupée par le bord, donc elle se devine défilante ; la dernière s'atteint,
    /// et faire défiler n'envoie rien.
    func test_sonnerie_laRangeeDepasseDuBord_etDefilerNEnvoieRien() throws {
        let sizes = [Self.small, CGSize(width: 393, height: 852), Self.screen, CGSize(width: 430, height: 932), Self.large]
        for (size, type) in sizes.flatMap({ size in [DynamicTypeSize.large, .xxLarge, .xxxLarge].map { (size, $0) } }) {
            var played: [String] = []
            let ring = BringRing(bringId: "bring", fromUserId: "awa", toUserId: "moi", sentAt: "", expiresAt: "", message: nil)
            let screen = RenderedScreen(BringRingView(
                incoming: BringIncoming(ring: ring, name: "Awa", avatarURL: nil, bannerURL: nil, deadline: Date().addingTimeInterval(120)),
                isChoosing: false, onStop: { played.append("stop") }, onReply: { played.append($0.rawValue) }, loadImage: { _ in nil }
            ).environment(\.scenePhase, .active).dynamicTypeSize(type), size: size)
            defer { screen.dismount() }
            func rows(in view: UIView) -> [UIScrollView] { [view as? UIScrollView].compactMap { $0 } + view.subviews.flatMap(rows) }
            let row = try XCTUnwrap(rows(in: screen.root).first { $0.contentSize.width > $0.bounds.width + 1 }, "rien ne défile")
            let frames = BringPhrases.quickReplies.compactMap { screen.frame(labeled: BringPhrases.spoken($0)) }
            XCTAssertTrue(frames.contains { $0.minX < size.width - 40 && $0.maxX > size.width + 12 }, "aucune réponse ne dépasse : \(frames)")
            row.setContentOffset(CGPoint(x: row.contentSize.width - row.bounds.width, y: 0), animated: false)
            RunLoop.main.run(until: Date().addingTimeInterval(0.5))
            XCTAssertLessThanOrEqual(try XCTUnwrap(screen.frame(labeled: BringPhrases.spoken(.yep))).maxX, size.width)
            XCTAssertEqual(played, [])
        }
    }

    /// Dans chaque langue, à chaque taille de texte et sur chaque iPhone, le bord coupe une réponse sans que les tuiles
    /// s'élargissent à vue d'œil.
    func test_sonnerie_leBordCoupeUneReponse_dansToutesLesLangues() throws {
        let sizes: [UIContentSizeCategory] = [.small, .large, .extraLarge, .extraExtraLarge, .extraExtraExtraLarge]
        for language in ["fr", "en", "de", "es", "it", "pt-BR", "ar"] {
            let bundle = try XCTUnwrap(Bundle.main.path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)), language)
            for category in sizes {
                for visible in [CGFloat(375), 393, 402, 430, 440] {
                    let isCompact = visible < 390
                    let style = UIFont.preferredFont(forTextStyle: isCompact ? .subheadline : .body,
                                                     compatibleWith: UITraitCollection(preferredContentSizeCategory: category))
                    let font = UIFont.systemFont(ofSize: style.pointSize, weight: .semibold)
                    let widths = BringPhrases.quickReplies.map { reply in
                        (BringPhrases.text(reply, bundle: bundle) as NSString).size(withAttributes: [.font: font]).width.rounded(.up)
                            + 14 + (isCompact ? 26 : 32)
                    }
                    let stretch = BringReplyRowRule.stretch(widths: widths, visibleWidth: visible)
                    XCTAssertTrue(BringReplyRowRule.cutsAReply(widths: widths.map { $0 + stretch }, visibleWidth: visible),
                                  "\(language) \(category.rawValue) \(visible) : \(stretch)")
                }
            }
        }
        XCTAssertEqual(BringReplyRowRule.stretch(widths: [40, 40], visibleWidth: 402), 0, "tout tient : rien à élargir")
    }

    /// En sombre, une réponse et l'annonce d'un second Bring se voient sur le fond, et leurs mots s'y lisent (#26264).
    func test_sonnerie_enSombre_lesSurfacesSeDetachentDuFond() throws {
        let theme = ThemeManager.shared, before = theme.mode
        theme.mode = .dark
        defer { theme.mode = before }
        func incoming(_ id: String) -> BringIncoming {
            BringIncoming(ring: BringRing(bringId: id, fromUserId: "awa", toUserId: "moi", sentAt: "", expiresAt: "", message: nil), name: "Awa",
                          deadline: Date().addingTimeInterval(120))
        }
        for isChoosing in [false, true] {
            let ring = BringRingView(incoming: incoming("a"), isChoosing: isChoosing, announced: incoming("b"), onStop: {}, onReply: { _ in }, loadImage: { _ in nil })
            let screen = RenderedScreen(ring.environment(\.scenePhase, .active).environment(\.colorScheme, .dark).preferredColorScheme(.dark), size: Self.screen)
            defer { screen.dismount() }
            RunLoop.main.run(until: Date().addingTimeInterval(1.5))
            let picture = try Pixels(XCTUnwrap(screen.snapshotPNG().flatMap(UIImage.init(data:))?.cgImage), width: Self.screen.width)
            let reply = try XCTUnwrap(screen.frame(labeled: BringPhrases.spoken(.ok)))
            let announced = try XCTUnwrap(screen.frame(of: "bring.announced"))
            for (name, frame) in [("réponse", reply), ("annonce", announced)] {
                let fill = picture.color(frame.minX + 5, frame.midY)
                // Tout le long du bord : un seul point pouvait tomber sur le halo animé ou sur un motif du fond.
                let edge = stride(from: frame.minX + 20, to: frame.maxX - 20, by: 1).map { MeeshyKitRGB.contrast(fill, picture.color($0, frame.maxY + 4)) }.sorted()
                XCTAssertGreaterThanOrEqual(edge[edge.count / 2], 1.4, "\(name) \(isChoosing)")
                let ink = stride(from: frame.minX + 8, to: frame.maxX - 8, by: 0.5).flatMap { x in
                    stride(from: frame.midY - 10, to: frame.midY + 10, by: 0.5).map { MeeshyKitRGB.contrast(picture.color(x, $0), fill) }
                }.max() ?? 0
                XCTAssertGreaterThanOrEqual(ink, 4.5, "\(name) \(isChoosing)")
            }
        }
    }

    private struct Pixels {
        private let bytes: [UInt8]
        private let width: Int
        private let scale: CGFloat

        init(_ image: CGImage, width points: CGFloat) throws {
            let (width, height) = (image.width, image.height)
            var bytes = [UInt8](repeating: 0, count: width * height * 4)
            let space = try XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB))
            try bytes.withUnsafeMutableBytes { buffer in
                let context = try XCTUnwrap(CGContext(data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                                                      space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
                context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
            }
            self.bytes = bytes
            self.width = width
            scale = CGFloat(width) / points
        }

        func color(_ x: CGFloat, _ y: CGFloat) -> MeeshyKitRGB {
            let start = (Int(y * scale) * width + Int(x * scale)) * 4
            return MeeshyKitRGB(red: Double(bytes[start]) / 255, green: Double(bytes[start + 1]) / 255, blue: Double(bytes[start + 2]) / 255)
        }
    }

    func test_sonnerie_chaqueReponse_envoieLaSienne_dansLaRangeeCommeDansLePanneau() {
        for isChoosing in [false, true] { for reply in BringPhrases.quickReplies {
            var played: [String] = []
            let screen = ringingScreen(isChoosing: isChoosing) { played.append($0) }
            XCTAssertTrue(screen.activate(labeled: BringPhrases.spoken(reply)), reply.rawValue)
            XCTAssertEqual(played, [reply.rawValue])
            screen.dismount()
        } }
    }

    func test_bring_confirmation_chaqueToucherEnvoieSonMessage() {
        var sent: [BringMessage?] = []
        for label in [ProfileBringWording.confirmSend] + BringMessage.allCases.map({ BringPhrases.text($0) }) {
            let screen = RenderedScreen(BringSendSheet(userId: "awa", name: "Awa", onSend: { sent.append($0) }, onClose: {}))
            XCTAssertTrue(screen.activate(labeled: label), label)
            screen.dismount()
        }
        XCTAssertEqual(sent, [nil] + BringMessage.allCases)
    }

    // MARK: - Tout se lit, tout s'atteint

    /// Descend au bout du défilement, photographie, et rend le cadre qui défile.
    private func scrollToEnd(_ screen: RenderedScreen, photo name: String) throws -> CGRect {
        func scrolls(in view: UIView) -> [UIScrollView] { ([view as? UIScrollView].compactMap { $0 }) + view.subviews.flatMap(scrolls) }
        let scroll = try XCTUnwrap(scrolls(in: screen.root).first { $0.contentSize.height > $0.bounds.height + 1 }, "rien ne défile sur \(name)")
        scroll.setContentOffset(CGPoint(x: 0, y: scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height), animated: false)
        RunLoop.main.run(until: Date().addingTimeInterval(1))
        attach(try XCTUnwrap(screen.snapshotPNG().flatMap(UIImage.init(data:))), named: name)
        return scroll.convert(scroll.bounds, to: nil)
    }

    private func assertReached(_ label: String, in viewport: CGRect, above button: String, on screen: RenderedScreen) throws {
        let frame = try XCTUnwrap(screen.frame(labeledPrefix: label), label)
        let stop = try XCTUnwrap(screen.frame(labeled: button), button)
        XCTAssertTrue(viewport.insetBy(dx: -1, dy: -1).contains(frame), "« \(label) » \(frame) dépasse \(viewport)")
        XCTAssertLessThanOrEqual(frame.maxY, stop.minY)
        XCTAssertLessThanOrEqual(stop.maxY, screen.root.bounds.height, "« \(button) » reste à l'écran")
    }

    /// Rien n'élargit l'écran : une ligne trop longue décentrait tout et sortait par le bord.
    func test_sonnerie_enTresGrandTexte_resteCentree() throws {
        let screen = RenderedScreen(bringRing().environment(\.dynamicTypeSize, .accessibility5)
            .environment(\.scenePhase, .active), size: Self.small)
        defer { screen.dismount() }
        let stop = try XCTUnwrap(screen.frame(labeled: BringRingWording.stop))
        XCTAssertEqual(stop.midX, Self.small.width / 2, accuracy: 1, "\(stop)")
        func scrolls(_ view: UIView) -> Bool {
            (view as? UIScrollView).map { $0.contentSize.height > $0.bounds.height + 1 } == true || view.subviews.contains(where: scrolls)
        }
        XCTAssertFalse(scrolls(screen.root), "la phrase se lit entière, sans défiler")
    }

    func test_texteGeant_laDerniereReponseSAtteint_etArreterReste() throws {
        let screen = RenderedScreen(bringRing(isChoosing: true).environment(\.dynamicTypeSize, .accessibility5)
            .environment(\.scenePhase, .active), size: Self.small)
        defer { screen.dismount() }
        XCTAssertNotNil(screen.frame(labeledPrefix: BringRingWording.stop), "« Arrêter » est visible avant tout défilement")
        let viewport = try scrollToEnd(screen, photo: "sang-sonnerie-menu-texte-geant-defile")
        try assertReached(BringPhrases.text(try XCTUnwrap(BringStopReply.allCases.last)), in: viewport, above: BringRingWording.stop, on: screen)
    }

    func test_texteGeant_leDernierMessagePretSAtteint() throws {
        let screen = RenderedScreen(bringSend().environment(\.dynamicTypeSize, .accessibility5)
            .environment(\.scenePhase, .active), size: Self.small)
        defer { screen.dismount() }
        let viewport = try scrollToEnd(screen, photo: "sang-bring-envoi-texte-geant-defile")
        try assertReached(BringPhrases.text(BringMessage.whereAreYou), in: viewport, above: ProfileBringWording.confirmSend, on: screen)
    }

    func test_petitIphone_lesMessagesSeVoientSansDefiler_aLaMemeHauteur() throws {
        let screen = RenderedScreen(bringSend(), size: CGSize(width: Self.small.width, height: BringSendSheet.height))
        defer { screen.dismount() }
        let frames = try BringMessage.allCases.map { try XCTUnwrap(screen.frame(labeledPrefix: BringPhrases.text($0))) }
        let send = try XCTUnwrap(screen.frame(labeled: ProfileBringWording.confirmSend))
        XCTAssertTrue(frames.allSatisfy { $0.maxY <= send.minY }, "\(frames) sous \(send)")
        XCTAssertEqual(Set(frames.map { $0.height.rounded() }).count, 1, "\(frames)")
    }

    func test_reponses_ontToutesLaMemeHauteur() throws {
        for size in [Self.small, Self.screen, Self.large] {
            let screen = RenderedScreen(bringRing(isChoosing: true), size: size)
            let heights = try BringStopReply.allCases.map { try XCTUnwrap(screen.frame(labeledPrefix: BringPhrases.spoken($0))).height.rounded() }
            XCTAssertEqual(Set(heights).count, 1, "\(heights) sur \(size)")
            screen.dismount()
        }
    }

    func test_kernel_typeDeCode() throws {
        try photograph(kernelKind(), named: "sang-kernel-code-clair", style: .light)
        try photograph(kernelKind(), named: "sang-kernel-code-sombre", style: .dark)
    }

    func test_kernel_entreeEtTuiles() throws {
        try photograph(try kernelTiles(), named: "sang-kernel-tuiles-clair", style: .light)
        try photograph(try kernelTiles(), named: "sang-kernel-tuiles-sombre", style: .dark)
    }

    func test_kernel_lectureEchouee() throws {
        try photograph(try kernelViewer(), named: "sang-kernel-echec-clair", style: .light)
        try photograph(try kernelViewer(), named: "sang-kernel-echec-sombre", style: .dark)
    }

    // MARK: - Ce que répond un geste

    func test_chute_echecDeLaReponse() throws {
        try photograph(fallBanner(), afterTapping: FallDetectionWording.imOk, named: "sang-chute-echec")
    }

    func test_batterie_echecDeLaReponse() throws {
        try photograph(batteryAsk(), afterTapping: BatteryAskWording.answerLabel(.yes), named: "sang-batterie-echec")
    }

    func test_batterieDemandee_echecDeLEnvoi() throws {
        try photograph(batteryPulls(), afterTapping: BatteryPullWording.send, named: "sang-batterie-envoi-echec")
    }

    func test_kernel_explication() throws {
        try photograph(try kernelSetup(), afterTapping: KernelSetupCopy.info, named: "sang-kernel-explication")
    }
}
