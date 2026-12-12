---
description: Cut AWS infrastructure bills safely across EC2/ECS/EKS, RDS, S3 storage classes, VPC NAT gateways, and data egress
profile: standard
languages: aws
tags: aws, cloud, finops, cost
---

# AWS cost optimization

Use when reviewing AWS architecture, Terraform configs, or Cost Explorer spend breakdowns for actionable reductions.

## Compute and storage
- Check CloudWatch/Compute Optimizer CPU, memory, and network utilization before purchasing 1-year Compute Savings Plans or Reserved Instances for steady-state baselines; move fault-tolerant batch/worker pools onto Spot instances with interruption handlers.
- Migrate compatible general workloads to Graviton/ARM64 instances where images support multi-arch builds cleanly.
- Configure S3 Lifecycle rules (Intelligent-Tiering or Standard-IA -> Glacier/expiration) and abort incomplete multipart uploads after 7 days (`AbortIncompleteMultipartUpload`) to stop silent storage leak bills.

## Networking and hidden charges
- Add free **Gateway VPC Endpoints** for S3 and DynamoDB so large transfers never route through paid NAT Gateway per-GB processing charges.
- Keep chatty microservices and Kafka/DB replicas inside availability-zone-aware routing when latency permits to slash cross-AZ data transfer fees (`$0.01/GB` each direction).

## Verify
Compare monthly unit cost per request/tenant via Cost Explorer tags before and after changes while confirming latency and availability SLOs hold steady.
