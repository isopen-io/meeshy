/**
 * LES RÈGLES DU DÉCOUPAGE THÉMATIQUE (#23999, #24015) — décision porteur du 2026-12-15 : un pack est UN
 * STYLE sur UN THÈME, de 30 à 60 stickers (tolérance 27–66), découpé par thème, jamais par numéro.
 *
 * Ce fichier ne porte que des DONNÉES : où va chaque sticker, et comment chaque nouveau pack se nomme dans
 * les sept langues. `decoupage.ts` les applique au catalogue. Le découpage a été validé par le porteur le
 * 2026-12-15 (compte rendu « Catalogue des stickers Meeshy », 70 packs + l'archive masquée) ; une règle
 * qui change ici change le catalogue au prochain passage du script, et le témoin
 * `packages/shared/__tests__/sticker-pack-split.test.ts` le voit.
 */

export const LANGUAGES = ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'] as const;
export type Language = (typeof LANGUAGES)[number];
export type Named = { readonly name: string; readonly description: string };
export type Names = Readonly<Record<Language, Named>>;

/** L'éditeur des packs officiels : le premier segment de tout identifiant `créateur.pack.sticker`. */
export const PUBLISHER = 'meeshy';

/** La taille d'un pack : 30 à 60, tolérance 27 à 66 ; seules les exceptions nommées ici y échappent. */
export const PACK_SIZE = { min: 30, max: 60, floor: 27, ceiling: 66 } as const;
export const SIZE_EXCEPTIONS: Readonly<Record<string, string>> = {
  'archive-v1': 'archive masquée des premiers tours (#23733), jamais offerte en boutique',
  'mee-et-meo': 'les 32 scènes à deux, jouées chacune dans les deux sens (64), et le socle du pack (#24039) : une scène ne se sépare pas de sa réplique',
};

/** Fait main : la catégorie (`c`) d'un sticker nomme son thème. */
export const FAIT_MAIN: Readonly<Record<string, string>> = {
  jeune: 'langage-jeune',
  amour: 'amour', coeurs: 'amour',
  couple: 'couple', tendresse: 'couple', coquin: 'couple',
  parent: 'famille', enfant: 'famille',
  fratrie: 'amis', amis: 'amis',
  travail: 'travail', chef: 'travail',
  ingenieur: 'metiers', medecin: 'metiers', avocat: 'metiers',
  pilote: 'metiers-route', conducteur: 'metiers-route', metier: 'metiers-route',
  eleve: 'ecole', etudiant: 'ecole', ecole: 'ecole',
  stress: 'ras-le-bol', agacement: 'ras-le-bol',
  boude: 'bouderie', refus: 'bouderie',
  douleur: 'aie', gene: 'aie', morbide: 'aie',
  jalousie: 'defis', fierte: 'defis', defi: 'defis',
  rire: 'humour', combo: 'humour', visages: 'humour',
  nostalgie: 'mots-doux', salut: 'mots-doux', message: 'mots-doux', soutien: 'mots-doux',
  politique: 'actu', quotidien: 'actu', bouffe: 'actu', famille: 'actu', temps: 'actu',
  heure: 'main-heure', duree: 'main-heure', batterie: 'main-heure',
  lieu: 'main-lieux', distance: 'main-lieux', monument: 'main-lieux',
  meteo: 'main-meteo', temperature: 'main-meteo', saison: 'main-meteo',
  fetes: 'main-fetes', evenement: 'main-fetes', fete: 'main-fetes',
  mois: 'main-calendrier', jour: 'main-calendrier', journee: 'main-calendrier',
};

/** Moqueurs : la catégorie nomme le thème ; moquerie et mort de rire se partagent encore par style (`s`). */
export const MOQUEURS: Readonly<Record<string, string>> = {
  denoncer: 'je-denonce',
  rejeter: 'non-merci',
  deranger: 'tu-deranges',
  delaisser: 'ghoste',
  froid: 'il-fait-froid',
  chaleur: 'ca-chauffe',
  laser: 'ca-chauffe',
};
export const MOQUERIE_STYLES_MOQUERIES: readonly string[] = ['bonhomme', 'laserCut', 'bd', 'givre', 'papier'];
export const MORT_DE_RIRE_STYLES_MDR: readonly string[] = ['bd', 'bonhomme', 'laser', 'chaleur', 'tag'];

/** Monde réel : les animaux et les situations ont leur pack, les objets un pack par manière de dessiner. */
export const MONDE_REEL_STYLES: readonly string[] = ['aplat', 'trait', 'papier', 'bombe', 'craie', 'neon'];

/** Mee et Meo : ce qui écrit un lieu, un message, une météo ou un moment part dans leurs « moments » (#24015). */
export const MEE_MOMENT_CATEGORIES: readonly string[] = ['lieu', 'message', 'meteo', 'moment'];

/** Les dossiers qui forment déjà un pack de la bonne taille : il change de nom, pas de contenu. */
export const KEPT_DIRS: Readonly<Record<string, string>> = {
  'mee-et-meo': 'mee-et-meo',
  animes: 'animes',
  calendrier: 'calendrier',
  'meteo-fetes': 'meteo-fetes',
  lieux: 'lieux',
  monuments: 'monuments',
  duos: 'duos',
  kawaii: 'kawaii',
  droles: 'droles',
  culture: 'culture',
  geek: 'geek',
  'moqueurs-dessins': 'moqueurs-dessines',
  v1: 'archive-v1',
};

/** Les packs qu'on télécharge en direct quand leur donnée change pendant l'affichage : trajets et comptes à rebours. */
export const LIVE_CATEGORIES: readonly string[] = ['trajet', 'rebours'];

export type Stage = 'stable' | 'apercu' | 'archive';
export const ALL_WRITTEN: readonly Language[] = LANGUAGES;

/**
 * Chaque pack, dans l'ordre de l'étagère. `from` nomme le pack d'hier dont il hérite le nom dans les sept
 * langues ; `names` le nomme quand il est neuf. `drawnIn` : un pack ÉCRIT (une variante par langue).
 */
export type PackRule = {
  readonly slug: string;
  readonly dir: string;
  readonly render: 'mee' | 'svg';
  readonly stage: Stage;
  readonly drawnIn?: readonly Language[];
  readonly from?: string;
  readonly names?: Names;
  /**
   * La clé de l'item dont la couverture vient, quand le premier ne convient pas : un film qui ENTRE dans sa
   * toile (un avion, une voiture qui arrive) n'a rien à montrer à son image 0.
   */
  readonly cover?: string;
};

const n = (fr: Named, en: Named, es: Named, pt: Named, de: Named, it: Named, ar: Named): Names => ({ fr, en, es, pt, de, it, ar });
const t = (name: string, description: string): Named => ({ name, description });

export const PACKS: readonly PackRule[] = [
  {
    slug: 'mee-emotions', dir: 'mee', render: 'mee', stage: 'stable',
    names: n(
      t('Mee · émotions', 'Les humeurs et les gestes de Mee, le colibri de Meeshy.'),
      t('Mee · emotions', "The moods and gestures of Mee, Meeshy's hummingbird."),
      t('Mee · emociones', 'Los estados de ánimo y los gestos de Mee, el colibrí de Meeshy.'),
      t('Mee · emoções', 'Os humores e os gestos de Mee, o beija-flor do Meeshy.'),
      t('Mee · Gefühle', 'Die Launen und Gesten von Mee, dem Kolibri von Meeshy.'),
      t('Mee · emozioni', 'Gli stati d’animo e i gesti di Mee, il colibrì di Meeshy.'),
      t('مي · مشاعر', 'مزاجات مي وإيماءاته، طائر الطنان في Meeshy.'),
    ),
  },
  {
    slug: 'mee-moments', dir: 'mee', render: 'mee', stage: 'stable',
    names: n(
      t('Moments de Mee', 'Mee écrit ton lieu, ton message, ta météo et ton moment.'),
      t("Mee's moments", 'Mee writes your place, your message, your weather and your moment.'),
      t('Momentos de Mee', 'Mee escribe tu lugar, tu mensaje, tu tiempo y tu momento.'),
      t('Momentos de Mee', 'Mee escreve o teu lugar, a tua mensagem, o teu tempo e o teu momento.'),
      t('Mees Momente', 'Mee schreibt deinen Ort, deine Nachricht, dein Wetter und deinen Moment.'),
      t('Momenti di Mee', 'Mee scrive il tuo luogo, il tuo messaggio, il tuo meteo e il tuo momento.'),
      t('لحظات مي', 'مي يكتب مكانك ورسالتك وطقسك ولحظتك.'),
    ),
  },
  {
    slug: 'meo-emotions', dir: 'meo', render: 'mee', stage: 'stable',
    names: n(
      t('Meo · émotions', 'Les humeurs et les gestes de Meo, le complice de Mee.'),
      t('Meo · emotions', "The moods and gestures of Meo, Mee's partner in crime."),
      t('Meo · emociones', 'Los estados de ánimo y los gestos de Meo, el cómplice de Mee.'),
      t('Meo · emoções', 'Os humores e os gestos de Meo, o cúmplice de Mee.'),
      t('Meo · Gefühle', 'Die Launen und Gesten von Meo, Mees Komplizen.'),
      t('Meo · emozioni', 'Gli stati d’animo e i gesti di Meo, il complice di Mee.'),
      t('ميو · مشاعر', 'مزاجات ميو وإيماءاته، رفيق مي.'),
    ),
  },
  {
    slug: 'meo-moments', dir: 'meo', render: 'mee', stage: 'stable',
    names: n(
      t('Moments de Meo', 'Meo écrit ton lieu, ton message, ta météo et ton moment.'),
      t("Meo's moments", 'Meo writes your place, your message, your weather and your moment.'),
      t('Momentos de Meo', 'Meo escribe tu lugar, tu mensaje, tu tiempo y tu momento.'),
      t('Momentos de Meo', 'Meo escreve o teu lugar, a tua mensagem, o teu tempo e o teu momento.'),
      t('Meos Momente', 'Meo schreibt deinen Ort, deine Nachricht, dein Wetter und deinen Moment.'),
      t('Momenti di Meo', 'Meo scrive il tuo luogo, il tuo messaggio, il tuo meteo e il tuo momento.'),
      t('لحظات ميو', 'ميو يكتب مكانك ورسالتك وطقسك ولحظتك.'),
    ),
  },
  { slug: 'mee-et-meo', dir: 'mee-et-meo', render: 'mee', stage: 'stable', from: 'mee-et-meo' },
  { slug: 'animes', dir: 'animes', render: 'svg', stage: 'stable', from: 'meeshy-animes' },
  ...faitMain(),
  ...['heure', 'jours', 'meteo', 'route', 'voyage', 'sport', 'routines', 'mobile', 'ecrans', 'lien', 'pratique', 'fetes', 'jeux'].map(
    (theme): PackRule => ({ slug: `instants-${theme}`, dir: 'instants', render: 'svg', stage: 'stable', from: `meeshy-instants-${theme}` }),
  ),
  ...mondeReel(),
  {
    slug: 'trait-mee', dir: 'nouveau-trait', render: 'svg', stage: 'stable',
    names: n(
      t('Mee & Meo · nouveau trait (Mee)', 'Mee redessiné, seul ou avec Meo, en pleine action : câlins, disputes, soins.'),
      t('Mee & Meo · new line (Mee)', 'Mee redrawn, alone or with Meo, in full action: cuddles, fights, care.'),
      t('Mee & Meo · nuevo trazo (Mee)', 'Mee redibujado, solo o con Meo, en plena acción: abrazos, peleas, cuidados.'),
      t('Mee & Meo · novo traço (Mee)', 'Mee redesenhado, sozinho ou com Meo, em plena ação: carinhos, brigas, cuidados.'),
      t('Mee & Meo · neuer Strich (Mee)', 'Mee neu gezeichnet, allein oder mit Meo, mitten in der Action: Kuscheln, Streit, Fürsorge.'),
      t('Mee & Meo · nuovo tratto (Mee)', 'Mee ridisegnato, da solo o con Meo, in piena azione: coccole, litigi, cure.'),
      t('مي وميو · خطّ جديد (مي)', 'مي برسم جديد، وحده أو مع ميو، في قلب الحدث: عناق، خصام، رعاية.'),
    ),
  },
  {
    slug: 'trait-meo', dir: 'nouveau-trait', render: 'svg', stage: 'stable',
    names: n(
      t('Mee & Meo · nouveau trait (Meo)', 'Meo redessiné, en pleine action : bouderies, élans et coups de cœur.'),
      t('Mee & Meo · new line (Meo)', 'Meo redrawn, in full action: sulks, bursts and crushes.'),
      t('Mee & Meo · nuevo trazo (Meo)', 'Meo redibujado, en plena acción: enfados, arrebatos y flechazos.'),
      t('Mee & Meo · novo traço (Meo)', 'Meo redesenhado, em plena ação: amuos, impulsos e paixões.'),
      t('Mee & Meo · neuer Strich (Meo)', 'Meo neu gezeichnet, mitten in der Action: Schmollen, Schwung und Schwärmereien.'),
      t('Mee & Meo · nuovo tratto (Meo)', 'Meo ridisegnato, in piena azione: bronci, slanci e colpi di fulmine.'),
      t('مي وميو · خطّ جديد (ميو)', 'ميو برسم جديد، في قلب الحدث: زعل واندفاع وإعجاب.'),
    ),
  },
  ...moqueurs(),
  { slug: 'moqueurs-dessines', dir: 'moqueurs-dessins', render: 'svg', stage: 'stable', from: 'meeshy-moqueurs-dessins' },
  { slug: 'calendrier', dir: 'calendrier', render: 'svg', stage: 'apercu', drawnIn: ALL_WRITTEN, from: 'meeshy-calendrier' },
  { slug: 'meteo-fetes', dir: 'meteo-fetes', render: 'svg', stage: 'apercu', from: 'meeshy-meteo-fetes' },
  { slug: 'lieux', dir: 'lieux', render: 'svg', stage: 'apercu', from: 'meeshy-lieux' },
  { slug: 'monuments', dir: 'monuments', render: 'svg', stage: 'apercu', from: 'meeshy-monuments' },
  { slug: 'duos', dir: 'duos', render: 'svg', stage: 'apercu', from: 'meeshy-duos' },
  { slug: 'kawaii', dir: 'kawaii', render: 'svg', stage: 'apercu', from: 'meeshy-kawaii' },
  { slug: 'droles', dir: 'droles', render: 'svg', stage: 'apercu', from: 'meeshy-droles' },
  { slug: 'culture', dir: 'culture', render: 'svg', stage: 'apercu', from: 'meeshy-culture' },
  { slug: 'geek', dir: 'geek', render: 'svg', stage: 'apercu', from: 'meeshy-geek' },
  { slug: 'archive-v1', dir: 'v1', render: 'svg', stage: 'archive', from: 'meeshy-v1' },
];

function faitMain(): readonly PackRule[] {
  const covers: Readonly<Record<string, string>> = { 'metiers-route': 'conducteur-road-trip' };
  const pack = (slug: string, names: Names): PackRule => ({ slug, dir: 'fait-main', render: 'svg', stage: 'stable', names, ...(covers[slug] === undefined ? {} : { cover: covers[slug] }) });
  const hand = (fr: string, en: string, es: string, pt: string, de: string, it: string, ar: string): readonly string[] => [fr, en, es, pt, de, it, ar];
  const d = {
    fr: (what: string) => `Dessinés à la main, au feutre, au pinceau et à la bombe : ${what}.`,
    en: (what: string) => `Drawn by hand, in felt pen, brush and spray: ${what}.`,
    es: (what: string) => `Dibujados a mano, con rotulador, pincel y espray: ${what}.`,
    pt: (what: string) => `Desenhados à mão, com marcador, pincel e spray: ${what}.`,
    de: (what: string) => `Von Hand gezeichnet, mit Filzstift, Pinsel und Spraydose: ${what}.`,
    it: (what: string) => `Disegnati a mano, a pennarello, pennello e bomboletta: ${what}.`,
    ar: (what: string) => `مرسومة باليد بالقلم والفرشاة والبخاخ: ${what}.`,
  } as const;
  const make = (slug: string, names: readonly string[], whats: readonly string[]): PackRule =>
    pack(
      slug,
      n(
        t(names[0]!, d.fr(whats[0]!)),
        t(names[1]!, d.en(whats[1]!)),
        t(names[2]!, d.es(whats[2]!)),
        t(names[3]!, d.pt(whats[3]!)),
        t(names[4]!, d.de(whats[4]!)),
        t(names[5]!, d.it(whats[5]!)),
        t(names[6]!, d.ar(whats[6]!)),
      ),
    );
  return [
    make('langage-jeune', hand('Langage jeune', 'Youth slang', 'Jerga joven', 'Gíria jovem', 'Jugendsprache', 'Slang giovane', 'لغة الشباب'),
      hand('les mots de la cour et des réseaux', 'the words of the schoolyard and the feeds', 'las palabras del patio y de las redes', 'as palavras do recreio e das redes', 'die Wörter vom Schulhof und aus den Feeds', 'le parole del cortile e dei social', 'كلمات الساحة ومواقع التواصل')),
    make('amis', hand('Amis et fratrie', 'Friends and siblings', 'Amigos y hermanos', 'Amigos e irmãos', 'Freunde und Geschwister', 'Amici e fratelli', 'أصدقاء وإخوة'),
      hand('les potes, les frères et les sœurs', 'mates, brothers and sisters', 'los colegas, los hermanos y las hermanas', 'os amigos, os irmãos e as irmãs', 'Kumpels, Brüder und Schwestern', 'gli amici, i fratelli e le sorelle', 'الرفاق والإخوة والأخوات')),
    make('amour', hand('Amour', 'Love', 'Amor', 'Amor', 'Liebe', 'Amore', 'حب'),
      hand('cœurs, déclarations et je t’aime', 'hearts, declarations and I love you', 'corazones, declaraciones y te quiero', 'corações, declarações e amo-te', 'Herzen, Liebeserklärungen und Ich liebe dich', 'cuori, dichiarazioni e ti amo', 'قلوب واعترافات وأحبك')),
    make('couple', hand('Couple et tendresse', 'Couples and tenderness', 'Pareja y ternura', 'Casal e ternura', 'Paare und Zärtlichkeit', 'Coppia e tenerezza', 'الثنائي والحنان'),
      hand('la vie à deux, les câlins et les clins d’œil', 'life as a couple, cuddles and winks', 'la vida en pareja, los abrazos y los guiños', 'a vida a dois, os carinhos e as piscadelas', 'das Leben zu zweit, Kuscheln und Augenzwinkern', 'la vita in due, le coccole e gli ammiccamenti', 'الحياة الثنائية والعناق والغمزات')),
    make('famille', hand('Famille', 'Family', 'Familia', 'Família', 'Familie', 'Famiglia', 'العائلة'),
      hand('parents et enfants', 'parents and children', 'padres e hijos', 'pais e filhos', 'Eltern und Kinder', 'genitori e figli', 'الآباء والأبناء')),
    make('travail', hand('Au travail', 'At work', 'En el trabajo', 'No trabalho', 'Bei der Arbeit', 'Al lavoro', 'في العمل'),
      hand('le bureau, les réunions et le chef', 'the office, meetings and the boss', 'la oficina, las reuniones y el jefe', 'o escritório, as reuniões e o chefe', 'das Büro, die Meetings und der Chef', 'l’ufficio, le riunioni e il capo', 'المكتب والاجتماعات والمدير')),
    make('metiers', hand('Métiers', 'Jobs', 'Oficios', 'Profissões', 'Berufe', 'Mestieri', 'مهن'),
      hand('ingénieurs, médecins et avocats', 'engineers, doctors and lawyers', 'ingenieros, médicos y abogados', 'engenheiros, médicos e advogados', 'Ingenieure, Ärzte und Anwälte', 'ingegneri, medici e avvocati', 'مهندسون وأطباء ومحامون')),
    make('metiers-route', hand('Métiers de la route et du ciel', 'Road and sky jobs', 'Oficios de la carretera y del cielo', 'Profissões da estrada e do céu', 'Berufe auf Straße und am Himmel', 'Mestieri della strada e del cielo', 'مهن الطريق والسماء'),
      hand('pilotes, conducteurs et gens du voyage', 'pilots, drivers and people on the move', 'pilotos, conductores y gente en ruta', 'pilotos, motoristas e gente em viagem', 'Piloten, Fahrer und Menschen unterwegs', 'piloti, autisti e gente in viaggio', 'طيارون وسائقون وأهل الترحال')),
    make('ecole', hand('École et études', 'School and studies', 'Escuela y estudios', 'Escola e estudos', 'Schule und Studium', 'Scuola e studi', 'المدرسة والدراسة'),
      hand('les élèves, les étudiants et les examens', 'pupils, students and exams', 'alumnos, estudiantes y exámenes', 'alunos, estudantes e exames', 'Schüler, Studierende und Prüfungen', 'alunni, studenti ed esami', 'التلاميذ والطلاب والامتحانات')),
    make('ras-le-bol', hand('Ras-le-bol', 'Fed up', 'Harto', 'Farto', 'Die Nase voll', 'Che barba', 'طفح الكيل'),
      hand('le stress et l’agacement', 'stress and annoyance', 'el estrés y el fastidio', 'o stress e a irritação', 'Stress und Genervtsein', 'lo stress e il fastidio', 'التوتر والضيق')),
    make('bouderie', hand('Bouderie et refus', 'Sulks and refusals', 'Enfados y negativas', 'Amuos e recusas', 'Schmollen und Absagen', 'Bronci e rifiuti', 'زعل ورفض'),
      hand('bouder, dire non et tourner le dos', 'sulking, saying no and turning your back', 'enfurruñarse, decir no y dar la espalda', 'amuar, dizer não e virar as costas', 'schmollen, Nein sagen und den Rücken kehren', 'tenere il broncio, dire di no e voltare le spalle', 'الزعل وقول لا وإدارة الظهر')),
    make('aie', hand('Aïe et malaise', 'Ouch and awkward', 'Ay y qué apuro', 'Ai e constrangimento', 'Autsch und peinlich', 'Ahi e imbarazzo', 'آخ وإحراج'),
      hand('la douleur, la gêne et l’humour noir', 'pain, embarrassment and dark humour', 'el dolor, la vergüenza y el humor negro', 'a dor, a vergonha e o humor negro', 'Schmerz, Peinlichkeit und schwarzer Humor', 'il dolore, l’imbarazzo e l’umorismo nero', 'الألم والحرج والكوميديا السوداء')),
    make('defis', hand('Défis, fierté, jalousie', 'Challenges, pride, jealousy', 'Retos, orgullo, celos', 'Desafios, orgulho, ciúme', 'Herausforderung, Stolz, Eifersucht', 'Sfide, orgoglio, gelosia', 'تحدٍّ وفخر وغيرة'),
      hand('relever le gant, bomber le torse et voir vert', 'taking up the gauntlet, puffing out your chest and turning green', 'recoger el guante, sacar pecho y morirse de envidia', 'aceitar o desafio, encher o peito e morrer de inveja', 'den Fehdehandschuh aufnehmen, die Brust schwellen und grün vor Neid werden', 'raccogliere la sfida, gonfiare il petto e morire d’invidia', 'قبول التحدي والتباهي والغيرة')),
    make('humour', hand('Humour', 'Humour', 'Humor', 'Humor', 'Humor', 'Umorismo', 'فكاهة'),
      hand('les fous rires, les têtes et les combos', 'giggles, faces and combos', 'las carcajadas, las caras y los combos', 'as gargalhadas, as caras e os combos', 'Lachanfälle, Grimassen und Kombos', 'le risate, le facce e le combo', 'نوبات ضحك ووجوه وتركيبات')),
    make('mots-doux', hand('Souvenirs et mots doux', 'Memories and sweet words', 'Recuerdos y palabras dulces', 'Recordações e palavras doces', 'Erinnerungen und liebe Worte', 'Ricordi e parole dolci', 'ذكريات وكلمات لطيفة'),
      hand('la nostalgie, les saluts et le soutien', 'nostalgia, greetings and support', 'la nostalgia, los saludos y el apoyo', 'a nostalgia, as saudações e o apoio', 'Nostalgie, Grüße und Unterstützung', 'la nostalgia, i saluti e il sostegno', 'الحنين والتحيات والدعم')),
    make('actu', hand('Actu et quotidien', 'News and everyday life', 'Actualidad y día a día', 'Atualidade e dia a dia', 'Aktuelles und Alltag', 'Attualità e vita quotidiana', 'الأخبار والحياة اليومية'),
      hand('la politique, la bouffe et le temps qui passe', 'politics, food and time going by', 'la política, la comida y el tiempo que pasa', 'a política, a comida e o tempo que passa', 'Politik, Essen und die vergehende Zeit', 'la politica, il cibo e il tempo che passa', 'السياسة والطعام والوقت الذي يمضي')),
    make('main-heure', hand("L'heure à la main", 'Time by hand', 'La hora a mano', 'As horas à mão', 'Die Uhrzeit von Hand', "L'ora a mano", 'الوقت باليد'),
      hand('l’heure, les durées et la batterie', 'the time, durations and battery', 'la hora, las duraciones y la batería', 'as horas, as durações e a bateria', 'die Uhrzeit, Dauern und der Akku', 'l’ora, le durate e la batteria', 'الساعة والمدد والبطارية')),
    make('main-lieux', hand('Lieux à la main', 'Places by hand', 'Lugares a mano', 'Lugares à mão', 'Orte von Hand', 'Luoghi a mano', 'أماكن باليد'),
      hand('où tu es, à quelle distance et devant quel monument', 'where you are, how far and in front of which landmark', 'dónde estás, a qué distancia y ante qué monumento', 'onde estás, a que distância e diante de que monumento', 'wo du bist, wie weit und vor welchem Wahrzeichen', 'dove sei, a che distanza e davanti a quale monumento', 'أين أنت وعلى أي مسافة وأمام أي معلم')),
    make('main-meteo', hand('Météo à la main', 'Weather by hand', 'El tiempo a mano', 'O tempo à mão', 'Wetter von Hand', 'Meteo a mano', 'الطقس باليد'),
      hand('le ciel, la température et la saison', 'the sky, temperature and season', 'el cielo, la temperatura y la estación', 'o céu, a temperatura e a estação', 'der Himmel, die Temperatur und die Jahreszeit', 'il cielo, la temperatura e la stagione', 'السماء والحرارة والموسم')),
    make('main-fetes', hand('Fêtes à la main', 'Celebrations by hand', 'Fiestas a mano', 'Festas à mão', 'Feste von Hand', 'Feste a mano', 'أعياد باليد'),
      hand('les fêtes et les grands événements', 'holidays and big events', 'las fiestas y los grandes acontecimientos', 'as festas e os grandes acontecimentos', 'Feiertage und große Ereignisse', 'le feste e i grandi eventi', 'الأعياد والمناسبات الكبرى')),
    make('main-calendrier', hand('Calendrier à la main', 'Calendar by hand', 'Calendario a mano', 'Calendário à mão', 'Kalender von Hand', 'Calendario a mano', 'تقويم باليد'),
      hand('les mois et les journées', 'months and days', 'los meses y los días', 'os meses e os dias', 'Monate und Tage', 'i mesi e le giornate', 'الشهور والأيام')),
  ];
}

function mondeReel(): readonly PackRule[] {
  const styles: Readonly<Record<string, readonly string[]>> = {
    aplat: ['Aplat', 'Flat', 'Plano', 'Chapado', 'Flächig', 'Campitura', 'مسطّح'],
    trait: ['Trait', 'Line', 'Trazo', 'Traço', 'Strich', 'Tratto', 'خطّي'],
    papier: ['Papier', 'Paper', 'Papel', 'Papel', 'Papier', 'Carta', 'ورقي'],
    bombe: ['Bombe', 'Spray', 'Espray', 'Spray', 'Sprühdose', 'Bomboletta', 'بخّاخ'],
    craie: ['Craie', 'Chalk', 'Tiza', 'Giz', 'Kreide', 'Gesso', 'طباشير'],
    neon: ['Néon', 'Neon', 'Neón', 'Néon', 'Neon', 'Neon', 'نيون'],
  };
  const real = ['Monde réel', 'Real world', 'Mundo real', 'Mundo real', 'Echte Welt', 'Mondo reale', 'العالم الحقيقي'];
  const what = [
    (s: string) => `Les objets de la vie, en ${s.toLowerCase()}.`,
    (s: string) => `Everyday objects, in ${s.toLowerCase()} style.`,
    (s: string) => `Los objetos de la vida, en estilo ${s.toLowerCase()}.`,
    (s: string) => `Os objetos da vida, em estilo ${s.toLowerCase()}.`,
    (s: string) => `Dinge des Alltags, im Stil ${s}.`,
    (s: string) => `Gli oggetti della vita, in stile ${s.toLowerCase()}.`,
    (s: string) => `أشياء الحياة بأسلوب ${s}.`,
  ];
  const byStyle = MONDE_REEL_STYLES.map((style): PackRule => {
    const s = styles[style]!;
    const named = (i: number): Named => t(`${real[i]} · ${s[i]}`, what[i]!(s[i]!));
    return { slug: `monde-${style}`, dir: 'monde-reel', render: 'svg', stage: 'stable', names: n(named(0), named(1), named(2), named(3), named(4), named(5), named(6)) };
  });
  return [
    ...byStyle,
    {
      slug: 'animaux', dir: 'monde-reel', render: 'svg', stage: 'stable',
      names: n(
        t('Animaux', 'Les bêtes du monde réel, de la maison à la savane.'),
        t('Animals', 'Real-world creatures, from home to the savannah.'),
        t('Animales', 'Los animales del mundo real, de casa a la sabana.'),
        t('Animais', 'Os bichos do mundo real, de casa à savana.'),
        t('Tiere', 'Tiere der echten Welt, vom Zuhause bis zur Savanne.'),
        t('Animali', 'Le bestie del mondo reale, da casa alla savana.'),
        t('حيوانات', 'كائنات العالم الحقيقي، من البيت إلى السافانا.'),
      ),
    },
    {
      slug: 'situations', dir: 'monde-reel', render: 'svg', stage: 'stable',
      names: n(
        t('Situations', 'Les scènes de la vie : attendre, courir, se retrouver.'),
        t('Situations', 'Scenes from life: waiting, rushing, meeting up.'),
        t('Situaciones', 'Escenas de la vida: esperar, correr, reencontrarse.'),
        t('Situações', 'Cenas da vida: esperar, correr, reencontrar-se.'),
        t('Situationen', 'Szenen aus dem Leben: warten, rennen, sich treffen.'),
        t('Situazioni', 'Scene di vita: aspettare, correre, ritrovarsi.'),
        t('مواقف', 'مشاهد من الحياة: انتظار وركض ولقاء.'),
      ),
    },
  ];
}

function moqueurs(): readonly PackRule[] {
  const pack = (slug: string, names: Names): PackRule => ({ slug, dir: 'moqueurs', render: 'svg', stage: 'stable', drawnIn: ALL_WRITTEN, names });
  const tease = {
    fr: (what: string) => `Moqueurs écrits dans ta langue : ${what}.`,
    en: (what: string) => `Teasing stickers written in your language: ${what}.`,
    es: (what: string) => `Burlones escritos en tu idioma: ${what}.`,
    pt: (what: string) => `Zoeira escrita na tua língua: ${what}.`,
    de: (what: string) => `Freche Sticker in deiner Sprache: ${what}.`,
    it: (what: string) => `Sfottò scritti nella tua lingua: ${what}.`,
    ar: (what: string) => `ملصقات ساخرة مكتوبة بلغتك: ${what}.`,
  } as const;
  const make = (slug: string, names: readonly string[], whats: readonly string[]): PackRule =>
    pack(
      slug,
      n(
        t(names[0]!, tease.fr(whats[0]!)),
        t(names[1]!, tease.en(whats[1]!)),
        t(names[2]!, tease.es(whats[2]!)),
        t(names[3]!, tease.pt(whats[3]!)),
        t(names[4]!, tease.de(whats[4]!)),
        t(names[5]!, tease.it(whats[5]!)),
        t(names[6]!, tease.ar(whats[6]!)),
      ),
    );
  const l = (...values: readonly string[]): readonly string[] => values;
  return [
    make('mdr', l('MDR', 'LOL', 'JAJAJA', 'KKKK', 'LOL', 'AHAHAH', 'هههه'),
      l('mort de rire, en BD, en bonhomme, au laser et au tag', 'dying of laughter, comic, stick figure, laser and tag', 'muerto de risa, en cómic, en monigote, en láser y en grafiti', 'morto de rir, em BD, em boneco, a laser e em grafite', 'totlachen, als Comic, Strichmännchen, Laser und Tag', 'morto dal ridere, a fumetti, a omino, al laser e a tag', 'الموت من الضحك بالقصص المصورة والرسم البسيط والليزر والجرافيتي')),
    make('ptdr', l('PTDR', 'ROFL', 'ME MUERO', 'RACHEI', 'ICH LIEG AM BODEN', 'MI PISCIO ADDOSSO', 'أموت من الضحك'),
      l('plié de rire, dans tous les autres styles', 'rolling on the floor, in every other style', 'tirado de risa, en todos los demás estilos', 'a rolar de rir, em todos os outros estilos', 'vor Lachen am Boden, in allen anderen Stilen', 'piegato dalle risate, in tutti gli altri stili', 'منقلب من الضحك بكل الأساليب الأخرى')),
    make('moqueries', l('Moqueries', 'Mockery', 'Burlas', 'Gozações', 'Spott', 'Prese in giro', 'سخرية'),
      l('se payer la tête des autres, en BD, en papier et au laser', 'making fun of others, comic, paper and laser', 'reírse de los demás, en cómic, en papel y en láser', 'gozar com os outros, em BD, em papel e a laser', 'sich über andere lustig machen, als Comic, Papier und Laser', 'prendere in giro gli altri, a fumetti, di carta e al laser', 'السخرية من الآخرين بالقصص المصورة والورق والليزر')),
    make('cheh', l('Cheh !', 'Serves you right!', '¡Te lo mereces!', 'Bem feito!', 'Selber schuld!', 'Ben ti sta!', 'تستاهل!'),
      l('bien fait pour toi', 'you had it coming', 'te lo has buscado', 'foi bem feito', 'das hast du verdient', 'te la sei cercata', 'هذا ما تستحقه')),
    make('tu-deranges', l('Tu déranges', "You're bothering me", 'Molestas', 'Estás a incomodar', 'Du störst', 'Disturbi', 'أنت تزعج'),
      l('laisse-moi tranquille', 'leave me alone', 'déjame en paz', 'deixa-me em paz', 'lass mich in Ruhe', 'lasciami in pace', 'دعني وشأني')),
    make('je-denonce', l('Je dénonce', 'Calling out', 'Te delato', 'Vou denunciar', 'Ich petze', 'Ti denuncio', 'سأفضحك'),
      l('prendre la main dans le sac', 'caught red-handed', 'pillado con las manos en la masa', 'apanhado com a boca na botija', 'auf frischer Tat ertappt', 'colto con le mani nel sacco', 'ضُبط متلبسًا')),
    make('non-merci', l('Non merci', 'No thanks', 'No, gracias', 'Não, obrigado', 'Nein danke', 'No grazie', 'لا شكرًا'),
      l('rejeter avec panache', 'turning it down with flair', 'rechazar con estilo', 'recusar com estilo', 'mit Stil ablehnen', 'rifiutare con stile', 'الرفض بأناقة')),
    make('ghoste', l('Ghosté', 'Ghosted', 'Ghosteado', 'Ghostado', 'Geghostet', 'Ghostato', 'تجاهلني'),
      l('vu, pas répondu', 'seen, no reply', 'visto y sin respuesta', 'visto e sem resposta', 'gesehen, keine Antwort', 'visualizzato, nessuna risposta', 'شوهدت بلا رد')),
    make('ca-chauffe', l('Ça chauffe', "It's heating up", 'Esto quema', 'Está a aquecer', 'Es wird heiß', 'Si scalda', 'الجو يشتعل'),
      l('la forte chaleur et le laser', 'scorching heat and lasers', 'el calor intenso y el láser', 'o calor intenso e o laser', 'große Hitze und Laser', 'il gran caldo e il laser', 'الحر الشديد والليزر')),
    make('il-fait-froid', l('Il fait froid', "It's cold", 'Hace frío', 'Está frio', 'Es ist kalt', 'Fa freddo', 'الجو بارد'),
      l('le grand froid et le bonhomme de neige', 'freezing cold and the snowman', 'el frío intenso y el muñeco de nieve', 'o frio intenso e o boneco de neve', 'klirrende Kälte und der Schneemann', 'il grande freddo e il pupazzo di neve', 'البرد القارس ورجل الثلج')),
  ];
}
