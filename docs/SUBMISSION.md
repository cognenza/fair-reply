# Fair Reply: Codegeist 2026 submission notes

Author: Chevlume. Licence: MIT (`LICENSE`). Rules read from the [Codegeist 2026 official rules](https://codegeist2026.devpost.com/rules) and the [overview](https://codegeist2026.devpost.com/).

## Where everything is

| What | Where |
| --- | --- |
| Demo video (2:58, public on YouTube) | https://youtu.be/7tXRRewuxpg |
| Installation link and testing instructions | In the Devpost submission (fields for judges). The link installs the current production version of the app. |
| Source | This repository. The committed `manifest.yml` keeps the placeholder app id `ari:cloud:ecosystem::app/11111111-1111-4111-8111-111111111111`; the deployed app has its own registered id. |
| Quick start | [README: Quick start for judges](../README.md#quick-start-for-judges-about-5-minutes) |
| Longer demo script | [DEMO.md](DEMO.md) |
| Security and privacy | [SECURITY.md](../SECURITY.md), [PRIVACY.md](../PRIVACY.md) |

## Category and bonus

- Category: **Apps for Specialized Industries**. The audience is customer-service teams that answer complaints under Spain's Ley 10/2025 (providers of basic services and large consumer-facing companies). The app turns that specialist clock and coverage reading into the work item the agent already uses.
- Bonus: the Devpost form takes one bonus. Fair Reply qualifies for two:
  - **Best Agents**: `rovo:agent` Complaints Officer with seven `action` modules, plus a reusable `rovo:skill` (`complaint-handling`) that lists the same actions as tools.
  - **Best app with Atlassian MCP**: `rovo:mcp` server "Fair Reply tools" exposing the same seven actions, combined with the open skill file [`skills/complaint-handling/SKILL.md`](../skills/complaint-handling/SKILL.md). On 3 December 2026 an external MCP client connected to the production app's endpoint (`https://mcp.atlassian.com/forge/<appId>`), listed the 7 tools, and ran read-only calls on a test site.
- Not entered: Teamwork Graph (no Teamwork Graph API) and Marketplace (not listed).

## Main technology requirement

A Forge app (manifest, Node.js 22 runtime) that integrates with Jira Service Management and Rovo: `jira:issuePanel` and `jira:projectPage` (UI Kit), `jira:entityProperty` (JQL index), `jira:workflowValidator`, product event triggers feeding a Forge queue consumer, a five-minute `scheduledTrigger`, Forge storage (issue property plus key-value store), `rovo:agent`, `action`, `rovo:skill` and `rovo:mcp`. Scopes: `read:jira-work`, `write:jira-work`, `manage:jira-configuration`, `storage:app`. No remote back end, no egress, no language model, no API tokens.

## Rules checklist

- New project, written for Codegeist 2026 inside the submission period; it does not reuse an earlier codebase. Public history starts on 13 November 2026.
- Original work of the entrant, MIT licensed. Open-source dependencies are listed in `package-lock.json` under their own licences.
- The video uses the app's own captures, synthetic requests, and music generated for it (no third-party track). No personal data.
- All submission materials are in English. The demo requests are in Spanish because the law and the customers are Spanish; captions and instructions are in English.

## Honest limits

- The rules detector generalises poorly to wording it has not seen. First blind scores: 11/40, 14/40 and 17/40 on three held-out sets, and 12/26 complaints found with 2/18 false alarms on the English set r7. Later 40/40 and 26/26 lines are regression scores after the rules were generalised by class, not blind results.
- Article 13.6 compares Spanish and English only. Articles 13.3 and 13.8 are not implemented. UK DISP timeframes are out of scope.
- The shortest Forge schedule is five minutes, so reminders for a 2-hour clock can arrive up to five minutes late.
- Decision support, not legal advice. A person confirms every result.
