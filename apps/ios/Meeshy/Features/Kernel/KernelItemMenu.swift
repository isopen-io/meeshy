import MeeshySDK
import MeeshyUI
import SwiftUI

/// **Ce que l'appui long propose sur un élément du Kernel** (#26895).
nonisolated enum KernelItemAction: String, CaseIterable, Sendable {
    /// Poser là où le panneau est ouvert : le message, le commentaire, la scène.
    case place
    case edit, send, scene, select, savePhotos, export, delete
}

/// Où va ce qu'on choisit, quand le Kernel est ouvert pour choisir.
nonisolated enum KernelItemMenuLaw {
    /// `isUnderWay` : encore en route, un élément se modifie, s'envoie et s'exporte ; il ne se coche ni ne se supprime.
    /// `exports` : sans ce droit (#26949), rien ne sort du Kernel, ni par la feuille du système ni vers la galerie.
    static func actions(picking: Bool, mimeType: String, exports: Bool, isUnderWay: Bool = false) -> [KernelItemAction] {
        KernelItemAction.allCases.filter { action in
            switch action {
            case .place: picking
            case .edit: retouches(mimeType)
            case .send: !picking
            case .scene: !picking && ComposableAttachment.form(mimeType: mimeType) != nil
            case .savePhotos: exports && isPhotoOrVideo(mimeType)
            case .export: exports
            case .select, .delete: !isUnderWay
            }
        }
    }

    /// En tête, la rangée compacte de la galerie : quatre actions au plus. Une pièce qui en a moins de trois y gagne « Exporter », s'il existe.
    static func arranged(picking: Bool, mimeType: String, exports: Bool, isUnderWay: Bool = false) -> (head: [KernelItemAction], items: [KernelItemAction]) {
        let actions = Self.actions(picking: picking, mimeType: mimeType, exports: exports, isUnderWay: isUnderWay)
        let main = actions.filter { [.place, .edit, .send, .scene, .select].contains($0) }
        let head = main.count < 3 && exports ? main + [.export] : main
        return (head, actions.filter { !head.contains($0) })
    }

    private static func isPhotoOrVideo(_ mimeType: String) -> Bool {
        mimeType.hasPrefix("image/") || mimeType.hasPrefix("video/")
    }

    /// Une image animée retouchée perdrait son mouvement.
    static func retouches(_ mimeType: String) -> Bool {
        isPhotoOrVideo(mimeType) && mimeType != "image/gif"
    }
}

/// Une action demandée sur un élément.
struct KernelItemRequest: Identifiable, Equatable {
    let id = UUID()
    let action: KernelItemAction
    let entry: KernelEntry

    static func == (lhs: KernelItemRequest, rhs: KernelItemRequest) -> Bool { lhs.id == rhs.id }
}

/// Le menu que l'accueil du Kernel remet à ses tuiles et à ses lignes ; sans lui, l'appui long sélectionne.
struct KernelItemMenu {
    let picking: Bool
    let exports: Bool
    let onAction: (KernelItemAction, KernelEntry) -> Void
}

private struct KernelItemMenuKey: EnvironmentKey {
    static let defaultValue: KernelItemMenu? = nil
}

private struct KernelPickPlaceKey: EnvironmentKey {
    static let defaultValue = ComposerAddPanelSeed.Destination.conversation
}

extension EnvironmentValues {
    var kernelItemMenu: KernelItemMenu? {
        get { self[KernelItemMenuKey.self] }
        set { self[KernelItemMenuKey.self] = newValue }
    }

    /// Où va ce qu'on choisit dans le panneau qui montre le Kernel.
    var kernelPickPlace: ComposerAddPanelSeed.Destination {
        get { self[KernelPickPlaceKey.self] }
        set { self[KernelPickPlaceKey.self] = newValue }
    }
}

/// Toucher ouvre ou coche ; l'appui long ouvre le menu. En sélection, il n'y a plus de menu : l'appui long coche.
struct KernelItemTouch: ViewModifier {
    let entry: KernelEntry
    let isSelecting: Bool
    let onTouch: () -> Void
    let onHold: () -> Void
    @Environment(\.kernelItemMenu) private var menu
    @Environment(\.kernelPickPlace) private var place

    func body(content: Content) -> some View {
        content
            .modifier(OpensCard(onHold: opensMenu ? nil : onHold, yieldsHold: opensMenu, onOpen: onTouch))
            .contextMenu { if !isSelecting { menuItems } }
            .accessibilityAddTraits(.isButton)
            .accessibilityActions {
                if opensMenu { buttons } else { Button(KernelHomeCopy.select, action: onHold) }
            }
    }

    private var opensMenu: Bool { menu != nil && !isSelecting }

    /// Comme dans la galerie : les actions principales en rangée, le reste dessous.
    @ViewBuilder private var menuItems: some View {
        if let menu {
            let menuLayout = KernelItemMenuLaw.arranged(picking: menu.picking, mimeType: entry.manifest.mimeType, exports: menu.exports, isUnderWay: entry.isUnderWay)
            if #available(iOS 16.4, *) {
                ControlGroup { headButtons(menuLayout.head, of: menu) }
                    .controlGroupStyle(.compactMenu)
            } else {
                ControlGroup { headButtons(menuLayout.head, of: menu) }
            }
            list(menuLayout.items, of: menu)
        }
    }

    /// Un mot sous chaque symbole ; VoiceOver dit l'action entière.
    private func headButtons(_ actions: [KernelItemAction], of menu: KernelItemMenu) -> some View {
        ForEach(actions, id: \.self) { action in
            Button { menu.onAction(action, entry) } label: {
                Label(KernelItemCopy.short(action), systemImage: KernelItemCopy.symbol(action))
            }
            .accessibilityLabel(KernelItemCopy.label(action, place: place))
        }
    }

    private func list(_ actions: [KernelItemAction], of menu: KernelItemMenu) -> some View {
        ForEach(actions, id: \.self) { action in
            Button(role: action == .delete ? .destructive : nil) { menu.onAction(action, entry) } label: {
                Label(KernelItemCopy.label(action, place: place), systemImage: KernelItemCopy.symbol(action))
            }
        }
    }

    @ViewBuilder private var buttons: some View {
        if let menu { list(KernelItemMenuLaw.actions(picking: menu.picking, mimeType: entry.manifest.mimeType, exports: menu.exports, isUnderWay: entry.isUnderWay), of: menu) }
    }
}

/// Enlever du Kernel une entité qui peut appartenir à quelqu'un d'autre : l'original ne change pas (#26895).
struct KernelTakeOutMenu: ViewModifier {
    let onTakeOut: (() -> Void)?

    func body(content: Content) -> some View {
        content
            .contextMenu {
                if let onTakeOut {
                    Button(role: .destructive, action: onTakeOut) { Label(KernelItemCopy.takeOut, systemImage: KernelItemCopy.takeOutSymbol) }
                }
            }
            .accessibilityActions {
                if let onTakeOut { Button(KernelItemCopy.takeOut, action: onTakeOut) }
            }
    }
}

enum KernelItemCopy {
    static let takeOutSymbol = "tray.and.arrow.up"
    static var takeOut: String { String(localized: "kernel.takeOut", defaultValue: "Enlever du Kernel") }

    static func label(_ action: KernelItemAction, place: ComposerAddPanelSeed.Destination) -> String {
        switch action {
        case .place: self.place(place)
        case .edit: String(localized: "kernel.item.edit", defaultValue: "Modifier puis envoyer")
        case .send: String(localized: "kernel.item.send", defaultValue: "Envoyer à…")
        case .scene: String(localized: "kernel.item.scene", defaultValue: "Ajouter à une scène")
        case .select: KernelHomeCopy.select
        case .savePhotos: String(localized: "kernel.item.savePhotos", defaultValue: "Enregistrer dans la galerie")
        case .export: KernelExportCopy.export
        case .delete: KernelHomeCopy.delete
        }
    }

    /// Le mot de la rangée compacte.
    static func short(_ action: KernelItemAction) -> String {
        switch action {
        case .place: String(localized: "composer.recent.add", defaultValue: "Ajouter", bundle: .main)
        case .edit: String(localized: "composer.recent.edit", defaultValue: "Éditer", bundle: .main)
        case .send: String(localized: "kernel.send", defaultValue: "Envoyer")
        case .scene: String(localized: "kernel.item.scene.short", defaultValue: "Scène")
        case .select, .savePhotos, .export, .delete: label(action, place: .conversation)
        }
    }

    private static func place(_ place: ComposerAddPanelSeed.Destination) -> String {
        switch place {
        case .conversation: String(localized: "kernel.item.place.message", defaultValue: "Ajouter au message")
        case .comment: String(localized: "kernel.item.place.comment", defaultValue: "Ajouter au commentaire")
        case .scene: String(localized: "kernel.item.place.scene", defaultValue: "Ajouter à la scène")
        case .publication: String(localized: "kernel.item.place.publication", defaultValue: "Ajouter à la publication")
        }
    }

    static func symbol(_ action: KernelItemAction) -> String {
        switch action {
        case .place: "plus.circle"
        case .edit: "pencil"
        case .send: "paperplane"
        case .scene: "rectangle.portrait.badge.plus"
        case .select: "checkmark.circle"
        case .savePhotos: "square.and.arrow.down"
        case .export: "square.and.arrow.up"
        case .delete: "trash"
        }
    }
}
