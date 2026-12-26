import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Qui occupe la bande unique au-dessus de la barre** (lois 9, 10 et 12 de
/// `docs/product/barre-de-saisie-vue-finale.md`, #22692). Elle vit à l'emplacement où l'éphémère montrait ses
/// options, au-dessus de la rangée d'outils, et UNE chose l'occupe à la fois :
/// les mentions, puis le détail d'une protection qui vient d'être armée, puis
/// l'offre de tout traduire (#26427), puis les emojis tirés du texte. La baguette n'y ouvre plus son menu : c'est le
/// menu système, comme la langue (#24546). Le
/// panneau du (+) ouvert la ferme, et une prise vocale aussi : la bande du
/// vocal prend alors sa place (`ComposerVoiceBand`, #24360).
nonisolated enum ComposerFieldBandOccupant: Equatable {
    case mentions
    case toolOptions
    case protectionNotice
    case translationOffer(ConversationTranslationOffer)
    case textEmojis([String])
    case empty

    /// `mentionTyped` : un « @nom » est en cours dans le texte. Un hôte qui
    /// sert les mentions ouvre alors ses chips (`mentionsOpen`) ; un hôte qui
    /// montre SA propre liste au-dessus de la barre (commentaires d'un post)
    /// laisse la bande vide — jamais deux bandes empilées (#22708).
    ///
    /// `emojisAtRest` : l'hôte montre la rangée d'emojis dès le repos (décision
    /// 18) ; un hôte posé PAR-DESSUS un média (story, réponse à un média) ne
    /// la montre que la barre engagée (`engaged` : champ au focus ou texte
    /// tapé) — au repos, 44 pt d'emojis couvriraient l'image qu'on regarde.
    static func resolve(recording: Bool, panelOpen: Bool, optionsOpen: Bool = false, mentionsOpen: Bool,
                        mentionTyped: Bool = false,
                        noticeShowing: Bool, translationOffer: ConversationTranslationOffer = .none, textEmojis: [String],
                        emojisAtRest: Bool = true, engaged: Bool = true) -> ComposerFieldBandOccupant {
        if recording || panelOpen { return .empty }
        if mentionsOpen { return .mentions }
        if mentionTyped { return .empty }
        if optionsOpen { return .toolOptions }
        if noticeShowing { return .protectionNotice }
        if translationOffer != .none { return .translationOffer(translationOffer) }
        guard emojisAtRest || engaged else { return .empty }
        if !textEmojis.isEmpty { return .textEmojis(textEmojis) }
        return .empty
    }
}

/// **Insérer au curseur** : la sélection est remplacée, un curseur seul reçoit
/// l'insertion à sa place, et sans position connue (avant iOS 18) on écrit à
/// la fin. Les positions sont en `Character`.
enum ComposerCaretInsertion {
    nonisolated static func insert(_ inserted: String, into text: String,
                       replacing range: (start: Int, end: Int)?) -> (text: String, caret: Int) {
        let count = text.count
        let start = min(max(range?.start ?? count, 0), count)
        let end = min(max(range?.end ?? count, start), count)
        let lower = text.index(text.startIndex, offsetBy: start)
        let upper = text.index(text.startIndex, offsetBy: end)
        return (String(text[..<lower]) + inserted + String(text[upper...]), start + inserted.count)
    }

    /// Le curseur ou la sélection du champ (`TextSelection`, iOS 18+), si elle
    /// a été posée sur CE texte ; sinon `nil` (on écrira à la fin).
    @MainActor static func caret(in text: String, selection: Any?, selectedText: String) -> (start: Int, end: Int)? {
        guard #available(iOS 18.0, *), selectedText == text, let selection = selection as? TextSelection,
              case .selection(let range) = selection.indices,
              range.lowerBound >= text.startIndex, range.upperBound <= text.endIndex else { return nil }
        return (text.distance(from: text.startIndex, to: range.lowerBound), text.distance(from: text.startIndex, to: range.upperBound))
    }

    /// Le curseur posé juste après l'insertion (iOS 18+).
    @MainActor static func selection(at caret: Int, in text: String) -> Any? {
        guard #available(iOS 18.0, *) else { return nil }
        return TextSelection(insertionPoint: text.index(text.startIndex, offsetBy: min(caret, text.count)))
    }
}

/// La bande elle-même. Un hôte qui offre les mentions (`mentions`) la fait
/// observer son contrôleur ; les options d'outil sont celles que la barre lui
/// confie (la durée de l'éphémère).
struct ComposerFieldBand<Options: View>: View {
    let text: String
    /// Le texte déjà lu par la barre : la bande ne le relit pas.
    let reading: ComposerTextReading
    let fallbackEmojis: [String]
    let armed: ComposerArmedProtections
    /// L'accent de la conversation : la teinte du détail d'un effet armé (#24592).
    var effectTint: Color = .accentColor
    let reduceMotion: Bool
    let recording: Bool
    let panelOpen: Bool
    var optionsOpen = false
    let mentions: ComposerMentionSource?
    var emojisAtRest = true
    var engaged = true
    /// L'icône emoji a été touchée : la rangée paraît même sans mot qui appelle un emoji.
    var railOpen = false
    /// Le clavier que la barre observe : le clavier emoji ouvert pose la rangée d'emojis (#24592).
    @ObservedObject var keyboard: KeyboardObserver = .idle
    /// Le (+) fixe au bout de la rangée d'emojis, qui ouvre le panneau d'emojis (#24356, F1) ; `nil` : aucun.
    var onMoreEmojis: (() -> Void)? = nil
    let onInsertEmoji: (String) -> Void
    @ViewBuilder let options: Options

    @State private var notice: ComposerProtectionNotice?
    @Environment(\.composerTranslationVisit) private var translationVisit

    /// « Réduire les animations » ET l'économie d'énergie réduisent l'entrée à
    /// un fondu, sans mouvement (lois 9 et 12).
    private var still: Bool { reduceMotion || ProcessInfo.processInfo.isLowPowerModeEnabled }

    var body: some View {
        ComposerTranslationAwareFieldBand(visit: translationVisit ?? .idle, text: text, railOpen: railOpen) { offer in
            if let mentions {
                ComposerMentionAwareFieldBand(controller: mentions.controller) { mentionsOpen, memberIds in
                    content(offer: offer, mentionsOpen: mentionsOpen, memberIds: memberIds)
                }
            } else {
                content(offer: offer, mentionsOpen: false, memberIds: [])
            }
        }
        .modifier(ComposerProtectionNoticeTimer(armed: armed, reduceMotion: still, notice: $notice))
    }

    private func content(
        offer: ConversationTranslationOffer, mentionsOpen: Bool, memberIds: Set<String>
    ) -> ComposerFieldBandContent<Options> {
        let emojis = ComposerTextEmojis.band(reading: reading, railOpen: railOpen || keyboard.isEmojiKeyboard, recents: fallbackEmojis,
                                             defaults: ComposerTextEmojis.everyday)
        return ComposerFieldBandContent(
            occupant: .resolve(recording: recording, panelOpen: panelOpen, optionsOpen: optionsOpen, mentionsOpen: mentionsOpen,
                               mentionTyped: ComposerMentionQuery.trailingHandle(in: text) != nil,
                               noticeShowing: notice != nil, translationOffer: offer, textEmojis: emojis,
                               emojisAtRest: emojisAtRest, engaged: engaged),
            notice: notice, effectTint: effectTint, still: still, mentions: mentions, memberIds: memberIds,
            onMoreEmojis: onMoreEmojis, onInsertEmoji: onInsertEmoji, translationVisit: translationVisit, options: options)
    }
}

/// Ce qui occupe la bande, entré et sorti par le rebond Meeshy, en fondu sous
/// « Réduire les animations ».
struct ComposerFieldBandContent<Options: View>: View {
    let occupant: ComposerFieldBandOccupant
    let notice: ComposerProtectionNotice?
    let effectTint: Color
    let still: Bool
    let mentions: ComposerMentionSource?
    let memberIds: Set<String>
    let onMoreEmojis: (() -> Void)?
    let onInsertEmoji: (String) -> Void
    let translationVisit: ConversationTranslationVisit?
    let options: Options

    private var transition: AnyTransition {
        still ? .opacity : .opacity.combined(with: .move(edge: .bottom))
    }

    var body: some View {
        VStack(spacing: 0) {
            switch occupant {
            case .mentions:
                if let mentions {
                    ComposerMentionChips(controller: mentions.controller,
                                         memberIds: memberIds, pick: mentions.pick)
                        .padding(.top, MeeshySpacing.xs)
                        .transition(transition)
                }
            case .toolOptions:
                options.transition(transition)
            case .protectionNotice:
                if let notice { ComposerProtectionNoticeChip(notice: notice, effectTint: effectTint).id(notice).transition(transition) }
            case .translationOffer(let offer):
                if let translationVisit {
                    ComposerTranslationOfferBand(offer: offer, tint: effectTint, visit: translationVisit).transition(transition)
                }
            case .textEmojis(let emojis):
                emojiRow(emojis).padding(.top, MeeshySpacing.xs).transition(transition)
            case .empty:
                EmptyView()
            }
        }
        .preference(key: ComposerBandOpenKey.self, value: occupant != .empty)
        .animation(MeeshyMotion.animation(.rise, reduce: still), value: occupant)
    }

    private func emojiRow(_ emojis: [String]) -> some View {
        HStack(spacing: 0) {
            emojiScroller(emojis)
            if let onMoreEmojis {
                Button(action: onMoreEmojis) {
                    Image(systemName: "plus")
                        .font(.callout.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.trailing, MeeshySpacing.sm)
                .accessibilityLabel(String(localized: "composer.emoji.large", defaultValue: "Ouvrir les emojis en grand", bundle: .main))
            }
        }
    }

    private func emojiScroller(_ emojis: [String]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 0) {
                ForEach(emojis, id: \.self) { emoji in
                    Button { onInsertEmoji(emoji) } label: {
                        Text(emoji)
                            .font(MeeshyFont.emoji(26))
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(String(format: String(localized: "composer.textEmojis.insert",
                                                              defaultValue: "Insérer %@", bundle: .main), emoji))
                }
            }
            .padding(.horizontal, ComposerFieldBandEmojiRow.edgeInset)
        }
        .mask(ComposerFieldBandEmojiRow.edgeFade)
        .frame(height: 44)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(String(localized: "composer.textEmojis.row", defaultValue: "Emojis suggérés", bundle: .main))
    }
}

/// **La rangée d'emojis, loin des coins arrondis** (retour porteur 12) :
/// la marge de début et de fin dépasse le rayon de la plaque, et
/// les bords se fondent — un emoji qui défile ne bute jamais contre un coin.
enum ComposerFieldBandEmojiRow {
    nonisolated static let edgeInset: CGFloat = MeeshySpacing.xxl + MeeshySpacing.xs

    /// **Toute rangée qui défile dans la bande se fond à ses bords** (retour porteur) :
    /// emojis et mentions — un seul fondu, celui-ci.
    static var edgeFade: some View {
        LinearGradient(stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.07),
                               .init(color: .black, location: 0.93), .init(color: .clear, location: 1)],
                       startPoint: .leading, endPoint: .trailing)
    }
}
