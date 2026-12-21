/**
 * LE TEXTE DE CE QUE LE SANG OUVRE, UN SEUL POUR LES TROIS CLIENTS (#25220, #20362).
 *
 * La version de la liste (`BLOOD_BUNDLE_VERSION`) est la preuve de ce qui a été montré : ce texte
 * est donc le même partout, et il ne change pas sans que la version change (empreinte gardée par
 * `__tests__/blood-bundle-labels.test.ts`). La passerelle le sert dans la langue du lecteur ; aucun
 * client ne le recopie. `ghost` introduit la liste `traces` ; `statements` se rend dans l'ordre, tel
 * quel. Jetons : `{date}` rempli par le serveur, `{name}` par le client ({@link fillBloodBundleText}).
 */
import type { BloodBundleGroupKey } from './blood-bundle.js';
import {
  normalizeConversationPreviewLanguage,
  type ConversationPreviewLanguage,
} from './conversation-preview-strings.js';
import type { RelationFeature } from './relation-levels.js';
import type { TraceKind } from './trace-visibility.js';

export type BloodBundleLanguage = ConversationPreviewLanguage;

export type BloodBundleFeature = Extract<
  RelationFeature,
  | 'location.live'
  | 'location.history'
  | 'location.proximity'
  | 'device.battery'
  | 'device.battery.pull'
  | 'device.unreachable'
  | 'device.call'
  | 'safety.inactivity'
  | 'listening.category'
  | 'listening.title'
  | 'talkie'
  | 'bring'
  | 'together'
  | 'health.fall'
>;

export type BloodBundleCopy = {
  readonly title: string;
  readonly groups: Readonly<Record<BloodBundleGroupKey, string>>;
  readonly features: Readonly<Record<BloodBundleFeature, string>>;
  readonly ghost: string;
  readonly traces: Readonly<Record<TraceKind, string>>;
  readonly statements: readonly string[];
  readonly minor: string;
  readonly report: string;
  readonly version: string;
  readonly terms: string;
  readonly privacy: string;
  readonly accept: string;
  readonly decline: string;
  readonly reminder: string;
  readonly reread: string;
  readonly changed: string;
  readonly catchUpTitle: string;
  readonly catchUpBody: string;
  readonly catchUpAccept: string;
};

const FR: BloodBundleCopy = {
  title: 'Ce que le Sang ouvre entre toi et {name}',
  groups: { location: 'Position', device: 'Téléphone', listening: 'Écoute', gestures: 'Gestes', health: 'Santé' },
  features: {
    'location.live': 'Ta position en direct.',
    'location.history': "L'historique de ta position (30 jours).",
    'location.proximity': "L'alerte de proximité, à vous deux, quand vous êtes proches.",
    'device.battery': "Ta batterie, quand elle risque de t'empêcher de répondre.",
    'device.battery.pull': '{name} peut aussi demander le niveau de ta batterie.',
    'device.unreachable': 'Quand ton téléphone est injoignable.',
    'device.call': 'Quand tu es en appel.',
    'safety.inactivity': 'Une alerte si tu ne réponds pas à « Tout va bien ? ».',
    'listening.category': 'Si tu écoutes de la musique, regardes une vidéo ou navigues.',
    'listening.title': "Le titre et l'appli de ce que tu écoutes ou regardes.",
    talkie: 'Talkie : {name} peut te parler en direct.',
    bring: 'Bring : {name} peut faire sonner ton téléphone pour une urgence.',
    together: 'Ensemble : regarder ou écouter la même chose, en même temps.',
    'health.fall': "L'alerte de chute, si tu l'as activée et ne l'as pas refusée à {name}.",
  },
  ghost: 'Entre vous, le mode fantôme ne cache rien, dans les deux sens :',
  traces: {
    delivery: 'les accusés de remise',
    read: 'les accusés de lecture',
    storyView: 'les vues de stories',
    conversationPresence: 'la présence dans la conversation',
    activity: "l'indicateur de frappe",
    mediaConsumption: 'les médias consultés',
  },
  statements: [
    'Masquer ta position ne la coupe pas pour {name}.',
    'À part la chute, rien de cette liste ne se coupe pour {name} seul.',
    'Ton malaise et tes pas aussi, si tu as choisi de les partager.',
    "Un mineur avec plus de 5 ans d'écart : chacun garde ses réglages.",
    'Pour arrêter, fais passer {name} en Proche, quand tu veux.',
    "Tout s'arrête aussitôt.",
    '{name} ne reçoit pas de message, mais ne voit plus ta position.',
    "Personne ne doit t'obliger à entrer en Sang.",
  ],
  minor: 'Parles-en à un adulte de confiance. Tu peux en sortir à tout moment.',
  report: 'Signaler',
  version: 'Liste du {date}',
  terms: 'Conditions',
  privacy: 'Confidentialité',
  accept: "J'entre en Sang avec {name}",
  decline: 'Pas maintenant',
  reminder: 'En scellant, tu acceptes tout ce que le Sang ouvre.',
  reread: 'Relire',
  changed: 'La liste a changé : relis-la.',
  catchUpTitle: 'Le Sang ouvre désormais tout entre vous',
  catchUpBody: "Ce que le Sang ouvre a changé. Relis la liste avant d'accepter.",
  catchUpAccept: "J'accepte la liste",
};

const EN: BloodBundleCopy = {
  title: 'What Blood opens between you and {name}',
  groups: { location: 'Location', device: 'Phone', listening: 'Listening', gestures: 'Gestures', health: 'Health' },
  features: {
    'location.live': 'Your live location.',
    'location.history': 'Your location history (30 days).',
    'location.proximity': 'The proximity alert, for both of you, when you are close.',
    'device.battery': 'Your battery, when it may keep you from answering.',
    'device.battery.pull': '{name} can also ask for your battery level.',
    'device.unreachable': 'When your phone is unreachable.',
    'device.call': 'When you are on a call.',
    'safety.inactivity': 'An alert if you don’t answer “Are you OK?”.',
    'listening.category': 'Whether you are listening to music, watching a video or browsing.',
    'listening.title': 'The title and app of what you are listening to or watching.',
    talkie: 'Talkie: {name} can talk to you live.',
    bring: 'Bring: {name} can make your phone ring for an emergency.',
    together: 'Together: watch or listen to the same thing at the same time.',
    'health.fall': "The fall alert, if you turned it on and didn't refuse it to {name}.",
  },
  ghost: 'Between you, ghost mode hides nothing, both ways:',
  traces: {
    delivery: 'delivery receipts',
    read: 'read receipts',
    storyView: 'story views',
    conversationPresence: 'presence in the conversation',
    activity: 'the typing indicator',
    mediaConsumption: 'media you opened',
  },
  statements: [
    'Hiding your location does not turn it off for {name}.',
    'Apart from falls, nothing on this list can be turned off for {name} alone.',
    'Feeling unwell and your steps too, if you chose to share them.',
    'A minor and more than 5 years apart: each keeps their own settings.',
    'To stop, move {name} to Close, whenever you want.',
    'Everything stops right away.',
    '{name} gets no message, but no longer sees your location.',
    'No one should force you to enter Blood.',
  ],
  minor: 'Talk to an adult you trust. You can leave at any time.',
  report: 'Report',
  version: 'List of {date}',
  terms: 'Terms',
  privacy: 'Privacy',
  accept: 'I enter Blood with {name}',
  decline: 'Not now',
  reminder: 'By sealing, you accept everything Blood opens.',
  reread: 'Read again',
  changed: 'The list has changed: read it again.',
  catchUpTitle: 'Blood now opens everything between you',
  catchUpBody: 'What Blood opens has changed. Read the list before accepting.',
  catchUpAccept: 'I accept the list',
};

const ES: BloodBundleCopy = {
  title: 'Lo que Sangre abre entre tú y {name}',
  groups: { location: 'Ubicación', device: 'Teléfono', listening: 'Escucha', gestures: 'Gestos', health: 'Salud' },
  features: {
    'location.live': 'Tu ubicación en vivo.',
    'location.history': 'El historial de tu ubicación (30 días).',
    'location.proximity': 'La alerta de proximidad, para los dos, cuando estáis cerca.',
    'device.battery': 'Tu batería, cuando pueda impedirte responder.',
    'device.battery.pull': '{name} también puede pedir el nivel de tu batería.',
    'device.unreachable': 'Cuando tu teléfono está ilocalizable.',
    'device.call': 'Cuando estás en una llamada.',
    'safety.inactivity': 'Una alerta si no respondes a «¿Todo bien?».',
    'listening.category': 'Si escuchas música, ves un vídeo o navegas.',
    'listening.title': 'El título y la app de lo que escuchas o ves.',
    talkie: 'Talkie: {name} puede hablarte en directo.',
    bring: 'Bring: {name} puede hacer sonar tu teléfono en una emergencia.',
    together: 'Juntos: ver o escuchar lo mismo al mismo tiempo.',
    'health.fall': 'La alerta de caídas, si la has activado y no se la has negado a {name}.',
  },
  ghost: 'Entre vosotros, el modo fantasma no oculta nada, en ambos sentidos:',
  traces: {
    delivery: 'las confirmaciones de entrega',
    read: 'las confirmaciones de lectura',
    storyView: 'las vistas de historias',
    conversationPresence: 'la presencia en la conversación',
    activity: 'el indicador de escritura',
    mediaConsumption: 'el contenido multimedia visto',
  },
  statements: [
    'Ocultar tu ubicación no la desactiva para {name}.',
    'Salvo las caídas, nada de esta lista se desactiva solo para {name}.',
    'También tu malestar y tus pasos, si decidiste compartirlos.',
    'Un menor y más de 5 años de diferencia: cada uno conserva sus ajustes.',
    'Para parar, pasa a {name} a Cercano, cuando quieras.',
    'Todo se detiene al instante.',
    '{name} no recibe ningún mensaje, pero deja de ver tu ubicación.',
    'Nadie debe obligarte a entrar en Sangre.',
  ],
  minor: 'Háblalo con un adulto de confianza. Puedes salir en cualquier momento.',
  report: 'Denunciar',
  version: 'Lista del {date}',
  terms: 'Condiciones',
  privacy: 'Privacidad',
  accept: 'Entro en Sangre con {name}',
  decline: 'Ahora no',
  reminder: 'Al sellar, aceptas todo lo que Sangre abre.',
  reread: 'Releer',
  changed: 'La lista ha cambiado: vuelve a leerla.',
  catchUpTitle: 'Sangre ahora abre todo entre vosotros',
  catchUpBody: 'Lo que Sangre abre ha cambiado. Lee la lista antes de aceptar.',
  catchUpAccept: 'Acepto la lista',
};

const PT: BloodBundleCopy = {
  title: 'O que o Sangue abre entre você e {name}',
  groups: { location: 'Localização', device: 'Telefone', listening: 'Escuta', gestures: 'Gestos', health: 'Saúde' },
  features: {
    'location.live': 'Sua localização ao vivo.',
    'location.history': 'O histórico da sua localização (30 dias).',
    'location.proximity': 'O alerta de proximidade, para os dois, quando vocês estão perto.',
    'device.battery': 'Sua bateria, quando ela puder impedir você de responder.',
    'device.battery.pull': '{name} também pode pedir o nível da sua bateria.',
    'device.unreachable': 'Quando seu telefone está inacessível.',
    'device.call': 'Quando você está em uma ligação.',
    'safety.inactivity': 'Um alerta se você não responder a “Tudo bem?”.',
    'listening.category': 'Se você ouve música, assiste a um vídeo ou navega.',
    'listening.title': 'O título e o app do que você ouve ou assiste.',
    talkie: 'Talkie: {name} pode falar com você ao vivo.',
    bring: 'Bring: {name} pode fazer seu telefone tocar numa emergência.',
    together: 'Juntos: ver ou ouvir a mesma coisa ao mesmo tempo.',
    'health.fall': 'O alerta de queda, se você o ativou e não o recusou a {name}.',
  },
  ghost: 'Entre vocês, o modo fantasma não esconde nada, nos dois sentidos:',
  traces: {
    delivery: 'as confirmações de entrega',
    read: 'as confirmações de leitura',
    storyView: 'as visualizações de stories',
    conversationPresence: 'a presença na conversa',
    activity: 'o indicador de digitação',
    mediaConsumption: 'as mídias vistas',
  },
  statements: [
    'Ocultar sua localização não a desativa para {name}.',
    'Fora a queda, nada desta lista se desativa só para {name}.',
    'Seu mal-estar e seus passos também, se você escolheu compartilhá-los.',
    'Um menor e mais de 5 anos de diferença: cada um mantém seus ajustes.',
    'Para parar, passe {name} para Próximo, quando quiser.',
    'Tudo para na hora.',
    '{name} não recebe mensagem, mas deixa de ver sua localização.',
    'Ninguém deve obrigar você a entrar no Sangue.',
  ],
  minor: 'Converse com um adulto de confiança. Você pode sair a qualquer momento.',
  report: 'Denunciar',
  version: 'Lista de {date}',
  terms: 'Termos',
  privacy: 'Privacidade',
  accept: 'Entro no Sangue com {name}',
  decline: 'Agora não',
  reminder: 'Ao selar, você aceita tudo o que o Sangue abre.',
  reread: 'Reler',
  changed: 'A lista mudou: leia de novo.',
  catchUpTitle: 'O Sangue agora abre tudo entre vocês',
  catchUpBody: 'O que o Sangue abre mudou. Leia a lista antes de aceitar.',
  catchUpAccept: 'Aceito a lista',
};

const DE: BloodBundleCopy = {
  title: 'Was Blut zwischen dir und {name} öffnet',
  groups: { location: 'Standort', device: 'Telefon', listening: 'Hören', gestures: 'Gesten', health: 'Gesundheit' },
  features: {
    'location.live': 'Dein Live-Standort.',
    'location.history': 'Dein Standortverlauf (30 Tage).',
    'location.proximity': 'Der Nähe-Hinweis, für euch beide, wenn ihr euch nahe seid.',
    'device.battery': 'Dein Akku, wenn er dich am Antworten hindern könnte.',
    'device.battery.pull': '{name} kann auch deinen Akkustand abfragen.',
    'device.unreachable': 'Wenn dein Telefon nicht erreichbar ist.',
    'device.call': 'Wenn du in einem Anruf bist.',
    'safety.inactivity': 'Ein Hinweis, wenn du auf „Alles okay?“ nicht antwortest.',
    'listening.category': 'Ob du Musik hörst, ein Video schaust oder surfst.',
    'listening.title': 'Titel und App dessen, was du hörst oder schaust.',
    talkie: 'Talkie: {name} kann live mit dir sprechen.',
    bring: 'Bring: {name} kann dein Telefon im Notfall klingeln lassen.',
    together: 'Gemeinsam: dasselbe zur selben Zeit sehen oder hören.',
    'health.fall': 'Der Sturzalarm, wenn du ihn aktiviert und {name} nicht verweigert hast.',
  },
  ghost: 'Zwischen euch verbirgt der Geistermodus nichts, in beide Richtungen:',
  traces: {
    delivery: 'Zustellbestätigungen',
    read: 'Lesebestätigungen',
    storyView: 'Story-Aufrufe',
    conversationPresence: 'die Anwesenheit in der Unterhaltung',
    activity: 'die Schreibanzeige',
    mediaConsumption: 'angesehene Medien',
  },
  statements: [
    'Deinen Standort zu verbergen schaltet ihn für {name} nicht ab.',
    'Außer dem Sturzalarm lässt sich nichts auf dieser Liste nur für {name} abschalten.',
    'Auch dein Unwohlsein und deine Schritte, wenn du sie teilen willst.',
    'Minderjährig und mehr als 5 Jahre Abstand: Jeder behält seine Einstellungen.',
    'Um aufzuhören, stufe {name} auf „Nah“ zurück, wann du willst.',
    'Alles endet sofort.',
    '{name} erhält keine Nachricht, sieht deinen Standort aber nicht mehr.',
    'Niemand darf dich zwingen, in Blut einzutreten.',
  ],
  minor: 'Sprich mit einem Erwachsenen, dem du vertraust. Du kannst jederzeit wieder austreten.',
  report: 'Melden',
  version: 'Liste vom {date}',
  terms: 'Bedingungen',
  privacy: 'Datenschutz',
  accept: 'Ich trete mit {name} in Blut ein',
  decline: 'Nicht jetzt',
  reminder: 'Mit dem Besiegeln akzeptierst du alles, was Blut öffnet.',
  reread: 'Erneut lesen',
  changed: 'Die Liste hat sich geändert: lies sie erneut.',
  catchUpTitle: 'Blut öffnet jetzt alles zwischen euch',
  catchUpBody: 'Was Blut öffnet, hat sich geändert. Lies die Liste vor dem Akzeptieren.',
  catchUpAccept: 'Ich akzeptiere die Liste',
};

const IT: BloodBundleCopy = {
  title: 'Cosa apre il Sangue tra te e {name}',
  groups: { location: 'Posizione', device: 'Telefono', listening: 'Ascolto', gestures: 'Gesti', health: 'Salute' },
  features: {
    'location.live': 'La tua posizione in tempo reale.',
    'location.history': 'La cronologia della tua posizione (30 giorni).',
    'location.proximity': "L'avviso di vicinanza, per entrambi, quando siete vicini.",
    'device.battery': 'La tua batteria, quando potrebbe impedirti di rispondere.',
    'device.battery.pull': '{name} può anche chiedere il livello della tua batteria.',
    'device.unreachable': 'Quando il tuo telefono è irraggiungibile.',
    'device.call': 'Quando sei in chiamata.',
    'safety.inactivity': 'Un avviso se non rispondi a «Tutto bene?».',
    'listening.category': 'Se ascolti musica, guardi un video o navighi.',
    'listening.title': "Il titolo e l'app di ciò che ascolti o guardi.",
    talkie: 'Talkie: {name} può parlarti in diretta.',
    bring: "Bring: {name} può far squillare il tuo telefono in un'emergenza.",
    together: 'Insieme: guardare o ascoltare la stessa cosa nello stesso momento.',
    'health.fall': "L'avviso di caduta, se l'hai attivato e non l'hai negato a {name}.",
  },
  ghost: 'Tra voi, la modalità fantasma non nasconde nulla, in entrambi i sensi:',
  traces: {
    delivery: 'le conferme di consegna',
    read: 'le conferme di lettura',
    storyView: 'le visualizzazioni delle storie',
    conversationPresence: 'la presenza nella conversazione',
    activity: "l'indicatore di digitazione",
    mediaConsumption: 'i media consultati',
  },
  statements: [
    'Nascondere la tua posizione non la disattiva per {name}.',
    'Tranne la caduta, nulla di questa lista si disattiva solo per {name}.',
    'Anche il tuo malessere e i tuoi passi, se hai scelto di condividerli.',
    'Un minore e più di 5 anni di differenza: ognuno mantiene le sue impostazioni.',
    'Per smettere, porta {name} a Stretto, quando vuoi.',
    'Tutto si ferma subito.',
    '{name} non riceve messaggi, ma non vede più la tua posizione.',
    'Nessuno deve obbligarti a entrare nel Sangue.',
  ],
  minor: 'Parlane con un adulto di fiducia. Puoi uscirne in qualsiasi momento.',
  report: 'Segnala',
  version: 'Lista del {date}',
  terms: 'Condizioni',
  privacy: 'Privacy',
  accept: 'Entro nel Sangue con {name}',
  decline: 'Non ora',
  reminder: 'Sigillando, accetti tutto ciò che il Sangue apre.',
  reread: 'Rileggi',
  changed: 'La lista è cambiata: rileggila.',
  catchUpTitle: 'Il Sangue ora apre tutto tra voi',
  catchUpBody: 'Ciò che il Sangue apre è cambiato. Leggi la lista prima di accettare.',
  catchUpAccept: 'Accetto la lista',
};

const AR: BloodBundleCopy = {
  title: 'ما يفتحه الدم بينك وبين {name}',
  groups: { location: 'الموقع', device: 'الهاتف', listening: 'الاستماع', gestures: 'الإيماءات', health: 'الصحة' },
  features: {
    'location.live': 'موقعك المباشر.',
    'location.history': 'سجل موقعك (30 يومًا).',
    'location.proximity': 'تنبيه القرب، لكليكما، عندما تكونان قريبين.',
    'device.battery': 'بطاريتك، عندما قد تمنعك من الرد.',
    'device.battery.pull': 'يمكن أن يطلب {name} أيضًا مستوى بطاريتك.',
    'device.unreachable': 'عندما يتعذّر الوصول إلى هاتفك.',
    'device.call': 'عندما تكون في مكالمة.',
    'safety.inactivity': 'تنبيه إذا لم تردّ على «هل أنت بخير؟».',
    'listening.category': 'إن كنت تستمع إلى موسيقى أو تشاهد فيديو أو تتصفّح.',
    'listening.title': 'عنوان ما تستمع إليه أو تشاهده، والتطبيق.',
    talkie: 'Talkie: يمكن أن يتحدث إليك {name} مباشرةً.',
    bring: 'Bring: يمكن أن يجعل {name} هاتفك يرنّ في حالة طارئة.',
    together: 'معًا: مشاهدة الشيء نفسه أو الاستماع إليه في الوقت نفسه.',
    'health.fall': 'تنبيه السقوط، إذا فعّلته ولم ترفضه لـ{name}.',
  },
  ghost: 'بينكما، لا يُخفي وضع الشبح شيئًا، في الاتجاهين:',
  traces: {
    delivery: 'إيصالات التسليم',
    read: 'إيصالات القراءة',
    storyView: 'مشاهدات القصص',
    conversationPresence: 'الحضور في المحادثة',
    activity: 'مؤشر الكتابة',
    mediaConsumption: 'الوسائط التي فتحتها',
  },
  statements: [
    'إخفاء موقعك لا يوقفه عن {name}.',
    'باستثناء السقوط، لا شيء في هذه القائمة يُوقَف عن {name} وحده.',
    'وعكتك وخطواتك أيضًا، إذا اخترت مشاركتها.',
    'قاصر وفارق يزيد على 5 سنوات: يحتفظ كلٌّ منكما بإعداداته.',
    'للإيقاف، انقل {name} إلى «مقرّب» متى شئت.',
    'يتوقف كل شيء فورًا.',
    'لا يتلقى {name} أي رسالة، لكنه لا يعود يرى موقعك.',
    'لا ينبغي لأحد أن يجبرك على الدخول في الدم.',
  ],
  minor: 'تحدّث مع شخص بالغ تثق به. يمكنك الخروج في أي وقت.',
  report: 'إبلاغ',
  version: 'قائمة {date}',
  terms: 'الشروط',
  privacy: 'الخصوصية',
  accept: 'أدخل الدم مع {name}',
  decline: 'ليس الآن',
  reminder: 'بالختم، تقبل كل ما يفتحه الدم.',
  reread: 'أعد القراءة',
  changed: 'تغيّرت القائمة: أعد قراءتها.',
  catchUpTitle: 'الدم يفتح الآن كل شيء بينكما',
  catchUpBody: 'تغيّر ما يفتحه الدم. اقرأ القائمة قبل القبول.',
  catchUpAccept: 'أقبل القائمة',
};

export const BLOOD_BUNDLE_LABELS: Readonly<Record<BloodBundleLanguage, BloodBundleCopy>> = {
  fr: FR,
  en: EN,
  es: ES,
  pt: PT,
  de: DE,
  it: IT,
  ar: AR,
};

export const bloodBundleCopy = (language: string | null | undefined): BloodBundleCopy =>
  BLOOD_BUNDLE_LABELS[normalizeConversationPreviewLanguage(language)];

export type BloodBundleTokens = { readonly name: string; readonly date: string };

export const fillBloodBundleText = (text: string, tokens: BloodBundleTokens): string =>
  text.replace(/\{(name|date)\}/g, (_match, token: keyof BloodBundleTokens) => tokens[token]);
