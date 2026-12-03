# Privacy and data handling

Fair Reply runs entirely on Atlassian Forge inside the customer's own Atlassian site. It has no egress, no remote back end, no analytics, and no language model. The developer receives no customer data.

The organisation that owns the Jira site decides why and how its service requests are processed. Fair Reply processes that data only inside the site, to show a complaint clock and reply coverage to the people who already work on the request.

## What is stored

| Where | What | Personal data | Retention and deletion |
| --- | --- | --- | --- |
| Jira issue property `fairreply.case`, on each analysed work item | Classification, the cited customer sentence (`quote`), extracted customer points, the reply sentence that covered each point, the public comments already analysed (used to notice new replies and for the same-language and redress-route reminders), the confirm or dismiss decision with its reason and time, deadlines | Can contain whatever a customer or agent wrote in those sentences | Lives with the work item. Jira deletes it when the work item is deleted. It stays after the app is uninstalled until a site admin deletes it (see below) |
| Forge KVS (Atlassian-hosted storage for this installation) | A copy of the case **without** the public comment bodies, a reminder marker per work item, and an index of work item keys | The quote, points, and reason can contain personal data | Deleted when the work item is deleted (`avi:jira:deleted:issue` trigger). Expires on its own 365 days after the last save. After uninstall, Atlassian soft-deletes app storage and keeps it for a limited retention period before it is destroyed (see Atlassian's [data lifecycle for Forge-hosted storage](https://developer.atlassian.com/platform/forge/storage-reference/hosted-storage-data-lifecycle/)) |
| Jira internal comments | Reminder notes and acknowledgement drafts filed on request, which repeat the open points | Can contain personal data from the points | Ordinary Jira comments. They follow the site's own comment and retention rules |
| Forge logs | Stage names, work item keys and ids, HTTP status codes, and error messages | No customer text, no names, no account ids | Atlassian's Forge log retention |

Fair Reply does not store who confirmed or dismissed a case, and it does not store account ids, email addresses, or names.

## Data minimisation

- The rules read the request text in memory and keep only the sentences they cite.
- The KVS copy leaves out comment bodies. They stay only in the issue property, which shares the work item's lifetime and audience.
- Analysis reads at most 20,000 characters of customer text and 20,000 of replies per run.
- Logs carry identifiers and outcomes, never request text.

## Access

Only people who can browse the work item in Jira can see its case through the panel, the Complaints register, Rovo, or MCP. Changing a decision needs edit permission. Filing a draft note needs comment permission. See [SECURITY.md](SECURITY.md).

## Requests from data subjects

The site's organisation handles access, correction, and deletion requests with Jira's own tools:

- Deleting the work item deletes `fairreply.case` and, through the deletion trigger, the KVS copy.
- To remove only Fair Reply's data from a work item, a person with edit permission can call `DELETE /rest/api/3/issue/{issueIdOrKey}/properties/fairreply.case`. The KVS copy expires within 365 days, or at once when the work item is deleted.
- To remove the property from every work item, a site admin can search `fairReplyIsComplaint = "true" OR fairReplyIsComplaint = "false"` while the app is still installed (the search alias comes from the app) and delete the property on each result with the call above.

## Transfers

Fair Reply sends nothing outside the Atlassian site. Where data is hosted follows the customer's Atlassian Cloud arrangements.

## Contact

Privacy questions and security reports: GitHub private vulnerability reporting on [cognenza/fair-reply](https://github.com/cognenza/fair-reply) (Security tab). Maintainer: Chevlume.