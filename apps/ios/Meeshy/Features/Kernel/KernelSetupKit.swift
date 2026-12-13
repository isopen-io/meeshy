import MeeshySDK
import MeeshyUI
import SwiftUI

/// La page d'un écran de l'assistant : un titre, son contenu qui défile, et
/// la décision de l'écran en bas (une seule, plus un renvoi discret).
struct KernelSetupPage<Content: View>: View {
    var heading: String?
    let primary: String
    var disabledReason: String?
    let onPrimary: () -> Void
    var secondary: String?
    var onSecondary: (() -> Void)?
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(spacing: MeeshySpacing.sm) {
            ScrollView {
                VStack(alignment: .leading, spacing: MeeshySpacing.md) {
                    if let heading {
                        Text(heading).font(.title3.weight(.bold)).accessibilityAddTraits(.isHeader)
                    }
                    content()
                }
                .padding(.horizontal, MeeshySpacing.lg)
                .padding(.top, MeeshySpacing.sm)
            }
            MeeshyButton(primary, width: .fill, disabledReason: disabledReason, action: onPrimary)
                .padding(.horizontal, MeeshySpacing.lg)
            if let secondary, let onSecondary {
                MeeshyButton(secondary, kind: .text, width: .fill, action: onSecondary)
                    .padding(.horizontal, MeeshySpacing.lg)
            }
        }
        .padding(.bottom, MeeshySpacing.md)
    }
}

/// Une promesse ou un avertissement : un titre, une phrase.
struct KernelSetupCard: View {
    let title: String
    let detail: String

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title).font(.subheadline.weight(.semibold))
            Text(detail).font(.footnote).foregroundStyle(.secondary)
        }
        .padding(MeeshySpacing.mdPlus)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 16).fill(Color(.secondarySystemBackground)))
        .accessibilityElement(children: .combine)
    }
}

/// La jauge de solidité, en quatre segments.
struct KernelStrengthBar: View {
    let strength: Int
    let tint: Color

    var body: some View {
        HStack(spacing: 4) {
            ForEach(0..<4, id: \.self) { index in
                Capsule().fill(index < strength ? tint : Color.secondary.opacity(0.25)).frame(height: 4)
            }
        }
        .accessibilityHidden(true)
    }
}

/// La case à cocher de l'accord (N2a) : 44 pt, lue « coché » par VoiceOver.
struct KernelCheckboxStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        Button { configuration.isOn.toggle() } label: {
            Label(title: { configuration.label.multilineTextAlignment(.leading) }, icon: {
                Image(systemName: configuration.isOn ? "checkmark.square.fill" : "square")
                    .font(.title3)
                    .foregroundStyle(configuration.isOn ? MeeshyColors.indigo500 : .secondary)
                    .accessibilityHidden(true)
            })
            .labelStyle(KernelCheckboxLabelStyle())
            .frame(minHeight: MeeshyControlSize.tapTarget, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(configuration.isOn ? .isSelected : [])
    }
}

/// La case en tête de son texte, alignée sur sa première ligne.
private struct KernelCheckboxLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(alignment: .top, spacing: MeeshySpacing.md) {
            configuration.icon
            configuration.title
        }
    }
}

/// Le (i) de chaque écran : son explication, en feuille.
struct KernelSetupInfoSheet: View {
    let step: KernelSetupFlow.Step
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                Text(KernelSetupCopy.explanation(step))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(MeeshySpacing.lg)
            }
            .navigationTitle(KernelSetupCopy.info)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(KernelSetupCopy.close) { dismiss() } } }
        }
        .presentationDetents([.medium])
    }
}
