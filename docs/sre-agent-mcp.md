---
title: Ask Azure SRE Agent from the portal through MCP
description: Pair a loopback-only Azure MCP client bridge with the hosted portal using your Azure CLI identity
ms.date: 2026-10-14
ms.topic: how-to
---

## Architecture

Azure SRE Agent already supports access through
[Microsoft's Azure MCP Server](https://learn.microsoft.com/en-us/azure/sre-agent/mcp-server).
The portal uses that supported integration, not a replacement SRE Agent or an
undocumented direct API adapter.

```mermaid
flowchart LR
    Portal["Hosted portal in your browser"]
    Bridge["127.0.0.1:11435<br/>Paired local question bridge"]
    MCP["Azure MCP Server 3.0.0<br/>Local stdio transport"]
    Identity["Your Azure CLI sign-in"]
    Agent["Existing msdn-sre-agent<br/>Microsoft.App/agents"]
    Portal -->|"Explicit question + local pairing secret"| Bridge
    Bridge -->|"MCP: create thread / get thread"| MCP
    Identity -->|"AzureCliCredential"| MCP
    MCP -->|"Microsoft Entra authenticated requests"| Agent
    Agent -->|"Conversation messages"| MCP
    MCP -->|"Completed final answer only"| Bridge
    Bridge -->|"Plain text + native thread link"| Portal
```

The public Function App serves HTML only for this integration. It does not hold
Azure credentials or proxy questions. The local bridge and its Node dependencies
are excluded from Function App publication.

This is separate from the Ollama assistant. Questions submitted here go to
Azure SRE Agent, may access its configured Azure evidence, and incur existing
native Agent usage charges. Answers are not automatically sent to Ollama.

## Prerequisites

* Use Node.js 22 or later and Azure CLI on the computer running your browser.
* Use the existing `msdn-sre-agent` in `rg-sre-agent`, subscription
  `26081847-0bf1-4c5a-84f5-f18dd3902200`.
* Sign in with an identity that can discover the Agent and access its data plane.
  Microsoft documents Reader for ARM discovery and SRE Agent Administrator for
  data-plane thread operations. The latter is broader than question-only access.
* Preserve the native Agent's intended identity scope and approval settings.
  During setup, this Agent reported `review` mode and `Low` access.
  The bridge does not change those settings or grant roles.

## Install and start

From the solution directory:

```powershell
az login --tenant 5262c2ed-0cc7-49ec-9126-a854482a9069
npm ci --prefix mcp-bridge
npm start --prefix mcp-bridge
```

The bridge starts the pinned official Azure MCP Server as a child process.
It pins authentication to `AzureCliCredential`; interactive fallback is not
enabled. Sign in before starting it.

The HTTP listener binds only to `127.0.0.1:11435`. A random pairing secret is
written to your local user profile:

```text
%LOCALAPPDATA%\SreDemoMcpBridge\pairing-token.txt
```

Copy that secret locally into the portal. Do not paste it into chat, commit it,
or substitute an Azure access token. It is regenerated at each bridge startup.
Keep the containing user-profile folder private, especially on shared computers.
No secret is printed in the bridge startup log.

Use Ctrl+C in the bridge terminal to stop it. Restarting it requires pairing
again. The listener must not be exposed through a public tunnel or rebound to
`0.0.0.0`.

The assistant-started background instance can survive this chat session, but
Windows startup is not configured. After a reboot, start the bridge again with
the command above and copy its newly generated pairing secret.

## Pair and ask

1. Open [Ask Azure SRE Agent through MCP](https://sredemo-be3wpifmuf.azurewebsites.net/api/portal#native-sre-mcp).
2. Enable the separate Azure MCP consent.
3. Enter the local bridge pairing secret and select **Connect to SRE MCP bridge**.
   Allow the site's local-network permission if requested.
4. Optionally select a scenario, enable context sharing, and inspect the
   preview. Update the preview before sharing a different scenario.
5. Enter a question and select **Ask SRE Agent via MCP**.
6. Read the completed native answer and use **Open this native Agent thread**
   for follow-up or to inspect native evidence.

Example:

```text
Using read-only evidence, explain how you would investigate this scenario.
Distinguish synthetic demonstration labels from measured Azure health.
Do not change resources or approve any actions.
```

The question and optional preview are submitted only after your explicit action.
Local Ollama history, logs, and credentials are not automatically copied into
the native question. Pairing secrets and results remain in page memory, not
browser storage. Removing consent clears the local secret and result.

## Tool and execution boundaries

Only these two official MCP tools are loaded:

* `sreagent_threads_create` creates a thread and posts the question.
* `sreagent_threads_get` reads that same thread until a completed final answer
  is available.

User, reasoning, tool, and incomplete messages are not presented as final
answers. Native text is not rendered as HTML or executed.

The browser cannot supply a tool name, subscription, Agent, shell command, or
arbitrary endpoint. The bridge fixes the target and rejects extra request fields.
Only the exact portal origin is accepted; every non-preflight request also
requires the local pairing secret. The loopback Host header is checked to reject
DNS-rebinding requests.

No approval, `investigate`, `investigate_yolo`, remediation, task, skill, or
connector-management MCP tool is exposed. Each question is prefixed with
read-only investigation instructions. These instructions are not a substitute
for native permissions and approval gates: thread creation itself writes
conversation state, and this bridge does not turn the underlying Agent identity
into a platform-enforced read-only role. Review required actions in the native
Agent; the bridge never auto-approves them.

## Limits, costs, and cancellation

* Questions are limited to 1,500 characters; optional reference context to 6,000.
* HTTP request bodies are limited to 16,000 bytes, including JSON encoding.
* Only one question is pending at a time.
* Every question creates a new Azure thread. Creation is never retried by the
  bridge; polling uses only reads of that thread.
* The bridge stops waiting after three minutes. Stopping in the browser aborts
  local waiting, not a guaranteed cancellation of native execution.
* Native work and charges may continue after cancellation, a network failure,
  or a timeout. Open the native Agent before retrying.
* Clearing a local result does not delete the Azure conversation.

No new Azure resources are created by this integration. This does not waive
native SRE Agent baseline or activity charges, or enforce a $50 monthly cap.
There is no automatic fallback to Ollama if native authentication or inference
fails; the actual error is shown.

## Troubleshoot

* If pairing fails, use the current local secret. Restarting the bridge rotates
  it. Toggle Azure consent off and on to enter a replacement secret.
* If authentication times out, verify `az login` in a local terminal, then
  restart the bridge. A locally cached account listing alone does not prove
  that token acquisition works.
* If Azure denies access, review the documented Agent roles and scope with an
  administrator. The bridge does not add permissions.
* If the browser cannot reach the bridge, check the listener, local-network
  permission, and organization policy. Do not bypass browser security.
* If there is no final answer before the deadline, use the returned thread
  link when available, or open the native Agent. Do not assume no thread was
  created or that billing stopped.

## Validation

The official MCP schema and native thread response were checked against Azure
MCP Server 3.0.0. A native question created a real Azure conversation; subsequent
thread reads returned both intermediate and final messages. Only the completed
final answer is eligible for portal display.

All 43 portal and bridge tests passed. An authenticated request through the
running loopback HTTP bridge also created a native question, polled the same
thread, and returned its completed SRE Agent answer. The pairing file's ACL
was checked on this computer and had no broad user/application access grants.

Run the local tests without Azure credentials:

```powershell
node --test tests\mcp-bridge.test.cjs tests\native-mcp-portal.test.cjs
```

CI runs these tests along with the existing portal tests. Dependencies for the
real MCP runtime are needed only when starting the bridge, not for mocked tests.
