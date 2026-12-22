import SwiftUI
import MeeshySDK

public struct LanguageOption: Identifiable {
    public let id: String
    public let name: String
    public let flag: String

    public init(id: String, name: String, flag: String) {
        self.id = id; self.name = name; self.flag = flag
    }
}

public struct LanguageSelector: View {
    let title: String
    @Binding var selectedId: String
    let languages: [LanguageOption]

    @State private var isExpanded = false

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    private var theme: ThemePalette { ThemePalette(colorScheme: colorScheme) }
    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    public init(title: String, selectedId: Binding<String>, languages: [LanguageOption]? = nil) {
        self.title = title
        self._selectedId = selectedId
        self.languages = languages ?? Self.defaultLanguages
    }

    // Derived from the single translation base (LanguageData), common languages
    // first then the rest — the onboarding content-language picker offers every
    // supported language (searchable). No hardcoded list, no spelling drift.
    public static let defaultLanguages: [LanguageOption] = LanguageData.allLanguagesCommonFirst.map {
        LanguageOption(id: $0.code, name: $0.nativeName, flag: $0.flag)
    }

    private var selected: LanguageOption? {
        languages.first { $0.id == selectedId }
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xsPlus) {
            Text(title)
                .font(.caption)
                .foregroundStyle(.secondary)

            Button {
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                    isExpanded.toggle()
                }
            } label: {
                HStack {
                    if let sel = selected {
                        Text("\(sel.flag) \(sel.name)")
                            .foregroundStyle(theme.textPrimary)
                    } else {
                        Text(String(localized: "auth.languageSelector.placeholder", defaultValue: "Choisir...", bundle: .module))
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    Image(systemName: "chevron.down")
                        .rotationEffect(.degrees(isExpanded ? 180 : 0))
                        .foregroundStyle(.secondary)
                }
                .padding(.horizontal, MeeshySpacing.lg)
                .padding(.vertical, MeeshySpacing.mdPlus)
                .background(
                    RoundedRectangle(cornerRadius: MeeshyRadius.md)
                        .fill(theme.inputBackground)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: MeeshyRadius.md)
                        .strokeBorder(theme.inputBorder.opacity(MeeshyOpacity.medium), lineWidth: 1)
                )
            }
            .buttonStyle(.plain)

            if isExpanded {
                ScrollView {
                    LazyVStack(spacing: MeeshySpacing.xxs) {
                        ForEach(languages) { lang in
                            Button {
                                selectedId = lang.id
                                meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                                    isExpanded = false
                                }
                            } label: {
                                HStack {
                                    Text("\(lang.flag) \(lang.name)")
                                        .foregroundStyle(theme.textPrimary)
                                    Spacer()
                                    if lang.id == selectedId {
                                        Image(systemName: "checkmark")
                                            .foregroundStyle(MeeshyColors.brandPrimary)
                                    }
                                }
                                .padding(.horizontal, MeeshySpacing.lg)
                                .padding(.vertical, MeeshySpacing.smPlus)
                                .background(
                                    lang.id == selectedId ?
                                        MeeshyColors.brandPrimary.opacity(MeeshyOpacity.light) :
                                        Color.clear
                                )
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .frame(maxHeight: 250)
                .background(
                    RoundedRectangle(cornerRadius: MeeshyRadius.md)
                        .fill(theme.inputBackground)
                )
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.md))
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
    }
}
