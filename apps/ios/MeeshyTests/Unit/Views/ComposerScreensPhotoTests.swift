import XCTest
import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// Les photos du composer (#25896), sous un système clair puis sombre, sur des modèles de test, sans réseau ni caméra :
/// la scène au repos, un objet sélectionné, le menu d'appui long, un ajout en cours et en échec, le dessin, les
/// réglages d'un média et d'un texte, les transitions, l'audience, les hashtags et la frise. Le composer reste sombre
/// dans les deux cas. Ce fichier ne lit que des vues qui existent avant et après la passe : la même suite, jouée sur
/// `dev` puis sur la branche, donne la paire avant/après.
@MainActor
final class ComposerScreensPhotoTests: XCTestCase {

    private static let screen = CGSize(width: 402, height: 874)
    private static let styles: [(UIUserInterfaceStyle, String)] = [(.light, "clair"), (.dark, "sombre")]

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

    private func photographBothStyles<Content: View>(_ content: Content, screen: String) throws {
        for (style, suffix) in Self.styles {
            try photograph(content, named: "composer-\(screen)-\(suffix)", style: style)
        }
    }

    /// Une scène fictive, peinte par SwiftUI : le verre a besoin d'un fond qui varie.
    private var backdrop: some View {
        ZStack {
            MeeshyColors.indigo950
            LinearGradient(colors: [MeeshyColors.indigo400, MeeshyColors.warning, MeeshyColors.indigo900],
                           startPoint: .topLeading, endPoint: .bottomTrailing)
                .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                .padding(8)
            Text(verbatim: "Un week-end à la mer")
                .font(.title.weight(.bold))
                .foregroundStyle(.white)
        }
        .ignoresSafeArea()
    }

    private func onScene<Content: View>(alignment: Alignment = .bottom, _ content: Content) -> some View {
        ZStack(alignment: alignment) {
            backdrop
            content
        }
    }

    private func onPlateau<Content: View>(_ content: Content) -> some View {
        ZStack(alignment: .top) {
            MeeshyColors.indigo950.ignoresSafeArea()
            content
        }
    }

    private func state(objectIsSelected: Bool = false) -> ComposerRestChrome.State {
        var state = ComposerRestChrome.State(toolIsOpen: false, writesText: false, cameraIsArmed: false,
                                             bottomPanelIsOpen: false, timelineIsOpen: false)
        state.objectIsSelected = objectIsSelected
        return state
    }

    // MARK: - Les écrans

    func test_sceneAtRest() throws {
        let slides = [StorySlide(id: "s1", order: 0), StorySlide(id: "s2", order: 1)]
        let rail = ComposerSlideRail(slides: slides, currentIndex: 0, slideImages: [:], loadedImages: [:],
                                     onSelect: { _ in }, onDelete: { _ in }, canAdd: true, onAdd: {})
        let chrome = ComposerSceneOverlayChrome(
            state: state(), slideRow: AnyView(rail), slideCount: slides.count,
            onClose: {}, onUndo: {}, onRedo: {},
            tools: ComposerRestTool.allCases.filter { $0 != .camera }, onTool: { _ in },
            moreMenu: AnyView(ComposerSceneRoundGlyph(symbol: ComposerRestTool.more.symbol)))
        try photographBothStyles(onScene(alignment: .top, chrome), screen: "scene-au-repos")
    }

    func test_selectedObject() throws {
        let column = ComposerSelectionColumn(level: .actions,
                                             items: ComposerSelectionAction.allCases.map(ComposerEditRailItem.action),
                                             lit: [.action(.modify)], onItem: { _ in })
        let chrome = ComposerSceneOverlayChrome(state: state(objectIsSelected: true),
                                                onClose: {}, onUndo: {}, onRedo: {}, selection: column)
        try photographBothStyles(onScene(alignment: .top, chrome), screen: "objet-selectionne")
    }

    func test_contextMenu() throws {
        let menu = ComposerSceneContextMenu(title: nil,
                                            entries: ComposerSceneMenu.entries(objectActions: [.edit, .duplicate, .delete]),
                                            plateauTint: MeeshyColors.indigo950,
                                            onSelect: { _ in }, onDismiss: {})
        try photographBothStyles(onScene(alignment: .center, menu), screen: "menu-appui-long")
    }

    func test_intake() throws {
        let intake = ComposerSceneIntake.starting(kind: .media, total: 3, isOffline: false, foundsScene: true)
        let ghosts = VStack(spacing: 24) {
            ComposerSceneIntakeGhost(intake: intake.advanced(done: 2),
                                     onCancel: {}, onRetry: {}, onDismissFailure: {})
                .frame(height: 420)
            ComposerSceneIntakeGhost(intake: intake.failing(),
                                     onCancel: {}, onRetry: {}, onDismissFailure: {})
                .frame(height: 160)
        }
        .padding(24)
        try photographBothStyles(onScene(alignment: .center, ghosts), screen: "ajout-en-cours")
    }

    func test_drawing() throws {
        let bar = ComposerDrawingBar(brush: .pen, expanded: nil, canUndo: true, onItem: { _ in })
            .padding(.bottom, 24)
        try photographBothStyles(onScene(bar), screen: "dessin")
    }

    func test_objectSettings() throws {
        let viewModel = StoryComposerViewModel()
        var media = StoryMediaObject(id: "photo-de-test", kind: .image, aspectRatio: 1.5)
        media.measuredAspectRatio = 1.5
        let text = StoryTextObject(id: "texte-de-test", text: "Un week-end à la mer")
        let settings = VStack(alignment: .leading, spacing: 32) {
            ComposerMediaCropPads(viewModel: viewModel, media: media)
            ComposerMediaLookPanel(viewModel: viewModel, mediaId: media.id)
            ComposerSharedPalette(targets: [.text, .border, .frame], textObject: .constant(text))
        }
        .padding(16)
        .environment(\.colorScheme, .dark)
        try photographBothStyles(onPlateau(settings), screen: "reglages")
    }

    func test_transitions() throws {
        let carousel = ComposerSceneEffectCarousel(effect: .opening, plateauTint: MeeshyColors.indigo950, onClose: {}) {
            ComposerSceneTransitionRows(opening: nil, closing: nil) { _ in }
        }
        try photographBothStyles(onScene(carousel), screen: "transitions")
    }

    func test_audience() throws {
        let sheet = ComposerAudienceSheet(offered: PostVisibility.composerSelectableCases,
                                          selection: .constant(.public),
                                          selectedUserIds: [], references: [],
                                          hashtags: ["voyage", "mer", "weekend"],
                                          onChooseUsers: { _ in }, onRemoveHashtag: { _ in }, onClose: {})
            .environment(\.colorScheme, .dark)
        try photographBothStyles(onPlateau(sheet), screen: "audience")
    }

    func test_hashtags() throws {
        let sheet = ComposerHashtagSheet(current: ["voyage", "mer"],
                                         trending: [APIHashtag(tag: "weekend", usageCount: 12),
                                                    APIHashtag(tag: "photo", usageCount: 8),
                                                    APIHashtag(tag: "amis", usageCount: 5)],
                                         onToggle: { _ in })
            .environment(\.colorScheme, .dark)
        try photographBothStyles(onPlateau(sheet), screen: "hashtags")
    }

    func test_timelineStrip() throws {
        let viewModel = StoryComposerViewModel()
        var slide = viewModel.currentSlide
        slide.effects.textObjects = [StoryTextObject(id: "texte-de-test", text: "Un week-end à la mer")]
        viewModel.currentSlide = slide
        viewModel.openTimelinePanel()
        viewModel.timelineViewModel.selectClip(id: "texte-de-test")
        defer { viewModel.shutdownTimelineIfNeeded() }
        let strip = ComposerSceneFrise(timeline: viewModel.timelineViewModel, plateauTint: MeeshyColors.indigo950)
            .environment(\.colorScheme, .dark)
            .padding(16)
        try photographBothStyles(onScene(strip), screen: "frise")
    }
}
