# ADR 0011: ECS Fargate Over Self-Managed EC2 for AWS Target Deployment

- **Status:** Accepted (IaC Validated, Not Applied)
- **Date:** 2026-11-27
- **References:** HLD Sections 3–4; LLD Section 13; `infrastructure/aws/`

## Context
HLD Section 3 & LLD Section 13 mention EC2 or ECS Fargate behind an ALB inside private app subnets. Managing EC2 instances directly adds OS patching, AMI rotation, SSH/SSM bastion hardening, and systemd supervisor boilerplate compared to containerized tasks—whereas all Nestly workloads already run as immutable Docker images (`server/Dockerfile` for `api`, `worker-scheduler`, `worker-consumer`, `init`).

## Decision
Target **AWS ECS Fargate** in the Terraform blueprint (`infrastructure/aws/modules/compute`) paired with CloudFront -> S3 static client hosting (no client NGINX container in AWS) and CloudFront -> ALB (`X-Origin-Verify` secret header) -> private Fargate API tasks, with queue-depth autoscaling on `worker-consumer`. Keep AWS IaC **validated, Checkov-scanned, `tflint`-checked, mock-tested, and offline-planned only** per the project free-only rule.

## Consequences
- **Positive:** Zero host OS maintenance, per-task IAM least-privilege roles, exact parity with `docker-compose.prod.yml` container roles (`api`, `worker-scheduler`, `worker-consumer`, one-off `init` running `INIT_TARGET=aws`), and independent worker scaling on SQS depth.
- **Negative / Risk:** Fargate vCPU/memory cost at high constant load exceeds reserved EC2, and CloudWatch/NAT traffic requires VPC endpoints (`S3` gateway + `SQS`, `Secrets Manager`, `ECR`, `Logs` interface endpoints) to control NAT egress cost.

## Evidence
- Implemented in `infrastructure/aws/modules/compute/`, `network/`, `edge/`, `storage_cdn/`, `data/`, `messaging/`, `observability/`, and verified via `infrastructure/aws/scripts/validate.sh`.
- **Important:** IaC is **validated only, never deployed** to a live AWS account.
