---
title: Azure SRE Agent Demo
description: Low-cost 30-day Azure SRE Agent evaluation with ten incident scenarios and reusable dashboards
author: Azure SRE demo team
ms.date: 2026-10-14
ms.topic: overview
---

## Overview

This public evaluation project demonstrates Azure SRE Agent investigations,
telemetry correlation, alert response, Azure Monitor workbooks, and Live Reports
across ten controlled failure modes.

> [!WARNING]
> Azure SRE Agent costs about $292 per month in fixed always-on charges after the
> 30-day new-customer trial, before active usage. This deployment schedules
> deletion of the agent, demo, and guardrail resource groups on day 29. Verify the teardown
> workflow and delete the agent manually if the workflow is disabled or fails.

## Architecture

The project shares one serverless workload across every use case to keep Azure
resource costs low:

```text
Scenario script
    |
    v
Azure Functions Consumption --> Application Insights --> Log Analytics
    |                                  |                     |
    v                                  v                     v
Storage Queue                    Monitor alert         SRE Agent connector
                                                            |
                                                            v
                                            Live Reports and investigations
```

Cost controls include:

* $100 monthly Azure Cost Management budget
* 0.1 GB/day Log Analytics ingestion cap
* Four alert rules covering scenario, HTTP failure, Service Health, and Resource Health signals
* One external availability test running every five minutes
* One Function App on the Consumption plan
* Day-29 automatic deletion of the SRE Agent, demo workload, and guardrails
* Recommended 500-AAU active-flow allocation in SRE Agent settings

## Deploy

Prerequisites:

* Azure CLI and Bicep CLI
* Azure Functions Core Tools
* PowerShell 7
* Owner, or Contributor plus User Access Administrator, on the subscription

Authenticate Azure CLI:

```powershell
az login --scope https://management.core.windows.net//.default
```

Deploy the stack:

```powershell
./scripts/Deploy-Demo.ps1 `
  -SubscriptionId 26081847-0bf1-4c5a-84f5-f18dd3902200 `
  -AlertEmail <your-alert-email>
```

The script writes non-secret resource outputs to `deployment-output.json`,
grants the existing Agent scoped read access to the demo group, then publishes
the Python Function App. Native source connections require separate setup.

## Configure Agent context

Use the [illustrated configuration and skills guide](docs/sre-agent-configuration-and-skills.md)
for step-by-step native setup, screenshots, a complete example skill procedure,
read-only tool selection, enablement, validation, and troubleshooting.
The [web walkthrough](https://sredemo-be3wpifmuf.azurewebsites.net/api/sre-deep-dive#skills-guide)
links to the GitHub guide and displays the configuration screenshots.

The repository includes four [native SRE Agent skill templates](skills/):
[evidence triage](skills/sre-demo-evidence-triage/SKILL.md),
[queue assessment](skills/sre-demo-queue-assessment/SKILL.md),
[configuration comparison](skills/sre-demo-config-comparison/SKILL.md), and
[report validation](skills/sre-demo-report-validation/SKILL.md).
Follow the guide's [installation steps](docs/sre-agent-configuration-and-skills.md#repository-skill-templates)
to create and enable them in Azure SRE Agent. They are not VS Code skills, and
committing them does not install or synchronize native skills automatically.

For an existing deployment, run the scoped check without redeploying infrastructure:

```powershell
.\scripts\Configure-AgentContext.ps1 `
  -SubscriptionId 26081847-0bf1-4c5a-84f5-f18dd3902200
```

Use `-Apply -WhatIf` to preview missing assignments and `-Apply` to grant them.
The script resolves the Agent's operational user-assigned identity and checks
Reader, Monitoring Reader, Log Analytics Reader, Workbook Reader, and Storage
Blob Data Reader on `rg-sre-demo`. It does not grant Contributor, alter run mode,
authorize GitHub, configure native connectors, or reset the teardown schedule.
Inspect `ReadAccessReady` and `MissingRoles`; `NativeConnectionsVerified` remains
false until you independently verify the native setup and an actual Agent query.

In native setup, register `rg-sre-demo` with **Reader** access, connect
`appi-sredemo-be3wpifmuf` and `log-sredemo-be3wpifmuf` through the operational
managed identity, and connect this repository through approved GitHub OAuth.
Upload reviewed, non-secret documentation as knowledge. Keep **Review** mode.
Leave incidents disconnected unless an approved integration is required.

See [Configure this Agent](https://sredemo-be3wpifmuf.azurewebsites.net/api/sre-deep-dive#setup)
for resource names, connection steps, authorization troubleshooting, validation
KQL, a read-only Agent prompt, and Microsoft Learn references. A successful
connection card is not proof that the Agent can query the workload.

## Run and investigate

Generate all ten telemetry patterns:

```powershell
./scripts/Invoke-Scenario.ps1 -Scenario All
```

Open the deployed **Azure SRE Agent Demo Dashboard** workbook for a structured
view of reliability signals. See [Demonstration scenarios](docs/scenarios.md)
for expected diagnoses and investigation prompts.

Create reusable SRE-native dashboards with the prompts in
[Azure SRE Agent Live Reports](docs/live-reports.md).

## Public showcase portal

The no-login portal queries Log Analytics with the Function App managed identity
and refreshes every 60 seconds:

<https://sredemo-be3wpifmuf.azurewebsites.net/api/portal>

The public data endpoint supports 1, 4, 24, and 168-hour time ranges:

<https://sredemo-be3wpifmuf.azurewebsites.net/api/dashboard-data?hours=24>

Use the business cost planner to compare the 30-day evaluation with ongoing
post-trial pricing assumptions:

<https://sredemo-be3wpifmuf.azurewebsites.net/api/cost>

Use the live Azure component command center to review all top-level resources
across the demo, SRE Agent, and guardrail resource groups:

<https://sredemo-be3wpifmuf.azurewebsites.net/api/resources>

The component API queries Azure Resource Graph through the Function App
system-assigned managed identity. Its Reader access is limited to the three
evaluation resource groups, and responses expose inventory metadata only:

<https://sredemo-be3wpifmuf.azurewebsites.net/api/resources-data>

See the [Business Showcase Portal Guide](docs/portal-guide.md) for audience
paths, dashboard interpretation, all ten business scenarios, costing
assumptions, a presentation playbook, and troubleshooting.

Read the portal's [SRE Agent technical deep dive](https://sredemo-be3wpifmuf.azurewebsites.net/api/sre-deep-dive)
for architecture, evidence engineering, scenario investigations, Live Reports,
governance, cost controls, and linked Microsoft Learn guidance. Each business
risk scenario also includes Azure component roles, illustrative sample
dashboards, and investigation and report prompts.

Use the
[Partner Engagement and Azure Implementation Requirements](docs/partner-engagement-requirements.md)
as the mandatory baseline for partner-led customer interactions, technical
decisions, implementation evidence, security, cost governance, operational
handover, and acceptance.

See the [Operational Readiness Pack](docs/operational-readiness.md) for the
availability test, platform health alerts, HTTP failure alert, Function health
check, revised cost assumptions, validation, response, and teardown guidance.

The managed identity has Log Analytics Reader access only on the demo workspace.
The API caches query results for 60 seconds to limit query volume and cost.

## Local LLM assistant

The portal includes an opt-in [local AI assistant](https://sredemo-be3wpifmuf.azurewebsites.net/api/portal#local-assistant)
using a downloaded Ollama model such as `llama3.2:3b`. Your browser connects
directly to loopback Ollama; the Azure backend does not receive the prompts.
No Azure tools are attached, and live telemetry is not automatically shared.
See [local setup, privacy boundaries, and troubleshooting](docs/local-llm-assistant.md).
Existing native SRE Agent and hosting charges are unaffected.

## Ask the native SRE Agent through MCP

The portal also provides [Ask SRE Agent via MCP](https://sredemo-be3wpifmuf.azurewebsites.net/api/portal#native-sre-mcp).
A paired loopback-only bridge uses Microsoft's Azure MCP Server and your Azure
CLI sign-in to ask the existing `msdn-sre-agent` questions. Only native thread
creation and thread reads are exposed, with no approval or autonomous-operation
MCP tools. Native Agent charges still apply.

See [local MCP bridge setup and safeguards](docs/sre-agent-mcp.md).
The local bridge is not deployed to the public Function App, and native answers
are not automatically sent to Ollama.

## Cost boundary

The $100 limit applies only to this 30-day evaluation design. The minimum
500-AAU active-flow allocation represents up to $50 at the documented
$0.10-per-AAU rate. Keep the remaining Azure resource spend below $50, avoid
repeated model-assisted report refreshes, and delete the agent before its trial
ends.

Use **Settings > Agent consumption** to track AAUs. Use Azure Cost Management to
track resource charges and confirm the budget notifications.
