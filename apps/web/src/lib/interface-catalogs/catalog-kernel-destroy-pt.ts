import type { KernelDestroyCatalog } from '@/lib/i18n-kernel-destroy';

/**
 * LA PAGE `/kernel/destroy` VENUE DU COURRIEL — ses libellés, importés par la
 * seule page qui les rend : les catalogues d'interface (budget
 * `interface_catalogs`) n'en portent rien. `routes/kernel-destroy.tsx`
 * (#21480, #21532).
 */
const ptKernelDestroy = {
  'kernelDestroy.title': 'Destruir My Kernel?',
  'kernelDestroy.body': 'Todas as cópias guardadas no seu cofre — imagens, vídeos, documentos, música, mensagens — serão apagadas em todos os seus dispositivos. É definitivo. Os originais não são afetados. Se apagou algum, a cópia dele também se perde.',
  'kernelDestroy.confirm': 'Destruir o meu Kernel',
  'kernelDestroy.keep': 'Manter o meu Kernel',
  'kernelDestroy.password': 'Senha da conta',
  'kernelDestroy.wrongPassword': 'Senha incorreta. Nada foi apagado.',
  'kernelDestroy.noPassword.title': 'Primeiro, crie uma senha',
  'kernelDestroy.noPassword.body': 'Para apagar o seu Kernel é preciso a senha da sua conta, e ainda não tem nenhuma.',
  'kernelDestroy.noPassword.action': 'Receber o link por e-mail',
  'kernelDestroy.noPassword.sent': 'Crie a sua senha com o link recebido e volte a abrir o e-mail de alerta.',
  'kernelDestroy.done.title': 'My Kernel foi destruído',
  'kernelDestroy.done.body': 'O seu cofre e o conteúdo foram apagados. Poderá criar um novo a partir da app.',
  'kernelDestroy.home': 'Voltar ao início',
  'kernelDestroy.failed.title': 'Kernel não destruído',
  'kernelDestroy.missing': 'Este link não traz nenhum código. Abra o do e-mail mais recente.',
  'kernelDestroy.invalid': 'Este link expirou, já foi usado ou não corresponde a esta conta.',
  'kernelDestroy.gone': 'O seu Kernel já não existe.',
} as const satisfies KernelDestroyCatalog;

export default ptKernelDestroy;
