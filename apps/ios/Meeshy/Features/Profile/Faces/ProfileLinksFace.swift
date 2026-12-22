import SwiftUI
import MeeshySDK
import MeeshyUI

/// Mes liens (#18871, planche `Moi-Liens`) : ce qui amène vers moi. La page « Mes liens » les montre tous ; sur ma
/// fiche, la face Liens n'existe plus (#20177) : le billet de mon lien et mes liens créés se posent en tête de la face
/// Actions (`showsAddresses: false`), et « Mes adresses » vit sur la Vitrine.
///
/// Faite du kit (loi 12) : mon lien de profil sur un billet héros (K30) avec son QR (K31), qui s'agrandit en carte, et
/// ses trois gestes libellés (K32) — Copier, Envoyer, Sans contact : la plaque EST le geste QR, la grille ne le redit
/// pas (#25583) —, « Mes adresses » en billets compacts sur un rail, « Liens créés » en
/// billets de rangée filtrés par famille (K04), chacun avec son chiffre. Le cache se peint d'abord, le réseau revalide
/// en silence (loi 8) ; une section vide a une sortie, une section en échec a « Réessayer ».
///
/// Sans en-tête de face (#19782) : ni avatar, ni « Mes liens » en grand, ni pseudo — la fiche les porte déjà au-dessus,
/// et la page « Mes liens » poussée a le sien.
///
/// Sur ma fiche (#21396), « Liens créés » n'est qu'un APERÇU (`createdLinksLimit`) qui mène à « Mes liens », et
/// l'`interlude` (« Montrer ») se pose entre le billet et mes liens créés : des centaines de liens ne repoussent plus
/// les réglages de la face Actions.
struct ProfileLinksFace<Interlude: View>: View {
    let user: MeeshyUser?
    let accentColor: String
    /// « Mes adresses » : sur la page « Mes liens » ; sur ma fiche, la Vitrine les porte.
    let showsAddresses: Bool
    /// Le nombre de liens créés montrés avant « Voir tous mes liens » ; `nil` : tous (la page « Mes liens »).
    let createdLinksLimit: Int?
    /// Une demande de création venue d'ailleurs (le bouton à côté du sélecteur de faces) : ouverte, puis consommée.
    let createRequested: Binding<Bool>
    let onOpen: (Route) -> Void
    /// Ce qui se pose entre le billet de mon lien et mes liens créés.
    private let interlude: Interlude

    @StateObject private var links: ProfileLinksFaceModel
    @ObservedObject private var addresses: ProfileAddressesStore
    @StateObject private var visits: ProfileLinkVisitsModel
    @State private var presented: ProfileLinksPresented?
    @State private var sent: SharedContentWrapper?
    /// La plaque QR et « Sans contact » sont liés à la carte qu'ils ouvrent : elle s'agrandit depuis eux (iOS 18+).
    @Namespace private var cardZoom
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    init(user: MeeshyUser?, accentColor: String, showsAddresses: Bool = true, createdLinksLimit: Int? = nil,
         createRequested: Binding<Bool> = .constant(false),
         links: ProfileLinksFaceModel? = nil, addresses: ProfileAddressesStore = .shared,
         visits: ProfileLinkVisitsModel? = nil, onOpen: @escaping (Route) -> Void,
         @ViewBuilder interlude: () -> Interlude) {
        self.user = user
        self.accentColor = accentColor
        self.showsAddresses = showsAddresses
        self.createdLinksLimit = createdLinksLimit
        self.createRequested = createRequested
        self.onOpen = onOpen
        self.interlude = interlude()
        _links = StateObject(wrappedValue: links ?? ProfileLinksFaceModel())
        _addresses = ObservedObject(wrappedValue: addresses)
        _visits = StateObject(wrappedValue: visits ?? ProfileLinkVisitsModel())
    }

    private var accent: Color { Color(hex: accentColor) }

    /// Sous « Réduire les animations », la carte paraît par la transition standard.
    private var cardZoomSpace: Namespace.ID? {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) ? nil : cardZoom
    }
    private var profileLink: ProfileLink? { ProfileLink(username: user?.username) }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xxl) {
            if let profileLink {
                ProfileNoveltyReader(feature: .profileLink, accountId: user?.id) { badge in
                    profileTicket(profileLink, badge: badge)
                }
                .meeshyCascade(rank: 1)
            }
            if showsAddresses {
                ProfileAddressesRail(store: addresses, accent: accent, accountId: user?.id,
                                     onManage: { onOpen(.myAddresses) })
                    .meeshyCascade(rank: 2)
            }
            interlude
                .meeshyCascade(rank: 3)
            ProfileCreatedLinks(model: links, accent: accent, previewLimit: createdLinksLimit, onOpen: onOpen,
                                onCreate: { presented = .create })
                .meeshyCascade(rank: 4)
        }
        .meeshyCascadeFace()
        .task { await loadAll() }
        .task(id: createRequested.wrappedValue) { openRequestedCreation() }
        .modifier(ProfileLinksPresentations(
            user: user, link: profileLink, accentColor: accentColor, profileVisits: visits.monthVisits,
            presented: $presented, sent: $sent, onOpen: onOpen, onCreated: { Task { await links.refresh() } },
            cardZoomSpace: cardZoomSpace
        ))
    }

    private func openRequestedCreation() {
        guard createRequested.wrappedValue else { return }
        createRequested.wrappedValue = false
        presented = .create
    }

    private func loadAll() async {
        async let created: Void = links.load()
        let addressStore = showsAddresses ? addresses : nil
        async let mine: Void? = addressStore?.load()
        async let counted: Void = visits.load(ownerId: user?.id, link: profileLink)
        _ = await (created, mine, counted)
    }

    // MARK: - Mon lien de profil

    /// Le billet héros : « Mon lien de profil », l'adresse en chasse fixe, « 1 719 visites ce mois » dès que la
    /// passerelle le sert (#19489, rien sinon) et le QR qui s'agrandit ; sous la coupe, les quatre gestes. Le QR ne
    /// porte que l'adresse publique, jamais une donnée de cercle. « Nouveau » suit le titre à sa première apparition.
    private func profileTicket(_ link: ProfileLink, badge: String?) -> some View {
        let month = visits.monthVisits
        let spoken = [ProfileLinksCopy.profileLinkTitle, link.displayText, month.map { ProfileLinksCopy.visitsFigure($0) }]
        return MeeshyTicket(
            title: ProfileLinksCopy.profileLinkTitle,
            code: link.displayText,
            tint: accent,
            figure: month.map { $0.formatted() },
            figureCaption: month.map { ProfileLinksCopy.visitsThisMonth($0) },
            size: .hero,
            isFlipped: false,
            isSelected: false,
            isDragging: false,
            label: spoken.compactMap { $0 }.joined(separator: ", "),
            titleBadge: badge,
            onPress: nil,
            stub: { profileActions(link) },
            leading: { EmptyView() },
            trailing: {
                MeeshyCodePlate(payload: link.url.absoluteString, label: ProfileLinksCopy.enlargeQR, tint: accent,
                                side: MeeshyCodeCardSize.mini.side, style: .plain, onPress: { presented = .card(.qr) })
                    .zoomTransitionSource(id: ProfileCardZoom.sourceID(.qr), in: cardZoomSpace)
            },
            status: { EmptyView() },
            back: { EmptyView() }
        )
        .accessibilityAction(named: Text(ProfileLinksCopy.enlargeQR)) { presented = .card(.qr) }
        .accessibilityIdentifier("profile.links.profileTicket")
    }

    private func profileActions(_ link: ProfileLink) -> some View {
        MeeshyActionGrid(columns: .fixed(3)) {
            MeeshyLabeledAction(title: ProfileLinksCopy.copy, systemImage: "doc.on.doc", tint: accent,
                                hint: link.displayText,
                                action: { LinksClipboard.copy(link.url.absoluteString, message: ProfileLinksCopy.copied) })
            MeeshyLabeledAction(title: ProfileLinksCopy.send, systemImage: "paperplane", tint: accent,
                                action: { sendProfile(link) })
            MeeshyLabeledAction(title: ProfileLinksCopy.contactless, systemImage: ProfileGlyph.contactless, tint: accent,
                                action: { presented = .card(.contactless) })
                .zoomTransitionSource(id: ProfileCardZoom.sourceID(.contactless), in: cardZoomSpace)
        }
    }

    /// « Envoyer » : ma vitrine part comme une carte dans une conversation, par la feuille d'envoi Meeshy.
    private func sendProfile(_ link: ProfileLink) {
        guard let user else { return }
        sent = SharedContentWrapper(subject: .card(ProfileLinksShare.card(of: user, link: link)))
    }
}

extension ProfileLinksFace where Interlude == EmptyView {
    /// La face sans interlude : la page « Mes liens ».
    init(user: MeeshyUser?, accentColor: String, showsAddresses: Bool = true, createdLinksLimit: Int? = nil,
         createRequested: Binding<Bool> = .constant(false),
         links: ProfileLinksFaceModel? = nil, addresses: ProfileAddressesStore = .shared,
         visits: ProfileLinkVisitsModel? = nil, onOpen: @escaping (Route) -> Void) {
        self.init(user: user, accentColor: accentColor, showsAddresses: showsAddresses,
                  createdLinksLimit: createdLinksLimit, createRequested: createRequested, links: links,
                  addresses: addresses, visits: visits, onOpen: onOpen, interlude: { EmptyView() })
    }
}

/// La carte d'un profil qui part dans une conversation : son nom, son pseudo, son avatar et l'adresse courte.
enum ProfileLinksShare {
    static func card(of user: MeeshyUser, link: ProfileLink) -> ShareCard {
        ShareCard(kind: .profile, contentId: user.id, title: user.displayName ?? user.username,
                  subtitle: "@\(link.username)", url: link.url, imageURL: user.avatar, detail: bio(user.bio))
    }

    /// La carte d'un AUTRE, telle que la fiche la remet (#19442) : la même carte, sa bio sous son pseudo.
    static func card(of request: ProfileSendRequest) -> ShareCard {
        ShareCard(kind: .profile, contentId: request.userId, title: request.displayName,
                  subtitle: "@\(request.username)", url: request.url, imageURL: request.avatarURL, detail: request.bio)
    }

    private static func bio(_ text: String?) -> String? {
        let trimmed = (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}
