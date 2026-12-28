/**
 * **CE QU'UNE LECTURE PAR CURSEUR A VRAIMENT LU** (#22315).
 *
 * `GET /conversations/:id/messages` lit `limit + 1` lignes sur une lecture
 * sondée (`before`, `after`, recherche) pour MESURER `hasMore` sans payer de
 * `count()`. Mais deux passes retirent ensuite, POUR CE LECTEUR, les éphémères
 * échus (#7451) et les réponses qui citent un mort (#8630) — **en mutant le
 * tableau en place**. Mesurer après, c'est mesurer sur un tableau d'où la
 * SONDE peut avoir disparu : la pagination arrière s'arrêtait sur un fil qui
 * avait encore de l'historique, et le balayage `after` d'Android concluait
 * `Sweep.Complete` sur un TROU silencieux (même classe que #19114).
 *
 * Trois valeurs, et chacune répond à une question différente :
 *
 * | valeur | la question qu'elle répond |
 * |---|---|
 * | `rawRowCount` | combien de lignes la base a-t-elle rendues ? ⇒ `hasMore` |
 * | `windowIds` | lesquelles appartiennent à la page DEMANDÉE ? ⇒ ce qui se sert |
 * | `windowLastId` | par où le client continue-t-il ? ⇒ `nextCursor` |
 *
 * **`windowLastId` est le dernier rang de la FENÊTRE, pas le dernier rang
 * LU.** Publier la sonde ferait sauter au client une ligne qu'il n'a jamais
 * reçue : la sonde borne la page suivante, elle ne la commence pas.
 *
 * **Et `windowIds` existe parce qu'un retrait fait de la PLACE à la sonde.**
 * Couper par position (`splice(limit)`) sur le tableau réduit la servait dès
 * qu'une ligne de la fenêtre était retirée — puis `nextCursor` la resservait,
 * donc DOUBLE. L'appartenance à la fenêtre est la seule coupe qui ne dépende
 * pas de ce que le lecteur a perdu.
 *
 * Le mode `around` reste HORS de cette mesure, comme il l'était déjà : il
 * construit sa fenêtre par `id: { in: … }` et saute le `count()`, donc ni
 * sonde ni total ne s'y lisent. Ses BORDS se retiennent au même instant,
 * pour la même raison (#26651) : cherché au-delà de la dernière ligne SERVIE,
 * « y a-t-il encore ? » retrouvait la ligne que la fenêtre venait de retirer.
 *
 * À appeler **immédiatement après la lecture**, avant toute passe de retrait :
 * c'est la seule fenêtre où le tableau est encore brut.
 */
export type CursorRawWindow = {
  /** Le nombre de lignes RENDUES par la base, sonde comprise. */
  readonly rawRowCount: number;
  /** Les identifiants de la page DEMANDÉE — les `limit` premiers rangs bruts. */
  readonly windowIds: ReadonlySet<string>;
  /** Le dernier rang de la fenêtre, servi ou non. `null` si la lecture n'a rien rendu. */
  readonly windowLastId: string | null;
};

export function cursorRawWindow(rows: readonly { readonly id: unknown }[], limit: number): CursorRawWindow {
  return {
    rawRowCount: rows.length,
    windowIds: new Set(rows.slice(0, limit).map((row) => String(row.id))),
    windowLastId: rows.length > 0 ? String(rows[Math.min(limit, rows.length) - 1].id) : null,
  };
}

/**
 * Ne garde que les rangs de la FENÊTRE, dans les DEUX tableaux à la fois.
 *
 * Les lignes servies et leur projection sont alignées par INDEX (la projection
 * est construite depuis le tableau déjà réduit), et c'est pourquoi la coupe se
 * fait par index décroissant : couper l'un sans l'autre a déjà expédié
 * `limit + 1` lignes au client une fois.
 */
export function keepOnlyWindowRows(
  window: CursorRawWindow,
  rows: { readonly id: unknown }[],
  projection: unknown[],
): void {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (window.windowIds.has(String(rows[index].id))) continue;
    rows.splice(index, 1);
    projection.splice(index, 1);
  }
}
