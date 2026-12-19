/** The shape of a Jira issue key such as PROJ-12. Anything that does not match is never sent to Jira. */
export const EPIC_KEY_PATTERN = /^[A-Z][A-Z0-9_]*-\d+$/;
