# Demo video script (under 5 minutes)

The video must show opt-in, demo activity, the panel with its evidence, a one-click apply, and a question to the Rovo agent. The times below add up to about 4 minutes 30 seconds.

Demo server under https://one-atlas-o4a8n.atlassian.net/


## Before recording

1. Use a fresh epic with two or three child issues, for example a story, a task and a bug. Applying a suggestion creates real child issues, so do not use an epic you care about.
2. Link one or two Confluence pages to the epic or its children, and edit one of them yourself, so the panel shows a real page edit next to the demo data.
3. Reset your data so the video starts clean: open the epic, expand **Intent Flow**, and choose **Opt out and delete my data**.
4. Open Rovo chat once beforehand to check the **Intent Flow** agent answers.
5. Hide anything personal: other projects, email addresses, browser bookmarks.

## Scenes

**1. The problem (0:00 to 0:30).** Show the epic.
> "Projects rarely fail loudly. An epic grows too big, or work quietly stalls, and nobody updates Jira, because that feels like admin. The signals are there: edits to the spec, comments on the child issues, tickets that have not moved. Intent Flow reads them for you."

**2. Opt in (0:30 to 0:55).** Expand **Intent Flow** on the right of the epic. Show the consent text, then click **Opt in**.
> "Nothing is recorded until you opt in. Your activity stays in this site's Forge storage, and nothing leaves Atlassian. The app calls no outside model."

**3. Demo activity (0:55 to 1:20).** If the panel says there is not enough activity, click **Load demo activity** there. If your real page edits already give a weak result, use the **Load demo activity** button at the bottom of the panel.
> "A fresh install has no history, so the app can load demo activity. It is labeled as demo data wherever it appears."

**4. The result and why (1:20 to 2:20).** Show "Preparing to split this epic" with its confidence. Scroll through "Why I think this": the demo rows, your real page edit with its title, and the line with the number of child issues.
> "It thinks I am preparing to split this epic, and it shows why: edits to the linked plan, comments across the child issues, and updates to the epic. It also reads the current status of the child issues, so it can tell when work has stalled even though nothing is happening. Below 60% it would only show the closest match and suggest nothing."

**5. Apply (2:20 to 3:00).** Click **Apply** on the suggestion. Read the confirmation, confirm, then show the new child issues under the epic and the "Applied" label.
> "The suggestion is concrete: three child issues. The confirmation shows exactly what will change. After I confirm, they are created as me, with my permissions. Applying again does nothing."

**6. The Rovo agent (3:00 to 4:10).** Open Rovo chat, pick **Intent Flow**, and ask "What am I probably trying to do on <epic key>?" Then ask "Do you agree? Record your own assessment." Go back to the epic and click **Refresh** to show the **Rovo agent assessment** section with its reasoning.
> "The Rovo agent reads the same data, but it can also read what the comments say, which the rules only count. It gives its own view and records it. The app checks every piece of its evidence against real events before showing it. The agent cannot change Jira: if I ask it to apply something, it sends me to the panel."

Optionally ask the agent "Apply it for me" to show it refusing.

**7. Close (4:10 to 4:30).** Show the epic with both sections.
> "Intent Flow: it notices what you are trying to do, shows its evidence, and turns it into one confirmed step. Built entirely on Forge, with a Rovo agent as a second opinion."

## After recording

Upload it as a public YouTube video and check it plays while signed out.
