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
    /// La sélection, la densité et la recherche de la Galerie (#25154, #25156) :
    /// la grille et la bande au-dessus des puces les partagent.
    private(set) lazy var grid = RecentMediaGridSession()
    /// La vidéo jouée en ligne à une image par rangée (#25156).
    private(set) lazy var inline = RecentMediaInlinePlayer()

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
    /// La sélection, la densité et la recherche, partagées avec la bande du panneau (#25154, #25156).
    @ObservedObject var session: RecentMediaGridSession
    /// La vidéo jouée en ligne à une image par rangée (#25156) ; `nil`, pas de lecture en ligne.
    var inline: RecentMediaInlinePlayer? = nil
    /// Le panneau pose la bande au-dessus de ses puces : la grille ne rend plus sa barre de sélection.
    var servesBand = false
    /// La détente qu'une sélection demande au panneau (au moins 4/5 de la fenêtre, #25154).
    var selectionDetent: ComposerPanelDetent? = nil
    /// « Envoyer (n) » : la sélection jointe, l'hôte envoie le message ; `nil`, l'option est absente.
    var onSendSelection: (() -> Void)? = nil

    /// Les médias choisis qui se résolvent (iCloud, copie) : chacun porte son anneau dès le choix (#26812).
    @State private var resolvingIds: Set<String> = []
    @State private var lane = BoundedLane()
    @State private var pendingJump: RecentMediaJump?
    @State private var pinchScale: CGFloat = 1
    @State private var pinchAnchor: RecentMediaPinchAnchor?
    @State private var rankFrames = RecentMediaRankFrames()
    @Environment(\.composerPanelNeeds) private var panelNeeds
    @State private var visible = RecentMediaVisibleWindowBox()
    /// G5 (#22800) : les médias résolus que la feuille « Ajouter au Kernel » attend.
    @State private var kernelPending: RecentMediaKernelPick?
    @State private var kernelPresence = RecentMediaKernelKeepPresence()
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    /// La loi d'« Ajouter au Kernel » : un compte, un serveur qui sert le Kernel
    /// et un build qui embarque son client. Sinon, l'action n'existe pas.
    private var offersKernel: Bool {
        KernelEntryAvailability.offersKeep(isRegistered: KernelEntryAvailability.accountIsRegistered)
    }

    private let spacing: CGFloat = 8
    private let hPadding: CGFloat = 12

    /// La densité montrée : celle de la session, et pendant un pincement le palier sous les doigts (#25156).
    private var columns: Int { RecentMediaDensity.columns(from: session.columns, scale: pinchScale) }

    /// Cells are sized from the REAL container width, never the window: the
    /// composer panel is inset from the window edges (and a comments sheet on
    /// iPad is far narrower), so window-sized cells overflowed the panel.
    private func cell(forContainerWidth width: CGFloat) -> CGFloat {
        max(24, ((width - hPadding * 2) - spacing * CGFloat(columns - 1)) / CGFloat(columns))
    }

    /// La tête que montre Récents en sections, section dépliée comprise :
    /// 40 médias (#8869). La grille de la Galerie, elle, porte toute la
    /// pellicule (#25155).
    ///
    /// `nonisolated static` pour être vérifiable telle quelle par un test, sans
    /// photothèque ni contexte d'acteur — même précédent que
    /// `RecentMediaStripModel.thumbnailRequestOptions()`.
    nonisolated static let headSampleCount = 40

    /// Toute la pellicule de la portée (#25155) : la grille la porte en entier et ne lit que les rangs montrés.
    private var samples: RecentMediaRoll { model.assets }

    var body: some View {
        let kernel = offersKernel
        VStack(spacing: 0) {
            RecentMediaStripHeaderBar(
                header: RecentMediaStripHeader.of(confirmsWithHostVerb: confirmsWithHostVerb,
                                                  selectionActive: session.selection.isActive, servesBand: servesBand),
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
            inline?.stop()
            kernelPresence.isShown = false
        }
        .onAppear {
            kernelPresence.isShown = true
            session.reset(cap: selectionCap, committed: attachedAssetIds, activated: confirmsWithHostVerb)
        }
        .adaptiveOnChange(of: session.request) { _, request in request.map { perform($0.option) } }
        .adaptiveOnChange(of: session.columns) { _, columns in inline?.columnsChanged(to: columns) }
        .adaptiveOnChange(of: session.selection.ids) { _, ids in onSelectionChanged?(ids) }
        .adaptiveOnChange(of: attachedAssetIds) { _, attached in
            session.selection.committed = attached
            session.selection.discard(Set(attached))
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
                        keepSelectionInKernel()
                    } label: {
                        Label(String(localized: "composer.recent.keepSelection", defaultValue: "Kernel", bundle: .main),
                              systemImage: MessageActionVerb.keepInKernel.symbol)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.primary)
                            .padding(.horizontal, MeeshySpacing.md)
                            .padding(.vertical, MeeshySpacing.xsPlus)
                    }
                    .buttonStyle(.plain)
                    .meeshyGlass(in: Capsule(), tone: .theme, isInteractive: true)
                    .disabled(session.selection.isEmpty || session.isBusy)
                    .accessibilityLabel(String(localized: "composer.a11y.keepSelection", defaultValue: "Ajouter la sélection au Kernel", bundle: .main))
                }

                Button {
                    confirmSelection()
                } label: {
                    HStack(spacing: MeeshySpacing.xsPlus) {
                        if session.isBusy {
                            ProgressView()
                                .tint(.white)
                                .scaleEffect(0.7)
                        } else {
                            Image(systemName: "plus.circle.fill")
                                .font(.caption)
                        }
                        Text(String(localized: "composer.recent.addSelected", defaultValue: "Ajouter (\(session.selection.count))", bundle: .main))
                            .font(.caption.weight(.bold))
                    }
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, MeeshySpacing.mdPlus)
                    .padding(.vertical, MeeshySpacing.xsPlus)
                }
                .buttonStyle(.plain)
                .adaptiveGlassProminent(in: Capsule(), tint: Color(hex: accentColor))
                .disabled(session.selection.isEmpty || session.isBusy)
                .opacity(session.selection.isEmpty ? 0.5 : 1)
                .accessibilityLabel(String(localized: "composer.a11y.addSelection", defaultValue: "Ajouter la sélection", bundle: .main))
            }
            .padding(.horizontal, hPadding)
            .padding(.top, MeeshySpacing.sm)
            .padding(.bottom, MeeshySpacing.xxs)
        }
    }

    /// One layout for every idiom (#8869): a vertical grid sized to the REAL
    /// container width and scrolling inside the height the panel gives it — de
    /// 1 à 8 colonnes (#25156), sur TOUTE la pellicule (#25155) : chaque rang
    /// est une tuile, et seuls les rangs montrés créent un média.
    private func grid(offersKernel: Bool) -> some View {
        GeometryReader { geo in
            let c = cell(forContainerWidth: geo.size.width)
            let cols = Array(repeating: GridItem(.fixed(c), spacing: spacing), count: columns)
            ScrollViewReader { proxy in
                ScrollView(.vertical, showsIndicators: false) {
                    LazyVGrid(columns: cols, alignment: .leading, spacing: spacing) {
                        openLibraryTile(c)
                        ForEach(0..<samples.count, id: \.self) { rank in
                            tile(rank, size: c, viewport: geo.size.height, offersKernel: offersKernel)
                        }
                    }
                    .padding(.horizontal, hPadding)
                    .padding(.vertical, MeeshySpacing.smPlus)
                }
                .coordinateSpace(name: Self.gridSpace)
                .modifier(RecentMediaPinch(
                    onStart: { pinchAnchor = anchor(at: $0, in: geo.size) },
                    onScale: { pinchScale = $0 },
                    onEnd: { final in commitPinch(final) }))
                .adaptiveOnChange(of: columns) { _, _ in keepAnchor(proxy) }
                .adaptiveOnChange(of: jump) { _, next in
                    guard let next else { return }
                    pendingJump = next
                    land(proxy)
                }
                .adaptiveOnChange(of: samples.count) { _, _ in land(proxy) }
            }
        }
    }

    private func tile(_ rank: Int, size: CGFloat, viewport: CGFloat, offersKernel: Bool) -> some View {
        let asset = samples[rank]
        return cellView(asset, rank: rank, size: size, offersKernel: offersKernel)
            .onGeometryChange(for: CGRect.self) { proxy in proxy.frame(in: .named(Self.gridSpace)) } action: { frame in
                let shown = frame.maxY > 0 && frame.minY < viewport
                rankFrames.set(rank, frame: shown ? frame : nil)
                track(asset, shown: shown)
            }
            .onDisappear {
                rankFrames.set(rank, frame: nil)
                track(asset, shown: false)
            }
            .accessibilityAction(named: Text(RecentMediaDensityControl.moreImagesLabel)) { session.showMoreImages() }
            .accessibilityAction(named: Text(RecentMediaDensityControl.fewerImagesLabel)) { session.showFewerImages() }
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

    /// Le mois tiré se pose sur son premier média, trouvé par dichotomie dans
    /// toute la pellicule : aucune fenêtre à relire, aucun média hors d'atteinte.
    private func land(_ proxy: ScrollViewProxy) {
        guard let target = pendingJump, let rank = samples.landing(for: target) else { return }
        pendingJump = nil
        proxy.scrollTo(rank, anchor: .top)
    }

    /// La tuile sous les doigts ; sans point (iOS 16), celle du milieu de la fenêtre.
    private func anchor(at point: CGPoint?, in size: CGSize) -> RecentMediaPinchAnchor? {
        RecentMediaPinchAnchor.at(point ?? CGPoint(x: size.width / 2, y: size.height / 2),
                                  frames: rankFrames.frames, viewport: size.height)
    }

    /// Chaque palier franchi recompose la grille autour de la tuile visée, à la même hauteur.
    private func keepAnchor(_ proxy: ScrollViewProxy) {
        guard let pinchAnchor else { return }
        proxy.scrollTo(pinchAnchor.rank, anchor: UnitPoint(x: 0.5, y: pinchAnchor.height))
    }

    private func commitPinch(_ final: CGFloat) {
        let landed = RecentMediaDensity.columns(from: session.columns, scale: final)
        session.setColumns(landed)
        pinchScale = 1
        pinchAnchor = nil
    }

    private func cellView(_ asset: PHAsset, rank: Int, size: CGFloat, offersKernel: Bool) -> some View {
        RecentMediaCell(
            asset: asset,
            rank: rank,
            columns: columns,
            model: model,
            cell: size,
            accentColor: accentColor,
            isResolving: resolvingIds.contains(asset.localIdentifier),
            isAttached: attachedAssetIds.contains(asset.localIdentifier),
            badge: RecentMediaBadge.of(asset.localIdentifier, attached: attachedAssetIds, selection: session.selection.ids),
            canEdit: onEdit != nil,
            onTap: { tap(asset) },
            onAdd: { addSingle(asset) },
            onToggleSelect: { toggleSelection(asset) },
            onEditTap: { edit(asset) },
            onKeepInKernel: offersKernel ? { keepInKernel([asset], from: .tile) } : nil,
            editsLibrary: RecentMediaLibrary.mayEdit(model.status),
            onDeleteFromPhotos: { deleteFromPhotos(asset.localIdentifier) },
            onCircle: confirmsWithHostVerb ? nil : { tapCircle(asset) },
            inline: RecentMediaDensity.servesVideoControls(columns: columns, isVideo: asset.mediaType == .video) ? inline : nil
        )
    }

    /// Le système pose la question ; la grille se relit d'elle-même quand la photothèque change (#22961).
    private func deleteFromPhotos(_ assetId: String) {
        Task {
            switch await RecentMediaLibrary.delete([assetId]) {
            case .done: session.selection.discard([assetId])
            case .declined: break
            case .failed: FeedbackToastManager.shared.showError(RecentMediaLibraryCopy.deleteFailed)
            }
        }
    }

    /// **Le cercle sélectionne, il ne joint rien** (#25154) : il entre en
    /// sélection avec ce média ou le bascule, et monte le panneau à au moins 4/5.
    private func tapCircle(_ asset: PHAsset) {
        guard !attachedAssetIds.contains(asset.localIdentifier) else { return }
        let entering = !session.selection.isActive
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            session.selection.tapCircle(asset.localIdentifier)
        }
        if entering, let selectionDetent { panelNeeds?(selectionDetent) }
    }

    /// Une option touchée dans la bande du panneau.
    private func perform(_ option: RecentMediaSelectionOption) {
        switch option {
        case .send: confirmSelection(then: onSendSelection)
        case .add: confirmSelection()
        case .kernel: keepSelectionInKernel()
        case .cancel: exitSelection()
        }
    }

    private func keepSelectionInKernel() {
        keepInKernel(session.selection.ids.compactMap { samples.asset(withId: $0) }, from: .selectionBar)
    }

    /// Une tuile déjà jointe REFUSE d'être reprise, et ne retire rien (#9683) :
    /// la pièce de la zone peut avoir été retouchée, et un toucher sur la
    /// grille ne doit jamais défaire ce travail en silence. On la retire
    /// depuis la zone d'attachement — le geste qui existe déjà —, ce qui
    /// libère la tuile.
    ///
    /// Plain tap: stages the media in normal mode, toggles membership while
    /// multi-selecting.
    private func tap(_ asset: PHAsset) {
        guard !attachedAssetIds.contains(asset.localIdentifier) else { return }
        if session.selection.isActive {
            meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                session.selection.toggle(asset.localIdentifier)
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

    private func deliver(_ asset: PHAsset) async -> Bool {
        await model.deliver(asset, linked: onSelectAsset, plain: onSelect)
    }

    /// The "Ajouter" path. Un média lent à venir n'empêche pas d'en toucher un autre ; le même ne se prend qu'une fois.
    private func addSingle(_ asset: PHAsset) {
        let id = asset.localIdentifier
        guard !resolvingIds.contains(id), !session.isBusy, !attachedAssetIds.contains(id) else { return }
        resolvingIds.insert(id)
        Task {
            await lane.run {
                let delivered = await deliver(asset)
                resolvingIds.remove(id)
                if !delivered { announceResolutionFailure() }
            }
        }
    }

    /// "Sélectionner" from the context menu: enters (or extends) the
    /// multi-selection with this asset; toggles it off when already selected.
    private func toggleSelection(_ asset: PHAsset) {
        guard !attachedAssetIds.contains(asset.localIdentifier) else { return }
        withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) {
            if session.selection.isActive {
                session.selection.toggle(asset.localIdentifier)
            } else {
                session.selection.begin(with: asset.localIdentifier)
            }
        }
    }

    private func exitSelection() {
        withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) {
            session.selection.clear()
        }
    }

    /// Stages every selected item in tap order, then leaves selection mode.
    /// Chaque média choisi porte son anneau aussitôt ; plusieurs se résolvent de front, et chacun rejoint la zone
    /// d'attachement dès que son tour vient, dans l'ordre choisi (#26812).
    private func confirmSelection(then finish: (() -> Void)? = nil) {
        guard !session.selection.isEmpty, !session.isBusy else { return }
        session.isBusy = true
        let taken = Set(attachedAssetIds).union(resolvingIds)
        let chosen = RecentMediaAttachmentLink.fresh(session.selection.ids, excluding: taken)
            .compactMap { samples.asset(withId: $0) }
        resolvingIds.formUnion(chosen.map(\.localIdentifier))
        Task {
            var failures = 0
            await BoundedParallel.forEachInOrder(chosen) { asset in
                await model.handover(asset, linked: onSelectAsset, plain: onSelect)
            } deliver: { asset, hand in
                resolvingIds.remove(asset.localIdentifier)
                if let hand { hand() } else { failures += 1 }
            }
            session.isBusy = false
            exitSelection()
            if confirmsWithHostVerb { session.selection.activate() }
            // Un seul message pour le lot : un toast par échec noierait les
            // médias qui, eux, sont bien arrivés dans la barre de pièces jointes.
            if failures > 0 { announceResolutionFailure(count: failures) }
            finish?()
        }
    }

    /// G5 (#22800) : les médias résolus en octets d'origine partent ensemble
    /// vers la feuille « Ajouter au Kernel », tous ou aucun. Ce qu'il reste de
    /// la sélection, `RecentMediaKernelKeepExit` le dit.
    private func keepInKernel(_ assets: [PHAsset], from origin: RecentMediaKernelKeepExit.Origin) {
        guard !assets.isEmpty, resolvingIds.isEmpty, !session.isBusy else { return }
        session.isBusy = true
        resolvingIds = Set(assets.map(\.localIdentifier))
        let owner = AuthManager.shared.activeAccountId
        Task {
            var resolved: [RecentMediaAsset] = []
            await BoundedParallel.forEachInOrder(assets) { asset in
                await model.resolveForAttachment(asset)
            } deliver: { asset, media in
                resolvingIds.remove(asset.localIdentifier)
                if let media { resolved.append(media) }
            }
            session.isBusy = false
            let exit = RecentMediaKernelKeepExit.after(origin: origin, confirmsWithHostVerb: confirmsWithHostVerb,
                                                       succeeded: resolved.count == assets.count)
            withAnimation(MeeshyMotion.animation(.rise, reduce: reduceMotion)) { session.selection = exit.applied(to: session.selection) }
            switch RecentMediaKernelKeepDelivery.after(resolved: resolved.count, requested: assets.count,
                                                       stripShown: kernelPresence.isShown, portShown: kernelPresence.portIsShown) {
            case .hand:
                kernelPending = RecentMediaKernelPick(owner: owner, assets: resolved)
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
        guard let onEdit, resolvingIds.isEmpty, !session.isBusy else { return }
        resolvingIds = [asset.localIdentifier]
        Task {
            let pick = await model.resolve(asset)
            resolvingIds.remove(asset.localIdentifier)
            if let pick { onEdit(pick) } else { announceResolutionFailure() }
        }
    }

    private func openLibraryTile(_ size: CGFloat) -> some View {
        Button {
            onOpenLibrary(session.selection.ids)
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
                .modifier(DiscGlyphScale())
                .foregroundColor(Color(hex: accentColor))
            }
            .frame(width: size, height: size)
        }
        .accessibilityLabel(String(localized: "composer.a11y.openFullLibrary", defaultValue: "Ouvrir toute la photothèque", bundle: .main))
    }
}

/// L'en-tête de la grille : rend EXACTEMENT le cas que `RecentMediaStripHeader`
/// a tranché — la barre de sélection, ou rien.
struct RecentMediaStripHeaderBar<SelectionBar: View>: View {
    let header: RecentMediaStripHeader
    @ViewBuilder let selectionBar: () -> SelectionBar

    var body: some View {
        switch header {
        case .selectionBar:
            selectionBar()
                .transition(.move(edge: .top).combined(with: .opacity))
        case .none:
            EmptyView()
        }
    }
}
