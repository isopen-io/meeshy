import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Le sticker DESSINÉ, sans la bulle autour** — l'atome que toutes les
/// surfaces de conversation partagent.
///
/// Il vivait dans `BubbleSticker`, en `private`, avec la méta-ligne, le statut
/// de livraison et les réactions. Les modes FOCAL, SCRIPT et RIVIÈRE ont leur
/// propre rangée (`Focal/Row/`, qui « reproduit en une seule décision » ce que
/// `BubbleStandardLayout` fait) : ils ne pouvaient donc rien en tirer, et le
/// mot « sticker » n'apparaissait pas une fois dans tout `Focal/Row/`. **Un
/// message-sticker s'y lisait sans son sticker** — trois modes de lecture sur
/// quatre.
///
/// Extraire plutôt que recopier n'est pas un confort : le dessin porte quatre
/// règles qui divergeraient une par une — la priorité `fusion → template → film du
/// catalogue → image → emoji`, la boîte d'un gabarit (plus large que haute), la place RÉSERVÉE
/// avant la première rasterisation (sans quoi la cellule saute), et le
/// mouvement, qui est une fonction pure du temps.
///
/// Ce que l'atome NE porte pas, délibérément : la méta-ligne, le statut, les
/// réactions, le fond. Ce sont des affaires d'HÔTE — une bulle les dessine,
/// une rangée focale a les siennes. L'atome rend le sticker, et rien d'autre.
struct MessageStickerArtwork: View {

    let sticker: BubbleContent.Sticker

    /// Le côté de référence. La bulle utilise le sien ; une rangée focale peut
    /// en demander un autre sans que le dessin change de règles.
    var side: CGFloat = BubbleSticker.side

    /// `false` pour une surface qui ne veut PAS d'animation (une capture, un
    /// aperçu figé). Reduce Motion est honoré indépendamment, par le
    /// `Environment` — ce drapeau ne le contredit jamais.
    var animates: Bool = true

    @Environment(\.displayScale) private var displayScale
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Les partages en direct de la conversation, que suit un Instant en direct (#23813, #23815).
    @Environment(\.liveSenderStates) private var liveSenderStates

    /// Rasterisation du gabarit — posée par `.task(id:)`, jamais dans `body`,
    /// qui se réévalue à chaque changement de l'hôte.
    @State private var templateImage: UIImage?
    @State private var templateSize: CGSize = .zero
    /// L'instant d'APPARITION : origine du temps du mouvement, et identité du
    /// calendrier d'un coup unique. `nil` hors écran — une animation continue
    /// s'y met en pause plutôt que de tourner pour personne.
    @State private var appearedAt: Date?

    private var source: BubbleSticker.RenderSource {
        BubbleSticker.RenderSource.resolve(sticker: sticker) {
            StickerTemplateRenderer.drawer(for: $0) != nil
        }
    }

    private var metrics: StickerTemplateMetrics {
        StickerTemplateMetrics.preview(side: side)
    }

    private var templateBox: CGSize {
        CGSize(width: side * 1.5, height: side)
    }

    /// La boîte RENDUE — les décalages de la pose en sont des fractions, donc
    /// un sticker plus petit bouge proportionnellement moins.
    private var artworkBox: CGSize {
        switch source {
        case .reference, .fusion, .mee, .meeInstant, .vivant, .filmed: return CGSize(width: side, height: side)
        case .template: return BubbleSticker.fittedSize(
            templateSize == .zero ? templateBox : templateSize, within: templateBox)
        case .picture:  return CGSize(width: side, height: side)
        case .emoji:    return BubbleSticker.emojiBox
        }
    }

    /// L'animation EFFECTIVE. Reduce Motion la retire — la décoration reste,
    /// c'est le mouvement qui part (règle 6 des effets de message).
    private var effectiveAnimation: StickerAnimation? {
        guard animates, !reduceMotion else { return nil }
        return sticker.animation
    }

    var body: some View {
        artwork
            // Un film de sticker ne prend aucun toucher : la zone de l'atome porte la fiche, l'appui long et les
            // glissements pour toutes les branches du dessin (#23235).
            .contentShape(Rectangle())
            .modifier(MessageStickerMotion(animation: effectiveAnimation,
                                           appearedAt: appearedAt,
                                           box: artworkBox))
            .accessibilityIdentifier(StickerAccessibilityID.messageArtwork)
            .onAppear { appearedAt = Date() }
            .onDisappear { appearedAt = nil }
            .task(id: renderKey) { renderTemplateIfNeeded() }
    }

    private var renderKey: String {
        "\(sticker.templateId ?? "")|\(sticker.slots.map { "\($0)=\($1)" }.sorted().joined(separator: ","))|\(side)"
    }

    @ViewBuilder
    private var artwork: some View {
        switch source {
        case .reference(let ref):
            // LA vue d'un sticker par sa référence (#23147) : ce qui a déjà été lu se peint à la première image,
            // sinon la place reste réservée, sans indicateur d'attente ni texte alternatif (#26351). Le mouvement
            // de décoration reste celui du message (`animation`).
            StickerRefView(ref: ref, prism: sticker.readerPrism, labels: .app)
                .equatable()
                .frame(width: side, height: side)
        case .fusion(let templateId, let halves, let ownPicture):
            // Le film du sticker ENTIER ; en l'attendant, les deux moitiés.
            // À l'arrêt, le film reste : une fusion n'a pas d'autre dessin.
            CatalogueStickerArtwork(templateId: templateId, side: side, animates: animates, holdsFilmAtRest: true) {
                StickerFusionHalves(halves: halves, side: side, animates: animates) {
                    if let ownPicture {
                        pictureArtwork(ownPicture, side: side / 2)
                    }
                }
            }
        case .mee(let id):
            // Le FILM porte son propre mouvement : `effectiveAnimation` reste
            // `nil` pour un Mee (aucune `StickerAnimation` au fil), donc aucune
            // pose ne s'ajoute à la sienne.
            if let mee = MeeStickerCatalog.sticker(forTemplateID: MeeStickerCatalog.templatePrefix + id) {
                MeeStickerFilmView(sticker: mee, side: side, animates: animates)
            }
        case .meeInstant(let id):
            if let instant = MeeInstantCatalog.instant(forTemplateID: MeeStickerCatalog.templatePrefix + id) {
                // Parti EN DIRECT (#23432), son heure avance tant qu'il est à l'écran ; une surface figée garde celle de l'envoi.
                MeeInstantView(instant: instant, slots: MeeSlot.slots(of: sticker.slots), side: side, animates: animates,
                               live: animates ? StickerLive.of(sticker.slots) : nil)
            }
        case .vivant(let id):
            // Parti en direct, l'heure avance ; une surface figée (capture, aperçu) montre celle de l'instant.
            if let vivant = StickerVivant(rawValue: id) {
                vivantArtwork(vivant)
            }
        case .template(let id):
            templateArtwork(id: id)
        case .filmed(let templateId, let picture) where StickerCatalogueInstant.writes(sticker.slots):
            // Un Instant du catalogue (#23591) : son film sans donnée, et ce que l'auteur a écrit, dans le style
            // du dessin. L'image jointe, qui porte déjà la valeur, tient la place en attendant.
            CatalogueInstantArtwork(templateId: templateId, slots: sticker.slots, side: side, animates: animates,
                                    live: animates ? StickerLive.of(sticker.slots) : nil) {
                if let picture {
                    pictureArtwork(picture)
                } else {
                    emojiArtwork(BubbleSticker.RenderSource.fallbackEmoji(for: sticker))
                }
            }
        case .filmed(let templateId, let picture):
            // Le FILM porte son propre mouvement, comme un Mee : un sticker du
            // catalogue ou d'un pack n'a aucune `StickerAnimation` au fil.
            // Sans image jointe, l'image de repos déjà rendue sur l'appareil tient la place avant l'emoji (#26351).
            CatalogueStickerArtwork(templateId: templateId, side: side, animates: animates) {
                if let picture {
                    pictureArtwork(picture)
                } else {
                    CatalogueRestStill(templateId: templateId) {
                        emojiArtwork(BubbleSticker.RenderSource.fallbackEmoji(for: sticker))
                    }
                }
            }
            // La plaque d'un Instant du catalogue (#23220) : ce que l'auteur a écrit, par-dessus le film.
            .overlay { StickerInstantPlateView(slots: sticker.slots, side: side) }
        case .picture(let picture):
            pictureArtwork(picture)
        case .emoji(let emoji):
            emojiArtwork(emoji)
        }
    }

    /// Un dessin d'Instant ; parti en direct avec une donnée que le partage de son expéditeur écrit (le lieu, la
    /// distance, la batterie), il la suit tant que ce partage dure.
    @ViewBuilder
    private func vivantArtwork(_ vivant: StickerVivant) -> some View {
        let drawn = StickerVivantView(vivant: vivant, slots: sticker.slots, side: side, now: animates ? nil : Date())
        if animates, let store = liveSenderStates, let senderId = sticker.senderId,
           LiveSenderStates.follows(vivant, slots: sticker.slots) {
            LiveSenderFollow(store: store, senderId: senderId) { drawn }
        } else {
            drawn
        }
    }

    /// Un gabarit rasterisé ; avant la première rasterisation, la place mesurée est RÉSERVÉE plutôt que laissée
    /// vide, pour que la cellule ne saute pas.
    @ViewBuilder
    private func templateArtwork(id: String) -> some View {
        if let templateImage {
            let size = BubbleSticker.fittedSize(templateSize, within: templateBox)
            Image(uiImage: templateImage).resizable()
                .frame(width: size.width, height: size.height)
        } else {
            let measured = StickerTemplateRenderer.measuredSize(
                templateID: id, slots: sticker.slots, metrics: metrics)
                .map { taille -> CGSize in
                    let marge = StickerDieCut.margin(for: taille)
                    return CGSize(width: taille.width + 2 * marge, height: taille.height + 2 * marge)
                }
                ?? CGSize(width: side, height: side)
            let size = BubbleSticker.fittedSize(measured, within: templateBox)
            Color.clear.frame(width: size.width, height: size.height)
        }
    }

    /// **Animé si les octets animent, figé sinon** (#4925). L'enveloppe ne
    /// remplace pas le chemin progressif : elle le garde en repli, et une
    /// image fixe — la quasi-totalité des stickers — suit exactement le chemin
    /// d'hier, au prix d'hier.
    private func pictureArtwork(_ picture: BubbleContent.Sticker.Picture, side requested: CGFloat? = nil) -> some View {
        let side = requested ?? self.side
        return AnimatedCachedImage(
            urlString: picture.fileUrl,
            animates: animates,
            pointSize: side
        ) {
            // `autoLoad: true` : le PNG EST le message — pas une pièce jointe
            // qu'on choisit de télécharger. Sans lui, un sticker d'une version
            // plus récente n'aurait rien à montrer.
            ProgressiveCachedImage(
                thumbHash: picture.thumbHash,
                thumbnailUrl: picture.thumbnailUrl,
                fullUrl: picture.fileUrl,
                autoLoad: true,
                targetSize: CGSize(width: side, height: side)
            ) {
                Color(hex: picture.thumbnailColor).shimmer()
            }
            .aspectRatio(contentMode: .fit)
        }
        .frame(width: side, height: side)
    }

    private func emojiArtwork(_ emoji: String) -> some View {
        Text(emoji)
            .font(MeeshyFont.relative(BubbleSticker.emojiGlyphSize))
            .fixedSize()
    }

    private func renderTemplateIfNeeded() {
        guard case .template(let id) = source else {
            templateImage = nil
            templateSize = .zero
            return
        }
        guard let rendered = StickerTemplateRenderer.dieCutImage(
            templateID: id, slots: sticker.slots,
            metrics: metrics, screenScale: displayScale) else { return }
        templateImage = rendered.0
        templateSize = rendered.1
    }
}

/// La pose de `StickerAnimation.pose(at:)`, posée à chaque image depuis
/// l'instant d'apparition — fonction PURE du temps, aucune valeur animée par
/// SwiftUI, donc rien à interpoler et rien qui puisse rester coincé.
///
/// Un coup unique tourne sur une `TimelineSchedule.explicit` FINIE, identifiée
/// par `appearedAt` : chaque apparition crée un nouveau calendrier (et le
/// rejoue), et la vue cesse de se réévaluer une fois le coup joué. Une
/// animation continue tourne sur `.animation`, en pause tant que la vue n'est
/// pas apparue. `animation == nil` rend le contenu tel quel — aucune
/// `TimelineView` inerte par cellule, ce qui compte quand la liste en a cent.
struct MessageStickerMotion: ViewModifier {
    let animation: StickerAnimation?
    let appearedAt: Date?
    let box: CGSize

    @ViewBuilder
    func body(content: Content) -> some View {
        if let animation {
            if animation.isOneShot {
                TimelineView(.explicit(BubbleSticker.oneShotDates(
                    from: appearedAt ?? .distantFuture, animation: animation))) { context in
                    posed(content, animation.pose(at: elapsed(at: context.date)))
                }
                .id(appearedAt)
            } else {
                // 60 Hz, pas 120 : sur ProMotion chaque sticker en boucle visible
                // ré-évaluait son corps à la cadence de l'écran, pendant le
                // défilement du fil — un mouvement de sticker n'y gagne rien.
                TimelineView(.animation(minimumInterval: 1.0 / 60.0, paused: appearedAt == nil)) { context in
                    posed(content, animation.pose(at: elapsed(at: context.date)))
                }
            }
        } else {
            content
        }
    }

    private func elapsed(at date: Date) -> Double {
        guard let appearedAt else { return 0 }
        return date.timeIntervalSince(appearedAt)
    }

    private func posed(_ content: Content, _ pose: StickerAnimation.Pose) -> some View {
        content
            .scaleEffect(pose.scale)
            .rotationEffect(.degrees(pose.rotationDegrees))
            .offset(x: pose.offsetX * box.width, y: pose.offsetY * box.height)
            .opacity(pose.opacity)
    }
}
