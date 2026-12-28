import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// Ce que l'hôte remet à la feuille « Nouveau sondage » : où le sondage part,
/// dans quelle langue il est écrit, et s'il peut ENCORE partir en clair —
/// relu à l'envoi, la conversation pouvant passer au bout en bout entre-temps.
struct PollComposeContext {
    let conversationId: String
    let originalLanguage: String
    let mayCreate: () -> Bool
    let drafts: PollDraftKeeper
    var onSent: () -> Void = {}
}

/// Les libellés de la feuille, ceux du web (`catalog-poll-*.ts`).
enum PollComposeCopy {
    static var title: String { String(localized: "poll.compose.title", defaultValue: "Nouveau sondage", bundle: .main) }
    static var question: String { String(localized: "poll.compose.question", defaultValue: "Question", bundle: .main) }
    static var questionPlaceholder: String { String(localized: "poll.compose.questionPlaceholder", defaultValue: "Pose ta question", bundle: .main) }
    static var options: String { String(localized: "poll.compose.options", defaultValue: "Options", bundle: .main) }
    static var addOption: String { String(localized: "poll.compose.addOption", defaultValue: "Ajouter une option", bundle: .main) }
    static var multiple: String { String(localized: "poll.compose.multiple", defaultValue: "Plusieurs réponses", bundle: .main) }
    static var anonymous: String { String(localized: "poll.compose.anonymous", defaultValue: "Vote anonyme", bundle: .main) }
    static var cancel: String { String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main) }
    static var send: String { String(localized: "common.send", defaultValue: "Envoyer", bundle: .main) }
    /// En ligne, le verbe nomme ce qui part : la barre au-dessus garde son texte.
    static var sendPoll: String { String(localized: "poll.compose.sendPoll", defaultValue: "Envoyer le sondage", bundle: .main) }
    static var sending: String { String(localized: "poll.compose.sending", defaultValue: "Envoi…", bundle: .main) }

    static func option(_ position: Int) -> String {
        String(format: String(localized: "poll.compose.option", defaultValue: "Option %@", bundle: .main), position.formatted())
    }

    static func removeOption(_ position: Int) -> String {
        String(format: String(localized: "poll.compose.removeOption", defaultValue: "Retirer l’option %@", bundle: .main), position.formatted())
    }

    static func notice(_ notice: PollComposeNotice) -> String {
        switch notice {
        case .duplicateOption:
            return String(localized: "poll.compose.duplicate", defaultValue: "Deux options ne peuvent pas être identiques", bundle: .main)
        case .questionTooLong:
            return String(
                format: String(localized: "poll.compose.questionTooLong", defaultValue: "La question dépasse %@ caractères", bundle: .main),
                PollLimits.questionMaxLength.formatted()
            )
        case .optionTooLong:
            return String(
                format: String(localized: "poll.compose.optionTooLong", defaultValue: "Une option dépasse %@ caractères", bundle: .main),
                PollLimits.optionMaxLength.formatted()
            )
        }
    }

    static func failure(_ failure: PollComposeFailure) -> String {
        switch failure {
        case .endToEnd:
            return String(localized: "poll.compose.endToEnd", defaultValue: "Pas de sondage dans une conversation chiffrée de bout en bout", bundle: .main)
        case .offline:
            return String(localized: "poll.compose.offline", defaultValue: "Hors ligne : le sondage n’est pas parti", bundle: .main)
        case .refused:
            return String(localized: "poll.compose.refused", defaultValue: "Le sondage n’a pas pu partir dans cette conversation", bundle: .main)
        }
    }
}

/// « Nouveau sondage » (#12640) — la feuille qu'ouvre la tuile « Sondage » du
/// (+), miroir de `poll-compose-sheet.tsx`. « Envoyer » ne s'offre que pour ce
/// que la passerelle acceptera ; un doublon ou un texte trop long se dit sous
/// les options ; un refus garde le brouillon et se dit. Le message arrive dans
/// le fil par `message:new`, comme tout message.
struct PollComposeSheet: View {
    let accentColor: String
    /// Monté EN LIGNE dans le panneau d'ajout (#22694) : ni barre de navigation,
    /// ni focus imposé, « Envoyer » sous le formulaire, fermeture par l'hôte.
    let inline: Bool

    @StateObject private var viewModel: PollComposeViewModel
    private let drafts: PollDraftKeeper
    @Environment(\.dismiss) private var dismiss
    @Environment(\.meeshySheetClose) private var hostClose
    @Environment(\.composerPanelFieldFocus) private var panelFieldFocus
    @Environment(\.composerPanelPageIsCurrent) private var isCurrentPage
    @FocusState private var focused: PollComposeField?

    init(context: PollComposeContext, accentColor: String, inline: Bool = false,
         service: PollServiceProviding = PollService.shared) {
        self.accentColor = accentColor
        self.inline = inline
        drafts = context.drafts
        _viewModel = StateObject(wrappedValue: context.drafts.draft(originalLanguage: context.originalLanguage) {
            PollComposeViewModel(
                conversationId: context.conversationId,
                originalLanguage: context.originalLanguage,
                service: service,
                mayCreate: context.mayCreate,
                onSent: context.onSent
            )
        })
    }

    var body: some View {
        chrome
            .tint(Color(hex: accentColor))
            .adaptiveOnChange(of: viewModel.failure) { _, failure in
                guard let failure else { return }
                HapticFeedback.error()
                UIAccessibility.post(notification: .announcement, argument: PollComposeCopy.failure(failure))
            }
    }

    @ViewBuilder
    private var chrome: some View {
        if inline {
            // En ligne (écran P5, #22785) : « Envoyer » ferme le formulaire au lieu de flotter dessus, et un
            // champ qui prend le clavier le dit au panneau, qui cède pour que le champ reste à l'écran.
            Form {
                formSections
                Section { inlineSendButton }
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
            }
            .scrollContentBackground(.hidden)
            .adaptiveOnChange(of: focused) { _, field in panelFieldFocus?(field != nil) }
            // Le panneau garde la page montée : quitter l'onglet rend le clavier, et le panneau sa détente.
            .adaptiveOnChange(of: isCurrentPage) { _, current in if !current { focused = nil } }
            .onDisappear { if focused != nil { panelFieldFocus?(false) } }
        } else {
            NavigationStack {
                form
                    .navigationTitle(PollComposeCopy.title)
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button(PollComposeCopy.cancel) {
                                drafts.clear(viewModel)
                                close()
                            }
                        }
                        ToolbarItem(placement: .confirmationAction) { sendButton }
                    }
            }
            .presentationDetents([.large])
            .presentationDragIndicator(.visible)
            .interactiveDismissDisabled(viewModel.isSending)
            .onAppear { focused = .question }
        }
    }

    private var form: some View {
        Form { formSections }
    }

    @ViewBuilder private var formSections: some View {
        questionSection
        optionsSection
        settingsSection
        failureSection
    }

    /// Une feuille se ferme ; un montage en ligne rend la main au panneau, jamais à l'écran qui le porte.
    private func close() {
        MeeshySheetClose.perform(host: hostClose, system: { dismiss() })
    }

    // MARK: - Question

    private var questionSection: some View {
        Section(PollComposeCopy.question) {
            TextField(PollComposeCopy.questionPlaceholder, text: $viewModel.question, axis: .vertical)
                .focused($focused, equals: .question)
                .accessibilityLabel(PollComposeCopy.question)
                .accessibilityIdentifier("poll.compose.question")
        }
    }

    // MARK: - Options

    private var optionsSection: some View {
        Section {
            ForEach(Array(viewModel.options.enumerated()), id: \.element.id) { index, option in
                optionRow(option, position: index + 1)
            }
            if viewModel.canAddOption {
                Button {
                    viewModel.addOption()
                } label: {
                    Label(PollComposeCopy.addOption, systemImage: "plus.circle.fill")
                }
                .accessibilityIdentifier("poll.compose.addOption")
            }
        } header: {
            Text(PollComposeCopy.options)
        } footer: {
            if let notice = viewModel.notice {
                Text(PollComposeCopy.notice(notice))
                    .foregroundStyle(MeeshyColors.error)
                    .accessibilityIdentifier("poll.compose.notice")
            }
        }
    }

    private func optionRow(_ option: PollDraftOption, position: Int) -> some View {
        HStack(spacing: MeeshySpacing.sm) {
            TextField(PollComposeCopy.option(position), text: optionText(option.id))
                .focused($focused, equals: .option(option.id))
                .accessibilityLabel(PollComposeCopy.option(position))
                .accessibilityIdentifier("poll.compose.option.\(position)")
            if viewModel.canRemoveOption {
                Button {
                    viewModel.removeOption(id: option.id)
                } label: {
                    Image(systemName: "minus.circle.fill")
                        .foregroundStyle(MeeshyColors.error)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(PollComposeCopy.removeOption(position))
                .accessibilityIdentifier("poll.compose.removeOption.\(position)")
            }
        }
    }

    private func optionText(_ id: UUID) -> Binding<String> {
        Binding(
            get: { viewModel.options.first { $0.id == id }?.text ?? "" },
            set: { viewModel.setOptionText($0, id: id) }
        )
    }

    // MARK: - Réglages

    private var settingsSection: some View {
        Section {
            Toggle(PollComposeCopy.multiple, isOn: $viewModel.multipleChoice)
                .accessibilityIdentifier("poll.compose.multiple")
            Toggle(PollComposeCopy.anonymous, isOn: $viewModel.anonymous)
                .accessibilityIdentifier("poll.compose.anonymous")
        }
    }

    // MARK: - Refus et envoi

    @ViewBuilder
    private var failureSection: some View {
        if let failure = viewModel.failure {
            Section {
                Label(PollComposeCopy.failure(failure), systemImage: "exclamationmark.triangle.fill")
                    .foregroundStyle(MeeshyColors.error)
                    .accessibilityIdentifier("poll.compose.failure")
            }
        }
    }

    /// Le bouton du kit, pleine largeur, en fin de formulaire : atteint au défilement, jamais posé sur une option.
    private var inlineSendButton: some View {
        MeeshyButton(PollComposeCopy.sendPoll, systemImage: "paperplane.fill", width: .fill, tint: Color(hex: accentColor),
                     isPending: viewModel.isSending, action: send)
            .disabled(!viewModel.canSend)
            .accessibilityIdentifier("poll.compose.send")
            .padding(.vertical, MeeshySpacing.sm)
    }

    private func send() {
        Task {
            guard await viewModel.send() else { return }
            drafts.clear(viewModel)
            HapticFeedback.success()
            close()
        }
    }

    @ViewBuilder
    private var sendButton: some View {
        if viewModel.isSending {
            ProgressView()
                .accessibilityLabel(PollComposeCopy.sending)
        } else {
            Button(PollComposeCopy.send, action: send)
            .fontWeight(.semibold)
            .disabled(!viewModel.canSend)
            .accessibilityIdentifier("poll.compose.send")
        }
    }
}

/// Le champ du sondage qui tient le clavier : la question ou une option.
enum PollComposeField: Hashable {
    case question
    case option(UUID)
}
