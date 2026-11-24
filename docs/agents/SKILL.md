# Fair Reply tools for another agent

`rovo:skill` and `rovo:mcp` are Preview modules.

- Skill key: `complaint-handling`
- Skill file: `skills/complaint-handling/SKILL.md`
- MCP key: `fair-reply-mcp`
- MCP name: `Fair Reply tools` (16 characters, limit 30)
- Endpoint pattern documented by Atlassian: `https://mcp.atlassian.com/forge/<appId>`
- That endpoint stays disabled until a site admin enables the tools. This app does not call it.

The skill and the MCP server expose the same actions. Each name is an `action` key in `manifest.yml`.

| Tool | Verb | Writes the case |
| --- | --- | --- |
| get-complaint-status | GET | no |
| list-at-risk-complaints | GET | no |
| check-reply-coverage | GET | no |
| draft-acknowledgement | GET | no |
| save-internal-draft | TRIGGER | internal note only |
| second-opinion | GET | no |
| confirm-complaint | UPDATE | yes, after a reason |

`list-at-risk-complaints` takes an optional `horizonHours` (default 48). It reads the same index as the Complaints register and returns only register rows: `atRisk` for a deadline from now to the end of the window, `overdue` for a deadline already passed, `laterCount` and `nextLater` for what is due after the window. Each row has `key`, `summary`, `clockClass`, `deadlineAt`, `deadlineMadrid`, `timeLeft`, and `hoursLeft`. `message` says so when nothing is indexed. Rovo's project context limits the list to that project. Without it the list covers every service project.

`second-opinion` takes `issueKey`. It returns the request's numbered sentences, the rule signal on each sentence, and the current decision. Propose the sentence and ask the person to confirm it. Do not change the case from this tool.

`confirm-complaint` takes `issueKey`, `decision` (`confirm` or `dismiss`), and `reason`. The reason is required. An empty reason returns an error and writes nothing. Confirm does not restart the clock. Dismiss clears the deadline.

`save-internal-draft` posts an internal note. It does not send a customer reply.

No new OAuth scope is required for the skill or the MCP module. The actions use the scopes the app already has.
