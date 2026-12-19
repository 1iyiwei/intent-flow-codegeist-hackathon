import { forgeJiraWriter } from './jira/client';
import type { PanelServiceDeps } from './panelService';
import { createReadRuntime } from './readRuntime';

/**
 * The full runtime for the panel: the read-only parts, plus replay and the Jira writer.
 * The Rovo actions use createReadRuntime instead, which cannot reach the writer.
 */
export function createRuntime(siteUrl?: unknown): PanelServiceDeps {
  const read = createReadRuntime(siteUrl);
  const now = () => new Date();
  return {
    ...read,
    replay: { store: read.store, consent: read.consent, now, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) },
    apply: { store: read.store, consent: read.consent, jira: forgeJiraWriter, now },
  };
}
