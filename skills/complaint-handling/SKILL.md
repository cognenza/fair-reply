---
name: complaint-handling
description: Read complaint status, sentence signals, reply coverage, and drafts, then ask a person to confirm or dismiss before any case change.
allowed-tools: get-complaint-status list-at-risk-complaints check-reply-coverage draft-acknowledgement save-internal-draft second-opinion confirm-complaint
---

# Complaint handling

Use these tools on a Jira Service Management request. Repeat what a tool returns. Do not invent a quote or a legal conclusion.

1. Call second-opinion with the issue key. It returns numbered sentences, a rule signal for each sentence, and the current decision. It does not change the case.
2. Propose the sentence you would cite and say why. Ask the person to confirm that sentence before you treat the request as a complaint or as not a complaint.
3. Call confirm-complaint only after the person states confirm or dismiss and gives a reason. An empty reason is an error and writes nothing. Confirm keeps the clock start. Dismiss clears the deadline.
4. get-complaint-status, list-at-risk-complaints, and check-reply-coverage only read. list-at-risk-complaints reads the same index as the Complaints register. Report atRisk and overdue as two separate lists, repeat each item as returned, and never add a work item it did not return. If both lists are empty, say so and repeat message.
5. draft-acknowledgement returns text only. save-internal-draft files an internal note and never sends a customer reply.
