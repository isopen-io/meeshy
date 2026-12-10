import SwiftUI
import Photos
import AVFoundation
import UIKit
import os
import MeeshySDK
import MeeshyUI

// ============================================================================
// MARK: - RecentMediaPick
// ============================================================================

/// A media item the user tapped from the inline recent-media strip, resolved
/// to something a host can ingest. Photos arrive as a `UIImage`, videos as a
/// file URL in the temporary directory — mirroring the camera capture handlers.
enum RecentMediaPick {
    case image(UIImage)
    case video(URL)
}

// ============================================================================
// MARK: - RecentMediaStripModelHolder
// ============================================================================

/// La boîte que la barre tient en `@StateObject` (#22104). Elle ne publie
/// RIEN : la barre garde le modèle d'une ouverture de (+) à l'autre sans
/// s'abonner à ses publications — seul le strip l'observe. Le modèle naît
/// au premier accès, donc à la première ouverture du panneau.
@MainActor
final class RecentMediaStripModelHolder: ObservableObject {
    private let make: () -> RecentMediaStripModel
    private(set) lazy var model: RecentMediaStripModel = make()
    /// La tête NON filtrée de Récents en sections (#22446), son propre modèle :
    /// la puce choisie sur la grille de la Galerie ne la réécrit pas, et
    /// chacune suit son propre cycle `load()` / `suspend()`.
    private(set) lazy var head: RecentMediaStripModel = make()
    /// Les collections et les repères de la Galerie (#22445), lus à part :
    /// seul le panneau les observe (`ComposerGalleryObserving`).
    private(set) lazy var gallery = ComposerGalleryIndex()
    /// Les fichiers déjà passés par Meeshy (#22447) : seule la page Fichiers les observe.
    private(set) lazy var files = ComposerRecentFilesModel()

    init(make: @escaping () -> RecentMediaStripModel = { RecentMediaStripModel() }) {
        self.make = make
    }

    nonisolated deinit {}
}

// ============================================================================
// MARK: - RecentMediaStrip
// ============================================================================

/// Scrollable four-column grid of the most recent photos/videos, shown beneath
/// the attachment carousel and filling the rest of the panel. Tapping a
/// thumbnail hands the resolved media to `onSelect`.
///
/// La tuile « ouvrir la photothèque » (`onOpenLibrary`) est la PREMIÈRE cellule,
/// avant la première image : la sortie vers la photothèque complète doit être
/// atteignable sans faire défiler l'échantillon jusqu'au bout.
struct RecentMediaStrip: View {
    /// Tenu par l'hôte, au-dessus du panneau (#22104) : un panneau rouvert
    /// retrouve la dernière tête au lieu de relire PhotoKit à vide.
    @ObservedObject var model: RecentMediaStripModel
    let accentColor: String
    /// Opens the full photo library. Receives the asset identifiers currently
    /// multi-selected in the strip (empty outside selection mode) so the host
    /// can preselect them in its PhotosPicker. The strip keeps its selection —
    /// a cancelled picker must not lose the user's picks.
    let onOpenLibrary: ([String]) -> Void
    let onSelect: (RecentMediaPick) -> Void
    /// When wired, the long-press menu offers "Éditer" — the resolved media is
    /// handed to the host, which opens its editor before staging the result.
    /// `nil` hides the action (hosts without an editor flow).
    var onEdit: ((RecentMediaPick) -> Void)? = nil
    /// Mirrors the multi-selection outwards so a host that offers its OWN
    /// shortcut to the full library (the panel grab handle) can preselect the
    /// same assets — same invariant as `onOpenLibrary`: leaving the strip for
    /// the picker must never lose the user's picks.
    var onSelectionChanged: (([String]) -> Void)? = nil
    /// Hôte à zone d'attachement LIÉE (#9683) : reçoit le média avec son
    /// `localIdentifier` (photo en octets d'origine) à la place d'`onSelect`.
    var onSelectAsset: ((RecentMediaAsset) -> Void)? = nil
    /// Les assets déjà dans la zone d'attachement, DANS SON ORDRE, dérivés
    /// d'elle par l'hôte (`RecentMediaAttachmentLink`) : leur tuile porte son
    /// rang et refuse d'être reprise ; retirer la pièce libère la tuile.
    var attachedAssetIds: [String] = []
    /// Le plafond de la graine de l'hôte (`ComposerAddPanelSeed.selection`).
    var selectionCap: Int? = nil
    /// Le filtre de la grille (puces du panneau, `RecentMediaFilter`).
    var filter: RecentMediaFilter = .all
    /// La collection de la Galerie choisie (#22445) ; elle l'emporte sur `filter`.
    var collection: ComposerGalleryCollection? = nil
    /// Le dernier mois tiré sur la poignée : la grille saute à son premier média.
    var jump: RecentMediaJump? = nil
    /// La date de la première rangée visible (le curseur de la poignée suit
    /// la grille) ; `nil` : l'hôte n'a pas de poignée, rien n'est suivi.
    var onTopDate: ((Date?) -> Void)? = nil
    /// En feuille, la grille choisit d'emblée et le VERBE de l'hôte valide
    /// (« Poser (n) ») : chaque nouvelle valeur de `commitRequest` le joue.
    var confirmsWithHostVerb = false
    var commitRequest = 0

    @State private var resolvingId: String?
    @State private var selection = RecentMediaSelection()
    @State private var isBatchResolving = false
    @State private var pendingJump: RecentMediaJump?
    @State private var visible = RecentMediaVisibleWindowBox()
    /// G5 (#22800) : les médias résolus que la feuille « Ajouter au Kernel » attend.
    @State private var kernelPending: [RecentMediaAsset]?
    @State private var kernelPresence = RecentMediaKernelKeepPresence()
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    /// La loi d'« Ajouter au Kernel » : un compte, un serveur qui sert le Kernel
    /// et un build qui embarque son client. Sinon, l'action n'existe pas.
    private var offersKernel: Bool {
        KernelEntryAvailability.offersKeep(isRegistered: KernelEntryAvailability.accountIsRegistered)
    }

    nonisolated static let columnCount = 4
    private let columns = RecentMediaStrip.columnCount
    private let spacing: CGFloat = 8
    private let hPadding: CGFloat = 12

    /// Cells are sized from the REAL container width, never the window: the
    /// composer panel is inset from the window edges (and a comments sheet on
    /// iPad is far narrower), so window-sized cells overflowed the panel.
    private func cell(forContainerWidth width: CGFloat) -> CGFloat {
        max(40, ((width - hPadding * 2) - spacing * CGFloat(columns - 1)) / CGFloat(columns))
    }

    /// Échantillon de tête : TOUT ce que le modèle va chercher, 40 médias
    /// (#8869). Le plafond de 19 masquait 21 médias déjà chargés, et la bande
    /// horizontale de deux rangées n'en montrait que 7 sans défiler.
    ///
    /// `nonisolated static` pour être vérifiable telle quelle par un test, sans
    /// photothèque ni contexte d'acteur — même précédent que
    /// `RecentMediaStripModel.thumbnailRequestOptions()`.
    nonisolated static let headSampleCount = 40

    /// Tout ce que le modèle a lu : la tête s'étend à mesure qu'on descend (`extendIfNeeded`).
    private var samples: [PHAsset] { model.assets }

    var body: some View {
        let kernel = offersKernel
        VStack(spacing: 0) {
            RecentMediaStripHeaderBar(
                header: RecentMediaStripHeader.of(
                    confirmsWithHostVerb: confirmsWithHostVerb,
                    selectionActive: selection.isActive,
                    gridShown: !model.needsAuthorization && !model.assets.isEmpty
                ),
                accentColor: accentColor,
                horizontalPadding: hPadding,
                onSelect: {
                    HapticFeedback.light()
                    withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) { selection.activate() }
                },
                selectionBar: { selectionBar(offersKernel: kernel) }
            )
            Group {
                if model.needsAuthorization {
                    VStack(alignment: .leading, spacing: 0) {
                        authorizationTile
                        if model.isAuthorizationRefused { pickWithoutAccessButton }
                    }
                } else {
                    grid(offersKernel: kernel)
                }
            }
            .frame(maxHeight: .infinity, alignment: .top)
        }
        .task(id: RecentMediaScope.of(filter: filter, collection: collection)) {
            model.load(scope: .of(filter: filter, collection: collection))
        }
        .onDisappear {
            model.suspend()
            kernelPresence.isShown = false
        }
        .onAppear {
            kernelPresence.isShown = true
            selection.cap = selectionCap
            selection.committed = attachedAssetIds
            if confirmsWithHostVerb { selection.activate() }
        }
        .adaptiveOnChange(of: selection.ids) { _, ids in onSelectionChanged?(ids) }
        .adaptiveOnChange(of: attachedAssetIds) { _, attached in
            selection.committed = attached
            selection.discard(Set(attached))
        }
        .adaptiveOnChange(of: commitRequest) { _, _ in confirmSelection() }
        .overlay {
            if kernel { RecentMediaKernelKeepPort(pending: $kernelPending, presence: $kernelPresence) }
        }
    }

    /// Remplace la grille tant que la photothèque n'est pas accessible.
    ///
    /// Deux états : jamais demandé (le tap déclenche le prompt, au moment où
    /// l'utilisateur montre son intérêt) et refus définitif (le tap ouvre les
    /// Réglages — auparavant le strip restait simplement vide, sans un mot).
    private var authorizationTile: some View {
        Button {
            HapticFeedback.light()
            if model.isAuthorizationRefused {
                MediaPermissionCoordinator.openSettings()
            } else {
                Task { await model.requestAccess() }
            }
        } label: {
            HStack(spacing: MeeshySpacing.smPlus) {
                Image(systemName: "photo.on.rectangle.angled")
                    .font(MeeshyFont.relative(MeeshyIconSize.lg, weight: .medium))
                    .foregroundStyle(Color(hex: accentColor))
                VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                    Text(model.isAuthorizationRefused
                         ? String(localized: "composer.recent.accessDenied", defaultValue: "Accès aux photos refusé", bundle: .main)
                         : String(localized: "composer.recent.grantAccess", defaultValue: "Autoriser l'accès aux photos", bundle: .main))
                        .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                        .foregroundStyle(Color.primary)
                    Text(model.isAuthorizationRefused
                         ? String(localized: "composer.recent.accessDenied.hint", defaultValue: "Toucher pour ouvrir les Réglages", bundle: .main)
                         : String(localized: "composer.recent.grantAccess.hint", defaultValue: "Pour retrouver vos médias récents ici", bundle: .main))
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                        .foregroundStyle(Color.secondary)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, hPadding)
            .padding(.vertical, MeeshySpacing.mdPlus)
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// **Un refus n'enferme pas** (#22454) : le sélecteur du système choisit
    /// sans accès à la photothèque — la sortie qui existait avant la grille.
    private var pickWithoutAccessButton: some View {
        Button {
            HapticFeedback.light()
            onOpenLibrary([])
        } label: {
            Label(String(localized: "composer.recent.accessDenied.pick", defaultValue: "Choisir quand même dans la photothèque", bundle: .main),
                  systemImage: "photo.badge.plus")
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                .foregroundStyle(Color(hex: accentColor))
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .padding(.horizontal, hPadding)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("composer.recent.pickWithoutAccess")
    }

    /// Shown while multi-selecting: cancel on the left, a counting "Ajouter"
    /// confirm on the right that stages every selected item in tap order.
    /// iOS 26 renders both pills in native Liquid Glass (regular / tinted
    /// prominent) via the SDK Compatibility wrappers, grouped in a glass
    /// container so the adjacent shapes blend; earlier versions degrade to
    /// `.ultraThinMaterial` / solid accent — same layout, no behavior change.
    private func selectionBar(offersKernel: Bool) -> some View {
        AdaptiveGlassContainer(spacing: 12) {
            HStack(spacing: MeeshySpacing.smPlus) {
                Button {
                    HapticFeedback.light()
                    exitSelection()
                } label: {
                    Text(String(localized: "composer.recent.cancelSelection", defaultValue: "Annuler", bundle: .main))
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Color.secondary)
                        .padding(.horizontal, MeeshySpacing.md)
                        .padding(.vertical, MeeshySpacing.xsPlus)
                }
                .buttonStyle(.plain)
                .adaptiveGlass(in: Capsule(), interactive: true)
                .accessibilityLabel(String(localized: "composer.a11y.cancelSelection", defaultValue: "Annuler la sélection", bundle: .main))

                Spacer()

                if offersKernel {
                    Button {
                        keepInKernel(selection.ids.compactMap { id in model.assets.first { $0.localIdentifier == id } }, from: .selectionBar)
                    } label: {
                        Label(String(localized: "composer.recent.keepSelection", defaultValue: "Kernel", bundle: .main),
                              systemImage: MessageActionVerb.keepInKernel.symbol)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.primary)
                            .padding(.horizontal, MeeshySpacing.md)
                            .padding(.vertical, MeeshySpacing.xsPlus)
                    }
                    .buttonStyle(.plain)
                    .meeshyGlass(in: Capsule(), isInteractive: true)
                    .disabled(selection.isEmpty || isBatchResolving)
                    .accessibilityLabel(String(localized: "composer.a11y.keepSelection", defaultValue: "Ajouter la sélection au Kernel", bundle: .main))
                }

                Button {
                    confirmSelection()
                } label: {
                    HStack(spacing: MeeshySpacing.xsPlus) {
                        if isBatchResolving {
                            ProgressView()
                                .tint(.white)
                                .scaleEffect(0.7)
                        } else {
                            Image(systemName: "plus.circle.fill")
                                .font(.caption)
                        }
                        Text(String(localized: "composer.recent.addSelected", defaultValue: "Ajouter (\(selection.count))", bundle: .main))
                            .font(.caption.weight(.bold))
                    }
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, MeeshySpacing.mdPlus)
                    .padding(.vertical, MeeshySpacing.xsPlus)
                }
                .buttonStyle(.plain)
                .adaptiveGlassProminent(in: Capsule(), tint: Color(hex: accentColor))
                .disabled(selection.isEmpty || isBatchResolving)
                .opacity(selection.isEmpty ? 0.5 : 1)
                .accessibilityLabel(String(localized: "composer.a11y.addSelection", defaultValue: "Ajouter la sélection", bundle: .main))
            }
            .padding(.horizontal, hPadding)
            .padding(.top, MeeshySpacing.sm)
            .padding(.bottom, MeeshySpacing.xxs)
        }
    }

    /// One layout for every idiom (#8869): a four-column vertical grid sized to
    /// the REAL container width and scrolling inside the height the panel
    /// gives it. The former iPhone strip — two fixed rows scrolling sideways —
    /// sat mid-panel with a void above and below, and showed 7 media.
    private func grid(offersKernel: Bool) -> some View {
        GeometryReader { geo in
            let c = cell(forContainerWidth: geo.size.width)
            let cols = Array(repeating: GridItem(.fixed(c), spacing: spacing), count: columns)
            ScrollViewReader { proxy in
                ScrollView(.vertical, showsIndicators: false) {
                    LazyVGrid(columns: cols, alignment: .leading, spacing: spacing) {
                        openLibraryTile(c)
                        ForEach(samples, id: \.localIdentifier) { asset in
                            cellView(asset, size: c, offersKernel: offersKernel)
                                .onAppear { if asset.localIdentifier == samples.last?.localIdentifier { model.extendIfNeeded() } }
                                .onGeometryChange(for: Bool.self) { proxy in
                                    let frame = proxy.frame(in: .named(Self.gridSpace))
                                    return frame.maxY > 0 && frame.minY < geo.size.height
                                } action: { shown in track(asset, shown: shown) }
                                .onDisappear { track(asset, shown: false) }
                        }
                    }
                    .padding(.horizontal, hPadding)
                    .padding(.vertical, MeeshySpacing.smPlus)
                }
                .coordinateSpace(name: Self.gridSpace)
                .adaptiveOnChange(of: jump) { _, next in
                    guard let next else { return }
                    pendingJump = next
                    if !land(proxy) { model.anchor(before: next.end) }
                }
                .adaptiveOnChange(of: RecentMediaHeadKey(samples)) { _, _ in land(proxy) }
            }
        }
    }

    private static let gridSpace = "recentMedia.grid"

    /// Une cellule entre dans la fenêtre de défilement ou en sort — par sa
    /// géométrie tant que la grille la garde, par sa disparition quand la
    /// grille paresseuse la retire (un saut ne la fait jamais repasser par
    /// « hors champ ») : si la date du haut change, la poignée le suit.
    private func track(_ asset: PHAsset, shown: Bool) {
        guard let onTopDate else { return }
        let changed = shown ? visible.appear(asset.localIdentifier, date: asset.creationDate)
                            : visible.disappear(asset.localIdentifier)
        if changed { onTopDate(visible.top) }
    }

    /// Le mois tiré se pose dès que la grille porte son premier média.
    @discardableResult
    private func land(_ proxy: ScrollViewProxy) -> Bool {
        guard let target = pendingJump,
              let index = target.landing(in: samples.map(\.creationDate)) else { return false }
        pendingJump = nil
        proxy.scrollTo(samples[index].localIdentifier, anchor: .top)
        return true
    }

    private func cellView(_ asset: PHAsset, size: CGFloat, offersKernel: Bool) -> some View {
        RecentMediaCell(
            asset: asset,
            model: model,
            cell: size,
            accentColor: accentColor,
            isResolving: resolvingId == asset.localIdentifier,
            isAttached: attachedAssetIds.contains(asset.localIdentifier),
            badge: RecentMediaBadge.of(asset.localIdentifier, attached: attachedAssetIds, selection: selection.ids),
            canEdit: onEdit != nil,
            onTap: { tap(asset) },
            onAdd: { addSingle(asset) },
            onToggleSelect: { toggleSelection(asset) },
            onEditTap: { edit(asset) },
            onKeepInKernel: offersKernel ? { keepInKernel([asset], from: .tile) } : nil
        )
    }

    /// Plain tap: stages the media in normal mode, toggles membership while
    /// multi-selecting.
    private func tap(_ asset: PHAsset) {
        if attachedAssetIds.contains(asset.localIdentifier) {
            refuseAttached()
            return
        }
        if selection.isActive {
            HapticFeedback.light()
            withAnimation(.spring(response: 0.25, dampingFraction: 0.8)) {
                if !selection.toggle(asset.localIdentifier) { HapticFeedback.warning() }
            }
            return
        }
        addSingle(asset)
    }

    /// `resolve` renvoie `nil` quand PhotoKit ne peut pas matérialiser l'asset :
    /// vidéo iCloud non redescendue, ralenti/timelapse rendu en `AVComposition`
    /// plutôt qu'en fichier, ou copie temporaire en échec. Ces trois cas
    /// sortaient en silence : le spinner tournait puis le tap ne faisait RIEN,
    /// sans le moindre moyen pour l'utilisateur de comprendre pourquoi son média
    /// n'arrivait pas dans les pièces jointes. Le passage par la photothèque
    /// complète (`PHPicker`, hors-process) reste la porte de sortie.
    private func announceResolutionFailure(count: Int = 1) {
        FeedbackToastManager.shared.showError(
            count > 1
                ? String(localized: "recentMedia.resolveFailed.multiple",
                         defaultValue: "\(count) médias n'ont pas pu être préparés — passez par la photothèque complète",
                         bundle: .main)
                : String(localized: "recentMedia.resolveFailed",
                         defaultValue: "Ce média n'a pas pu être préparé — passez par la photothèque complète",
                         bundle: .main)
        )
    }

    /// Une tuile déjà jointe REFUSE d'être reprise, et ne retire rien (#9683) :
    /// la pièce de la zone peut avoir été retouchée, et un toucher sur la
    /// grille ne doit jamais défaire ce travail en silence. On la retire
    /// depuis la zone d'attachement — le geste qui existe déjà —, ce qui
    /// libère la tuile.
    private func refuseAttached() {
        HapticFeedback.warning()
    }

    private func deliver(_ asset: PHAsset) async -> Bool {
        await model.deliver(asset, linked: onSelectAsset, plain: onSelect)
    }

    /// The "Ajouter" path.
    private func addSingle(_ asset: PHAsset) {
        guard resolvingId == nil, !isBatchResolving,
              !attachedAssetIds.contains(asset.localIdentifier) else { return }
        HapticFeedback.light()
        resolvingId = asset.localIdentifier
        Task {
            let delivered = await deliver(asset)
            resolvingId = nil
            if !delivered { announceResolutionFailure() }
        }
    }

    /// "Sélectionner" from the context menu: enters (or extends) the
    /// multi-selection with this asset; toggles it off when already selected.
    private func toggleSelection(_ asset: PHAsset) {
        guard !attachedAssetIds.contains(asset.localIdentifier) else { return refuseAttached() }
        HapticFeedback.medium()
        withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) {
            if selection.isActive {
                selection.toggle(asset.localIdentifier)
            } else {
                selection.begin(with: asset.localIdentifier)
            }
        }
    }

    private func exitSelection() {
        withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) {
            selection.clear()
        }
    }

    /// Stages every selected item in tap order, then leaves selection mode.
    /// Sequential resolution keeps `resolvingId` meaningful (the spinner walks
    /// through the cells as each one lands in the attachment tray).
    private func confirmSelection() {
        guard !selection.isEmpty, !isBatchResolving else { return }
        HapticFeedback.medium()
        isBatchResolving = true
        let ids = RecentMediaAttachmentLink.fresh(selection.ids, excluding: Set(attachedAssetIds))
        Task {
            var failures = 0
            for id in ids {
                guard let asset = model.assets.first(where: { $0.localIdentifier == id }) else { continue }
                resolvingId = id
                let delivered = await deliver(asset)
                if !delivered { failures += 1 }
            }
            resolvingId = nil
            isBatchResolving = false
            exitSelection()
            if confirmsWithHostVerb { selection.activate() }
            // Un seul message pour le lot : un toast par échec noierait les
            // médias qui, eux, sont bien arrivés dans la barre de pièces jointes.
            if failures > 0 { announceResolutionFailure(count: failures) }
        }
    }

    /// G5 (#22800) : les médias résolus en octets d'origine partent ensemble
    /// vers la feuille « Ajouter au Kernel », tous ou aucun. Ce qu'il reste de
    /// la sélection, `RecentMediaKernelKeepExit` le dit.
    private func keepInKernel(_ assets: [PHAsset], from origin: RecentMediaKernelKeepExit.Origin) {
        guard !assets.isEmpty, resolvingId == nil, !isBatchResolving else { return }
        HapticFeedback.light()
        isBatchResolving = true
        Task {
            var resolved: [RecentMediaAsset] = []
            for asset in assets {
                resolvingId = asset.localIdentifier
                if let media = await model.resolveForAttachment(asset) { resolved.append(media) }
            }
            resolvingId = nil
            isBatchResolving = false
            let exit = RecentMediaKernelKeepExit.after(origin: origin, confirmsWithHostVerb: confirmsWithHostVerb,
                                                       succeeded: resolved.count == assets.count)
            withAnimation(MeeshyMotion.animation(.rise, reduce: reduceMotion)) { selection = exit.applied(to: selection) }
            switch RecentMediaKernelKeepDelivery.after(resolved: resolved.count, requested: assets.count,
                                                       stripShown: kernelPresence.isShown, portShown: kernelPresence.portIsShown) {
            case .hand:
                kernelPending = resolved
            case .discard:
                RecentMediaAsset.discardTemporaryCopies(resolved)
            case .discardAndAnnounce(let missing):
                RecentMediaAsset.discardTemporaryCopies(resolved)
                announceResolutionFailure(count: missing)
            }
        }
    }

    /// "Éditer" from the context menu: resolves the asset then hands it to the
    /// host's editor flow (only reachable when `onEdit` is wired).
    private func edit(_ asset: PHAsset) {
        guard let onEdit, resolvingId == nil, !isBatchResolving else { return }
        HapticFeedback.light()
        resolvingId = asset.localIdentifier
        Task {
            let pick = await model.resolve(asset)
            resolvingId = nil
            if let pick { onEdit(pick) } else { announceResolutionFailure() }
        }
    }

    private func openLibraryTile(_ size: CGFloat) -> some View {
        Button {
            HapticFeedback.light()
            onOpenLibrary(selection.ids)
        } label: {
            ZStack {
                RoundedRectangle(cornerRadius: MeeshyRadius.smPlus)
                    .fill(Color(hex: accentColor).opacity(0.12))
                    .overlay(
                        RoundedRectangle(cornerRadius: MeeshyRadius.smPlus)
                            .stroke(Color(hex: accentColor).opacity(0.3), style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
                    )
                VStack(spacing: MeeshySpacing.xs) {
                    Image(systemName: "photo.on.rectangle.angled")
                        .font(.title3)
                    Image(systemName: "plus")
                        .font(.caption.weight(.bold))
                }
                .foregroundColor(Color(hex: accentColor))
            }
            .frame(width: size, height: size)
        }
        .accessibilityLabel(String(localized: "composer.a11y.openFullLibrary", defaultValue: "Ouvrir toute la photothèque", bundle: .main))
    }
}

/// « Sélectionner », à droite au-dessus de la grille (décision 12, #9683) :
/// la sélection multiple se voit, l'appui long n'en est pas le seul chemin.
struct RecentMediaSelectButton: View {
    static let identifier = "composer.recent.select"

    let accentColor: String
    let horizontalPadding: CGFloat
    let action: () -> Void

    var body: some View {
        HStack {
            Spacer()
            Button(action: action) {
                Label(
                    String(localized: "composer.recent.select", defaultValue: "Sélectionner", bundle: .main),
                    systemImage: "checkmark.circle"
                )
                .font(.caption.weight(.semibold))
                .foregroundColor(Color(hex: accentColor))
                .padding(.horizontal, MeeshySpacing.md)
                .padding(.vertical, MeeshySpacing.xsPlus)
                .frame(minHeight: 32)
                .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .adaptiveGlass(in: Capsule(), interactive: true)
            .accessibilityIdentifier(Self.identifier)
        }
        .padding(.horizontal, horizontalPadding)
        .padding(.top, MeeshySpacing.sm)
        .padding(.bottom, MeeshySpacing.xxs)
    }
}

/// L'en-tête de la grille : rend EXACTEMENT le cas que `RecentMediaStripHeader`
/// a tranché — la barre de sélection, « Sélectionner », ou rien.
struct RecentMediaStripHeaderBar<SelectionBar: View>: View {
    let header: RecentMediaStripHeader
    let accentColor: String
    let horizontalPadding: CGFloat
    let onSelect: () -> Void
    @ViewBuilder let selectionBar: () -> SelectionBar

    var body: some View {
        switch header {
        case .selectionBar:
            selectionBar()
                .transition(.move(edge: .top).combined(with: .opacity))
        case .selectButton:
            RecentMediaSelectButton(accentColor: accentColor, horizontalPadding: horizontalPadding, action: onSelect)
                .transition(.opacity)
        case .none:
            EmptyView()
        }
    }
}
