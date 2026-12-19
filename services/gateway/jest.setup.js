// Configuration Jest pour les tests unitaires du service Fastify

// Configuration des timeouts pour les tests
// Le PREMIER témoin d'une suite de routes paie le démarrage à froid de son graphe de modules (transpilation
// ts-jest, instrumentation de couverture, schémas) : 3,5 à 5 s mesurés en local, une seule fois par fichier.
// Sous la couverture d'une tranche CI chargée, ce coût a dépassé 10 s dans quatre suites le 2026-12-16 —
// packs-capture-frame, game-wave2, person-link-visits, comments-replay-credit — sans qu'aucune assertion
// ne soit en cause. Le délai borne un témoin qui PEND, il ne mesure pas une performance : 30 s, comme
// jest.config.status-tests.json.
jest.setTimeout(30000);

// Mock des variables d'environnement pour les tests
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'file:./test.db';
process.env.JWT_SECRET = 'test-jwt-secret';
process.env.GRPC_SERVER_URL = 'localhost:50051';
// #16491 — les fixtures inscrivent des adresses `@example.com` : l'échappatoire
// de la garde de domaine est ouverte pour toute la suite. Les témoins de la
// garde la referment en doublant `services/auth/email-domain-escape`.
process.env.ALLOW_RESERVED_EMAIL_DOMAINS = 'true';
// `routes/uploads/tus-handler.ts` lit UPLOAD_PATH une seule fois au chargement
// du module (constante top-level) et y crée un sous-dossier au démarrage des
// routes (`fs.mkdir(UPLOAD_PATH/.tus-resumable)`). Sans ceci, tout test qui
// assemble le graphe de routes complet (ex. route-auth-coverage.test.ts)
// tenterait d'écrire dans le défaut de production `/app/uploads`, absent en
// environnement de test.
process.env.UPLOAD_PATH = process.env.UPLOAD_PATH || require('os').tmpdir() + '/meeshy-gateway-test-uploads';
// `routes/posts/audio.ts` lit UPLOAD_DIR au chargement du module et y crée le
// dossier des sons à l'upload. Son défaut de production `/app/sounds` n'est pas
// inscriptible en local : sans ceci, les tests d'upload audio échoueraient.
process.env.UPLOAD_DIR = process.env.UPLOAD_DIR || '/tmp/meeshy-test-sounds';

// Mock isomorphic-dompurify (pulls in jsdom which has ESM deps Jest can't handle)
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: {
    sanitize: (dirty) => {
      if (typeof dirty !== 'string') return '';
      return dirty
        .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
        .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
        .replace(/<\/?[^>]+(>|$)/g, '')
        .replace(/on\w+\s*=\s*"[^"]*"/gi, '')
        .replace(/javascript:/gi, '');
    },
    isValidAttribute: () => true,
    addHook: () => {},
    removeHook: () => {},
    removeAllHooks: () => {},
  },
}));

// Mock thumbhash (ESM-only module)
jest.mock('thumbhash', () => ({
  __esModule: true,
  rgbaToThumbHash: () => new Uint8Array(24),
  thumbHashToRGBA: () => ({ w: 1, h: 1, rgba: new Uint8Array(4) }),
  thumbHashToDataURL: () => 'data:image/png;base64,',
  thumbHashToApproximateAspectRatio: () => 1,
}));

// Mock @signalapp/libsignal-client (ESM module that Jest can't handle)
jest.mock('@signalapp/libsignal-client', () => {
  // Helper to generate random bytes
  const randomBytes = (length) => {
    const arr = new Uint8Array(length);
    for (let i = 0; i < length; i++) {
      arr[i] = Math.floor(Math.random() * 256);
    }
    return arr;
  };

  // Create mock key pair class
  class MockPrivateKey {
    _keyBytes = randomBytes(32);
    _publicKeyBytes = randomBytes(32);

    static generate() {
      return new MockPrivateKey();
    }
    getPublicKey() {
      const pubBytes = this._publicKeyBytes;
      return {
        serialize: () => pubBytes,
        getPublicKeyBytes: () => pubBytes,
      };
    }
    serialize() {
      return this._keyBytes;
    }
    sign(data) {
      return randomBytes(64);
    }
  }

  class MockIdentityKeyPair {
    _privateKey = new MockPrivateKey();
    _publicKeyBytes = randomBytes(32);

    static generate() {
      return new MockIdentityKeyPair();
    }
    get publicKey() {
      const pubBytes = this._publicKeyBytes;
      return {
        serialize: () => pubBytes,
        getPublicKeyBytes: () => pubBytes,
      };
    }
    get privateKey() {
      return this._privateKey;
    }
    serialize() {
      return randomBytes(64);
    }
    getPublicKey() {
      return this.publicKey;
    }
  }

  class MockPreKeyRecord {
    _id = Math.floor(Math.random() * 16380) + 1;
    _publicKeyBytes = randomBytes(32);

    static new(id, publicKey) {
      const record = new MockPreKeyRecord();
      record._id = id;
      return record;
    }
    id() { return this._id; }
    publicKey() {
      const pubBytes = this._publicKeyBytes;
      return {
        serialize: () => pubBytes,
        getPublicKeyBytes: () => pubBytes
      };
    }
    serialize() {
      return randomBytes(64);
    }
  }

  class MockSignedPreKeyRecord {
    _id = Math.floor(Math.random() * 16380) + 1;
    _publicKeyBytes = randomBytes(32);
    _signature = randomBytes(64);

    static new(id, timestamp, publicKey, privateKey, signature) {
      const record = new MockSignedPreKeyRecord();
      record._id = id;
      return record;
    }
    id() { return this._id; }
    publicKey() {
      const pubBytes = this._publicKeyBytes;
      return {
        serialize: () => pubBytes,
        getPublicKeyBytes: () => pubBytes
      };
    }
    signature() {
      return this._signature;
    }
    serialize() {
      return randomBytes(128);
    }
  }

  return {
    PrivateKey: MockPrivateKey,
    IdentityKeyPair: MockIdentityKeyPair,
    PreKeyRecord: MockPreKeyRecord,
    SignedPreKeyRecord: MockSignedPreKeyRecord,
  };
});

// #21078 — les deux budgets de notification par PAIRE (mention, réaction) sont
// passés de champs d'INSTANCE de `NotificationService` à une ressource de
// PROCESSUS, portée par Redis en production. Ils ne repartent donc plus à zéro
// quand un témoin reconstruit le service, et une suite qui notifie la même paire
// plus de cinq fois voyait ses témoins suivants refusés par le témoin précédent.
//
// Le réarmement vit ICI, et pas dans chaque fichier : c'est une propriété du
// HARNAIS, pas de chaque suite. Douze suites avaient d'abord reçu la ligne chez
// elles — douze occasions de l'oublier pour la treizième, et un fichier déjà
// hors budget de taille que trois lignes faisaient grossir.
beforeEach(() => {
  require('./src/services/notifications/pair-notification-budget').resetPairNotificationBudgets();
});
