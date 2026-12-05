import SwiftUI
import MeeshySDK
import MeeshyUI

/// La section « Dispo pour un appel » de Moi (#18743) : deux choix d'un toucher, ou, une fois posé, « Dispo jusqu'à
/// 18:30 » et « Plus dispo » ; et la phrase qui dit qui le voit et que ça s'éteint tout seul.
struct CallAvailabilitySettingsSection: View {
    let accentColor: String
    @StateObject private var viewModel = CallAvailabilitySettingsViewModel(center: .shared)

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            SettingsSectionHeader(title: CallAvailabilityWording.sectionTitle, icon: CallAvailabilityWording.iconName,
                                  color: MeeshyColors.tileEmeraldHex)
            SettingsCard(tint: MeeshyColors.tileEmeraldHex) {
                TimelineView(.periodic(from: .now, by: 30)) { context in
                    CallAvailabilityGestureRow(
                        openUntil: viewModel.window.flatMap { $0.isOpen(at: context.date) ? $0.until : nil },
                        now: context.date,
                        isWorking: viewModel.isWorking,
                        accentColor: accentColor,
                        choose: { duration in Task { await viewModel.choose(duration) } },
                        end: { Task { await viewModel.end() } }
                    )
                }
                MeeshyNoteList(items: [
                    MeeshyNoteItem(systemImage: "person.2", text: CallAvailabilityWording.explanation),
                ], size: .compact)
                .padding(.horizontal, MeeshySpacing.md)
                .padding(.bottom, MeeshySpacing.sm)
            }
        }
        .task { await viewModel.load() }
        .adaptiveOnChange(of: viewModel.notice) { _, new in
            guard let new else { return }
            FeedbackToastManager.shared.showError(new)
            viewModel.notice = nil
        }
        .accessibilityIdentifier("callAvailability.settings")
    }
}

/// Le geste : « 1 heure » et, s'il finit à minuit, « Ce soir » (#21597) ; ou, une fois posé, « Dispo jusqu'à 18:30 » et « Plus dispo » à leur place.
/// Feuille sans singleton : elle ne reçoit que des valeurs et deux actions.
private struct CallAvailabilityGestureRow: View {
    let openUntil: Date?
    let now: Date
    let isWorking: Bool
    let accentColor: String
    let choose: (CallAvailabilityDuration) -> Void
    let end: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            if let openUntil {
                Label {
                    Text(CallAvailabilityWording.ownLine(until: openUntil, now: now))
                } icon: {
                    Image(systemName: CallAvailabilityWording.iconName).accessibilityHidden(true)
                }
                .font(.footnote.weight(.semibold))
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("callAvailability.own.until")
                gestureButton(CallAvailabilityWording.end, systemImage: "phone.down", hint: CallAvailabilityWording.endHint,
                              identifier: "callAvailability.end", prominent: false, action: end)
            } else {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: MeeshySpacing.sm) { choices }
                    VStack(spacing: MeeshySpacing.sm) { choices }
                }
            }
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.xs)
    }

    @ViewBuilder
    private var choices: some View {
        gestureButton(CallAvailabilityWording.hour, systemImage: "clock", hint: CallAvailabilityWording.hourHint,
                      identifier: "callAvailability.choice.hour", prominent: true, action: { choose(.hour) })
        if CallAvailabilityDisplay.offersEvening(now: now, timeZone: .current) {
            gestureButton(CallAvailabilityWording.evening, systemImage: "moon", hint: CallAvailabilityWording.eveningHint,
                          identifier: "callAvailability.choice.evening", prominent: true, action: { choose(.evening) })
        }
    }

    @ViewBuilder
    private func gestureButton(_ title: String, systemImage: String, hint: String, identifier: String,
                               prominent: Bool, action: @escaping () -> Void) -> some View {
        let label = Label(title, systemImage: systemImage)
            .font(.headline)
            .frame(maxWidth: .infinity, minHeight: MeeshyControlSize.tapTarget)
        Group {
            if prominent {
                Button(action: action) { label }.buttonStyle(.borderedProminent)
            } else {
                Button(action: action) { label }.buttonStyle(.bordered)
            }
        }
        .tint(Color(hex: accentColor))
        .disabled(isWorking)
        .accessibilityHint(hint)
        .accessibilityIdentifier(identifier)
    }
}
