# Intent Flow privacy policy

Last updated: December 19, 2026

Intent Flow is a Jira app built by an independent developer for the Atlassian Codegeist 2026 hackathon. This page explains what it stores, where, for how long, and how to delete it.

## Opt-in

Intent Flow records and reads nothing about you until you choose **Opt in** in the Intent Flow panel on a Jira epic. You can opt out at any time from the same panel.

## What it stores

Everything is stored in the app's Forge storage on your Atlassian site, kept by Atlassian under its cloud data policies. It is not sent to the developer or to any service outside the Atlassian platform. The app declares no outside network access and calls no outside AI model.

| What | Details |
|---|---|
| Your Atlassian account ID | Used as the key for the records below |
| Your consent choice | Opted in or out, and when |
| Your recent activity on Jira issues | For each issue update, status change, comment or reassignment: the issue key, the kind of action, the time and a short excerpt. For a comment, the excerpt is up to 280 characters of its text. For an update, it is only the names of the changed fields and, for a status change, the old and new status names. For a reassignment, it is only "reassigned" or "unassigned": who the issue went to is not stored. The newest 200 events are kept. |
| Results for each epic | The intent the app inferred, its confidence, references to the events behind it, and its suggestions |
| Rovo agent assessments | If you use the Intent Flow agent in Rovo, the assessment it records: a label, a confidence, its reasoning, references to events, and suggestions |
| Applied suggestions | When you apply a suggestion: the kind of change, the issue keys it changed and the time. This record holds no account ID. |

## What it reads but does not store

When it works out a result for an epic, the app reads, with your permissions:

- the status of the epic's child issues;
- the Confluence pages linked to the epic or its child issues, and their edit history (who edited, when, and the edit message), from which it keeps only your own edits of the last 7 days, in memory, for that one calculation.

## The Rovo agent

If you ask the Intent Flow agent in Rovo, it passes your activity on the epic, including comment excerpts, to Rovo's language model, which Atlassian provides under its own terms. The agent cannot change Jira.

## Logs

The app's logs contain a one-way hash of your account ID, the epic key, the outcome and how long it took. They contain no comment text, page text or other content. Atlassian keeps Forge app logs under its own policies.

## Deleting your data

- **Opt out** in the Intent Flow panel. This deletes your recorded activity, results and Rovo agent assessments at once. Applied-suggestion records are kept because they hold no account ID and describe changes already made in Jira.
- **Load demo activity** replaces earlier demo activity, and opting out deletes it too.
- Opt out before an admin uninstalls the app, to be sure your data is deleted.
- **Closed accounts.** Once a week the app reports the account IDs it holds data for to Atlassian's personal data reporting API, as Atlassian requires. When Atlassian reports an account as closed, the app erases all of that account's data, including its consent record. Atlassian can show users which apps hold their data on their Atlassian account profile.

## Contact

Questions about this app or this policy: see the contact listed on the app's installation page.
