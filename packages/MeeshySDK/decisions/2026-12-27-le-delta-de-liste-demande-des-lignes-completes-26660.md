## 2026-12-27 : le delta de liste demande des lignes complètes, le plein garde les maigres (#26660)

- `GET /sync?conversationRow=list` rend pour chaque conversation changée la ligne de `GET /conversations`. `collections.conversations.row == "list"` dit que la passerelle l'a honoré : les lignes remplacent alors celles du cache, sans relecture. Absent, rien ne change : fusion des lignes maigres puis `GET /conversations?updatedSince=`.
- Les lignes complètes passent par la même complétion d'identités (`ConversationIdentityHydrator`) et la même garde que la route riche : un message appliqué pendant la requête n'est pas recouvert.
- La réconciliation complète (pages depuis l'époque) garde les lignes maigres. Elle suit un delta, n'a presque rien à relire, et des lignes complètes feraient recomposer l'aperçu de toute la liste.
- Une page coupée par le budget d'octets escalade toujours vers le plein ; ce qu'elle a servi reste appliqué.
