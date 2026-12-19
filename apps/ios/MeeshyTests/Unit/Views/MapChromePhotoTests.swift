import XCTest
import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// Les photos de la carte dense (#24074, #24075, #24076), en clair et en sombre : le titre de lieu imprimé sur un fond
/// de carte factice à chacun de ses grains, la fiche d'une personne pendant que je lui parle (le spectre de ma voix
/// sur tout le bloc, niveau injecté), et l'action Bring avec et sans sa pastille « 1 ».
@MainActor
final class MapChromePhotoTests: XCTestCase {

    private static let screen = CGSize(width: 402, height: 874)

    private func photograph<Content: View>(_ content: Content, named name: String, style: UIUserInterfaceStyle) throws {
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else {
            throw XCTSkip("aucune scène de fenêtre : la photo \(name) ne peut pas être prise")
        }
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(origin: .zero, size: Self.screen)
        window.overrideUserInterfaceStyle = style
        let host = UIHostingController(rootView: content)
        host.view.frame = window.bounds
        window.rootViewController = host
        window.isHidden = false
        defer { window.isHidden = true }
        host.view.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(2))
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        let attachment = XCTAttachment(image: image)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        XCTAssertGreaterThan(image.size.width * image.size.height, 0)
    }

    // MARK: - Le titre de lieu, à chaque grain

    private static let paris = UnifiedMapPlaceParts(continent: "Europe", country: "France", region: "Île-de-France",
                                                    city: "Paris", district: "Le Marais", landmark: "Place des Vosges",
                                                    street: "12 rue des Francs-Bourgeois")
    private static let radii: [Double] = [5_000, 900, 120, 12, 2, 0.3]

    private func fakeMap(isImagery: Bool) -> some View {
        LinearGradient(colors: isImagery ? [MeeshyColors.indigo950, MeeshyColors.success, MeeshyColors.indigo900]
                                         : [MeeshyColors.indigo100, MeeshyColors.indigo50, MeeshyColors.indigo200],
                       startPoint: .topLeading, endPoint: .bottomTrailing)
    }

    private func titles(isImagery: Bool) -> some View {
        VStack(spacing: 0) {
            ForEach(Self.radii, id: \.self) { radius in
                self.fakeMap(isImagery: isImagery)
                    .overlay(alignment: .top) {
                        UnifiedMapPlaceTitleView(title: UnifiedMapPlaceTitle.resolve(radiusKm: radius, parts: Self.paris),
                                                 isOverImagery: isImagery)
                            .padding(.top, MeeshySpacing.xxl)
                            .padding(.horizontal, MeeshySpacing.lg)
                    }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    func test_titreDeLieu_plan_clair() throws {
        try photograph(titles(isImagery: false), named: "carte-titre-plan-clair", style: .light)
    }

    func test_titreDeLieu_plan_sombre() throws {
        try photograph(titles(isImagery: false), named: "carte-titre-plan-sombre", style: .dark)
    }

    func test_titreDeLieu_satellite_clair() throws {
        try photograph(titles(isImagery: true), named: "carte-titre-satellite-clair", style: .light)
    }

    func test_titreDeLieu_satellite_sombre() throws {
        try photograph(titles(isImagery: true), named: "carte-titre-satellite-sombre", style: .dark)
    }

    // MARK: - La fiche pendant que je parle

    private func speakingStage(level: Float) -> TalkieVoiceStage {
        let stage = TalkieVoiceStage()
        let heard = TalkieVoiceStage.hostNow() - 1
        stage.begin(userId: "awa", direction: .outgoing, at: Date())
        (0..<24).forEach { _ in
            let bands = (0..<TalkieBubbleLaw.bandCount).map { index in
                level * Float(0.35 + 0.65 * abs(sin(Double(index) / 9)))
            }
            stage.push(userId: "awa", direction: .outgoing, bands: bands, at: heard)
        }
        return stage
    }

    private func cardModel() -> UnifiedMapPersonCardModel {
        let now = Date()
        let pin = SharedLocationPin(id: "awa", latitude: 48.8530, longitude: 2.3692, radiusMeters: 25, precision: .exact,
                                    name: "Awa Diallo", initials: "AD", presence: nil,
                                    deadline: now.addingTimeInterval(42 * 60), circle: .close,
                                    updatedAt: now.addingTimeInterval(-11 * 60))
        return UnifiedMapPersonCardModel.make(pin: pin, place: nil,
                                              me: UnifiedMapPoint(latitude: 48.8670, longitude: 2.3522),
                                              isOffline: false, served: UnifiedMapCardServed(battery: nil))
    }

    private func speakingCard(stage: TalkieVoiceStage) -> some View {
        let model = cardModel()
        let handlers = UnifiedMapCardHandlers(onCall: {}, onWrite: {}, onOverflow: { _ in }, onAuthorizeLocation: {},
                                              onViewStory: nil, onStep: { _ in })
        return VStack {
            Spacer()
            UnifiedMapPersonCard(model: model, face: UnifiedMapPersonFace(name: model.name), talkie: TalkieSender(),
                                 handlers: handlers, directions: MockDirectionsLauncher())
                .padding(UnifiedMapSizing.cardPadding)
                .frame(maxWidth: .infinity, alignment: .topLeading)
                .background {
                    TalkieSpectrumField(userId: model.id, tint: LocationMapTint.color(for: model.circle), anchor: .bottom,
                                        stage: stage)
                        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.xl))
                }
                .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.xl), tone: .theme)
                .padding(MeeshySpacing.lg)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(uiColor: .systemBackground))
    }

    func test_ficheSpectreActif_clair() throws {
        try photograph(speakingCard(stage: speakingStage(level: 0.8)), named: "carte-fiche-spectre-clair", style: .light)
    }

    func test_ficheSpectreActif_sombre() throws {
        try photograph(speakingCard(stage: speakingStage(level: 0.8)), named: "carte-fiche-spectre-sombre", style: .dark)
    }

    // MARK: - Le Bring, avec et sans pastille

    private func bringActions() -> some View {
        let last = BringRemainingBadge.resolve(remainingToday: 1).text(locale: Locale(identifier: "fr"))
        let several = BringRemainingBadge.resolve(remainingToday: 2).text(locale: Locale(identifier: "fr"))
        return VStack(spacing: MeeshySpacing.xxl) {
            HStack(alignment: .top, spacing: MeeshySpacing.sm) {
                UnifiedMapCompactAction(title: ProfileBringWording.action, systemImage: "bell.and.waves.left.and.right",
                                        badge: last, tint: MeeshyColors.brandPrimary, action: {})
                UnifiedMapCompactAction(title: ProfileBringWording.action, systemImage: "bell.and.waves.left.and.right",
                                        badge: several, tint: MeeshyColors.brandPrimary, action: {})
            }
            MeeshyActionGrid(columns: .fixed(2)) {
                MeeshyLabeledAction(title: ProfileBringWording.action, systemImage: "bell.and.waves.left.and.right",
                                    badge: last, tint: MeeshyColors.brandPrimary, action: {})
                MeeshyLabeledAction(title: ProfileBringWording.action, systemImage: "bell.and.waves.left.and.right",
                                    badge: several, tint: MeeshyColors.brandPrimary, action: {})
            }
        }
        .padding(MeeshySpacing.xxl)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(uiColor: .systemBackground))
    }

    func test_bringBadge_clair() throws {
        try photograph(bringActions(), named: "bring-pastille-clair", style: .light)
    }

    func test_bringBadge_sombre() throws {
        try photograph(bringActions(), named: "bring-pastille-sombre", style: .dark)
    }

    // MARK: - Ce que les photos montrent tient aux lois

    /// Le lieu d'intérêt n'est qu'un repli de la rue (#24117) : aucun zoom ne le demande.
    func test_photographedTitles_coverEveryZoomGrain() {
        let levels = Self.radii.compactMap { UnifiedMapPlaceTitle.resolve(radiusKm: $0, parts: Self.paris)?.level }

        XCTAssertEqual(levels, UnifiedMapPlaceLevel.allCases.filter { $0 != .landmark })
    }

    func test_photographedStage_carriesAVoice() {
        let stage = speakingStage(level: 0.8)

        XCTAssertTrue(TalkieSpectrumFieldLaw.shows(userId: "awa", direction: .outgoing, voices: stage.cast().voices))
    }
}
