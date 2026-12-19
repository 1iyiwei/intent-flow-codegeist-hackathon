export interface RelatedArtifact {
  key: string;
  title: string;
  type: 'jira_issue' | 'confluence_page';
  updatedAt: string; // ISO 8601
}

export interface RelatedResult {
  artifacts: RelatedArtifact[];
  errored: boolean;
}

export const MAX_RELATED_TITLES = 10;

/** The titles of the 10 most recently updated artifacts, newest first. */
export function selectRelatedTitles(artifacts: RelatedArtifact[]): string[] {
  return [...artifacts]
    .sort((a, b) => {
      const byTime = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
      if (byTime !== 0 && !Number.isNaN(byTime)) return byTime;
      return a.title < b.title ? -1 : a.title > b.title ? 1 : 0;
    })
    .slice(0, MAX_RELATED_TITLES)
    .map((artifact) => artifact.title);
}
