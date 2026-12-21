import SwiftUI

/// Le nombre posé en face d'un titre d'« En commun », du même grain que « Publications · 64 au total » (#25225).
struct ProfileInCommonTrailingTotal: View {
    let text: String

    var body: some View {
        Text(verbatim: text)
            .meeshyScaledFont(MeeshyFont.subheadSize)
            .foregroundStyle(.secondary)
            .monospacedDigit()
            .lineLimit(1)
    }
}
