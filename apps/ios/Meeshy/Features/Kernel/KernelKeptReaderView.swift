import MeeshySDK
import MeeshyUI
import SwiftUI

/// Un message gardé, en entier (#26055), sans rien demander au serveur d'où il vient : l'original peut avoir disparu, la
/// copie se lit. « Voir dans la conversation » (#26056) est le seul geste qui la cherche, et sort du Kernel.
struct KernelKeptReaderView: View {
    @ObservedObject var model: KernelVaultModel
    let entry: KernelKeptEntry
    var deletes = true
    @State private var opening: KernelKeptOpening?
    @State private var failed = false
    @State private var attempt = 0
    @State private var confirmsDelete = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.kernelHostLeave) private var hostLeave

    var body: some View {
        NavigationStack {
            content
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .modifier(KernelDepositMention(isDeposit: entry.isDeposit))
                .navigationTitle(KernelKeptCopy.kind("text"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(String(localized: "kernel.close", defaultValue: "Fermer")) { dismiss() }
                    }
                    ToolbarItem(placement: .destructiveAction) {
                        if deletes {
                            Button(role: .destructive) { confirmsDelete = true } label: { Label(KernelItemCopy.takeOut, systemImage: KernelItemCopy.takeOutSymbol) }
                        }
                    }
                }
        }
        .task(id: attempt) { await open() }
        .alert(KernelKeptCopy.deleteQuestion, isPresented: $confirmsDelete) {
            Button(KernelItemCopy.takeOut, role: .destructive) {
                dismiss()
                Task { await model.deleteKept(entry) }
            }
            Button(KernelHomeCopy.cancel, role: .cancel) {}
        }
        .modifier(KernelPrivacyShield())
    }

    @ViewBuilder private var content: some View {
        switch opening {
        case .opened(let contents):
            ScrollView {
                VStack(alignment: .leading, spacing: MeeshySpacing.xl) {
                    KernelKeptMessageView(message: contents.message, bytes: { try await model.bytes(of: contents.message.pieces[$0], in: contents, progress: $1) },
                                          languages: KernelVaultModel.readerLanguages)
                    KernelOpenConversationButton(origin: contents.message.ref) { goToChats(contents.message.ref) }
                }
                .padding(MeeshySpacing.lg)
            }
        case .newer, .link:
            MeeshyStateBlock(kind: .empty, title: KernelKeptCopy.newer, primary: close, art: .none)
        case .unreadable:
            MeeshyStateBlock(kind: .error, title: KernelKeptCopy.unreadable, primary: close, art: .none)
        case nil where failed:
            MeeshyStateBlock(kind: .error, title: KernelKeptCopy.openFailed,
                             primary: MeeshyStateBlockAction(title: KernelKeepCopy.retry) { attempt += 1 }, art: .none)
        case nil:
            KernelKeptPlaceholders()
        }
    }

    private var close: MeeshyStateBlockAction {
        MeeshyStateBlockAction(title: String(localized: "kernel.close", defaultValue: "Fermer")) { dismiss() }
    }

    /// Le Kernel se referme (ou reste tenu le temps réglé) AVANT que la conversation ne s'ouvre.
    private func goToChats(_ origin: KernelKeptOrigin) {
        KernelLingering.shared.leave(model, stay: .stored(for: model.account()))
        dismiss()
        hostLeave?()
        KernelChatsDoor.open(origin)
    }

    private func open() async {
        failed = false
        do {
            opening = try await model.openKept(entry)
        } catch {
            guard !Task.isCancelled else { return }
            failed = true
        }
    }
}

/// D'où viennent les octets d'une pièce, désignée par son rang : deux photos sans nom sont égales avant la garde. Le coffre
/// les lit une fois gardées, l'appareil avant. Le second argument suit l'avancée.
typealias KernelKeptBytes = @MainActor (Int, @escaping @MainActor (Double) -> Void) async throws -> Data

/// Le corps : qui, à quoi il répondait, ce qu'il disait, ses pièces, puis la date de la copie.
struct KernelKeptMessageView: View {
    let message: KernelKeptMessage
    let bytes: KernelKeptBytes
    let languages: [String]
    /// Avant la garde, l'aperçu ne dit pas « Gardé le ».
    var isKept = true
    /// La raison dite à la place d'une pièce qui ne peut pas se montrer.
    var reasonHidden: (Int) -> String? = { _ in nil }
    /// La taille d'une pièce pas encore gardée : le message ne la porte qu'une fois composé.
    var size: ((Int) -> Int?)?
    @State private var showsOriginal = false

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.lg) {
            KernelKeptAuthorHeader(author: message.author, sentAt: message.sentAt)
            if let forward = message.forward {
                MeeshyNote(KernelKeptCopy.forwarded(forward.author), lead: .systemImage("arrowshape.turn.up.right"))
            }
            if let quote = message.quote { KernelKeptQuoteView(quote: quote) }
            if let sticker = message.sticker, message.pieces.isEmpty { KernelKeptStickerView(sticker: sticker, languages: languages) }
            pieces
            if message.poll == nil, message.sticker == nil { text }
            if let poll = message.poll { KernelKeptPollView(poll: poll) }
            if let place = message.place { KernelKeptPlaceView(place: place) }
            VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                if let editedAt = message.editedAt { Text(KernelKeptCopy.editedOn(KernelKeptCopy.day(editedAt))) }
                if isKept { Text(KernelKeptCopy.keptOn(KernelKeptCopy.day(message.keptAt))) }
            }
            .font(.footnote).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private var text: some View {
        if let kept = message.text {
            let served = kept.served(preferredLanguages: languages)
            let shown = showsOriginal ? kept.content : served
            VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                KernelKeptTextView(text: shown)
                if served != kept.content {
                    MeeshyButton(showsOriginal ? KernelKeptCopy.showTranslation : KernelKeptCopy.showOriginal, systemImage: "translate",
                                 kind: .text, size: .s36) { showsOriginal.toggle() }
                }
            }
        }
    }

    @ViewBuilder private var pieces: some View {
        ForEach(Array(message.pieces.enumerated()), id: \.offset) { rank, piece in
            if piece.role != KernelKeptPiece.translatedAudio {
                if let reason = reasonHidden(rank) {
                    MeeshyNote([piece.chosenName, reason].compactMap { $0 }.joined(separator: "\n"), lead: .systemImage("doc.fill"))
                } else if piece.mimeType.hasPrefix("audio/") {
                    KernelKeptVoiceView(pieces: message.pieces, bytes: bytes, rank: rank, languages: languages)
                } else {
                    KernelKeptPieceView(bytes: { try await bytes(rank, $0) }, piece: piece, size: size.map { $0(rank) } ?? piece.size, languages: languages,
                                        isSticker: message.sticker != nil)
                }
            }
        }
    }
}

/// Un texte gardé : ses adresses s'ouvrent, un lien suivi resté inconnu ne s'ouvre pas (il dirait qui ouvre quoi).
struct KernelKeptTextView: View {
    let text: String
    @Environment(\.colorScheme) private var scheme

    /// Là où l'écran mènerait : c'est l'analyseur qui affiche le texte qui répond, pas une seconde lecture.
    static func opensTracked(_ text: String) -> Bool {
        MessageTextRenderer.attributed(text, color: .primary, validUsernames: [], webOrigin: "https://meeshy.me").runs.contains { run in
            run.link.map { KernelKeptLinks.tracks($0.absoluteString) } ?? false
        }
    }

    var body: some View {
        MessageTextRenderer.render(text, fontSize: MeeshyFont.bodySize, color: MeeshyColors.textPrimary(isDark: scheme == .dark),
                                   accentColor: MeeshyColors.brandPrimary, usesRelativeFont: true,
                                   validUsernames: [], linksAreInert: Self.opensTracked(text))
            .textSelection(.enabled)
            .fixedSize(horizontal: false, vertical: true)
    }
}

struct KernelKeptAuthorHeader: View {
    let author: KernelKeptAuthor
    let sentAt: String

    private var accentColor: String { DynamicColorGenerator.colorForName(author.displayName) }

    var body: some View {
        let sent = KernelKeptCopy.sentOn(KernelKeptCopy.day(sentAt))
        HStack(spacing: MeeshySpacing.md) {
            if let portrait = author.avatar.flatMap(UIImage.init(data:)) {
                Image(uiImage: portrait).resizable().scaledToFill()
                    .frame(width: CGFloat(MeeshyMedallionSize.s44.rawValue), height: CGFloat(MeeshyMedallionSize.s44.rawValue))
                    .clipShape(Circle())
            } else {
                MeeshyMedallion(value: String(author.displayName.prefix(1)).uppercased(), tint: Color(hex: accentColor), size: .s44)
            }
            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(author.displayName).font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                Text(author.isGuest == true ? "\(KernelKeptCopy.guest) · \(sent)" : sent)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize)).foregroundStyle(.secondary)
            }
            .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }
}

/// La carte de groupe laisse ses marges à ses rangées : un contenu libre pose les siennes, sur le retrait de ses filets.
private struct KernelKeptCardInset: ViewModifier {
    /// Le surtitre de la carte apporte déjà l'air du haut.
    var belowOverline = false

    func body(content: Content) -> some View {
        content
            .padding(.horizontal, CGFloat(MeeshyGroupCardRecipe.dividerInset))
            .padding(.top, belowOverline ? 0 : MeeshySpacing.md)
            .padding(.bottom, MeeshySpacing.md)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct KernelKeptQuoteView: View {
    let quote: KernelKeptQuote

    var body: some View {
        MeeshyGroupCard(overline: overline, surface: .ground) {
            if quote.withheld == true {
                Label(KernelKeptCopy.quoteWithheld, systemImage: "eye.slash")
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize)).foregroundStyle(.secondary)
                    .modifier(KernelKeptCardInset(belowOverline: overline != nil))
            } else {
                VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                    if let author = quote.author { Text(author).font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold)) }
                    if let line = quote.emoji ?? quote.text { Text(line).font(MeeshyFont.relative(MeeshyFont.subheadSize)).lineLimit(6) }
                }
                .modifier(KernelKeptCardInset(belowOverline: overline != nil))
            }
        }
    }

    private var overline: String? {
        switch quote.kind {
        case KernelKeptQuote.story: KernelKeptCopy.repliesToStory
        case KernelKeptQuote.mood: KernelKeptCopy.repliesToMood
        default: nil
        }
    }
}

struct KernelKeptPollView: View {
    let poll: KernelKeptPoll

    var body: some View {
        MeeshyGroupCard(overline: poll.closedAt == nil ? nil : KernelKeptCopy.pollClosed, surface: .raised) {
            VStack(alignment: .leading, spacing: MeeshySpacing.md) {
                Text(poll.question).font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                ForEach(Array(poll.options.enumerated()), id: \.offset) { _, option in
                    HStack(spacing: MeeshySpacing.sm) {
                        Image(systemName: option.mine ? "checkmark.circle.fill" : "circle")
                            .foregroundStyle(option.mine ? MeeshyColors.brandPrimary : Color.secondary).accessibilityHidden(true)
                        Text(option.text).frame(maxWidth: .infinity, alignment: .leading)
                        if let votes = option.votes { Text(votes.formatted()).monospacedDigit().foregroundStyle(.secondary) }
                    }
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                    .accessibilityElement(children: .combine)
                    .accessibilityValue(option.mine ? KernelKeptCopy.myVote : "")
                }
            }
            .modifier(KernelKeptCardInset(belowOverline: poll.closedAt != nil))
        }
    }
}

struct KernelKeptPlaceView: View {
    let place: KernelKeptPlace
    @Environment(\.openURL) private var openURL

    private var shared: SharedPlace {
        SharedPlace(latitude: place.latitude, longitude: place.longitude, name: place.name, address: place.address, category: place.category)
    }

    var body: some View {
        MeeshyGroupCard(surface: .raised) {
            VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
                Label(MessageKindTarget.address(of: shared), systemImage: "mappin.and.ellipse")
                    .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                if place.name != nil, let address = place.address {
                    Text(address).font(MeeshyFont.relative(MeeshyFont.subheadSize)).foregroundStyle(.secondary)
                }
                if let maps = MessageKindTarget.mapsURL(for: shared) {
                    MeeshyButton(KernelKeptCopy.openInMaps, systemImage: "map", kind: .tinted, size: .s44) { openURL(maps) }
                }
            }
            .modifier(KernelKeptCardInset())
        }
    }
}

/// Un sticker gardé par sa référence : son image vient d'ailleurs, donc rien ne se charge sans un toucher.
struct KernelKeptStickerView: View {
    let sticker: KernelKeptSticker
    let languages: [String]
    @State private var isShown = false

    var body: some View {
        if isShown, let ref = sticker.ref {
            StickerRefView(ref: ref, prism: languages, labels: .app).frame(width: 160, height: 160)
        } else {
            VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
                if let emoji = sticker.emoji {
                    Text(emoji).font(MeeshyFont.relative(72))
                } else {
                    Label(sticker.alt ?? KernelKeptCopy.kind("sticker"), systemImage: "face.smiling").font(MeeshyFont.relative(MeeshyFont.bodySize))
                }
                if hasImageElsewhere {
                    MeeshyButton(KernelKeptCopy.loadSticker, systemImage: "photo", kind: .tinted, size: .s44) { isShown = true }
                }
            }
        }
    }

    private var hasImageElsewhere: Bool {
        switch sticker.ref {
        case .pack?, .user?, .provider?: true
        case .emoji?, nil: false
        }
    }
}
