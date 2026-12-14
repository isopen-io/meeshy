import SwiftUI
import PhotosUI
import UniformTypeIdentifiers
import MeeshySDK

// MARK: - Sticker Picker View

/// **La palette de CONSTRUCTIONS** (#4579).
///
/// Cette feuille n'est plus un clavier d'emoji : elle propose ce qui se POSE
/// sur la scène — des décorations d'amour, l'heure qu'il est, un lieu alentour,
/// ses propres stickers. C'est ce qui évite de multiplier les icônes du rail :
/// une porte, cinq constructions, et un point d'extension pour la suivante.
///
/// ## Ce que la feuille ne décide pas
///
/// Ni la localisation (permission, `CLLocationManager`), ni le magasin de
/// « Mes stickers » (budget, éviction, disque). Les deux sont **injectés par
/// l'app** ; sans injection leur onglet est **absent**, jamais grisé — loi 4.
///
/// ## Le gel
///
/// L'heure est lue **une fois, à l'ouverture**, et figée dans les emplacements
/// du gabarit à la pose. Rien en aval ne relit l'horloge : tout lecteur voit
/// l'heure que l'auteur a composée, et une story archivée garde son sens.
public struct StickerPickerView: View {

    public var onStickerSelected: (String) -> Void
    /// Ce que fait un tap sur une vignette de « Mes stickers ». Requis, sans
    /// défaut : une bibliothèque peinte dont les vignettes ne mènent nulle part
    /// est une affordance inerte (loi 4).
    public var onLibraryStickerSelected: (StoryStickerLibraryItem) -> Void
    /// Ce que fait un tap sur une décoration d'AMOUR ou d'HEURE : poser un
    /// `StorySticker` de nature `.template`, avec ses emplacements déjà figés.
    ///
    /// **Requis, sans défaut** — même règle que `onLibraryStickerSelected` : un
    /// rappel par défaut vide ferait de la grille une affordance INERTE, qui
    /// vibre sous le doigt et ne pose rien (loi 4). Sans défaut, tout site de
    /// montage doit dire ce qu'il fait de la décoration.
    public var onTemplateSelected: (StickerTemplate, [String: String]) -> Void
    /// Ce que fait un tap sur une décoration de LIEU : poser un
    /// `StoryLocationObject` — la famille qui porte la donnée géographique que
    /// la plateforme LIT, jamais un sticker jumeau.
    public var onLocationTemplateSelected: (SharedPlace, StickerTemplate) -> Void

    /// **La puce choisie par l'auteur** (#23116) — `nil` tant qu'il n'a rien
    /// choisi : la vue est sur sa puce d'ouverture. Un hôte qui dessine la
    /// rangée lui-même (le panneau d'ajout) la tient à sa place.
    @State var chosenChip: StickerFlatChip?
    /// La catégorie (humeur) qui restreint la grille ; `nil` : toutes.
    @State var category: String?
    /// La recherche unique, en tête de la vue : une intention du moment, pas
    /// une préférence — elle ne survit pas à la fermeture.
    @State var searchQuery: String = ""
    /// La bande des Instants : la saisie par donnée (le message vit dans `typedStickerText`), la batterie, la carte.
    @State var instantBand = StickerInstantBand()
    @State var instantTab: StickerInstantTab?
    /// La boutique, montée par-dessus la vue depuis la ligne « Plus de stickers ».
    @State var showsShop = false
    @Environment(\.colorScheme) var colorScheme
    /// **Fermer la feuille.** `@Environment(\.dismiss)` plutôt qu'un rappel au
    /// contrat : les trois hôtes la présentent en `.sheet`, et un rappel de
    /// plus aurait obligé chacun à redire ce que le système sait déjà faire.
    @Environment(\.dismiss) var dismiss
    /// Hébergée par le compositeur dans sa feuille ancrée (#13839), la feuille
    /// y prend son titre et son OK : `dismiss()` y fermerait le compositeur.
    @Environment(\.meeshySheetClose) var hostClose

    /// L'en-tête propre (✕ · Stickers) n'existe que hors d'une feuille ancrée.
    public static func showsOwnHeader(hostCloses: Bool) -> Bool { !hostCloses }
    /// Les favoris et les récents. Le magasin est un STORE DE PRÉFÉRENCES,
    /// donc SDK — il retient, il rend, il borne, il ne décide de rien.
    @ObservedObject var usage: StickerUsageStore

    /// « Mes stickers » : `nil` tant que l'app n'a pas injecté `.storyStickerLibraryProvided()`.
    @Environment(\.storyStickerLibrary) var stickerLibrary
    /// #4579 — les lieux alentour. `nil` tant que l'app n'a pas injecté son
    /// fournisseur : l'onglet « Lieu » n'existe alors pas.
    @Environment(\.stickerNearbyPlaces) var nearbyPlaces
    @Environment(\.meeStickerPick) var meeStickerPick
    @Environment(\.meeInstantPick) var meeInstantPick
    @Environment(\.stickerVivantPick) var stickerVivantPick
    /// Les packs installés et la Boutique, servis par l'app (#9190). `nil` :
    /// ni pack de tiers ni Boutique, les intégrés installés par défaut.
    @Environment(\.stickerPackShelf) var packShelf
    @Environment(\.stickerCatalogueShelf) var catalogueShelf
    @Environment(\.stickerRevisionShelf) var revisionShelf
    /// Ce que l'endroit où la vue s'ouvre lui dit : sa puce, ses suggérés, son accent.
    @Environment(\.stickerFlatHost) var flatHost
    /// La puce GIF (#22998) : servie seulement quand `/integrations` a donné une clé KLIPY à iOS.
    @Environment(\.stickerGifShelf) var gifShelf
    @Environment(\.stickerPaletteClock) var clock
    @Environment(\.stickerWeather) var stickerWeather

    @State var libraryItems: [StoryStickerLibraryItem] = []
    /// La photo choisie pour un DÉTOURAGE (#3955) — remise à `nil` dès que
    /// la tâche l'a consommée, sinon rouvrir l'onglet re-détourerait la
    /// même image.
    @State var liftSelection: PhotosPickerItem?
    /// Le sélecteur de lieu, injecté par l'app (`storyLocationPickerProvided`).
    /// `nil` ⇒ la puce « Ma position… » n'est pas peinte : elle ouvrirait le
    /// vide, et un chip qui ouvre le vide est pire que pas de chip.
    @Environment(\.storyLocationPicker) var storyLocationPicker
    @State var showsPlacePicker = false
    @State var places: [SharedPlace] = []
    @State var selectedPlaceIndex: Int = 0
    /// L'instant lu à l'OUVERTURE. Une seule lecture, figée ensuite : relire
    /// l'horloge à chaque rendu ferait bouger les vignettes sous le doigt.
    @State var openedAt: Date = .distantPast
    /// Les mots tapés dans la famille Texte (#4822) ou le champ Message des
    /// Instants : les vignettes se redessinent à la frappe (loi 7), la pose les fige.
    @State var typedStickerText: String = ""
    /// La largeur du contenu, mesurée une fois posée, et la grille qu'elle donne (#22882).
    @State var sheetContentWidth: CGFloat?
    var grid: StickerSheetGridLayout { StickerSheetGridLayout(contentWidth: sheetContentWidth) }

    public init(onStickerSelected: @escaping (String) -> Void,
                onLibraryStickerSelected: @escaping (StoryStickerLibraryItem) -> Void,
                onTemplateSelected: @escaping (StickerTemplate, [String: String]) -> Void,
                onLocationTemplateSelected: @escaping (SharedPlace, StickerTemplate) -> Void,
                usage: StickerUsageStore = .shared) {
        self.usage = usage
        self.onStickerSelected = onStickerSelected
        self.onLibraryStickerSelected = onLibraryStickerSelected
        self.onTemplateSelected = onTemplateSelected
        self.onLocationTemplateSelected = onLocationTemplateSelected
    }

    /// Les onglets réellement servis — la loi 4, résolue par une fonction pure
    /// que son propre témoin exerce (`StickerPaletteTab.offered`).
    var offeredTabs: [StickerPaletteTab] {
        StickerPaletteTab.offered(hasLibrary: stickerLibrary != nil,
                                  hasNearbyPlaces: nearbyPlaces != nil)
    }

    /// **La feuille est PLATE, et elle a l'anatomie de la fiche de création
    /// audio**.
    ///
    /// > « Il faut refonder la fiche des stickers pour ressembler à la fiche de
    /// > création d'audio, tout aplatir sur la feuille, des sections sans
    /// > cadre ! En somme une vue moderne. »
    ///
    /// ## Ce que la refonte retire, et pourquoi ça se voyait
    ///
    /// Le contenu vivait dans une CARTE — `.padding(16)` + `.ultraThinMaterial`
    /// + un rayon de 16 — posée à l'intérieur d'une feuille qui a déjà son
    /// propre fond et son propre arrondi. Deux boîtes concentriques, dont
    /// l'intérieure rognait seize points de chaque côté d'un écran qui n'en a
    /// que 402, et dont les coins arrondis répétaient ceux de la feuille à
    /// quelques points près. Le contenu paraissait FLOTTER dans une fenêtre
    /// plutôt que d'occuper l'écran.
    ///
    /// > Une carte à l'intérieur d'une feuille n'ajoute aucune information : la
    /// > feuille dit déjà « ceci est un calque au-dessus ». Elle ne fait que
    /// > répéter la frontière, et facturer la répétition en largeur.
    ///
    /// Les en-têtes de section perdent leur `.ultraThinMaterial` et leur
    /// épinglage : un titre encadré au-dessus d'une grille encadrée dans une
    /// carte encadrée fait trois cadres pour une seule chose à lire. Ce qui
    /// sépare deux sections est désormais l'ESPACE — `MeeshySpacing.xxl` — et
    /// la graisse du titre.
    ///
    /// ## Ce qu'elle reprend de la fiche audio
    ///
    /// Le dégradé pleine feuille (`background`), le défilement unique, la
    /// respiration de 24 points entre blocs, la marge de 20. C'est
    /// littéralement l'anatomie d'`AudioPostComposerView` : deux feuilles du
    /// même composer qui ne se ressemblaient pas obligeaient l'auteur à
    /// réapprendre où regarder à chaque ouverture (dimension 6).
    ///
    /// **Le plafond de 420 pt est parti avec la carte.** Il bornait la liste à
    /// l'intérieur de son cadre ; sans cadre, c'est la feuille qui borne, et
    /// elle le fait à la taille de l'écran plutôt qu'à un nombre écrit à la
    /// main.
    public var body: some View {
        ZStack {
            background
            VStack(spacing: 0) {
                if Self.showsOwnHeader(hostCloses: hostClose != nil) {
                    panelHeader
                        .padding(.horizontal, MeeshySpacing.xl)
                        .padding(.top, MeeshySpacing.lg)
                        .padding(.bottom, MeeshySpacing.md)
                }
                if flatHost?.chip == nil {
                    flatChipRow
                        .padding(.bottom, MeeshySpacing.sm)
                }
                flatContent
            }
        }
        // **Le sélecteur de position exacte**. Il est monté ICI,
        // sur la feuille entière, et non dans la puce : une feuille présentée
        // depuis une branche conditionnelle disparaît avec elle, et la puce vit
        // dans un `ScrollView` horizontal que le moindre changement d'état
        // reconstruit.
        .sheet(isPresented: $showsPlacePicker, onDismiss: { instantBand.measuresDistance = false }) {
            if let storyLocationPicker {
                // Une feuille SYSTÈME au-dessus de la feuille ancrée : sa propre
                // fermeture est `dismiss()`, jamais celle de l'hôte.
                storyLocationPicker.makeView { lieu in
                    showsPlacePicker = false
                    if instantBand.measuresDistance { instantFetcher.measure(to: lieu) } else { adopterLieuChoisi(lieu) }
                }
                .environment(\.meeshySheetClose, nil)
            }
        }
        // La boutique, depuis la ligne « Plus de stickers » en fin de liste.
        .sheet(isPresented: $showsShop) { shopSheet }
        .task {
            // Une seule lecture de l'horloge, à l'ouverture (cf. doc de type).
            if openedAt == .distantPast { openedAt = clock() }
            if instantBand.battery == nil { instantBand.battery = .current() }
            if let stickerLibrary, libraryItems.isEmpty {
                libraryItems = await stickerLibrary.recents()
            }
        }
    }

    // MARK: - Le fond

    /// **Le même dégradé que la fiche de création audio**, aux mêmes jetons de
    /// marque. Deux feuilles du même composer qui n'auraient pas le même fond
    /// se liraient comme deux applications.
    ///
    /// `.ignoresSafeArea()` : le dégradé descend sous l'indicateur d'accueil et
    /// remonte sous la poignée de la feuille, sans quoi une bande du fond
    /// SYSTÈME apparaîtrait aux deux bouts — précisément le liseré que la
    /// directive appelle « cadre ».
    private var background: some View {
        LinearGradient(
            colors: colorScheme == .dark
                ? [MeeshyColors.indigo950, Color.black.opacity(0.92), MeeshyColors.indigo950.opacity(0.85)]
                : [MeeshyColors.indigo50, MeeshyColors.indigo100, MeeshyColors.indigo200.opacity(0.55)],
            startPoint: .topLeading, endPoint: .bottomTrailing
        )
        .ignoresSafeArea()
    }

    // MARK: - En-tête

    /// Le glyphe de la feuille — **le même que celui de la porte qui l'ouvre**
    /// (`ComposerRailDoor.sticker`). Une feuille dont l'en-tête ne ressemble pas
    /// au bouton qui vient de la faire monter est une rupture de continuité
    /// visuelle : l'utilisateur perd la trace de ce qu'il a touché.
    ///
    /// Aucun glyphe Apple ne s'appelle « sticker » ni « peel » (vérifié dans
    /// `CoreGlyphs.bundle`) ; celui-ci dit le geste — la feuille qui se décolle.
    /// iOS 16.0 = le plancher du projet.
    static let sheetSymbolName = "rectangle.portrait.on.rectangle.portrait.angled"

    /// **L'en-tête : le `✕` en verre, puis le logo et le titre — tous à
    /// GAUCHE**.
    ///
    /// > « Rendre un header propre avec (X) en liquidglass et le titre et logo
    /// > Stickers à gauche »
    ///
    /// ## Le `✕` n'existait pas, et son absence n'était pas une décision
    ///
    /// La feuille se fermait par le GLISSEMENT, seul geste offert. Il marche —
    /// et il est invisible : rien sur l'écran ne dit qu'il existe, et un auteur
    /// qui ne le connaît pas n'a aucune sortie. Une feuille dont la seule
    /// fermeture est un geste appris ailleurs est fermée pour qui ne l'a pas
    /// appris.
    ///
    /// ## Pourquoi le titre reste à GAUCHE du `✕`, et non centré
    ///
    /// Un titre centré cède la moitié de sa largeur aux deux marges qui
    /// l'équilibrent, pour une feuille qui n'a qu'UNE action d'en-tête. Groupés
    /// à gauche, le glyphe, le mot et la croix se lisent dans l'ordre du regard
    /// et laissent la droite libre — c'est ce que la directive demande, et
    /// c'est aussi ce qui laisse la place à une action future sans rien
    /// déplacer.
    ///
    /// **`adaptiveGlass` et non `glassEffect`** : l'enrobage du SDK rend le vrai
    /// Liquid Glass sur iOS 26 et un matériau translucide en dessous. Le
    /// plancher du projet est iOS 16, et un appel direct ne compilerait pas
    /// sans une garde de version que ce site n'a pas à porter.
    private var panelHeader: some View {
        HStack(spacing: 10) {
            Button(action: { dismiss() }) {
                Image(systemName: "xmark")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(colorScheme == .dark ? .white : MeeshyColors.indigo950)
                    // 32 pt de DESSIN dans une cible de 44 — le plancher
                    // tactile (dimension 5) porte sur ce que le doigt vise,
                    // jamais sur ce que l'œil voit.
                    .frame(width: 32, height: 32)
                    .adaptiveGlass(in: Circle())
                    .frame(width: 44, height: 44)
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(String(localized: "sticker.sheet.close",
                                       defaultValue: "Fermer", bundle: .module))

            Image(systemName: Self.sheetSymbolName)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(MeeshyColors.brandGradient)
            Text(String(localized: "story.sticker.title", defaultValue: "Stickers", bundle: .module))
                .font(MeeshyFont.relative(15, weight: .semibold, design: .rounded))
                .foregroundStyle(colorScheme == .dark ? .white : MeeshyColors.indigo950)
            Spacer(minLength: 0)
        }
        // Le titre et le glyphe DISENT la même chose que le bouton qui a ouvert
        // la feuille ; les fusionner évite à VoiceOver de lire deux éléments
        // pour un seul en-tête, et le trait dit au rotor que c'en est un.
        .accessibilityElement(children: .contain)
    }

    // MARK: - Les onglets

    static func tabTitle(_ onglet: StickerPaletteTab) -> String {
        switch onglet {
        case .emoji:
            return String(localized: "sticker.tab.emoji", defaultValue: "Emoji", bundle: .module)
        case .text:
            return String(localized: "sticker.tab.text", defaultValue: "Texte", bundle: .module)
        case .love:
            return String(localized: "sticker.tab.love", defaultValue: "Amour", bundle: .module)
        case .time:
            return String(localized: "sticker.tab.time", defaultValue: "Heure", bundle: .module)
        case .weather:
            return String(localized: "sticker.tab.weather", defaultValue: "Météo", bundle: .module)
        case .joy:
            return String(localized: "sticker.tab.joy", defaultValue: "Joie", bundle: .module)
        case .surprise:
            return String(localized: "sticker.tab.surprise", defaultValue: "Stupeur", bundle: .module)
        case .mood:
            return String(localized: "sticker.tab.mood", defaultValue: "Humeur", bundle: .module)
        case .greeting:
            return String(localized: "sticker.tab.greeting", defaultValue: "Salut", bundle: .module)
        case .reaction:
            return String(localized: "sticker.tab.reaction", defaultValue: "Réactions", bundle: .module)
        case .party:
            return String(localized: "sticker.tab.party", defaultValue: "Fête", bundle: .module)
        case .availability:
            return String(localized: "sticker.tab.availability", defaultValue: "Dispo", bundle: .module)
        case .nature:
            return String(localized: "sticker.tab.nature", defaultValue: "Nature", bundle: .module)
        case .cheer:
            return String(localized: "sticker.tab.cheer", defaultValue: "Bravo", bundle: .module)
        case .answer:
            return String(localized: "sticker.tab.answer", defaultValue: "Réponses", bundle: .module)
        case .food:
            return String(localized: "sticker.tab.food", defaultValue: "Gourmand", bundle: .module)
        case .sport:
            return String(localized: "sticker.tab.sport", defaultValue: "Sport", bundle: .module)
        case .travel:
            return String(localized: "sticker.tab.travel", defaultValue: "Voyage", bundle: .module)
        case .work:
            return String(localized: "sticker.tab.work", defaultValue: "Travail", bundle: .module)
        case .music:
            return String(localized: "sticker.tab.music", defaultValue: "Musique", bundle: .module)
        case .place:
            return String(localized: "sticker.tab.place", defaultValue: "Lieu", bundle: .module)
        case .library:
            return String(localized: "story.sticker.library.title",
                          defaultValue: "Mes stickers", bundle: .module)
        }
    }
}
