import SwiftUI

/// La sortie d'un panneau étendu : une croix au bout de sa zone de titre, la même sur tous ses onglets.
public struct MeeshyPanelExit {
    public let label: String
    public let perform: () -> Void

    public init(label: String, perform: @escaping () -> Void) {
        self.label = label
        self.perform = perform
    }
}

private struct MeeshyPanelExitKey: EnvironmentKey {
    static var defaultValue: MeeshyPanelExit? { nil }
}

public extension EnvironmentValues {
    /// La sortie que pose une page qui dessine elle-même sa zone de titre ; `nil`, le panneau n'est pas étendu.
    var meeshyPanelExit: MeeshyPanelExit? {
        get { self[MeeshyPanelExitKey.self] }
        set { self[MeeshyPanelExitKey.self] = newValue }
    }
}

public struct MeeshyPanelExitButton: View {
    private let exit: MeeshyPanelExit
    private let tint: Color

    public init(_ exit: MeeshyPanelExit, tint: Color = MeeshyColors.brandPrimary) {
        self.exit = exit
        self.tint = tint
    }

    public var body: some View {
        Button(action: exit.perform) {
            Image(systemName: "xmark")
                .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                .foregroundStyle(tint)
                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(exit.label)
    }
}
