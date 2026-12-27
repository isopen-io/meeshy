/**
 * LES RATTRAPAGES D'UNE CONNEXION PARTAGENT LEURS LECTURES (#26479). Un client qui se branche demande une
 * douzaine d'états d'un coup, et chacun relisait les mêmes liens, blocages et comptes.
 *
 * Une lecture demandée part au tour de boucle suivant, avec tous ceux qui la demandent d'ici là. On ne rejoint
 * JAMAIS une lecture déjà partie : elle a pu lire avant un blocage que l'appelant vient d'écrire. Qui arrive
 * pendant qu'elle court partage la SUIVANTE. Rien n'est gardé une fois la lecture rendue : chacun juge donc sur
 * une lecture commencée après sa demande, exactement comme s'il lisait seul.
 *
 * Réservé aux rattrapages : une alerte, une émission ou une relecture sous verrou lit la base elle-même.
 */
const SHARED_METHODS: ReadonlySet<string> = new Set(['findMany', 'findUnique', 'findFirst', 'count']);

/** Une lecture qui ne rend pas la main ne retient pas les suivantes plus longtemps que cela. */
export const SHARED_READ_MAX_WAIT_MS = 250;

/** `waiting` : demandée, pas encore partie, donc partageable ; `running` : partie, plus personne ne la rejoint. */
type Slot = { waiting: Promise<unknown> | null; running: Promise<unknown> | null };
type Slots = Map<string, Slot>;
type Read = () => Promise<unknown>;

const slotsByDb = new WeakMap<object, Slots>();

function slotsOf(db: object): Slots {
  const known = slotsByDb.get(db);
  if (known) return known;
  const slots: Slots = new Map();
  slotsByDb.set(db, slots);
  return slots;
}

const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** La fin de la lecture en cours, bonne ou mauvaise, ou l'attente permise. */
function endOf(running: Promise<unknown>): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, SHARED_READ_MAX_WAIT_MS);
    const done = (): void => {
      clearTimeout(timer);
      resolve();
    };
    running.then(done, done);
  });
}

function start(slots: Slots, key: string, slot: Slot, read: Read): Promise<unknown> {
  const running = (async () => read())();
  slot.running = running;
  slot.waiting = null;
  const forget = (): void => {
    if (slot.running !== running) return;
    slot.running = null;
    if (slot.waiting === null) slots.delete(key);
  };
  running.then(forget, forget);
  return running;
}

function share(slots: Slots, key: string, read: Read): Promise<unknown> {
  const slot = slots.get(key) ?? { waiting: null, running: null };
  slots.set(key, slot);
  slot.waiting ??= (slot.running ? endOf(slot.running) : nextTurn()).then(() => start(slots, key, slot, read));
  return slot.waiting;
}

const memberOf = (target: object, name: string | symbol): unknown => {
  const member: unknown = Reflect.get(target, name, target);
  return typeof member === 'function' ? member.bind(target) : member;
};

/** Le même accès à la base, dont les lectures identiques et simultanées n'en font qu'une. Toute autre méthode passe telle quelle. */
export function sharedReads<Db extends object>(db: Db): Db {
  const slots = slotsOf(db);
  const modelReads = (model: object, modelName: string): object =>
    new Proxy(model, {
      get: (target, method) => {
        const member = memberOf(target, method);
        if (typeof method !== 'string' || typeof member !== 'function' || !SHARED_METHODS.has(method)) return member;
        return (args?: unknown) => share(slots, `${modelName}.${method}:${JSON.stringify(args)}`, () => member(args));
      },
    });
  return new Proxy(db, {
    get: (target, name) => {
      const member = memberOf(target, name);
      return typeof name === 'string' && typeof member === 'object' && member !== null ? modelReads(member, name) : member;
    },
  });
}
