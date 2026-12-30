// MARK: - Conversation media filmstrip (fullscreen gallery scrubber)
import SwiftUI
import MeeshySDK
import MeeshyUI

/// Pellicule de TOUS les médias visuels de la conversation, posée sur toute la
/// rangée sous les détails de l'auteur, en bas du plein écran.
///
/// ## La tête de lecture est le bord DROIT
///
/// L'élément le plus à droite de la bande est, à chaque instant, celui affiché
/// en plein écran. On fait donc défiler la bande de gauche à droite pour
/// parcourir la conversation, exactement comme on ferait glisser une pellicule
/// devant une fenêtre de projection.
///
/// Deux conséquences de mise en page, toutes deux délibérées :
/// - une marge de contenu EN TÊTE égale à la largeur de la fenêtre moins une
///   vignette, sans laquelle le PREMIER média ne pourrait jamais atteindre le
///   bord droit ;
/// - un alignement `.viewAligned`, pour que le défilement s'arrête toujours
///   sur un média entier, jamais entre deux.
///
/// Ces deux-là ne se choisissent pas séparément : c'est le dimensionnement de
/// la marge de tête — `largeur − vignette − marge de queue` — qui fait
/// COÏNCIDER les deux ancrages. Un média aligné sur le bord de contenu de tête
/// est alors EXACTEMENT celui posé sous la tête de lecture, à droite ; les
/// points d'arrêt du `viewAligned` et les positions que lit et écrit
/// `scrollPosition(anchor: .leading)` tombent donc sur la même grille, à tout
/// décalage — y compris en butée de fin, où le dernier média est à droite.
/// Une marge de tête choisie autrement les ferait diverger d'un reste, et la
/// bande s'arrêterait sur un média coupé.
///
/// ## L'ancre de position est le bord de TÊTE (#6759)
///
/// La tête de lecture est à droite, mais la position s'ancre à gauche : par la
/// coïncidence ci-dessus, le bord de contenu de tête et la tête de lecture
/// désignent le même média.
///
/// L'ancre `.trailing`, traduction littérale de la règle, laissait la bande
/// VIDE à l'ouverture. SwiftUI résout la position INITIALE d'une ancre de queue
/// avec la marge de tête du mauvais côté : `bord droit du média − (largeur +
/// marge de tête)` au lieu de `bord droit du média − (largeur − marge de
/// queue)`, arrondi à la grille du `viewAligned`. Mesuré à 402 pt, sur
/// 40/40 : 1 644 au lieu de 2 004, sur iOS 18.2 comme sur 26.1. Sur 5/5, la
/// cible tombe avant le début de la bande : iOS 26.1 la suit (−444 au lieu de
/// −96, aucune vignette dans la fenêtre), iOS 18.2 bute au début (le PREMIER
/// média sous la tête de lecture). Les changements de page et la lecture
/// au défilement étaient justes, d'où une bande qui « réapparaissait » en
/// feuilletant. L'ancre de tête est juste dans les trois usages, sur les deux
/// runtimes : `ConversationMediaFilmstripHostingTests` le mesure sur la bande
/// réellement hébergée.
///
/// ## Coût de rendu
///
/// Chaque vignette est décodée à sa taille d'AFFICHAGE (`targetSize`), donc
/// sous une clé de cache dimensionnée : la bande ne peut pas se voir servir les
/// pixels plein format que la page du même média affiche à côté. `LazyHStack` +
/// `.equatable()` bornent le travail à ce qui est visible et à ce qui change
/// réellement — c'est ce qui permet de la monter au-dessus d'une galerie déjà
/// occupée à décoder une image plein écran.
/// Géométrie de la pellicule, isolée du rendu pour être VÉRIFIABLE.
///
/// La coïncidence des deux ancrages décrite sur `ConversationMediaFilmstrip`
/// est une propriété arithmétique, pas une intention : elle se démontre — et,
/// ce qui compte davantage, elle se casserait en silence si quelqu'un
/// ajustait une marge. `FilmstripMetricsTests` la tient.
enum FilmstripMetrics {
    static let itemSide: CGFloat = 54
    static let spacing: CGFloat = 6
    static let verticalPadding: CGFloat = 10
    static let bottomPadding: CGFloat = 6
    static let trailingInset: CGFloat = 12

    /// Hauteur totale réservée par la bande, lue par la galerie pour ancrer le
    /// transport vidéo au-dessus d'elle.
    static let reservedHeight: CGFloat = itemSide + verticalPadding * 2 + bottomPadding

    /// Pas de la grille : une vignette plus l'espace qui la suit.
    static let stride: CGFloat = itemSide + spacing

    /// Marge de contenu EN TÊTE. C'est elle qui rend le premier média
    /// atteignable par la tête de lecture — et, en la dimensionnant ainsi,
    /// qui aligne la grille du `viewAligned` sur le bord droit.
    static func leadingInset(containerWidth: CGFloat) -> CGFloat {
        max(0, containerWidth - itemSide - trailingInset)
    }

    static func contentWidth(count: Int) -> CGFloat {
        guard count > 0 else { return 0 }
        return CGFloat(count) * itemSide + CGFloat(count - 1) * spacing
    }

    /// Décalage de défilement qui pose le média `index` sous la tête de lecture.
    static func scrollOffset(forIndex index: Int) -> CGFloat {
        CGFloat(max(0, index)) * Self.stride
    }

    /// Média posé sous la tête de lecture à ce décalage.
    static func indexAtPlayhead(scrollOffset: CGFloat, count: Int) -> Int {
        guard count > 0 else { return 0 }
        let raw = Int((scrollOffset / Self.stride).rounded())
        return min(max(0, raw), count - 1)
    }

    /// Décalage maximal atteignable, marges comprises. Doit être un point
    /// d'arrêt de la grille — sinon la bande finit sur un média coupé.
    static func maxScrollOffset(count: Int, containerWidth: CGFloat) -> CGFloat {
        let total = leadingInset(containerWidth: containerWidth)
            + contentWidth(count: count)
            + trailingInset
        return max(0, total - containerWidth)
    }
}

struct ConversationMediaFilmstrip: View {
    let attachments: [MessageAttachment]
    @Binding var currentPageID: String?
    let accentColor: String

    /// Hauteur totale réservée par la bande, lue par la galerie pour ancrer le
    /// transport vidéo au-dessus d'elle.
    static var reservedHeight: CGFloat { FilmstripMetrics.reservedHeight }

    /// Position de la bande. Distincte de `currentPageID` pour que la
    /// synchronisation reste explicitement à sens unique dans chaque direction
    /// (chacune gardée par une égalité), au lieu d'un aller-retour où pager et
    /// bande se relanceraient mutuellement.
    @State private var scrollAnchorID: String?

    /// La largeur MESURÉE du conteneur de la galerie (sa colonne, son plein écran), remise par la galerie.
    let containerWidth: CGFloat?

    /// La vignette tenue en mémoire par l'hôte (le Kernel) : une pièce sans adresse n'a rien à demander au réseau.
    let heldPicture: ((String) -> UIImage?)?

    init(
        attachments: [MessageAttachment],
        currentPageID: Binding<String?>,
        accentColor: String,
        containerWidth: CGFloat? = nil,
        heldPicture: ((String) -> UIImage?)? = nil
    ) {
        self.heldPicture = heldPicture
        self.containerWidth = containerWidth
        self.attachments = attachments
        self._currentPageID = currentPageID
        self.accentColor = accentColor
        _scrollAnchorID = State(initialValue: currentPageID.wrappedValue)
    }

    /// La taille de la fenêtre qui PORTE la galerie, publiée par sa racine bien avant que la galerie ne s'ouvre.
    @Environment(\.sceneWindowSize) private var sceneWindowSize
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    /// Espace à réserver EN TÊTE pour que le premier média puisse venir se poser sous la tête de lecture — sur la
    /// largeur que la galerie a MESURÉE pour elle (sa colonne iPad, son plein écran), connue avant que la bande ne
    /// naisse ; à défaut, SA fenêtre (Stage Manager, fenêtre détachée), la fenêtre clé n'étant que le repli.
    /// Jamais une largeur mesurée après coup : la bande, déjà calée par `scrollPosition`, gardait l'ancienne marge
    /// et la vignette courante se décalait d'un pas (cycle 8, mesuré).
    private var leadingInset: CGFloat {
        FilmstripMetrics.leadingInset(containerWidth: containerWidth ?? SceneWindowSize.resolve(sceneWindowSize, fallback: DeviceLayout.windowSize).width)
    }

    var body: some View {
        Group {
            if #available(iOS 17.0, *) {
                modernStrip
            } else {
                legacyStrip
            }
        }
        .frame(height: FilmstripMetrics.reservedHeight)
        .adaptiveOnChange(of: currentPageID) { _, newID in
            guard scrollAnchorID != newID else { return }
            scrollAnchorID = newID
        }
    }

    // MARK: - iOS 17+ : la bande PILOTE aussi le plein écran

    @available(iOS 17.0, *)
    private var modernStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            LazyHStack(spacing: FilmstripMetrics.spacing) {
                ForEach(Array(attachments.enumerated()), id: \.element.id) { index, attachment in
                    thumbnail(attachment, at: index)
                }
            }
            .scrollTargetLayout()
            .padding(.vertical, FilmstripMetrics.verticalPadding)
        }
        .contentMargins(.leading, leadingInset, for: .scrollContent)
        .contentMargins(.trailing, FilmstripMetrics.trailingInset, for: .scrollContent)
        .scrollTargetBehavior(.viewAligned(limitBehavior: .never))
        .scrollPosition(id: $scrollAnchorID, anchor: .leading)
        .padding(.bottom, FilmstripMetrics.bottomPadding)
        .adaptiveOnChange(of: scrollAnchorID) { _, newID in
            guard let newID, newID != currentPageID else { return }
            currentPageID = newID
        }
    }

    // MARK: - iOS 16 : la bande SUIT le plein écran (sélection au tap)

    /// `scrollPosition(id:anchor:)` et `contentMargins` n'existent pas avant
    /// iOS 17 : la bande se recale sur la page courante via `ScrollViewReader`
    /// et la sélection se fait au tap. Le défilement libre n'y change pas le
    /// média affiché — dégradation choisie, la bande reste un aperçu et un
    /// sélecteur complets.
    private var legacyStrip: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(spacing: FilmstripMetrics.spacing) {
                    Color.clear.frame(width: leadingInset, height: 1)
                    ForEach(Array(attachments.enumerated()), id: \.element.id) { index, attachment in
                        thumbnail(attachment, at: index)
                            .id(attachment.id)
                    }
                }
                .padding(.vertical, FilmstripMetrics.verticalPadding)
                .padding(.trailing, FilmstripMetrics.trailingInset)
            }
            .padding(.bottom, FilmstripMetrics.bottomPadding)
            .adaptiveOnChange(of: currentPageID, initial: true) { _, newID in
                guard let newID else { return }
                meeshyWithMotion(.rise, reduceMotion: MeeshyMotion.shouldReduce(system: systemReduceMotion,
                                                                                userForced: forcedReduceMotion)) {
                    proxy.scrollTo(newID, anchor: .trailing)
                }
            }
        }
    }

    private func thumbnail(_ attachment: MessageAttachment, at index: Int) -> some View {
        FilmstripThumbnail(
            attachment: attachment,
            isCurrent: attachment.id == currentPageID,
            accentColor: accentColor,
            side: FilmstripMetrics.itemSide,
            heldPicture: heldPicture?(attachment.id),
            accessibilityLabel: String(
                format: String(localized: "gallery.position", defaultValue: "Média %1$d sur %2$d", bundle: .main),
                index + 1,
                attachments.count
            ),
            onTap: { select(attachment.id) }
        )
        .equatable()
    }

    private func select(_ id: String) {
        guard id != currentPageID else { return }
        currentPageID = id
    }
}

// MARK: - Thumbnail

/// Ce que la vignette DIT d'un fichier introuvable (#8141) — la phrase de la
/// page de la visionneuse (`GalleryMediaUnavailableView`), à la suite de la
/// position.
nonisolated enum FilmstripThumbnailPresentation {
    static var unavailableText: String {
        String(localized: "gallery.media.unavailable", defaultValue: "Ce média n'est plus disponible", bundle: .main)
    }

    static func accessibilityLabel(position: String, isUnavailable: Bool) -> String {
        isUnavailable ? "\(position), \(unavailableText)" : position
    }
}

/// Une vignette de la pellicule.
///
/// `Equatable` sans lire l'environnement : la comparaison décide seule du
/// re-rendu, donc la vue ne doit dépendre de rien qu'elle ne compare. La
/// densité de pixels est résolue par `ProgressiveCachedImage` à partir du
/// `targetSize` en points qu'on lui passe.
private struct FilmstripThumbnail: View, Equatable {
    let attachment: MessageAttachment
    let isCurrent: Bool
    let accentColor: String
    let side: CGFloat
    let heldPicture: UIImage?
    let accessibilityLabel: String
    let onTap: () -> Void

    /// Le réseau n'a pas rendu la vignette (404, 410, refus) : elle ne
    /// l'affichera jamais, l'absence se dessine au lieu d'un aplat (#8141).
    @State private var isUnavailable = false

    static func ==(lhs: FilmstripThumbnail, rhs: FilmstripThumbnail) -> Bool {
        lhs.attachment.id == rhs.attachment.id
            && lhs.isCurrent == rhs.isCurrent
            && lhs.accentColor == rhs.accentColor
            && lhs.side == rhs.side
            && lhs.heldPicture === rhs.heldPicture
            && lhs.accessibilityLabel == rhs.accessibilityLabel
    }

    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous)
    }

    /// Une vignette n'affiche JAMAIS le fichier plein format : la vignette
    /// serveur si elle existe, sinon le thumbHash porté par la pièce jointe.
    private var thumbnailURL: String? {
        attachment.thumbnailUrl?.isEmpty == false ? attachment.thumbnailUrl : nil
    }

    var body: some View {
        CardBounceButton(action: onTap) {
            picture
                .aspectRatio(contentMode: .fill)
            .frame(width: side, height: side)
            .overlay { unavailableMark }
            .clipShape(shape)
            .overlay(alignment: .bottomTrailing) { videoGlyph }
            .overlay(
                shape.strokeBorder(
                    isCurrent ? Color(hex: accentColor) : Color.white.opacity(MeeshyOpacity.light),
                    lineWidth: isCurrent ? 2 : 1
                )
            )
            .opacity(isCurrent ? 1 : 0.55)
            .scaleEffect(isCurrent ? 1 : 0.9)
            // Le modificateur lit l'environnement pour la vignette, sans entrer
            // dans sa comparaison d'égalité.
            .meeshyMotion(.rise, value: isCurrent)
        }
        .buttonStyle(.plain)
        .modifier(ElasticPress())
        .accessibilityLabel(FilmstripThumbnailPresentation.accessibilityLabel(
            position: accessibilityLabel, isUnavailable: isUnavailable
        ))
        .accessibilityAddTraits(isCurrent ? [.isButton, .isSelected] : .isButton)
    }

    @ViewBuilder
    private var picture: some View {
        if let heldPicture {
            Image(uiImage: heldPicture).resizable()
        } else {
            ProgressiveCachedImage(
                thumbHash: attachment.thumbHash,
                thumbnailUrl: thumbnailURL,
                fullUrl: thumbnailURL,
                targetSize: CGSize(width: side, height: side),
                onFullImageFailure: { isUnavailable = true }
            ) {
                Color(hex: attachment.thumbnailColor).opacity(MeeshyOpacity.strong)
                    .overlay { if attachment.type == .audio { Image(systemName: "waveform").foregroundStyle(MeeshyColors.mediaChromeForeground) } }
            }
        }
    }

    /// Même pictogramme que la page de la visionneuse, sur un fond sombre qui
    /// remplace l'aplat : la vignette se lit « absente », pas « en attente ».
    @ViewBuilder
    private var unavailableMark: some View {
        if isUnavailable {
            ZStack {
                MeeshyColors.mediaScrim
                Image(systemName: "photo.badge.exclamationmark")
                    .font(MeeshyFont.relative(MeeshyIconSize.lg, weight: .medium))
                    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                    .foregroundStyle(MeeshyColors.mediaChromeTertiary)
            }
            .accessibilityHidden(true)
        }
    }

    /// Glyphe décoratif : le libellé VoiceOver de la vignette porte déjà la
    /// position, et le type se lit à l'ouverture.
    @ViewBuilder
    private var videoGlyph: some View {
        if attachment.type == .video {
            Image(systemName: "play.fill")
                .font(.system(size: 8, weight: .black))
                .foregroundStyle(Color.white)
                .padding(MeeshySpacing.xxs)
                .background(Circle().fill(MeeshyColors.mediaScrim))
                .padding(MeeshySpacing.xxs)
                .accessibilityHidden(true)
        }
    }
}
