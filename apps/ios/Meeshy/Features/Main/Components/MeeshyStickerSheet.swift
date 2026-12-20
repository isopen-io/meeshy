import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - La feuille de stickers du produit (#9189, #9190)

/// **Ce que l'auteur a choisi dans la feuille** — une famille par cas. La
/// destination décide de ce qu'elle en fait : l'ENVOYER (conversation) ou le
/// POSER (scène d'un post, d'un réel ou d'une story).
enum StickerSheetChoice {
    case emoji(String)
    case library(StoryStickerLibraryItem)
    case template(StickerTemplate, slots: [String: String])
    case locationTemplate(SharedPlace, StickerTemplate)
    case mee(MeeSticker)
    /// Un Instant de Mee, ce qu'il écrit et, sous la puce Vivant, le direct qu'il emporte (#23432).
    case instant(MeeInstant, slots: [MeeSlot: String], live: StickerLive?)
    /// Un dessin d'Instant (#23432), et ce qu'il écrit — en direct, le marqueur et le fuseau de l'auteur.
    case vivant(StickerVivant, slots: [String: String])
    case packItem(StickerPack, StickerPackItem)
    /// Un sticker du catalogue Meeshy (#22810), avec l'image de repos de son film.
    case catalogue(StickerCataloguePick)
    /// Un sticker choisi PAR SA RÉFÉRENCE (#23147), avec l'échelle de pose que la feuille a lue sur l'item.
    case reference(StickerReferencePick)
}

/// **La seule chose qui distingue une feuille d'une autre** : ce que devient
/// un choix, et l'apparence des gabarits (contournés de blanc là où ils
/// partent contournés — la conversation, #9060 ; nus sur une scène).
struct StickerSheetDestination {
    let diesCut: Bool
    /// La Boutique de la feuille mène à la vitrine unique (« Plus dans la boutique », #10712).
    /// La conversation l'offre ; la scène d'un composer non — partir vers Réglages y
    /// laisserait la composition derrière une couverture.
    var leadsToVitrine = false
    /// La feuille pose-t-elle des LIENS (#25072) ? Seule une scène de post, de réel ou de story le fait :
    /// un lien y devient un sticker qu'on déplace, et qui s'ouvre à la lecture. La conversation garde ses
    /// liens dans le texte.
    var posesSceneLinks = false
    /// Un sticker choisi ici peut-il rejoindre la bibliothèque du SERVEUR (#23150) ? Interrogée AU MOMENT de
    /// l'envoi, jamais au rendu de la feuille ; non par défaut : seule une destination qui sait que le serveur peut
    /// lire ce qu'on y pose l'autorise — jamais une conversation chiffrée de bout en bout, ni une conversation que
    /// cet appareil a VUE chiffrée, dont le serveur ne doit voir aucun clair.
    var mayKeepInServerLibrary: @MainActor () async -> Bool = { false }
    let onChoice: (StickerSheetChoice) -> Void
    /// Ce que devient un sticker choisi PAR SA RÉFÉRENCE (#23147). Une destination qui la sait envoyer la donne ;
    /// tant qu'elle est `nil`, la feuille garde ses sources d'hier et les favoris ne migrent pas — un favori
    /// traduit en référence ne se dessinerait nulle part.
    var onReference: ((StickerReferencePick) -> Void)? = nil

    /// La même destination, qui sait aussi recevoir un sticker par sa référence.
    func receivingReferences(_ onReference: @escaping (StickerReferencePick) -> Void) -> StickerSheetDestination {
        var served = self
        served.onReference = onReference
        return served
    }

    /// Le pack à aller chercher pour compléter la moitié qui attend (#23049). Une destination qui ne mène pas
    /// à la vitrine n'annonce rien : la ligne serait une porte sur rien.
    func missingComplementPack(for invitation: StickerComplementInvitation?, installed: [StickerPack]?) -> String? {
        guard leadsToVitrine else { return nil }
        return invitation?.missingPack(installed: installed)
    }
}

/// **Où la feuille est montée.** Présentée, elle pose ses crans et sa poignée ;
/// posée dans le tiroir d'une barre (#22112), elle n'en pose aucun — sinon elle
/// les imposerait à la feuille qui héberge la barre (les commentaires).
enum StickerSheetPresentation {
    case sheet
    case embedded

    var detents: Set<PresentationDetent>? {
        switch self {
        case .sheet: return [.medium, .large]
        case .embedded: return nil
        }
    }
}

/// **UNE feuille de stickers pour toutes les portes** (#9189, porteur
/// 2026-10-02 : « afficher la même feuille de sticker lors de l'appel des
/// stickers de composition de scène réel, story, post etc. ! On doit avoir un
/// seul composant ! »).
///
/// La conversation la montait avec tous ses injecteurs ; la scène du composer
/// la montait nue (ni Mee, ni Instants, ni « Mes stickers », détente moyenne
/// seule) ; l'atelier du SDK en montait une troisième. Les injecteurs vivent
/// désormais ICI, une fois : chaque destination reçoit les mêmes onglets, les
/// mêmes détentes, et la même vue à plat (#23116) : puces, catégories, packs installés et boutique en fin.
///
/// Garde : `StickerSheetHasOneMountSiteTests` — `StickerPickerView(` ne se
/// monte nulle part ailleurs, app et SDK confondus.
struct MeeshyStickerSheet: View {
    let destination: StickerSheetDestination
    var accentColor: String
    var presentation: StickerSheetPresentation
    @ObservedObject var packs: StickerPackStore
    /// Le catalogue Meeshy, gardé pour la session et relu à l'ouverture, la copie de l'appareil d'abord.
    @ObservedObject var catalogue: ComposerStickerCatalogue
    /// Ce que l'endroit où la feuille s'ouvre sait (#22810) : le message en cours, la moitié qui attend.
    @Environment(\.stickerCatalogueContext) private var catalogueContext
    /// Ce que le panneau d'ajout dit déjà à la vue (sa puce, ses suggérés) ; ailleurs, la feuille le compose.
    @Environment(\.stickerFlatHost) private var panelHost
    @Environment(\.dismiss) private var dismiss
    /// La fiche du pack qui porte le complément, au-dessus de la feuille (#23105).
    @StateObject private var packFiche = PackShowcaseModel()
    /// La puce GIF : servie quand `/integrations` a donné une clé KLIPY à iOS (#22998) ET que la destination sait
    /// envoyer une référence (#23146).
    @ObservedObject var klipy: KlipyAvailability
    /// Les packs installés, par référence (#23147), cache d'abord.
    @ObservedObject var installedShelf: InstalledStickerShelfStore

    init(destination: StickerSheetDestination, accentColor: String = MeeshyColors.brandPrimaryHex,
         presentation: StickerSheetPresentation = .sheet, packs: StickerPackStore = .shared,
         catalogue: ComposerStickerCatalogue = .shared, klipy: KlipyAvailability = .shared,
         installedShelf: InstalledStickerShelfStore = .shared) {
        self.destination = destination
        self.accentColor = accentColor
        self.presentation = presentation
        self.packs = packs
        self.catalogue = catalogue
        self.klipy = klipy
        self.installedShelf = installedShelf
    }

    /// Les packs installés servis à la vue, là où la destination sait envoyer une référence et qu'au moins un
    /// pack est sur l'étagère ; sinon `nil`, et la feuille garde ses sources d'hier.
    /// Le titre d'une adresse, lu par le cache des aperçus de l'app (#25072).
    private var sceneLinkPreview: StickerSceneLinkPreview {
        StickerSceneLinkPreview { url in
            await LinkPreviewStore.shared.resolvedMetadata(for: url.absoluteString)?.title
        }
    }

    private var revisionShelf: StickerRevisionShelf? {
        guard let onReference = destination.onReference, let shelf = installedShelf.shelf, !shelf.packs.isEmpty
        else { return nil }
        return StickerRevisionShelf(shelf: shelf, prism: ReaderPrism.resolve(for: AuthManager.shared.currentUser),
                                    labels: .app, onPick: onReference)
    }

    var body: some View {
        let choose = destination.onChoice
        let invitation = catalogueContext?.invitation()
        let draft = catalogueContext?.draft() ?? ""
        let missingPack = destination.missingComplementPack(for: invitation, installed: packs.installed)
        StickerPickerView(onStickerSelected: { choose(.emoji($0)) },
                          onLibraryStickerSelected: { choose(.library($0)) },
                          onTemplateSelected: { choose(.template($0, slots: $1)) },
                          onLocationTemplateSelected: { choose(.locationTemplate($0, $1)) })
            .storyPasteProvided()
            .storyStickerLibraryProvided()
            .stickerNearbyPlacesProvided()
            .stickerSheetDieCut(destination.diesCut)
            .stickerSceneLinksProvided(destination.posesSceneLinks ? sceneLinkPreview : nil)
            .meeStickersProvided { choose(.mee($0)) }
            .meeInstantsProvided { choose(.instant($0, slots: $1, live: $2)) }
            .stickerVivantsProvided { choose(.vivant($0, slots: $1)) }
            // Le complément d'une moitié de créateur attend dans SON pack (#22861) : la feuille s'y ouvre.
            .stickerPackShelfProvided(StickerPackShelf(
                installed: packs.installed,
                onPick: { choose(.packItem($0, $1)) },
                shop: { erased(.shop) },
                completing: invitation?.packComplements(installed: packs.installed)
            ))
            // Le catalogue Meeshy (#22810), rangé par la vue sous ses puces et ses humeurs (#23116) ; ses
            // compléments de la moitié qui attend ouvrent la vue sur Duo.
            .stickerCatalogueShelfProvided(catalogue.source.map { source in
                StickerCatalogueShelf.serving(source, completing: invitation?.templateIds ?? []) { entry, side in
                    erased(.catalogueCell(entry, title: source.title(of: entry), side: side))
                } instantCell: { cell in
                    erased(.catalogueInstantCell(cell, title: source.title(of: cell.entry)))
                }
            })
            .stickerRevisionShelfProvided(revisionShelf)
            .stickerGifShelfProvided(KlipyReferencePick.shelf(client: klipy.client, onReference: destination.onReference))
            .stickerFlatHostProvided(panelHost ?? revisionShelf.map {
                Self.host(draft: draft, installed: $0.shelf, accent: Color(hex: accentColor))
            } ?? Self.host(draft: draft, catalogue: catalogue.source, accent: Color(hex: accentColor)))
            // « Ma position… » ouvre la carte (#7922) ; sans ce fournisseur, la
            // puce n'est pas rendue. La même carte pose la destination de « Distance de » (#23188).
            .storyLocationPickerProvided(accentColor: accentColor)
            // La température et la météo des Instants, lues au toucher de leur icône (#23188).
            .stickerWeatherProvided(StickerOpenMeteo.shared)
            // Le complément attend dans un pack que ce lecteur n'a pas (#23049) : une ligne le dit et y mène.
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if let missingPack {
                    StickerComplementPackNotice(packName: packName(missingPack)) { open(pack: missingPack) }
                }
            }
            .stickerPackShowcase(packFiche, packs: packs.state.catalogue, pending: packs.state.pending) { pack in
                Task { await packs.toggle(pack, refreshing: installedShelf) }
            }
            .modifier(StickerSheetDetents(detents: presentation.detents))
            .task { await packs.loadInstalled() }
            .task { await catalogue.refresh() }
            .task { await klipy.refresh() }
            // Les packs installés, puis la migration UNIQUE des favoris hérités — seulement là où une référence
            // se choisit et se dessine.
            .task(id: destination.onReference != nil) {
                guard destination.onReference != nil else { return }
                await installedShelf.refresh()
                if installedShelf.shelf?.packs.isEmpty == false { await installedShelf.migrateUsage() }
            }
            // Le nom du pack vient de la Boutique, cache d'abord : elle n'est relue que s'il y a un pack à nommer.
            .task(id: missingPack) {
                if missingPack != nil { await packs.loadCatalogue() }
            }
            // Les films des packs installés sont connus avec eux (#22862) : une bulle les joue sans redemander
            // le pack.
            .task(id: packs.installed?.map(\.slug)) {
                for pack in packs.installed ?? [] {
                    await StickerPackFilmStore.shared.note(pack: pack)
                }
            }
    }

    /// Hors du panneau, « Suggérés » suit le message en cours d'écriture, comme la barre (#22939) ; sans texte
    /// qui appelle, le moment (#23125).
    static func host(draft: String, catalogue: StickerCatalogueSource?, accent: Color,
                     moment: StickerMomentReading = ComposerStickerShelf.momentNow()) -> StickerFlatHost {
        let suggested = ComposerStickerShelf.suggested(reading: ComposerTextReading(text: draft),
                                                       catalog: MeeStickerCatalog.all, catalogue: catalogue,
                                                       moment: moment)
        return StickerFlatHost(suggested: suggested?.items.map(\.shelfItem) ?? [], suggestedWord: suggested?.word,
                               suggestedFromText: suggested?.fromText == true, draft: draft, accent: accent)
    }

    /// « Suggérés » nourri par les packs installés (#23147) : ce que le message en cours appelle, par les mêmes
    /// lois de sens ; sans texte qui appelle, le moment.
    static func host(draft: String, installed: StickerInstalledShelf, accent: Color,
                     moment: StickerMomentReading = ComposerStickerShelf.momentNow()) -> StickerFlatHost {
        let reading = ComposerTextReading(text: draft)
        let fromText = reading.isBlank ? [] : installed.suggestions(for: reading.text,
                                                                     limit: ComposerStickerShelf.catalogueSuggestionLimit)
        let items = fromText.isEmpty
            ? Array(installed.momentary(moment).prefix(ComposerStickerShelf.catalogueSuggestionLimit))
            : fromText
        return StickerFlatHost(suggested: items.map(StickerShelfItem.packRef), suggestedWord: nil,
                               suggestedFromText: !fromText.isEmpty, draft: draft, accent: accent)
    }

    private func packName(_ slug: String) -> String? {
        packs.state.catalogue?.first { $0.slug == slug }?.name
    }

    /// La fiche du pack s'ouvre au-dessus de la feuille, sans quitter la conversation (#23105) : le pack
    /// installé, la fiche refermée, la feuille est sur lui, compléments en premier. Un pack que la Boutique ne
    /// connaît pas encore garde le chemin de la vitrine unique (#10703).
    private func open(pack slug: String) {
        switch StickerComplementPackDoor.opening(slug: slug, shop: packs.state.catalogue) {
        case .fiche(let slug):
            packFiche.openDetail(domain: .sticker, slug: slug)
        case .vitrine(let link):
            dismiss()
            DeepLinkRouter.shared.pendingDeepLink = link
        }
    }

    /// Ce que l'app sert à la vue du SDK : la boutique, que la vue monte depuis « Plus de stickers », et la case
    /// d'un sticker du catalogue.
    private enum HostPage {
        case shop
        case catalogueCell(StickerCatalogueEntry, title: String, side: CGFloat)
        case catalogueInstantCell(StickerCatalogueInstantCell, title: String)
    }

    /// Le sticker part tout de suite ; s'il vient d'un pack qu'on n'a pas, ce pack s'installe derrière (#23737).
    private func adopting(_ entry: StickerCatalogueEntry, send: () -> Void) {
        send()
        Task { await catalogue.adopt(entry) }
    }

    /// La vue reçoit ces pièces par l'environnement, qui ne porte aucun type générique : elles s'effacent ICI,
    /// en un seul site.
    private func erased(_ page: HostPage) -> AnyView {
        AnyView(hostPage(page))
    }

    @ViewBuilder
    private func hostPage(_ page: HostPage) -> some View {
        switch page {
        case .shop:
            StickerPackShopScreen(store: packs, leadsToVitrine: destination.leadsToVitrine, installedShelf: installedShelf)
        case .catalogueCell(let entry, let title, let side):
            StickerCatalogueCell(entry: entry, title: title, side: side) { pick in
                adopting(entry) { destination.onChoice(.catalogue(pick)) }
            }
        case .catalogueInstantCell(let cell, let title):
            StickerCatalogueInstantShelfCell(cell: cell, title: title) { pick in
                adopting(cell.entry) { destination.onChoice(.catalogue(pick)) }
            }
        }
    }
}

private struct StickerSheetDetents: ViewModifier {
    let detents: Set<PresentationDetent>?

    @ViewBuilder
    func body(content: Content) -> some View {
        if let detents {
            content.presentationDetents(detents).presentationDragIndicator(.visible)
        } else {
            content
        }
    }
}

/// La Boutique, branchée sur le magasin : la vue du SDK ne parle à aucun
/// service, celle-ci lui remet l'état optimiste et le geste.
struct StickerPackShopScreen: View {
    @ObservedObject var store: StickerPackStore
    var leadsToVitrine = false
    /// Les packs installés par référence (#23147) : un pack installé ou retiré ici rejoint ou quitte l'étagère.
    var installedShelf: any InstalledStickerShelfProviding = InstalledStickerShelfStore.shared

    @Environment(\.dismiss) private var dismiss
    /// Montée par la vue à plat, la boutique y reçoit la fermeture de la vue entière : partir vers la vitrine
    /// ne laisse pas la feuille de stickers derrière.
    @Environment(\.meeshySheetClose) private var closeHost

    /// UNE SEULE BOUTIQUE (#10712, spec § 9) : ce qu'on possède est dans les onglets
    /// de la feuille, le reste dans la vitrine unique, filtrée sur les stickers.
    static let vitrine: DeepLink = .packShop(domain: .sticker)

    var body: some View {
        VStack(spacing: 0) {
            StickerPackShopView(packs: store.state.catalogue,
                                pending: store.state.pending,
                                showsFailure: store.state.failed) { pack in
                Task { await store.toggle(pack, refreshing: installedShelf) }
            }
            if leadsToVitrine {
                vitrineLink
            }
        }
        .task { await store.loadCatalogue() }
    }

    private var vitrineLink: some View {
        Button {
            if let closeHost { closeHost() } else { dismiss() }
            DeepLinkRouter.shared.pendingDeepLink = Self.vitrine
        } label: {
            Label(String(localized: "sticker.sheet.shopMore", defaultValue: "Plus dans la boutique", bundle: .main), systemImage: "bag")
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                .foregroundStyle(MeeshyColors.indigo500)
                .frame(maxWidth: .infinity, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.sm)
    }
}

// MARK: - Le complément attend dans un pack qu'on n'a pas (#23049)

/// **Où mène la ligne, et ce qu'elle dit.** Fonctions pures : la vue ne fait que les afficher.
enum StickerComplementPackDoor {
    /// Où un toucher de la ligne mène.
    enum Opening: Equatable {
        /// La fiche du pack, au-dessus de la feuille : on ne quitte pas la conversation.
        case fiche(slug: String)
        /// La vitrine unique, centrée sur ce pack.
        case vitrine(DeepLink)
    }

    /// La fiche s'ouvre sur place quand la Boutique connaît ce pack : elle sait alors le montrer et
    /// l'installer. Tant qu'elle ne l'a pas lu, ou si elle ne le liste pas, la ligne mène à la vitrine.
    static func opening(slug: String, shop: [StickerPack]?) -> Opening {
        guard shop?.contains(where: { $0.slug == slug }) == true else { return .vitrine(vitrine(slug: slug)) }
        return .fiche(slug: slug)
    }

    /// La vitrine des stickers, centrée sur le pack qui porte le complément.
    static func vitrine(slug: String) -> DeepLink {
        .packShop(domain: .sticker, pack: slug)
    }

    /// « Son complément est dans le pack « Ours » » ; sans nom connu, la ligne le dit sans le nommer.
    static func line(packName: String?) -> String {
        guard let name = packName?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty else {
            return String(localized: "sticker.sheet.complement.inAPack",
                          defaultValue: "Son complément est dans un pack que vous n'avez pas", bundle: .main)
        }
        return String(format: String(localized: "sticker.sheet.complement.inPack",
                                     defaultValue: "Son complément est dans le pack « %@ »", bundle: .main), name)
    }
}

/// **La ligne qui mène au pack du complément** (`docs/product/stickers-a-deux.md`). Une moitié de créateur dont
/// le complément n'est sur aucune page de ce lecteur ne reste pas sans chemin : la ligne porte le signe des
/// stickers à deux, dit où est le complément, et un toucher ouvre la fiche de ce pack.
struct StickerComplementPackNotice: View {
    let packName: String?
    let onOpen: () -> Void

    var body: some View {
        Button {
            onOpen()
        } label: {
            HStack(spacing: MeeshySpacing.sm) {
                StickerPairSign()
                Text(StickerComplementPackDoor.line(packName: packName))
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium))
                    .foregroundStyle(.primary)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text(String(localized: "message.sticker.viewPack", defaultValue: "Voir le pack", bundle: .main))
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                    .foregroundStyle(MeeshyColors.indigo500)
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .frame(maxWidth: .infinity, minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .background(.thinMaterial)
        .accessibilityIdentifier("sticker.sheet.complement.viewPack")
    }
}
