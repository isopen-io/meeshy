/**
 * LES CONSTANTES DU PARTAGE TEMPORAIRE DE POSITION (#14109, #16980) — durées,
 * précisions, bornes et codes. Hors de `./shared-location.ts` pour qu'un client léger
 * (le web) les lise sans Zod.
 */

/** Un partage dure 1 h ou 8 h, puis s'arrête seul (LOC-02). */
export const SHARED_LOCATION_DURATIONS_MINUTES = [60, 480] as const;
export type SharedLocationDurationMinutes = (typeof SHARED_LOCATION_DURATIONS_MINUTES)[number];

/**
 * « Jusqu'à l'arrivée » (#24706 ⊂ #14109) : l'heure d'arrivée et la distance restante, calculées sur
 * l'appareil de l'émetteur, voyagent avec sa position. Bornées : un jour de trajet, et la moitié du tour
 * de la Terre. Servies au lecteur EXACT seul, l'heure à la minute entamée et la distance à 10 m près.
 */
export const SHARED_LOCATION_ARRIVAL_ETA_MAX_SECONDS = 24 * 60 * 60;
export const SHARED_LOCATION_ARRIVAL_DISTANCE_MAX_METERS = 20_037_000;
export const SHARED_LOCATION_ARRIVAL_DISTANCE_STEP_METERS = 10;

/**
 * L'échéance d'UNE personne, en secondes à compter de la réception (#18205) : au plus le
 * plus long partage. Relative et non datée, pour qu'une horloge d'appareil en avance ou en
 * retard ne la déplace pas ; la passerelle la ramène au terme du partage.
 */
export const SHARED_LOCATION_RECIPIENT_DEADLINE_MAX_SECONDS = 8 * 60 * 60;

/**
 * Ce qu'un destinataire voit (LOC-06, RG-15) : la position exacte, le quartier ou la
 * ville. La ville est le REPLI de la passerelle quand une charge ne dit pas la précision
 * (fail-closed), et la présélection d'un partage SPONTANÉ. La réponse à une demande
 * présélectionne l'exact ({@link preselectedSharedLocationPrecision}, #24087).
 */
export const SHARED_LOCATION_PRECISIONS = ['exact', 'neighborhood', 'city'] as const;
export type SharedLocationPrecision = (typeof SHARED_LOCATION_PRECISIONS)[number];
export const SHARED_LOCATION_DEFAULT_PRECISION: SharedLocationPrecision = 'city';

/**
 * D'où vient le geste de partager (#24087) : `spontaneous`, la personne partage d'elle-même ;
 * `request`, elle répond à quelqu'un qui lui a demandé sa position (« Tu es où ? »,
 * « Redemander », « Demander à prolonger »). Connue du client seul : rien n'en voyage.
 */
export const SHARED_LOCATION_SHARE_ORIGINS = ['spontaneous', 'request'] as const;
export type SharedLocationShareOrigin = (typeof SHARED_LOCATION_SHARE_ORIGINS)[number];

/**
 * La précision PRÉSÉLECTIONNÉE sur la feuille de partage (décision porteur 2026-12-15, #24087) :
 * l'exact en réponse à une demande, la ville sinon. La personne voit le choix et valide
 * elle-même ; rien ne part avant son geste. Miroirs : `SharedLocationShareOrigin` (iOS, Kotlin).
 */
export function preselectedSharedLocationPrecision(origin: SharedLocationShareOrigin): SharedLocationPrecision {
  return origin === 'request' ? 'exact' : SHARED_LOCATION_DEFAULT_PRECISION;
}

/** Les notifications qui portent une demande de position : y répondre est un partage d'origine `request`. */
export const SHARED_LOCATION_REQUEST_NOTIFICATION_TYPES = ['location_ask', 'location_share_requested'] as const;

/**
 * Le pas de la grille sur laquelle une position floutée est posée, en degrés : le
 * centre de la maille, toujours le même pour une même maille. Un flou aléatoire se
 * moyennerait sur les mises à jour successives ; une grille ne livre rien de plus en
 * mille envois qu'en un.
 */
export const SHARED_LOCATION_GRID_DEGREES = { neighborhood: 0.01, city: 0.1 } as const;

/**
 * La marge au-delà de la ligne de maille avant qu'un lecteur flouté change de maille, en
 * fraction du pas : le va-et-vient du bruit GPS près d'une ligne ne la révèle pas (#16987).
 * La maille servie est donc à au plus `0,5 + marge` pas de la position vraie sur chaque axe.
 */
export const SHARED_LOCATION_CELL_HOLD_MARGIN = 0.25;

/**
 * Le rayon du cercle de flou que le lecteur dessine, en mètres : la demi-diagonale de la
 * maille ÉLARGIE de la marge (0,75 pas par axe, au pire à l'équateur), arrondie au-dessus.
 * Le cercle contient toujours la position vraie, même quand la maille est retenue (#16987).
 */
export const SHARED_LOCATION_BLUR_RADIUS_METERS = { neighborhood: 1200, city: 12000 } as const;

/** La précision exacte ne descend jamais sous ce rayon, même si l'appareil annonce mieux. */
export const SHARED_LOCATION_EXACT_MIN_RADIUS_METERS = 10;

export const SHARED_LOCATION_RECIPIENTS_MAX = 50;

/**
 * Le mouvement de l'émetteur (#19887), joint par son appareil à la position. Servi à la
 * précision EXACTE seulement : à un lecteur flouté, il dirait le rythme que l'arrondi cache.
 */
export const SHARED_LOCATION_MOTIONS = ['stationary', 'walking', 'running', 'cycling', 'automotive'] as const;
export type SharedLocationMotion = (typeof SHARED_LOCATION_MOTIONS)[number];

/**
 * D'où vient la position d'un partage (#19557) : `device`, le relevé de l'appareil, suivi ; `manual`, un point
 * CHOISI à la main sur la carte, fixe, qui ne se met jamais à jour. Absente d'une charge : `device`, comme avant.
 */
export const SHARED_LOCATION_SOURCES = ['device', 'manual'] as const;
export type SharedLocationSource = (typeof SHARED_LOCATION_SOURCES)[number];

/**
 * Le cercle d'où vient la personne, tel que la loi d'accès vient de le juger pour CE
 * lecteur (#17013, #17966) : le marqueur de la carte en tire son icône et sa couleur,
 * et aucun client ne le recalcule. Un partage temporaire s'ouvre dès Ami, donc rien
 * en dessous ; un cercle absent (serveur antérieur) se dessine en marqueur neutre.
 */
export const SHARED_LOCATION_CIRCLES = ['FRIEND', 'CLOSE', 'BLOOD'] as const;
export type SharedLocationCircle = (typeof SHARED_LOCATION_CIRCLES)[number];

export const SHARED_LOCATION_ERROR_CODES = {
  /** Charge illisible (coordonnées hors bornes, durée inconnue, destinataire en double, champ en trop). */
  INVALID: 'SHARED_LOCATION_INVALID',
  /** Une mise à jour sans partage en cours (jamais démarré, arrêté ou échu). */
  NOT_SHARING: 'SHARED_LOCATION_NOT_SHARING',
  /** Trop d'envois. */
  RATE_LIMITED: 'SHARED_LOCATION_RATE_LIMITED',
  /** Le serveur ne peut pas sceller ou ranger la position : rien ne part. */
  UNAVAILABLE: 'SHARED_LOCATION_UNAVAILABLE',
  /** Une demande de partage sous Ami (#19204) : la loi ne l'ouvre pas dans cette paire. */
  REQUEST_FORBIDDEN: 'SHARED_LOCATION_REQUEST_FORBIDDEN',
  /** Une demande déjà faite à cette personne dans la fenêtre (#19204). */
  REQUEST_TOO_SOON: 'SHARED_LOCATION_REQUEST_TOO_SOON',
  /**
   * Une position d'appareil envoyée sur un partage dont le point est CHOISI à la main (#20087) : un point choisi ne
   * devient jamais une position réelle par une simple mise à jour. Un client qui ne connaît pas le code y lit un échec.
   */
  FIXED_POINT: 'SHARED_LOCATION_FIXED_POINT',
  /**
   * Un démarrage qui nomme le partage qu'il remplace (`expectedStartedAt`, #20249) alors qu'un autre partage a démarré
   * depuis (ou qu'il n'y en a plus) : rien n'est appliqué, le client relit et redemande.
   */
  STARTED_ELSEWHERE: 'SHARED_LOCATION_STARTED_ELSEWHERE',
} as const;
export type SharedLocationErrorCode = (typeof SHARED_LOCATION_ERROR_CODES)[keyof typeof SHARED_LOCATION_ERROR_CODES];

/**
 * Ce que `GET /relations/locations?include=` ajoute aux partages en cours (#19202) : le
 * dernier point de chaque Sang qui me l'a consenti, et les partages qui me visaient,
 * terminés depuis moins d'un jour, et la dernière position connue que « Tu es où ? » a laissée
 * (`known`, #23174), et les oublis des 7 derniers jours (`forgotten`, #24979). Sans `include`, la
 * réponse est celle d'avant.
 */
export const SHARED_LOCATION_SNAPSHOT_INCLUDES = ['blood', 'ended', 'known', 'forgotten'] as const;
export type SharedLocationSnapshotInclude = (typeof SHARED_LOCATION_SNAPSHOT_INCLUDES)[number];
export type SharedLocationSnapshotIncludes = Readonly<Record<SharedLocationSnapshotInclude, boolean>>;

/** Un partage terminé reste dit « terminé il y a… » à ceux qu'il servait, un jour durant. */
export const SHARED_LOCATION_ENDED_WINDOW_HOURS = 24;

/** `include` : une liste séparée par des virgules ; un mot inconnu s'ignore, une valeur illisible n'ajoute rien. */
export function parseSharedLocationIncludes(raw: unknown): SharedLocationSnapshotIncludes {
  const words = typeof raw === 'string' ? raw.split(',').map((word) => word.trim().toLowerCase()) : [];
  return { blood: words.includes('blood'), ended: words.includes('ended'), known: words.includes('known'), forgotten: words.includes('forgotten') };
}

/** Ce qu'une demande adressée à l'émetteur peut dire (#19204) : prolonger le partage en cours, ou en refaire un après sa fin. */
export const SHARED_LOCATION_REQUEST_KINDS = ['extend', 'reask'] as const;
export type SharedLocationRequestKind = (typeof SHARED_LOCATION_REQUEST_KINDS)[number];

/** Une demande par paire (quel que soit son genre) par fenêtre : on demande, on ne harcèle pas. */
export const SHARED_LOCATION_REQUEST_WINDOW_MINUTES = 30;
