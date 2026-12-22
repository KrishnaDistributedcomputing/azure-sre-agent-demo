---
title: Use a local LLM from the hosted showcase portal
description: Connect the browser directly to a loopback-only Ollama model without sending prompts through Azure
ms.date: 2026-10-14
ms.topic: how-to
---

## Architecture and boundaries

Open the [portal assistant](https://sredemo-be3wpifmuf.azurewebsites.net/api/portal#local-assistant)
in a desktop browser on the computer running Ollama.

```text
Azure Function App --> serves portal HTML to your browser
Your browser      --> http://127.0.0.1:11434/api/tags
Your browser      --> http://127.0.0.1:11434/api/chat --> local model
```

The Azure backend does not proxy prompts or call your computer's localhost.
Each visitor needs their own model runtime. The assistant has no Azure tools,
does not execute commands, and does not replace or reconfigure native SRE Agent.
Answers are advisory and require evidence-based human review.

For answers from the actual native Agent, use the separate
[SRE Agent MCP integration](sre-agent-mcp.md). It requires its own Azure consent
and local pairing. Native answers are not automatically passed to Ollama.

## Windows setup

Install [Ollama](https://ollama.com/download/windows). Downloading
`llama3.2:3b` requires approximately 2 GB for model weights, plus the runtime,
and sufficient RAM and disk space. Initial installation and model downloads
use the internet; inference uses the local model.

Before starting Ollama, configure its environment:

```powershell
$env:OLLAMA_HOST = '127.0.0.1:11434'
$env:OLLAMA_ORIGINS = 'https://sredemo-be3wpifmuf.azurewebsites.net'
$env:OLLAMA_NO_CLOUD = '1'
ollama serve
```

In another terminal:

```powershell
ollama pull llama3.2:3b
ollama list
```

For subsequent Windows app launches, set the same values in your user
environment variables and fully quit/restart Ollama. Do not overwrite an
existing configuration without reviewing its other consumers. Never use
`OLLAMA_ORIGINS=*`, bind to `0.0.0.0`, or expose the unauthenticated Ollama API
through a public tunnel. CORS is not authentication for local processes.

## Connect and ask

1. Open the portal's **Local AI assistant** section.
2. Read the local-access consent and enable it.
3. Select **Connect to local Ollama**. Allow local-network access if prompted.
4. Choose a downloaded local model. Cloud models are excluded.
5. Optionally select a scenario, update the context preview, and enable
   **Include the previewed scenario's static guide**. The next question sends
   exactly that preview; update it again when you want to share another scenario.
6. Enter a question and select **Ask local model**.
7. Use **Cancel request** to abort a slow request or **Clear conversation**
   to discard page-memory conversation history.

Example: `Why does the queue scenario's produced count not prove backlog depth?`

No local requests run until an explicit connection or question. Live telemetry,
logs, resource inventory, credentials, and API keys are not automatically
included. Scenario context is static guidance, not measured health. Only two
successful exchanges are carried forward. The transcript is not saved in
browser storage; model output is rendered as text, not HTML or executable code.
Ollama receives the questions you send, and clearing the browser cannot recall
already transmitted data. Do not paste sensitive information.

CPU-only compatibility mode is enabled by default and sets `num_gpu: 0` only
for this page's chat requests. It avoids GPU-driver dependencies without changing
other Ollama clients. Uncheck it to let Ollama select acceleration if your GPU
works reliably. The initial GPU-backed test on this computer loaded the model
but its runner exited during generation; a bounded CPU-only test completed.
This is an explicit execution choice, not a silent fallback after an error.
The model is kept loaded for five minutes after a chat request, then can unload
while the Ollama server remains available for the next request.

## Troubleshoot

* If connection fails, confirm Ollama is running on port 11434 and the model
  appears in `ollama list`.
* If the browser blocks access, review site permissions for local-network
  access. Browser versions and organization policy differ; do not disable
  browser security to bypass a block.
* If Ollama returns forbidden, verify the exact HTTPS portal origin in
  `OLLAMA_ORIGINS` and restart Ollama. A shell request without an Origin header
  is not proof that browser CORS works.
* If the model is missing or a response times out, verify model installation,
  memory availability, and a short prompt. First inference may load model
  weights and take longer.
* If the runner stops with HTTP 500, retain CPU-only compatibility mode and
  check local memory availability and Ollama logs. Model answers can still be
  inaccurate even when inference completes successfully.
* Removing consent aborts the in-flight request, disconnects, and clears the
  transcript. Ollama might take a moment to stop generation.

## Validation on this computer

* All 28 frontend tests passed, including consent, exact prompt limits, context
  opt-in, cancellation, timeouts, cloud-model exclusion, and existing dashboards.
* Ollama 0.40.4 accepted the exact hosted portal origin and rejected an
  unapproved origin with HTTP 403. It listened only on `127.0.0.1:11434`, with
  cloud features disabled.
* The published page completed real `llama3.2:3b` requests in CPU-only mode.
  Ollama reported a 4,096-token context and approximately 2.6 GB loaded memory.
* A browser request included exactly the approved queue-guide preview. Its
  answer distinguished messages enqueued by one invocation from measured depth.
* An earlier answer without that guide incorrectly confused produced messages
  with processed messages. Context improved this example, but does not guarantee
  correctness. Always review model output against the guide and actual evidence.

Local inference has no Azure model-token charge, but uses your hardware and
electricity. Existing Function App, monitoring, and native SRE Agent charges
continue. This integration does not establish a $50/month Azure spending cap.

See [Ollama configuration](https://docs.ollama.com/faq) and
[chat API](https://docs.ollama.com/api/chat).
