# Contract delta: Dashboard

Changes to [002 contracts/dashboard.md](../../002-verifiable-delivery/contracts/dashboard.md).

## Snapshot additions

```
featureReviews: [{ round, state, summary?, findings: [{ id, severity, text, locations, resolvedBy? }] }]
verification:   [{ requirementId, method, needs, gaps, gapDecisionId? }]
agents[]:       includes the featureReviewer agent with title "Feature - Reviewer[ (round N)]"
```

## Page

- **Verification gaps**: shown from planning on, undecided gaps first. Hidden when there are none.
- **Feature review**: the current round's state and findings, with their resolution.
