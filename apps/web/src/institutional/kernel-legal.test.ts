import { describe, expect, test } from 'bun:test';

import { translateKernelDestroy } from '@/lib/i18n-kernel-destroy';
import { PAGE_TERMS } from './terms';
import { pageText } from './text';

/**
 * MY KERNEL DANS LES CGU (#26100) : le texte validé, repris au mot près sur l'iPhone, Android et le web. Il dit ce que
 * Meeshy voit quand même, et ce que le chiffrement de la copie ne change pas à l'original.
 */
describe('My Kernel dans les CGU', () => {
  const section = PAGE_TERMS.sections.find(({ title }) => title === 'My Kernel');

  test('les quatre alinéas validés, dans leur ordre', () => {
    expect(section?.blocks).toEqual([
      {
        kind: 'paragraphes',
        body: [
          "My Kernel est votre coffre privé. Ce que vous y ajoutez est chiffré sur votre appareil avant l'envoi. Ajouter un élément y dépose une copie : l'original reste où il était, avec la protection qu'il avait. Si Meeshy pouvait déjà lire l'original, il le peut toujours.",
          "Meeshy ne reçoit pas votre code et ne peut pas vous le rendre. Si vous l'oubliez, vous ne pourrez plus récupérer le contenu du Kernel. Meeshy voit tout de même que vous avez un Kernel, le nombre d'éléments, leur taille, leur date d'ajout et le dossier où ils sont rangés. Il enregistre aussi les ouvertures et les codes faux, avec l'appareil, l'adresse IP et le lieu approximatif qu'elle indique.",
          "Vous pouvez y garder un média ou, selon votre version de l'application, un message envoyé par quelqu'un d'autre. Cette copie reste dans votre Kernel même si l'original est supprimé ensuite.",
          "Effacer tout le Kernel demande le mot de passe de votre compte et est définitif. Des codes faux répétés mettent le Kernel en pause. Au dixième d'affilée, il est effacé définitivement, sans demander ce mot de passe. Une ouverture interrompue ne compte pas comme un code faux ; des interruptions répétées peuvent imposer une pause.",
        ],
      },
    ]);
  });

  test('la section suit le Cercle de Sang', () => {
    const titles = PAGE_TERMS.sections.map(({ title }) => title);
    expect(titles[titles.indexOf('My Kernel') - 1]).toBe('Cercle de Sang');
  });

  test('la page d’effacement dit que les originaux ne bougent pas, et ce que coûte un original supprimé', () => {
    for (const [language, ending] of [
      ['fr', 'Les originaux ne sont pas touchés. Si tu en as supprimé un, tu perdras aussi sa copie.'],
      ['en', 'The originals are not affected. If you deleted one, you will lose its copy too.'],
      ['es', 'Los originales no se tocan. Si eliminaste alguno, perderás también su copia.'],
      ['pt', 'Os originais não são afetados. Se apagou algum, perderá também a cópia dele.'],
      ['it', 'Gli originali non vengono toccati. Se ne hai eliminato uno, perderai anche la sua copia.'],
      ['de', 'Die Originale bleiben unberührt. Wenn du eines gelöscht hast, verlierst du auch seine Kopie.'],
      ['ar', 'لن تتأثر النسخ الأصلية. وإذا كنت قد حذفت إحداها، فستُفقد نسختها أيضًا.'],
    ] as const) {
      expect(translateKernelDestroy(language, 'kernelDestroy.body').endsWith(` ${ending}`)).toBe(true);
    }
  });

  test('ni les CGU ni la page d’effacement ne disent que personne ne peut plus rien lire', () => {
    expect(pageText(PAGE_TERMS)).not.toMatch(/personne, pas même Meeshy/i);
    for (const [language, promise] of [
      ['fr', /pas même Meeshy/],
      ['en', /not even Meeshy/],
      ['es', /ni siquiera Meeshy/],
      ['pt', /nem mesmo a Meeshy/],
      ['it', /nemmeno Meeshy/],
      ['de', /nicht einmal Meeshy/],
      ['ar', /ولا حتى Meeshy/],
    ] as const) {
      expect(translateKernelDestroy(language, 'kernelDestroy.body')).not.toMatch(promise);
    }
  });
});
