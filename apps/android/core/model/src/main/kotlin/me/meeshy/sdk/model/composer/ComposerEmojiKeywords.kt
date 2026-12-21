package me.meeshy.sdk.model.composer

/**
 * Les concepts courants d'une conversation, dans les sept langues de l'app (fr, en, es, de, it, pt, ar) — miroir
 * d'iOS `ComposerEmojiKeywords` (#22483, Android #24430). Les noms Unicode ne parlent qu'anglais : cette table porte ce
 * qu'on écrit le plus souvent dans les autres langues. Chaque ligne : un emoji, puis ses mots séparés par des espaces
 * (accents et majuscules indifférents). Distincte de la table de recherche du sélecteur (`EmojiKeywords`), où un
 * concept ouvre une vingtaine d'emojis : ici un mot n'en appelle que quelques-uns.
 */
public object ComposerEmojiKeywords {

    public val entries: List<Pair<String, String>> = listOf(
        "🎂" to "anniversaire anniv birthday cumpleanos geburtstag compleanno aniversario ميلاد",
        "🎉" to "anniversaire anniv fete bravo felicitations party fiesta felicidades feier party festa parabens congrats حفلة مبروك",
        "🥳" to "anniversaire anniv fete party fiesta feier festa celebration celebrer",
        "🍰" to "gateau cake pastel kuchen torta bolo dessert كعكة",
        "❤️" to "amour aime love liebe amore amor cœur coeur heart herz cuore corazon coracao حب قلب",
        "😍" to "magnifique adorable beautiful hermoso wunderschon bellissimo lindo جميل",
        "😘" to "bisou bisous kiss beso kuss bacio beijo قبلة",
        "🤗" to "calin hug abrazo umarmung abbraccio abraco عناق",
        "😂" to "mdr lol haha ptdr jaja hahaha drole funny gracioso lustig divertente engracado kkk ههه",
        "😊" to "merci thanks gracias danke grazie obrigado obrigada شكرا",
        "🙏" to "svp stp please porfavor bitte perfavore favor priere pray رجاء",
        "👍" to "ok oui yes si ja sim daccord okay parfait perfect perfecto perfekt perfetto perfeito تمام نعم",
        "👋" to "salut bonjour coucou hello hi hola hallo ciao ola oi مرحبا اهلا",
        "🌙" to "bonsoir bonne nuit night noche nacht notte noite ليلة",
        "😴" to "dormir sommeil fatigue sleep tired dormir schlafen mude dormire stanco cansado نوم",
        "☕" to "cafe coffee kaffee caffe قهوة",
        "🍕" to "pizza",
        "🍔" to "burger hamburger",
        "🍽️" to "manger repas diner dejeuner eat lunch dinner comer essen mangiare pranzo cena almoco jantar اكل",
        "🍷" to "vin wine vino wein vinho نبيذ",
        "🍺" to "biere beer cerveza bier birra cerveja",
        "🎁" to "anniversaire anniv cadeau gift regalo geschenk presente هدية",
        "🎄" to "noel christmas navidad weihnachten natale natal",
        "🎆" to "nouvel newyear ano neujahr capodanno",
        "✈️" to "avion voyage vol plane flight travel viaje reise flugzeug viaggio aereo viagem aviao سفر طائرة",
        "🚗" to "voiture car coche auto macchina carro سيارة",
        "🚆" to "train tren zug treno trem قطار",
        "🏠" to "maison home casa haus zuhause بيت منزل",
        "🏖️" to "plage vacances beach vacation playa vacaciones strand urlaub spiaggia vacanze praia ferias شاطئ عطلة",
        "☀️" to "soleil sun sol sonne sole شمس",
        "🌧️" to "pluie rain lluvia regen pioggia chuva مطر",
        "❄️" to "neige snow nieve schnee neve ثلج",
        "⚽" to "foot football futbol fussball calcio futebol match كرة",
        "🏀" to "basket basketball baloncesto",
        "🎵" to "musique music musica musik chanson song cancion lied canzone cancao موسيقى",
        "📞" to "appelle appel call llamar anrufen chiamare ligar اتصل",
        "📸" to "photo photos foto fotos picture صورة",
        "🎬" to "film movie pelicula kino cinema",
        "📚" to "livre lire book libro buch lesen leggere livro ler كتاب",
        "💼" to "travail boulot bureau work trabajo arbeit lavoro trabalho عمل",
        "🎓" to "ecole diplome school escuela schule scuola escola examen exam مدرسة",
        "💪" to "courage force strong fuerza stark forte forca قوة",
        "🔥" to "feu fire fuego feuer fuoco fogo top نار",
        "💯" to "exactement exactly exacto genau esatto exatamente",
        "😢" to "triste sad traurig حزين",
        "😭" to "pleure pleurer cry llorar weinen piangere chorar بكاء",
        "😡" to "colere enerve angry enojado wutend arrabbiato zangado غضب",
        "😱" to "peur fear miedo angst paura medo خوف",
        "😮" to "wow waouh incroyable incredible increible unglaublich incredibile",
        "🤔" to "pense penser hmm think pensar denken pensare فكر",
        "😅" to "oups oops ups",
        "😎" to "cool genial super",
        "🥰" to "mignon cute lindo susse carino fofo",
        "🤒" to "malade sick enfermo krank malato doente مريض",
        "💊" to "medicament medicine medicina medizin remedio دواء",
        "🏥" to "hopital hospital krankenhaus ospedale مستشفى",
        "👶" to "bebe baby bambino طفل",
        "🐶" to "chien dog perro hund cane cachorro كلب",
        "🐱" to "chat cat gato katze gatto قطة",
        "🌹" to "rose rosa fleur flower flor blume fiore وردة",
        "💍" to "mariage marier wedding boda hochzeit matrimonio casamento زفاف",
        "🛒" to "courses shopping compras einkaufen spesa تسوق",
        "💰" to "argent money dinero geld soldi dinheiro مال",
        "⏰" to "heure retard late tarde spat ritardo atrasado وقت",
        "🚀" to "vite rapide fast rapido schnell veloce",
        "✅" to "fait done hecho erledigt fatto feito",
        "❌" to "non no nein nao لا",
        "🍀" to "chance luck suerte gluck fortuna sorte حظ",
        "🏃" to "courir sport run correr laufen correre رياضة",
        "🎮" to "jeu jouer game juego spiel gioco jogo لعبة",
    )

    /** Mot replié → emojis, dans l'ordre de la table. Construit une fois, à la première frappe. */
    public val index: Map<String, List<String>> by lazy(LazyThreadSafetyMode.PUBLICATION) {
        entries
            .flatMap { (emoji, words) -> ComposerTextEmojis.words(words).map { word -> word to emoji } }
            .groupBy(keySelector = { it.first }, valueTransform = { it.second })
    }
}
