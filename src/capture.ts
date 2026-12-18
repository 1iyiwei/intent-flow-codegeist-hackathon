// Placeholder trigger handler. Task 3.1 replaces it with the real Event Capture.
// For now it logs which event arrived and which installation received it, so we can see
// whether Confluence events reach the Jira installation, the Confluence installation, or both.
export async function handler(event: { eventType?: string }, context: { installContext?: string } = {}): Promise<void> {
  console.log(
    'Intent Flow trigger received',
    JSON.stringify({ eventType: event?.eventType ?? null, installContext: context.installContext ?? null }),
  );
}
