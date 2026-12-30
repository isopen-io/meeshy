import MeeshySDK
import MeeshyUI
import SwiftUI

/// Le dossier « Conversations » du Kernel (#26055), rangé par conversation d'origine (#26081) : auteur, extrait, date, nature. Ce qui ne se lit pas se montre et le dit ;
/// aucune ligne ne disparaît en silence.
struct KernelKeptList: View {
    @ObservedObject var model: KernelVaultModel
    /// Dans le panneau d'ajout, on lit sans rien supprimer.
    var deletes = true
    var search: KernelSearch?
    var onBack: () -> Void = {}
    @State private var reading: KernelKeptEntry?
    @State private var pendingDelete: KernelKeptEntry?

    var body: some View {
        KernelKeptShelfView(model: model, folder: .conversations, emptySymbol: KernelKeptCopy.symbol("text"), empty: KernelKeptCopy.empty, search: search, onBack: onBack) { entries in
            KernelKeptMessageSections(model: model, entries: entries, deletes: deletes, onOpen: { reading = $0 }, onDelete: { pendingDelete = $0 })
        }
        .modifier(KernelKeptRowHost(model: model, deletes: deletes, reading: $reading, pendingDelete: $pendingDelete))
    }
}

/// Les messages gardés, une section par conversation d'origine.
struct KernelKeptMessageSections: View {
    let model: KernelVaultModel
    let entries: [KernelKeptEntry]
    let deletes: Bool
    let onOpen: (KernelKeptEntry) -> Void
    let onDelete: (KernelKeptEntry) -> Void

    var body: some View {
        ForEach(KernelKeptGroup.arrange(entries)) { group in
            Section {
                ForEach(group.entries) { entry in
                    KernelKeptRowView(entry: entry, onOpen: { onOpen(entry) })
                        .modifier(KernelKeptRowActions(onDelete: deletes && model.canDeleteKept(entry) ? { onDelete(entry) } : nil))
                }
            } header: {
                KernelListHeader(title: KernelKeptCopy.title(of: group))
            }
        }
    }
}

/// Ouvrir un message gardé et retirer une ligne : la même feuille et la même question partout où ces lignes se montrent.
struct KernelKeptRowHost: ViewModifier {
    @ObservedObject var model: KernelVaultModel
    var deletes = true
    @Binding var reading: KernelKeptEntry?
    @Binding var pendingDelete: KernelKeptEntry?

    func body(content: Content) -> some View {
        content
            .sheet(item: $reading) { entry in KernelKeptReaderView(model: model, entry: entry, deletes: deletes) }
            .adaptiveOnChange(of: pendingDelete?.id) { _, asked in model.reunion?.spare([asked].compactMap(\.self)) }
            .alert(question, isPresented: Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } })) {
                Button(KernelItemCopy.takeOut, role: .destructive) {
                    guard let entry = pendingDelete else { return }
                    pendingDelete = nil
                    Task { await model.deleteKept(entry) }
                }
                Button(KernelHomeCopy.cancel, role: .cancel) { pendingDelete = nil }
            }
    }

    private var question: String {
        switch pendingDelete?.folder {
        case .publications: KernelBookmarkCopy.deleteQuestion
        case .communities: KernelBookmarkCopy.communityDeleteQuestion
        case .conversations, nil: KernelKeptCopy.deleteQuestion
        }
    }
}

/// La suite n'est pas venue : elle se redemande au bas de la liste.
struct KernelKeptRetryRow: View {
    let retry: () -> Void

    var body: some View {
        MeeshyButton(KernelKeepCopy.retry, kind: .text, size: .s44, width: .fill, action: retry)
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
    }
}

/// Une puce de ce qui est gardé : ses lignes, ou l'attente, l'échec, le vide. Les puces se partagent une seule lecture : tant
/// qu'une page peut encore en apporter, une puce sans ligne lit la suite plutôt que de se dire vide.
struct KernelKeptShelfView<Rows: View>: View {
    @ObservedObject var model: KernelVaultModel
    let folder: KernelKeptShelf.Folder
    let emptySymbol: String
    let empty: String
    var search: KernelSearch?
    /// « Annuler » du code d'un genre à part : retour aux Récents.
    var onBack: () -> Void = {}
    @ViewBuilder let rows: ([KernelKeptEntry]) -> Rows

    var body: some View {
        // Un vrai conteneur, jamais `Group` : passer du code à la liste y compterait comme un départ.
        ZStack {
            if let shelf = model.shelf(of: folder) {
                content(of: shelf)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .task { await model.arrive(at: folder) }
            } else {
                // Rouvert sans son code, le Kernel demande d'abord le sien (D7) : lui seul ouvre le dossier.
                KernelUnlockView(model: model, info: model.lockInfo, kept: model.isReduced ? nil : folder.separate, onCancel: onBack)
                    .id(model.isReduced)
            }
        }
        .onAppear { model.apart.entered(folder.separate) }
        .onDisappear { model.apart.left(folder.separate) }
    }

    @ViewBuilder private func content(of shelf: KernelKeptShelf) -> some View {
        if let search {
            let found = search.kept(in: folder)
            if !found.isEmpty {
                list(found, of: shelf, retry: search.failure(in: folder)?.retry)
            } else if let failure = search.failure(in: folder) {
                KernelSearchFailureBlock(title: failure.title, retry: failure.retry)
            } else {
                search.nothing
            }
        } else if let entries = shelf.entries(of: folder), !entries.isEmpty {
            list(entries, of: shelf, retry: shelf.hasFailed ? { Task { await model.read(folder, fromStart: false) } } : nil)
        } else if shelf.hasFailed {
            KernelSearchFailureBlock(title: KernelKeptCopy.listFailed) { Task { await model.read(folder, fromStart: true) } }
        } else if !shelf.isKnownEmpty(folder) {
            KernelKeptPlaceholders().task(id: shelf.awaitedPage) { await model.read(folder, fromStart: false) }
        } else {
            // Le bloc d'état du kit exige une sortie, ou tient sur une ligne : ici la phrase entière EST la marche à suivre.
            VStack(spacing: MeeshySpacing.lg) {
                MeeshyMedallion(systemImage: emptySymbol, size: .s52).accessibilityHidden(true)
                Text(empty)
                    .font(MeeshyFont.relative(MeeshyFont.bodySize)).foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, MeeshySpacing.xxl)
        }
    }

    private func list(_ entries: [KernelKeptEntry], of shelf: KernelKeptShelf, retry: (() -> Void)?) -> some View {
        List {
            rows(entries)
            // La suite se lit quand on arrive en bas : le dernier message lu n'est plus forcément la dernière ligne.
            if let cursor = shelf.cursor, !shelf.hasFailed {
                Color.clear.frame(height: 1)
                    .id(cursor)
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
                    .accessibilityHidden(true)
                    .onAppear { Task { await model.read(folder, fromStart: false) } }
            }
            if let retry { KernelKeptRetryRow(retry: retry) }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
    }
}

/// La tenue commune d'une ligne gardée, et son retrait du Kernel quand il est permis.
struct KernelKeptRowActions: ViewModifier {
    let onDelete: (() -> Void)?

    func body(content: Content) -> some View {
        content
            .listRowInsets(EdgeInsets())
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
            .modifier(KernelSwipeDelete(onDelete: onDelete, takesOut: true))
            .modifier(KernelTakeOutMenu(onTakeOut: onDelete))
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
        // Un lien a sa puce (`KernelBookmarkList`) et ne vient jamais ici.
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
