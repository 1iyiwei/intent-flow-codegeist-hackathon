import { privacy } from '@forge/api';
import { consoleLogger } from './logging';
import { runPersonalDataReport } from './personalData';
import { forgeStore } from './storage/forgeStore';

// The weekly scheduled trigger. It runs once per installation, with no user. A failure is logged and
// the next weekly run tries again. Each installation has its own storage, so each reports its own users.
export async function handler(): Promise<void> {
  try {
    await runPersonalDataReport({ store: forgeStore, report: (accounts) => privacy.reportPersonalData(accounts), logger: consoleLogger });
  } catch (error) {
    consoleLogger.error(`personal data report failed: ${error instanceof Error ? error.name : 'unknown error'}`);
  }
}
