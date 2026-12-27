/**
 * UN DOUBLE DE PRISMA QUI SERT LES RELATIONS D'UNE LIGNE PAR LEUR IDENTIFIANT.
 *
 * Les suites de la liste et de la recherche décrivent une conversation d'un seul
 * tenant : `conversation.findMany` rend une ligne qui porte ses `messages`, ses
 * `participants` et son `_count`. La production lit ces trois-là à part
 * (`routes/conversations/utils/list-rows.ts`). Ce double relit la MÊME fixture et
 * répond à ces lectures comme la base : les identifiants d'abord, bornés par le
 * `take` demandé, puis les lignes nommées, même quand la suite ne décrit aucun
 * modèle `message`. Toute autre lecture va au double de la suite, inchangée, et ses
 * compteurs d'appels ne voient que les siennes.
 */
type Row = Readonly<Record<string, unknown>>;
type Args = Readonly<Record<string, unknown>>;
type Reader = (args?: Args) => unknown;
type Relations = { readonly preview: Row | null; readonly members: readonly Row[]; readonly memberIds: readonly string[] };

const listOf = (value: unknown): Row[] => (Array.isArray(value) ? (value as Row[]) : []);

const withId = (row: Row, id: string): Row => ({ id, ...row });

const relationsOf = (row: Row): Relations => {
  const members = listOf(row.participants).map((member, index) => withId(member, `${row.id}#membre-${index}`));
  const counted = (row._count as { participants?: number } | undefined)?.participants ?? members.length;
  const undescribed = Array.from({ length: Math.max(0, counted - members.length) }, (_, index) => `${row.id}#autre-${index}`);
  const [last] = listOf(row.messages);
  return { preview: last ? withId(last, `${row.id}#apercu`) : null, members, memberIds: [...members.map(({ id }) => String(id)), ...undescribed] };
};

const conversationNamedBy = (args: Args | undefined): string | null => {
  const [first] = listOf((args?.where as Row | undefined)?.AND);
  return typeof first?.conversationId === 'string' ? first.conversationId : null;
};

const idsNamedBy = (args: Args | undefined): string[] | null => {
  const among = ((args?.where as Row | undefined)?.id as { in?: unknown } | undefined)?.in;
  return Array.isArray(among) ? (among as string[]) : null;
};

/** Une lecture de relation servie par ce double, telle que la production l'a écrite. */
export type RelationRead = { readonly model: 'message' | 'participant'; readonly method: string; readonly args: Args };

const readsByClient = new WeakMap<object, RelationRead[]>();
const clientBehind = new WeakMap<object, object>();

/** Les lectures de relation faites sur ce client, dans l'ordre : le double de la suite ou le client qui le sert. */
export const relationReadsOf = (client: object): readonly RelationRead[] => readsByClient.get(clientBehind.get(client) ?? client) ?? [];

/** La lecture qui a chargé les lignes COMPLÈTES d'un modèle : son `where` nomme leurs identifiants. */
export const rowsReadOf = (client: object, model: RelationRead['model']): Args | undefined =>
  relationReadsOf(client).find((read) => read.model === model && idsNamedBy(read.args) !== null)?.args;

export function servingRowRelations<Client extends object>(client: Client): Client {
  const relations = new Map<string, Relations>();
  /** Les lignes nommables. Un membre que la fixture compte sans le décrire a un identifiant, et pas de ligne. */
  const rows = new Map<string, Row | null>();
  const models = client as Record<string, Record<string, Reader>>;

  const remember = (row: Row): void => {
    const own = relationsOf(row);
    relations.set(String(row.id), own);
    own.memberIds.forEach((id) => rows.set(id, null));
    [...own.members, ...(own.preview ? [own.preview] : [])].forEach((related) => rows.set(String(related.id), related));
  };
  const of = (args: Args | undefined): Relations | undefined => relations.get(conversationNamedBy(args) ?? '');
  const announced = (model: RelationRead['model'], method: string, args: Args | undefined): void => {
    if (!args || (conversationNamedBy(args) === null && idsNamedBy(args) === null)) return;
    readsByClient.set(client, [...relationReadsOf(client), { model, method, args }]);
  };
  const named = (args: Args | undefined): Row[] | null => {
    const ids = idsNamedBy(args);
    return ids !== null && ids.every((id) => rows.has(id)) ? ids.flatMap((id) => rows.get(id) ?? []) : null;
  };

  const served: Readonly<Record<string, Readonly<Record<string, Reader>>>> = {
    conversation: {
      findMany: async (args) => {
        const found = await models.conversation.findMany(args);
        listOf(found).forEach(remember);
        return found;
      },
    },
    message: {
      findFirst: async (args) => {
        announced('message', 'findFirst', args);
        const own = of(args);
        if (!own) return models.message.findFirst(args);
        return own.preview ? { id: own.preview.id } : null;
      },
      findMany: async (args) => {
        announced('message', 'findMany', args);
        return named(args) ?? models.message.findMany(args);
      },
    },
    participant: {
      findMany: async (args) => {
        announced('participant', 'findMany', args);
        return of(args)?.memberIds.slice(0, args?.take as number | undefined).map((id) => ({ id })) ?? named(args) ?? models.participant.findMany(args);
      },
      count: async (args) => of(args)?.memberIds.length ?? models.participant.count(args),
    },
  };

  const serving = new Proxy(client, {
    get: (target, model: string) => {
      const own = Reflect.get(target, model) as unknown;
      const answers = served[model];
      if (!answers) return own;
      return new Proxy((own ?? {}) as object, { get: (delegate, method: string) => answers[method] ?? Reflect.get(delegate, method) });
    },
  });
  clientBehind.set(serving, client);
  return serving;
}
