import SwiftUI
import MeeshySDK
import MeeshyUI

/// Hôte de la Rivière pour UNE conversation (chantier Rivière iOS, lot 1 —
/// 2026-08-21) : le point d'entrée que R-133 n'avait pas livré. Il possède la
/// navigation (`RiverNavigationController`), recalcule la géométrie quand les
/// messages « voix » changent (empreinte), et rend `RiverStreamHost` — la
/// peau ne connaît ni le VM ni le Prisme : le texte résolu lui est INJECTÉ.
struct RiverConversationHost: View {
    let messages: [MeeshyMessage]
    let viewerId: String
    /// Texte PRISME du message (traduction préférée ou original) — résolu par
    /// l'appelant (`ConversationViewModel.preferredTranslation(for:)`).
    let text: (MeeshyMessage) -> String
    /// La langue de ce texte et son origine, pour la voix de lecture (#26430).
    let version: (MeeshyMessage) -> SpokenVersion
    /// Bande haute réservée à l'en-tête FLOTTANT du fil (îlot + barre de
    /// boutons). Sans elle, la bande de couloirs se posait sous l'îlot
    /// dynamique et derrière le bouton « Retour » — l'appelant est le seul à
    /// connaître la hauteur de son propre en-tête, c'est donc lui qui la dit.
    var topInset: CGFloat = 0
    /// Bande basse réservée au composeur (R-7) — l'appelant la mesure déjà
    /// pour le fil (`MessageListView.bottomInset`), il la dit ici aussi.
    var bottomInset: CGFloat = 0
    /// L2b/2b-7 — les voix qui ÉCRIVENT, DITES par l'appelant
    /// (`ConversationViewModel.typingParticipants.displayNames`). Relayé tel quel au lecteur :
    /// cet hôte ne le regarde pas, et il n'entre JAMAIS dans
    /// `RiverConversationMapping` — la frappe décore la peau, elle ne compose
    /// aucun couloir.
    var typingParticipants: [TypingParticipant] = []
    /// R-5 — résolveurs d'identité vivante et ouvertures, DITS par l'appelant
    /// (qui possède `PresenceManager`, `StoryViewModel`, le routeur).
    var presence: (MeeshyMessage) -> PresenceState? = { _ in nil }
    /// #10956 — l'auteur a l'écran de cette conversation ouvert : le point « ici ».
    var here: (MeeshyMessage) -> ConversationHere = { _ in .absent }
    var storyRing: (MeeshyMessage) -> StoryRingState = { _ in .none }
    var onOpenProfile: ((ProfileSheetUser) -> Void)? = nil
    var onViewStory: ((String) -> Void)? = nil
    /// « Ouvrir dans le fil » et l'appui long (#11224), DITS par l'appelant
    /// qui possède le contrôleur de mode et LE menu du message. L'appui long
    /// remet la bulle pressée et son cadre de fenêtre (#12630).
    var onOpenInThread: ((String) -> Void)? = nil
    var onLongPress: ((RiverPressedCell) -> Void)? = nil
    /// #7452 — la consommation d'une vue unique, relayée jusqu'à la bulle.
    var onConsumeViewOnce: ((String, @escaping (Bool) -> Void) -> Void)? = nil
    var onMediaTap: ((MessageAttachment) -> Void)? = nil
    /// #8283 après #8320 — la lecture SUR PLACE d'un vocal cité, DITE par
    /// l'appelant (`ConversationViewModel.toggleQuotedAudio`, le lecteur
    /// PARTAGÉ du Fil). `false` ⇒ rien à jouer, la citation retombe sur son saut.
    var onPlayQuotedAudio: ((ReplyReference) -> Bool)? = nil
    /// #3901 — appelé quand le curseur ATTEINT le présent (rang de la bulle
    /// la plus récente, `RiverConversationMapping.isAtPresent`) : c'est ici,
    /// et seulement ici, que l'appelant sait qu'il peut faire avancer le
    /// curseur de lecture serveur (`ConversationViewModel
    /// .markCaughtUpFromSummaryOrRiver`) — la Rivière ne rend jamais bulle
    /// par bulle (`MessageListViewController.rendersThread`), donc
    /// n'alimente aucun `seenIds` pour le chemin de rattrapage habituel.
    var onReachPresent: (() -> Void)? = nil

    @StateObject private var navigation: RiverNavigationController
    /// Échelle du plan, POSÉE par le pince.
    /// Ce n'est pas un `scaleEffect` : c'est la LARGEUR DE COULOIR qui varie
    /// (`RiverMetrics.Lane.width*`, paramètre que §7ter accorde
    /// explicitement à la peau). Le texte garde donc sa taille et sa
    /// lisibilité — zoomer élargit les couloirs, il ne grossit pas l'image —
    /// et les cadres mesurés dont dépendent le canvas et la ligne de lecture
    /// restent justes, ce qu'un `scaleEffect` aurait faussé.
    @State private var laneWidth: CGFloat = RiverMetrics.Lane.widthReference
    /// Largeur au moment où les doigts se sont posés — le pince est RELATIF
    /// à elle, sinon chaque geste repartirait de la largeur de référence.
    @State private var laneWidthAtPinchStart: CGFloat = RiverMetrics.Lane.widthReference
    @GestureState private var isPinching = false
    @State private var geometry: RiverLaneResolver.RiverGeometry
    @State private var fingerprint: RiverConversationMapping.Fingerprint
    /// Incrémenté quand le pane doit RE-CADRER le curseur : première
    /// géométrie peuplée, ou rangs préfixés (le curseur a changé de rang pour
    /// le MÊME message). Jamais pour un message qui s'ajoute en bout — un
    /// lecteur remonté dans l'histoire n'est pas ramené au présent.
    @State private var landingToken = 0

    init(
        messages: [MeeshyMessage],
        viewerId: String,
        topInset: CGFloat = 0,
        bottomInset: CGFloat = 0,
        typingParticipants: [TypingParticipant] = [],
        presence: @escaping (MeeshyMessage) -> PresenceState? = { _ in nil },
        here: @escaping (MeeshyMessage) -> ConversationHere = { _ in .absent },
        storyRing: @escaping (MeeshyMessage) -> StoryRingState = { _ in .none },
        onOpenProfile: ((ProfileSheetUser) -> Void)? = nil,
        onViewStory: ((String) -> Void)? = nil,
        onOpenInThread: ((String) -> Void)? = nil,
        onLongPress: ((RiverPressedCell) -> Void)? = nil,
        onConsumeViewOnce: ((String, @escaping (Bool) -> Void) -> Void)? = nil,
        onMediaTap: ((MessageAttachment) -> Void)? = nil,
        onPlayQuotedAudio: ((ReplyReference) -> Bool)? = nil,
        onReachPresent: (() -> Void)? = nil,
        version: @escaping (MeeshyMessage) -> SpokenVersion = { _ in SpokenVersion() },
        text: @escaping (MeeshyMessage) -> String
    ) {
        self.messages = messages
        self.viewerId = viewerId
        self.topInset = topInset
        self.bottomInset = bottomInset
        self.typingParticipants = typingParticipants
        self.presence = presence
        self.here = here
        self.storyRing = storyRing
        self.onOpenProfile = onOpenProfile
        self.onViewStory = onViewStory
        self.onOpenInThread = onOpenInThread
        self.onLongPress = onLongPress
        self.onConsumeViewOnce = onConsumeViewOnce
        self.onMediaTap = onMediaTap
        self.onPlayQuotedAudio = onPlayQuotedAudio
        self.onReachPresent = onReachPresent
        self.text = text
        self.version = version
        let geometry = RiverConversationMapping.resolveGeometry(messages: messages, viewerId: viewerId)
        _geometry = State(initialValue: geometry)
        _fingerprint = State(initialValue: RiverConversationMapping.fingerprint(messages: messages))
        _navigation = StateObject(wrappedValue: RiverNavigationController(
            geometry: geometry,
            initialCursor: RiverConversationMapping.initialCursor(geometry: geometry)
        ))
    }

    /// Le rendu mémoïsé (#3946) — voir `RiverRenderingMemo`.
    @State private var memo = RiverRenderingMemo()
    /// #9617 — ce que la Rivière montre à l'instant d'une capture : ses
    /// messages, et les cadres que ses bulles mesurent déjà.
    @State private var captureSurface = MeasuredCaptureSurface()

    /// Ce qui change ce qu'une capture déclarerait : les messages, et les vues
    /// uniques texte révélées sur place.
    private var captureSignature: [String] {
        messages.map { $0.isViewOnceRevealed ? $0.id + "*" : $0.id }
    }

    /// #8283 — la zone média d'une citation fait ce qu'elle fait en Script :
    /// le geste, la pièce et son verrou sont ceux du Fil
    /// (`QuotedMediaOpening.gesture`). Un vocal se JOUE sur place (#8320), une
    /// image ou une vidéo s'ouvre par le toucher d'un média (`onMediaTap`).
    /// `false` ⇒ rien d'honnête à jouer ni à ouvrir (média protégé, document,
    /// pièce introuvable), et la citation retombe sur son saut.
    private var openQuotedMedia: ((ReplyReference) -> Bool)? {
        let onMediaTap = onMediaTap
        let onPlayQuotedAudio = onPlayQuotedAudio
        guard onMediaTap != nil || onPlayQuotedAudio != nil else { return nil }
        let messages = messages
        return { reference in
            let quoted = messages.first { $0.id == reference.messageId }
            switch QuotedMediaOpening.gesture(for: reference, quoted: quoted) {
            case .playInPlace:
                return onPlayQuotedAudio?(reference) ?? false
            case .open(let attachment):
                guard let onMediaTap else { return false }
                onMediaTap(attachment)
                return true
            case .followQuote:
                return false
            }
        }
    }

    /// `RiverConversationMapping.contents` construit un dictionnaire de TOUS
    /// les messages puis, par bulle, résout nom d'affichage, heure, texte,
    /// aperçu de réponse, avis système et `ProfileSheetUser` ; la peau
    /// indexait ensuite le tout par rang et par message. C'était rejoué à
    /// chaque passe de `body` (#3946).
    ///
    /// La clé coûte un balayage de closures BON MARCHÉ ; la construction — et
    /// les index que la peau lit (`RiverRendering`) — n'a plus lieu que
    /// lorsqu'une de ses entrées a réellement changé. Ce que la clé doit
    /// couvrir est dit une seule fois, sur `RiverConversationMapping.ContentsKey`.
    private var rendering: RiverRendering {
        let key = RiverConversationMapping.contentsKey(
            geometry: geometry,
            messages: messages,
            viewerId: viewerId,
            text: text,
            presence: presence,
            here: here,
            storyRing: storyRing
        )
        return memo.rendering(for: key, geometry: geometry) {
            RiverConversationMapping.contents(
                geometry: geometry,
                messages: messages,
                viewerId: viewerId,
                text: text,
                version: version,
                time: { TimeStringCache.shared.format($0) },
                presence: presence,
                here: here,
                storyRing: storyRing
            )
        }
    }

    /// **Le pane reçoit une taille MESURÉE, pas une taille négociée.**
    ///
    /// La Rivière est LARGE par nature (jusqu'à sept couloirs de 300 pt) et un
    /// `ScrollView` rend la taille IDÉALE de son contenu quand on ne lui
    /// propose rien de ferme. Deux conséquences mesurées au simulateur :
    /// l'écran hôte s'élargissait à ~2100 pt et CENTRAIT ses voisins dessus
    /// (bouton « Retour » à x = −683, hors écran, malgré son `zIndex(100)`) ;
    /// et le `ScrollView`, aussi grand que son contenu, n'avait plus RIEN à
    /// faire défiler — le pan horizontal ne déplaçait pas un pixel (retour
    /// produit 2026-08-21 : « aucune possibilité de naviguer librement
    /// horizontalement »).
    ///
    /// `frame(maxWidth: .infinity)` ne suffit pas : une taille MAXIMALE reste
    /// négociable. `GeometryReader` donne la taille RÉELLE du pane, et un
    /// `frame(width:height:)` FIXE ne se négocie pas.
    ///
    /// **Le retrait de l'en-tête n'est PLUS une marge extérieure**
    /// (2026-08-22). Posé en `padding`, il rétrécissait le pane et le
    /// `.background` peignait alors une DALLE PLATE derrière l'en-tête : le
    /// fond vivant de la conversation disparaissait et rien ne passait jamais
    /// dessous. Il descend dans le lecteur (`RiverStreamHost.headerInset`,
    /// consommé par son `safeAreaInset`) : le pane couvre tout l'écran — donc
    /// le fil rendu dessous reste caché, contrainte tenue — et les bulles
    /// DÉFILENT derrière un en-tête qui, lui, est déjà de verre.
    var body: some View {
        GeometryReader { proxy in
            RiverStreamHost(
                geometry: geometry,
                rendering: rendering,
                laneWidth: laneWidth,
                paneHeight: proxy.size.height,
                paneWidth: proxy.size.width,
                headerInset: topInset,
                bottomInset: bottomInset,
                typingParticipants: typingParticipants,
                landingToken: landingToken,
                onOpenProfile: onOpenProfile,
                onViewStory: onViewStory,
                onOpenInThread: onOpenInThread,
                onLongPress: onLongPress,
                onConsumeViewOnce: onConsumeViewOnce,
                onOpenQuotedMedia: openQuotedMedia,
                onMediaTap: onMediaTap,
                captureSurface: captureSurface,
                navigation: navigation
            )
            .frame(width: proxy.size.width, height: proxy.size.height)
        }
        .simultaneousGesture(pinch)
        // Le fond couvre TOUT le pane, bande réservée comprise : sans lui, le
        // fil (rendu sous cet hôte dans le même `ZStack`) transparaissait
        // entre les couloirs.
        .background(ThemeManager.shared.backgroundPrimary)
        // Le pane possède sa surface : sans forme de contenu explicite, les
        // zones vides entre les couloirs laissaient passer les touches
        // jusqu'au fil rendu DESSOUS.
        .contentShape(Rectangle())
        .adaptiveOnChange(of: RiverConversationMapping.fingerprint(messages: messages)) { _, next in
                guard next != fingerprint else { return }
                fingerprint = next
                let resolved = RiverConversationMapping.resolveGeometry(messages: messages, viewerId: viewerId)
                // Le fil s'ouvre souvent AVANT ses messages (cache puis
                // réseau) : la Rivière naît alors sur une géométrie VIDE, et
                // son curseur d'init vaut (0, 0). La PREMIÈRE géométrie
                // peuplée est le vrai moment d'ouverture — le curseur se pose
                // au présent, comme si le fil avait été là dès le départ
                // (mesuré au simulateur le 2026-08-22 : sans cela, la Rivière
                // restait en haut de l'histoire, rang 0). Ensuite, le curseur
                // survit aux arrivées de messages, jamais recalé.
                //
                // Et quand le réseau PRÉFIXE l'histoire (le cache donnait 20
                // messages, le réseau en rend 200 plus anciens), chaque rang
                // glisse : le curseur reste sur son MESSAGE, pas sur son
                // ancien numéro, et le pane le recadre.
                let wasEmpty = geometry.rankCount == 0
                let previousCursor = navigation.cursor
                let cursorMessageId = geometry.bubbles.first { $0.rank == previousCursor.rank }?.messageId
                geometry = resolved
                navigation.updateGeometry(resolved)
                if wasEmpty {
                    navigation.moveTo(RiverConversationMapping.initialCursor(geometry: resolved))
                    landingToken += 1
                } else if let cursorMessageId,
                          let remapped = RiverConversationMapping.cursor(forMessageId: cursorMessageId, geometry: resolved),
                          remapped != previousCursor {
                    navigation.moveTo(remapped)
                    landingToken += 1
                }
            }
        // #3901 — le SEUL site qui sait, à l'instant où ça se produit, que le
        // curseur vient d'ATTEINDRE le présent (`isAtPresent`) : un pas
        // (`RiverNavigationController.step`), un atterrissage (`moveTo`, tap
        // sur une bulle) ou le recadrage ci-dessus peuvent tous y mener.
        // `initial: false` (par défaut) délibérément : la Rivière atterrit
        // déjà au présent à l'ouverture (`initialCursor`), et déclarer un
        // rattrapage sur ce seul atterrissage, avant toute lecture réelle,
        // reproduirait le sur-déclarement que ce correctif évite ailleurs —
        // un survol d'un instant qui repart aussitôt ne prouve rien.
        .adaptiveOnChange(of: navigation.cursor) { _, newCursor in
            guard RiverConversationMapping.isAtPresent(cursor: newCursor, geometry: geometry) else { return }
            onReachPresent?()
        }
        .adaptiveOnChange(of: captureSignature) { _, _ in captureSurface.update(messages: messages) }
        .onAppear {
            captureSurface.update(messages: messages)
            ContentCaptureReporter.shared.register(captureSurface)
        }
        .onDisappear { ContentCaptureReporter.shared.unregister(captureSurface) }
    }


    // MARK: - Le pince — zoomer, c'est élargir les couloirs

    /// « Le zoom et dézoom en pinch out/in doit être possible ».
    ///
    /// `simultaneousGesture` : le pince ne dispute JAMAIS le pan natif du
    /// `ScrollView` — les deux axes restent parcourables pendant et après le
    /// geste. La largeur est bornée par les tokens
    /// (`RiverMetrics.Lane.widthMin`/`widthMax`) : en deçà du plancher, une
    /// bulle devrait tronquer son texte pour tenir, ce que §7ter interdit.
    private var pinch: some Gesture {
        MagnificationGesture()
            .updating($isPinching) { _, state, _ in state = true }
            .onChanged { scale in
                laneWidth = min(
                    max(laneWidthAtPinchStart * scale, RiverMetrics.Lane.widthMin),
                    RiverMetrics.Lane.widthMax
                )
            }
            .onEnded { _ in
                // La largeur atteinte devient l'origine du geste SUIVANT :
                // sans cela, chaque pince repartirait de la référence et le
                // plan sauterait au premier contact.
                laneWidthAtPinchStart = laneWidth
            }
    }
}
