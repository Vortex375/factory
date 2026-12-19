# Contract delta: Dashboard

Changes to [001 contracts/dashboard.md](../../001-agent-software-factory/contracts/dashboard.md). The endpoints and update rules are unchanged.

## Snapshot additions

```
requirements: [{ id, kind, text, status, packages: string[], latest?: { role, status, evidence?, reason?, at } }]
decisions:    [{ id, packageId?, state, question, options, choice?, reasoning?, waiveRequirements, allowOpenTasks, raisedAt, decidedAt? }]
openTasks:    [{ id, packageId, reason, decisionId }]
packages[]:   adds requirementIds
```

## Page

- **Requirements**: one row per requirement, with id, status badge, packages and the latest evidence or reason (expandable).
- **Decisions**: open requests at the top, with their age; decided ones below, with choice and reasoning.
- **Not verified**, **Open tasks**: short lists. They are shown only when not empty.
