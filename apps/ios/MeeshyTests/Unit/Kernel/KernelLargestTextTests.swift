import MeeshySDK
import MeeshyUI
import SwiftUI
import XCTest
@testable import Meeshy

/// #26174 — au plus grand texte, l'en-tête, la barre de saisie et les filtres du Kernel restent entiers.
@MainActor
final class KernelLargestTextTests: XCTestCase {

    private func size(of view: some View, at type: DynamicTypeSize) -> CGSize {
        UIHostingController(rootView: view.dynamicTypeSize(type)).sizeThatFits(in: CGSize(width: 400, height: 400))
    }

    /// Le glyphe grandit avec le texte et s'arrête avant le bord de son disque, donc avant le bouton voisin.
    func test_aGlyph_neverOutgrowsItsDisc() {
        let bar = Image(systemName: "keyboard").font(.callout.weight(ComposerGlassDoors.glyphWeight)).modifier(DiscGlyphScale())
        let header = Image(systemName: "phone.fill").font(MeeshyFont.relative(MeeshyIconSize.xs, weight: .semibold)).modifier(DiscGlyphScale())
        let back = Image(systemName: "chevron.backward").font(MeeshyFont.relative(MeeshyIconSize.md, weight: .bold)).modifier(DiscGlyphScale())
        for (name, glyph, side) in [("barre", AnyView(bar), ComposerBarMetrics.controlSide), ("retour", AnyView(back), MeeshyControlSize.large),
                                    ("en-tête", AnyView(header), ConversationHeaderGlassGlyph.diameter)] {
            let largest = size(of: glyph, at: .accessibility5)
            XCTAssertGreaterThan(largest.height, size(of: glyph, at: .large).height, name)
            XCTAssertLessThanOrEqual(max(largest.width, largest.height), side, name)
        }
    }

    /// Le ⌄ de la barre, rendu, grandit jusqu'au plus grand texte courant, puis ne change plus d'un pixel.
    func test_foldButton_rendered_stopsGrowingBeforeTheEdgeOfItsDisc() throws {
        let photos = try [DynamicTypeSize.large, .xxxLarge, .accessibility5].map { type in
            let screen = RenderedScreen(LargestTextBar.bar(.light, isRecording: false).foldButton(LargestTextBar.fold).dynamicTypeSize(type),
                                        size: CGSize(width: 120, height: 120), hostSafeArea: false)
            defer { screen.dismount() }
            return try XCTUnwrap(screen.snapshotPNG())
        }
        XCTAssertNotEqual(photos[0], photos[1], "le glyphe suit le texte")
        XCTAssertEqual(photos[1], photos[2], "au-delà, il déborderait de son disque")
    }

    func test_everyDisc_holdsItsGlyph() throws {
        for (file, count) in [("Components/UniversalComposerBar+Toolbar.swift", 3), ("Components/ComposerSendButton.swift", 1),
                              ("Views/ConversationLayers/ConversationHeaderGlassGlyph.swift", 1),
                              ("Views/ConversationLayers/ConversationHeaderTalkieButton.swift", 1),
                              ("Views/ConversationLayers/ConversationHeaderBringButton.swift", 1),
                              ("Views/ConversationLayers/ConversationHeaderCallButton.swift", 1), ("Views/ConversationHeaderFlame.swift", 1),
                              ("Views/ConversationHelperViews.swift", 1)] {
            let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/\(file)"))
            XCTAssertEqual(source.components(separatedBy: ".modifier(DiscGlyphScale())").count - 1, count, file)
        }
    }

    /// La date du fil prend toute la largeur à ces tailles : elle se pose sous la flamme. Ailleurs, rien ne change.
    func test_theDate_sitsBelowTheFlame_atAccessibilitySizesOnly() {
        typealias Header = ConversationFloatingHeaderSection<EmptyView, EmptyView, EmptyView, EmptyView>
        XCTAssertEqual(Header.declaredBand(52, hanging: 84, isAccessibilitySize: true), 84)
        XCTAssertEqual(Header.declaredBand(52, hanging: 0, isAccessibilitySize: true), 52)
        XCTAssertEqual(Header.declaredBand(52, hanging: 84, isAccessibilitySize: false), 52)
    }

    // MARK: - L'en-tête et la barre RENDUS au plus grand texte

    private static let widths: [CGFloat] = [375, 402]

    /// Retour, appel, loupe et avatar tiennent dans l'écran sans se croiser, et la date du fil commence sous la flamme.
    func test_renderedHeader_atTheLargestText_keepsEveryControlApart_andTheDateUnderTheFlame() throws {
        for scheme in [ColorScheme.light, .dark] {
            for width in Self.widths {
                let bench = HeaderBench()
                let screen = render(FoldedHeader(bench: bench), named: "en-tete", scheme: scheme, width: width)
                defer { screen.dismount() }
                let row = try [FoldedHeader.back, FoldedHeader.call, FoldedHeader.search, FoldedHeader.avatar].map { label in
                    try XCTUnwrap(screen.frame(labeled: label), "\(label) — \(screen.labels)")
                }
                for frame in row { XCTAssertGreaterThanOrEqual(min(frame.width, frame.height), MeeshyControlSize.tapTarget - 0.5) }
                assertApart(row, within: width)
                let flame = try XCTUnwrap(screen.frame(of: "conversation.header.flame"))
                XCTAssertGreaterThanOrEqual(flame.minY, try XCTUnwrap(row.last).maxY - 0.5, "la flamme pend sous l'avatar")
                XCTAssertLessThanOrEqual(flame.maxX, width - MeeshySpacing.xs, "la flamme ne touche pas le bord de l'écran")
                XCTAssertGreaterThanOrEqual(bench.band, flame.maxY - 1, "la date se pose sous la flamme")
            }
        }
    }

    /// Au repos, le micro et la caméra gardent leur disque à côté du champ. Pendant une prise, le repli garde le sien.
    func test_renderedComposerBar_atTheLargestText_keepsEveryDiscApart() throws {
        let microphone = String(localized: "composer.a11y.startRecording", defaultValue: "Enregistrer un message vocal", bundle: .main)
        let camera = String(localized: "composer.attach.camera", defaultValue: "Caméra", bundle: .main)
        for scheme in [ColorScheme.light, .dark] {
            for width in Self.widths {
                let resting = render(LargestTextBar(isRecording: false), named: "barre", scheme: scheme, width: width)
                defer { resting.dismount() }
                let discs = try [microphone, camera].map { label in
                    let frame = try XCTUnwrap(resting.frame(labeled: label), "\(label) — \(resting.labels)")
                    return CGRect(x: frame.midX - ComposerBarMetrics.controlSide / 2, y: frame.minY,
                                  width: ComposerBarMetrics.controlSide, height: frame.height)
                }
                assertApart([discs[0], try XCTUnwrap(resting.frame(of: ComposerFieldCapsule.accessibilityID)), discs[1]], within: width)

                let recording = render(LargestTextBar(isRecording: true), named: "barre-prise", scheme: scheme, width: width)
                defer { recording.dismount() }
                let fold = try XCTUnwrap(recording.frame(labeled: LargestTextBar.fold.label), "\(recording.labels)")
                XCTAssertGreaterThanOrEqual(fold.width, MeeshyControlSize.tapTarget - 0.5)
                assertApart([fold], within: width)
            }
        }
    }

    private func render(_ view: some View, named name: String, scheme: ColorScheme, width: CGFloat) -> RenderedScreen {
        let screen = RenderedScreen(view.background(MeeshyColors.backgroundPrimary(isDark: scheme == .dark))
            .environment(\.colorScheme, scheme).environment(\.meeshyForceReduceMotion, true).dynamicTypeSize(.accessibility5),
            size: CGSize(width: width, height: 500), hostSafeArea: false)
        RunLoop.main.run(until: Date().addingTimeInterval(0.5))
        if let photo = screen.snapshotPNG().flatMap(UIImage.init(data:)) {
            let attachment = XCTAttachment(image: photo)
            attachment.name = "\(name)-\(Int(width))-\(scheme == .dark ? "sombre" : "clair")"
            attachment.lifetime = .keepAlways
            add(attachment)
        }
        return screen
    }

    private func assertApart(_ row: [CGRect], within width: CGFloat, line: UInt = #line) {
        for frame in row {
            XCTAssertGreaterThanOrEqual(frame.minX, -0.5, line: line)
            XCTAssertLessThanOrEqual(frame.maxX, width + 0.5, line: line)
        }
        for (left, right) in zip(row, row.dropFirst()) { XCTAssertLessThanOrEqual(left.maxX, right.minX + 0.5, line: line) }
    }

    /// « Récents » se lit en entier, au-dessus de « Réglages », dans l'écran.
    func test_kernelFilters_areWhole_andSettingsHaveTheirOwnLine() throws {
        let width: CGFloat = 402
        for scheme in [ColorScheme.light, .dark] {
            let screen = RenderedScreen(KernelHomeChipsBar(selected: .recents, onShow: { _ in }, onSettings: {})
                .environment(\.colorScheme, scheme).dynamicTypeSize(.accessibility5), size: CGSize(width: width, height: 400))
            let recents = try XCTUnwrap(screen.frame(labeledPrefix: KernelHomeCopy.recents))
            let settings = try XCTUnwrap(screen.frame(of: KernelHomeChipsBar.settingsIdentifier))
            XCTAssertGreaterThanOrEqual(recents.minX, 0)
            XCTAssertLessThanOrEqual(recents.maxX, width)
            XCTAssertLessThanOrEqual(recents.maxY, settings.minY + 0.5)
            XCTAssertLessThanOrEqual(settings.maxX, width)
            for frame in [recents, settings] { XCTAssertGreaterThanOrEqual(frame.height, 43.5) }
            screen.dismount()
        }
    }
}

@MainActor
private final class HeaderBench {
    var band: CGFloat = 0
}

/// L'en-tête replié d'une conversation, fait de ses vraies pièces ; l'appel n'a que son glyphe, pour ne rien demander au réseau.
private struct FoldedHeader: View {
    static let call = "appel"
    static let avatar = "avatar"
    private static let unread = 120
    static var back: String { String(format: String(localized: "a11y.back.with_unread", bundle: .main), unread) }
    static var search: String { String(localized: "conversation.view.search_in_conversation", bundle: .main) }

    let bench: HeaderBench
    private let accent = MeeshyColors.indigo400Hex
    private let secondary = MeeshyColors.indigo600Hex
    private let layout = ConversationHeaderLayout.resolve(previewMode: false, showOptions: false)
    private let streak = ConversationEngagementSnapshot(conversationId: "plus-grand-texte", totalPoints: 1_200, todayPoints: 340, streakDays: 12,
                                                        day: ConversationEngagementSnapshot.dayString(for: Date()))

    var body: some View {
        ConversationFloatingHeaderSection(
            isAnonymous: false, isTyping: false, showSearch: false, showOptions: false, hidesHeaderActions: false,
            hidesBandForScroll: false, measuresBandHeight: layout.measuresBandHeight,
            anonymousBar: { EmptyView() }, typingBar: { EmptyView() }, expandedBand: { band }, searchBar: { EmptyView() },
            onBandHeightChange: { bench.band = $0 }, onHangingBottomChange: { _ in }
        )
    }

    private var band: some View {
        ConversationExpandedHeaderBand(
            layout: layout,
            backButton: { ThemedBackButton(color: accent, secondaryColor: secondary, unreadCount: Self.unread) {} },
            midContent: { ConversationHeaderMidContent(layout: layout, titleAndTags: { EmptyView() }, actionButtons: { actions }) },
            avatar: { avatarButton },
            background: { ConversationHeaderGlass(shape: layout.glassShape, accentColor: accent, secondaryColor: secondary) },
            share: { EmptyView() }
        )
    }

    private var actions: some View {
        ConversationHeaderActionsCluster(
            callButtons: {
                Button {} label: { ConversationHeaderGlassGlyph(systemName: "phone.fill", accentColor: accent, secondaryColor: secondary) }
                    .accessibilityLabel(Self.call)
            },
            searchButton: { ConversationHeaderSearchButton(accentColor: accent, secondaryColor: secondary) {} }
        )
    }

    private var avatarButton: some View {
        Button {} label: { Circle().fill(MeeshyColors.brandPrimary).frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget) }
            .accessibilityLabel(Self.avatar)
            .modifier(HeaderFlameDecoration(conversationId: streak.conversationId, seed: streak, headerExpanded: false, dismissed: false,
                                            avatarDiameter: MeeshyControlSize.tapTarget, onDismiss: {}, onOpenGame: {}))
    }
}

/// La barre de saisie telle qu'un hôte la monte, avec un repli qui survit à la prise.
private struct LargestTextBar: View {
    static let fold = ComposerFoldControl(symbol: "chevron.down", label: "replier", survivesRecording: true, action: {})
    let isRecording: Bool
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        VStack(spacing: 0) {
            Spacer()
            Self.bar(scheme == .dark ? .dark : .light, isRecording: isRecording)
        }
    }

    static func bar(_ style: UniversalComposerBar.Style, isRecording: Bool) -> UniversalComposerBar {
        UniversalComposerBar(
            style: style,
            mode: .message,
            foldControl: fold,
            selectedLanguage: "fr",
            onStartRecording: {},
            onStopRecordingToAttachment: {},
            onSendRecording: {},
            onCancelRecording: {},
            externalIsRecording: isRecording,
            externalRecordingDuration: isRecording ? 3 : 0,
            addPanelSeed: .open,
            onPhotoLibrary: {},
            onCamera: {}
        )
    }
}
