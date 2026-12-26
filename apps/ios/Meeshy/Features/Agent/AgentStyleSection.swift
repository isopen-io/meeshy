import SwiftUI
import MeeshySDK
import MeeshyUI

/// « Sa façon de répondre » : ton, longueur, langue, ce qui intéresse la personne et ce que l'agent doit éviter. Aucun
/// réglage n'est obligatoire. Feuille sans singleton d'état : elle reçoit les réglages et rend UN changement à la fois.
struct AgentStyleSection: View {
    let settings: AgentSettings
    let change: (AgentSettingsChange) -> Void

    private let tint = MeeshyColors.indigo400Hex

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            SettingsSectionHeader(title: AgentWording.styleSection, icon: "slider.horizontal.3", color: tint)
            SettingsCard(tint: tint) {
                toneRow
                SettingsSeparator(tint: tint)
                lengthRow
                SettingsSeparator(tint: tint)
                languageRow
            }
            AgentTopicsCard(
                title: AgentWording.interestsTitle, placeholder: AgentWording.interestsPlaceholder, icon: "heart.fill",
                tint: MeeshyColors.successHex, topics: settings.interests, identifier: "agent.interests"
            ) { change(.interests($0)) }
            AgentTopicsCard(
                title: AgentWording.avoidTitle, placeholder: AgentWording.avoidPlaceholder, icon: "nosign",
                tint: MeeshyColors.warningHex, topics: settings.avoid, identifier: "agent.avoid"
            ) { change(.avoid($0)) }
        }
    }

    private var toneRow: some View {
        SettingsRow(icon: "face.smiling", title: AgentWording.toneTitle, color: tint) {
            Picker(AgentWording.toneTitle, selection: Binding(get: { settings.tone }, set: { change(.tone($0)) })) {
                ForEach(AgentTone.allCases, id: \.self) { Text(AgentWording.tone($0)).tag($0) }
            }
            .pickerStyle(.menu)
            .accessibilityIdentifier("agent.tone")
        }
    }

    private var lengthRow: some View {
        SettingsRow(icon: "text.alignleft", title: AgentWording.lengthTitle, color: tint) {
            Picker(AgentWording.lengthTitle, selection: Binding(get: { settings.length }, set: { change(.length($0)) })) {
                ForEach(AgentReplyLength.allCases, id: \.self) { Text(AgentWording.length($0)).tag($0) }
            }
            .pickerStyle(.menu)
            .accessibilityIdentifier("agent.length")
        }
    }

    private var languageRow: some View {
        SettingsRow(icon: "globe", title: AgentWording.languageTitle, color: tint) {
            Picker(AgentWording.languageTitle, selection: Binding(get: { settings.language }, set: { change(.language($0)) })) {
                Text(AgentWording.languageOfMessage).tag(String?.none)
                ForEach(LanguageData.allLanguagesCommonFirst, id: \.code) { language in
                    Text(verbatim: language.nativeName).tag(String?.some(language.code))
                }
            }
            .pickerStyle(.menu)
            .accessibilityIdentifier("agent.language")
        }
    }
}

/// Une liste de sujets : ce qui est écrit, une croix pour retirer, un champ pour ajouter. Un sujet que la passerelle
/// refuserait ne part pas : le bouton s'éteint et la règle se lit dessous.
struct AgentTopicsCard: View {
    let title: String
    let placeholder: String
    let icon: String
    let tint: String
    let topics: [String]
    let identifier: String
    let save: ([String]) -> Void

    @State private var draft = ""
    private var theme: ThemeManager { ThemeManager.shared }
    private var extended: [String]? { AgentTopicRule.adding(draft, to: topics) }
    private var isRefused: Bool { extended == nil && !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        SettingsCard(tint: tint) {
            SettingsRow(icon: icon, title: title, color: tint) { EmptyView() }
            ForEach(topics, id: \.self) { topicRow($0) }
            if topics.count < AgentTopicRule.maxCount { field }
            if isRefused { AgentLine(text: AgentWording.topicLimits, systemImage: "info.circle") }
        }
    }

    private func topicRow(_ topic: String) -> some View {
        HStack(spacing: MeeshySpacing.sm) {
            Text(verbatim: topic)
                .font(.body)
                .foregroundStyle(theme.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button { save(topics.filter { $0 != topic }) } label: {
                Image(systemName: "xmark.circle.fill")
                    .foregroundStyle(theme.textMuted)
                    .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(AgentWording.removeTopic(topic))
        }
        .padding(.leading, MeeshySpacing.lg)
        .padding(.trailing, MeeshySpacing.xs)
    }

    private var field: some View {
        HStack(spacing: MeeshySpacing.sm) {
            TextField(placeholder, text: $draft)
                .font(.body)
                .submitLabel(.done)
                .onSubmit(add)
                .frame(minHeight: MeeshyControlSize.tapTarget)
                .accessibilityLabel(title)
                .accessibilityIdentifier("\(identifier).field")
            Button(action: add) {
                Image(systemName: "plus.circle.fill")
                    .foregroundStyle(MeeshyColors.brandPrimary)
                    .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(extended == nil)
            .accessibilityLabel(AgentWording.addTopic)
            .accessibilityIdentifier("\(identifier).add")
        }
        .padding(.leading, MeeshySpacing.lg)
        .padding(.trailing, MeeshySpacing.xs)
    }

    private func add() {
        guard let extended else { return }
        draft = ""
        save(extended)
    }
}

/// Une phrase d'état sous une rangée.
struct AgentLine: View {
    let text: String
    let systemImage: String

    var body: some View {
        Label(text, systemImage: systemImage)
            .font(.footnote)
            .foregroundStyle(ThemeManager.shared.textSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.vertical, MeeshySpacing.sm)
    }
}

/// Rien en mémoire et la lecture n'a pas abouti : la cause et « Réessayer ».
struct AgentLoadFailure: View {
    let retry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            MeeshyNote(AgentWording.loadFailed, kind: .warn)
            Button(AgentWording.retry, action: retry)
                .buttonStyle(.bordered)
                .frame(minHeight: MeeshyControlSize.tapTarget)
                .accessibilityIdentifier("agent.retry")
        }
    }
}

/// Première ouverture, rien en mémoire : la forme de l'écran, jamais un rond qui tourne.
struct AgentSettingsSkeleton: View {
    var body: some View {
        VStack(spacing: MeeshySpacing.lg) {
            ForEach(0..<3, id: \.self) { _ in
                MeeshySkeleton(shape: .card(aspect: 3.2, radius: Double(MeeshyRadius.lg)))
            }
        }
    }
}
