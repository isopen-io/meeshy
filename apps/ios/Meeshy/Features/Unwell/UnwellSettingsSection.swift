import SwiftUI
import MeeshySDK
import MeeshyUI

/// La section « Prévenir mes Sangs si je ne me sens pas bien » de Moi (#18749) : l'interrupteur d'accord (jamais
/// pré-coché), le geste en un toucher, et le texte clair — ce qui part, à qui, combien de temps, comment l'arrêter.
struct UnwellSettingsSection: View {
    let accentColor: String
    @StateObject private var viewModel = UnwellSettingsViewModel(service: UnwellService.shared, center: .shared)

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            SettingsSectionHeader(title: UnwellWording.sectionTitle, icon: UnwellWording.iconName, color: MeeshyColors.tileAmethystHex)
            SettingsCard(tint: MeeshyColors.tileAmethystHex) {
                consentRow
                if viewModel.isMinor {
                    UnwellNoticeRow(text: UnwellWording.consentMinor, identifier: "unwell.consent.minor")
                } else if viewModel.needsReconsent {
                    UnwellNoticeRow(text: UnwellWording.consentStale, identifier: "unwell.consent.stale")
                }
                if viewModel.settings != nil, !viewModel.isMinor {
                    TimelineView(.periodic(from: .now, by: 60)) { context in
                        UnwellGestureRow(
                            openSince: viewModel.declaration.flatMap { $0.isOpen(at: context.date) ? $0.since : nil },
                            now: context.date,
                            isWorking: viewModel.isWorking,
                            accentColor: accentColor,
                            declare: { Task { await viewModel.declare() } },
                            feelBetter: { Task { await viewModel.feelBetter() } }
                        )
                    }
                }
                MeeshyNoteList(items: [
                    MeeshyNoteItem(systemImage: "paperplane", text: UnwellWording.consentWhat),
                    MeeshyNoteItem(systemImage: "person.2", text: UnwellWording.consentWho),
                    MeeshyNoteItem(systemImage: "clock", text: UnwellWording.consentHowLong),
                    MeeshyNoteItem(systemImage: "hand.raised", text: UnwellWording.consentWithdraw),
                ], size: .compact)
                .padding(.horizontal, MeeshySpacing.md)
                .padding(.bottom, MeeshySpacing.sm)
            }
        }
        .task { await viewModel.load() }
        .sheet(isPresented: $viewModel.isConsentSheetPresented, onDismiss: { viewModel.cancelConsent() }) {
            UnwellConsentSheet(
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
            icon: UnwellWording.iconName,
            title: UnwellWording.globalTitle,
            subtitle: UnwellWording.globalSubtitle,
            color: MeeshyColors.tileAmethystHex
        ) {
            if viewModel.settings != nil, !viewModel.isMinor {
                Toggle("", isOn: Binding(
                    get: { viewModel.isConsented },
                    set: { value in Task { await viewModel.toggle(value) } }
                ))
                .labelsHidden()
                .tint(Color(hex: accentColor))
                .accessibilityLabel(UnwellWording.sectionTitle)
                .accessibilityIdentifier("unwell.consent.toggle")
            }
        }
    }
}

/// Le geste : « Je ne me sens pas bien », ou, une fois déclaré, « Tes Sangs sont prévenus depuis 14:10 » et « Ça va
/// mieux » à sa place. Feuille sans singleton : elle ne reçoit que des valeurs et deux actions.
private struct UnwellGestureRow: View {
    let openSince: Date?
    let now: Date
    let isWorking: Bool
    let accentColor: String
    let declare: () -> Void
    let feelBetter: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            if let openSince {
                Label {
                    Text(UnwellWording.ownSince(openSince, now: now))
                } icon: {
                    Image(systemName: UnwellWording.iconName).accessibilityHidden(true)
                }
                .font(.footnote.weight(.semibold))
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("unwell.own.since")
                gestureButton(UnwellWording.feelBetter, systemImage: "checkmark.circle", hint: UnwellWording.feelBetterHint,
                              identifier: "unwell.gesture.better", action: feelBetter)
            } else {
                gestureButton(UnwellWording.declare, systemImage: UnwellWording.gestureIconName, hint: UnwellWording.declareHint,
                              identifier: "unwell.gesture.declare", action: declare)
            }
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.xs)
    }

    private func gestureButton(_ title: String, systemImage: String, hint: String, identifier: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: systemImage)
                .font(.headline)
                .frame(maxWidth: .infinity, minHeight: MeeshyControlSize.tapTarget)
        }
        .buttonStyle(.borderedProminent)
        .tint(Color(hex: accentColor))
        .disabled(isWorking)
        .accessibilityHint(hint)
        .accessibilityIdentifier(identifier)
    }
}

/// Une phrase qui explique pourquoi l'interrupteur ne s'offre pas (moins de 15 ans) ou pourquoi l'accord se relit.
private struct UnwellNoticeRow: View {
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
private struct UnwellConsentSheet: View {
    let accept: () -> Void
    let cancel: () -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: MeeshySpacing.lg) {
                    Image(systemName: UnwellWording.iconName)
                        .font(.largeTitle)
                        .foregroundStyle(MeeshyColors.indigo500)
                        .accessibilityHidden(true)
                    Text(UnwellWording.consentTitle)
                        .font(.title2.weight(.bold))
                        .accessibilityAddTraits(.isHeader)
                    ForEach(paragraphs, id: \.self) { paragraph in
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
                        Text(UnwellWording.consentAccept)
                            .font(.headline)
                            .frame(maxWidth: .infinity, minHeight: MeeshyControlSize.tapTarget)
                    }
                    .buttonStyle(.borderedProminent)
                    .accessibilityIdentifier("unwell.consent.accept")
                    Button(action: cancel) {
                        Text(UnwellWording.consentCancel)
                            .frame(maxWidth: .infinity, minHeight: MeeshyControlSize.tapTarget)
                    }
                    .accessibilityIdentifier("unwell.consent.cancel")
                }
                .padding(MeeshySpacing.lg)
                .background(.bar)
            }
        }
        .accessibilityIdentifier("unwell.consent.sheet")
    }

    private var paragraphs: [String] {
        [
            UnwellWording.consentWhat,
            UnwellWording.consentWho,
            UnwellWording.consentHowLong,
            UnwellWording.consentNotEmergency,
            UnwellWording.consentWithdraw,
        ]
    }
}
