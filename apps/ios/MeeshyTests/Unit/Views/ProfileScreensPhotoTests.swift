import XCTest
import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// Les photos des profils épurés (#24049), en clair et en sombre, sur des modèles de test et sans réseau : l'état de
/// « Ma position » (une icône, un mot) et qui voit ma ville ; la ligne d'un ami, où le cercle n'est plus écrit à côté
/// de l'avatar qui le porte ; l'aperçu d'un ami, où la batterie n'est montrée que sur l'avatar ; les deux accords de
/// « Notre lien » ; et « Dernières infos », dont les tuiles ne répètent plus l'âge que l'en-tête date.
@MainActor
final class ProfileScreensPhotoTests: XCTestCase {

    private static let screen = CGSize(width: 402, height: 874)
    private static let accentHex = "6366F1"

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

    private func page<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xl) {
            content()
            Spacer(minLength: 0)
        }
        .padding(MeeshySpacing.lg)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Color(uiColor: .systemBackground))
    }

    // MARK: - Les modèles photographiés

    private func friend() -> FriendRequestUser {
        FriendRequestUser(id: "awa", username: "awa", displayName: "Awa Diallo")
    }

    private func servedBattery() -> BatteryReaderState {
        BatteryReaderState(userId: "awa", phase: .low, level: 12, charging: false, lowPower: false, measuredAt: Date())
    }

    private func bloodDistance() -> BloodDistanceState {
        let now = Date()
        return BloodDistanceState(userId: "awa", distance: BloodDistanceValue(meters: 3_200, bucket: .km),
                                  measuredAt: now.addingTimeInterval(-60), expiresAt: now.addingTimeInterval(600))
    }

    private func live() -> FriendLiveSignals {
        var live = FriendLiveSignals()
        live.battery = servedBattery()
        live.distance = bloodDistance()
        return live
    }

    private func detail() -> [FriendRowDetail.Part] {
        let now = Date()
        return FriendRowDetail.parts(circle: .blood, distance: bloodDistance(), presence: .offline,
                                     lastActiveAt: now.addingTimeInterval(-2 * 3_600), at: now)
    }

    private func ourCircle() -> OurCircleSummary {
        OurCircleSummary(common: .close, mine: .blood, theirs: .exactly(.close), since: nil, next: .blood,
                         opened: OurCircleSummary.opened(at: .close), nextOpens: OurCircleSummary.addedBy(.blood),
                         missing: .theirGrant(.blood))
    }

    // MARK: - Ce qui est photographié

    /// Les trois états de « Ma position », tels que la face Actions les pose, puis ma ville au repos.
    private func myProfileRows() -> some View {
        let states = [ProfileActionsCopy.positionStatus(recipients: 0, isGhost: false),
                      ProfileActionsCopy.positionStatus(recipients: 3, isGhost: false),
                      ProfileActionsCopy.positionStatus(recipients: 3, isGhost: true)]
        return page {
            VStack(spacing: 0) {
                ForEach(Array(states.enumerated()), id: \.offset) { index, status in
                    MeeshyToggleRow(
                        content: MeeshyToggleRowContent(title: ProfileActionsCopy.positionTitle, accessory: .chevron,
                                                        showsDivider: index > 0, titleAccessoryLabel: status.spoken),
                        action: {},
                        leading: { MeeshyToggleRowSymbol(MeeshySymbol.pin) },
                        titleAccessory: { ProfilePositionStatusTag(status: status) },
                        trailing: { MeeshyToggleRowNoSlot() }
                    )
                }
            }
            .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg), tone: .theme)
            VStack(spacing: 0) {
                ProfileCityField(isEditing: false, city: .constant("Dakar"), circle: .constant(.friend),
                                 accentColor: Self.accentHex)
                ProfileCityField(isEditing: false, city: .constant("Dakar"), circle: .constant(nil),
                                 accentColor: Self.accentHex)
            }
            .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg), tone: .theme)
        }
    }

    /// La ligne d'un ami, recomposée de ses pièces (l'avatar et sa pastille de cercle, la flamme, la ligne de détail,
    /// les deux gestes) : la ligne entière pose un menu qui nomme les singletons de l'app.
    private func friendRow(isDark: Bool) -> some View {
        let user = friend()
        return page {
            HStack(spacing: MeeshySpacing.sm) {
                HStack(spacing: FriendRowLayout.identityGap(avatarSize: FriendRowLayout.avatarSize)) {
                    MeeshyAvatar(name: user.shownName, context: FriendRowLayout.avatarContext,
                                 accentColor: DynamicColorGenerator.colorForName(user.shownName),
                                 presenceState: .offline, circleUserId: user.id)
                        .overlay(alignment: .topLeading) {
                            BatteryGlyph(state: servedBattery(), size: BatteryGlyph.size(onAvatar: FriendRowLayout.avatarSize))
                                .equatable()
                                .modifier(AvatarBatteryPlacement(avatarSize: FriendRowLayout.avatarSize))
                        }
                    VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                        HStack(spacing: MeeshySpacing.xs) {
                            Text(verbatim: user.shownName).font(.subheadline.weight(.semibold))
                            FriendFlamePill(days: 12).equatable()
                        }
                        Text(verbatim: "@\(user.username)").font(.caption.weight(.medium)).foregroundStyle(.secondary)
                        FriendRowDetailLine(parts: FriendRowDetail.shown(detail()), isDark: isDark).equatable()
                    }
                    Spacer(minLength: MeeshySpacing.xs)
                }
                FriendReachButtons(userId: user.id, name: user.shownName, onReach: { _ in })
            }
            .environment(\.avatarCircleLevels, AvatarCircleLevels([user.id: .blood]))
        }
    }

    private func friendPreview() -> some View {
        page {
            FriendPreviewCard(friend: friend(), moodEmoji: nil, presence: .offline, circle: .blood, flameDays: 12,
                              live: live())
                .environment(\.avatarCircleLevels, AvatarCircleLevels(["awa": .blood]))
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.lg))
        }
    }

    private func ourCircleBars() -> some View {
        let summary = ourCircle()
        return page {
            OurCircleGrantBars(summary: summary, theirName: "Awa Diallo", myName: "Moi", theirAccentHex: nil,
                               myAccentHex: Self.accentHex, theirFace: OurCircleFace(), myFace: OurCircleFace(),
                               theirTint: OurCircleTint.person(nil, level: summary.common),
                               myTint: OurCircleTint.person(Self.accentHex, level: summary.mine))
        }
    }

    private func staleBoard() -> ProfileLiveBoard {
        ProfileLiveBoard(place: ProfileLiveBoard.Place(name: "Alfama", detail: "Quartier"),
                         battery: ProfileLiveBoard.Battery(level: 64, isCharging: false), phone: nil, mood: "😌",
                         staleAge: 3 * 3_600)
    }

    private func lastNews() -> some View {
        page {
            ProfileLiveBoardView(board: staleBoard(), now: Date(), tint: MeeshyColors.indigo500, map: EmptyView?.none,
                                 onOpenMap: nil)
        }
    }

    // MARK: - Mon profil

    func test_monProfil_positionEtVille_clair() throws {
        try photograph(myProfileRows(), named: "profil-moi-position-ville-clair", style: .light)
    }

    func test_monProfil_positionEtVille_sombre() throws {
        try photograph(myProfileRows(), named: "profil-moi-position-ville-sombre", style: .dark)
    }

    // MARK: - Les amis

    func test_ami_ligne_clair() throws {
        try photograph(friendRow(isDark: false), named: "profil-ami-ligne-clair", style: .light)
    }

    func test_ami_ligne_sombre() throws {
        try photograph(friendRow(isDark: true), named: "profil-ami-ligne-sombre", style: .dark)
    }

    func test_ami_apercu_clair() throws {
        try photograph(friendPreview(), named: "profil-ami-apercu-clair", style: .light)
    }

    func test_ami_apercu_sombre() throws {
        try photograph(friendPreview(), named: "profil-ami-apercu-sombre", style: .dark)
    }

    // MARK: - Notre lien

    func test_notreLien_accords_clair() throws {
        try photograph(ourCircleBars(), named: "profil-notre-lien-accords-clair", style: .light)
    }

    func test_notreLien_accords_sombre() throws {
        try photograph(ourCircleBars(), named: "profil-notre-lien-accords-sombre", style: .dark)
    }

    // MARK: - Le profil d'un autre

    func test_autre_dernieresInfos_clair() throws {
        try photograph(lastNews(), named: "profil-autre-dernieres-infos-clair", style: .light)
    }

    func test_autre_dernieresInfos_sombre() throws {
        try photograph(lastNews(), named: "profil-autre-dernieres-infos-sombre", style: .dark)
    }

    // MARK: - Ce que les photos montrent

    func test_lignePhotographiee_ecritDistanceEtFraicheur_jamaisLeCercle() {
        let parts = detail()
        let shown = FriendRowDetail.shown(parts)

        XCTAssertEqual(parts.count, 3, "VoiceOver dit le cercle, la distance et la fraîcheur")
        XCTAssertEqual(shown.count, 2, "la ligne n'écrit que la distance et la fraîcheur")
        XCTAssertFalse(shown.contains { part in
            if case .lastSeen = part { return false }
            if case .distance = part { return false }
            return true
        })
    }

    func test_apercuPhotographie_montreLaBatterieSurLAvatarSeul() {
        let facts = FriendPreviewFacts.make(circle: .blood, live: live(), pin: nil, place: nil, me: nil, now: Date(),
                                            locale: Locale(identifier: "fr_FR"))

        XCTAssertNil(facts.detail, "ni cercle écrit, ni position servie")
        XCTAssertEqual(facts.distance, BloodDistanceWording.figure(bloodDistance().distance, locale: Locale(identifier: "fr_FR")))
        XCTAssertNil(facts.motion)
        XCTAssertNil(facts.listening)
    }

    func test_positionPhotographiee_tientEnUneIconeEtUnMot() {
        let nobody = ProfileActionsCopy.positionStatus(recipients: 0, isGhost: false)
        let seen = ProfileActionsCopy.positionStatus(recipients: 3, isGhost: false)
        let paused = ProfileActionsCopy.positionStatus(recipients: 3, isGhost: true)

        XCTAssertEqual([nobody.systemImage, seen.systemImage, paused.systemImage], ["eye.slash", "eye", "theatermasks"])
        [nobody, seen, paused].forEach { status in
            XCTAssertLessThanOrEqual(status.text.split(separator: " ").count, 2, status.text)
            XCTAssertGreaterThan(status.spoken.count, status.text.count, "la phrase reste à VoiceOver")
        }
    }
}
