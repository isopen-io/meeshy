import { useEffect, useState } from 'react';

import { Glyph } from '@/components/glyph';
import { RowIcon } from '@/components/grouped-section';
import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { kernelIsServed } from '@/lib/kernel/kernel';
import { Link } from '@/routes/route-table';
import { Chevron, ROW_CLASS, ROW_STYLE, RowText } from '@/routes/settings-row-parts';

export const prepareKernelEntry = loadKernelCatalog;

/** Une passerelle sans Kernel n'en montre pas la porte ; une panne non plus : la rangée revient à la visite suivante. */
export default function KernelEntryRow({ isServed = kernelIsServed }: { readonly isServed?: () => Promise<boolean> }) {
  const [served, setServed] = useState(false);
  useEffect(() => {
    let isHere = true;
    void isServed().then((answer) => isHere && setServed(answer));
    return () => {
      isHere = false;
    };
  }, [isServed]);
  if (!served) return null;
  const text = kernelTextOf(currentInterfaceLanguage());
  return (
    <Link to="kernel" data-settings-kernel className={`${ROW_CLASS} btn-press-fade`} style={ROW_STYLE}>
      <RowIcon>
        <Glyph name="key" size={15} />
      </RowIcon>
      <RowText label={text.say('kernel.title')} caption={text.say('kernel.entry.summary')} />
      <Chevron />
    </Link>
  );
}
