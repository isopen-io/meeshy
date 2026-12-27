## Une limite en millisecondes, sous des doubles, mesure la machine et rien d'autre

**Le fait.** `notifications-integration.test.ts` exigeait cinq notifications en moins de 100 ms. Base et push y sont des doubles : le test prend 4 ms en local, 30 ms à froid. La CI chargée en a mis 112, et une CI de 1 h 35 a rendu rouge sur ce seul témoin (run 51922245642), sans qu'aucun code en cause n'ait changé.

**La règle.** Se demander ce que la durée voulait garantir, puis l'observer directement. Ici, « efficace » veut dire « les destinataires sont servis ensemble » : `holdWrites` (`services/gateway/src/__tests__/helpers/held-writes.ts`) retient les écritures et compte celles qui sont parties. Une à une, le compte vaut 1 au lieu de 5 : rouge, sur toute machine.

**À ne pas faire.** Relancer jusqu'au vert, ou monter la limite : la première cache le défaut, la seconde le reporte à la prochaine machine lente.
