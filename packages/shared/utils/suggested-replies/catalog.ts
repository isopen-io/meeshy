/**
 * LE CATALOGUE DU PLANCHER des réponses suggérées (#22904, #22907) — SOURCE UNIQUE.
 *
 * Le plancher est l'étage SANS modèle : il reconnaît une situation (salutation,
 * remerciement, question fermée…) par des lexiques et des règles, puis propose trois
 * phrases relues. Il sert l'arabe partout, marche sans aucun modèle et se tait quand il
 * ne reconnaît rien : mieux vaut rien qu'une puce fausse.
 *
 * Ce fichier est la seule copie écrite à la main. Les miroirs Swift (MeeshySDK) et Kotlin
 * (`:core:model`) en sont GÉNÉRÉS par `scripts/generate-suggested-replies-mirrors.ts`
 * (`bun run suggested-replies:generate`), et `__tests__/suggested-replies-mirrors.test.ts`
 * rougit sur tout écart. Les phrases et les lexiques s'écrivent sous leur forme NATURELLE :
 * chaque plateforme les normalise à l'exécution par la même règle (`text.ts`).
 *
 * Les phrases sont à faire relire par des locuteurs natifs avant la mise en service large
 * (#22907) ; elles évitent le genre du destinataire quand la langue le permet.
 */
import type { SuggestedReplySituation, SuggestedReplyStance } from '../../types/suggested-replies.js';

export const SUGGESTED_REPLY_CATALOG_VERSION = 1;

/** Les langues d'interface de Meeshy : celles où le plancher sait lire et écrire. */
export const SUGGESTED_REPLY_LANGUAGES = ['fr', 'en', 'es', 'de', 'pt', 'it', 'ar'] as const;
export type SuggestedReplyLanguage = (typeof SUGGESTED_REPLY_LANGUAGES)[number];

/** Les situations reconnues dans un TEXTE par un lexique, dans l'ordre où on les essaie. */
export type SuggestedReplyTextSituation = Exclude<
  SuggestedReplySituation,
  'missed-call' | 'location' | 'media' | 'yes-no-question'
>;

export type SuggestedReplyRule = {
  readonly situation: SuggestedReplyTextSituation;
  /** La situation n'existe que dans une question (`?`, `؟`, `¿…`). */
  readonly question: boolean;
  /** Au-delà de ce nombre de mots, le message dit autre chose : la situation ne vaut plus. */
  readonly maxTokens: number | null;
};

export const SUGGESTED_REPLY_RULES: readonly SuggestedReplyRule[] = [
  { situation: 'how-are-you', question: true, maxTokens: null },
  { situation: 'time-question', question: true, maxTokens: null },
  { situation: 'place-question', question: true, maxTokens: null },
  { situation: 'invitation', question: true, maxTokens: null },
  { situation: 'farewell', question: false, maxTokens: 6 },
  { situation: 'thanks', question: false, maxTokens: null },
  { situation: 'apology', question: false, maxTokens: null },
  { situation: 'good-news', question: false, maxTokens: null },
  { situation: 'bad-news', question: false, maxTokens: null },
  { situation: 'laughter', question: false, maxTokens: null },
  { situation: 'greeting', question: false, maxTokens: 4 },
  { situation: 'acknowledgement', question: false, maxTokens: 3 },
  { situation: 'open-question', question: true, maxTokens: null },
];

export const SUGGESTED_REPLY_LIMITS = {
  /** Messages reçus au plus dans la fenêtre du contexte (mes messages s'y intercalent). */
  contextReceived: 10,
  /** Entrées au plus dans la fenêtre du contexte. */
  contextEntries: 16,
  /** Mots au plus par entrée du contexte. */
  contextWords: 60,
  /** Exemples de ton au plus, tirés du fil courant (D11, #26783). */
  styleExamples: 5,
  /** En dessous de ce nombre d'exemples, le modèle n'en reçoit aucun. */
  styleExamplesMin: 2,
  /** Mots au plus d'un exemple de ton. */
  styleWords: 12,
  /** Mots au plus par suggestion d'un message. */
  replyWords: 8,
  /** Unités UTF-16 au plus par suggestion. */
  replyChars: 60,
  /** Au-delà de ce nombre de membres actifs, un groupe ne reçoit aucune suggestion. */
  groupMembers: 8,
} as const;

type Lexicon = Readonly<Record<SuggestedReplyLanguage, readonly string[]>>;

export const SUGGESTED_REPLY_LEXICON: Readonly<Record<SuggestedReplyTextSituation, Lexicon>> = {
  'how-are-you': {
    fr: ['ça va', 'comment vas-tu', 'comment tu vas', 'comment allez-vous', 'tu vas bien', 'vous allez bien', 'la forme', 'quoi de neuf', 'ça roule'],
    en: ['how are you', 'how r u', 'how are u', "how's it going", 'how is it going', 'how you doing', "what's up", 'whats up', 'sup', 'how have you been'],
    es: ['qué tal', 'cómo estás', 'cómo está', 'cómo andas', 'cómo te va', 'todo bien'],
    de: ["wie geht's", 'wie gehts', 'wie geht es dir', 'wie geht es ihnen', 'alles gut', 'alles klar bei dir', 'was geht'],
    pt: ['tudo bem', 'tudo bom', 'como vai', 'como você está', 'como estás', 'como está', 'e aí', 'beleza'],
    it: ['come va', 'come stai', 'come sta', 'tutto bene', 'tutto ok', 'che si dice'],
    ar: ['كيف الحال', 'كيف حالك', 'شلونك', 'كيفك', 'أخبارك', 'عامل ايه', 'ازيك'],
  },
  'time-question': {
    fr: ['quand', 'à quelle heure', 'quelle heure', 'vers quelle heure', 'quel jour', 'à partir de quand'],
    en: ['when', 'what time', 'which day', 'what day'],
    es: ['cuándo', 'a qué hora', 'qué hora', 'qué día'],
    de: ['wann', 'um wie viel uhr', 'wie spät', 'welcher tag', 'an welchem tag', 'um welche uhrzeit'],
    pt: ['quando', 'que horas', 'a que horas', 'que dia'],
    it: ['quando', 'a che ora', 'che ora', 'che giorno'],
    ar: ['متى', 'أي ساعة', 'الساعة كم', 'كم الساعة', 'أي يوم'],
  },
  invitation: {
    fr: ['ça te dit', 'ça vous dit', 'on se fait', 'on se voit', 'tu viens', 'vous venez', 'tu veux venir', 'on sort', 'partant', 'partante', 'dispo', 'disponible'],
    en: ['want to', 'wanna', "let's", 'lets', 'are you free', 'you free', 'are you coming', 'join us', 'come over', 'up for'],
    es: ['quieres venir', 'te apetece', 'te animas', 'vamos a', 'vienes', 'nos vemos', 'te vienes', 'estás libre', 'quieres ir'],
    de: ['hast du lust', 'lust auf', 'kommst du', 'lass uns', 'wollen wir', 'hast du zeit', 'bist du dabei', 'gehen wir'],
    pt: ['quer vir', 'vamos', 'bora', 'topa', 'quer ir', 'vem', 'tá livre', 'está livre', 'a gente se vê'],
    it: ['ti va', 'vuoi venire', 'andiamo', 'vieni', 'ci vediamo', 'sei libero', 'sei libera', 'usciamo'],
    ar: ['تحب تجي', 'تجي', 'نطلع', 'هل تريد', 'بدك', 'تعال', 'نلتقي', 'فاضي', 'فاضية'],
  },
  'place-question': {
    fr: ['où es-tu', 'où êtes-vous', "t'es où", 'tu es où', 'vous êtes où', "c'est où", 'où ça', 'où est', 'où on', 'quel endroit', 'quelle adresse', 'on se retrouve où'],
    en: ['where', 'what address', 'which place'],
    es: ['dónde', 'adónde', 'qué dirección'],
    de: ['wo', 'wohin', 'welche adresse'],
    pt: ['onde', 'aonde', 'qual endereço'],
    it: ['dove', 'quale indirizzo'],
    ar: ['وين', 'أين', 'فين', 'العنوان'],
  },
  farewell: {
    fr: ['bonne nuit', 'bonne soirée', 'bonne journée', 'à demain', 'à plus', 'à bientôt', 'bisous', 'bises', 'au revoir', 'à tout à l’heure', 'à tout', 'bon week-end', 'bonne fin de journée'],
    en: ['good night', 'goodnight', 'see you', 'see ya', 'bye', 'goodbye', 'take care', 'talk later', 'ttyl', 'have a good day', 'have a nice day', 'cya'],
    es: ['buenas noches', 'hasta mañana', 'hasta luego', 'hasta pronto', 'adiós', 'chao', 'nos vemos', 'cuídate', 'buen día'],
    de: ['gute nacht', 'bis morgen', 'bis bald', 'bis später', 'tschüss', 'ciao', 'schönen tag', 'schönen abend', "mach's gut", 'auf wiedersehen'],
    pt: ['boa noite', 'até amanhã', 'até logo', 'até mais', 'tchau', 'fica bem'],
    it: ['buonanotte', 'buona notte', 'a domani', 'a presto', 'ci sentiamo', 'ciao ciao', 'arrivederci', 'buona serata', 'buona giornata'],
    ar: ['تصبح على خير', 'تصبحين على خير', 'مع السلامة', 'إلى اللقاء', 'أراك لاحقا', 'أشوفك', 'باي', 'ليلة سعيدة', 'يومك سعيد'],
  },
  thanks: {
    fr: ['merci', 'je te remercie', 'je vous remercie', 'trop gentil', "c'est gentil", 'mercii'],
    en: ['thanks', 'thank you', 'thx', 'ty', 'much appreciated', 'appreciate it'],
    es: ['gracias', 'muchas gracias', 'mil gracias', 'te lo agradezco'],
    de: ['danke', 'dankeschön', 'vielen dank', 'danke schön'],
    pt: ['obrigado', 'obrigada', 'valeu', 'brigado', 'brigada'],
    it: ['grazie', 'grazie mille', 'ti ringrazio'],
    ar: ['شكرا', 'مشكور', 'مشكورة', 'يعطيك العافية', 'تسلم', 'ممنون'],
  },
  apology: {
    fr: ['désolé', 'désolée', 'pardon', 'excuse-moi', 'excusez-moi', 'dsl', "je m'excuse", 'navré', 'navrée'],
    en: ['sorry', 'my bad', 'apologies', 'i apologize', 'forgive me'],
    es: ['perdón', 'lo siento', 'perdona', 'disculpa', 'disculpe'],
    de: ['sorry', 'entschuldigung', 'tut mir leid', 'verzeihung'],
    pt: ['desculpa', 'desculpe', 'foi mal', 'perdão', 'sinto muito'],
    it: ['scusa', 'scusami', 'mi dispiace', 'perdonami', 'scusate'],
    ar: ['آسف', 'آسفة', 'سامحني', 'عذرا', 'معذرة', 'اعذرني'],
  },
  'good-news': {
    fr: ["j'ai réussi", 'je suis pris', 'je suis prise', 'on a gagné', "j'ai gagné", 'je me marie', 'on se marie', 'enceinte', 'bonne nouvelle', "j'ai eu mon permis", "j'ai eu mon bac", "j'ai le poste", 'admis', 'admise', 'diplômé', 'diplômée'],
    en: ['i passed', 'i got the job', 'got the job', 'we won', 'i won', 'good news', 'engaged', 'pregnant', 'promoted', 'graduated'],
    es: ['aprobé', 'me dieron el trabajo', 'ganamos', 'gané', 'buenas noticias', 'me caso', 'embarazada', 'me ascendieron', 'me gradué'],
    de: ['bestanden', 'geschafft', 'gewonnen', 'gute nachrichten', 'verlobt', 'schwanger', 'befördert', 'ich habe den job'],
    pt: ['passei', 'consegui', 'ganhamos', 'ganhei', 'boa notícia', 'boas notícias', 'vou casar', 'grávida', 'fui promovido', 'fui promovida', 'me formei'],
    it: ['ho passato', "ce l'ho fatta", 'abbiamo vinto', 'ho vinto', 'bella notizia', 'buone notizie', 'mi sposo', 'incinta', 'promosso', 'promossa', 'mi sono laureato', 'mi sono laureata'],
    ar: ['نجحت', 'فزنا', 'فزت', 'خبر سار', 'أخبار سارة', 'سأتزوج', 'حامل', 'ترقيت', 'تخرجت'],
  },
  'bad-news': {
    fr: ["j'ai raté", 'raté mon', 'loupé', 'en retard', 'annulé', 'annulée', 'galère', "j'ai perdu", 'mauvaise nouvelle', "c'est nul", 'dommage', 'pas de chance'],
    en: ['i failed', 'failed', 'missed', 'i lost', 'running late', 'cancelled', 'canceled', 'bad news', 'that sucks', 'unfortunately', 'bad day'],
    es: ['suspendí', 'perdí', 'llego tarde', 'cancelado', 'cancelaron', 'malas noticias', 'qué mal', 'mala suerte'],
    de: ['durchgefallen', 'verpasst', 'verloren', 'verspätet', 'abgesagt', 'schlechte nachrichten', 'so ein mist', 'pech'],
    pt: ['reprovei', 'perdi', 'atrasado', 'atrasada', 'cancelado', 'cancelaram', 'má notícia', 'más notícias', 'que pena', 'azar'],
    it: ['bocciato', 'bocciata', 'ho perso', 'in ritardo', 'cancellato', 'annullato', 'brutte notizie', 'che peccato', 'sfortuna'],
    ar: ['رسبت', 'خسرت', 'فاتني', 'متأخر', 'تأخرت', 'ألغي', 'أخبار سيئة', 'للأسف', 'حظ سيء'],
  },
  laughter: {
    fr: ['jpp', 'trop drôle'],
    en: ['so funny', 'too funny'],
    es: ['qué risa', 'me muero de risa'],
    de: ['zu geil', 'so lustig'],
    pt: ['muito engraçado'],
    it: ['che ridere', 'troppo divertente'],
    ar: ['ضحكتني'],
  },
  greeting: {
    fr: ['salut', 'bonjour', 'bonsoir', 'coucou', 'hello', 'hey', 'yo', 'slt', 'cc', 'wesh'],
    en: ['hi', 'hello', 'hey', 'good morning', 'good evening', 'good afternoon', 'yo', 'hiya', 'howdy'],
    es: ['hola', 'buenos días', 'buenas tardes', 'buenas', 'hey', 'qué onda'],
    de: ['hallo', 'hi', 'hey', 'guten morgen', 'guten tag', 'guten abend', 'moin', 'servus', 'grüß dich'],
    pt: ['oi', 'olá', 'bom dia', 'boa tarde', 'e aí', 'opa'],
    it: ['ciao', 'buongiorno', 'buonasera', 'salve', 'ehi', 'hey'],
    ar: ['مرحبا', 'أهلا', 'السلام عليكم', 'صباح الخير', 'مساء الخير', 'هلا', 'هاي'],
  },
  acknowledgement: {
    fr: ['ok', 'okay', "d'accord", 'dac', 'ça marche', 'reçu', 'noté', 'parfait', 'super', 'top', 'nickel', 'entendu', 'ça roule'],
    en: ['ok', 'okay', 'k', 'got it', 'sounds good', 'noted', 'perfect', 'great', 'cool', 'alright', 'sure'],
    es: ['vale', 'ok', 'de acuerdo', 'perfecto', 'genial', 'entendido', 'listo', 'dale'],
    de: ['ok', 'okay', 'alles klar', 'passt', 'perfekt', 'super', 'verstanden', 'geht klar', 'gut'],
    pt: ['ok', 'beleza', 'combinado', 'perfeito', 'ótimo', 'certo', 'entendi', 'fechado', 'show'],
    it: ['ok', 'va bene', 'perfetto', 'ottimo', "d'accordo", 'capito', 'ricevuto'],
    ar: ['تمام', 'ماشي', 'حسنا', 'اوكي', 'طيب', 'ممتاز', 'وصلت'],
  },
  'open-question': {
    fr: ['quoi', 'comment', 'pourquoi', 'qui', 'quel', 'quelle', 'quels', 'quelles', 'combien', 'lequel', 'laquelle', "qu'est-ce"],
    en: ['what', 'why', 'how', 'who', 'which', 'whose', 'whom'],
    es: ['qué haces', 'por qué', 'cómo', 'quién', 'quiénes', 'cuál', 'cuáles', 'cuánto', 'cuánta', 'qué es', 'qué pasó'],
    de: ['was', 'warum', 'wieso', 'weshalb', 'wie', 'wer', 'wen', 'wem', 'welche', 'welcher', 'welches'],
    pt: ['o que', 'por que', 'porque', 'como', 'quem', 'qual', 'quais', 'quanto', 'quanta'],
    it: ['cosa', 'che cosa', 'perché', 'come', 'chi', 'quale', 'quali', 'quanto', 'quanta'],
    ar: ['ماذا', 'لماذا', 'ليش', 'ليه', 'شو', 'ايش', 'ما هو', 'ما هي', 'كم', 'أي'],
  },
};

/**
 * Le rire répété ne s'écrit pas en liste : il se reconnaît par un MOTIF sur un mot
 * normalisé (ancré, appliqué mot par mot, identique dans les trois moteurs de regex).
 */
export const SUGGESTED_REPLY_LAUGHTER_PATTERNS: readonly string[] = [
  '^(?=[ah]*h)(?=[ah]*a)[ah]{4,}$',
  '^(?:he){2,}h?$',
  '^(?:hi){2,}h?$',
  '^(?=[aj]*j)(?=[aj]*a)[aj]{4,}$',
  '^(?:je){2,}j?$',
  '^k{3,}$',
  '^(?:rs){2,}$',
  '^h{3,}$',
  '^ه{3,}$',
  '^x+d+$',
  '^(?:lo)+l$',
  '^m+d+r+$',
  '^p+t+d+r+$',
  '^(?:l+m+f*a+o+|r+o+f+l+)$',
];

export const SUGGESTED_REPLY_LAUGHTER_EMOJI: readonly string[] = ['😂', '🤣', '😆', '😹'];

/**
 * Les sujets où le plancher comme le modèle se TAISENT : deuil, maladie, automutilation,
 * violence, sexualité, harcèlement, détresse. Lus dans TOUTES les langues à la fois : une
 * langue mal étiquetée ne doit pas faire passer un message de deuil pour une bonne
 * nouvelle. Un faux positif rend le silence, jamais une puce déplacée.
 */
export const SUGGESTED_REPLY_SENSITIVE: Lexicon = {
  fr: ['décès', 'décédé', 'décédée', 'mort', 'morte', 'enterrement', 'funérailles', 'condoléances', 'cancer', 'hôpital', 'malade', 'maladie', 'suicide', 'me tuer', 'en finir', 'me faire du mal', 'dépression', 'déprimé', 'déprimée', 'harcelé', 'harcelée', 'harcèlement', 'agressé', 'agressée', 'viol', 'violée', 'frappé', 'frappée', 'accident', 'urgences', "je n'en peux plus", 'au bout du rouleau', 'sexe', 'nudes'],
  en: ['died', 'passed away', 'death', 'dead', 'funeral', 'condolences', 'cancer', 'hospital', 'sick', 'illness', 'suicide', 'kill myself', 'end it all', 'hurt myself', 'self harm', 'depressed', 'depression', 'harassed', 'harassment', 'assaulted', 'raped', 'rape', 'abuse', 'abused', 'accident', 'emergency', "can't take it anymore", 'sex', 'nudes'],
  es: ['murió', 'falleció', 'muerte', 'muerto', 'funeral', 'entierro', 'condolencias', 'cáncer', 'hospital', 'enfermo', 'enferma', 'enfermedad', 'suicidio', 'matarme', 'hacerme daño', 'deprimido', 'deprimida', 'depresión', 'acoso', 'acosado', 'acosada', 'agredido', 'agredida', 'violación', 'abuso', 'accidente', 'urgencias', 'no puedo más', 'sexo'],
  de: ['gestorben', 'verstorben', 'tod', 'ist tot', 'sind tot', 'beerdigung', 'beileid', 'krebs', 'krankenhaus', 'krank', 'krankheit', 'suizid', 'selbstmord', 'umbringen', 'mir weh tun', 'depressiv', 'depression', 'belästigt', 'belästigung', 'angegriffen', 'vergewaltigt', 'missbrauch', 'unfall', 'notaufnahme', 'ich kann nicht mehr', 'sex'],
  pt: ['morreu', 'faleceu', 'morte', 'morto', 'funeral', 'enterro', 'velório', 'condolências', 'câncer', 'hospital', 'doente', 'doença', 'suicídio', 'me matar', 'me machucar', 'deprimido', 'deprimida', 'depressão', 'assédio', 'assediado', 'assediada', 'agredido', 'agredida', 'estupro', 'abuso', 'acidente', 'emergência', 'não aguento mais', 'sexo'],
  it: ['morto', 'morta', 'deceduto', 'deceduta', 'morte', 'funerale', 'condoglianze', 'cancro', 'tumore', 'ospedale', 'malato', 'malata', 'malattia', 'suicidio', 'uccidermi', 'farmi del male', 'depresso', 'depressa', 'depressione', 'molestie', 'molestato', 'molestata', 'aggredito', 'aggredita', 'stupro', 'abuso', 'incidente', 'pronto soccorso', 'non ce la faccio più', 'sesso'],
  ar: ['توفي', 'توفيت', 'مات', 'ماتت', 'وفاة', 'جنازة', 'عزاء', 'سرطان', 'مستشفى', 'مريض', 'مريضة', 'مرض', 'انتحار', 'أقتل نفسي', 'اكتئاب', 'مكتئب', 'مكتئبة', 'تحرش', 'اعتداء', 'اغتصاب', 'حادث', 'طوارئ', 'لم أعد أحتمل', 'جنس'],
};

/** Les mots qu'aucune suggestion ne propose, dans quelque langue que ce soit. */
export const SUGGESTED_REPLY_BLOCKED: Lexicon = {
  fr: ['connard', 'connasse', 'salope', 'pute', 'putain', 'merde', 'enculé', 'nique', 'bâtard'],
  en: ['fuck', 'shit', 'bitch', 'asshole', 'bastard', 'cunt', 'dick'],
  es: ['puta', 'mierda', 'cabrón', 'pendejo', 'gilipollas', 'joder'],
  de: ['scheiße', 'arschloch', 'fick', 'hure', 'wichser', 'fotze'],
  pt: ['porra', 'caralho', 'puta', 'merda', 'foda', 'viado'],
  it: ['cazzo', 'stronzo', 'puttana', 'vaffanculo', 'merda'],
  ar: ['شرموطة', 'عاهرة', 'منيوك', 'كس'],
};

type Replies = Readonly<Record<SuggestedReplyLanguage, readonly (readonly [SuggestedReplyStance, string])[]>>;

/** Trois phrases par situation et par langue, dans l'ordre de la rangée ; au moins une n'est pas positive. */
export const SUGGESTED_REPLY_PHRASES: Readonly<Record<SuggestedReplySituation, Replies>> = {
  greeting: {
    fr: [['positive', 'Salut !'], ['positive', 'Hello 😊'], ['neutral', 'Salut, ça va ?']],
    en: [['positive', 'Hi!'], ['positive', 'Hey 😊'], ['neutral', 'Hey, how are you?']],
    es: [['positive', '¡Hola!'], ['positive', '¡Buenas! 😊'], ['neutral', 'Hola, ¿qué tal?']],
    de: [['positive', 'Hallo!'], ['positive', 'Hey 😊'], ['neutral', "Hi, wie geht's?"]],
    pt: [['positive', 'Oi!'], ['positive', 'Olá 😊'], ['neutral', 'Oi, tudo bem?']],
    it: [['positive', 'Ciao!'], ['positive', 'Ehi 😊'], ['neutral', 'Ciao, come va?']],
    ar: [['positive', 'أهلاً!'], ['positive', 'مرحبا 😊'], ['neutral', 'أهلاً، كيف الحال؟']],
  },
  'how-are-you': {
    fr: [['positive', 'Ça va bien, et toi ?'], ['neutral', 'Tranquille, et toi ?'], ['negative', 'Bof, et toi ?']],
    en: [['positive', 'Good, you?'], ['neutral', 'Not bad, you?'], ['negative', 'Meh, you?']],
    es: [['positive', 'Bien, ¿y tú?'], ['neutral', 'Todo tranquilo, ¿y tú?'], ['negative', 'Regular, ¿y tú?']],
    de: [['positive', 'Gut, und dir?'], ['neutral', 'Passt, und dir?'], ['negative', 'Geht so, und dir?']],
    pt: [['positive', 'Tudo bem, e você?'], ['neutral', 'Tudo certo, e você?'], ['negative', 'Mais ou menos, e você?']],
    it: [['positive', 'Bene, e tu?'], ['neutral', 'Tutto ok, e tu?'], ['negative', 'Così così, e tu?']],
    ar: [['positive', 'بخير، وأنت؟'], ['neutral', 'تمام، وأنت؟'], ['negative', 'لست بخير تمامًا، وأنت؟']],
  },
  thanks: {
    fr: [['positive', 'Avec plaisir !'], ['positive', 'De rien 😊'], ['neutral', "C'est normal"]],
    en: [['positive', "You're welcome!"], ['positive', 'Anytime 😊'], ['neutral', 'No problem']],
    es: [['positive', '¡De nada!'], ['positive', 'Con gusto 😊'], ['neutral', 'No hay de qué']],
    de: [['positive', 'Gern geschehen!'], ['positive', 'Gerne 😊'], ['neutral', 'Kein Problem']],
    pt: [['positive', 'De nada!'], ['positive', 'Por nada 😊'], ['neutral', 'Imagina']],
    it: [['positive', 'Prego!'], ['positive', 'Figurati 😊'], ['neutral', 'Di niente']],
    ar: [['positive', 'عفوًا!'], ['positive', 'على الرحب والسعة 😊'], ['neutral', 'لا شكر على واجب']],
  },
  'yes-no-question': {
    fr: [['positive', 'Oui'], ['neutral', 'Je ne sais pas encore'], ['negative', 'Non']],
    en: [['positive', 'Yes'], ['neutral', 'Not sure yet'], ['negative', 'No']],
    es: [['positive', 'Sí'], ['neutral', 'Todavía no sé'], ['negative', 'No']],
    de: [['positive', 'Ja'], ['neutral', 'Weiß ich noch nicht'], ['negative', 'Nein']],
    pt: [['positive', 'Sim'], ['neutral', 'Ainda não sei'], ['negative', 'Não']],
    it: [['positive', 'Sì'], ['neutral', 'Non so ancora'], ['negative', 'No']],
    ar: [['positive', 'نعم'], ['neutral', 'لا أعرف بعد'], ['negative', 'لا']],
  },
  'open-question': {
    fr: [['neutral', 'Je te dis ça vite'], ['neutral', 'Bonne question !'], ['negative', 'Je ne sais pas']],
    en: [['neutral', "I'll let you know"], ['neutral', 'Good question!'], ['negative', "I don't know"]],
    es: [['neutral', 'Te digo pronto'], ['neutral', '¡Buena pregunta!'], ['negative', 'No sé']],
    de: [['neutral', 'Ich sag dir Bescheid'], ['neutral', 'Gute Frage!'], ['negative', 'Keine Ahnung']],
    pt: [['neutral', 'Já te digo'], ['neutral', 'Boa pergunta!'], ['negative', 'Não sei']],
    it: [['neutral', 'Ti faccio sapere'], ['neutral', 'Bella domanda!'], ['negative', 'Non lo so']],
    ar: [['neutral', 'سأخبرك قريبًا'], ['neutral', 'سؤال جيد!'], ['negative', 'لا أعرف']],
  },
  invitation: {
    fr: [['positive', 'Avec plaisir !'], ['neutral', 'Quand ?'], ['negative', 'Je ne peux pas 😕']],
    en: [['positive', "I'd love to!"], ['neutral', 'When?'], ['negative', "I can't 😕"]],
    es: [['positive', '¡Me encantaría!'], ['neutral', '¿Cuándo?'], ['negative', 'No puedo 😕']],
    de: [['positive', 'Gerne!'], ['neutral', 'Wann?'], ['negative', 'Ich kann leider nicht 😕']],
    pt: [['positive', 'Adoraria!'], ['neutral', 'Quando?'], ['negative', 'Não posso 😕']],
    it: [['positive', 'Volentieri!'], ['neutral', 'Quando?'], ['negative', 'Non posso 😕']],
    ar: [['positive', 'بكل سرور!'], ['neutral', 'متى؟'], ['negative', 'لا أستطيع 😕']],
  },
  'time-question': {
    fr: [['neutral', 'Ce soir ?'], ['neutral', 'Je te dis vite'], ['positive', 'Quand tu veux']],
    en: [['neutral', 'Tonight?'], ['neutral', "I'll let you know"], ['positive', 'Whenever you want']],
    es: [['neutral', '¿Esta noche?'], ['neutral', 'Te digo pronto'], ['positive', 'Cuando quieras']],
    de: [['neutral', 'Heute Abend?'], ['neutral', 'Ich sag dir Bescheid'], ['positive', 'Wann du willst']],
    pt: [['neutral', 'Hoje à noite?'], ['neutral', 'Já te digo'], ['positive', 'Quando quiser']],
    it: [['neutral', 'Stasera?'], ['neutral', 'Ti faccio sapere'], ['positive', 'Quando vuoi']],
    ar: [['neutral', 'الليلة؟'], ['neutral', 'سأخبرك قريبًا'], ['positive', 'في أي وقت يناسبك']],
  },
  'place-question': {
    fr: [['neutral', "Je t'envoie l'adresse"], ['positive', 'Où tu veux'], ['neutral', 'Je regarde et je te dis']],
    en: [['neutral', "I'll send the address"], ['positive', 'Wherever you want'], ['neutral', "I'll check and tell you"]],
    es: [['neutral', 'Te mando la dirección'], ['positive', 'Donde quieras'], ['neutral', 'Lo miro y te digo']],
    de: [['neutral', 'Ich schick dir die Adresse'], ['positive', 'Wo du willst'], ['neutral', 'Ich schau nach']],
    pt: [['neutral', 'Te mando o endereço'], ['positive', 'Onde quiser'], ['neutral', 'Vou ver e te digo']],
    it: [['neutral', "Ti mando l'indirizzo"], ['positive', 'Dove vuoi'], ['neutral', 'Controllo e ti dico']],
    ar: [['neutral', 'سأرسل لك العنوان'], ['positive', 'أينما يناسبك'], ['neutral', 'سأتحقق وأخبرك']],
  },
  'good-news': {
    fr: [['positive', 'Félicitations !'], ['positive', 'Trop bien ! 🎉'], ['neutral', 'Raconte !']],
    en: [['positive', 'Congrats!'], ['positive', "That's great! 🎉"], ['neutral', 'Tell me more!']],
    es: [['positive', '¡Felicidades!'], ['positive', '¡Qué bien! 🎉'], ['neutral', '¡Cuéntame!']],
    de: [['positive', 'Glückwunsch!'], ['positive', 'Wie toll! 🎉'], ['neutral', 'Erzähl!']],
    pt: [['positive', 'Parabéns!'], ['positive', 'Que demais! 🎉'], ['neutral', 'Conta tudo!']],
    it: [['positive', 'Congratulazioni!'], ['positive', 'Che bello! 🎉'], ['neutral', 'Racconta!']],
    ar: [['positive', 'مبروك!'], ['positive', 'رائع! 🎉'], ['neutral', 'يا له من خبر!']],
  },
  'bad-news': {
    fr: [['negative', 'Oh non…'], ['neutral', 'Courage 💪'], ['neutral', 'Tu veux en parler ?']],
    en: [['negative', 'Oh no…'], ['neutral', 'Hang in there 💪'], ['neutral', 'Want to talk?']],
    es: [['negative', 'Oh no…'], ['neutral', 'Ánimo 💪'], ['neutral', '¿Quieres hablar?']],
    de: [['negative', 'Oh nein…'], ['neutral', 'Kopf hoch 💪'], ['neutral', 'Willst du reden?']],
    pt: [['negative', 'Ah não…'], ['neutral', 'Força 💪'], ['neutral', 'Quer conversar?']],
    it: [['negative', 'Oh no…'], ['neutral', 'Forza 💪'], ['neutral', 'Vuoi parlarne?']],
    ar: [['negative', 'يا للأسف…'], ['neutral', 'قلبي معك'], ['neutral', 'هل نتحدث؟']],
  },
  apology: {
    fr: [['positive', 'Pas de souci'], ['positive', "Ce n'est rien"], ['neutral', 'Ça arrive']],
    en: [['positive', 'No worries'], ['positive', "It's fine"], ['neutral', 'It happens']],
    es: [['positive', 'No pasa nada'], ['positive', 'No te preocupes'], ['neutral', 'Pasa a veces']],
    de: [['positive', 'Kein Problem'], ['positive', 'Alles gut'], ['neutral', 'Kann passieren']],
    pt: [['positive', 'Sem problemas'], ['positive', 'Tudo bem'], ['neutral', 'Acontece']],
    it: [['positive', 'Nessun problema'], ['positive', 'Non ti preoccupare'], ['neutral', 'Capita']],
    ar: [['positive', 'لا مشكلة'], ['positive', 'لا بأس'], ['neutral', 'يحدث هذا']],
  },
  laughter: {
    fr: [['positive', '😂'], ['positive', 'Mdr'], ['neutral', 'Grave']],
    en: [['positive', '😂'], ['positive', 'Haha'], ['neutral', 'So true']],
    es: [['positive', '😂'], ['positive', 'Jajaja'], ['neutral', 'Total']],
    de: [['positive', '😂'], ['positive', 'Haha'], ['neutral', 'Stimmt']],
    pt: [['positive', '😂'], ['positive', 'Kkkkk'], ['neutral', 'Verdade']],
    it: [['positive', '😂'], ['positive', 'Ahaha'], ['neutral', 'Vero']],
    ar: [['positive', '😂'], ['positive', 'هههه'], ['neutral', 'صحيح']],
  },
  farewell: {
    fr: [['positive', 'Toi aussi !'], ['positive', 'À bientôt 👋'], ['neutral', 'À plus']],
    en: [['positive', 'You too!'], ['positive', 'See you 👋'], ['neutral', 'Bye']],
    es: [['positive', '¡Igualmente!'], ['positive', 'Hasta pronto 👋'], ['neutral', 'Chao']],
    de: [['positive', 'Dir auch!'], ['positive', 'Bis bald 👋'], ['neutral', 'Tschüss']],
    pt: [['positive', 'Pra você também!'], ['positive', 'Até logo 👋'], ['neutral', 'Tchau']],
    it: [['positive', 'Anche a te!'], ['positive', 'A presto 👋'], ['neutral', 'Ciao']],
    ar: [['positive', 'وأنت أيضًا!'], ['positive', 'إلى اللقاء 👋'], ['neutral', 'مع السلامة']],
  },
  acknowledgement: {
    fr: [['positive', 'Parfait 👍'], ['positive', 'Super'], ['neutral', 'Ça marche']],
    en: [['positive', 'Perfect 👍'], ['positive', 'Great'], ['neutral', 'Sounds good']],
    es: [['positive', 'Perfecto 👍'], ['positive', 'Genial'], ['neutral', 'Vale']],
    de: [['positive', 'Perfekt 👍'], ['positive', 'Super'], ['neutral', 'Passt']],
    pt: [['positive', 'Perfeito 👍'], ['positive', 'Ótimo'], ['neutral', 'Combinado']],
    it: [['positive', 'Perfetto 👍'], ['positive', 'Ottimo'], ['neutral', 'Va bene']],
    ar: [['positive', 'ممتاز 👍'], ['positive', 'رائع'], ['neutral', 'تمام']],
  },
  media: {
    fr: [['positive', '😍'], ['positive', 'Trop bien !'], ['neutral', '😮']],
    en: [['positive', '😍'], ['positive', 'Love it!'], ['neutral', '😮']],
    es: [['positive', '😍'], ['positive', '¡Me encanta!'], ['neutral', '😮']],
    de: [['positive', '😍'], ['positive', 'Wie schön!'], ['neutral', '😮']],
    pt: [['positive', '😍'], ['positive', 'Que lindo!'], ['neutral', '😮']],
    it: [['positive', '😍'], ['positive', 'Che bello!'], ['neutral', '😮']],
    ar: [['positive', '😍'], ['positive', 'جميل جدًا!'], ['neutral', '😮']],
  },
  location: {
    fr: [['positive', "J'arrive !"], ['neutral', 'Bien reçu'], ['neutral', 'Je regarde ça']],
    en: [['positive', 'On my way!'], ['neutral', 'Got it'], ['neutral', "I'll check it"]],
    es: [['positive', '¡Voy para allá!'], ['neutral', 'Recibido'], ['neutral', 'Lo miro']],
    de: [['positive', 'Bin unterwegs!'], ['neutral', "Danke, hab's"], ['neutral', 'Schau ich mir an']],
    pt: [['positive', 'Tô indo!'], ['neutral', 'Recebido'], ['neutral', 'Vou dar uma olhada']],
    it: [['positive', 'Arrivo!'], ['neutral', 'Ricevuto'], ['neutral', "Ci do un'occhiata"]],
    ar: [['positive', 'أنا في الطريق!'], ['neutral', 'وصلني'], ['neutral', 'سألقي نظرة']],
  },
  'missed-call': {
    fr: [['positive', 'Je te rappelle'], ['neutral', 'Tu voulais quoi ?'], ['negative', 'Je ne peux pas parler']],
    en: [['positive', "I'll call you back"], ['neutral', "What's up?"], ['negative', "Can't talk now"]],
    es: [['positive', 'Te llamo luego'], ['neutral', '¿Qué pasó?'], ['negative', 'No puedo hablar ahora']],
    de: [['positive', 'Ich ruf dich zurück'], ['neutral', "Was gibt's?"], ['negative', 'Kann gerade nicht reden']],
    pt: [['positive', 'Te ligo já'], ['neutral', 'O que houve?'], ['negative', 'Não posso falar agora']],
    it: [['positive', 'Ti richiamo'], ['neutral', "Cosa c'è?"], ['negative', 'Non posso parlare ora']],
    ar: [['positive', 'سأتصل بك لاحقًا'], ['neutral', 'ماذا هناك؟'], ['negative', 'لا أستطيع الكلام الآن']],
  },
};

export const isSuggestedReplyLanguage = (value: string | null | undefined): value is SuggestedReplyLanguage =>
  typeof value === 'string' && (SUGGESTED_REPLY_LANGUAGES as readonly string[]).includes(value);
