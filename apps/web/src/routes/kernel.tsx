import { KernelScreen } from '@/components/kernel/kernel-screen';
import { useCurrentKernelText } from '@/components/kernel/use-current-kernel-text';
import { useKernelAccount } from '@/components/kernel/use-kernel-account';
import { kernelSession } from '@/lib/kernel/kernel';
import type { KernelLinkTarget } from '@/lib/kernel/kernel-kept';
import { openInChats } from '@/lib/kernel/kernel-open-chats';
import { href, navigate } from '@/routes/route-table';

const addressOf = (link: KernelLinkTarget): string => {
  if (link.kind === 'community') return href('community', { community: link.id });
  if (link.type === 'STORY') return href('story', { post: link.id });
  return href(link.type === 'STATUS' ? 'mood' : 'post', { post: link.id });
};

/** `/kernel` (#21489) — le coffre chiffré ouvert par un code. Rien de ce qu'il montre ne quitte la mémoire de l'onglet. */
export default function KernelPage() {
  return <KernelScreen session={kernelSession} {...useKernelAccount()} text={useCurrentKernelText()} onLeave={() => navigate(href('settings'))} onOpenLink={(link) => navigate(addressOf(link))} onOpenConversation={openInChats} />;
}
