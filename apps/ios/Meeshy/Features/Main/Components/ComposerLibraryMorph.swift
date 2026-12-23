import SwiftUI
import PhotosUI
import MeeshySDK
import MeeshyUI

/// **Le panneau d'ajout DEVIENT la photothèque d'Apple** (#26142). Au-delà des trois quarts de l'écran, la grille de
/// Meeshy laisse place, sous le doigt, à la photothèque du système montée DANS le panneau : jamais une feuille
/// par-dessus. Redescendre refait le chemin inverse, la grille est revenue à la hauteur où elle était partie. Au
/// relâcher la hauteur ne bouge pas : seul le contenu finit sa transition. Loi pure.
nonisolated enum ComposerLibraryMorphLaw {
    /// La hauteur de la zone — panneau et barre — où la transformation commence, en part de la fenêtre.
    static let startRatio: CGFloat = 0.75
    /// La course sur laquelle elle s'accomplit.
    static let span: CGFloat = 96
    /// Ce qu'il faut tirer au-delà du début pour que le relâcher aille au bout.
    static let commit: CGFloat = 16
    /// La photothèque se monte un peu avant de paraître : elle est prête quand le doigt franchit le seuil.
    static let warmUp: CGFloat = 140

    /// Où la transformation commence en montant : aux trois quarts, ou là où la grille reposait déjà plus haut.
    static func start(resting: CGFloat, in detents: ComposerPanelDetents) -> CGFloat {
        max(detents.startZone(ratio: startRatio), detents.zone(at: resting))
    }

    /// De 0 (la grille) à 1 (la photothèque). Sous le doigt, la hauteur décide ; au repos, l'une ou l'autre.
    static func progress(height: CGFloat, resting: CGFloat, isDragging: Bool, isShown: Bool,
                         in detents: ComposerPanelDetents) -> CGFloat {
        guard detents.offered.contains(.whole) else { return 0 }
        guard isDragging else { return isShown ? 1 : 0 }
        let zone = detents.zone(at: height)
        let threshold = detents.startZone(ratio: startRatio)
        let begins = isShown ? threshold : start(resting: resting, in: detents)
        let ends = isShown ? min(threshold + span, detents.zone(at: resting)) : min(begins + span, detents.zone(.whole))
        guard ends > begins else { return zone >= ends && isShown ? 1 : 0 }
        return min(max((zone - begins) / (ends - begins), 0), 1)
    }

    /// Le contenu où finit la transition au relâcher ; la hauteur, elle, ne change pas.
    static func shows(height: CGFloat, resting: CGFloat, isShown: Bool, in detents: ComposerPanelDetents) -> Bool {
        guard detents.offered.contains(.whole) else { return false }
        let zone = detents.zone(at: height)
        return isShown ? zone > detents.startZone(ratio: startRatio) : zone >= start(resting: resting, in: detents) + commit
    }

    static func warmsUp(height: CGFloat, resting: CGFloat, in detents: ComposerPanelDetents) -> Bool {
        detents.offered.contains(.whole) && detents.zone(at: height) >= start(resting: resting, in: detents) - warmUp
    }

    /// VoiceOver ne glisse pas : au-dessus de la moyenne, la photothèque entière ; en descendant, la forme d'avant.
    static func step(from detent: ComposerPanelDetent, origin: ComposerPanelDetent, up: Bool,
                     in detents: ComposerPanelDetents) -> ComposerPanelDetent {
        guard detents.offered.contains(.whole) else { return detents.step(from: detent, up: up) }
        if up { return detent == .compact ? detents.step(from: detent, up: true) : .whole }
        return detent == .whole ? min(origin, .large) : detents.step(from: detent, up: false)
    }
}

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

    func show(leaving detent: ComposerPanelDetent, _ track: ComposerPanelHandleTrack) {
        guard !isShown else { return }
        origin = detent
        originTrack = track
        originTrack.interrupt()
        isShown = true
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

/// La photothèque d'Apple DANS le panneau : elle garde sa taille finale et se découvre sous le doigt, sans se
/// redimensionner à chaque image.
struct ComposerLibraryMorphLayer: View {
    @ObservedObject var drag: ComposerPanelDrag
    @ObservedObject var morph: ComposerLibraryMorph
    let library: ComposerInlineLibrary
    let detent: ComposerPanelDetent
    let detents: ComposerPanelDetents
    let reduceMotion: Bool

    var body: some View {
        if #available(iOS 17.0, *), morph.isMounted {
            let progress = ComposerLibraryMorphLaw.progress(
                height: drag.track.height(from: detent, in: detents), resting: drag.track.restingHeight(for: detent, in: detents),
                isDragging: drag.track.isDragging, isShown: morph.isShown, in: detents)
            Color.clear
                .overlay(alignment: .top) {
                    picker
                        .frame(height: max(0, detents.height(.whole) - morph.headerHeight))
                        .opacity(progress)
                        .offset(y: reduceMotion ? 0 : (1 - progress) * MeeshySpacing.xxl)
                }
                .clipped()
                .padding(.top, morph.headerHeight)
                .allowsHitTesting(morph.isShown)
                .accessibilityHidden(!morph.isShown)
        }
    }

    @available(iOS 17.0, *)
    private var picker: some View {
        PhotosPicker(selection: $morph.items, maxSelectionCount: library.limit, selectionBehavior: .continuousAndOrdered,
                     matching: library.matching, preferredItemEncoding: .current, photoLibrary: .shared()) { EmptyView() }
            .photosPickerStyle(.inline)
            .photosPickerDisabledCapabilities(.selectionActions)
    }
}

/// La rangée de la photothèque, sous la poignée et tirée avec elle : la croix ferme tout, « Ajouter (n) » joint.
struct ComposerLibraryMorphBar: View {
    @ObservedObject var morph: ComposerLibraryMorph
    let title: String
    let color: Color
    let onClose: () -> Void
    let onAdd: () -> Void

    var body: some View {
        if morph.isShown { row.transition(.opacity) }
    }

    private var row: some View {
        ZStack {
            Text(title)
                .lineLimit(1)
                .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                .foregroundStyle(color)
                .accessibilityAddTraits(.isHeader)
            HStack {
                Button(action: onClose) {
                    Image(systemName: "xmark")
                        .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                        .foregroundStyle(color)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel(String(localized: "common.close", defaultValue: "Fermer", bundle: .main))
                Spacer()
                if morph.hasChanges {
                    MeeshyButton(ComposerAddPanelVerbLaw.Action.attach(count: morph.items.count).title,
                                 kind: .primary, size: .s36, action: onAdd)
                        .transition(.opacity)
                }
            }
        }
        .padding(.horizontal, MeeshySpacing.sm)
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
    }
}
