import SwiftUI

/// Les repères qu'un onglet donne à la poignée de défilement rapide : la liste,
/// le repère que la liste montre (`current`), le nom de la poignée pour
/// VoiceOver et le saut que l'onglet fait vers un repère. L'onglet fournit les
/// repères ; la poignée est celle du panneau (loi 1).
public struct MeeshyAddPanelMarks {
    public let marks: [MeeshyAddPanelMark]
    public let current: String?
    public let label: String
    public let onJump: (MeeshyAddPanelMark) -> Void

    public init(marks: [MeeshyAddPanelMark],
                current: String?,
                label: String,
                onJump: @escaping (MeeshyAddPanelMark) -> Void) {
        self.marks = marks
        self.current = current
        self.label = label
        self.onJump = onJump
    }

    /// Le rang du repère que la liste montre ; `nil` s'il n'en montre aucun servi.
    public var currentIndex: Int? {
        current.flatMap { id in marks.firstIndex { $0.id == id } }
    }

    /// Le repère où mène un pas de VoiceOver, depuis celui que la liste montre.
    public func stepped(forward: Bool) -> MeeshyAddPanelMark? {
        MeeshyAddPanelScrollRule.stepped(from: currentIndex, count: marks.count, forward: forward).map { marks[$0] }
    }
}

/// **La poignée de défilement rapide (K56)**, dans la marge droite d'une liste
/// longue : une piste fine, ses sections (les années) le long d'elle, un
/// curseur à la place du repère courant. Tirée, elle saute de
/// repère en repère et une bulle annonce celui sous le doigt ; VoiceOver la règle
/// d'un repère à la fois. Moins de deux repères : rien.
public struct MeeshyAddPanelScroller: View {
    private let marks: MeeshyAddPanelMarks
    private let tint: Color

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    @State private var dragged: Int?

    public init(marks: MeeshyAddPanelMarks, tint: Color) {
        self.marks = marks
        self.tint = tint
    }

    public var body: some View {
        if MeeshyAddPanelScrollRule.showsHandle(markCount: marks.marks.count) {
            GeometryReader { proxy in
                track(height: proxy.size.height)
            }
            .frame(width: MeeshyAddPanelScrollRule.touchWidth)
            .accessibilityElement()
            .accessibilityLabel(marks.label)
            .accessibilityValue(shownIndex.map { marks.marks[$0].label } ?? "")
            .accessibilityAdjustableAction { direction in
                switch direction {
                case .increment: step(forward: true)
                case .decrement: step(forward: false)
                @unknown default: break
                }
            }
        }
    }

    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    private var shownIndex: Int? {
        MeeshyAddPanelScrollRule.shown(dragged: dragged, current: marks.currentIndex, count: marks.marks.count)
    }

    /// La piste au bord droit de la marge, les sections (les années) à sa
    /// gauche, dans la marge : rien ne déborde sur la liste.
    private func track(height: CGFloat) -> some View {
        let fraction = shownIndex.map { MeeshyAddPanelScrollRule.fraction(ofIndex: $0, count: marks.marks.count) } ?? 0
        let offset = max(0, height - MeeshyAddPanelScrollRule.thumbHeight) * fraction
        return ZStack(alignment: .topTrailing) {
            Capsule()
                .fill(MeeshyColors.controlFill(isDark: colorScheme == .dark))
                .frame(width: MeeshyAddPanelScrollRule.trackWidth)
                .frame(maxHeight: .infinity)
                .padding(.trailing, Self.trackInset)
            Capsule()
                .fill(tint)
                .frame(width: MeeshyAddPanelScrollRule.thumbWidth, height: MeeshyAddPanelScrollRule.thumbHeight)
                .padding(.trailing, Self.trackInset - (MeeshyAddPanelScrollRule.thumbWidth - MeeshyAddPanelScrollRule.trackWidth) / 2)
                .offset(y: offset)
            sections(height: height)
        }
        .frame(width: MeeshyAddPanelScrollRule.touchWidth, height: height)
        .contentShape(Rectangle())
        .overlay(alignment: .topTrailing) { bubble(offset: offset) }
        .gesture(drag(height: height))
    }

    private static let trackInset: CGFloat = 4
    /// Ce qui reste de la marge à gauche de la piste, pour une année.
    private static let sectionWidth = MeeshyAddPanelScrollRule.touchWidth - trackInset - MeeshyAddPanelScrollRule.trackWidth - 1

    private func sections(height: CGFloat) -> some View {
        let lineHeight = MeeshyFont.microSize + 2
        let placed = MeeshyAddPanelScrollRule.sections(marks.marks.map(\.section), height: max(0, height - lineHeight))
        return ForEach(placed, id: \.label) { section in
            Text(section.label)
                .font(MeeshyFont.relative(MeeshyFont.microSize, weight: .medium))
                .foregroundStyle(Color.secondary)
                .lineLimit(1)
                .minimumScaleFactor(0.5)
                // Une année tient dans la marge ou ne se lit pas ; la bulle, elle, suit le texte.
                .dynamicTypeSize(...DynamicTypeSize.large)
                .frame(width: Self.sectionWidth, alignment: .trailing)
                .offset(x: -(Self.trackInset + MeeshyAddPanelScrollRule.trackWidth + 1), y: section.fraction * max(0, height - lineHeight))
                .accessibilityHidden(true)
        }
    }

    @ViewBuilder
    private func bubble(offset: CGFloat) -> some View {
        if let dragged, marks.marks.indices.contains(dragged) {
            Text(marks.marks[dragged].label)
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                .foregroundStyle(Color.white)
                .lineLimit(1)
                .padding(.horizontal, MeeshySpacing.smPlus)
                .padding(.vertical, MeeshySpacing.xsPlus)
                .background(Capsule().fill(tint))
                .fixedSize()
                .offset(x: -(MeeshyAddPanelScrollRule.touchWidth + MeeshySpacing.xs), y: offset)
                .transition(.opacity)
                .accessibilityHidden(true)
        }
    }

    private func drag(height: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { value in
                guard let index = MeeshyAddPanelScrollRule.index(atLocation: value.location.y, height: height,
                                                                 count: marks.marks.count),
                      index != dragged else { return }
                dragged = index
                marks.onJump(marks.marks[index])
            }
            .onEnded { _ in
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) { dragged = nil }
            }
    }

    private func step(forward: Bool) {
        guard let next = marks.stepped(forward: forward) else { return }
        marks.onJump(next)
    }
}
