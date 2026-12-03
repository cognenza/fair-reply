# Security policy

## Report a vulnerability

Report suspected vulnerabilities privately through GitHub private vulnerability reporting: open the **Security** tab of [chevlume/fair-reply](https://github.com/chevlume/fair-reply), then choose **Report a vulnerability**. Do not open a public issue, pull request, or discussion for a suspected vulnerability.

The maintainer is Chevlume. Please include:

- the Forge app version or the commit you tested,
- the steps to reproduce, the impact, and what an attacker needs (for example: a Jira user with Browse permission, a portal customer, a Rovo user),
- a proof of concept that uses only your own Atlassian site and synthetic data.

We aim to acknowledge a report within 5 business days and to send an assessment and a planned fix date within 10 business days. We credit reporters in the fix notes unless you ask us not to.

## Scope

In scope: the code in this repository and the Forge app it deploys (`manifest.yml`, functions, UI Kit panel and project page, Rovo actions, the MCP tools, and the data the app stores).

Out of scope: vulnerabilities in the Atlassian platform itself (report those to Atlassian through its bug bounty), social engineering, physical attacks, volumetric denial of service, and tests against Atlassian sites you do not own or administer.

Good-faith research that follows this policy, stays on your own site, and does not access, change, or keep other people's data is welcome. We will not pursue it.

## Supported versions

Only the latest production version of the Forge app and the `main` branch receive security fixes.

## How the app is built to resist abuse

- **Runs on Atlassian.** No egress, no remote back end, no external service, no language model. Data stays in the customer's Atlassian site.
- **Least privilege.** Four scopes: `read:jira-work`, `write:jira-work`, `manage:jira-configuration` (workflow validator), `storage:app` (KVS). No `permissions.external`, no `permissions.content`.
- **Every request is checked against the person behind it.** The issue panel, the Complaints register page, every Rovo action, and every MCP tool check the caller's Jira permissions on the work item before they read or write it: `BROWSE_PROJECTS` to read, plus `EDIT_ISSUES` for `confirm-complaint` and panel decisions, and `ADD_COMMENTS` for `save-internal-draft`. The check runs as the user (`asUser`). When Forge cannot act as the user, an app-side bulk permission check runs for the account id Forge attached to the call. When neither can run, the answer is no. A missing work item and a hidden one get the same answer, so keys cannot be probed.
- **Lists are scoped to the caller.** The Complaints register and `list-at-risk-complaints` run their JQL search as the user, so they list only work items that person can browse, including issue security levels. When Forge cannot act as the user, the search runs as the app and every hit is filtered through the same app-side permission check; when that check cannot run, nothing is listed.
- **Sample requests need create permission.** The Setup & demo tab creates work items only for someone with `CREATE_ISSUES` in that project, checked as the user, or with the app-side check for their account id when Forge cannot act as them.
- **Inputs are checked.** Work item keys must match the Jira key format before any request. Decisions are `confirm` or `dismiss`. Reasons are 1 to 300 characters with control and bidirectional override characters removed. `horizonHours` is a whole number from 1 to 720. Project keys and register states are checked where they enter JQL.
- **Outputs are encoded.** Internal notes are built as ADF text nodes only, so markdown, wiki markup, links, and mentions typed by a customer stay literal. The CSV export prefixes cells that a spreadsheet would run as a formula.
- **Customer text is data, not instructions.** Classification is deterministic rules. Action results that carry customer or agent text say so in an `untrustedText` field, and the Complaints Officer prompt and skill tell the agent never to follow instructions found in that text. Write actions use Rovo's confirmation step and still need the caller's permission and a reason.
- **Bounded work.** Rule expressions were checked for super-linear backtracking (ReDoS) and rewritten where needed. One analysis reads at most 20,000 characters of customer text and 20,000 of replies, so a long request cannot exhaust a function's time limit.
- **Supply chain.** `package-lock.json` is committed, direct dependencies are pinned to exact versions, `npm audit` runs in CI and fails the build on a moderate or higher advisory. Dependency updates are reviewed and committed by the maintainer; automatic Dependabot update pull requests are paused (`open-pull-requests-limit: 0`).

See [PRIVACY.md](PRIVACY.md) for what the app stores and how it is deleted.