import SwiftUI
import MeeshySDK
import MeeshyUI

/// La section « Partager mes pas du jour » de Moi (#18750) : l'interrupteur d'accord (jamais pré-coché) et le texte
/// clair — ce qui part, à qui, combien de temps, ce que le serveur voit, comment l'arrêter. Aucun geste.
struct DailyActivitySettingsSection: View {
    let accentColor: String
    @StateObject private var viewModel = DailyActivitySettingsViewModel(
        service: DailyActivityService.shared,
        consentChanged: { DailyActivityCenter.shared.consentChanged($0) }
    )

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            SettingsSectionHeader(title: DailyActivityWording.sectionTitle, icon: DailyActivityWording.iconName,
                                  color: MeeshyColors.tileEmeraldHex)
            SettingsCard(tint: MeeshyColors.tileEmeraldHex) {
                consentRow
                if viewModel.isMinor {
                    DailyActivityNoticeRow(text: DailyActivityWording.consentMinor, identifier: "dailyActivity.consent.minor")
                } else if viewModel.needsReconsent {
                    DailyActivityNoticeRow(text: DailyActivityWording.consentStale, identifier: "dailyActivity.consent.stale")
                }
                MeeshyNoteList(items: DailyActivityConsentText.notes, size: .compact)
                    .padding(.horizontal, MeeshySpacing.md)
                    .padding(.bottom, MeeshySpacing.sm)
            }
        }
        .task { await viewModel.load() }
        .sheet(isPresented: $viewModel.isConsentSheetPresented, onDismiss: { viewModel.cancelConsent() }) {
            DailyActivityConsentSheet(
                accept: { Task { await viewModel.accept() } },
                cancel: { viewModel.cancelConsent() }
            )
        }
        .adaptiveOnChange(of: viewModel.notice) { _, new in
            guard let new else { return }
            FeedbackToastManager.shared.showError(new)
            viewModel.notice = nil
        }
    }

    @ViewBuilder
    private var consentRow: some View {
        SettingsRow(
            icon: DailyActivityWording.iconName,
            title: DailyActivityWording.globalTitle,
            subtitle: DailyActivityWording.globalSubtitle,
            color: MeeshyColors.tileEmeraldHex
        ) {
            if viewModel.settings != nil {
                Toggle("", isOn: Binding(
                    get: { viewModel.isConsented },
                    set: { value in Task { await viewModel.toggle(value) } }
                ))
                .labelsHidden()
                .tint(Color(hex: accentColor))
                .disabled(viewModel.isMinor)
                .accessibilityLabel(DailyActivityWording.sectionTitle)
                .accessibilityIdentifier("dailyActivity.consent.toggle")
            }
        }
    }
}

/// Le texte d'accord, en notes (section) comme en paragraphes (feuille) : une seule liste, dans un seul ordre.
private enum DailyActivityConsentText {
    static var notes: [MeeshyNoteItem] {
        [
            MeeshyNoteItem(systemImage: "figure.walk", text: DailyActivityWording.consentWhat),
            MeeshyNoteItem(systemImage: "person.2", text: DailyActivityWording.consentWho),
            MeeshyNoteItem(systemImage: "clock", text: DailyActivityWording.consentHowLong),
            MeeshyNoteItem(systemImage: "server.rack", text: DailyActivityWording.consentServer),
            MeeshyNoteItem(systemImage: "hand.raised", text: DailyActivityWording.consentWithdraw),
        ]
    }

    static var paragraphs: [String] { notes.map(\.text) }
}

/// Une phrase qui explique pourquoi l'interrupteur est grisé (moins de 15 ans) ou pourquoi l'accord se relit.
private struct DailyActivityNoticeRow: View {
    let text: String
    let identifier: String

    var body: some View {
        HStack(alignment: .top, spacing: MeeshySpacing.md) {
            Image(systemName: "info.circle")
                .foregroundStyle(MeeshyColors.info)
                .accessibilityHidden(true)
            Text(text)
                .font(.footnote)
                .frame(maxWidth: .infinity, alignment: .leading)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, MeeshySpacing.md)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(identifier)
    }
}

/// Le texte d'accord, lu AVANT d'accepter : chaque paragraphe répond à une question, rien n'est coché d'avance.
private struct DailyActivityConsentSheet: View {
    let accept: () -> Void
    let cancel: () -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: MeeshySpacing.lg) {
                    Image(systemName: DailyActivityWording.iconName)
                        .font(.largeTitle)
                        .foregroundStyle(MeeshyColors.indigo500)
                        .accessibilityHidden(true)
                    Text(DailyActivityWording.consentTitle)
                        .font(.title2.weight(.bold))
                        .accessibilityAddTraits(.isHeader)
                    ForEach(DailyActivityConsentText.paragraphs, id: \.self) { paragraph in
                        Text(paragraph)
                            .font(.body)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(MeeshySpacing.xl)
            }
            .safeAreaInset(edge: .bottom) {
                VStack(spacing: MeeshySpacing.sm) {
                    Button(action: accept) {
                        Text(DailyActivityWording.consentAccept)
                            .font(.headline)
                            .frame(maxWidth: .infinity, minHeight: MeeshyControlSize.tapTarget)
                    }
                    .buttonStyle(.borderedProminent)
                    .accessibilityIdentifier("dailyActivity.consent.accept")
                    Button(action: cancel) {
                        Text(DailyActivityWording.consentCancel)
                            .frame(maxWidth: .infinity, minHeight: MeeshyControlSize.tapTarget)
                    }
                    .accessibilityIdentifier("dailyActivity.consent.cancel")
                }
                .padding(MeeshySpacing.lg)
                .background(.bar)
            }
        }
        .accessibilityIdentifier("dailyActivity.consent.sheet")
    }
}
