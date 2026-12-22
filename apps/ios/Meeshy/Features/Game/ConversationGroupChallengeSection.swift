import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

// MARK: - Le défi du groupe dans la fiche d'une conversation (#21073, iso de la tranche web #21069, chantier #17380)
//
// Un membre d'un groupe voit les trois défis de la semaine, en choisit un en un geste, puis voit celui que le groupe
// a choisi. Rien ne nomme personne : ni qui a choisi, ni quand. La loi d'affichage est `GameGroupChallengeLaw`
// (SDK), le miroir de `apps/web/src/lib/view/group-challenge.ts`.
//
// CACHE D'ABORD : une semaine déjà lue dans la session se peint tout de suite et se revalide en fond ; rien ne paraît
// tant qu'aucune semaine n'est lue — la section est secondaire, elle ne retient pas la fiche.
//
// L'AVANCÉE (#21193, iso du web #21154) : sous le défi choisi, une barre commune (décorative, cachée à VoiceOver) et
// UNE phrase qui dit le groupe et ma part — c'est elle que VoiceOver lit. Fini, le défi se dit relevé ; le signe des
// aïeux ne paraît qu'à qui a contribué. Personne n'est nommé : la passerelle ne sert la part de personne d'autre.
//
// EN DIRECT (#21256, iso du web #21258 et d'Android #21257) : l'annonce `group-challenge:progressed` de cette
// conversation, et chaque reconnexion, relisent la semaine tant que la section est montée. L'écoute naît avant la
// lecture d'ouverture, les annonces rapprochées se fondent en une relecture (`GroupChallengeLive`, SDK), et un choix
// en cours n'est pas écrasé : sa réponse porte déjà la semaine. Sous « Jeu masqué », hors d'un groupe ou sans compte,
// la section ne se monte pas, donc rien ne s'écoute.
//
// LE CHOIX EST OPTIMISTE : le défi touché paraît choisi avant la réponse ; un refus remet la semaine d'avant et dit
// sa raison ; « déjà choisi » relit la semaine, pour montrer le défi que le groupe a retenu. Hors ligne, rien ne
// part, et la section le dit plutôt que de laisser un bouton qui ne ferait rien.

/// Ce que la section dit après un choix qui n'est pas passé.
enum GroupChallengeFeedback: Equatable {
    case refused(GroupChallengeRefusal?)
    case failed
}

@MainActor
final class ConversationGroupChallengeModel: ObservableObject {
    @Published private(set) var week: GroupChallengeWeek?
    @Published private(set) var busy = false
    @Published private(set) var feedback: GroupChallengeFeedback?

    let conversationId: String
    private let service: GameGroupChallengeServiceProviding

    /// La semaine lue par conversation, le temps de la session : rouvrir la fiche la peint sans attendre.
    private static var memory: [String: GroupChallengeWeek] = [:]

    nonisolated deinit {}

    init(conversationId: String, service: GameGroupChallengeServiceProviding = GameService.shared) {
        self.conversationId = conversationId
        self.service = service
        self.week = Self.memory[conversationId]
    }

    var view: GroupChallengeView { GameGroupChallengeLaw.view(of: week) }

    func load() async {
        guard let served = try? await service.fetchGroupChallengeWeek(conversationId: conversationId) else { return }
        apply(served)
    }

    /// Lit la semaine, puis la relit à chaque signal, jusqu'à ce que la tâche qui l'appelle s'arrête.
    func follow(_ signals: AnyPublisher<Void, Never>) async {
        await GroupChallengeLive.follow(signals, open: { await self.load() }, refresh: { await self.refresh() })
    }

    /// Une relecture en direct ne passe jamais sur un choix en cours, ni avant, ni à son retour.
    private func refresh() async {
        guard !busy, let served = try? await service.fetchGroupChallengeWeek(conversationId: conversationId),
              !busy else { return }
        apply(served)
    }

    func choose(templateKey: String, online: Bool) async {
        guard online, !busy, let before = week else { return }
        week = GameGroupChallengeLaw.withChosen(before, templateKey: templateKey)
        feedback = nil
        busy = true
        defer { busy = false }
        do {
            let served = try await service.chooseGroupChallenge(
                conversationId: conversationId, templateKey: templateKey, requestId: UUID().uuidString)
            apply(served)
        } catch {
            week = before
            switch GroupChallengeChoiceFailure(error) {
            case .refused(let reason):
                feedback = .refused(reason)
                if reason == .alreadyChosen { await load() }
            case .other:
                feedback = .failed
            }
        }
    }

    private func apply(_ served: GroupChallengeWeek) {
        Self.memory[conversationId] = served
        week = served
    }
}

/// La section, montée par `ConversationInfoSheet` : elle se tait hors d'un groupe, sous « Jeu masqué » et tant
/// qu'aucune semaine n'est lue.
struct ConversationGroupChallengeSection: View {
    let conversationType: MeeshyConversation.ConversationType
    let accentColor: String

    @StateObject private var model: ConversationGroupChallengeModel
    @ObservedObject private var prefs = GameDevicePrefsStore.current()
    @State private var online = NetworkMonitor.shared.isOnline

    init(conversationId: String, conversationType: MeeshyConversation.ConversationType, accentColor: String) {
        self.conversationType = conversationType
        self.accentColor = accentColor
        _model = StateObject(wrappedValue: ConversationGroupChallengeModel(conversationId: conversationId))
    }

    private var asks: Bool {
        GameGroupChallengeLaw.mayAsk(
            type: conversationType, signedIn: AuthManager.shared.currentUser != nil, gameHidden: prefs.prefs.hidden)
    }

    private var liveSignals: AnyPublisher<Void, Never> {
        GroupChallengeLive.signals(
            conversationId: model.conversationId,
            center: .default,
            reconnect: MessageSocketManager.shared.didReconnect.eraseToAnyPublisher())
    }

    var body: some View {
        if asks {
            content
                // Le choix qui devient le défi retenu se transforme en place : le ressort `morph` du kit.
                .meeshyMotion(.morph, value: model.view)
                .task(id: model.conversationId) { await model.follow(liveSignals) }
                .onReceive(NetworkMonitor.shared.$isOffline.receive(on: DispatchQueue.main)) { online = !$0 }
        }
    }

    @ViewBuilder
    private var content: some View {
        switch model.view {
        case .hidden:
            EmptyView()
        case .chosen(let offer, let progress):
            section { GroupChallengeChosenCard(offer: offer, progress: progress, accentColor: accentColor) }
        case .choose(let proposals):
            section {
                Text(GroupChallengeCopy.intro)
                    .font(.caption)
                    .foregroundStyle(ThemeManager.shared.textMuted)
                    .fixedSize(horizontal: false, vertical: true)
                ForEach(proposals, id: \.key) { offer in
                    GroupChallengeOfferButton(offer: offer, accentColor: accentColor, disabled: !online || model.busy) {
                        Task { await choose(offer.key) }
                    }
                }
                if !online {
                    Text(GroupChallengeCopy.offline)
                        .font(.caption)
                        .foregroundStyle(ThemeManager.shared.textMuted)
                        .accessibilityIdentifier("conversation-group-challenge-offline")
                }
            }
        }
    }

    /// Un choix qui ne passe pas se dit aussi à VoiceOver, qui ne voit pas la ligne paraître.
    private func choose(_ templateKey: String) async {
        await model.choose(templateKey: templateKey, online: online)
        guard let feedback = model.feedback else { return }
        UIAccessibility.post(notification: .announcement, argument: GroupChallengeCopy.feedback(feedback))
    }

    private func section<Rows: View>(@ViewBuilder _ rows: () -> Rows) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            Text(GroupChallengeCopy.section)
                .font(.caption.weight(.semibold))
                .textCase(.uppercase)
                .foregroundStyle(ThemeManager.shared.textMuted)
                .accessibilityAddTraits(.isHeader)
            rows()
            if let feedback = model.feedback {
                Text(GroupChallengeCopy.feedback(feedback))
                    .font(.caption)
                    .foregroundStyle(ThemeManager.shared.textMuted)
                    .accessibilityIdentifier("conversation-group-challenge-feedback")
            }
        }
        .padding(.horizontal, MeeshySpacing.xl)
        .padding(.bottom, MeeshySpacing.md)
        .accessibilityIdentifier("conversation-group-challenge")
    }
}

/// Les deux lignes d'un défi : son nom, puis la part de chacun et la cible commune.
private struct GroupChallengeOfferLines: View {
    let offer: GroupChallengeOffer

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
            Text(GroupChallengeCopy.name(of: offer.key))
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(ThemeManager.shared.textPrimary)
            Text(GroupChallengeCopy.targets(part: offer.partTarget, common: offer.commonTarget))
                .font(.caption)
                .foregroundStyle(ThemeManager.shared.textMuted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Une proposition sur DEUX lignes (nom, puis cibles) : `MeeshyButton` n'a qu'un titre d'une ligne. Le fond porte la
/// couleur d'accent de la conversation, et le toucher rebondit comme tout ce qui se touche dans le jeu.
private struct GroupChallengeOfferButton: View {
    let offer: GroupChallengeOffer
    let accentColor: String
    let disabled: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            GroupChallengeOfferLines(offer: offer)
                .padding(.horizontal, MeeshySpacing.lg)
                .padding(.vertical, MeeshySpacing.md)
                .frame(minHeight: 44)
                .background(
                    RoundedRectangle(cornerRadius: MeeshyRadius.smPlus)
                        .fill(Color(hex: accentColor).opacity(MeeshyOpacity.faint))
                )
                .contentShape(Rectangle())
        }
        .buttonStyle(GameBounceButtonStyle())
        .disabled(disabled)
        .opacity(disabled ? 0.5 : 1)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(GroupChallengeCopy.choose(GroupChallengeCopy.name(of: offer.key)))
        .accessibilityValue(GroupChallengeCopy.targets(part: offer.partTarget, common: offer.commonTarget))
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("conversation-group-challenge-offer-\(offer.key)")
    }
}

/// Le défi retenu. Avec son avancée, il se nomme puis dit où en est le groupe ; sans (une passerelle qui ne la sert
/// pas), il garde sa ligne de cibles.
private struct GroupChallengeChosenCard: View {
    let offer: GroupChallengeOffer
    let progress: GroupChallengeProgressView?
    let accentColor: String

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            Text(GroupChallengeCopy.chosen)
                .font(.caption.weight(.semibold))
                .foregroundStyle(Color(hex: accentColor))
            if let progress {
                Text(GroupChallengeCopy.name(of: offer.key))
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(ThemeManager.shared.textPrimary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                GroupChallengeProgressLines(progress: progress, accentColor: accentColor)
            } else {
                GroupChallengeOfferLines(offer: offer)
            }
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.md)
        .overlay(
            RoundedRectangle(cornerRadius: MeeshyRadius.smPlus)
                .stroke(Color(hex: accentColor), lineWidth: 1)
        )
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("conversation-group-challenge-chosen-\(offer.key)")
    }
}

/// La barre commune, puis la phrase du groupe et de ma part ; fini, le défi relevé, et le signe à qui a contribué.
private struct GroupChallengeProgressLines: View {
    let progress: GroupChallengeProgressView
    let accentColor: String

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
            GroupChallengeProgressBar(ratio: progress.ratio, accentColor: accentColor)
                .accessibilityHidden(true)
                .padding(.top, MeeshySpacing.xxs)
            Text(GroupChallengeCopy.progress(progress))
                .font(.caption)
                .foregroundStyle(ThemeManager.shared.textMuted)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("conversation-group-challenge-progress")
            if progress.done {
                Text(GroupChallengeCopy.done)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Color(hex: accentColor))
                    .accessibilityIdentifier("conversation-group-challenge-done")
            }
            if progress.sign {
                Text(GroupChallengeCopy.sign)
                    .font(.caption)
                    .foregroundStyle(ThemeManager.shared.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("conversation-group-challenge-sign")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Décorative : la phrase dit déjà l'avancée. Aucune animation de largeur, la barre se pose à sa valeur.
private struct GroupChallengeProgressBar: View {
    let ratio: Double
    let accentColor: String

    var body: some View {
        GeometryReader { proxy in
            ZStack(alignment: .leading) {
                Capsule()
                    .fill(ThemeManager.shared.textPrimary.opacity(MeeshyOpacity.faint))
                Capsule()
                    .fill(Color(hex: accentColor))
                    .frame(width: proxy.size.width * min(max(ratio, 0), 1))
            }
        }
        .frame(height: 6)
    }
}

// MARK: - Les textes (les mêmes que le web, `catalog-group-challenge-*.ts`)

enum GroupChallengeCopy {
    static var section: String {
        String(localized: "game.group_challenge.section", defaultValue: "Défi du groupe", bundle: .main)
    }

    static var intro: String {
        String(localized: "game.group_challenge.intro",
               defaultValue: "Choisis le défi que le groupe relèvera ensemble cette semaine.", bundle: .main)
    }

    static var chosen: String {
        String(localized: "game.group_challenge.chosen", defaultValue: "Le défi de la semaine", bundle: .main)
    }

    static var offline: String {
        String(localized: "game.group_challenge.offline",
               defaultValue: "Hors ligne : reviens en ligne pour choisir.", bundle: .main)
    }

    /// Un défi qu'un serveur plus récent servirait, et que ce client ne connaît pas, garde un nom générique.
    static func name(of key: String) -> String {
        switch GameGroupChallengeLaw.namedTemplate(key) {
        case "group-messages":
            String(localized: "game.group_challenge.template.group_messages", defaultValue: "Messages écrits", bundle: .main)
        case "group-voice":
            String(localized: "game.group_challenge.template.group_voice", defaultValue: "Messages vocaux", bundle: .main)
        case "group-reactions":
            String(localized: "game.group_challenge.template.group_reactions", defaultValue: "Réactions", bundle: .main)
        case "group-prism":
            String(localized: "game.group_challenge.template.group_prism",
                   defaultValue: "Messages dans une autre langue", bundle: .main)
        default:
            String(localized: "game.group_challenge.template.unknown", defaultValue: "Défi du groupe", bundle: .main)
        }
    }

    static func targets(part: Int, common: Int) -> String {
        let partText = part.formatted()
        let commonText = common.formatted()
        return String(localized: "game.group_challenge.targets",
                      defaultValue: "Ta part : \(partText) · Ensemble : \(commonText)", bundle: .main)
    }

    /// Une phrase, lue telle quelle par VoiceOver : le groupe, puis ma part, chacun contre sa cible.
    static func progress(_ progress: GroupChallengeProgressView) -> String {
        let total = progress.total.formatted()
        let common = progress.commonTarget.formatted()
        let mine = progress.mine.formatted()
        let part = progress.partTarget.formatted()
        return String(localized: "game.group_challenge.progress",
                      defaultValue: "Ensemble : \(total) sur \(common) · Ta part : \(mine) sur \(part)", bundle: .main)
    }

    static var done: String {
        String(localized: "game.group_challenge.done", defaultValue: "Défi relevé ensemble\u{00A0}!", bundle: .main)
    }

    static var sign: String {
        String(localized: "game.group_challenge.sign", defaultValue: "Tes aïeux saluent ta part du défi.", bundle: .main)
    }

    static func choose(_ name: String) -> String {
        String(localized: "game.group_challenge.choose", defaultValue: "Choisir « \(name) »", bundle: .main)
    }

    static func feedback(_ feedback: GroupChallengeFeedback) -> String {
        switch feedback {
        case .refused(.notMember):
            String(localized: "game.group_challenge.refusal.not_member",
                   defaultValue: "Tu ne fais plus partie de ce groupe.", bundle: .main)
        case .refused(.notAGroup):
            String(localized: "game.group_challenge.refusal.not_a_group",
                   defaultValue: "Un défi se joue à trois membres au moins.", bundle: .main)
        case .refused(.alreadyChosen):
            String(localized: "game.group_challenge.refusal.already_chosen",
                   defaultValue: "Le groupe a déjà choisi son défi de la semaine.", bundle: .main)
        case .refused(.notOffered):
            String(localized: "game.group_challenge.refusal.not_offered",
                   defaultValue: "Ce défi n’est plus proposé cette semaine.", bundle: .main)
        case .refused(nil), .failed:
            String(localized: "game.group_challenge.refusal.generic",
                   defaultValue: "Le choix n’est pas passé. Réessaie.", bundle: .main)
        }
    }
}
