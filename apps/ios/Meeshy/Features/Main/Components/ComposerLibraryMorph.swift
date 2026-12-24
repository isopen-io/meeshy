import SwiftUI
import PhotosUI
import MeeshySDK
import MeeshyUI

/// **Ce que l'hôte sert de la photothèque montée dans le panneau** : ce qui y paraît déjà coché, et ce qu'il fait du
/// choix. Une boîte à identité STABLE dans l'environnement : la barre ne se réévalue pas à chaque passe de l'hôte.
@MainActor
final class ComposerInlineLibrary {
    private(set) var limit: Int?
    private(set) var matching: PHPickerFilter = .any(of: [.images, .videos])
    private(set) var prepare: ([String]) -> [String] = { $0 }
    private(set) var receive: ([PhotosPickerItem]) -> Void = { _ in }

    nonisolated deinit {}

    /// `prepare` rend les assets à cocher : ceux que la zone tient déjà, puis la sélection de la grille.
    func serving(limit: Int?, matching: PHPickerFilter = .any(of: [.images, .videos]),
                 prepare: @escaping ([String]) -> [String] = { $0 },
                 receive: @escaping ([PhotosPickerItem]) -> Void) -> ComposerInlineLibrary {
        self.limit = limit
        self.matching = matching
        self.prepare = prepare
        self.receive = receive
        return self
    }

    /// Apple ne laisse monter sa photothèque dans une vue que depuis iOS 17 ; avant, la grille de Meeshy grandit.
    static var isSupported: Bool {
        if #available(iOS 17.0, *) { return true }
        return false
    }
}

private struct ComposerInlineLibraryKey: EnvironmentKey {
    static let defaultValue: ComposerInlineLibrary? = nil
}

extension EnvironmentValues {
    var composerInlineLibrary: ComposerInlineLibrary? {
        get { self[ComposerInlineLibraryKey.self] }
        set { self[ComposerInlineLibraryKey.self] = newValue }
    }
}

/// **L'état de la transformation**, hors de la barre : elle le tient, seules la photothèque et sa rangée l'observent.
@MainActor
final class ComposerLibraryMorph: ObservableObject {
    @Published private(set) var isMounted = false
    @Published var items: [PhotosPickerItem] = []
    @Published private(set) var headerHeight: CGFloat = 0
    /// La photothèque a pris la place de la grille.
    @Published private(set) var isShown = false
    /// La forme d'avant la transformation, hauteur comprise : « Ajouter » y ramène.
    private(set) var origin = ComposerPanelDetent.medium
    private(set) var originTrack = ComposerPanelHandleTrack()
    private var primed: [PhotosPickerItem] = []

    nonisolated deinit {}

    /// Un choix en cours : ce qui est coché n'est plus ce que l'hôte avait coché.
    var hasChanges: Bool { items != primed }

    /// Retient la forme que le plein écran quitte, pour y redescendre ; quel que soit l'onglet.
    func remember(leaving detent: ComposerPanelDetent, _ track: ComposerPanelHandleTrack) {
        guard detent != .whole else { return }
        origin = detent
        originTrack = track
        originTrack.interrupt()
    }

    func show() {
        if !isShown { isShown = true }
    }

    func hide() {
        if isShown { isShown = false }
    }

    /// Monte la photothèque ; un choix commencé puis redescendu est retrouvé tel quel.
    func mount(_ library: ComposerInlineLibrary, selection: [String]) {
        if !isMounted || !hasChanges {
            let checked = library.prepare(selection).map { PhotosPickerItem(itemIdentifier: $0) }
            if checked != primed || !isMounted { primed = checked; items = checked }
        }
        if !isMounted { isMounted = true }
    }

    func measure(header height: CGFloat) {
        let rounded = height.rounded() // un écart infime pendant l'animation ne relance aucune mise en page
        if rounded != headerHeight { headerHeight = rounded }
    }

    /// « Ajouter » : le choix part à l'hôte, la photothèque repart de rien.
    func confirm(to library: ComposerInlineLibrary) {
        let picked = items
        library.receive(picked)
        items = []
        primed = []
        isShown = false
        isMounted = false
    }

    func reset() {
        guard isMounted || !items.isEmpty else { return }
        items = []
        primed = []
        isShown = false
        isMounted = false
    }
}

/// **La photothèque d'Apple DANS le panneau** (#26142) : elle garde sa taille finale et paraît d'une seule animation.
/// Son choix Photos / Collections tient lieu de titre (#26178) ; la croix et « Ajouter » l'encadrent.
struct ComposerLibraryMorphLayer: View {
    @ObservedObject var morph: ComposerLibraryMorph
    let library: ComposerPanelLibrary
    let wholeHeight: CGFloat
    let motion: ComposerPanelMotion

    var body: some View {
        if #available(iOS 17.0, *), morph.isMounted {
            Color.clear
                .overlay(alignment: .top) {
                    picker
                        .frame(height: max(0, wholeHeight - morph.headerHeight))
                        .overlay(alignment: .top) { ComposerLibraryTitleSides(morph: morph, library: library, motion: motion) }
                        .opacity(morph.isShown ? 1 : 0)
                        .offset(y: morph.isShown || motion.stage.reduceMotion ? 0 : MeeshySpacing.xxl)
                }
                .clipped()
                .padding(.top, morph.headerHeight)
                .allowsHitTesting(morph.isShown)
                .accessibilityHidden(!morph.isShown)
        }
    }

    @available(iOS 17.0, *)
    private var picker: some View {
        PhotosPicker(selection: $morph.items, maxSelectionCount: library.source.limit, selectionBehavior: .continuousAndOrdered,
                     matching: library.source.matching, preferredItemEncoding: .current, photoLibrary: .shared()) { EmptyView() }
            .photosPickerStyle(.inline)
            .photosPickerDisabledCapabilities(.selectionActions)
    }
}

/// Les deux côtés du choix Photos / Collections : la croix ferme tout, « Ajouter » joint, et le reste tire le panneau.
/// Le milieu laisse passer le toucher jusqu'au contrôle d'Apple, qui le garde : on ne tire pas depuis lui.
struct ComposerLibraryTitleSides: View {
    @ObservedObject var morph: ComposerLibraryMorph
    let library: ComposerPanelLibrary
    let motion: ComposerPanelMotion

    /// La rangée du contrôle d'Apple, mesurée au simulateur : 64 pt de haut, son contrôle au milieu.
    static let rowHeight: CGFloat = 64
    static let controlWidth: CGFloat = 200
    /// Dans un album, Apple pose son bouton retour à gauche du titre : cette place lui reste.
    static let backWidth: CGFloat = 56

    var body: some View {
        HStack(spacing: 0) {
            HStack(spacing: 0) {
                Color.clear.frame(width: Self.backWidth).allowsHitTesting(false)
                side { EmptyView() }
            }
            .frame(maxWidth: .infinity)
            Color.clear.frame(width: Self.controlWidth).allowsHitTesting(false)
            side { action }
                .frame(maxWidth: .infinity)
        }
        .padding(.horizontal, MeeshySpacing.sm)
        .frame(height: Self.rowHeight)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    /// Rien de coché : fermer. Des photos cochées : les ajouter, à la même place.
    @ViewBuilder private var action: some View {
        if morph.hasChanges {
            MeeshyButton(morph.items.count.formatted(), systemImage: "plus", kind: .primary, size: .s36) {
                motion.add(from: library)
            }
            .accessibilityLabel(ComposerAddPanelVerbLaw.Action.attach(count: morph.items.count).title)
            .transition(.opacity)
        } else {
            Button(action: motion.onClose) {
                Image(systemName: "xmark")
                    .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                    .foregroundStyle(MeeshyColors.brandPrimary)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .accessibilityLabel(String(localized: "common.close", defaultValue: "Fermer", bundle: .main))
            .transition(.opacity)
        }
    }

    private func side<Content: View>(@ViewBuilder content: () -> Content) -> some View {
        ComposerTouchSurface()
            .overlay(alignment: .trailing) { content() }
            .meeshyPanelHandle(motion.handle)
    }
}

/// Une vraie vue sous le doigt, voilée de 2 % : au-dessus de la photothèque, qui vit dans un autre processus, une zone où
/// rien n'est dessiné laisse passer le toucher (mesuré au simulateur, #26178).
private struct ComposerTouchSurface: UIViewRepresentable {
    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        view.backgroundColor = UIColor.white.withAlphaComponent(0.02)
        view.isAccessibilityElement = false
        return view
    }

    func updateUIView(_ uiView: UIView, context: Context) {}
}
