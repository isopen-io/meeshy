import { KernelScreen } from '@/components/kernel/kernel-screen';
import { useKernelAccount } from '@/components/kernel/use-kernel-account';
import { kernelTextOf } from '@/lib/i18n-kernel';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { kernelSession } from '@/lib/kernel/kernel';
import { href, navigate } from '@/routes/route-table';

/** `/kernel` (#21489) — le coffre chiffré ouvert par un code. Rien de ce qu'il montre ne quitte la mémoire de l'onglet. */
export default function KernelPage() {
  const text = kernelTextOf(currentInterfaceLanguage());
  return <KernelScreen session={kernelSession} {...useKernelAccount()} text={text} onLeave={() => navigate(href('settings'))} />;
}
