# Bancs de performance

Un banc n'entre ici qu'avec sa commande, son matériel, sa charge et ses chiffres avant et après.

Bancs existants ailleurs dans le dépôt : `translation-benchmark.yml`, `translation-benchmark-device.yml`, `ios-wmo-probe.yml`, et le budget de poids du web (`apps/web`, `measure-weight`).

## Bancs

- [`android-ouverture-fil-et-demarrage-s8.md`](android-ouverture-fil-et-demarrage-s8.md) — ouverture d'un fil et démarrage à froid sur le S8, debug et release (#22009, #22012, 2026-12-05).
- [`android-liste-chats-s8.md`](android-liste-chats-s8.md) — première rangée de la liste Chats au démarrage à froid sur le S8, avant/après (#22174, 2026-12-06).
- [`kernel-encodage-ios.md`](kernel-encodage-ios.md) — scellement, ouverture, vignette et affiche d'un média ajouté au Kernel, banc du Mac et jumelle XCTest pour l'iPhone, avant/après (#25159, 2026-12-20).
- [`web-page-utilisateur-fil-principal.md`](web-page-utilisateur-fil-principal.md) — le fil principal à l'ouverture de la page d'un utilisateur et au changement de face, Chromium ÷4, avant/après (#25254, 2026-12-20).
- [`gateway-ouverture-publication.md`](gateway-ouverture-publication.md) — `getPostById` sur une publication visible, allers-retours en série et p50/p95/p99 sous latence simulée, avant/après (#21499, 2026-12-21).
- [`translator-hors-modele.md`](translator-hors-modele.md) — coût Python d'un message autour de l'inférence NLLB (masquage, plan, garde, recollage), sans modèle : négligeable, le goulot est l'inférence (#25362, #25363, 2026-12-21).
- [`web-story-premier-media.md`](web-story-premier-media.md) — octets et temps avant le premier média de `/story/:id` à froid, Chromium ÷4, local et 4G émulée, avant/après (#25610, 2026-12-22).
- [`web-precache-socle.md`](web-precache-socle.md) — le manifeste de précache du service worker et les octets d'un premier visiteur en 30 s, avant/après le socle hors ligne (#25664, 2026-12-22).
- [`web-table-noms-entree.md`](web-table-noms-entree.md) — la table des noms de chunks dans l'entrée et le coût d'un découpage sur la première peinture, gzip -9, avant/après (#25668, 2026-12-22).
- [`gateway-recherche-messages.md`](gateway-recherche-messages.md) — chercher un mot dans ses messages, globale et dans un fil, chiffrés au repos ou traduits, MongoDB réel et données du staging, avant/après (#26911, 2026-12-31).
