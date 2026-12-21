import SwiftUI
import MeeshySDK

// MARK: - Les onglets de GABARITS — amour, heure, lieu (#4579)

extension StickerPickerView {

    // MARK: - Amour et heure

    /// Une grille de gabarits, chacun **rendu par le moteur qui dessinera sur
    /// la scène**. La vignette n'est donc pas une illustration de ce qu'on
    /// obtiendra : c'est ce qu'on obtiendra.
    /// - Parameter enabled: `false` quand la grille MONTRE sans pouvoir POSER —
    ///   l'onglet Texte sans mots tapés. Les vignettes restent visibles (elles
    ///   disent ce que le cadre fera), mais ne vibrent pas sous le doigt pour
    ///   rien (loi 4).
    /// **Une GRILLE, plus un onglet** (#5012). Le `ScrollView` et son plafond de
    /// hauteur sont partis : les familles se parcourent désormais verticalement,
    /// dans UN défilement qui les contient toutes. Imbriquer deux défilements
    /// aurait rendu la grille intérieure inatteignable au doigt sur un écran
    /// court — le geste vertical serait pris par celle du dessus.
    @ViewBuilder
    func templateGrid(family: StickerTemplateFamily, enabled: Bool = true) -> some View {
        let emplacements = slots(for: family)
        Group {
            LazyVGrid(columns: grid.items, alignment: .leading, spacing: 0) {
                ForEach(StickerTemplateCatalog.templates(family: family)) { gabarit in
                    Button {
                        pose(gabarit, family: family, slots: emplacements)
                    } label: {
                        StickerTemplatePreview(template: gabarit,
                                               slots: emplacements,
                                               side: grid.cellSide)
                    }
                    .buttonStyle(.plain)
                    .stickerFavoriteMenu(.template(gabarit), usage: usage)
                    .disabled(!enabled)
                    .opacity(enabled ? 1 : 0.55)
                    // **Le mouvement se DIT aussi ici** (#5000) : la scène
                    // l'annonçait depuis #4825, la palette non — un utilisateur
                    // de VoiceOver ne savait ce qu'il avait posé qu'APRÈS
                    // l'avoir posé.
                    .accessibilityLabel(StoryStickerAccessibility.describing(
                        Self.accessibilityLabel(for: gabarit, slots: emplacements),
                        motion: gabarit.animation))
                }
            }
            // Plus de marge horizontale ici : la feuille est plate depuis le
            // 2026-09-05, et son défilement pose déjà les 20 points.
        }
    }

    /// Le pack des gabarits installé (#23147), à la place des grilles locales des décorations figées.
    @ViewBuilder
    func templatesPackSection(_ pack: StickerInstalledShelfPack) -> some View {
        sectionHeader(symbole: StickerPickerView.sheetSymbolName,
                      titre: String(localized: "sticker.sheet.section.templates", defaultValue: "Décorations", bundle: .module))
            .padding(.top, MeeshySpacing.xl)
        itemRows(pack.items.map(StickerShelfItem.packRef))
    }

    // MARK: - Texte

    /// Les mots que l'auteur a tapés, sinon le message de la zone de saisie, sans
    /// les blancs autour (#23188) ; vides, la grille montre l'exemple et ne pose rien.
    var typedStickerTextTrimmed: String {
        (typedStickerText.isEmpty ? flatHost?.draft ?? "" : typedStickerText).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// **Un champ EN TÊTE, la grille dessous, et les vignettes se redessinent
    /// à la frappe** (loi 7) : l'auteur voit ses mots dans chaque cadre avant
    /// de choisir. Trois gestes pour le cas nominal — ouvrir, écrire, taper.
    @ViewBuilder
    var textTab: some View {
        VStack(alignment: .leading, spacing: 8) {
            TextField(String(localized: "sticker.text.placeholder",
                             defaultValue: "Écrivez vos mots…", bundle: .module),
                      text: $typedStickerText)
                .font(MeeshyFont.relative(15, weight: .medium, design: .rounded))
                .textFieldStyle(.plain)
                .submitLabel(.done)
                .padding(.horizontal, 14)
                .frame(minHeight: 40)
                .background(Capsule().fill(Color.primary.opacity(0.06)))
                .overlay(Capsule().stroke(Color.primary.opacity(0.10), lineWidth: 1))
                .accessibilityLabel(String(localized: "sticker.text.field.a11y",
                                           defaultValue: "Texte de la décoration", bundle: .module))
            templateGrid(family: .text, enabled: !typedStickerTextTrimmed.isEmpty)
        }
        .padding(.top, 6)
    }

    /// **Ce qu'une décoration POSE dépend de sa famille, jamais de sa grille.**
    ///
    /// Les trois familles partagent la même grille de vignettes — c'est ce qui
    /// leur donne un air de famille. Mais un LIEU ne se pose pas en sticker :
    /// lui seul porte des coordonnées et un id de POI que la plateforme LIT
    /// (`/posts/nearby`), et un `StorySticker` les perdrait en silence — la
    /// décoration paraîtrait juste et la donnée serait partie.
    ///
    /// Le partage de la grille avait masqué exactement ça : une seule
    /// destination pour trois familles.
    /// `internal` : les onglets FAVORIS et RÉCENTS posent
    /// les mêmes gabarits depuis un autre fichier d'extension. `private` y
    /// aurait imposé une seconde pose — donc une seconde décision sur la
    /// famille LIEU, le gel de l'heure et l'enregistrement de l'usage, avec la
    /// certitude qu'elles divergeraient au premier ajustement.
    func pose(_ gabarit: StickerTemplate,
                      family: StickerTemplateFamily,
                      slots: [String: String]) {
        guard family == .location else {
            // Sans mots, rien à poser : la grille est désactivée, ceci est la
            // ceinture.
            if family == .text, (slots[StickerSlotFiller.textSlot] ?? "").isEmpty { return }
            // Un lien ne se pose qu'avec une adresse qui n'ouvre que le web (#25072).
            if family == .link, SceneLink.safeURL(slots[SceneLink.urlSlot]) == nil { return }
            usage.noteUse(.template(gabarit))
            onTemplateSelected(gabarit, slots)
            return
        }
        // Sans lieu choisi il n'y a rien à poser — la grille du lieu est
        // d'ailleurs DÉSACTIVÉE tant que `currentPlace` est nil.
        guard let lieu = currentPlace else { return }
        usage.noteUse(.template(gabarit))
        onLocationTemplateSelected(lieu, gabarit)
    }

    /// Les emplacements figés au moment de l'ouverture.
    ///
    /// L'instant vient de `openedAt`, lu UNE fois : recalculer ici ferait
    /// changer les vignettes pendant que l'auteur choisit, et poserait une
    /// heure différente de celle qu'il a vue.
    func slots(for family: StickerTemplateFamily) -> [String: String] {
        switch family {
        case .time:
            // L'heure ET la date : la feuille de calendrier lit la date, les
            // autres l'heure — un seul jeu figé pour toute la famille.
            return StickerInstantTemplateSlots.applying(instantTyped, to: StickerSlotFiller.timeSlots(at: openedAt)
                .merging(StickerSlotFiller.dateSlots(at: openedAt)) { heure, _ in heure })
        case .love:  return StickerInstantTemplateSlots.applying(instantTyped, to: StickerSlotFiller.dateSlots(at: openedAt))
        case .weather, .joy, .surprise, .mood, .greeting, .reaction, .party, .availability,
             .nature, .cheer, .answer, .food, .sport,
             .travel, .work, .music:
            return [:]
        case .text:
            return [StickerSlotFiller.textSlot: typedStickerTextTrimmed]
        case .link:
            return linkSlots
        case .location:
            // **Un SPÉCIMEN quand aucun lieu n'est encore connu**.
            // `[:]` rendait dix cadres vides — le dessinateur mesure sur son
            // texte, donc dix rectangles étroits et identiques, ce qui ne
            // montre AUCUN style. Le spécimen est un nom générique et traduit,
            // jamais un lieu inventé : « Paris » ferait croire à une position
            // trouvée, et la vignette mentirait sur ce que la pose donnera.
            //
            // La grille reste DÉSACTIVÉE tant que ce spécimen est ce qu'elle
            // montre (`enabled: currentPlace != nil`) : on regarde, on ne pose
            // pas — la même règle que la grille de TEXTE avant la frappe.
            guard let lieu = currentPlace else {
                return [StickerSlotFiller.placeNameSlot:
                            String(localized: "sticker.place.specimen.name",
                                   defaultValue: "Votre lieu", bundle: .module),
                        StickerSlotFiller.placeDetailSlot:
                            String(localized: "sticker.place.specimen.detail",
                                   defaultValue: "autour de vous", bundle: .module)]
            }
            return StickerSlotFiller.placeSlots(for: lieu)
        }
    }

    // MARK: - Lieu

    /// **Le lieu choisi devient le centre, ET la tête de liste**.
    ///
    /// Deux effets, et le second est celui qu'on oublierait : le poser en tête
    /// le rend SÉLECTIONNÉ, donc les dix vignettes le montrent immédiatement —
    /// sans quoi l'auteur choisirait un lieu et verrait la grille continuer à
    /// nommer l'ancien pendant que la recherche tourne.
    ///
    /// La recherche qui suit REMPLACE la liste, le lieu choisi remis en tête :
    /// il n'est pas forcément dans ce que MapKit rend autour de lui — un
    /// « chez moi » nommé à la main n'est un point d'intérêt pour personne.
    @MainActor
    func adopterLieuChoisi(_ lieu: SharedPlace) {
        instantBand.typed = instantBand.typed.setting(.lieu, to: nil)
        places = [lieu] + places.filter { $0.latitude != lieu.latitude || $0.longitude != lieu.longitude }
        selectedPlaceIndex = 0
        guard let nearbyPlaces else { return }
        Task {
            let autour = await nearbyPlaces.nearby(around: lieu)
            // La liste se recompose autour du lieu CHOISI, lui d'abord.
            places = [lieu] + autour.filter {
                $0.latitude != lieu.latitude || $0.longitude != lieu.longitude
            }
            selectedPlaceIndex = 0
        }
    }

    /// **Chercher les lieux — site UNIQUE** (#5407). Deux déclencheurs le
    /// consultent : l'arrivée de la section à l'écran, et l'arrivée du
    /// fournisseur. Idempotent par `places.isEmpty`, comme avant.
    func chercheLesLieuxSiBesoin() {
        guard let nearbyPlaces, places.isEmpty else { return }
        Task { places = await nearbyPlaces.nearby() }
    }

    var currentPlace: SharedPlace? {
        guard places.indices.contains(selectedPlaceIndex) else { return places.first }
        return places[selectedPlaceIndex]
    }

    /// **Le chemin nominal tient en UN geste** : le lieu le plus proche est
    /// présélectionné, taper une décoration la pose. Choisir un autre lieu
    /// coûte le second geste — et seulement quand on le veut (dimension 7).
    /// **Les DIX styles se montrent AVANT qu'un lieu soit connu** (directive
    /// porteur 2026-09-05 : « il manque les Localisation, plusieurs styles pour
    /// montrer la localisation ! »).
    ///
    /// ## Le défaut, et pourquoi il ressemblait à une absence de styles
    ///
    /// La grille vivait dans la branche `else` de `places.isEmpty`. Le
    /// catalogue déclare pourtant **dix** pastilles de lieu — pastille, carte
    /// postale, étiquette, timbre, boussole, enseigne, carte pliée, panneau,
    /// étiquette de bagage, globe — et les dix ont leur dessinateur. Toutes
    /// étaient invisibles tant que le GPS n'avait rien rendu : autorisation pas
    /// encore accordée, simulateur sans position, intérieur d'un bâtiment,
    /// aucun POI alentour. Le cas le plus FRÉQUENT, donc, montrait zéro style.
    ///
    /// > Le gate était motivé — « ne pas peindre une grille qu'on ne peut pas
    /// > remplir » — et il retirait la capacité ENTIÈRE au lieu de retirer son
    /// > contenu. Un catalogue complet, dessiné, traduit, et inatteignable :
    /// > vu de l'écran, c'est indiscernable d'un catalogue qui n'existe pas.
    ///
    /// ## Le précédent qui donne la forme juste
    ///
    /// `textTab` fait exactement ce qu'il fallait faire : il montre ses styles
    /// AVANT que l'auteur ait tapé un mot, avec un spécimen dans chaque cadre,
    /// et n'active la pose qu'une fois la donnée présente
    /// (`enabled: !typedStickerTextTrimmed.isEmpty`). L'auteur voit ce qu'il
    /// peut obtenir, puis fournit ce qu'il faut pour l'obtenir — jamais
    /// l'inverse.
    ///
    /// Le LIEU adopte la même grammaire : la grille est toujours peinte, avec
    /// un spécimen quand aucun lieu n'est encore connu, et elle s'active dès
    /// qu'un lieu l'est. La différence tient au geste qui apporte la donnée —
    /// on TAPE un texte, on ATTEND un lieu — et c'est pourquoi l'attente est
    /// dite au-dessus de la grille plutôt qu'à sa place.
    @ViewBuilder
    var placeTab: some View {
        VStack(alignment: .leading, spacing: 10) {
            if places.isEmpty {
                // L'onglet EXISTE (l'app sait chercher) mais n'a rien trouvé :
                // ce n'est pas la même chose qu'une capacité absente, et l'écran
                // doit le dire — SANS retirer les styles, que l'auteur peut
                // parcourir pendant que la position arrive.
                // Deux ATTENTES distinctes, et l'auteur doit savoir laquelle :
                // « le fournisseur n'est pas là » (position coupée pour Meeshy)
                // ne se répare pas au même endroit que « on cherche, rien
                // trouvé ». Une seule phrase pour les deux enverrait la moitié
                // des auteurs dans les mauvais réglages.
                Text(nearbyPlaces == nil
                     ? String(localized: "sticker.place.noPermission",
                              defaultValue: "Active la position pour épingler un lieu",
                              bundle: .module)
                     : String(localized: "sticker.place.empty",
                              defaultValue: "Aucun lieu trouvé autour de vous",
                              bundle: .module))
                    .font(MeeshyFont.relative(12))
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.vertical, 4)
            }
            // **Les puces ont déménagé dans l'EN-TÊTE de la section**.
            // Elles ne sont pas une option de plus : elles
            // disent DE QUEL lieu parlent les dix vignettes du dessous, ce qui
            // est le rôle d'un en-tête. Voir `sectionHeader(accessoire:)`.
            templateGrid(family: .location, enabled: currentPlace != nil)
        }
        .padding(.top, 6)
    }

    /// **La PREMIÈRE puce choisit la position exacte** (directive porteur
    /// 2026-09-05 : « dans les stickers de lieux en première position, il faut
    /// permettre de choisir sa position exacte et ça charge les autres éléments
    /// autour »).
    ///
    /// ## Pourquoi en tête, et pourquoi elle RECHARGE
    ///
    /// Les puces suivantes sont un RÉSULTAT — ce que le GPS a trouvé autour de
    /// l'appareil. Celle-ci est la CAUSE : elle décide d'où l'on cherche. La
    /// mettre en tête range la question avant ses réponses, et c'est aussi la
    /// place que le doigt atteint en premier.
    ///
    /// Recharger n'est pas un extra : choisir « Tour Eiffel » sans recharger
    /// laisserait à côté les cafés du quartier où l'auteur se trouve — une
    /// liste dont la tête et la queue parlent de deux endroits. Le centre
    /// choisi gouverne donc TOUTE la liste.
    ///
    /// **Et il court-circuite la permission.** `nearby(around:)` n'appelle
    /// `currentCoordinate()` que sans centre : un lieu choisi rend la section
    /// utile à l'intérieur d'un bâtiment, en avion, ou quand on compose une
    /// story sur un lieu où l'on n'est pas — trois cas où le GPS ne répond
    /// rien et où la section était muette.
    @ViewBuilder
    var placeChips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                if storyLocationPicker != nil {
                    Button {
                        showsPlacePicker = true
                    } label: {
                        Label(String(localized: "sticker.place.pickExact",
                                     defaultValue: "Ma position…", bundle: .module),
                              systemImage: "location.magnifyingglass")
                            .font(MeeshyFont.relative(12, weight: .semibold, design: .rounded))
                            .labelStyle(.titleAndIcon)
                            .lineLimit(1)
                            .padding(.horizontal, 12)
                            .frame(minHeight: 32)
                            .foregroundStyle(MeeshyColors.brandGradient)
                            .background(Capsule().fill(MeeshyColors.indigo500.opacity(0.10)))
                            .overlay(Capsule().stroke(MeeshyColors.indigo400.opacity(0.35), lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint(String(localized: "sticker.place.pickExact.hint",
                                              defaultValue: "Choisit le lieu autour duquel chercher",
                                              bundle: .module))
                }
                ForEach(Array(places.enumerated()), id: \.offset) { index, lieu in
                    let choisi = index == selectedPlaceIndex
                    Button {
                        withAnimation(.spring(response: 0.22)) { selectedPlaceIndex = index }
                    } label: {
                        Text(Self.placeChipTitle(lieu))
                            .font(MeeshyFont.relative(12, weight: choisi ? .semibold : .regular,
                                          design: .rounded))
                            .lineLimit(1)
                            .padding(.horizontal, 12)
                            .frame(minHeight: 32)
                            .background(
                                Capsule().fill(choisi ? Color.primary.opacity(0.10) : Color.clear)
                            )
                            .overlay(
                                Capsule().stroke(Color.primary.opacity(choisi ? 0.18 : 0.08),
                                                 lineWidth: 1)
                            )
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(choisi ? [.isSelected] : [])
                }
            }
        }
    }

    static func placeChipTitle(_ lieu: SharedPlace) -> String {
        if let nom = lieu.name, !nom.isEmpty { return nom }
        if let adresse = lieu.address, !adresse.isEmpty { return adresse }
        return String(localized: "story.location.here", defaultValue: "Ici", bundle: .module)
    }

    // MARK: - L'accessibilité

    /// **Construit À PART du texte dessiné.** Une chaîne qui sert l'œil ET
    /// VoiceOver n'en sert qu'un : « 14:32 » se LIT « quatorze heures
    /// trente-deux » mais se DIT mal seul — il lui faut le nom de ce qu'il
    /// décore.
    /// `public` (#5326) : la pastille de cadre à mots du
    /// composer d'app dit la MÊME phrase que la vignette de la palette. Deux
    /// formulations pour la même décoration se seraient contredites au premier
    /// gabarit ajouté.
    public static func accessibilityLabel(for template: StickerTemplate,
                                          slots: [String: String]) -> String {
        // Une VALEUR (« 14:32 ») comme une PROSE (« Bon anniversaire ») se
        // disent : les deux sont ce que la décoration montre.
        // L'adresse d'un lien ne se dit pas : son titre et son hôte le nomment.
        let valeurs = template.slots
            .filter { $0.name != SceneLink.urlSlot }
            .compactMap { slots[$0.name] }
            .filter { !$0.isEmpty }
        let nom = templateName(template.id)
        guard !valeurs.isEmpty else { return nom }
        return "\(nom) — \(valeurs.joined(separator: ", "))"
    }

    /// Le nom d'un gabarit — celui que son DESSINATEUR déclare, à côté de son
    /// dessin (`StickerTemplateDrawer.name`). Un id inconnu de ce binaire
    /// (publié par une version plus récente) reçoit le libellé générique.
    public static func templateName(_ id: String) -> String {
        StickerTemplateRenderer.drawer(for: id)?.name()
            ?? String(localized: "sticker.template.unknown",
                      defaultValue: "Décoration", bundle: .module)
    }
}

// MARK: - La vignette

/// **La vignette dérive de la donnée réelle** (exigence #4110) : elle est
/// produite par `StickerTemplateRenderer`, le moteur qui dessinera sur la
/// scène. Une vignette peinte à part aurait dérivé du rendu au premier
/// ajustement, sans qu'aucun témoin ne rougisse.
/// `public` (#5326) : la barre de composition de l'app
/// porte une pastille qui montre le cadre à mots avec le texte tapé. Elle a
/// besoin de LA vignette, pas d'une jumelle — c'est tout l'objet de l'exigence
/// #4110 ci-dessus, qu'un second site de rendu défairait.
public struct StickerTemplatePreview: View {
    let template: StickerTemplate
    let slots: [String: String]
    let side: CGFloat

    @State private var image: UIImage?
    @Environment(\.stickerSheetDieCut) private var dieCut
    @Environment(\.displayScale) private var displayScale

    public init(template: StickerTemplate, slots: [String: String], side: CGFloat) {
        self.template = template
        self.slots = slots
        self.side = side
    }

    /// Ce qui sépare le dessin du bord de sa case. Un cartouche va jusqu'au
    /// bord de son image, là où un film de sticker porte sa propre marge : sans
    /// ce filet, deux cartouches voisins se liraient comme une seule bande.
    static let drawingInset: CGFloat = 4

    public var body: some View {
        // **Aucun fond de case** (#22882) : dans une liste, rien ne sépare
        // deux stickers. Le dessin BOUGE (#5000), la case ne bouge pas : la
        // pose porte sur ce que la décoration EST.
        ZStack {
            Group {
                if let image {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFit()
                        .padding(Self.drawingInset)
                } else {
                    // Avant le premier rendu — et si le gabarit n'est pas
                    // dessinable — on montre son repli plutôt qu'un vide.
                    Text(template.fallbackEmoji).meeshyScaledFont(side * 0.34)
                }
            }
            .modifier(StickerMotionPreview(animation: template.animation, side: side))
        }
        .frame(width: side, height: side)
        // La marque durable — celle qui survit à une capture d'écran, à un
        // défilement rapide et à « Réduire les animations », les trois cas où
        // le mouvement ne dit plus rien.
        .overlay(alignment: .bottomTrailing) {
            if template.animation != nil {
                StickerMotionBadge(side: side * 0.11).padding(5)
            }
        }
        // `id:` sur le CONTENU, pas sur le gabarit seul : changer de lieu doit
        // redessiner les trois vignettes de l'onglet.
        .task(id: Self.taskKey(contentKey: cacheKey, dieCut: dieCut, scale: displayScale)) {
            image = Self.render(templateID: template.id, slots: slots, side: side,
                                dieCut: dieCut, scale: displayScale)
        }
    }

    private var cacheKey: String {
        template.id + "|" + slots.sorted { $0.key < $1.key }
            .map { "\($0.key)=\($0.value)" }.joined(separator: ",")
    }

    static func taskKey(contentKey: String, dieCut: Bool, scale: CGFloat) -> String {
        "\(contentKey)|\(dieCut)|\(scale)"
    }

    static func render(templateID: String, slots: [String: String], side: CGFloat,
                       dieCut: Bool, scale: CGFloat) -> UIImage? {
        let metrics = StickerTemplateMetrics.preview(side: side)
        // La vignette montre ce que l'hôte POSERA : contournée là où le
        // sticker part avec son contour (conversation, #9060), nue là où il
        // rejoint une scène de story.
        return dieCut
            ? StickerTemplateRenderer.dieCutImage(templateID: templateID, slots: slots,
                                                  metrics: metrics, screenScale: scale)?.0
            : StickerTemplateRenderer.image(templateID: templateID, slots: slots,
                                            metrics: metrics, screenScale: scale)?.0
    }
}
