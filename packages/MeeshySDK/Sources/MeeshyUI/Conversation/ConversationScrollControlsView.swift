import SwiftUI
import Combine
import MeeshySDK

public struct ConversationScrollControlsView: View {
    public var unreadCount: Int
    public var typingParticipants: [TypingParticipant]
    public var lastUnreadMessageContent: String?
    /// Nom affiché de l'expéditeur du dernier message non lu — préfixe
    /// l'aperçu (« Maiza Biyoko : Bonjour à tous »). `nil` en conversation
    /// directe (décision app-side : le nom de l'unique interlocuteur n'ajoute
    /// rien qu'on ne sache déjà) ; toujours fourni en groupe (#3921).
    public var lastUnreadMessageSenderName: String?
    public var unreadAttachmentTypeLabel: String?
    public var unreadAttachmentThumbHash: String?
    public var unreadAttachmentThumbnailUrl: String?
    public var unreadAttachmentFullUrl: String?
    public var unreadAttachmentIsAudio: Bool
    /// Pre-formatted media detail of the last unread attachment, e.g.
    /// "0:34 · 410 KB" (audio), "1280×720 · 2.3 MB" (image/video). Built
    /// app-side so the SDK component stays agnostic of byte/duration
    /// formatting. `nil` when no detail is available.
    public var unreadAttachmentDetail: String?
    /// SF Symbol name for the last unread attachment's type (waveform, photo,
    /// video, doc, mappin…). Lets the preview show a type glyph when there is
    /// no thumbnail to render. `nil` for plain-text messages.
    public var unreadAttachmentSymbol: String?
    public var isAudioPlaying: Bool
    public var isOffline: Bool
    public var isSearchingQuotedMessage: Bool
    /// #9304 — la page plus récente d'une fenêtre sautée est en vol. Le
    /// bouton ne le dit qu'au-delà de `loadingNewerSignalDelay`.
    public var isLoadingNewer: Bool
    public var accentColor: String
    public var secondaryColor: String
    /// SF Symbol du dernier message non lu quand c'est une notice d'appel
    /// (téléphone / caméra). `nil` quand le dernier non-lu n'est pas un appel.
    public var unreadCallSymbol: String? = nil
    /// Teinte hex du glyphe d'appel (ex. "F87171"). Même convention que
    /// `accentColor`/`secondaryColor`. `nil` → pas de teinte spécifique.
    public var unreadCallTint: String? = nil

    public var onScrollToBottom: () -> Void
    public var onPlayAudio: () -> Void
    
    public init(
        unreadCount: Int,
        typingParticipants: [TypingParticipant],
        lastUnreadMessageContent: String?,
        lastUnreadMessageSenderName: String? = nil,
        unreadAttachmentTypeLabel: String?,
        unreadAttachmentThumbHash: String?,
        unreadAttachmentThumbnailUrl: String?,
        unreadAttachmentFullUrl: String?,
        unreadAttachmentIsAudio: Bool,
        unreadAttachmentDetail: String? = nil,
        unreadAttachmentSymbol: String? = nil,
        isAudioPlaying: Bool,
        isOffline: Bool,
        isSearchingQuotedMessage: Bool = false,
        isLoadingNewer: Bool = false,
        accentColor: String,
        secondaryColor: String,
        unreadCallSymbol: String? = nil,
        unreadCallTint: String? = nil,
        onScrollToBottom: @escaping () -> Void,
        onPlayAudio: @escaping () -> Void
    ) {
        self.unreadCount = unreadCount
        self.typingParticipants = typingParticipants
        self.lastUnreadMessageContent = lastUnreadMessageContent
        self.lastUnreadMessageSenderName = lastUnreadMessageSenderName
        self.unreadAttachmentTypeLabel = unreadAttachmentTypeLabel
        self.unreadAttachmentThumbHash = unreadAttachmentThumbHash
        self.unreadAttachmentThumbnailUrl = unreadAttachmentThumbnailUrl
        self.unreadAttachmentFullUrl = unreadAttachmentFullUrl
        self.unreadAttachmentIsAudio = unreadAttachmentIsAudio
        self.unreadAttachmentDetail = unreadAttachmentDetail
        self.unreadAttachmentSymbol = unreadAttachmentSymbol
        self.isAudioPlaying = isAudioPlaying
        self.isOffline = isOffline
        self.isSearchingQuotedMessage = isSearchingQuotedMessage
        self.isLoadingNewer = isLoadingNewer
        self.accentColor = accentColor
        self.secondaryColor = secondaryColor
        self.unreadCallSymbol = unreadCallSymbol
        self.unreadCallTint = unreadCallTint
        self.onScrollToBottom = onScrollToBottom
        self.onPlayAudio = onPlayAudio
    }
    
    private var hasTypingIndicator: Bool {
        !typingParticipants.isEmpty
    }

    /// Noms seuls — `typingLabel(for:)` reste une fonction pure sur `[String]`.
    private var typingUsernames: [String] { typingParticipants.displayNames }

    /// Visages montrés dans la pile, dédupliqués par identité et bornés à trois :
    /// au-delà la pile déborderait la largeur utile du bouton (260 pt), et le
    /// libellé dit déjà « +N ».
    private var typingFaces: [TypingParticipant] {
        var seen = Set<String>()
        return typingParticipants.filter { seen.insert($0.id).inserted }.prefix(3).map { $0 }
    }
    
    private var hasUnreadContent: Bool {
        unreadCount > 0 || hasTypingIndicator
    }
    
    private var typingLabel: String {
        Self.typingLabel(for: typingUsernames)
    }

    /// Libellé de frappe du bouton de retour au bas : auteur(s) seul(s),
    /// SANS suffixe « écrit »/« écrivent » — l'animation de points indique
    /// déjà la frappe. Les noms sont dédupliqués (en préservant l'ordre) pour
    /// qu'un même auteur n'apparaisse jamais deux fois, et la liste est
    /// compactée pour tenir dans la largeur réduite du composant.
    public nonisolated static func typingLabel(for usernames: [String]) -> String {
        var seen = Set<String>()
        let unique = usernames.filter { seen.insert($0).inserted }
        switch unique.count {
        case 0: return ""
        case 1: return unique[0]
        case 2: return "\(unique[0]), \(unique[1])"
        default: return "\(unique[0]) +\(unique.count - 1)"
        }
    }
    
    @State private var searchPulse: Bool = false
    /// `isLoadingNewer` retardé de `loadingNewerSignalDelay` : une page servie
    /// vite ne fait rien clignoter ; servie, le signal s'éteint sur-le-champ.
    @State private var showsLoadingNewer: Bool = false
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }
    /// Phase d'animation des points "typing" (0 -> 1 -> 2), possedee par la vue.
    /// L'indicateur n'a de sens qu'ici : son timer 0.5s vit dans la feuille qui
    /// l'affiche, au lieu de remonter dans ConversationView (qui re-evaluait
    /// alors tout l'ecran 2x/s pendant la frappe). Pattern WWDC "isoler l'etat
    /// d'animation dans la sous-vue" ; le garde sur hasTypingIndicator evite tout
    /// tick utile quand personne ne tape.
    @State private var typingDotPhase: Int = 0
    // `@State` (not `let`) — a plain stored `let` re-evaluates its initializer
    // every time ConversationView reconstructs this leaf view (any unrelated
    // body re-evaluation — the very churn this view was pulled out to avoid,
    // see comment above), handing `.onReceive` a brand-new, not-yet-ticked
    // Timer.publish().autoconnect() each time. If reconstructions happen
    // faster than the 0.5s interval, the publisher never survives long enough
    // to fire and the typing-dot animation freezes. `@State`'s initial-value
    // expression runs once per view identity, preserving the same connected
    // publisher instance across re-renders.
    @State private var typingDotTimer = Timer.publish(every: 0.5, on: .main, in: .common).autoconnect()

    /// Couleur de contenu lisible sur la teinte glass. L'accent est déterministe
    /// par conversation et peut tomber sur une couleur claire (jaune/cyan/vert) —
    /// un contenu blanc y serait illisible (WCAG < 3:1). `Color.readableInk`
    /// choisit noir/blanc au point d'égalité de contraste WCAG (#5950 — l'ancien
    /// seuil arrondi `0.6` élisait l'encre blanche sur toute la plage 0,179 → 0,6,
    /// ex. `#46BDCA` : 1,98:1 en schéma clair, sous la barre AA). Offline : la
    /// teinte neutral500 est sombre, le blanc reste lisible.
    private var contentColor: Color {
        isOffline ? .white : Color(hex: accentColor).readableInk
    }

    /// Repos = cercle parfait ; contenu riche/hors-ligne/recherche = capsule
    /// ovale. Extrait en fonction pure testable (même pattern que
    /// `shouldShowAttachmentPreview` plus bas) car XCTest ne peut pas
    /// introspecter la `Shape` passée à un modificateur SwiftUI — seule la
    /// DÉCISION est vérifiable, pas le rendu.
    nonisolated static func isCompactShape(
        hasUnreadContent: Bool, isOffline: Bool, isSearchingQuotedMessage: Bool, showsLoadingNewer: Bool = false
    ) -> Bool {
        hasUnreadContent || isOffline || isSearchingQuotedMessage || showsLoadingNewer
    }

    /// Ce que la pastille montre, par ordre de force : la recherche d'une
    /// citation (rien n'est encore servi), la page plus récente en vol
    /// (#9304), l'aperçu des non-lus, le hors-ligne, le chevron.
    nonisolated enum PillContent: Equatable, Sendable {
        case searching, loadingNewer, unread, offline, rest
    }

    nonisolated static func pillContent(
        isSearchingQuotedMessage: Bool, showsLoadingNewer: Bool, hasUnreadContent: Bool, isOffline: Bool
    ) -> PillContent {
        if isSearchingQuotedMessage { return .searching }
        if showsLoadingNewer { return .loadingNewer }
        if hasUnreadContent { return .unread }
        if isOffline { return .offline }
        return .rest
    }

    /// Insensible pendant la seule recherche de citation : revenir au présent
    /// avant que la fenêtre arrive la ferait atterrir par-dessus. Pendant le
    /// chargement de la page plus récente, le retour au présent reste permis.
    nonisolated static func acceptsTaps(isSearchingQuotedMessage: Bool) -> Bool {
        !isSearchingQuotedMessage
    }

    /// Seuil du web (`THREAD_LOAD_SIGNAL_DELAY_MS`, #9302).
    nonisolated static let loadingNewerSignalDelay: Duration = .milliseconds(200)

    static var loadingNewerLabel: String {
        String(localized: "conversation.loading_newer", defaultValue: "Chargement…", bundle: .module)
    }

    public var body: some View {
        Group {
            if Self.isCompactShape(
                hasUnreadContent: hasUnreadContent, isOffline: isOffline,
                isSearchingQuotedMessage: isSearchingQuotedMessage, showsLoadingNewer: showsLoadingNewer
            ) {
                pill(shape: Capsule())
            } else {
                pill(shape: Circle())
            }
        }
        .accessibilityValue(showsLoadingNewer ? Self.loadingNewerLabel : "")
        .modifier(UnreadAudioPlayAccessibility(
            isOffered: hasUnreadContent && unreadAttachmentIsAudio, isPlaying: isAudioPlaying, onPlayAudio: onPlayAudio
        ))
        .task(id: isLoadingNewer) {
            guard isLoadingNewer else {
                showsLoadingNewer = false
                return
            }
            guard await cancellableSleep(for: Self.loadingNewerSignalDelay) else { return }
            showsLoadingNewer = true
        }
    }

    /// `Circle()` et `Capsule()` sont deux `Shape` distincts : `meeshyGlass(in:)`
    /// est générique sur `S: Shape`, donc `isCompact ? Circle() : Capsule()` ne
    /// compile pas (branches de types incompatibles). Le branchement vit donc
    /// au niveau de `body` (deux appels concrets à cette même fonction
    /// générique) plutôt qu'un ternaire ici — c'est un cross-fade à l'identité
    /// de vue au changement d'état, pas un morph de rayon animé (AnyShape
    /// exclu : plancher iOS 16 ; décision spec).
    private func pill<S: Shape>(shape: S) -> some View {
        Button {
            onScrollToBottom()
        } label: {
            Group {
                switch Self.pillContent(
                    isSearchingQuotedMessage: isSearchingQuotedMessage, showsLoadingNewer: showsLoadingNewer,
                    hasUnreadContent: hasUnreadContent, isOffline: isOffline
                ) {
                case .searching:
                    quotedMessageSearchContent
                case .loadingNewer:
                    loadingNewerContent
                case .unread:
                    unreadPreviewContent
                case .offline:
                    HStack(spacing: MeeshySpacing.sm) {
                        Image(systemName: "wifi.slash")
                            .meeshyScaledFont(MeeshyIconSize.xs, weight: .bold)
                        Text(String(localized: "conversation.offline", defaultValue: "Hors ligne", bundle: .module))
                            .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                    }
                    .foregroundStyle(contentColor)
                    .padding(.horizontal, MeeshySpacing.lg)
                    .padding(.vertical, MeeshySpacing.smPlus)
                case .rest:
                    // Chevron-only pill au repos : frame CARRÉE explicite avant
                    // .meeshyGlass(in: Circle()) — sans elle le disque peint
                    // (inscrit dans les bounds ~37×32 laissées par padding(12))
                    // est plus étroit que le glyphe et déborde horizontalement.
                    // 44×44 atteint au passage la cible tactile HIG.
                    Image(systemName: "chevron.down")
                        .font(.system(size: MeeshyIconSize.xs, weight: .bold))
                        .foregroundStyle(contentColor)
                        .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                }
            }
            // Verre du kit (Liquid Glass iOS 26, repli dessiné avant). Teinte accent
            // FORTE pour préserver le contraste du contenu blanc (badge non-lus,
            // aperçu pièce jointe) — toutes les infos restent visibles.
            .meeshyGlass(
                in: shape,
                tone: .theme,
                tint: isOffline ? MeeshyColors.neutral500.opacity(0.9) : Color(hex: accentColor).opacity(0.85),
                isInteractive: true
            )
        }
        .buttonStyle(MeeshyGlassPressStyle())
        .allowsHitTesting(Self.acceptsTaps(isSearchingQuotedMessage: isSearchingQuotedMessage))
    }

    // MARK: - Newer Page Loading Indicator (#9304)

    private var loadingNewerContent: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Text(Self.loadingNewerLabel)
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                .lineLimit(1)
            pulsingDots
        }
        .foregroundStyle(contentColor)
        .padding(.horizontal, MeeshySpacing.mdPlus)
        .padding(.vertical, MeeshySpacing.smPlus)
        .frame(maxWidth: 180)
    }

    // MARK: - Quoted Message Search Indicator

    /// Trois points pulsés — partagés par la recherche de citation et le
    /// chargement de la page plus récente. Ce sont ceux du kit
    /// (`MeeshyTypingDots`, une seule implémentation), qui lisent les deux
    /// interrupteurs de mouvement réduit.
    private var pulsingDots: some View {
        MeeshyTypingDots(color: contentColor)
    }

    private var quotedMessageSearchContent: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: MeeshyIconSize.sm, weight: .bold))
                .scaleEffect(searchPulse ? 1.15 : 0.85)
                .opacity(searchPulse ? 1.0 : 0.6)

            Text(String(localized: "conversation.searching", defaultValue: "Recherche…", bundle: .module))
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                .lineLimit(1)

            Spacer(minLength: 0)

            pulsingDots
        }
        .foregroundStyle(contentColor)
        .padding(.horizontal, MeeshySpacing.mdPlus)
        .padding(.vertical, MeeshySpacing.smPlus)
        .frame(maxWidth: 180)
        .onAppear { searchPulse = !reduceMotion }
        .onDisappear { withTransaction(Transaction(animation: nil)) { searchPulse = false } }
        .animation(MeeshyMotion.loopAnimation(.pulse, isRunning: searchPulse, reduce: reduceMotion), value: searchPulse)
    }
    
    /// Whether the last unread message carries a renderable attachment preview
    /// (audio control, image/video thumbnail, a type glyph, or a call notice).
    private var hasAttachmentPreview: Bool {
        Self.hasAttachmentPreview(
            unreadAttachmentIsAudio: unreadAttachmentIsAudio,
            unreadAttachmentThumbHash: unreadAttachmentThumbHash,
            unreadAttachmentThumbnailUrl: unreadAttachmentThumbnailUrl,
            unreadAttachmentFullUrl: unreadAttachmentFullUrl,
            unreadAttachmentSymbol: unreadAttachmentSymbol,
            unreadCallSymbol: unreadCallSymbol
        )
    }

    /// Extracted `nonisolated static` so it's unit-testable without a full view
    /// instance — same pattern as `shouldShowAttachmentPreview` below.
    nonisolated static func hasAttachmentPreview(
        unreadAttachmentIsAudio: Bool,
        unreadAttachmentThumbHash: String?,
        unreadAttachmentThumbnailUrl: String?,
        unreadAttachmentFullUrl: String?,
        unreadAttachmentSymbol: String?,
        unreadCallSymbol: String?
    ) -> Bool {
        unreadAttachmentIsAudio
            || unreadAttachmentThumbHash != nil
            || unreadAttachmentThumbnailUrl != nil
            || unreadAttachmentFullUrl != nil
            || unreadAttachmentSymbol != nil
            || unreadCallSymbol != nil
    }

    /// Whether the rich attachment preview should appear on the scroll-to-bottom
    /// pill. Gated on `unreadCount > 0` exactly like the text preview line: the
    /// attachment inputs come from `lastUnreadMessage`, which is only cleared on
    /// an explicit tap — so once the conversation is read (count 0) a mere typing
    /// indicator would otherwise keep surfacing the already-read last message's
    /// attachment preview (stale, inaccurate).
    nonisolated static func shouldShowAttachmentPreview(unreadCount: Int, hasAttachmentPreview: Bool) -> Bool {
        unreadCount > 0 && hasAttachmentPreview
    }

    /// Jusqu'à 5 messages accumulés pendant que le lecteur est remonté dans
    /// l'historique, la pastille se contente de l'aperçu (nom + dernier
    /// message) — le format condensé « N nouveaux messages » n'apparaît
    /// qu'au-delà (#3921).
    nonisolated static func shouldShowCountHeadline(unreadCount: Int) -> Bool {
        unreadCount > 5
    }

    /// Compose l'aperçu texte du dernier message non lu, préfixé par le nom
    /// de son expéditeur quand fourni (« Maiza Biyoko : Bonjour à tous ») —
    /// `nil` quand il n'y a ni contenu ni nom à montrer (#3921).
    nonisolated static func lastMessageLineText(senderName: String?, content: String?) -> String? {
        guard let content, !content.isEmpty else { return nil }
        guard let senderName, !senderName.isEmpty else { return content }
        return "\(senderName) : \(content)"
    }

    /// Unified rich preview used for BOTH single and multiple unreads. Shows
    /// the count headline when more than one message is pending, followed by a
    /// preview of the LAST received message — its text, or for media its type
    /// label plus formatted detail (size / duration). Mirrors the product
    /// requirement: "le nombre de messages ET à la suite le dernier message".
    private var unreadPreviewContent: some View {
        HStack(spacing: MeeshySpacing.smPlus) {
            // Left: rich attachment preview (audio play / image|video thumbnail
            // / type glyph) of the last unread message.
            if Self.shouldShowAttachmentPreview(unreadCount: unreadCount, hasAttachmentPreview: hasAttachmentPreview) {
                unreadAttachmentColumn
            }

            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                // Typing indicator (top priority — someone is composing now).
                if hasTypingIndicator {
                    // Les visages des frappeurs, points animés PAR-DESSUS, sur
                    // LEUR propre ligne — et non dans le slot de gauche : celui-ci
                    // appartient à l'aperçu du dernier message (miniature
                    // image/vidéo, bouton audio, glyphe de type, notice d'appel).
                    // Y loger les visages faisait disparaître la miniature pendant
                    // toute la durée d'une frappe, alors que les deux
                    // informations sont vraies en même temps.
                    //
                    // **Les visages et les points, PAS le nom**.
                    // Le nom y était redondant à deux
                    // titres : la pile porte déjà la photo — ou les initiales —
                    // de celui qui écrit, et le libellé d'accessibilité du
                    // bouton entier annonce déjà « <nom>, Défiler vers le bas ».
                    // Il volait en prime la largeur de la capsule à l'aperçu du
                    // dernier message, qui vit sur la même ligne.
                    //
                    // `typingLabel(for:)` reste : c'est VoiceOver qui le
                    // consomme. Une même chaîne ne sert pas l'œil et le lecteur
                    // d'écran quand les deux n'ont pas besoin de la même chose.
                    // **Les points SUIVENT le visage, sans cadre** (#5987).
                    //
                    // Ils étaient posés PAR-DESSUS la pile, dans une pastille
                    // sombre — un cadre dans un cadre, qui masquait la photo
                    // même qu'il annonce. Cette pastille n'était pas
                    // décorative : elle gardait des points BLANCS lisibles sur
                    // une photo quelconque. Les sortir retire cette raison, et
                    // les points prennent donc `contentColor` — l'encre que la
                    // capsule élit déjà pour tout son contenu (#5950). Blancs,
                    // ils disparaîtraient sur un accent clair.
                    HStack(spacing: MeeshySpacing.xsPlus) {
                        typingAvatarStack
                        typingDotsView
                    }
                }

                // Count headline — only past the 5-message threshold (#3921).
                if Self.shouldShowCountHeadline(unreadCount: unreadCount) {
                    Text(String(localized: "conversation.unread_messages", defaultValue: "\(unreadCount) messages", bundle: .module))
                        .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .heavy))
                        .lineLimit(1)
                }

                // Last received message preview (skipped when only typing).
                if unreadCount > 0 {
                    lastMessageLine
                }
            }

            // **Le ressort ne pousse que s'il y a quelque chose à pousser**
            // (#5963). Il étalait la capsule à sa largeur maximale même quand
            // elle ne portait plus que les visages et les points : une pastille
            // large et vide, avec le chevron seul à trois cents points de son
            // contenu. Sans lui, la rangée ÉPOUSE ce qu'elle montre — une
            // annonce de frappe est compacte, un aperçu de message reste large.
            if unreadCount > 0 {
                Spacer(minLength: 0)
            }

            // Right: chevron / offline glyph.
            if isOffline {
                Image(systemName: "wifi.slash")
                    .font(.system(size: MeeshyIconSize.xxs, weight: .bold))
            } else {
                Image(systemName: "chevron.down")
                    .font(.system(size: MeeshyIconSize.xxs, weight: .bold))
            }
        }
        .foregroundStyle(contentColor)
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.sm)
        // **Une BORNE, pas une largeur** (#5963). `maxWidth` s'ÉTEND à ce que
        // le parent offre : posée sans condition, elle donnait 260 pt à une
        // rangée qui ne porte que des visages et des points, et la capsule
        // s'affichait large et creuse. Elle ne borne donc que ce qui peut
        // vraiment déborder — l'aperçu du dernier message ; sans aperçu, la
        // rangée épouse son contenu.
        .frame(maxWidth: unreadCount > 0 ? 260 : nil)
    }

    /// Single-line preview of the last received message: its text when present,
    /// otherwise the attachment type label with its formatted media detail
    /// (e.g. "Audio · 0:34 · 410 KB", "Photo · 1280×720 · 2.3 MB").
    @ViewBuilder
    private var lastMessageLine: some View {
        if let text = Self.lastMessageLineText(senderName: lastUnreadMessageSenderName, content: lastUnreadMessageContent) {
            Text(text)
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .regular))
                .lineLimit(1)
                .opacity(0.95)
        } else if let label = unreadAttachmentTypeLabel {
            HStack(spacing: MeeshySpacing.xs) {
                if let symbol = unreadAttachmentSymbol {
                    Image(meeshySymbol: symbol)
                        .meeshyScaledFont(MeeshyIconSize.xxs, weight: .semibold)
                }
                Text(label)
                    .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .regular))
                    .lineLimit(1)
                    .opacity(0.95)
            }
        }
    }

    /// **La miniature ET son détail, l'un sous l'autre** (#5987).
    ///
    /// Le détail suivait le libellé sur la ligne de texte — « Photo · 1280×720
    /// · 2,3 Mo » — et lui volait sa largeur, alors que cette ligne la partage
    /// déjà avec l'aperçu du dernier message. Sous la miniature, il occupe une
    /// place que rien d'autre ne réclame, et il décrit ce qu'il touche.
    @ViewBuilder
    private var unreadAttachmentColumn: some View {
        VStack(spacing: MeeshySpacing.xxs) {
            unreadAttachmentPreview
            // Un VOCAL porte son détail SUR son bouton de lecture (règle 9,
            // #25407) ; une vignette, qui n'est pas un contrôle, le garde dessous.
            if !unreadAttachmentIsAudio, let detail = unreadAttachmentDetail, !detail.isEmpty {
                Text(detail)
                    .meeshyScaledFont(MeeshyFont.microSize, weight: .regular)
                    .lineLimit(1)
                    .opacity(0.85)
            }
        }
    }

    @ViewBuilder
    private var unreadAttachmentPreview: some View {
        if unreadAttachmentIsAudio {
            // Le contrôle média du kit (#25407) : ▶ / ⏸ et « 0:34 · 410 Ko »
            // sur le même bouton. Le geste prioritaire le sert à l'intérieur
            // de la pastille, qui est elle-même un bouton.
            MeeshyMediaTransferControl(
                state: .ready,
                isPlayable: true,
                isPlaying: isAudioPlaying,
                caption: unreadAttachmentDetail,
                size: .s32,
                tone: .deep,
                onPlay: onPlayAudio
            )
            .highPriorityGesture(
                TapGesture().onEnded {
                    onPlayAudio()
                }
            )
        } else if unreadAttachmentThumbHash != nil || unreadAttachmentThumbnailUrl != nil || unreadAttachmentFullUrl != nil {
            ProgressiveCachedImage(
                thumbHash: unreadAttachmentThumbHash,
                thumbnailUrl: unreadAttachmentThumbnailUrl,
                fullUrl: unreadAttachmentFullUrl ?? unreadAttachmentThumbnailUrl
            ) {
                RoundedRectangle(cornerRadius: MeeshyRadius.xs)
                    .fill(Color.white.opacity(0.2))
                    .frame(width: MeeshyControlSize.regular, height: MeeshyControlSize.regular)
                    .overlay(
                        Image(systemName: unreadAttachmentTypeLabel == "Video" ? "video.fill" : "photo.fill")
                            .font(.system(size: MeeshyIconSize.sm))
                            .foregroundStyle(Color.white.opacity(0.6))
                    )
            }
            .aspectRatio(contentMode: .fill)
            .frame(width: MeeshyControlSize.regular, height: MeeshyControlSize.regular)
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.xs))
        } else if let symbol = unreadAttachmentSymbol {
            // Media without a thumbnail (file, location, thumbnail-less video):
            // render the type glyph so the preview still reads as media.
            Image(systemName: symbol)
                .font(.system(size: MeeshyIconSize.sm, weight: .semibold))
                .foregroundStyle(Color.white)
                .frame(width: MeeshyControlSize.regular, height: MeeshyControlSize.regular)
                .background(RoundedRectangle(cornerRadius: MeeshyRadius.xs).fill(Color.white.opacity(0.2)))
        } else if let callSymbol = unreadCallSymbol {
            // Notice d'appel (en cours/manqué/rejeté/annulé/échoué) : même
            // gabarit que le glyphe générique ci-dessus, mais teinté par
            // `unreadCallTint` (hex fourni app-side) plutôt que du blanc fixe —
            // `nil` (ex. appel en cours, pastille déjà teintée accent) retombe
            // sur `contentColor` pour rester lisible.
            Image(systemName: callSymbol)
                .font(.system(size: MeeshyIconSize.sm, weight: .semibold))
                .foregroundColor(unreadCallTint.map { Color(hex: $0) } ?? contentColor)
                .frame(width: MeeshyControlSize.regular, height: MeeshyControlSize.regular)
                .background(RoundedRectangle(cornerRadius: MeeshyRadius.xs).fill(Color.white.opacity(0.2)))
        } else {
            EmptyView()
        }
    }
    
    /// Les visages de ceux qui écrivent, avec les trois points animés
    /// PAR-DESSUS.
    ///
    /// Les avatars se chevauchent (décalage 14 pt pour un cercle de 28) comme
    /// une pile de participants, le plus récent derrière — l'ordre du roster est
    /// celui de première apparition, donc le premier frappeur reste en tête et
    /// la pile ne se réordonne pas à chaque frappe. Les points sont posés en
    /// `overlay` centré sur la pile entière, sur une pastille sombre translucide
    /// qui les garde lisibles quelle que soit la photo dessous.
    /// La pile vit sur la LIGNE de frappe, à côté d'un libellé de 11 pt — d'où
    /// des visages de 22 pt plutôt que la pastille de 36 pt du slot d'aperçu.
    private static let typingFaceSize: CGFloat = 22
    private static let typingFaceOverlap: CGFloat = 11

    /// Largeur de la pile : un visage, plus le débord de chaque suivant.
    private var typingStackWidth: CGFloat {
        let extra = CGFloat(max(0, typingFaces.count - 1)) * Self.typingFaceOverlap
        return Self.typingFaceSize + extra
    }

    /// Un visage de la pile : l'avatar nu, ni présence ni contour équipé — les points disent déjà que la
    /// personne est là (#24679). Extrait de `typingAvatarStack` : inline, la chaîne
    /// ZStack → ForEach → overlay → frame → overlay dépassait le budget de
    /// type-check de Swift (« unable to type-check this expression in
    /// reasonable time »).
    private func typingFace(_ face: TypingParticipant, at index: Int) -> some View {
        let offsetX = CGFloat(index) * Self.typingFaceOverlap
        return MeeshyAvatar(
            name: face.displayName,
            context: .custom(Self.typingFaceSize),
            accentColor: accentColor,
            avatarURL: face.avatarURL
        )
        .avatarCutout(Color(hex: accentColor), width: MeeshyBorder.emphasis)
        .offset(x: offsetX)
    }

    /// Les visages de ceux qui écrivent, avec les trois points animés
    /// PAR-DESSUS.
    ///
    /// Les avatars se chevauchent comme une pile de participants ; l'ordre du
    /// roster étant celui de première apparition, la pile ne se réordonne pas à
    /// chaque frappe.
    private var typingAvatarStack: some View {
        ZStack(alignment: .leading) {
            ForEach(Array(typingFaces.enumerated()), id: \.element.id) { index, face in
                typingFace(face, at: index)
            }
        }
        .frame(width: typingStackWidth, height: Self.typingFaceSize, alignment: .leading)
        .accessibilityHidden(true)
    }

    private var typingDotsView: some View {
        HStack(spacing: MeeshySpacing.xxs) {
            ForEach(0..<3, id: \.self) { i in
                Circle()
                    .fill(contentColor)
                    .frame(width: 5, height: 5)
                    .offset(y: !reduceMotion && typingDotPhase == i ? -3 : 0)
                    .animation(MeeshyMotion.animation(.morph, reduce: reduceMotion), value: typingDotPhase)
            }
        }
        // L'abonnement vit sur la VUE DES POINTS, pas sur le bouton entier :
        // attaché au bouton, l'`autoconnect` réveillait le main thread 2×/s
        // tant que la pill « retour au bas » était montée (tout le temps qu'un
        // lecteur remonte l'historique), pour un garde qui jetait le tick sans
        // frappe en cours (audit chauffe 2026-08-26 — même forme que le
        // `dotTimer` de SyncPill). Ici, pas de frappe ⇒ pas de vue ⇒ pas de
        // timer ; et la réapparition repart d'un publisher NEUF plutôt que de
        // parier sur la reconnexion d'un `autoconnect` déjà annulé.
        .onReceive(typingDotTimer) { _ in
            typingDotPhase = (typingDotPhase + 1) % 3
        }
        .onAppear {
            typingDotTimer = Timer.publish(every: 0.5, on: .main, in: .common).autoconnect()
        }
    }
}

/// Le disque lecture / pause d'un vocal non lu vit DANS le bouton de la
/// pastille : son toucher est un geste prioritaire, que le lecteur d'écran, le
/// clavier et le Contrôle de sélection ne voient pas. La pastille l'offre donc
/// en action nommée (#21526).
private struct UnreadAudioPlayAccessibility: ViewModifier {
    let isOffered: Bool
    let isPlaying: Bool
    let onPlayAudio: () -> Void

    func body(content: Content) -> some View {
        if isOffered {
            content.accessibilityAction(named: Text(isPlaying
                ? String(localized: "media.audio.pause", defaultValue: "Mettre l'audio en pause", bundle: .module)
                : String(localized: "media.audio.play", defaultValue: "Lire l'audio", bundle: .module)
            )) { onPlayAudio() }
        } else {
            content
        }
    }
}
