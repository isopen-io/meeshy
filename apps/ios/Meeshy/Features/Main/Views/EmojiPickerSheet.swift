//
//  EmojiPickerSheet.swift
//  Meeshy
//
//  Full emoji picker with search (FR/EN), categories, frequent emojis
//  Ported from old_ios with v2 theme adaptations
//

import SwiftUI
import MeeshyUI

// MARK: - Emoji Grid Category

enum EmojiGridCategory: String, CaseIterable, Identifiable {
    case recent = "Recents"
    case smileys = "Smileys"
    case people = "Personnes"
    case animals = "Animaux"
    case food = "Nourriture"
    case activities = "Activites"
    case travel = "Voyages"
    case objects = "Objets"
    case symbols = "Symboles"
    case flags = "Drapeaux"

    var id: String { rawValue }

    var icon: String {
        switch self {
        case .recent: return "clock"
        case .smileys: return "face.smiling"
        case .people: return "person.2"
        case .animals: return "hare"
        case .food: return "fork.knife"
        case .activities: return "sportscourt"
        case .travel: return "car"
        case .objects: return "lightbulb"
        case .symbols: return "heart"
        case .flags: return "flag"
        }
    }

    /// Localized, human-facing name for the category.
    ///
    /// The tab is an **icon-only** button, so its `accessibilityLabel` is the
    /// only thing VoiceOver can announce. `rawValue` is the storage/identity
    /// key (`id`) and must stay stable, so the display layer lives here —
    /// keeping the Prisme Linguistique promise that the user hears the category
    /// in their own language rather than a hardcoded French string.
    var localizedName: String {
        switch self {
        case .recent: return String(localized: "emoji.category.recent", defaultValue: "Récents", bundle: .main)
        case .smileys: return String(localized: "emoji.category.smileys", defaultValue: "Smileys", bundle: .main)
        case .people: return String(localized: "emoji.category.people", defaultValue: "Personnes", bundle: .main)
        case .animals: return String(localized: "emoji.category.animals", defaultValue: "Animaux", bundle: .main)
        case .food: return String(localized: "emoji.category.food", defaultValue: "Nourriture", bundle: .main)
        case .activities: return String(localized: "emoji.category.activities", defaultValue: "Activités", bundle: .main)
        case .travel: return String(localized: "emoji.category.travel", defaultValue: "Voyages", bundle: .main)
        case .objects: return String(localized: "emoji.category.objects", defaultValue: "Objets", bundle: .main)
        case .symbols: return String(localized: "emoji.category.symbols", defaultValue: "Symboles", bundle: .main)
        case .flags: return String(localized: "emoji.category.flags", defaultValue: "Drapeaux", bundle: .main)
        }
    }

    var emojis: [String] { Self.table[self] ?? [] }

    /// Les grilles, construites UNE fois (un littéral dans une propriété calculée
    /// se réalloue à chaque lecture — une par rendu, neuf par frappe de recherche).
    private static let table: [EmojiGridCategory: [String]] = [
        .smileys: ["😀","😃","😄","😁","😆","😅","🤣","😂","🙂","🙃","😉","😊","😇","🥰","😍","🤩","😘","😗","☺️","😚","😙","🥲","😋","😛","😜","🤪","😝","🤑","🤗","🤭","🤫","🤔","🤐","🤨","😐","😑","😶","😏","😒","🙄","😬","🤥","😌","😔","😪","🤤","😴","😷","🤒","🤕","🤢","🤮","🤧","🥵","🥶","🥴","😵","🤯","🤠","🥳","🥸","😎","🤓","🧐","😕","😟","🙁","☹️","😮","😯","😲","😳","🥺","😦","😧","😨","😰","😥","😢","😭","😱","😖","😣","😞","😓","😩","😫","🥱","😤","😡","😠","🤬","😈","👿","💀","☠️","💩","🤡","👹","👺","👻","👽","👾","🤖"],
        .people: ["👋","🤚","🖐️","✋","🖖","👌","🤌","🤏","✌️","🤞","🤟","🤘","🤙","👈","👉","👆","🖕","👇","☝️","👍","👎","✊","👊","🤛","🤜","👏","🙌","👐","🤲","🤝","🙏","✍️","💅","🤳","💪","🦾","🦿","🦵","🦶","👂","🦻","👃","🧠","👀","👁️","👅","👄","👶","🧒","👦","👧","🧑","👱","👨","🧔","👩","🧓","👴","👵","💃","🕺","👯","🧖","🧗","🤸","🏌️","🏇","🏄","🏊","🤽","🚣","🧘"],
        .animals: ["🐶","🐱","🐭","🐹","🐰","🦊","🐻","🐼","🐻‍❄️","🐨","🐯","🦁","🐮","🐷","🐽","🐸","🐵","🙈","🙉","🙊","🐒","🐔","🐧","🐦","🐤","🐣","🐥","🦆","🦅","🦉","🦇","🐺","🐗","🐴","🦄","🐝","🐛","🦋","🐌","🐞","🐜","🕷️","🕸️","🦂","🐢","🐍","🦎","🦖","🦕","🐙","🦑","🦐","🦞","🦀","🐡","🐠","🐟","🐬","🐳","🐋","🦈","🐊","🐅","🐆","🦓","🦍","🦧","🐘","🦛","🦏","🐪","🐫","🦒","🦘","🐃","🐂","🐄","🐎","🐖","🐏","🐑","🦙","🐐","🦌","🐕","🐩","🐈","🐈‍⬛","🐓","🦃","🦚","🦜","🦢","🦩","🕊️","🐇","🦝","🦨","🦡","🦫","🦦","🦥"],
        .food: ["🍇","🍈","🍉","🍊","🍋","🍌","🍍","🥭","🍎","🍏","🍐","🍑","🍒","🍓","🫐","🥝","🍅","🥥","🥑","🍆","🥔","🥕","🌽","🌶️","🥒","🥬","🥦","🧄","🧅","🍄","🥜","🌰","🍞","🥐","🥖","🥨","🥯","🥞","🧇","🧀","🍖","🍗","🥩","🥓","🍔","🍟","🍕","🌭","🥪","🌮","🌯","🥙","🧆","🥚","🍳","🥘","🍲","🥣","🥗","🍿","🧂","🥫","🍱","🍘","🍙","🍚","🍛","🍜","🍝","🍠","🍢","🍣","🍤","🍥","🍡","🥟","🥠","🥡","🍦","🍧","🍨","🍩","🍪","🎂","🍰","🧁","🥧","🍫","🍬","🍭","🍮","🍯","🍼","🥛","☕","🍵","🍶","🍾","🍷","🍸","🍹","🍺","🍻","🥂","🥃","🥤","🧋","🧃"],
        .activities: ["⚽","🏀","🏈","⚾","🥎","🎾","🏐","🏉","🥏","🎱","🏓","🏸","🏒","🏑","🥍","🏏","🥅","⛳","🏹","🎣","🤿","🥊","🥋","🎽","🛹","🛼","🛷","⛸️","🥌","🎿","⛷️","🏂","🏋️","🤼","🤸","⛹️","🤺","🤾","🏌️","🏇","🧘","🏄","🏊","🤽","🚣","🧗","🚵","🚴","🏆","🥇","🥈","🥉","🏅","🎖️","🎗️","🎫","🎟️","🎪","🤹","🎭","🩰","🎨","🎬","🎤","🎧","🎼","🎹","🥁","🎷","🎺","🎸","🎻","🎲","♟️","🎯","🎳","🎮","🎰","🧩"],
        .travel: ["🚗","🚕","🚙","🚌","🚎","🏎️","🚓","🚑","🚒","🚐","🛻","🚚","🚛","🚜","🛴","🚲","🛵","🏍️","🛺","🚨","🚔","🚍","🚘","🚖","🚡","🚠","🚟","🚃","🚋","🚞","🚝","🚄","🚅","🚈","🚂","🚆","🚇","🚊","🚉","✈️","🛫","🛬","🛩️","💺","🛰️","🚀","🛸","🚁","🛶","⛵","🚤","🛥️","🛳️","⛴️","🚢","⚓","⛽","🚧","🚦","🚥","🚏","🗺️","🗿","🗽","🗼","🏰","🏯","🏟️","🎡","🎢","🎠","⛲","🏖️","🏝️","🏜️","🌋","⛰️","🏔️","🗻","🏕️","⛺","🏠","🏡","🏗️","🏭","🏢","🏬","🏣","🏤","🏥","🏦","🏨","🏪","🏫","🏩","💒","🏛️","⛪","🕌","🕍","🛕","⛩️","🌅","🌄","🌠","🎇","🎆","🌇","🌆","🏙️","🌃","🌌","🌉","🌁"],
        .objects: ["⌚","📱","📲","💻","⌨️","🖥️","🖨️","🖱️","🕹️","💽","💾","💿","📀","📼","📷","📸","📹","🎥","📞","☎️","📟","📠","📺","📻","🎙️","🎚️","🎛️","🧭","⏱️","⏲️","⏰","🕰️","⌛","⏳","📡","🔋","🔌","💡","🔦","🕯️","🧯","💸","💵","💴","💶","💷","💰","💳","💎","⚖️","🧰","🔧","🔨","🛠️","⛏️","🔩","⚙️","🧱","🔫","💣","🧨","🔪","🗡️","⚔️","🛡️","🔮","📿","🧿","💈","⚗️","🔭","🔬","🩹","🩺","💊","💉","🧬","🦠","🧫","🧪","🌡️","🧹","🧺","🧻","🚽","🚰","🚿","🛁","🧼","🧽","🧴","🛎️","🔑","🗝️","🚪","🛋️","🛏️","🧸","🖼️","🛍️","🛒","🎁","🎈","🎏","🎀","🎊","🎉","🎎","🏮","🎐","🧧","✉️","📩","📨","📧","💌","📥","📤","📦","🏷️","📪","📫","📬","📭","📮","📯","📜","📃","📄","📑","🧾","📊","📈","📉","📇","🗃️","🗳️","🗄️","📋","📁","📂","🗂️","🗞️","📰","📓","📔","📒","📕","📗","📘","📙","📚","📖","🔖","🧷","🔗","📎","🖇️","📐","📏","🧮","📌","📍","✂️","🖊️","🖋️","✒️","🖌️","🖍️","📝","✏️","🔍","🔎","🔏","🔐","🔒","🔓"],
        .symbols: ["❤️","🧡","💛","💚","💙","💜","🖤","🤍","🤎","💔","❣️","💕","💞","💓","💗","💖","💘","💝","💟","☮️","✝️","☪️","🕉️","☸️","✡️","🔯","🕎","☯️","☦️","🛐","⛎","♈","♉","♊","♋","♌","♍","♎","♏","♐","♑","♒","♓","🆔","⚛️","☢️","☣️","📴","📳","✴️","🆚","💮","㊙️","㊗️","🅰️","🅱️","🆎","🆑","🅾️","🆘","❌","⭕","🛑","⛔","📛","🚫","💯","💢","♨️","🚷","🚯","🚳","🚱","🔞","📵","🚭","❗","❕","❓","❔","‼️","⁉️","🔅","🔆","⚠️","🚸","🔱","⚜️","🔰","♻️","✅","💹","❇️","✳️","❎","🌐","💠","Ⓜ️","🌀","💤","🏧","🚾","♿","🅿️","🈳","🛂","🛃","🛄","🛅","🚹","🚺","🚼","⚧️","🚻","🚮","🎦","📶","🔣","ℹ️","🔤","🔡","🔠","🆖","🆗","🆙","🆒","🆕","🆓","0️⃣","1️⃣","2️⃣","3️⃣","4️⃣","5️⃣","6️⃣","7️⃣","8️⃣","9️⃣","🔟","🔢","#️⃣","*️⃣","▶️","⏸️","⏹️","⏺️","⏭️","⏮️","⏩","⏪","⏫","⏬","◀️","🔼","🔽","➡️","⬅️","⬆️","⬇️","↗️","↘️","↙️","↖️","↕️","↔️","↪️","↩️","⤴️","⤵️","🔀","🔁","🔂","🔄","🔃","🎵","🎶","➕","➖","➗","✖️","♾️","💲","💱","™️","©️","®️","➰","➿","✔️","☑️","🔘","🔴","🟠","🟡","🟢","🔵","🟣","⚫","⚪","🟤","🔺","🔻","🔸","🔹","🔶","🔷","🔳","🔲","▪️","▫️","◾","◽","◼️","◻️","🟥","🟧","🟨","🟩","🟦","🟪","⬛","⬜","🟫","🔈","🔇","🔉","🔊","🔔","🔕","📣","📢","💬","💭","🗯️","♠️","♣️","♥️","♦️","🃏","🎴","🀄"],
        .flags: ["🏳️","🏴","🏴‍☠️","🏁","🚩","🎌","🏳️‍🌈","🏳️‍⚧️","🇺🇳","🇫🇷","🇺🇸","🇬🇧","🇩🇪","🇪🇸","🇮🇹","🇵🇹","🇧🇪","🇨🇭","🇦🇹","🇳🇱","🇯🇵","🇰🇷","🇨🇳","🇮🇳","🇧🇷","🇲🇽","🇨🇦","🇦🇺","🇷🇺","🇹🇷","🇸🇦","🇦🇪","🇪🇬","🇿🇦","🇳🇬","🇰🇪","🇲🇦","🇹🇳","🇩🇿","🇸🇳","🇨🇮","🇨🇲","🇬🇭","🇵🇱","🇨🇿","🇷🇴","🇭🇺","🇬🇷","🇸🇪","🇳🇴","🇩🇰","🇫🇮","🇮🇪","🇮🇸","🇺🇦","🇮🇱","🇱🇧","🇮🇶","🇮🇷","🇵🇰","🇧🇩","🇮🇩","🇹🇭","🇻🇳","🇵🇭","🇲🇾","🇸🇬","🇹🇼","🇭🇰","🇦🇷","🇨🇱","🇨🇴","🇵🇪","🇻🇪","🇪🇨","🇨🇺","🇩🇴","🇵🇷","🇯🇲","🇹🇹","🇭🇹"],
    ]
}

// MARK: - Emoji Data Manager (FR/EN keyword search)

final class EmojiDataManager: @unchecked Sendable {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    static let shared = EmojiDataManager()
    private init() {}

    func searchEmojis(_ query: String) -> [String] {
        guard !query.isEmpty else { return [] }
        let q = query.lowercased()
        var results: [String] = []
        for category in EmojiGridCategory.allCases where category != .recent {
            results.append(contentsOf: category.emojis.filter { emoji in
                emoji.contains(q) || emojiMatchesKeyword(emoji, keyword: q)
            })
        }
        var seen = Set<String>()
        return Array(results.filter { seen.insert($0).inserted }.prefix(60))
    }

    /// Ceux de `pool` que le texte désigne : un mot-clé qui COMMENCE ainsi (français, anglais), sans casse ni accent, le
    /// nom Unicode anglais, ou l'emoji lui-même.
    func matching(_ text: String, among pool: [String]) -> [String] {
        let wanted = Self.folded(text.trimmingCharacters(in: .whitespacesAndNewlines))
        guard !wanted.isEmpty else { return pool }
        let named = Self.keywords.reduce(into: Set<String>()) { named, entry in
            if Self.folded(entry.key).hasPrefix(wanted) { named.formUnion(entry.value) }
        }
        return pool.filter { emoji in
            if named.contains(emoji) || wanted.contains(emoji) { return true }
            guard let name = emoji.unicodeScalars.first?.properties.name?.lowercased() else { return false }
            return name.split(separator: " ").contains { $0.hasPrefix(wanted) }
        }
    }

    private static func folded(_ text: String) -> String {
        text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil).replacingOccurrences(of: "œ", with: "oe")
    }

    private func emojiMatchesKeyword(_ emoji: String, keyword: String) -> Bool {
        Self.keywords[keyword]?.contains(emoji) ?? false
    }

    private static let keywords: [String: [String]] = [
        "heart": ["❤️","🧡","💛","💚","💙","💜","🖤","🤍","🤎","💔","💕","💞","💓","💗","💖","💘","💝","💟","😍","🥰"],
        "coeur": ["❤️","🧡","💛","💚","💙","💜","🖤","🤍","🤎","💔","💕","💞","💓","💗","💖","💘","💝","💟","😍","🥰"],
        "smile": ["😀","😃","😄","😁","😆","😅","😊","🙂","😉","☺️"],
        "sourire": ["😀","😃","😄","😁","😆","😅","😊","🙂","😉","☺️"],
        "sad": ["😢","😭","😞","😔","🙁","☹️","😥"],
        "triste": ["😢","😭","😞","😔","🙁","☹️","😥"],
        "laugh": ["😂","🤣","😆","😁"],
        "rire": ["😂","🤣","😆","😁"],
        "love": ["❤️","😍","🥰","😘","💕","💖","💗","💞","💝","💘"],
        "amour": ["❤️","😍","🥰","😘","💕","💖","💗","💞","💝","💘"],
        "fire": ["🔥","💥","🌋"],
        "feu": ["🔥","💥","🌋"],
        "ok": ["👌","👍","✅","✔️","🆗"],
        "yes": ["👍","✅","✔️","☑️"],
        "oui": ["👍","✅","✔️","☑️"],
        "no": ["👎","❌","🚫","⛔"],
        "non": ["👎","❌","🚫","⛔"],
        "clap": ["👏","🙌"],
        "applaudir": ["👏","🙌"],
        "think": ["🤔","🧐","💭"],
        "penser": ["🤔","🧐","💭"],
        "cry": ["😢","😭","🥲"],
        "pleurer": ["😢","😭","🥲"],
        "angry": ["😠","😡","🤬","💢"],
        "colere": ["😠","😡","🤬","💢"],
        "party": ["🎉","🎊","🥳","🎈","🎁"],
        "fete": ["🎉","🎊","🥳","🎈","🎁"],
        "cool": ["😎","🆒","❄️"],
        "star": ["⭐","🌟","✨","💫","🌠"],
        "etoile": ["⭐","🌟","✨","💫","🌠"],
        "sun": ["☀️","🌞","🌅","🌄"],
        "soleil": ["☀️","🌞","🌅","🌄"],
        "moon": ["🌙","🌛","🌜","🌝","🌚"],
        "lune": ["🌙","🌛","🌜","🌝","🌚"],
        "dog": ["🐶","🐕","🐩"],
        "chien": ["🐶","🐕","🐩"],
        "cat": ["🐱","🐈","🐈‍⬛"],
        "chat": ["🐱","🐈","🐈‍⬛"],
        "food": ["🍕","🍔","🍟","🌭","🍿","🍩","🍪"],
        "manger": ["🍕","🍔","🍟","🌭","🍿","🍩","🍪"],
        "drink": ["🍺","🍻","🥂","🍷","🍸","☕","🧋"],
        "boire": ["🍺","🍻","🥂","🍷","🍸","☕","🧋"],
        "music": ["🎵","🎶","🎤","🎧","🎸","🎹","🎷"],
        "musique": ["🎵","🎶","🎤","🎧","🎸","🎹","🎷"],
        "sport": ["⚽","🏀","🏈","⚾","🎾","🏐"],
        "car": ["🚗","🚕","🚙","🏎️","🚓"],
        "voiture": ["🚗","🚕","🚙","🏎️","🚓"],
        "plane": ["✈️","🛫","🛬","🛩️"],
        "avion": ["✈️","🛫","🛬","🛩️"],
        "money": ["💰","💵","💴","💶","💷","💸","💳"],
        "argent": ["💰","💵","💴","💶","💷","💸","💳"],
        "france": ["🇫🇷"],
        "usa": ["🇺🇸"],
        "uk": ["🇬🇧"]
    ]
}

// MARK: - Emoji Picker View (Embeddable)

struct EmojiPickerView: View {
    let recentEmojis: [String]
    let onSelect: (String) -> Void

    @State private var searchText = ""
    @State private var selectedCategory: EmojiGridCategory = .smileys
    @AppStorage("frequentEmojis") private var frequentEmojisData: Data = Data()
    @State private var decodedFrequentEmojis: [String]?

    private let columns = Array(repeating: GridItem(.flexible(), spacing: MeeshySpacing.xs), count: 8)

    private var frequentEmojis: [String] {
        decodedFrequentEmojis ?? recentEmojis
    }

    private var emojisToDisplay: [String] {
        if !searchText.isEmpty {
            return EmojiDataManager.shared.searchEmojis(searchText)
        }
        if selectedCategory == .recent {
            return frequentEmojis
        }
        return selectedCategory.emojis
    }

    var body: some View {
        VStack(spacing: 0) {
            // Search bar
            HStack(spacing: MeeshySpacing.sm) {
                Image(systemName: "magnifyingglass")
                    .font(MeeshyFont.relative(MeeshyIconSize.sm))
                    .foregroundStyle(Color.secondary)

                TextField(String(localized: "emoji.search", defaultValue: "Rechercher un emoji"), text: $searchText)
                    .font(MeeshyFont.relative(MeeshyFont.labelSize))
                    .autocorrectionDisabled()

                if !searchText.isEmpty {
                    Button {
                        searchText = ""
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(MeeshyFont.relative(MeeshyIconSize.sm))
                            .foregroundStyle(Color.secondary)
                    }
                    .accessibilityLabel(String(localized: "common.clearSearch", defaultValue: "Effacer la recherche", bundle: .main))
                }
            }
            .padding(.horizontal, MeeshySpacing.smPlus)
            .padding(.vertical, MeeshySpacing.sm)
            .background(Color(UIColor.systemGray6))
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.vertical, MeeshySpacing.sm)

            // Category tabs (hidden during search)
            if searchText.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: MeeshySpacing.xs) {
                        ForEach(EmojiGridCategory.allCases.filter { $0 != .recent || !frequentEmojis.isEmpty }) { category in
                            Button {
                                withAnimation(.easeInOut(duration: 0.2)) {
                                    selectedCategory = category
                                }
                            } label: {
                                Image(systemName: category.icon)
                                    // Doctrine 82i : glyphe d'onglet de catégorie dans un cadre tap fixe
                                    // 36×28 → taille figée (l'icône ne doit pas déborder de l'onglet).
                                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                                    .foregroundStyle(selectedCategory == category ? Color.white : Color.primary)
                                    .frame(width: 36, height: 28)
                                    .background(
                                        RoundedRectangle(cornerRadius: MeeshyRadius.xs)
                                            .fill(selectedCategory == category ? Color.accentColor : Color(.systemGray6))
                                    )
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(category.localizedName)
                            .accessibilityAddTraits(selectedCategory == category ? [.isSelected] : [])
                        }
                    }
                    .padding(.horizontal, MeeshySpacing.md)
                }
                .padding(.vertical, MeeshySpacing.xs)
            }

            Divider()

            // Content
            ScrollView {
                LazyVStack(alignment: .leading, spacing: MeeshySpacing.lg) {
                    // Quick reactions (only when on recent tab and not searching)
                    if searchText.isEmpty && selectedCategory == .recent {
                        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
                            sectionHeader(icon: "face.smiling", title: String(localized: "emoji.quickReactions", defaultValue: "Réactions rapides"))

                            LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 3), spacing: MeeshySpacing.md) {
                                ForEach(recentEmojis.prefix(9), id: \.self) { emoji in
                                    emojiButton(emoji, size: 44)
                                }
                            }
                            .padding(.horizontal, MeeshySpacing.xxxl)
                        }

                        Divider().padding(.vertical, MeeshySpacing.xs)

                        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
                            sectionHeader(icon: "clock", title: String(localized: "emoji.recent", defaultValue: "Utilisés récemment"))

                            LazyVGrid(columns: columns, spacing: MeeshySpacing.sm) {
                                ForEach(frequentEmojis.prefix(24), id: \.self) { emoji in
                                    emojiButton(emoji)
                                }
                            }
                            .padding(.horizontal, MeeshySpacing.md)
                        }
                    } else {
                        // Category emojis or search results
                        LazyVGrid(columns: columns, spacing: MeeshySpacing.xs) {
                            ForEach(emojisToDisplay, id: \.self) { emoji in
                                emojiButton(emoji)
                            }
                        }
                        .padding(.horizontal, MeeshySpacing.md)
                    }
                }
                .padding(.vertical, MeeshySpacing.sm)
            }
        }
        .task(id: frequentEmojisData) {
            decodedFrequentEmojis = try? JSONDecoder().decode([String].self, from: frequentEmojisData)
        }
    }

    // MARK: - Subviews

    private func sectionHeader(icon: String, title: String) -> some View {
        HStack(spacing: MeeshySpacing.xsPlus) {
            Image(systemName: icon)
                .foregroundStyle(Color.secondary)
                .font(MeeshyFont.relative(MeeshyIconSize.xs))
                .accessibilityHidden(true)
            Text(title)
                .font(.subheadline)
                .fontWeight(.semibold)
                .foregroundStyle(Color.secondary)
        }
        .padding(.horizontal, MeeshySpacing.lg)
    }

    private func emojiButton(_ emoji: String, size: CGFloat = 36) -> some View {
        Button {
            selectEmoji(emoji)
        } label: {
            Text(emoji)
                .font(size > 40 ? .largeTitle : .title2)
                .frame(width: size, height: size)
        }
        .buttonStyle(EmojiScaleButtonStyle())
    }

    // MARK: - Logic

    private func selectEmoji(_ emoji: String) {
        var frequent = (try? JSONDecoder().decode([String].self, from: frequentEmojisData)) ?? recentEmojis
        frequent.removeAll { $0 == emoji }
        frequent.insert(emoji, at: 0)
        if frequent.count > 24 {
            frequent = Array(frequent.prefix(24))
        }
        frequentEmojisData = (try? JSONEncoder().encode(frequent)) ?? Data()
        onSelect(emoji)
    }
}

// MARK: - Emoji Picker Sheet

struct EmojiPickerSheet: View {
    let quickReactions: [String]
    /// Le titre de la feuille. Défaut : le contexte d'ORIGINE (une réaction).
    /// Un hôte qui insère l'emoji AILLEURS — le meuble, qui l'ajoute au texte —
    /// passe le sien (`composer.attach.emoji`), sans que les appelants de
    /// réaction (fil, préférences) aient à répéter le défaut.
    var title: LocalizedStringResource = LocalizedStringResource("emoji.title", defaultValue: "Réactions")
    let onSelect: (String) -> Void

    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            EmojiPickerView(recentEmojis: quickReactions, onSelect: onSelect)
                .navigationTitle(Text(title))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main)) { dismiss() }
                    }
                }
        }
    }
}

// MARK: - Emoji Scale Button Style

struct EmojiScaleButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 1.3 : 1.0)
            .animation(.spring(response: 0.2, dampingFraction: 0.6), value: configuration.isPressed)
    }
}
