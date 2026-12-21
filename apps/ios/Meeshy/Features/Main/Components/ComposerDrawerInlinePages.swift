import SwiftUI
import MeeshySDK
import Contacts
import MeeshyUI

/// **Les vues EN LIGNE d'un onglet du panneau d'ajout** (#22694) : l'hôte de
/// la barre sert, pour un onglet, la vue qui s'y montre — le sondage à
/// composer, la carte de position, les contacts, l'espace Meeshy — au lieu
/// d'une porte qui ouvre une feuille modale.
///
/// La barre ne sait pas construire ces vues (elles portent le pipeline de
/// l'hôte : brouillon, lieu en attente, carte de contact) ; elle les monte,
/// leur remet sa fermeture par `meeshySheetClose` et garde la porte pour
/// l'onglet qu'un hôte ne sert pas encore en ligne. L'hôte les pose par
/// l'ENVIRONNEMENT, comme la caméra des commentaires : l'appel de la barre
/// ne change pas.
///
/// **Deux valeurs se comparent par ce que leurs pages MONTRENT** (#24328) : l'hôte
/// les repose à chaque passe, et des fermetures neuves rendaient la valeur toujours
/// « changée », donc la barre entière invalidée par l'environnement à chaque passe
/// de la conversation. L'égalité porte sur `served` et `identity` ; un hôte qui la
/// déclare fait passer ses fermetures par un relais stable
/// (`ComposerDrawerPagesRelay`), pour qu'une valeur gardée parce qu'égale ne serve
/// jamais un constructeur périmé.
struct ComposerDrawerInlinePages: Equatable {
    let page: (ComposerDrawerTab) -> AnyView?
    /// Ce que devient une carte de contact : la section Contacts de Récents
    /// la rejoint sans repasser par l'onglet (#22446). `nil`, pas de section.
    var onContact: ((CNContact) -> Void)?
    /// Les onglets que l'hôte sert en ligne. L'espace Meeshy et le Kernel
    /// n'existent que servis ici : la feuille « Sources » est retirée (#22456).
    var served: Set<ComposerDrawerTab> = []
    /// Ce que les pages montrent. Sans déclaration, chaque valeur est unique :
    /// elle n'est égale qu'à elle-même, comme avant #24328.
    var identity = Identity.unique()

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.identity == rhs.identity && lhs.served == rhs.served
    }

    /// Les valeurs qui décident de ce qu'une page montre, et seulement elles.
    nonisolated struct Identity: Hashable, Sendable {
        let parts: [String]

        static func unique() -> Identity { Identity(parts: [UUID().uuidString]) }

        /// La conversation : la teinte, la conversation, les actions de l'espace Meeshy offertes,
        /// les liens et le partage en direct offerts, la langue du sondage, les médias Meeshy déjà joints, dans leur ordre.
        static func conversation(accentColor: String, conversationId: String, spaceActions: Set<MeeshySpaceAction>,
                                 offersLinks: Bool, offersLiveShare: Bool, pollLanguage: String,
                                 attachedSourcePieces: [String]) -> Identity {
            Identity(parts: ["conversation", accentColor, conversationId,
                             spaceActions.map(\.rawValue).sorted().joined(separator: ","),
                             offersLinks ? "liens" : "", offersLiveShare ? "direct" : "", pollLanguage] + attachedSourcePieces)
        }
    }

    func serves(_ tab: ComposerDrawerTab) -> Bool { served.contains(tab) }

    /// Les onglets que la conversation sert EN LIGNE. Sondage et Position y
    /// sont depuis que leurs champs font céder le panneau au clavier
    /// (`composerPanelFieldFocus`, écran P5, #22112, #22785).
    nonisolated static let conversationTabs: Set<ComposerDrawerTab> = [.contact, .meeshy, .kernel, .poll, .location]

    /// Les onglets qu'un commentaire ou une réponse à une story sert en ligne (#23056).
    nonisolated static let placeTabs: Set<ComposerDrawerTab> = [.location]

    /// **La Position en ligne d'un hôte qui pose un lieu en attente** (commentaire, réponse à une story, #23056) :
    /// la carte de la conversation, montée sous la barre ; le lieu choisi rejoint la zone et le panneau se referme.
    static func place(accentColor: String, onPlace: @escaping (SharedPlace) -> Void) -> ComposerDrawerInlinePages {
        ComposerDrawerInlinePages(page: { tab in
            guard placeTabs.contains(tab) else { return nil }
            return ComposerBarSlot.erase(LocationPickerView(accentColor: accentColor, inline: true, onSelect: onPlace))
        }, served: placeTabs, identity: Identity(parts: ["place", accentColor]))
    }
}

/// **Le relais des pages d'un hôte qui les repose à chaque passe** (#24328) : tenu en
/// `@State`, l'hôte y range à chaque passe son dernier constructeur et son dernier
/// destinataire de contact ; les pages qu'il remet ne font qu'appeler le relais. Une
/// valeur que SwiftUI garde parce qu'elle est égale à la nouvelle sert donc toujours
/// ce que l'hôte vient de construire.
final class ComposerDrawerPagesRelay {
    var page: (ComposerDrawerTab) -> AnyView? = { _ in nil }
    var onContact: (CNContact) -> Void = { _ in }

    nonisolated deinit {}

    func pages(served: Set<ComposerDrawerTab>, identity: ComposerDrawerInlinePages.Identity) -> ComposerDrawerInlinePages {
        ComposerDrawerInlinePages(page: { [weak self] tab in self?.page(tab) ?? nil },
                                  onContact: { [weak self] contact in self?.onContact(contact) },
                                  served: served, identity: identity)
    }
}

/// Ce que montre la page d'un onglet : son propre contenu (Récents, Stickers,
/// Emoji ; la Galerie quand elle porte la grille des médias, Récents étant en
/// sections, #22446 ; Meeshy quand l'hôte reçoit les fichiers, #22447, #23087), la vue que l'hôte sert en ligne, ou à défaut sa porte (#22694).
nonisolated enum ComposerDrawerPageRoute: Equatable, Sendable {
    case content
    case inline
    case door

    static func route(_ tab: ComposerDrawerTab, servedInline: Bool, galleryIsGrid: Bool = false,
                      filesServed: Bool = false) -> Self {
        switch tab {
        case .recents, .stickers, .emoji: return .content
        case .gallery where galleryIsGrid: return .content
        case .meeshy where filesServed: return .content
        case .gallery, .meeshy, .poll, .location, .contact, .kernel: return servedInline ? .inline : .door
        }
    }

    /// La page que le panneau montre : l'onglet choisi tant qu'il est servi, sinon le premier.
    /// Une voisine montée d'avance n'est pas courante (la carte n'y demande pas la position).
    static func isCurrent(_ tab: ComposerDrawerTab, selection: ComposerDrawerTab?, tabs: [ComposerDrawerTab]) -> Bool {
        MeeshyAddPanelRule.current(chosen: selection, order: tabs) == tab
    }
}

private struct ComposerDrawerInlinePagesKey: EnvironmentKey {
    static let defaultValue: ComposerDrawerInlinePages? = nil
}

private struct ComposerPanelPageIsCurrentKey: EnvironmentKey {
    static let defaultValue = true
}

extension EnvironmentValues {
    var composerDrawerPages: ComposerDrawerInlinePages? {
        get { self[ComposerDrawerInlinePagesKey.self] }
        set { self[ComposerDrawerInlinePagesKey.self] = newValue }
    }

    /// La page en ligne est celle que le panneau montre ; hors du panneau (une feuille), toujours vrai.
    var composerPanelPageIsCurrent: Bool {
        get { self[ComposerPanelPageIsCurrentKey.self] }
        set { self[ComposerPanelPageIsCurrentKey.self] = newValue }
    }
}

/// La page d'un onglet que l'hôte peut servir en ligne : la vue en ligne,
/// fermée vers le panneau et jamais vers l'écran, à défaut la porte (#22694).
struct ComposerDrawerRoutedPage: View {
    let tab: ComposerDrawerTab
    let inline: AnyView?
    let tint: Color
    let onClosePanel: () -> Void
    let onDoor: () -> Void

    var body: some View {
        switch ComposerDrawerPageRoute.route(tab, servedInline: inline != nil) {
        case .inline:
            inline.environment(\.meeshySheetClose, onClosePanel)
                .environment(\.composerPanelTint, tint)
        case .door:
            if let verb = tab.doorAction {
                ComposerDrawerDoorPage(tab: tab, verb: verb, tint: tint, onOpen: onDoor)
            }
        case .content:
            EmptyView()
        }
    }
}

/// **Le verdict du Kernel, gardé à jour par le panneau** (#23181) : à son ouverture, le verdict appris ailleurs
/// entre-temps, puis la lecture du statut s'il reste inconnu (`ComposerKernelTab.readsStatusOnOpen`) ; ensuite,
/// tout verdict que la mémoire apprend. L'onglet My Kernel paraît ainsi dès que le serveur le sert.
struct ComposerKernelVerdictWatch: ViewModifier {
    @Binding var verdict: GatewayCapabilityVerdict
    let seedOffers: Bool
    let servedInline: Bool

    func body(content: Content) -> some View {
        content
            .task { await refresh() }
            .onReceive(NotificationCenter.default.publisher(for: GatewayCapabilityMemory.didChange)
                .receive(on: DispatchQueue.main)) { _ in verdict = GatewayCapabilityMemory.shared.verdict(.kernel) }
    }

    private func refresh() async {
        verdict = GatewayCapabilityMemory.shared.verdict(.kernel)
        guard ComposerKernelTab.readsStatusOnOpen(seedOffers: seedOffers, servedInline: servedInline,
                                                  hasClient: KernelOpaqueProvider.isEmbedded, verdict: verdict) else { return }
        verdict = await KernelEntryAvailability.resolve()
    }
}
