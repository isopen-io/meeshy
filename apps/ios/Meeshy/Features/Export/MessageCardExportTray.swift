import SwiftUI
import MeeshySDK
import MeeshyUI

/// **LE PLATEAU DE L'ATELIER « IMAGER »** (#25966, contrat
/// `docs/product/imager-vue-finale.md`) — sous l'aperçu, de haut en bas : UNE
/// rangée de réglages, celle de la facette ouverte ; les facettes de la section ;
/// la barre des sections. Le plateau n'offre que ce que la carte peinte justifie
/// (`ImagerFacet.isOffered`), et sa hauteur ne change jamais : l'aperçu ne saute
/// pas quand on change de réglage.
///
/// Les tuiles ne sont PAS en verre : on ne pose pas de verre sur du verre. Le
/// plateau écrit à l'encre du thème, son verre est donc celui du thème.
struct MessageCardExportTray: View {
    let offers: [ImagerSectionOffer]
    let facet: ImagerFacet
    /// La carte telle qu'elle se peint : éléments, visuels et lien déjà résolus.
    let card: ImagerCard
    @Binding var format: MessageCardFormat
    @Binding var choices: ImagerChoices
    /// Les maquettes, peintes sur le message (#18673).
    let stylesRow: MessageCardModelRow
    /// Les liaisons que la maquette offre.
    let links: [MessageCardLinkID]
    let hasTitle: Bool
    /// Le pseudo de qui exporte est connu : « Transféré par » s'offre (#26305).
    let hasHandle: Bool
    /// Un visuel au moins dit qui l'a posté : « Auteur du média » s'offre (#9235).
    let hasMediaAuthors: Bool
    /// Les médias peints, et la nature de TOUS ceux du contenu, retirés compris.
    let media: [MessageCardMedia]
    let kinds: [String: MessageCardMediaKind]
    let clip: ImagerClipOffer
    @Binding var clipChoice: ImagerClipChoice
    let clipPlayer: ImagerClipPlayer
    /// La vidéo se lit encore : sa durée n'est pas sûre.
    let clipLoading: Bool
    let onListen: () -> Void
    let languages: [String]
    @Binding var exportLanguage: String?
    let thumbs: MessageCardThumbSource
    let contentPanel: MessageCardCompositionBar?
    let backdropPanel: MessageCardBackdropPanel
    let framingRow: ImagerFramingRow
    let scrollRow: MessageCardScrollSpeedRow?
    let onFacet: (ImagerFacet) -> Void
    let onSection: (ImagerSection) -> Void

    @ScaledMetric(relativeTo: .caption2) private var settingsHeight: CGFloat = 108
    @ScaledMetric(relativeTo: .subheadline) private var facetsHeight: CGFloat = 44

    private var facets: [ImagerFacet] {
        offers.first { $0.section == facet.section }?.facets ?? []
    }

    var body: some View {
        VStack(spacing: MeeshySpacing.sm) {
            VStack(spacing: MeeshySpacing.xs) {
                settings
                    .frame(maxWidth: .infinity, minHeight: settingsHeight)
                    .id(facet)
                    .transition(.opacity)
                if facets.count > 1 {
                    facetBar.frame(minHeight: facetsHeight)
                }
            }
            .frame(minHeight: settingsHeight + facetsHeight + MeeshySpacing.xs)
            .meeshyMotion(.rise, value: facet)
            ImagerSectionBar(sections: offers.map(\.section), selected: facet.section, onOpen: onSection)
                .padding(.horizontal, MeeshySpacing.sm)
        }
        .padding(.vertical, MeeshySpacing.sm)
        .fixedSize(horizontal: false, vertical: true)
        .meeshyGlass(in: RoundedRectangle(cornerRadius: 28, style: .continuous), tone: .theme)
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
    }

    /// Les facettes de la section ouverte : des puces dont la pastille glisse.
    private var facetBar: some View {
        MeeshyChipRow(
            facets.map { MeeshyChip(id: $0, title: ImagerWords.facet($0), accessibilityIdentifier: "imager.facet.\($0.rawValue)") },
            selection: [facet],
            label: ImagerWords.section(facet.section),
            mode: .single,
            layout: .scroll,
            semantics: .tabs,
            surface: .theme,
            inset: MeeshySpacing.md,
            onChange: { _, tapped in onFacet(tapped) }
        )
        .glidingSelection()
    }

    // MARK: - Une rangée de réglages par facette

    @ViewBuilder
    private var settings: some View {
        switch facet {
        case .models, .palette, .backdrop, .typeface, .connector, .decor: styleSettings
        case .compose, .kind, .parts, .names, .quotedName, .signature, .language: contentSettings
        case .mediaPlace: mediaPlaceRow
        case .arrangement: arrangementRow
        case .pick: pickRow
        case .framing: framingRow
        case .sound: soundRow
        case .clip: clipRow
        case .linkForm: linkFormRow
        case .linkPlace: linkPlaceRow
        case .aspect: aspectRow
        case .header: headerRow
        case .tilt: tiltRow
        case .scroll: scrollRow
        }
    }

    @ViewBuilder
    private var styleSettings: some View {
        switch facet {
        case .palette: paletteRow
        case .backdrop: backdropPanel
        case .typeface: typefaceRow
        case .connector: connectorRow
        case .decor: decorRow
        default: stylesRow
        }
    }

    @ViewBuilder
    private var contentSettings: some View {
        switch facet {
        case .compose: contentPanel
        case .kind: kindRow
        case .names: namesRow
        case .quotedName: quotedNameRow
        case .signature: signatureRow
        case .language: languageRow
        default: partsRow
        }
    }

    // MARK: - Style

    private var paletteRow: some View {
        row {
            ForEach(MessageCardPaletteID.allCases, id: \.self) { palette in
                tile(palette.palette.name, selected: palette == format.template.palette) {
                    format.template = format.template.with(palette: palette)
                } content: {
                    MessageCardSwatch(palette: palette.palette, shape: Circle())
                        .frame(width: 40, height: 40)
                        .overlay(Circle().strokeBorder(Color.primary.opacity(0.12), lineWidth: 1))
                }
            }
        }
    }

    private var typefaceRow: some View {
        row {
            ForEach(MessageCardTypefaceID.allCases, id: \.self) { typeface in
                tile(MessageCardExportText.typefaceLabel(typeface), selected: typeface == format.template.typeface) {
                    format.template = format.template.with(typeface: typeface)
                } content: {
                    Text(verbatim: "Aa")
                        .font(MessageCardFontStyle.font(typeface.typeface.replyFace, size: 24))
                        .frame(width: 40, height: 40)
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(MessageCardExportText.text("export.card.typeface.pairs", "La police habille la citation et la réponse"))
    }

    private var connectorRow: some View {
        row {
            ForEach(links, id: \.self) { link in
                tile(MessageCardExportText.linkLabel(link), selected: link == format.template.link) {
                    format.template = format.template.with(link: link)
                } content: {
                    MessageCardLinkGlyph(link: link, palette: format.template.palette.palette)
                }
            }
        }
    }

    /// Le décor de la maquette (#18673) : centré, le cadre, l'ornement.
    private var decorRow: some View {
        row {
            pill(MessageCardExportText.text("export.card.decor.center", "Centré"), selected: format.disposition.decor.alignment == .center) {
                format.disposition.decor.alignment = format.disposition.decor.alignment == .center ? .start : .center
            }
            rule
            ForEach(MessageCardDecor.Frame.allCases, id: \.self) { frame in
                pill(MessageCardExportText.frameLabel(frame), selected: frame == format.disposition.decor.frame) {
                    format.disposition.decor.frame = frame
                }
            }
            rule
            ForEach(MessageCardDecor.Ornament.allCases, id: \.self) { ornament in
                pill(MessageCardExportText.ornamentLabel(ornament), selected: ornament == format.disposition.decor.ornament) {
                    format.disposition.decor.ornament = ornament
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(MessageCardExportText.text("export.card.decor.label", "Décor"))
    }

    // MARK: - Contenu

    /// Ce que la carte montre : citation, texte, médias et lien — il en reste
    /// toujours un du corps —, puis titre, date et heures.
    private var partsRow: some View {
        let parts = ImagerPart.offered(card.present)
        return row {
            ForEach(parts, id: \.self) { part in
                let shown = card.visible.contains(part)
                let next = ImagerPart.toggled(part, present: card.present, hidden: choices.hidden)
                pill(ImagerWords.part(part), selected: shown, isEnabled: next != choices.hidden, hint: ImagerWords.lastPart) {
                    choices.hidden = next
                }
            }
            if !parts.isEmpty { rule }
            if hasTitle { toggle(.showConversationTitle) }
            toggle(.showDate)
            toggle(.showTimes)
            if hasHandle { toggle(.showForwarder) }
        }
    }

    /// Dire ou non ce que la carte montre : une publication, un réel, un commentaire…
    private var kindRow: some View {
        row {
            ForEach(ImagerKindBadge.allCases, id: \.self) { badge in
                pill(ImagerWords.kindBadge(badge), selected: badge == format.kindBadge) { format.kindBadge = badge }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(ImagerWords.facet(.kind))
    }

    private var namesRow: some View {
        row {
            identities(handle: card.subject.replyHandle, current: format.replyIdentity) { format.replyIdentity = $0 }
            if MessageCardTrayOffer.offersMediaAuthor(format, hasMediaAuthors: hasMediaAuthors) {
                rule
                pill(MessageCardExportText.text("export.card.media.author", "Auteur du média"), selected: format.disposition.showsMediaAuthor) {
                    format.disposition.showsMediaAuthor.toggle()
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(ImagerWords.facet(.names))
    }

    private var quotedNameRow: some View {
        row {
            identities(handle: card.subject.quotedHandle, current: format.quotedIdentity) { format.quotedIdentity = $0 }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(ImagerWords.facet(.quotedName))
    }

    /// Les sept façons de nommer l'auteur d'un bloc — « Pseudo » seulement s'il en a un.
    private func identities(handle: String?, current: ImagerIdentity, pick: @escaping (ImagerIdentity) -> Void) -> some View {
        let offered = ImagerIdentity.offered(handle: handle)
        let lit = offered.contains(current) ? current : .name
        return ForEach(offered, id: \.self) { identity in
            pill(ImagerWords.identity(identity), selected: identity == lit) { pick(identity) }
        }
    }

    private var signatureRow: some View {
        row {
            ForEach(MessageCardTrayOffer.placements(format), id: \.self) { placement in
                pill(MessageCardExportText.placementLabel(placement), selected: placement == format.disposition.authorPlacement) {
                    format.disposition.authorPlacement = placement
                }
            }
        }
    }

    private var languageRow: some View {
        row {
            pill(MessageCardExportText.text("export.card.language.asRead", "Comme je le lis"), selected: exportLanguage == nil) {
                exportLanguage = nil
            }
            ForEach(languages, id: \.self) { code in
                pill(LanguageDisplay.from(code: code)?.name ?? code.uppercased(), selected: exportLanguage == code) {
                    exportLanguage = code
                }
            }
        }
    }

    private func toggle(_ toggle: MessageCardFormat.Toggle) -> some View {
        pill(MessageCardExportText.toggleLabel(toggle), selected: format[toggle]) { format[toggle].toggle() }
    }

    // MARK: - Briques

    func row<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        MeeshyFadingScrollView {
            HStack(alignment: .center, spacing: MeeshySpacing.smPlus) { content() }
                .padding(.horizontal, MeeshySpacing.lg)
                .padding(.vertical, MeeshySpacing.xxs)
        }
    }

    /// Le trait qui sépare deux familles de réglages dans une même rangée.
    var rule: some View {
        Capsule()
            .fill(Color.primary.opacity(0.18))
            .frame(width: 1, height: 28)
            .accessibilityHidden(true)
    }

    func symbolTile(_ label: String, _ symbol: String, selected: Bool, action: @escaping () -> Void) -> some View {
        tile(label, selected: selected, action: action) {
            Image(systemName: symbol).font(.title3)
        }
    }

    func tile<Content: View>(
        _ label: String,
        selected: Bool,
        action: @escaping () -> Void,
        @ViewBuilder content: () -> Content
    ) -> some View {
        Button {
            action()
        } label: {
            VStack(spacing: MeeshySpacing.xsPlus) {
                content()
                    .frame(width: 56, height: 56)
                    .background(RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous).fill(Color.primary.opacity(selected ? 0.14 : 0.06)))
                    .overlay(
                        RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous)
                            .strokeBorder(selected ? Color.primary : Color.clear, lineWidth: MeeshyBorder.strong)
                    )
                Text(label)
                    .font(.caption2.weight(selected ? .semibold : .regular))
                    .lineLimit(2, reservesSpace: true)
                    .multilineTextAlignment(.center)
                    .frame(width: 72)
            }
        }
        .buttonStyle(MessageCardPressStyle())
        .foregroundStyle(.primary)
        .accessibilityLabel(label)
        .accessibilityAddTraits(selected ? [.isSelected] : [])
    }

    /// Une capsule. Inerte (`isEnabled: false`), elle garde sa coche et dit pourquoi.
    func pill(_ label: String, selected: Bool, isEnabled: Bool = true, hint: String = "", action: @escaping () -> Void) -> some View {
        Button {
            action()
        } label: {
            HStack(spacing: MeeshySpacing.xsPlus) {
                if selected { Image(systemName: "checkmark").font(.footnote.weight(.bold)).accessibilityHidden(true) }
                Text(label).font(.subheadline.weight(.semibold)).lineLimit(1)
            }
            .padding(.horizontal, MeeshySpacing.mdPlus)
            .frame(minHeight: 44)
            .foregroundStyle(selected ? Color(uiColor: .systemBackground) : Color.primary)
            .background(Capsule().fill(selected ? Color.primary : Color.primary.opacity(0.07)))
        }
        .buttonStyle(MessageCardPressStyle())
        .disabled(!isEnabled)
        .accessibilityHint(isEnabled ? "" : hint)
        .accessibilityAddTraits(selected ? [.isSelected] : [])
    }

    /// Une pastille carrée sans légende — VoiceOver la nomme.
    func chip<Content: View>(_ label: String, selected: Bool, action: @escaping () -> Void, @ViewBuilder content: () -> Content) -> some View {
        Button {
            action()
        } label: {
            content()
                .background(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus, style: .continuous).fill(Color.primary.opacity(selected ? 0.14 : 0.06)))
                .overlay(
                    RoundedRectangle(cornerRadius: MeeshyRadius.smPlus, style: .continuous)
                        .strokeBorder(selected ? Color.primary : Color.clear, lineWidth: MeeshyBorder.strong)
                )
        }
        .buttonStyle(MessageCardPressStyle())
        .foregroundStyle(.primary)
        .accessibilityLabel(label)
        .accessibilityAddTraits(selected ? [.isSelected] : [])
    }
}

/// VoiceOver annonce une barre d'onglets là où le système sait le dire (iOS 17).
private struct ImagerTabBarTrait: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 17.0, *) {
            content.accessibilityAddTraits(.isTabBar)
        } else {
            content
        }
    }
}

/// **LA BARRE DES SECTIONS** — cinq au plus, à largeurs égales, un glyphe et un
/// mot ; la pastille glisse de l'une à l'autre.
struct ImagerSectionBar: View {
    let sections: [ImagerSection]
    let selected: ImagerSection
    let onOpen: (ImagerSection) -> Void

    @Namespace private var glide

    var body: some View {
        HStack(spacing: 0) {
            ForEach(sections, id: \.self) { section in
                item(section)
            }
        }
        .meeshyMotion(.rise, value: selected)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(MessageCardExportText.text("export.card.tabs.label", "Réglages de la carte"))
        .modifier(ImagerTabBarTrait())
    }

    private func item(_ section: ImagerSection) -> some View {
        let isSelected = section == selected
        return Button {
            HapticFeedback.light()
            onOpen(section)
        } label: {
            VStack(spacing: MeeshySpacing.xxs) {
                Image(systemName: ImagerSymbols.section(section))
                    .font(.body.weight(isSelected ? .semibold : .regular))
                    .frame(minHeight: 24)
                Text(ImagerWords.section(section))
                    .font(.caption2.weight(isSelected ? .semibold : .regular))
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
            }
            .frame(maxWidth: .infinity, minHeight: 52)
            .background {
                if isSelected {
                    RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous)
                        .fill(Color.primary.opacity(0.1))
                        .matchedGeometryEffect(id: "section", in: glide)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(MessageCardPressStyle())
        .foregroundStyle(isSelected ? Color.primary : Color.secondary)
        .accessibilityLabel(ImagerWords.section(section))
        .accessibilityAddTraits(isSelected ? [.isSelected] : [])
        .accessibilityIdentifier("imager.section.\(section.rawValue)")
    }
}
