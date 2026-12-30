import XCTest
import SwiftUI
@testable import MeeshyUI
@testable import MeeshySDK

/// Les signes posés à côté du grand avatar d'une fiche (#20178) : la batterie et l'écoute, en ICÔNES — comme la
/// présence —, seulement quand l'app les sert, et jamais sur ma propre fiche.
@MainActor
final class ProfileHeroSignalsTests: XCTestCase {

    func test_signals_needAnotherPersonAndALargeAvatar() {
        XCTAssertFalse(ProfileHeroSignals.isShown(userId: nil, avatarSize: 120))
        XCTAssertFalse(ProfileHeroSignals.isShown(userId: "", avatarSize: 120))
        XCTAssertFalse(ProfileHeroSignals.isShown(userId: "u1", avatarSize: ProfileHeroSignals.minimumAvatarSize - 1))
        XCTAssertTrue(ProfileHeroSignals.isShown(userId: "u1", avatarSize: 120))
    }

    func test_theHero_drawsTheCircleOfThePerson_andTheSignalsBesideIt() throws {
        let header = try source("Profile/UserProfileSheet+Header.swift")
        XCTAssertTrue(header.contains("circleUserId: isIdentityMuted || isCurrentUser ? nil : resolvedUserId"))
        XCTAssertTrue(header.contains("ProfileHeroSignals("))
        XCTAssertFalse(header.contains("ProfileAvatarListening("), "l'écoute passe par les signes, un seul site")
    }

    /// La batterie se pose EN HAUT À GAUCHE par-dessus le grand avatar, comme sur tous les avatars (spec « Tu as la
    /// charge ? » § 3) — jamais à côté de lui avec l'écoute.
    func test_theHero_putsTheBatteryTopLeadingOverTheAvatar_notBesideIt() throws {
        let header = try source("Profile/UserProfileSheet+Header.swift")
        let badge = try XCTUnwrap(header.range(of: "ProfileHeroBatteryBadge("), "la fiche ne pose pas sa batterie")
        let before = header[..<badge.lowerBound].suffix(80)
        XCTAssertTrue(before.contains(".overlay {"), "la batterie se pose par-dessus l'avatar")

        let signals = try source("Profile/ProfileHeroSignals.swift")
        let corner = try XCTUnwrap(signals.components(separatedBy: "struct ProfileHeroBatteryBadge").dropFirst().first)
        XCTAssertTrue(corner.contains(".avatarBadge(in: .topLeading, of: layout, holding: .battery)"),
                      "le coin haut, côté début : la place que la loi des badges donne à la batterie")
        let besideAvatar = try XCTUnwrap(signals.components(separatedBy: "struct ProfileHeroSignals: View").dropFirst().first?
            .components(separatedBy: "struct ProfileHeroBatteryBadge").first)
        XCTAssertFalse(besideAvatar.contains("ProfileBatteryLive("), "la batterie a quitté la ligne des signes")
    }

    func test_batteryBadge_isReadableOnTheLargeAvatar_andBounded() {
        let law = AvatarAdornments.Law.self
        XCTAssertTrue(AvatarBadgeLayout(footprint: 120).batteryShowsLevel)
        XCTAssertLessThanOrEqual(AvatarBadgeLayout(footprint: 400).batteryIconHeight,
                                 CGFloat(law.batteryMaxWidth / law.batteryBodyAspect))
        XCTAssertGreaterThanOrEqual(AvatarBadgeLayout(footprint: 10).batteryIconHeight,
                                    CGFloat(law.batteryMinWidth / law.batteryBodyAspect))
        XCTAssertLessThan(AvatarBadgeLayout(footprint: 120).overhang(at: .topLeading).width, 0,
                          "à cheval sur le coin haut gauche")
    }

    /// Repliée, l'écoute est une icône : la note et l'égaliseur, sans texte ; le toucher la déplie sur ce qui est
    /// écouté.
    func test_listening_isAnIconUntilExpanded() throws {
        let listening = try source("Profile/AvatarListeningSource.swift")
        XCTAssertFalse(listening.contains("ProfileListeningCopy.now)"))
        XCTAssertTrue(listening.contains("if isExpanded"))
    }

    private func source(_ path: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: root.appendingPathComponent("Sources/MeeshyUI/\(path)"), encoding: .utf8)
    }
}
