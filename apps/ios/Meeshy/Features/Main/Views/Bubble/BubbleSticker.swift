import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Un sticker de conversation, rendu SANS chrome de bulle** (#4823).
///
/// Ni fond, ni coin, ni bordure : le sticker EST le message, comme un emoji
/// libre. L'image (200 pt) s'aligne à droite quand c'est le mien, à gauche
/// sinon, avec la méta-ligne compacte (heure + statut de livraison) posée à
/// côté et le strip de réactions à cheval sur le coin — exactement la
/// silhouette de `emojiOnlyContent` dans `BubbleStandardLayout`, dont ce
/// fichier est la feuille jumelle pour les stickers.
///
/// ## Ce qui est dessiné, par PRIORITÉ (`RenderSource.resolve`)
///
/// 0. la RÉFÉRENCE (#23147), par `StickerRefView` — un message hérité n'en a
///    pas et suit les rangs suivants, inchangés ;
/// 1. le GABARIT, quand `StickerTemplateRenderer` sait le dessiner : un rendu
///    vectoriel natif à l'échelle de l'écran, net et animable ;
/// 2. sinon, pour un sticker du CATALOGUE (`cat.…`), le PNG joint puis son
///    film dès qu'il est sur l'appareil ;
/// 3. sinon le PNG que l'expéditeur a joint — le repli d'un gabarit inconnu
///    de ce binaire (publié par une version plus récente) ;
/// 4. sinon l'emoji, en grand — à la taille d'un emoji libre.
///
/// ## Le mouvement
///
/// `StickerAnimation.pose(at:)` est une fonction PURE du temps ; elle est
/// posée à chaque image par une `TimelineView`, depuis l'instant d'APPARITION
/// de la feuille. Une animation en un coup joue une fois par affichage à
/// l'écran puis se tient (règle 1 des effets de message : aucune mémoire de
/// lecture) ; une animation continue boucle. Avec Reduce Motion, l'image est
/// fixe — le message perd son mouvement, pas son intention.
///
/// Feuille `Equatable` à entrées PRIMITIVES : aucun `@ObservedObject` de
/// singleton, les rappels ne participent pas à l'égalité.
struct BubbleSticker: View, Equatable {

    // MARK: - Mesures

    /// Le côté de référence d'un sticker dans le fil — 200 pt, la cote
    /// UNIQUE des deux clients (#10705): en bulle
    /// ~200, proportionnelle en Focal / rangée plate (`FocalMetrics.Sticker`).
    static let side: CGFloat = 200
    /// **Le côté de CE sticker dans le fil** (#22875) : la fusion de deux
    /// moitiés est le plus grand des stickers, et dans une conversation
    /// étroite tous rétrécissent du même rapport (`StickerSizeLaw`, la même
    /// règle que le web). Sans largeur connue, rien ne rétrécit.
    static func displaySide(fused: Bool, containerWidth: CGFloat?, unit: CGFloat = side) -> CGFloat {
        let width = containerWidth.map { Double($0) } ?? Double.greatestFiniteMagnitude
        return CGFloat(StickerSizeLaw.side(gauge: nil, fused: fused, conversationWidth: width, unit: Double(unit)))
    }

    /// La boîte maximale d'un GABARIT — un cartouche (« Depuis le 12 mai »)
    /// est plus large que haut, et ne doit pas être écrasé dans un carré.
    /// Proportionnelle au côté, comme celle de `MessageStickerArtwork`.
    static let templateBox = CGSize(width: side * 1.5, height: side)
    /// La boîte d'un emoji libre — sert d'assiette aux décalages du mouvement,
    /// qui sont des FRACTIONS du côté rendu.
    static let emojiBox = CGSize(width: 80, height: 80)
    /// Le glyphe d'un sticker EMOJI, proportionnel au côté (90 pour 160 hier).
    /// Un sticker garde sa taille : la règle de #9054 (×4 / ×3 / ×2) ne vise
    /// que les messages d'emojis.
    static let emojiGlyphSize: CGFloat = 118

    // MARK: - Règles pures

    /// **Ce qui est dessiné, par priorité.** Écrit comme une fonction pure du
    /// sticker et du registre — et non en `if` dans le corps — pour être
    /// mesurable, et pour qu'aucune seconde surface n'en réécrive une version
    /// qui divergerait au premier ajustement.
    nonisolated enum RenderSource: Equatable {
        /// **Un sticker par sa RÉFÉRENCE** (#23147) : item de pack, sticker de
        /// bibliothèque ou média de fournisseur, dessiné par `StickerRefView`.
        /// Il passe avant tout autre chemin ; un message hérité n'en a pas. Un
        /// EMOJI par référence garde le glyphe d'hier (`.emoji`, 118 pt, taille
        /// dynamique) : `MessageSticker.emoji(_:)` pose une référence sur chaque
        /// sticker emoji envoyé, et sa taille ne change pas.
        case reference(StickerReference)
        /// Deux moitiés réunies (#22858) : le film du sticker ENTIER. Tant
        /// qu'il n'est pas sur l'appareil, les deux moitiés côte à côte.
        case fusion(templateId: String, halves: BubbleContent.Sticker.Fusion, ownPicture: BubbleContent.Sticker.Picture?)
        /// Un sticker Mee ou Meo dont ce binaire embarque le FILM (#9053).
        case mee(id: String)
        /// Un Instant (#9069) : son film, et le texte saisi redessiné dessus.
        case meeInstant(id: String)
        /// Un sticker vivant (#23432) : redessiné avec ce qu'il écrit ; une
        /// horloge y bat à l'heure de l'expéditeur tant qu'elle est à l'écran.
        case vivant(id: String)
        case template(id: String)
        /// Un sticker qui peut avoir un FILM : l'image d'abord, puis son film
        /// quand il est sur l'appareil. Sans image, l'emoji de repli tient la
        /// place en attendant.
        ///
        /// Trois stickers s'y dessinent : un sticker du catalogue Meeshy
        /// (`cat.<dossier>.<nom>`, #22856) ; un sticker de pack de créateur
        /// (`pack.<slug>.<clé>`, #22862), dont le film est annoncé par son
        /// pack ; et le sticker ENTIER d'une fusion de créateur, dont l'image
        /// vient de la table des combinaisons.
        case filmed(templateId: String, picture: BubbleContent.Sticker.Picture?)
        case picture(BubbleContent.Sticker.Picture)
        case emoji(String)

        static func resolve(
            sticker: BubbleContent.Sticker,
            registryKnows: (String) -> Bool
        ) -> RenderSource {
            if let ref = drawnReference(of: sticker) {
                return .reference(ref)
            }
            if let halves = sticker.fusion, let id = sticker.templateId,
               StickerCatalogueTemplate(templateId: id) != nil {
                return .fusion(templateId: id, halves: halves, ownPicture: usablePicture(of: sticker))
            }
            // La fusion d'un pack de créateur a une IMAGE, servie avec sa
            // combinaison : elle se dessine tout de suite, puis laisse la place
            // à son film si le créateur en a déposé un.
            if let whole = sticker.fusion?.whole, !whole.fileUrl.isEmpty,
               let id = sticker.templateId, StickerPackTemplateID.parse(id) != nil {
                return .filmed(templateId: id, picture: whole)
            }
            if let mee = MeeStickerCatalog.sticker(forTemplateID: sticker.templateId) {
                return .mee(id: mee.id)
            }
            if let instant = MeeInstantCatalog.instant(forTemplateID: sticker.templateId) {
                return .meeInstant(id: instant.id)
            }
            if let vivant = StickerVivant.of(templateId: sticker.templateId) {
                return .vivant(id: vivant.id)
            }
            if let id = sticker.templateId, !id.isEmpty, registryKnows(id) {
                return .template(id: id)
            }
            if let id = sticker.templateId, StickerCatalogueTemplate(templateId: id) != nil {
                return .filmed(templateId: id, picture: usablePicture(of: sticker))
            }
            // Un sticker de pack de créateur garde son image jointe : sans elle
            // il suit le chemin ordinaire. Une fusion que ce binaire ne sait
            // pas montrer n'emprunte pas le film d'un autre sticker.
            if sticker.fusion == nil, let id = sticker.templateId, StickerPackTemplateID.parse(id) != nil,
               let picture = usablePicture(of: sticker) {
                return .filmed(templateId: id, picture: picture)
            }
            // Un sticker EMOJI (sans gabarit) se rend en glyphe natif, jamais
            // par son PNG : le glyphe est net à toute échelle et suit Dynamic
            // Type ; le PNG n'est que le repli des clients qui ne dessinent pas.
            if sticker.templateId == nil, let emoji = sticker.emoji, !emoji.isEmpty {
                return .emoji(emoji)
            }
            if let picture = usablePicture(of: sticker) {
                return .picture(picture)
            }
            return .emoji(fallbackEmoji(for: sticker))
        }

        /// La référence que `StickerRefView` dessine : toute sauf un emoji, qui garde son glyphe.
        static func drawnReference(of sticker: BubbleContent.Sticker) -> StickerReference? {
            guard let ref = sticker.ref else { return nil }
            if case .emoji = ref { return nil }
            return ref
        }

        /// Le PNG joint, s'il a une adresse : une image sans adresse ne se charge pas.
        static func usablePicture(of sticker: BubbleContent.Sticker) -> BubbleContent.Sticker.Picture? {
            guard let picture = sticker.picture, !picture.fileUrl.isEmpty else { return nil }
            return picture
        }

        /// L'emoji servi quand ni le gabarit ni le PNG ne peuvent l'être : celui
        /// du fil, sinon le repli déclaré par le gabarit au catalogue, sinon le
        /// repli générique — jamais un vide.
        static func fallbackEmoji(for sticker: BubbleContent.Sticker) -> String {
            if let emoji = sticker.emoji, !emoji.isEmpty { return emoji }
            if let id = sticker.templateId,
               let repli = StickerTemplateCatalog.fallbackEmoji(forTemplateID: id) {
                return repli
            }
            return StorySticker.imageFallbackEmoji
        }
    }

    /// Réduit `size` pour tenir dans `box` en gardant ses proportions — sans
    /// jamais AGRANDIR : un gabarit rasterisé à sa taille naturelle deviendrait
    /// flou s'il était étiré jusqu'à la boîte.
    nonisolated static func fittedSize(_ size: CGSize, within box: CGSize) -> CGSize {
        guard size.width > 0, size.height > 0 else { return .zero }
        let ratio = min(1, box.width / size.width, box.height / size.height)
        return CGSize(width: size.width * ratio, height: size.height * ratio)
    }

    /// Les instants d'un mouvement EN UN COUP, de l'apparition à la pose
    /// finale — une `TimelineSchedule.explicit` FINIE : quand le coup est joué,
    /// la vue cesse de se réévaluer, au lieu de tourner à 60 Hz pour rendre
    /// l'identité. Vide pour une animation continue, qui boucle sur
    /// `.animation`.
    ///
    /// La dernière image est UN PAS au-delà de la période : `Date` compte en
    /// flottant depuis 2001, et `start + période − start` peut retomber un
    /// epsilon SOUS la période — la courbe rendrait alors sa dernière pose
    /// (échelle 1,00001) au lieu de l'identité, et s'y figerait.
    nonisolated static func oneShotDates(
        from start: Date,
        animation: StickerAnimation,
        framesPerSecond: Double = 60
    ) -> [Date] {
        guard animation.isOneShot, framesPerSecond > 0 else { return [] }
        let frames = Int((animation.period * framesPerSecond).rounded(.up)) + 1
        return (0...frames).map { start.addingTimeInterval(Double($0) / framesPerSecond) }
    }

    /// L'étiquette VoiceOver — la MÊME règle que la décoration posée sur une
    /// scène de story (`StoryStickerAccessibility`), obtenue par PROJECTION du
    /// sticker de conversation en `StorySticker` plutôt qu'en réécrivant
    /// « nom du gabarit + valeurs des emplacements, ou l'emoji ». Deux
    /// écritures d'une règle de parole divergent au premier gabarit ajouté.
    static func accessibilityLabel(for sticker: BubbleContent.Sticker) -> String {
        if let ref = RenderSource.drawnReference(of: sticker) {
            let drawing = referenceAccessibilityLabel(ref)
            guard let signature = sticker.fusion?.signature else { return drawing }
            return "\(drawing), \(signature)"
        }
        if let mee = MeeStickerCatalog.sticker(forTemplateID: sticker.templateId) {
            return mee.title
        }
        let drawing = StoryStickerAccessibility.description(for: storyProjection(of: sticker))
        // Une fusion se dit avec ses deux auteurs : c'est ce qui la distingue
        // d'un sticker que quelqu'un aurait envoyé seul.
        guard let signature = sticker.fusion?.signature else { return drawing }
        return "\(drawing), \(signature)"
    }

    /// Ce que VoiceOver dit d'un sticker par référence (#23147) : son texte
    /// alternatif — l'emoji de repli, le titre d'un média de fournisseur — puis
    /// les textes de ses zones, dans l'ordre de leurs clés. Jamais un vide : la
    /// feuille ne se tait pas.
    nonisolated static func referenceAccessibilityLabel(_ ref: StickerReference) -> String {
        let fallback = StickerRefFallback.of(ref)
        let slots: [String]
        if case .pack(let pack) = ref {
            slots = pack.slots.keys.sorted().compactMap { pack.slots[$0] }
        } else {
            slots = []
        }
        let parts = ([fallback.alt ?? fallback.title ?? ""] + slots).filter { !$0.isEmpty }
        return parts.isEmpty ? StorySticker.imageFallbackEmoji : parts.joined(separator: ", ")
    }

    /// Le sticker de conversation vu comme un objet de scène — position et
    /// temps par défaut, qui n'entrent pas dans l'étiquette.
    nonisolated static func storyProjection(of sticker: BubbleContent.Sticker) -> StorySticker {
        StorySticker(
            emoji: sticker.emoji ?? "",
            templateId: sticker.templateId ?? "",
            slots: sticker.slots,
            animation: sticker.animation
        )
    }

    // MARK: - Entrées

    let sticker: BubbleContent.Sticker
    /// Le nom de l'expéditeur, dit par la fiche du sticker (#10703).
    var senderName: String? = nil
    let messageId: String
    let isMe: Bool
    let isDark: Bool
    /// L'accent des pastilles de réaction — l'indigo de marque pour les miens,
    /// la couleur mêlée de l'interlocuteur sinon (même règle que la bulle).
    let accentHex: String
    let timeString: String
    let deliveryStatus: MeeshyMessage.DeliveryStatus
    /// `createdAt` du message — l'horloge de la coche « envoi en cours ».
    let sendStartedAt: Date
    let isOnline: Bool
    let effects: MessageEffects
    let reactions: [MeeshyReactionSummary]
    let isLastReceivedMessage: Bool
    let isLastInGroup: Bool
    /// Aperçu du menu contextuel : sans les `Spacer` d'alignement.
    let standalone: Bool

    /// **La protection du message, et elle ne se devine pas** (#7508).
    ///
    /// `ThemedMessageBubble` aiguille vers cette feuille AVANT
    /// `BubbleStandardLayout`, seul site où le mode Bulles montait le voile et
    /// le chrome. Un sticker à vue unique s'affichait donc EN CLAIR : mesuré en
    /// recette staging le 2026-09-23 sur un message neuf, jamais touché, que le
    /// serveur donnait pourtant `isViewOnce: true`, `viewOnceCount: 0`.
    ///
    /// Et ce n'est pas une branche rare : le bouton d'envoi par défaut rend le
    /// texte tapé en sticker et le poste en `messageType: "image"`. C'est le
    /// chemin nominal d'un message écrit au clavier.
    var protection: MessageProtectionDescriptor = .unprotected
    /// Le canal de consommation — MÊME contrat que la bulle standard : il ARME
    /// la consommation et confirme aussitôt, la destruction partant de la sortie
    /// de la conversation (#7500).
    var onConsumeViewOnce: ((String, @escaping (Bool) -> Void) -> Void)? = nil

    /// Rappels — hors de l'égalité : ils ne changent pas le rendu.
    var onRetry: (() -> Void)? = nil
    var onShowReadStatus: (() -> Void)? = nil
    var onAddReaction: ((String) -> Void)? = nil
    var onToggleReaction: ((String) -> Void)? = nil
    var onOpenReactPicker: ((String) -> Void)? = nil
    var onShowReactions: ((String) -> Void)? = nil

    static func == (lhs: BubbleSticker, rhs: BubbleSticker) -> Bool {
        lhs.sticker == rhs.sticker
            && lhs.senderName == rhs.senderName
            && lhs.messageId == rhs.messageId
            && lhs.isMe == rhs.isMe
            && lhs.isDark == rhs.isDark
            && lhs.accentHex == rhs.accentHex
            && lhs.timeString == rhs.timeString
            && lhs.deliveryStatus == rhs.deliveryStatus
            && lhs.sendStartedAt == rhs.sendStartedAt
            && lhs.isOnline == rhs.isOnline
            && lhs.effects == rhs.effects
            && lhs.reactions.map(\.emoji) == rhs.reactions.map(\.emoji)
            && lhs.reactions.map(\.count) == rhs.reactions.map(\.count)
            && lhs.reactions.map(\.includesMe) == rhs.reactions.map(\.includesMe)
            && lhs.isLastReceivedMessage == rhs.isLastReceivedMessage
            && lhs.isLastInGroup == rhs.isLastInGroup
            && lhs.standalone == rhs.standalone
            && lhs.protection == rhs.protection
    }

    /// L'état de révélation vit ICI, comme `ThemedMessageBubble` le possède
    /// pour `BubbleStandardLayout` : une feuille sans `@State` ne peut pas
    /// porter un voile qui se lève.
    @StateObject private var blurController = BubbleBlurRevealController()
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    @Environment(\.bubbleContainerWidth) private var containerWidth
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    private var displaySide: CGFloat {
        Self.displaySide(fused: sticker.fusion != nil, containerWidth: containerWidth)
    }

    /// La règle unique — jamais réécrite ici.
    private var isVeiled: Bool { protection.requiresVeil && !blurController.isRevealed }

    // MARK: - Corps

    var body: some View {
        HStack(alignment: .bottom, spacing: 0) {
            if isMe && !standalone { Spacer(minLength: 50) }

            // Le sticker et sa méta-ligne forment un BLOC indissociable sur la
            // même base, collé au bord de la conversation côté isMe —
            // `.fixedSize()` pour que le conteneur épouse le contenu, comme
            // l'emoji libre (voir `emojiOnlyContent`).
            VStack(alignment: isMe ? .trailing : .leading, spacing: 4) {
            // Le chrome se pose AU-DESSUS du sticker, sur le fond de la
            // conversation — même rang qu'en bulle standard : flamme, compteur
            // de dernière minute, puce ① de vue unique.
            MessageProtectionChrome(descriptor: protection, isDark: isDark)
                .equatable()

            // Une fusion est signée de ses deux auteurs, au-dessus d'elle : le
            // strip de réactions garde le bas pour lui. Sous le voile, la
            // signature se tait avec le sticker : elle en dit les auteurs.
            if !isVeiled, let signature = sticker.fusion?.signature {
                StickerFusionSignature(text: signature)
            }

            HStack(alignment: .bottom, spacing: 6) {
                // **Le dessin est l'ATOME PARTAGÉ**, pas une copie locale.
                // Focal, Script et Rivière montent le même
                // `MessageStickerArtwork` : la priorité gabarit → image →
                // emoji, la place réservée avant rasterisation et le mouvement
                // ne peuvent plus diverger d'une surface à l'autre. Reduce
                // Motion est honoré DANS l'atome — la bulle n'a plus à le lire.
                ZStack {
                    MessageStickerArtwork(sticker: sticker, side: displaySide)
                        // Les effets du message se posent sur le sticker lui-même,
                        // jamais sur la rangée — même doctrine que la bulle.
                        .messageEffects(effects)
                        // #10630 — ombre + flottement du CONTENEUR (coupé sous
                        // Reduce Motion), puis le toucher ouvre la fiche : le
                        // sticker n'a ni plein écran ni « Enregistrer l'image ».
                        .stickerFloat()
                        .stickerSheetOnTap(sticker: sticker, isMine: isMe, senderName: senderName, isEnabled: !isVeiled)
                        .blur(radius: isVeiled ? 18 : 0)
                        .allowsHitTesting(!isVeiled)

                    if isVeiled {
                        ProtectedVeilAffordance(
                            isViewOnce: protection.isViewOnce,
                            isDark: isDark,
                            onReveal: revealVeiledSticker
                        )
                    }
                }
                compactFooter
            }
            .fixedSize()
            // Le strip de réactions s'échappe vers le CENTRE de la conversation,
            // jamais vers le bord d'écran — même ancrage que la bulle.
            .overlay(alignment: isMe ? .bottomLeading : .bottomTrailing) {
                if hasReactionsOverlay {
                    reactionsOverlay
                        .padding(isMe ? .leading : .trailing, -4)
                        .offset(y: 8)
                }
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel(accessibilityText)
            }
            .fixedSize()

            if !isMe && !standalone { Spacer(minLength: 50) }
        }
        .padding(.bottom, bottomSpacing)
    }

    /// Même geste, même contrat qu'en bulle standard : le toucher est le
    /// CONSENTEMENT, et c'est lui qui appelle le canal de consommation.
    private func revealVeiledSticker() {
        blurController.requestReveal(
            request: BubbleBlurRevealLifecycle.RevealRequest(
                messageId: messageId,
                isViewOnce: protection.isViewOnce
            ),
            consumeViewOnce: onConsumeViewOnce,
            reduceMotion: reduceMotion
        )
    }

    // MARK: - Méta-ligne, réactions, espacement

    /// Heure + coche de livraison, sans drapeaux ni bouton translate — le
    /// même `BubbleFooter` que l'emoji libre, en style `.compact`.
    private var compactFooter: some View {
        let model = BubbleFooterModel.make(
            timeString: timeString,
            deliveryStatus: deliveryStatus,
            isMe: isMe,
            isOnline: isOnline,
            sender: nil,
            flags: [],
            showsTranslate: false,
            sendStartedAt: sendStartedAt
        )
        // Le tap sur les coches n'a de sens que sur les messages envoyés.
        let actions = BubbleFooterActions(
            onRetry: onRetry,
            onShowReadStatus: isMe ? onShowReadStatus : nil
        )
        return BubbleFooter(model: model, actions: actions, style: .compact, isDark: isDark)
            .equatable()
    }

    private var hasReactionsOverlay: Bool {
        BubbleReactionsOverlay.isMounted(
            hasReactions: !reactions.isEmpty,
            isMe: isMe,
            isLastReceivedMessage: isLastReceivedMessage
        )
    }

    private var reactionsOverlay: some View {
        BubbleReactionsOverlay(
            messageId: messageId,
            summaries: reactions,
            isMe: isMe,
            isDark: isDark,
            isLastReceivedMessage: isLastReceivedMessage,
            accentHex: accentHex,
            onAddReaction: onAddReaction,
            onToggleReaction: onToggleReaction,
            onOpenReactPicker: onOpenReactPicker,
            onShowReactions: onShowReactions
        )
    }

    /// Les mêmes respirations que `BubbleStandardLayout.bottomSpacing` : un
    /// strip qui déborde sous le sticker ne doit pas taper le message suivant.
    private var bottomSpacing: CGFloat {
        if isLastInGroup {
            return hasReactionsOverlay ? 31 : 6
        }
        return hasReactionsOverlay ? 32 : 2
    }

    private var accessibilityText: String {
        // Le contenu d'un sticker VOILÉ ne se dit pas : le libellé du voile le
        // remplace, sinon VoiceOver rendrait en clair ce que l'écran masque —
        // la protection se mesure sur TOUT ce que la surface transporte.
        let dessin = isVeiled
            ? (protection.isViewOnce
                ? ProtectedVeilAffordance.viewOnceVeilLabel
                : ProtectedVeilAffordance.hiddenLabel)
            : Self.accessibilityLabel(for: sticker)
        var parts = [dessin, timeString]
        // Le voile d'une vue unique dit déjà « message à vue unique » : le
        // badge du chrome ne le redit pas (#25399).
        let saysViewOnce = isVeiled && protection.isViewOnce
        parts.append(contentsOf: MessageProtectionChrome.accessibilityLabels(for: protection)
            .filter { !saysViewOnce || $0 != MessageProtectionChrome.viewOnceA11y })
        if !reactions.isEmpty {
            let reactionText = reactions.map { "\($0.emoji) \($0.count)" }.joined(separator: ", ")
            parts.append(String(format: String(localized: "a11y.message.reactions", bundle: .main), reactionText))
        }
        return parts.joined(separator: ", ")
    }
}

// MARK: - Le mouvement


