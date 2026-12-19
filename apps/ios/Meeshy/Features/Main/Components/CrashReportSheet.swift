import SwiftUI
import MeeshyUI

/// The visible part of a report. `details` carries the raw MetricKit JSON
/// (up to 10 MB for a hang): laying it out in a `Text` froze the main thread
/// (#22106). The sheet shows this bounded excerpt; the share carries it all.
nonisolated enum CrashReportExcerpt {
    static let defaultLimit = 4_096
    static let truncationMark = "\n[…]"

    static func make(details: String, limit: Int = defaultLimit) -> String {
        let boundary = details.index(details.startIndex, offsetBy: limit, limitedBy: details.endIndex)
        guard let boundary, boundary < details.endIndex else { return details }
        return String(details.prefix(max(0, limit - truncationMark.count))) + truncationMark
    }
}

/// What the share button hands over. Formatting the full text is deferred to
/// the moment the user actually shares, never paid on render (#22106).
struct CrashReportsExport: Transferable {
    let reports: [CrashDiagnostic]
    let format: @Sendable ([CrashDiagnostic]) -> String

    static var transferRepresentation: some TransferRepresentation {
        ProxyRepresentation { export in export.format(export.reports) }
    }

    nonisolated static func fullText(of reports: [CrashDiagnostic]) -> String {
        reports.map { report in
            """
            [\(report.kind.rawValue)] \(report.timestamp.ISO8601Format())
            \(report.summary)
            \(report.details)
            """
        }.joined(separator: "\n\n---\n\n")
    }
}

struct CrashReportSheet: View {
    let reports: [CrashDiagnostic]
    private let format: @Sendable ([CrashDiagnostic]) -> String
    @Environment(\.dismiss) private var dismiss
    @State private var expandedId: UUID?

    init(
        reports: [CrashDiagnostic],
        initiallyExpanded: UUID? = nil,
        format: @escaping @Sendable ([CrashDiagnostic]) -> String = CrashReportsExport.fullText(of:)
    ) {
        self.reports = reports
        self.format = format
        _expandedId = State(initialValue: initiallyExpanded)
    }

    var body: some View {
        NavigationStack {
            List {
                ForEach(reports) { report in
                    Section {
                        DisclosureGroup(isExpanded: expansionBinding(for: report.id)) {
                            CrashReportDetailsText(details: report.details)
                                .font(.caption2.monospaced())
                                .foregroundStyle(.secondary)
                                .textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        } label: {
                            VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
                                HStack {
                                    kindBadge(report.kind)
                                    Spacer()
                                    Text(report.timestamp, style: .relative)
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                }

                                Text(report.summary)
                                    .font(.subheadline.weight(.medium))
                            }
                        }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle(String(localized: "crash.reports.title", defaultValue: "Rapports de crash", bundle: .main))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(String(localized: "common.close", defaultValue: "Fermer", bundle: .main)) { dismiss() }
                }
                ToolbarItem(placement: .topBarLeading) {
                    ShareLink(
                        item: CrashReportsExport(reports: reports, format: format),
                        preview: SharePreview(String(localized: "crash.reports.title", defaultValue: "Rapports de crash", bundle: .main))
                    ) {
                        Image(systemName: "square.and.arrow.up")
                    }
                    .accessibilityLabel(String(localized: "crash.reports.share", defaultValue: "Partager les rapports", bundle: .main))
                }
            }
        }
    }

    private func expansionBinding(for id: UUID) -> Binding<Bool> {
        Binding(
            get: { expandedId == id },
            set: { isExpanded in
                withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) {
                    expandedId = isExpanded ? id : nil
                }
            }
        )
    }

    @ViewBuilder
    private func kindBadge(_ kind: CrashDiagnostic.Kind) -> some View {
        let color: Color = switch kind {
        case .nsException, .crash: MeeshyColors.error
        case .hang, .cpuException: MeeshyColors.warning
        case .diskWriteException: MeeshyColors.info
        }
        Text(kind.localizedLabel)
            .font(.caption2.weight(.bold))
            .foregroundStyle(Color.white)
            .padding(.horizontal, MeeshySpacing.xsPlus)
            .padding(.vertical, MeeshySpacing.xxs)
            .background(Capsule().fill(color))
    }
}

private struct CrashReportDetailsText: View {
    private let excerpt: String

    init(details: String) {
        excerpt = CrashReportExcerpt.make(details: details)
    }

    var body: some View {
        Text(excerpt)
    }
}
