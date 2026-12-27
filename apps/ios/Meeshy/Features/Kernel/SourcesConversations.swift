import MeeshySDK
import MeeshyUI
import SwiftUI

/// **S5 — les médias de toutes mes conversations** (`GET /attachments/search`).
/// Le contenu protégé (vue unique, éphémère, flouté, chiffré) n'y figure jamais.
/// Dans l'onglet Meeshy du panneau (#22448), une puce de famille (Médias,
/// Audios, Documents) passe sa famille à la passerelle et liste ses plus récents
/// sans frappe ; chaque ligne dit qui l'a envoyée, où et quand ; une ligne
/// jointe porte son rang et se retire au second toucher ; le champ en ligne
/// rapetisse le panneau pendant qu'il tient le clavier.
struct ConversationSourceView: View {
    let onPick: ([URL]) -> Void
    let exits: SourcesExits
    /// La famille de médias gardée (puces Médias, Audios, Documents de l'onglet Meeshy).
    var family: MeeshySpaceFilter = .conversations
    /// En ligne, `.searchable` n'a pas de barre de navigation où se poser : la page porte son champ.
    var inlineField = false
    /// « Ajouter au Kernel » à l'appui long (#23117) : la loi de l'entrée des réglages, apprise par la feuille.
    var kernelVerdict: GatewayCapabilityVerdict = .unknown
    var hasKernelClient = false
    @StateObject private var kernelKeep = MediaSaveCoordinator(exitGate: .open)
    @State private var query = ""
    /// Cache d'abord (#23119) : ce qui a été servi pour la même famille se peint avant le réseau — dès le premier
    /// rendu d'une vue remontée (#23181).
    @StateObject private var model: ConversationSourceModel
    @State private var join: SourcesJoin = .idle
    @Environment(\.composerPanelQuery) private var panelQuery
    @FocusState private var fieldFocused: Bool
    @Environment(\.composerSourcePieces) private var pieces
    @Environment(\.composerPanelTint) private var tint

    init(onPick: @escaping ([URL]) -> Void, exits: SourcesExits, family: MeeshySpaceFilter = .conversations,
         inlineField: Bool = false, kernelVerdict: GatewayCapabilityVerdict = .unknown, hasKernelClient: Bool = false,
         model: ConversationSourceModel? = nil) {
        self.onPick = onPick
        self.exits = exits
        self.family = family
        self.inlineField = inlineField
        self.kernelVerdict = kernelVerdict
        self.hasKernelClient = hasKernelClient
        _model = StateObject(wrappedValue: model ?? ConversationSourceModel.primed(family: family))
    }

    /// La page que sert `GET /attachments/search` : `{ attachments: [...] }`, jamais un tableau nu.
    nonisolated struct Page: Decodable, Sendable {
        let attachments: [Item]
    }

    nonisolated struct Item: Codable, Identifiable, CacheIdentifiable, Sendable {
        let id: String
        let originalName: String?
        let mimeType: String
        let fileUrl: String
        let thumbnailUrl: String?
        /// Le flou de la miniature, quand la passerelle le sert.
        let thumbHash: String?
        let uploadedBy: String?
        let createdAt: String?
        /// Servis depuis #22448 ; absents d'une passerelle plus ancienne.
        let senderName: String?
        let conversationTitle: String?
        /// La conversation d'où il vient : ce que le verrou juge (#26286).
        var conversationId: String? = nil

        /// Le fichier se lit par son identifiant : l'adresse nue de sa clé refuse un fichier scellé au repos (#13100).
        var fileAddress: String { AttachmentsEndpoint.byAttachmentId(attachmentId: id).path }

        func meta(me: String?) -> String {
            ConversationSourceMeta.line(senderName: senderName, conversationTitle: conversationTitle,
                                        mine: me != nil && uploadedBy == me, date: ConversationSourceMeta.date(createdAt))
        }
    }

    private var searchKey: String { family.rawValue + "|" + query.trimmingCharacters(in: .whitespaces) }

    /// Une passerelle d'avant #22448 ignore la famille : la page servie se filtre encore ici.
    private var shownPhase: SourcesPhase<Item> {
        let phase = model.phase
        guard case .loaded(let items) = phase else { return phase }
        return .loaded(items.filter { family.admits(mimeType: $0.mimeType) })
    }

    private var attached: [String] { pieces?.attached ?? [] }

    var body: some View {
        VStack(spacing: 0) { results }
            .safeAreaInset(edge: .top, spacing: 0) {
                MeeshySpaceSearchRow(showsField: inlineField && panelQuery == nil) {
                    ContactsSearchField(placeholder: String(localized: "meeshySpace.search", defaultValue: "Chercher dans mes médias", bundle: .main),
                                        query: $query)
                        .focused($fieldFocused)
                        .submitLabel(.search)
                        .onSubmit { fieldFocused = false }
                }
            }
            .modifier(SourcesSearchable(query: $query, isOn: !inlineField))
            .modifier(ComposerPanelQueryFollowing(query: $query))
            .task(id: searchKey) { await search(debounced: !query.trimmingCharacters(in: .whitespaces).isEmpty) }
            .modifier(ComposerPanelFieldFocusReport(focused: fieldFocused))
            .mediaSaveFlow(kernelKeep)
    }

    /// Un compte et un Kernel joignable, lus une fois par rendu — jamais par ligne.
    private var offersKeep: Bool {
        SceneSourceView.offersKeep(kernelVerdict: kernelVerdict, hasClient: hasKernelClient,
                                   isRegistered: KernelEntryAvailability.accountIsRegistered)
    }

    /// Appui long : « Ajouter au Kernel ». Le fichier se télécharge (comme pour le joindre), se range selon son
    /// type, puis sa copie s'efface.
    private func keepAction(_ item: Item, offered: Bool) -> (() -> Void)? {
        guard offered else { return nil }
        return {
            guard model.mayTake(item) else { return }
            Task {
                await kernelKeep.keepInKernel(fetching: {
                    guard let url = await SourceFiles.download(item.fileAddress, name: item.originalName ?? item.id, mimeType: item.mimeType) else { return nil }
                    return item.kernelFile(at: url)
                }, piece: item.id, discard: SourceFiles.discard)
            }
        }
    }

    @ViewBuilder private var results: some View {
        let phase = shownPhase
        Group {
            switch SourcesBlockPlan.resolve(phase: phase, query: family.searchFamily == nil ? query : nil) {
            case .skeleton:
                SourcesSkeletonRows()
            case .block where ComposerMeeshyNothingFound.concludes(panelQuery, answered: panelAnswered):
                ComposerMeeshyNothingFound(filter: family)
            case .block(let block):
                SourcesStateBlock(block: block, emptyTitle: emptyTitle(block),
                                  exits: exits, retry: { Task { await search(debounced: false) } })
                    .frame(maxHeight: .infinity, alignment: block.size == .compact ? .top : .center)
                    .padding(.top, block.size == .compact ? MeeshySpacing.lg : 0)
            case .content:
                let offered = offersKeep
                List(phase.items) { item in
                    row(item).contextMenu { KernelKeepMenuButton(action: keepAction(item, offered: offered)) }
                }
                .listStyle(.plain)
            }
        }
    }

    private var panelAnswered: Bool { panelQuery.map { model.answers(query: $0.text, family: family) } ?? false }

    private func emptyTitle(_ block: SourcesBlock) -> String {
        if block.size == .compact { return String(localized: "sources.conversations.hint", defaultValue: "Cherche par nom") }
        if query.trimmingCharacters(in: .whitespaces).isEmpty {
            return String(localized: "sources.conversations.noFamily", defaultValue: "Rien de ce genre dans tes conversations")
        }
        return String(localized: "sources.conversations.noResult", defaultValue: "Aucun fichier à ce nom")
    }

    private func row(_ item: Item) -> some View {
        let key = SourcePieceKey.attachment(item.id).rawValue
        let number = SourcesTileTap.number(of: key, attached: attached)
        let meta = item.meta(me: AuthManager.shared.currentUser?.id)
        let tap = SourcesTileTap.resolve(key: key, attached: attached, isBusy: join.isBusy)
        return CardBounceButton(action: { Task { await touch(item, key: key) } }) {
            HStack(spacing: MeeshySpacing.sm) {
                ConversationSourceThumb(item: item)
                VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                    Text(item.originalName ?? item.id).lineLimit(1)
                    if !meta.isEmpty {
                        Text(meta).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                Spacer(minLength: MeeshySpacing.sm)
                if let state = join.transferState(of: item.id) {
                    SourcesJoinControl(state: state) { Task { await touch(item, key: key) } }
                } else if let number {
                    Text("\(number)")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(Color.white)
                        .frame(width: 22, height: 22)
                        .background(Circle().fill(tint ?? MeeshyColors.brandPrimary))
                        .accessibilityHidden(true)
                }
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .modifier(ElasticPress(isEnabled: tap != .busy))
        .disabled(tap == .busy)
        .accessibilityElement(children: .combine)
        .accessibilityValue(number.map { String(localized: "meeshySpace.tile.rank", defaultValue: "Joint, numéro \($0)", bundle: .main) } ?? "")
        .accessibilityAddTraits(number != nil ? .isSelected : [])
    }

    private func touch(_ item: Item, key: String) async {
        switch SourcesTileTap.resolve(key: key, attached: attached, isBusy: join.isBusy) {
        case .remove:
            pieces?.remove(key)
        case .busy:
            return
        case .join:
            guard model.mayTake(item) else { return }
            if let provenance = item.provenance { pieces?.onTakeFile?(key, provenance) }
            await SourcesJoining.join(item.id, address: item.fileAddress, name: item.originalName ?? item.id,
                                      mimeType: item.mimeType, key: pieces == nil ? nil : key, state: $join, onPick: onPick)
        }
    }

    /// La réponse ne s'écrit que pour la requête encore affichée ; une frappe ou une puce suivante annule celle-ci
    /// sans rien peindre. Le cache se sert d'abord (`ConversationSourceModel`).
    private func search(debounced: Bool) async {
        await model.search(query: query, family: family, debounced: debounced)
    }
}

/// La miniature d'une ligne (#23119) : celle que la passerelle sert pour une image ou une vidéo, avec son flou en
/// attendant ; sinon l'icône du genre. Un fichier vidéo n'est jamais décodé comme une image.
struct ConversationSourceThumb: View {
    let item: ConversationSourceView.Item
    static let side: CGFloat = 36

    static func address(of item: ConversationSourceView.Item) -> String? {
        guard item.mimeType.hasPrefix("image/") || item.mimeType.hasPrefix("video/"),
              let thumb = item.thumbnailUrl, !thumb.isEmpty else { return nil }
        return thumb
    }

    static func symbol(_ mimeType: String) -> String {
        if mimeType.hasPrefix("image/") { return "photo" }
        if mimeType.hasPrefix("video/") { return "video" }
        if mimeType.hasPrefix("audio/") { return "waveform" }
        return "doc"
    }

    var body: some View {
        Group {
            if let address = Self.address(of: item) {
                CachedAsyncImage(url: MeeshyConfig.resolveMediaURL(address)?.absoluteString, thumbHash: item.thumbHash,
                                 showsStatusOverlays: false, autoLoad: true) { icon }
                    .scaledToFill()
                    .frame(width: Self.side, height: Self.side)
                    .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.xs, style: .continuous))
            } else {
                icon
            }
        }
        .frame(width: Self.side, height: Self.side)
        .accessibilityHidden(true)
    }

    private var icon: some View {
        Image(systemName: Self.symbol(item.mimeType)).foregroundStyle(.secondary)
    }
}

/// `.searchable` seulement là où une barre de navigation l'accueille.
private struct SourcesSearchable: ViewModifier {
    @Binding var query: String
    let isOn: Bool

    func body(content: Content) -> some View {
        if isOn { content.searchable(text: $query) } else { content }
    }
}
