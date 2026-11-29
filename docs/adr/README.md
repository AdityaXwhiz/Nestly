# Architecture Decision Records (ADRs)

| ID | Title | BRD / HLD Decision | Status |
|---|---|---|---|
| [0001](0001-modular-monolith.md) | Modular Monolith Architecture | HLD Section 5, LLD Sections 1–2 | Accepted |
| [0002](0002-postgres-authoritative-exclusion-constraint.md) | PostgreSQL as Source of Truth with GiST Exclusion Constraint | BR-01, HLD Section 8, LLD Section 5 | Accepted |
| [0003](0003-redis-optional-coordination.md) | Redis as Optional Coordination and Cache-Aside Layer | HLD Sections 7–8, LLD Section 6 | Accepted |
| [0004](0004-transactional-outbox-at-least-once.md) | Transactional Outbox with At-Least-Once SQS Delivery | FR-013, HLD Section 10, LLD Section 8–9 | Accepted |
| [0005](0005-orchestrated-saga.md) | Orchestrated Saga in Orders Module | FR-012, BR-05, HLD Section 9, LLD Section 8 | Accepted |
| [0006](0006-pay-then-confirm-d3.md) | Pay-Then-Confirm Payment Flow | Open Decision D-3 | Accepted |
| [0007](0007-hold-duration-d2.md) | Configurable Hold Duration (10-Minute Default + Minimum Before Pay) | Open Decision D-2, BR-02 | Accepted |
| [0008](0008-exclusive-vs-capacity-resources-d4.md) | Dual Availability Model: Exclusive Ranges vs. Capacity Counters | Open Decision D-4, FR-004 | Accepted |
| [0009](0009-cancellation-policy-d1.md) | Configurable Tiered Cancellation Policy & Platform Fee Absorption | Open Decision D-1, BR-07 | Accepted |
| [0010](0010-payouts-deferred-d5.md) | Host/Provider Payouts Deferred Out of Current Scope | Open Decision D-5 | Accepted (Deferred) |
| [0011](0011-ecs-fargate-over-ec2.md) | ECS Fargate Over Self-Managed EC2 for AWS Target Deployment | HLD Section 3, LLD Section 13 | Accepted |
