import XCTest
import SwiftUI
import UIKit
import MeeshySDK
@testable import Meeshy

/// La croix « Fermer » de l'inscription vit dans SA zone (#8080).
///
/// Posée en `safeAreaInset(edge: .top)` sans fond, la barre laissait le
/// formulaire défiler DESSOUS : au premier geste, le titre puis le sous-titre
/// passaient sous la croix (recette simulateur 2026-09-26). Empilée AU-DESSUS
/// du `ScrollView`, elle borne le défilement : ce qui défile est rogné au bord
/// de la zone de défilement, jamais dessiné sous la croix — quelle que soit la
/// taille du texte.
final class SignupCloseBarZoneTests: XCTestCase {

    private func signupSource() throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Auth/Signup/SignupView.swift")
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
            .components(separatedBy: .whitespacesAndNewlines).joined()
    }

    func test_laCroix_estEmpiléeAuDessusDuDéfilement() throws {
        let code = try signupSource()
        XCTAssertTrue(code.contains("VStack(spacing:0){closeBarScrollView{"),
                      "la barre de fermeture doit précéder le ScrollView dans une pile, hors de la zone qui défile")
    }

    func test_laCroix_neFlottePlusSurLeContenu() throws {
        let code = try signupSource()
        XCTAssertFalse(code.contains("safeAreaInset(edge:.top){closeBar}"),
                       "un inset sans fond laisse le formulaire défiler sous la croix")
    }
}

@MainActor
final class AuthScreensPhotoTests: XCTestCase {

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

    func test_login_clair() throws {
        try photograph(LoginView().environmentObject(AuthManager.shared), named: "login-clair", style: .light)
    }

    func test_login_sombre() throws {
        try photograph(LoginView().environmentObject(AuthManager.shared), named: "login-sombre", style: .dark)
    }

    func test_signup_clair() throws {
        try photograph(SignupView(), named: "signup-clair", style: .light)
    }

    func test_signup_sombre() throws {
        try photograph(SignupView(), named: "signup-sombre", style: .dark)
    }
}
