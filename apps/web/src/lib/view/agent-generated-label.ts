import type { Message } from '@/lib/api/types';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * « GÉNÉRÉ PAR IA » (#24282, décision du porteur du 2026-12-17) — miroir d'`AgentGeneratedLabel` (iOS) : tout message
 * écrit par une intelligence artificielle le dit, les anciens compris. L'étiquette dit QUOI, jamais qui.
 *
 * Une table à côté du lecteur, comme `skip-link.ts` : le plafond des sept catalogues d'interface est à 0,25 Ko près
 * (`budgets.json` › `interface_catalogs`), et ce mot n'a que deux lecteurs, la bande de tête et le nom de la rangée.
 */
const GENERATED_BY_AI: Readonly<Record<InterfaceLanguage, string>> = {
  fr: 'Généré par IA',
  en: 'AI-generated',
  es: 'Generado por IA',
  pt: 'Gerado por IA',
  de: 'KI-generiert',
  it: "Generato dall'IA",
  ar: 'أُنشئ بالذكاء الاصطناعي',
};

export function agentGeneratedLabel(language: InterfaceLanguage): string {
  return GENERATED_BY_AI[language];
}

export function isAgentGenerated(message: Pick<Message, 'messageSource'> & { readonly deletedAt?: Date | null }): boolean {
  return message.messageSource === 'agent' && (message.deletedAt ?? null) === null;
}
