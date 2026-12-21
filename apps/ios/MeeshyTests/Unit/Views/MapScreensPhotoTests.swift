import XCTest
import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// Les photos de la carte épurée (#24045), en clair et en sombre : la fiche d'une personne (nom, batterie servie
/// juste après, âge de la position, distance qui ouvre l'itinéraire), la même sans batterie, et le bloc héros de la
/// minicarte, dont la légende ne garde que l'horodatage.
@MainActor
final class MapScreensPhotoTests: XCTestCase {

    private static let screen = CGSize(width: 402, height: 874)
    private static let t0 = Date(timeIntervalSince1970: 1_800_000_000)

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

    // MARK: - Les modèles photographiés

    private func model(battery: BatteryReaderState?) -> UnifiedMapPersonCardModel {
        let now = Date()
        let pin = SharedLocationPin(id: "awa", latitude: 48.8530, longitude: 2.3692, radiusMeters: 25, precision: .exact,
                                    name: "Awa Diallo", initials: "AD", presence: nil,
                                    deadline: now.addingTimeInterval(42 * 60), circle: .close,
                                    updatedAt: now.addingTimeInterval(-11 * 60))
        return UnifiedMapPersonCardModel.make(pin: pin, place: nil,
                                              me: UnifiedMapPoint(latitude: 48.8670, longitude: 2.3522),
                                              isOffline: false, served: UnifiedMapCardServed(battery: battery))
    }

    private func servedBattery() -> BatteryReaderState {
        BatteryReaderState(userId: "awa", phase: .low, level: 34, charging: false, lowPower: false, measuredAt: Date())
    }

    private func card(_ model: UnifiedMapPersonCardModel) -> some View {
        let handlers = UnifiedMapCardHandlers(onCall: {}, onWrite: {}, onOverflow: { _ in }, onAuthorizeLocation: {},
                                              onViewStory: nil, onStep: { _ in })
        return VStack {
            Spacer()
            UnifiedMapPersonCard(model: model, face: UnifiedMapPersonFace(name: model.name), talkie: TalkieSender(),
                                 handlers: handlers, directions: MockDirectionsLauncher())
                .padding(MeeshySpacing.lg)
                .frame(maxWidth: .infinity, alignment: .topLeading)
                .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.xl), tone: .theme)
                .padding(MeeshySpacing.lg)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(uiColor: .systemBackground))
    }

    private func hero() -> some View {
        VStack {
            ProfileWhereHero(title: "Awa Diallo", stamp: .minutesAgo(11), now: Self.t0, onTap: {}) {
                LinearGradient(colors: [MeeshyColors.indigo300, MeeshyColors.indigo700], startPoint: .topLeading,
                               endPoint: .bottomTrailing)
            }
            .padding(MeeshySpacing.lg)
            Spacer()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(uiColor: .systemBackground))
    }

    // MARK: - La fiche d'une personne

    func test_fiche_avecBatterie_clair() throws {
        try photograph(card(model(battery: servedBattery())), named: "carte-fiche-batterie-clair", style: .light)
    }

    func test_fiche_avecBatterie_sombre() throws {
        try photograph(card(model(battery: servedBattery())), named: "carte-fiche-batterie-sombre", style: .dark)
    }

    func test_fiche_sansBatterie_clair() throws {
        try photograph(card(model(battery: nil)), named: "carte-fiche-sans-batterie-clair", style: .light)
    }

    func test_fiche_sansBatterie_sombre() throws {
        try photograph(card(model(battery: nil)), named: "carte-fiche-sans-batterie-sombre", style: .dark)
    }

    // MARK: - La minicarte

    func test_minicarte_clair() throws {
        try photograph(hero(), named: "carte-minicarte-clair", style: .light)
    }

    func test_minicarte_sombre() throws {
        try photograph(hero(), named: "carte-minicarte-sombre", style: .dark)
    }

    // MARK: - Ce que les photos montrent

    func test_fichePhotographiee_porteAgeDistanceEtBatterieServie() {
        let shown = model(battery: servedBattery())
        let now = Date()

        XCTAssertNotNil(UnifiedMapPeopleCopy.whereAndWhen(shown, now: now))
        XCTAssertNotNil(UnifiedMapPeopleCopy.distance(shown, locale: Locale(identifier: "fr_FR")))
        XCTAssertEqual(shown.shownBattery(now: now)?.level, 34)
        XCTAssertNil(model(battery: nil).shownBattery(now: now), "rien de servi, rien d'affiché")
    }
}
