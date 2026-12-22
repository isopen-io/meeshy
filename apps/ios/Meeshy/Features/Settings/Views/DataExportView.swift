import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

struct DataExportView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.isPresented) private var isPresented
    @Environment(\.meeshyPanelDismiss) private var panelDismiss
    /// Retour operant dans les trois contextes de presentation : pile iPhone,
    /// panneau droit iPad (ni pile ni modale — d'ou l'inertie historique), sheet.
    private var back: PanelBackAction {
        PanelBackAction(isPresented: isPresented, dismiss: dismiss, panelDismiss: panelDismiss)
    }
    private var theme: ThemeManager { ThemeManager.shared }
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    @State private var selectedFormat: ExportFormat = .json
    @State private var includeMessages = true
    @State private var includeContacts = true
    @State private var isExporting = false
    @State private var exportComplete = false
    @State private var exportError: String?
    @State private var exportedData: Data?
    @State private var showShareSheet = false

    private let accentColor = MeeshyColors.infoHex
    private let exportService: DataExportServiceProviding

    init(exportService: DataExportServiceProviding = DataExportService.shared) {
        self.exportService = exportService
    }

    enum ExportFormat: String, CaseIterable, Identifiable {
        case json = "JSON"
        case csv = "CSV"

        var id: String { rawValue }

        var icon: String {
            switch self {
            case .json: return "doc.text"
            case .csv: return "tablecells"
            }
        }

        var apiValue: String {
            switch self {
            case .json: return "json"
            case .csv: return "csv"
            }
        }
    }

    var body: some View {
        ZStack {
            theme.backgroundGradient.ignoresSafeArea()

            // Retour en verre de l'en-tête partagé (#6481). `back()` reste le
            // geste : il ferme aussi le panneau droit iPad.
            CollapsibleHeaderPage(
                title: String(localized: "settings.data.export.title", defaultValue: "Export de données", bundle: .main),
                onBack: { back() },
                titleColor: theme.textPrimary,
                backArrowColor: Color(hex: accentColor),
                backgroundColor: theme.backgroundPrimary
            ) {
                exportContent
            }
        }
        .sheet(isPresented: $showShareSheet) {
            if let data = exportedData {
                ShareSheet(activityItems: [data])
            }
        }
    }

    // MARK: - Content

    private var exportContent: some View {
        VStack(spacing: MeeshySpacing.xl) {
            formatSection
            optionsSection
            if let error = exportError {
                errorBanner(message: error)
            }
            exportButton
            Spacer().frame(height: 40)
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.sm)
    }

    private var formatSection: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            SettingsSectionHeader(title: String(localized: "settings.data.export.section.format", defaultValue: "FORMAT", bundle: .main), icon: "doc.fill", color: accentColor)

            MeeshyChoiceTiles(
                label: String(localized: "settings.data.export.section.format", defaultValue: "FORMAT", bundle: .main),
                items: ExportFormat.allCases.map { MeeshyChoiceItem(id: $0.rawValue, title: $0.rawValue, systemImage: $0.icon) },
                selection: .single(selectedFormat.rawValue),
                content: .icon,
                format: .compact,
                tint: Color(hex: accentColor),
                onSelect: { selectedFormat = ExportFormat(rawValue: $0) ?? selectedFormat }
            )
        }
    }

    private var optionsSection: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            SettingsSectionHeader(title: String(localized: "settings.data.export.section.content", defaultValue: "Inclure", bundle: .main), icon: "checklist", tint: MeeshyColors.communityAccent)

            SettingsCard(tint: MeeshyColors.communityAccentHex) {
                toggleRow(title: String(localized: "settings.data.export.content.messages", defaultValue: "Messages", bundle: .main), icon: "bubble.left.fill", color: MeeshyColors.errorHex, isOn: $includeMessages)
                SettingsSeparator(tint: MeeshyColors.communityAccentHex)
                toggleRow(title: String(localized: "settings.data.export.content.contacts", defaultValue: "Contacts", bundle: .main), icon: "person.2.fill", color: MeeshyColors.brandPrimaryHex, isOn: $includeContacts)
            }
        }
    }

    private func toggleRow(title: String, icon: String, color: String, isOn: Binding<Bool>) -> some View {
        SettingsRow(icon: icon, title: title, color: color) {
            Toggle("", isOn: isOn)
                .labelsHidden()
                .tint(Color(hex: accentColor))
                .accessibilityLabel(title)
        }
    }

    private func errorBanner(message: String) -> some View {
        HStack(spacing: MeeshySpacing.sm) {
            Image(systemName: "exclamationmark.triangle.fill")
                .font(MeeshyFont.relative(MeeshyIconSize.sm))
                .foregroundStyle(MeeshyColors.error)
                .accessibilityHidden(true)
            Text(message)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                .foregroundStyle(MeeshyColors.error)
        }
        .padding(MeeshySpacing.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: MeeshyRadius.smPlus)
                .fill(MeeshyColors.error.opacity(0.1))
        )
        .accessibilityElement(children: .combine)
    }

    /// Le bouton du kit porte l'attente (isPending) et le résultat : terminé,
    /// il dit « Export terminé » en vert, à la place où l'on a appuyé.
    private var exportButton: some View {
        MeeshyButton(exportComplete
                     ? String(localized: "settings.data.export.button.done", defaultValue: "Export terminé", bundle: .main)
                     : String(localized: "settings.data.export.button.start", defaultValue: "Exporter mes données", bundle: .main),
                     systemImage: exportComplete ? "checkmark.circle.fill" : "square.and.arrow.up",
                     kind: .accent, width: .fill,
                     tint: exportComplete ? MeeshyColors.success : Color(hex: accentColor),
                     isPending: isExporting, action: performExport)
        .disabled(isExporting)
        .accessibilityHint(isExporting
            ? String(localized: "settings.data.export.hint.exporting", defaultValue: "Export en cours", bundle: .main)
            : String(localized: "settings.data.export.hint.start", defaultValue: "Lance l'export de vos données", bundle: .main))
    }

    // MARK: - Export Logic

    private func performExport() {
        isExporting = true
        exportError = nil
        exportComplete = false

        var types: [String] = ["profile"]
        if includeMessages { types.append("messages") }
        if includeContacts { types.append("contacts") }

        let format = selectedFormat.apiValue
        let service = exportService

        Task {
            do {
                let result = try await service.requestExport(format: format, types: types)
                let encoder = MeeshyCoders.encoder(.persistence)
                encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
                let jsonData = try encoder.encode(result)

                await MainActor.run {
                    exportedData = jsonData
                    isExporting = false
                    meeshyWithAnimation(MeeshyMotion.animation(named: .celebrate, reduce: false),
                                        reduced: MeeshyMotion.animation(.morph, reduce: true),
                                        reduceMotion: reduceMotion) {
                        exportComplete = true
                    }
                    HapticFeedback.success()
                    showShareSheet = true
                }
            } catch {
                await MainActor.run {
                    isExporting = false
                    exportError = error.localizedDescription
                    HapticFeedback.error()
                }
            }
        }
    }
}


