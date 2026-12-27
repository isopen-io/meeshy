## La ligne de liste n'a qu'un compositeur, que `/sync` partage (#26660)

**Contexte.** iOS et Android rattrapent leur liste par `GET /sync`, dont la ligne ne porte ni aperçu, ni non-lus, ni appel en cours : chaque delta non vide coûtait une seconde requête, `GET /conversations?updatedSince=`.

**Décision.**
- `GET /sync?collections=conversations&conversationRow=list` rend dans `added` et `modified` la ligne de `GET /conversations`. `collections.conversations.row: 'list'` le dit ; absent, le client relit la route riche.
- **Une seule composition** : `routes/conversations/utils/list-row-composer.ts`. Les deux routes lui donnent des lignes et un lecteur ; il applique plancher d'historique, masquage personnel, protection d'aperçu, porte de présence et plafond d'effectif. Aucune route ne compose une ligne riche de son côté.
- **Le périmètre est celui de la liste** (`listedParticipation`), plus étroit que celui de la ligne maigre : une ligne riche porte un aperçu, qu'un membre exclu ne doit pas recevoir.
- Une conversation fermée n'a pas de ligne dans la liste : elle sort par `deleted`.
- Au plus 100 lignes par page, comme la liste, et le budget de 512 Kio de `/sync` ensuite. Le reste se lit par `nextCursor`.
- Un invité et une projection `fields=conversations.…` gardent la ligne maigre, sans `row`.
- Deux lignes, deux schémas de réponse : la page riche est sérialisée par le schéma de la liste, jamais par un mélange des deux.

**Écarté.** Ouvrir `fields=conversations.unreadCount,…` : le client aurait choisi des facettes dont la protection ne tient qu'ensemble. Une ligne riche par défaut : les clients publiés fusionnent la ligne maigre champ par champ.

**Compatibilité.** Paramètre inconnu d'une passerelle plus ancienne : ignoré, `row` absent, chemin d'avant. Sans le paramètre, la réponse ne change pas.
