// Cœur de la fonction « assistant » : réutilise les calculs de l'application (src/domain) et la lecture des loyers de marché.
// Regroupé dans core.bundle.js par scripts/build-functions.mjs avant le déploiement ; index.ts importe ce fichier regroupé.
export {
  accountLeases, accountView, agentContext, agentSystem, AGENT_TOOLS, assistantDailyLimit, chatToMessages, LEASE_STATE_TABLES, runAgent, TABLE_COLUMNS, TOPIC_TABLES,
} from '../_shared/assistantAgent.ts';
export type { AccountRows, AccountTable, AgentMessage, AgentResponse } from '../_shared/assistantAgent.ts';
export { marketRentView } from '../_shared/assistantMarket.ts';
export { createSupabaseMarket } from '../../../src/data/market.ts';
export { locate } from '../../../src/domain/valuation.ts';
