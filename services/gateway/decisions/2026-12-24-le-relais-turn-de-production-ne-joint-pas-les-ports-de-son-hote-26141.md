## Le relais TURN de production ne joint pas les ports de son hôte (2026-12-24, #26141)

### Contexte
`denied-peer-ip` ne peut pas refuser l'adresse publique de l'hôte : deux clients relayés
par le même coturn se joignent par elle. Un utilisateur authentifié pouvait donc viser,
par le relais de production, les autres ports de l'hôte, staging compris.

### Décision
- Le gabarit de production porte `no-tcp-relay`, comme le staging.
- L'UDP se coupe au pare-feu de l'hôte, hors dépôt : une règle sur la destination, et une
  seconde sur la destination d'origine (conntrack), parce que Docker réécrit la
  destination d'un port publié avant la table `filter`.
- Les règles de production ne filtrent aucune source : le gabarit ne pose pas `relay-ip`.
- Parce qu'elles ne lisent que le port source, la plage de relais (49152-65535) se
  réserve au noyau AVANT de les poser (`ip_local_reserved_ports`, avec celle du
  staging) : sinon une socket éphémère de l'hôte qui vise son adresse publique est
  jetée quatre fois sur dix, à commencer par la sonde de santé de coturn-staging.
- Rien n'est appliqué à la production sans le feu vert du porteur (#9223).

### Rétrocompatibilité
libwebrtc ne demande que des allocations UDP ; le transport client vers coturn (UDP, TCP,
TLS) ne change pas. Aucun événement socket ni champ ne change.

### Preuve et procédure
`infrastructure/turn-staging.md` § « Production : fermer les ports de l'hôte au relais ».
