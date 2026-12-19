import { MAX_STORED_EVENTS, storeActivityEvent } from './captureCore';
import type { ConsentManager } from './consent';
import { eventTime } from './events';
import { seedEvents } from './seed';
import { assessmentKey, eventsKey, hypothesisKey } from './storage/keys';
import type { KeyValueStore } from './storage/store';
import type { ActivityEvent } from './types';

export interface ReplayDeps {
  store: KeyValueStore;
  consent: Pick<ConsentManager, 'isOptedIn'>;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
}

export type ReplayResult = { kind: 'replayed'; count: number } | { kind: 'opt_in_required' };

/**
 * Writes the demo activity for the user and epic. Running it again replaces the earlier demo
 * events, so there is only ever one copy. It also clears the stored result for that epic, so the
 * next inference reflects the new activity.
 *
 * With `timed`, the events are written one at a time with a pause between them, so a screen
 * recording can show the result building up.
 */
export async function replaySeedDataset(
  deps: ReplayDeps,
  userAccountId: string,
  epicKey: string,
  options: { timed?: boolean; delayMs?: number } = {},
): Promise<ReplayResult> {
  if (!(await deps.consent.isOptedIn(userAccountId))) return { kind: 'opt_in_required' };

  const events = seedEvents(userAccountId, epicKey, deps.now());
  const key = eventsKey(userAccountId);
  const existing = (await deps.store.get<ActivityEvent[]>(key)) ?? [];
  const withoutOldDemo = existing.filter((event) => !event.seeded);

  await deps.store.delete(hypothesisKey(userAccountId, epicKey));
  await deps.store.delete(assessmentKey(userAccountId, epicKey));

  if (options.timed) {
    await deps.store.set(key, withoutOldDemo);
    for (const event of events) {
      await storeActivityEvent(deps.store, event);
      await deps.sleep(options.delayMs ?? 1000);
    }
  } else {
    const merged = [...withoutOldDemo, ...events].sort((a, b) => eventTime(a) - eventTime(b)).slice(-MAX_STORED_EVENTS);
    await deps.store.set(key, merged);
  }
  return { kind: 'replayed', count: events.length };
}
