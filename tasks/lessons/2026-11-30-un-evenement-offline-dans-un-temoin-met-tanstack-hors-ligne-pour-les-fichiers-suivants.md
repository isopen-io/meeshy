## 2026-11-30 — Un événement `offline` dans un témoin met TanStack Query hors ligne pour les fichiers suivants (#21069)

**Domaine** : tests web (bun + happy-dom), TanStack Query · **Issue** : #21069

### Ce qui s'est passé

Le témoin « hors ligne, le choix ne part pas » de la section du défi de groupe passait `navigator.onLine` à
`false` puis émettait `window.dispatchEvent(new Event('offline'))`, pour que `useOnline` se rende. Seul, le
fichier était vert. Lancé avant `conversation-details-sheet.test.tsx`, il faisait tomber trois témoins de la
feuille qui n'ont rien à voir (membres en erreur, statistiques chargées à la demande) : leurs requêtes ne
partaient jamais.

### Pourquoi

`onlineManager` de TanStack Query écoute aussi `offline`. L'événement le met hors ligne ; le démontage du
client retire l'écouteur, mais laisse l'état. Un `afterEach` qui remet `navigator.onLine` à `true`, et même un
`online` émis après le démontage, ne le rattrapent pas : plus personne n'écoute. Toutes les requêtes des fichiers
suivants restent en pause, et leurs témoins cherchent un élément qui ne vient jamais.

### La règle

- Un témoin qui émet `offline` rend, dans son `afterEach`, `onlineManager.setOnline(true)` (en plus de
  `navigator.onLine` et de l'événement `online`).
- Devant un témoin rouge seulement quand un AUTRE fichier passe avant lui, chercher d'abord un état de module
  partagé (gestionnaires de TanStack, stores, `navigator`), puis isoler le témoin fautif avec `-t` sur la paire
  de fichiers.
