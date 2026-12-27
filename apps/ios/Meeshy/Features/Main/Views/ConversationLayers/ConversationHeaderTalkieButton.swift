import SwiftUI
import MeeshySDK
import MeeshyUI

/// L'appel et, dans un direct, le Bring (#17442, dès Ami, même chiffré) puis le talkie à sa gauche (#17093) : proposé dès Proche (`TalkieOfferModel`), jamais dans
/// un direct chiffré ni dans un aperçu. Le doigt posé enfonce et vibre ; la voix qui part, ou celle du pair qui arrive,
/// vit en orbe sur le bouton même, bornée à la rangée (#20531) : l'en-tête ne s'étend pas, le nom, le retour et les
/// actions restent visibles ; un `TALKIE_NOT_ALLOWED` le retire, comme sur la fiche. Le (i) du talkie ne vit que sur
/// la fiche profil.
struct ConversationHeaderCallCluster: View {
    let entry: HeaderCallEntry?
    let conversationId: String
    let calleeName: String
    let peerName: String
    let talkieAllowed: Bool
    let encryptionMode: String?
    let accentColor: String
    let secondaryColor: String
    let engagementConversationId: String?

    /// L'instantané d'appel, lu sans réveiller la pile (#7955) : la
    /// conversation qui héberge l'appel en cours n'offre plus ni appel, ni
    /// Bring, ni talkie (#24155) : seulement le compteur, qui ramène à l'appel
    /// (#24156).
    @State private var callSnapshot = CallHeaderSnapshotStore.shared.snapshot

    var body: some View {
        HStack(spacing: 0) {
            switch callSnapshot.headerOffer(in: conversationId) {
            case .allActions: callActions
            case .counterOnly: callSlot
            }
        }
        .onReceive(CallHeaderSnapshotStore.shared.$snapshot) { callSnapshot = $0 }
    }

    @ViewBuilder
    private var callActions: some View {
        if case .peer(let userId)? = entry?.callee {
            ConversationHeaderBringButton(userId: userId, peerName: peerName)
                .id(userId)
        }
        if let peer = talkiePeer {
            ConversationHeaderTalkieButton(userId: peer, peerName: peerName, accentColor: accentColor, secondaryColor: secondaryColor)
                .id(peer)
                .zIndex(-1)
        }
        callSlot
    }

    private var callSlot: some View {
        ConversationHeaderCallSlot(
            entry: entry,
            conversationId: conversationId,
            calleeName: calleeName,
            accentColor: accentColor,
            secondaryColor: secondaryColor,
            engagementConversationId: engagementConversationId
        )
    }

    private var talkiePeer: String? {
        guard talkieAllowed, TalkieOfferRule.mayShowInHeader(encryptionMode: encryptionMode),
              case .peer(let userId)? = entry?.callee else { return nil }
        return userId
    }
}

struct ConversationHeaderTalkieButton: View {
    let userId: String
    let peerName: String
    let accentColor: String
    let secondaryColor: String

    @StateObject private var offer: TalkieOfferModel
    @StateObject private var sender = TalkieSender()
    @StateObject private var voices: TalkieVoiceStageObserver
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    @State private var pressed = false
    @State private var withdrawn = false
    /// Le téléphone du pair est injoignable depuis plusieurs minutes (#20241) : le geste laisse un message vocal.
    @State private var unreachableLasting = false

    private var delivery: TalkieDelivery { TalkieDelivery.of(lasting: unreachableLasting) }

    init(userId: String, peerName: String, accentColor: String, secondaryColor: String) {
        self.userId = userId
        self.peerName = peerName
        self.accentColor = accentColor
        self.secondaryColor = secondaryColor
        _offer = StateObject(wrappedValue: TalkieOfferModel(userId: userId))
        _voices = StateObject(wrappedValue: TalkieVoiceStageObserver(userId: userId))
    }

    private var look: TalkieHoldLook { TalkieHoldLook.resolve(pressed: pressed, phase: sender.phase) }

    /// Le bouton quand le talkie est proposé ; sinon, la voix du pair qui arrive se montre quand même, dans une fente
    /// d'écoute sans geste, le temps qu'elle dure.
    private var slot: TalkieHeaderSlot {
        TalkieVoiceHostLaw.headerSlot(offered: offer.offered, withdrawn: withdrawn,
                                      incoming: TalkieVoiceHostLaw.incoming(userId: userId, voices: voices.voices))
    }

    /// Une voix vers le pair ou venant de lui : l'orbe se montre.
    private var orbShows: Bool { TalkieVoiceHostLaw.shows(userId: userId, voices: voices.voices) }

    /// Ma voix tant qu'elle part, sinon la sienne (#20579).
    private var orbDirection: TalkieVoiceDirection? { TalkieVoiceHostLaw.orbDirection(userId: userId, voices: voices.voices) }

    /// Le symbole commun à la fiche, l'en-tête et le bandeau (#20579) ; la fente d'écoute montre le direct du pair.
    private var holdGlyph: TalkieHoldGlyph {
        guard slot == .button else { return .live }
        return TalkieHoldGlyph.resolve(phase: sender.phase, waking: sender.waking, aftermath: nil, delivery: delivery)
    }

    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    /// Le sort de ma voix tant qu'elle part ; `nil` au repos.
    private var liveDelivery: TalkieHeaderDelivery? {
        look == .live ? TalkieHeaderDelivery.resolve(phase: sender.phase, waking: sender.waking) : nil
    }

    /// Une pile, jamais un `Group` : vide tant que le talkie n'est pas proposé et que le pair se tait, elle existe quand même, et c'est elle
    /// qui porte le chargement de l'offre (#17247). Sans largeur ni espacement, la mise en page de l'en-tête ne bouge pas.
    var body: some View {
        HStack(spacing: 0) {
            switch slot {
            case .button:
                glyph(look)
                    .modifier(TalkieHoldModifier(sender: sender, userId: userId, pressed: $pressed, delivery: delivery))
                    .meeshyTapTarget()
                    .meeshyPopTransition()
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(ProfileTalkieWording.holdA11y(name: peerName, delivery: delivery))
                    .accessibilityValue(look == .live ? liveValue : "")
                    .accessibilityHint(ProfileTalkieWording.holdHint)
                    .accessibilityAddTraits([.isButton, .updatesFrequently])
                    .accessibilityIdentifier("conversation.header.talkie")
            case .listeningSlot:
                glyph(.live)
                    .meeshyTapTarget()
                    .allowsHitTesting(false)
                    .meeshyPopTransition()
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(TalkieHeaderWording.peerSpeaking(name: peerName))
                    .accessibilityAddTraits(.updatesFrequently)
                    .accessibilityIdentifier("conversation.header.talkie.listening")
            case .none:
                EmptyView()
            }
        }
        .animation(MeeshyMotion.animation(.rise, reduce: reduceMotion), value: slot)
        .task(id: userId) { await offer.load() }
        .modifier(PhoneUnreachableLastingReader(userId: userId, lasting: $unreachableLasting))
        .adaptiveOnChange(of: liveDelivery) { previous, current in
            // L'en-tête n'a pas de libellé : le réveil d'un destinataire hors ligne, et le repli en message vocal dès
            // qu'il commence, se disent dans un bandeau neutre (#20579).
            if let notice = TalkieLiveNotice.on(previous: previous, current: current, delivery: delivery) {
                FeedbackToastManager.shared.show(notice.text(name: peerName), type: .info)
            }
            guard let announced = TalkieVoiceHostLaw.announcement(previous: previous, current: current,
                                                                  delivery: delivery) else { return }
            UIAccessibility.post(notification: .announcement, argument: TalkieHeaderWording.announcement(announced))
        }
        .adaptiveOnChange(of: sender.notice) { _, new in
            guard let new else { return }
            sender.notice = nil
            guard new != .notAllowed else {
                withdrawn = true
                return
            }
            ProfileTalkieWording.present(new)
        }
    }

    private var accent: Color { Color(hex: accentColor) }
    private var secondary: Color { Color(hex: secondaryColor) }
    private var gradient: LinearGradient { LinearGradient(colors: [accent, secondary], startPoint: .topLeading, endPoint: .bottomTrailing) }

    private var liveValue: String {
        switch sender.phase {
        case .recordingCopy: ProfileTalkieWording.recordingCopy
        case .talking where sender.waking: ProfileTalkieWording.waking(name: peerName)
        default: ProfileTalkieWording.talking(name: peerName)
        }
    }

    /// Le verre, puis l'orbe de la voix née au centre, puis le symbole par-dessus : l'orbe se voit sous le doigt même
    /// quand le verre grossit, et le symbole reste lisible.
    private func glyph(_ look: TalkieHoldLook) -> some View {
        Circle()
            .fill(gradient)
            .opacity(look == .idle ? 0 : 1)
            .frame(width: MeeshyControlSize.small, height: MeeshyControlSize.small)
            .meeshyGlass(in: Circle(), tone: .theme, tint: accent.opacity(ConversationHeaderGlassGlyph.glassTintOpacity), isInteractive: ConversationHeaderGlassGlyph.isGlassInteractive)
            .overlay { TalkieHoldOrb(userId: userId, shows: orbShows, direction: orbDirection) }
            .overlay { symbol(look) }
            .meeshyMotion(.rise, value: look)
    }

    @ViewBuilder
    private func symbol(_ look: TalkieHoldLook) -> some View {
        let image = Image(systemName: holdGlyph.symbol(rest: "antenna.radiowaves.left.and.right"))
            .font(MeeshyFont.relative(MeeshyIconSize.xs, weight: .semibold))
            .modifier(DiscGlyphScale())
        if look == .idle {
            image.foregroundStyle(
                gradient
            )
        } else {
            image
                .foregroundStyle(Color.white)
        }
    }
}
