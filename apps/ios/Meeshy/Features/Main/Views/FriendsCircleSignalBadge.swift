import SwiftUI
import MeeshySDK
import MeeshyUI

struct FriendsCircleSignalBadge: View, Equatable {
    let levels: [RelationLevel]

    @State private var tick = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    nonisolated static func == (lhs: FriendsCircleSignalBadge, rhs: FriendsCircleSignalBadge) -> Bool {
        lhs.levels == rhs.levels
    }

    static func symbol(of level: RelationLevel) -> String {
        PersonLocationCard.circleSymbol(level)
    }

    var body: some View {
        ZStack {
            if let level = FriendsCircleSignals.shown(levels, tick: tick) {
                MeeshyBadge(.glyph, leading: .systemImage(Self.symbol(of: level)), surface: .solid,
                            tint: CircleLevelColor.color(for: level), size: .s18)
                    .id(level)
                    .transition(.opacity)
            }
        }
        .accessibilityHidden(true)
        .allowsHitTesting(false)
        .task(id: levels) { await turn() }
    }

    private func turn() async {
        tick = 0
        guard levels.count > 1 else { return }
        while !Task.isCancelled {
            do { try await Task.sleep(for: .seconds(FriendsCircleSignals.rotationSeconds)) } catch { return }
            withAnimation(reduceMotion ? nil : MeeshyMotion.animation(.morph, reduce: false)) { tick += 1 }
        }
    }
}
