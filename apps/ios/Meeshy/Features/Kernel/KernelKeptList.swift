import MeeshySDK
import MeeshyUI
import SwiftUI

/// Le dossier « Conversations » du Kernel (#26055), rangé par conversation d'origine (#26081) : auteur, extrait, date, nature. Ce qui ne se lit pas se montre et le dit ;
/// aucune ligne ne disparaît en silence.
struct KernelKeptList: View {
    @ObservedObject var model: KernelVaultModel
    /// Dans le panneau d'ajout, on lit sans rien supprimer.
    var deletes = true
    @State private var reading: KernelKeptEntry?
    @State private var pendingDelete: KernelKeptEntry?

    private var shelf: KernelKeptShelf { model.keptShelf }

    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .task { await model.openShelf() }
            .sheet(item: $reading) { entry in KernelKeptReaderView(model: model, entry: entry, deletes: deletes) }
            .alert(KernelKeptCopy.deleteQuestion,
                   isPresented: Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } })) {
                Button(KernelHomeCopy.delete, role: .destructive) {
                    guard let entry = pendingDelete else { return }
                    pendingDelete = nil
                    Task { await model.deleteKept(entry) }
                }
                Button(KernelHomeCopy.cancel, role: .cancel) { pendingDelete = nil }
            }
    }

    @ViewBuilder private var content: some View {
        if let entries = shelf.entries, !entries.isEmpty {
            rows(entries)
        } else if shelf.hasFailed {
            MeeshyStateBlock(kind: .error, title: KernelKeptCopy.listFailed,
                             primary: MeeshyStateBlockAction(title: KernelKeepCopy.retry) { Task { await model.readShelf(fromStart: true) } },
                             art: .none, announces: true)
        } else if !shelf.isKnownEmpty {
            KernelKeptPlaceholders().task(id: shelf.cursor) { await model.readShelf(fromStart: false) }
        } else {
            // Le bloc d'état du kit exige une sortie, ou tient sur une ligne : ici la phrase entière EST la marche à suivre.
            VStack(spacing: MeeshySpacing.lg) {
                MeeshyMedallion(systemImage: KernelKeptCopy.symbol("text"), size: .s52).accessibilityHidden(true)
                Text(KernelKeptCopy.empty)
                    .font(MeeshyFont.relative(MeeshyFont.bodySize)).foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, MeeshySpacing.xxl)
        }
    }

    private func rows(_ entries: [KernelKeptEntry]) -> some View {
        List {
            ForEach(KernelKeptGroup.arrange(entries)) { group in
                Section {
                    ForEach(group.entries) { row($0) }
                } header: {
                    MeeshySectionHeader(title: KernelKeptCopy.title(of: group), size: .sheet)
                        .listRowInsets(EdgeInsets(top: 0, leading: MeeshySpacing.lg, bottom: 0, trailing: MeeshySpacing.lg))
                }
            }
            // La suite se lit quand on arrive en bas : le dernier message lu n'est plus forcément la dernière ligne.
            if let cursor = shelf.cursor, !shelf.hasFailed {
                Color.clear.frame(height: 1)
                    .id(cursor)
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
                    .accessibilityHidden(true)
                    .onAppear { Task { await model.readShelf(fromStart: false) } }
            }
            if shelf.hasFailed {
                MeeshyButton(KernelKeepCopy.retry, kind: .text, size: .s44, width: .fill) { Task { await model.readShelf(fromStart: false) } }
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
    }

    private func row(_ entry: KernelKeptEntry) -> some View {
        KernelKeptRowView(entry: entry, onOpen: { reading = entry })
            .listRowInsets(EdgeInsets())
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
            .swipeActions(allowsFullSwipe: false) {
                if deletes {
                    Button(role: .destructive) { pendingDelete = entry } label: { Label(KernelHomeCopy.delete, systemImage: "trash") }
                }
            }
            .accessibilityActions {
                if deletes { Button(KernelHomeCopy.delete) { pendingDelete = entry } }
            }
    }
}

/// Une ligne : qui, quoi, quand. Une ligne qui ne s'ouvre pas n'est pas un bouton.
struct KernelKeptRowView: View {
    let entry: KernelKeptEntry
    let onOpen: () -> Void

    var body: some View {
        switch entry.summary {
        case .message(let author, _, let messageType, let excerpt, _, _, _):
            let line = excerpt ?? KernelKeptCopy.kind(messageType)
            row(title: author, subtitle: line, symbol: KernelKeptCopy.symbol(messageType), outfit: .normal, onPress: onOpen)
        // Un signet ne se lit pas encore dans cette version (#26059).
        case .newer, .link:
            row(title: KernelKeptCopy.newer, subtitle: nil, symbol: "arrow.down.circle", outfit: .muted, onPress: nil)
        case .unreadable:
            row(title: KernelKeptCopy.unreadable, subtitle: nil, symbol: "exclamationmark.triangle",
                outfit: .muted, onPress: nil)
        }
    }

    private var day: String { Self.shortDay(entry.createdAt) }

    /// L'année ne se dit que si ce n'est pas la nôtre : l'extrait garde la place.
    static func shortDay(_ date: Date, now: Date = Date(), calendar: Calendar = .current) -> String {
        guard calendar.isDate(date, equalTo: now, toGranularity: .year) else { return date.formatted(date: .abbreviated, time: .omitted) }
        return date.formatted(.dateTime.day().month(.abbreviated))
    }

    private func row(title: String, subtitle: String?, symbol: String, outfit: MeeshyPersonRowOutfit, onPress: (() -> Void)?) -> some View {
        let line = [day, subtitle?.replacingOccurrences(of: "\n", with: " ")].compactMap { $0 }.joined(separator: " · ")
        return MeeshyPersonRow(title: title, subtitle: line, outfit: outfit,
                        label: [title, subtitle, day].compactMap { $0 }.joined(separator: ", "), onPress: onPress) {
            MeeshyMedallion(systemImage: symbol, kind: outfit == .normal ? .accent : .neutral, shape: .squircle, size: .s44)
        }
    }
}

/// Avant la première page : la forme des lignes, jamais un indicateur qui tourne.
struct KernelKeptPlaceholders: View {
    var body: some View {
        VStack(spacing: MeeshySpacing.lg) {
            ForEach(0..<6, id: \.self) { _ in
                HStack(spacing: MeeshySpacing.md) {
                    MeeshySkeleton(shape: .circle(diameter: 44))
                    MeeshySkeleton(shape: .line(widthRatio: 0.7))
                }
            }
        }
        .padding(MeeshySpacing.lg)
        .frame(maxHeight: .infinity, alignment: .top)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(KernelHomeCopy.loading)
    }
}
