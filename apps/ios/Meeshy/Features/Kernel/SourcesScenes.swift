import MeeshySDK
import MeeshyUI
import SwiftUI
import UniformTypeIdentifiers

/// **S3 / P4 — mes Scènes**, une seule vue pour la feuille Sources et l'onglet
/// Meeshy du panneau (#22448). La feuille porte son sélecteur Stories · Réels ·
/// Publications et sa grille ; le panneau reçoit ses genres de la puce et range
/// les scènes par mois puis par scène (« Nov. 2026 », « Story · 2 déc. »).
/// Le modèle (`SceneSourceModel`) sert le cache d'abord et n'écrit une réponse
/// que pour les genres encore montrés.
struct SceneSourceView: View {
    enum Layout { case grid, sections }

    let onPick: ([URL]) -> Void
    let exits: SourcesExits
    /// Les genres donnés par la puce du panneau ; `nil`, la vue porte son sélecteur.
    var kinds: [KernelService.SceneKind]? = nil
    var layout: Layout = .grid
    @State private var pickedKind: KernelService.SceneKind = .story
    /// La mémoire se sert dès le premier rendu d'une vue remontée (#23181) : ni squelette ni clignotement.
    @StateObject private var model: SceneSourceModel
    /// « Ajouter au Kernel » d'une tuile (K4 · D, #22451) : mes scènes sortent vers mon coffre.
    @StateObject private var kernelKeep = MediaSaveCoordinator(exitGate: .open)
    /// Le verdict du serveur, transmis par la feuille qui l'APPREND : un
    /// serveur jamais vu passe à « servi » après l'ouverture, et l'appui long
    /// le suit sans attendre un changement de puce.
    var kernelVerdict: GatewayCapabilityVerdict = .unknown
    var hasKernelClient = false
    @State private var join: SourcesJoin = .idle
    /// « Chercher dans mes publications » (P4) : filtre sous le doigt, puis la passerelle cherche au-delà.
    @State private var query = ""
    @Environment(\.composerPanelQuery) private var panelQuery
    @FocusState private var fieldFocused: Bool
    @Environment(\.composerSourcePieces) private var pieces
    @Environment(\.composerPanelTint) private var tint

    init(onPick: @escaping ([URL]) -> Void, exits: SourcesExits, kinds: [KernelService.SceneKind]? = nil,
         layout: Layout = .grid, kernelVerdict: GatewayCapabilityVerdict = .unknown, hasKernelClient: Bool = false,
         model: SceneSourceModel? = nil) {
        self.onPick = onPick
        self.exits = exits
        self.kinds = kinds
        self.layout = layout
        self.kernelVerdict = kernelVerdict
        self.hasKernelClient = hasKernelClient
        _model = StateObject(wrappedValue: model ?? SceneSourceModel.primed(kinds ?? [.story]))
    }

    private var shownKinds: [KernelService.SceneKind] { kinds ?? [pickedKind] }
    /// Un compte et un Kernel joignable, lus une fois par rendu — jamais par tuile.
    private var offersKeep: Bool {
        Self.offersKeep(kernelVerdict: kernelVerdict, hasClient: hasKernelClient,
                        isRegistered: KernelEntryAvailability.accountIsRegistered)
    }

    static func offersKeep(kernelVerdict: GatewayCapabilityVerdict, hasClient: Bool, isRegistered: Bool) -> Bool {
        KernelEntryAvailability.offersKeep(kernelAvailable: KernelEntryAvailability.isShown(kernelVerdict, hasClient: hasClient),
                                           isRegistered: isRegistered)
    }
    private var attached: [String] { pieces?.attached ?? [] }

    /// Une recherche à laquelle la passerelle a répondu sans résultat le dit, plutôt que « Aucun média dans tes Scènes ».
    private func searchFoundNothing(_ shown: MeeshySpaceSearch.Shown) -> Bool {
        guard !query.trimmingCharacters(in: .whitespaces).isEmpty, shown.concluded, case .loaded(let items) = model.phase else { return false }
        return items.isEmpty
    }
    /// La passerelle a répondu au texte du panneau, sans une seule publication.
    private var panelAnswered: Bool {
        guard let panelQuery, case .loaded(let items) = model.phase else { return false }
        return items.isEmpty && model.servedQuery == panelQuery.text.trimmingCharacters(in: .whitespaces)
    }
    private var filter: MeeshySpaceFilter { MeeshySpaceFilter.allCases.first { $0.sceneKinds == shownKinds } ?? .scenes }
    private var offersSearch: Bool { layout == .sections && (!query.isEmpty || MeeshySpaceSearch.isOffered(model.months)) }
    private var searchKey: String { shownKinds.map(\.rawValue).joined(separator: ",") + "|" + query.trimmingCharacters(in: .whitespaces) }

    var body: some View {
        // Calculé une fois par rendu : la réponse de la passerelle telle quelle, le filtre local en attendant.
        let shown = MeeshySpaceSearch.shown(model.months, servedQuery: model.servedQuery, typed: query)
        VStack(spacing: MeeshySpacing.xs) {
            if kinds == nil { kindPicker }
            VStack(spacing: 0) { results(shown) }
                .safeAreaInset(edge: .top, spacing: 0) {
                    MeeshySpaceSearchRow(showsField: offersSearch && panelQuery == nil) { searchField }
                }
        }
        .task(id: searchKey) {
            let needle = query.trimmingCharacters(in: .whitespaces)
            if !needle.isEmpty, !(await cancellableSleep(for: .milliseconds(300))) { return }
            await model.show(shownKinds, query: needle)
        }
        .modifier(ComposerPanelFieldFocusReport(focused: fieldFocused))
        .modifier(ComposerPanelQueryFollowing(query: $query, isSearchable: offersSearch))
        .mediaSaveFlow(kernelKeep)
    }

    @ViewBuilder private func results(_ shown: MeeshySpaceSearch.Shown) -> some View {
        switch SourcesBlockPlan.resolve(phase: model.phase) {
        case .skeleton:
            SourcesSkeletonGrid()
        case .block where ComposerMeeshyNothingFound.concludes(panelQuery, answered: panelAnswered):
            ComposerMeeshyNothingFound(filter: filter)
        case .block where searchFoundNothing(shown):
            noMatch.padding(.horizontal, MeeshySpacing.md).frame(maxHeight: .infinity, alignment: .top)
        case .block(let block):
            SourcesStateBlock(block: block, emptyTitle: String(localized: "sources.scenes.empty", defaultValue: "Aucun média dans tes Scènes"),
                              exits: exits, retry: { Task { await model.reload() } })
                .frame(maxHeight: .infinity)
        case .content:
            switch layout {
            case .grid: ScrollView { grid }
            case .sections: sectionsScroll(shown)
            }
        }
    }

    private var searchField: some View {
        ContactsSearchField(placeholder: String(localized: "meeshySpace.search.publications", defaultValue: "Chercher dans mes publications", bundle: .main),
                            query: $query)
            .focused($fieldFocused)
            .submitLabel(.search)
            .onSubmit { fieldFocused = false }
    }

    private var kindPicker: some View {
        MeeshySegmented(String(localized: "sources.scenes", defaultValue: "Scènes"), selection: $pickedKind, options: [
            MeeshySegmentedOption(id: KernelService.SceneKind.story, title: String(localized: "sources.scenes.stories", defaultValue: "Stories")),
            MeeshySegmentedOption(id: KernelService.SceneKind.reel, title: String(localized: "sources.scenes.reels", defaultValue: "Réels")),
            MeeshySegmentedOption(id: KernelService.SceneKind.post, title: String(localized: "sources.scenes.posts", defaultValue: "Publications")),
        ], tone: .theme)
        .padding(.horizontal)
    }

    private var grid: some View {
        LazyVGrid(columns: SourcesSkeletonGrid.columns, spacing: 2) {
            ForEach(model.phase.items) { media in
                tile(media, aspect: nil, label: SceneTile.dateLabel(media))
            }
            nextPage
        }
    }

    /// Le bout de la liste : la page suivante se lit d'elle-même (#23119).
    @ViewBuilder private var nextPage: some View {
        if model.hasMore {
            Color.clear.frame(height: 1).onAppear { Task { await model.loadMore() } }
        }
    }

    /// Les scènes par section ; le mois vit dans la poignée de défilement du panneau (planche P4 : « Nov. 2026 »
    /// dans sa bulle), la même que celle de l'onglet Fichiers. Moins de deux mois : pas de poignée (loi du kit).
    private func sectionsScroll(_ shown: MeeshySpaceSearch.Shown) -> some View {
        ScrollViewReader { proxy in
            ScrollView(.vertical, showsIndicators: false) {
                LazyVStack(alignment: .leading, spacing: MeeshySpacing.md) {
                    if shown.concluded, shown.months.isEmpty { noMatch }
                    ForEach(shown.months) { month in
                        ForEach(month.sections) { section in sectionRow(section).id(section.id) }
                    }
                    if !shown.concluded || query.trimmingCharacters(in: .whitespaces).isEmpty { nextPage }
                }
                .padding(.leading, MeeshySpacing.md)
                .padding(.trailing, MeeshySpacing.xl)
                .padding(.vertical, MeeshySpacing.sm)
            }
            .overlay(alignment: .trailing) {
                MeeshyAddPanelScroller(marks: MeeshyAddPanelMarks(
                    marks: shown.months.map { MeeshyAddPanelMark(id: $0.id, label: $0.title, section: $0.year) },
                    current: nil,
                    label: String(localized: "composer.files.marks", defaultValue: "Défiler par date", bundle: .main)
                ) { mark in
                    guard let first = shown.months.first(where: { $0.id == mark.id })?.sections.first else { return }
                    proxy.scrollTo(first.id, anchor: .top)
                }, tint: tint ?? MeeshyColors.brandPrimary)
                .padding(.vertical, MeeshySpacing.sm)
            }
        }
    }

    private var noMatch: some View {
        Text(String(localized: "meeshySpace.search.noMatch", defaultValue: "Aucune publication ne contient « \(query.trimmingCharacters(in: .whitespaces)) »", bundle: .main))
            .font(.footnote)
            .foregroundStyle(.secondary)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func sectionRow(_ section: MeeshySpaceSection) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            Text(section.title)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.secondary)
                .accessibilityAddTraits(.isHeader)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(spacing: MeeshySpacing.xs) {
                    ForEach(section.items) { media in
                        tile(media, aspect: SceneTile.aspect(of: section.kind), label: section.title)
                    }
                }
            }
        }
    }

    private func tile(_ media: KernelService.SceneMedia, aspect: CGFloat?, label: String) -> some View {
        let key = SourcePieceKey.scene(media.id).rawValue
        let tap = SourcesTileTap.resolve(key: key, attached: attached, isBusy: join.isBusy)
        return CardBounceButton(action: { Task { await touch(media, key: key) } }) {
            SceneTile(media: media, aspect: aspect, label: label,
                      number: SourcesTileTap.number(of: key, attached: attached), tint: tint,
                      showsDate: layout == .grid)
                .overlay {
                    if let state = join.transferState(of: media.id) {
                        SourcesJoinControl(state: state) { Task { await touch(media, key: key) } }
                    }
                }
        }
        .buttonStyle(.plain)
        .modifier(ElasticPress(isEnabled: tap != .busy))
        .disabled(tap == .busy)
        .contextMenu { kernelMenu(for: media) }
    }

    /// Appui long : « Ajouter au Kernel ». Lu de l'index du modèle ; la garde ne
    /// se construit qu'au toucher, et le choix « toute la publication ou ce
    /// média » est celui de G4 (`MediaSaveCoordinator.keepOrAsk`), jamais un sous-menu.
    @ViewBuilder private func kernelMenu(for media: KernelService.SceneMedia) -> some View {
        if offersKeep, let section = model.keepable[media.origin.postId] {
            KernelKeepMenuButton {
                guard let keep = PublicationKernelKeep.scene(section, shown: media,
                                                             authorUsername: AuthManager.shared.currentUser?.username) else { return }
                kernelKeep.keepOrAsk(keep)
            }
        }
    }

    /// Un média joint se retire au second toucher ; un média libre se télécharge et rejoint la zone, la page reste.
    private func touch(_ media: KernelService.SceneMedia, key: String) async {
        switch SourcesTileTap.resolve(key: key, attached: attached, isBusy: join.isBusy) {
        case .remove:
            pieces?.remove(key)
        case .busy:
            return
        case .join:
            pieces?.onTake?(key, model.keepable[media.origin.postId].flatMap {
                PublicationKernelKeep.scene($0, shown: media, authorUsername: AuthManager.shared.currentUser?.username)?
                    .requests(for: .shown).first
            })
            let ext = UTType(mimeType: media.mimeType)?.preferredFilenameExtension ?? "bin"
            let name = media.originalName ?? "\(media.origin.type.lowercased())-\(media.id).\(ext)"
            await SourcesJoining.join(media.id, address: media.fileUrl, name: name, mimeType: media.mimeType,
                                      key: pieces == nil ? nil : key, state: $join, onPick: onPick)
        }
    }
}

/// Un média d'une scène : dans la grille de la feuille, il prend sa colonne et
/// porte sa date ; dans une section du panneau, il a le ratio de sa scène
/// (9:16 pour une story ou un réel, 4:5 pour une publication). Joint, il porte
/// son rang dans la zone, comme une tuile de Récents.
struct SceneTile: View {
    let media: KernelService.SceneMedia
    let aspect: CGFloat?
    let label: String
    var number: Int?
    var tint: Color?
    var showsDate = true

    static let sectionWidth: CGFloat = 84

    static func aspect(of kind: KernelService.SceneKind) -> CGFloat {
        kind == .post ? 4.0 / 5.0 : SceneShape.aspect
    }

    static func dateLabel(_ media: KernelService.SceneMedia) -> String {
        String(localized: "sources.scenes.tile", defaultValue: "Média du \(media.origin.createdAt.formatted(date: .abbreviated, time: .omitted))")
    }

    /// L'adresse de l'image de la tuile : la miniature servie, sinon le fichier d'une IMAGE. Le fichier d'une vidéo
    /// ne se décode pas en image (#23119) : sans miniature, la tuile garde son fond, son flou et le signe vidéo.
    static func imageAddress(of media: KernelService.SceneMedia) -> String? {
        if let thumb = media.thumbnailUrl, !thumb.isEmpty { return thumb }
        return media.mimeType.hasPrefix("video/") ? nil : media.fileUrl
    }

    /// Le fond prend le cadre de la tuile ; l'image le remplit sans le déborder, le cercle reste dans le coin.
    var body: some View {
        Color(.secondarySystemBackground)
            .overlay {
                if let address = Self.imageAddress(of: media) {
                    CachedAsyncImage(url: MeeshyConfig.resolveMediaURL(address)?.absoluteString,
                                     thumbHash: media.thumbHash, showsStatusOverlays: false, autoLoad: true) {
                        Color(.secondarySystemBackground)
                    }
                    .scaledToFill()
                } else if let hash = media.thumbHash, let blur = ThumbHashDecoder.decodeIfAvailable(hash) {
                    Image(uiImage: blur).resizable().scaledToFill()
                }
            }
            .overlay {
                if media.mimeType.hasPrefix("video/") {
                    Image(systemName: "play.fill")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(.white)
                        .shadow(color: .black.opacity(MeeshyOpacity.medium), radius: 2)
                        .accessibilityHidden(true)
                }
            }
            .overlay(alignment: .topLeading) {
                if showsDate {
                    MeeshyBadge(.label(media.origin.createdAt.formatted(.dateTime.day().month(.abbreviated))),
                                surface: .glass, size: .s18)
                        .padding(MeeshySpacing.xs)
                }
            }
            .overlay { ComposerSelectionCircle(number: number, tint: tint ?? MeeshyColors.brandPrimary) }
            .modifier(SceneTileFrame(aspect: aspect))
            .contentShape(Rectangle())
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(label)
            .accessibilityValue(accessibilityValue)
            .accessibilityAddTraits(number != nil ? [.isButton, .isSelected] : .isButton)
    }

    private var accessibilityValue: String {
        let position = media.origin.mediaCount > 1
            ? String(localized: "meeshySpace.tile.position", defaultValue: "\(media.origin.mediaIndex + 1) sur \(media.origin.mediaCount)", bundle: .main)
            : nil
        let rank = number.map { String(localized: "meeshySpace.tile.rank", defaultValue: "Joint, numéro \($0)", bundle: .main) }
        return [position, rank].compactMap { $0 }.joined(separator: ", ")
    }
}

private struct SceneTileFrame: ViewModifier {
    let aspect: CGFloat?

    func body(content: Content) -> some View {
        if let aspect {
            content
                .frame(width: SceneTile.sectionWidth, height: (SceneTile.sectionWidth / aspect).rounded())
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.xs, style: .continuous))
        } else {
            content.frame(minWidth: 104, minHeight: 140).clipped()
        }
    }
}
