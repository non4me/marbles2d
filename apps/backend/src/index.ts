// @marbles-race/backend — public surface (for tests + the persistence pass).
export { SeedChain, verifyChainLink, type ConsumedSeed } from "./provablyFair/seedChain.js";
export { AuditLog, auditHash, AUDIT_GENESIS, type AuditSink, type AuditEntry, type AuditEventType } from "./audit/auditLog.js";
export { MemoryContentStore, MemoryRoundStore } from "./storage/memory.js";
export type { ContentStore, RoundStore, Round } from "./storage/types.js";
export {
  createPersistence,
  persistenceConfigFromEnv,
  persistenceReachable,
  type Persistence,
  type PersistenceConfig,
} from "./storage/persistence.js";
export { PersistentRoundStore } from "./storage/persistentRoundStore.js";
export { PgAuditLog } from "./audit/pgAuditLog.js";
export { RoundService, type RoundServiceOptions, type CourseContext } from "./rounds/roundService.js";
export { makeCourseProvider, isGeneratable } from "./rounds/courseProvider.js";
export { OddsService, type OddsServiceOptions } from "./odds/oddsService.js";
export { createServer, type ServerDeps } from "./api/server.js";
export { bootstrap, bootstrapPersistent } from "./main.js";
