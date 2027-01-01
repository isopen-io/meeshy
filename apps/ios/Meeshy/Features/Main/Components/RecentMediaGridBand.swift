import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Ce que le panneau donne à la bande de la Galerie** (#25154, #25156) : la
/// session partagée avec la grille, ce que l'hôte sert, et où mène une recherche.
struct RecentMediaGridBandWiring {
    let session: RecentMediaGridSession
    /// La feuille est agrandie : la bande paraît.
    var expanded: Bool
    var onSearch: (RecentMediaSearchMatch) -> Void
    var collections: [ComposerGalleryCollection]
}

/// **La bande de la Galerie**, juste au-dessus des puces de filtre (directive porteur, #25154) :
/// `[ (−) [ ] (+) ]` la densité et son retour à la taille d'origine, à gauche ; le champ de recherche
/// (« mai 2025 », « vidéos », un album). Elle n'a PAS d'envoi à elle : toucher un média le joint, et l'envoi est celui
/// de la barre. Quand la barre s'est retirée, la bande porte le sien, à droite. **Toujours UNE rangée** (#26511) : la
/// densité cède alors sa place (le pincement la garde).
struct RecentMediaGridBand: View {
    let wiring: RecentMediaGridBandWiring
    @ObservedObject var session: RecentMediaGridSession
    let tint: Color
    /// L'envoi de l'hôte quand sa barre s'est retirée.
    let verb: MeeshyAddPanelVerb?

    @FocusState private var searchFocused: Bool

    init(wiring: RecentMediaGridBandWiring, tint: Color, verb: MeeshyAddPanelVerb? = nil) {
        self.wiring = wiring
        self.session = wiring.session
        self.tint = tint
        self.verb = verb
    }

    var body: some View {
        if RecentMediaBandLaw.shows(expanded: wiring.expanded || searchFocused) {
            HStack(spacing: MeeshySpacing.sm) {
                if RecentMediaBandLaw.showsDensity(hasVerb: verb != nil) {
                    RecentMediaDensityControl(session: session)
                }
                search
                trailing.layoutPriority(1)
            }
            .padding(.horizontal, MeeshySpacing.md)
            .padding(.vertical, MeeshySpacing.xs)
            .transition(.opacity)
            .modifier(ComposerPanelFieldFocusReport(focused: searchFocused))
            .adaptiveOnChange(of: session.query) { _, query in
                RecentMediaSearch.match(query, collections: wiring.collections).map(wiring.onSearch)
            }
        }
    }

    /// À droite de la recherche : l'envoi de l'hôte.
    @ViewBuilder
    private var trailing: some View {
        if let verb {
            MeeshyButton(verb.title, kind: .primary, size: .s36, tint: tint, action: verb.perform)
                .disabled(!verb.isEnabled)
                .accessibilityIdentifier(verb.identifier ?? "")
                .transition(.opacity)
        }
    }

    private var search: some View {
        HStack(spacing: MeeshySpacing.xs) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(Color.secondary)
                .modifier(DiscGlyphScale())
                .accessibilityHidden(true)
            TextField(String(localized: "composer.gallery.search.placeholder", defaultValue: "Date, album, vidéos…", bundle: .main),
                      text: $session.query)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                .focused($searchFocused)
                .submitLabel(.search)
                .autocorrectionDisabled()
                .accessibilityLabel(String(localized: "composer.gallery.search", defaultValue: "Rechercher dans la Galerie", bundle: .main))
            if !session.query.isEmpty {
                Button { session.query = "" } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(Color.secondary)
                        .modifier(DiscGlyphScale())
                        .frame(width: 32, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(String(localized: "composer.gallery.search.clear", defaultValue: "Effacer la recherche", bundle: .main))
            }
        }
        .padding(.horizontal, MeeshySpacing.sm)
        .frame(minWidth: 120, maxWidth: .infinity, minHeight: 44)
        .meeshyGlass(in: Capsule(), tone: .theme, isInteractive: true)
    }
}

/// `[ (−) [ ] (+) ]` : combien d'images par rangée. Chaque glyphe grandit avec le texte et s'arrête au bord de sa place.
struct RecentMediaDensityControl: View {
    @ObservedObject var session: RecentMediaGridSession

    static var moreImagesLabel: String {
        String(localized: "composer.gallery.moreImages", defaultValue: "Plus d'images", bundle: .main)
    }

    static var fewerImagesLabel: String {
        String(localized: "composer.gallery.fewerImages", defaultValue: "Moins d'images", bundle: .main)
    }

    var body: some View {
        HStack(spacing: 0) {
            densityButton("minus", label: Self.fewerImagesLabel, enabled: RecentMediaDensity.offersFewer(session.columns)) {
                session.showFewerImages()
            }
            standardDensityButton
            densityButton("plus", label: Self.moreImagesLabel, enabled: RecentMediaDensity.offersMore(session.columns)) {
                session.showMoreImages()
            }
        }
        .modifier(DiscGlyphScale())
        .meeshyGlass(in: Capsule(), tone: .theme, isInteractive: true)
        .accessibilityElement(children: .contain)
        .accessibilityValue(String(localized: "composer.gallery.density.value", defaultValue: "\(session.columns) par rangée", bundle: .main))
    }

    static var standardImagesLabel: String {
        String(localized: "composer.gallery.density.standard", defaultValue: "Taille d'origine", bundle: .main)
    }

    /// « [ ] », entre − et + : la taille d'origine, quatre par rangée. Il reste à sa place quand on y est déjà.
    private var standardDensityButton: some View {
        let enabled = RecentMediaDensity.offersStandard(session.columns)
        return Button { session.showStandardImages() } label: {
            Text(verbatim: "[ ]")
                .font(MeeshyFont.relative(MeeshyIconSize.sm, weight: .bold, design: .monospaced))
                .lineLimit(1)
                .minimumScaleFactor(0.5)
                .foregroundStyle(enabled ? Color.primary : Color.secondary.opacity(0.4))
                .frame(width: 36, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .accessibilityLabel(Self.standardImagesLabel)
    }

    /// Au bout de la plage, le bouton reste à sa place et ne fait rien : la densité, elle, existe toujours.
    private func densityButton(_ symbol: String, label: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(MeeshyFont.relative(MeeshyIconSize.sm, weight: .bold))
                .foregroundStyle(enabled ? Color.primary : Color.secondary.opacity(0.4))
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .accessibilityLabel(label)
    }
}

extension RecentMediaGridBandWiring {
    /// **Où mène une recherche** : une puce fixe, une collection, ou une
    /// période où la grille saute — par le même choix que le doigt fait.
    @MainActor
    static func bar(session: RecentMediaGridSession, expanded: Bool,
                    collections: [ComposerGalleryCollection],
                    selection: Binding<ComposerDrawerSelection>) -> RecentMediaGridBandWiring {
        RecentMediaGridBandWiring(session: session, expanded: expanded, onSearch: { match in
            switch match {
            case .filter(let filter):
                selection.wrappedValue.chooseMediaFilter(filter)
            case .collection(let chipId):
                guard let collection = ComposerGalleryCollection.chosen(chipId: chipId, among: collections) else { return }
                selection.wrappedValue.galleryCollection = collection
                selection.wrappedValue.galleryMark = nil
                selection.wrappedValue.galleryJump = nil
            case .period(let start, let end):
                let token = (selection.wrappedValue.galleryJump?.token ?? 0) + 1
                selection.wrappedValue.galleryMark = nil
                selection.wrappedValue.galleryJump = RecentMediaJump(start: start, end: end, token: token)
            }
        }, collections: collections)
    }
}
