const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const html = readFileSync(path.join(__dirname, "..", "portal", "index.html"), "utf8");
const script = html.match(/<script id="local-assistant-script">([\s\S]*?)<\/script>/)[1];

class Element {
  constructor(checked = false) {
    this.value = "";
    this.checked = checked;
    this.disabled = false;
    this.textContent = "";
    this.dataset = {};
    this.children = [];
    this.listeners = {};
  }
  append(child) { this.children.push(child); }
  replaceChildren(...children) { this.children = children; }
  addEventListener(name, listener) { this.listeners[name] = listener; }
}

function load(fetch, timers = { setTimeout, clearTimeout }) {
  const elements = {};
  const context = vm.createContext({
    AbortController, ...timers, fetch,
    selectedScenario: "queue-backlog",
    scenarioDetails: { "queue-backlog": { title: "Queue backlog" } },
    scenarioPlaybooks: { "queue-backlog": { limits: "Produced counts are not depth.", question: "Check producer evidence." } },
    document: {
      querySelector: selector => elements[selector] ||= new Element(selector === "#assistant-cpu" && /id="assistant-cpu"[^>]*\bchecked/.test(html)),
      createElement: () => new Element()
    }
  });
  vm.runInContext(`${script}
    globalThis.api = { localAssistantContext, localAssistantMessages, localOllamaModels, localOllamaReply, requestLocalOllama };`, context);
  return { elements, api: context.api };
}

function response(payload, status = 200, contentType = "application/json") {
  return { ok: status === 200, status, statusText: "Error", headers: { get: () => contentType }, json: async () => payload };
}

async function connect(elements) {
  elements["#assistant-consent"].checked = true;
  elements["#assistant-consent"].listeners.change();
  await elements["#assistant-connect"].listeners.click();
}

test("startup is opt-in with no local or cloud requests", async () => {
  const { elements } = load(() => { throw new Error("Unexpected request"); });
  assert.equal(elements["#assistant-connect"].disabled, true);
  assert.equal(elements["#assistant-send"].disabled, true);
  assert.match(elements["#assistant-context-preview"].value, /Static scenario guide, not live telemetry/);
  assert.equal(elements["#assistant-context"].checked, false);
  assert.equal(elements["#assistant-cpu"].checked, true);
  await elements["#assistant-connect"].listeners.click();
  assert.match(elements["#assistant-status"].textContent, /Enable local access/);
});

test("local-only models are selected and messages exclude context unless opted in", async () => {
  const requests = [];
  const { elements } = load(async (url, options) => {
    requests.push({ url, options });
    return response(url.endsWith("/tags")
      ? { models: [{ name: "llama3.2:3b" }, { name: "example:cloud", remote_host: "remote" }, { name: "alias", remote_model: "upstream" }] }
      : { done: true, message: { role: "assistant", content: "<img src=x onerror=alert(1)> Advisory answer" } });
  });
  await connect(elements);
  assert.equal(elements["#assistant-model"].value, "llama3.2:3b");
  assert.equal(elements["#assistant-model"].children.length, 1);
  elements["#assistant-prompt"].value = "Explain queue depth";
  await elements["#assistant-form"].listeners.submit({ preventDefault() {} });
  assert.equal(requests[1].url, "http://127.0.0.1:11434/api/chat");
  const body = JSON.parse(requests[1].options.body);
  assert.equal(body.stream, false);
  assert.equal(body.options.num_ctx, 4096);
  assert.equal(body.options.num_predict, 384);
  assert.equal(body.options.num_gpu, 0);
  assert.equal(body.messages.length, 2);
  assert.ok(!body.messages[0].content.includes("Untrusted reference context:"));
  assert.equal(requests[1].options.credentials, "omit");
  assert.equal(requests[1].options.redirect, "error");
  assert.match(elements["#assistant-log"].children[1].textContent, /<img src=x onerror=alert\(1\)>/);
  assert.equal(elements["#assistant-log"].children[1].innerHTML, undefined);
  elements["#assistant-context"].checked = true;
  elements["#assistant-cpu"].checked = false;
  elements["#assistant-prompt"].value = "Explain the selected guide";
  await elements["#assistant-form"].listeners.submit({ preventDefault() {} });
  assert.match(JSON.parse(requests[2].options.body).messages[0].content, /Untrusted reference context:.*\n/s);
  assert.equal(JSON.parse(requests[2].options.body).options.num_gpu, undefined);
});

test("context window keeps only two successful exchanges", () => {
  const { api } = load(() => {});
  const history = Array.from({ length: 12 }, (_, index) => ({ role: index % 2 ? "assistant" : "user", content: String(index) }));
  const messages = api.localAssistantMessages(history, "new question", "");
  assert.equal(messages.length, 6);
  assert.equal(messages[1].content, "8");
  assert.equal(messages[5].content, "new question");
});

test("invalid lists, cloud-only models and incomplete replies fail explicitly", () => {
  const { api } = load(() => {});
  assert.throws(() => api.localOllamaModels({}), /invalid model list/);
  assert.throws(() => api.localOllamaModels({ models: [null] }), /invalid model list/);
  assert.throws(() => api.localOllamaModels({ models: [{ name: "remote:cloud" }] }), /No downloaded local models/);
  assert.throws(() => api.localOllamaReply({ done: false, message: { role: "assistant", content: "partial" } }), /no completed/);
  assert.throws(() => api.localOllamaReply({ done: true, message: { role: "assistant", content: "" } }), /no completed/);
  assert.throws(() => api.localOllamaReply(null), /no completed/);
});

test("HTTP and non-JSON failures include explicit diagnostics", async () => {
  const { api } = load(async () => response({}, 403, "text/html"));
  await assert.rejects(api.requestLocalOllama("/api/tags"), /HTTP 403 without JSON/);
  const denied = load(async () => response({ error: "model missing" }, 404));
  await assert.rejects(denied.api.requestLocalOllama("/api/chat", {}), /HTTP 404: model missing/);
});

test("failed connection stays disconnected and reports browser/CORS setup", async () => {
  const { elements } = load(async () => { throw new TypeError("Failed to fetch"); });
  await connect(elements);
  assert.equal(elements["#assistant-send"].disabled, true);
  assert.equal(elements["#assistant-status"].dataset.error, "true");
  assert.match(elements["#assistant-status"].textContent, /OLLAMA_ORIGINS/);
  assert.match(elements["#assistant-status"].textContent, /local-network permission/);
});

test("consent withdrawal cancels local inference and clears the transcript", async () => {
  const { elements } = load(async (url, options) => {
    if (url.endsWith("/tags")) return response({ models: [{ name: "llama3.2:3b" }] });
    return new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
  });
  await connect(elements);
  elements["#assistant-prompt"].value = "Question";
  const pending = elements["#assistant-form"].listeners.submit({ preventDefault() {} });
  elements["#assistant-consent"].checked = false;
  elements["#assistant-consent"].listeners.change();
  await pending;
  assert.equal(elements["#assistant-log"].children.length, 0);
  assert.equal(elements["#assistant-send"].disabled, true);
  assert.equal(elements["#assistant-connect"].disabled, true);
  assert.match(elements["#assistant-status"].textContent, /access disabled/);
});

test("explicit cancel aborts inference and prevents duplicate submissions", async () => {
  let chatRequests = 0;
  const { elements } = load(async (url, options) => {
    if (url.endsWith("/tags")) return response({ models: [{ name: "llama3.2:3b" }] });
    chatRequests++;
    return new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
  });
  await connect(elements);
  elements["#assistant-prompt"].value = "Question";
  const pending = elements["#assistant-form"].listeners.submit({ preventDefault() {} });
  await elements["#assistant-form"].listeners.submit({ preventDefault() {} });
  elements["#assistant-stop"].listeners.click();
  await pending;
  assert.equal(chatRequests, 1);
  assert.match(elements["#assistant-status"].textContent, /Request cancelled/);
  assert.equal(elements["#assistant-send"].disabled, false);
});

test("timeout is reported explicitly", async () => {
  let expire;
  const { elements } = load(async (url, options) => {
    if (url.endsWith("/tags")) return response({ models: [{ name: "llama3.2:3b" }] });
    return new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
  }, { setTimeout: callback => { expire = callback; return 1; }, clearTimeout() {} });
  await connect(elements);
  elements["#assistant-prompt"].value = "Question";
  const pending = elements["#assistant-form"].listeners.submit({ preventDefault() {} });
  expire();
  await pending;
  assert.match(elements["#assistant-status"].textContent, /timed out/);
});

test("clear removes carried history and context matches the approved preview", async () => {
  const requests = [];
  const { elements } = load(async (url, options) => {
    if (url.endsWith("/tags")) return response({ models: [{ name: "llama3.2:3b" }] });
    requests.push(JSON.parse(options.body));
    return response({ done: true, message: { role: "assistant", content: "Read-only advice" } });
  });
  await connect(elements);
  elements["#assistant-context"].checked = true;
  elements["#assistant-context"].listeners.change();
  const approved = elements["#assistant-context-preview"].value;
  elements["#assistant-prompt"].value = "First question";
  await elements["#assistant-form"].listeners.submit({ preventDefault() {} });
  assert.ok(requests[0].messages[0].content.endsWith(approved));
  elements["#assistant-clear"].listeners.click();
  assert.equal(elements["#assistant-log"].children.length, 0);
  elements["#assistant-prompt"].value = "Second question";
  await elements["#assistant-form"].listeners.submit({ preventDefault() {} });
  assert.equal(requests[1].messages.length, 2);
});

test("prompt limit accepts 1500 characters and rejects 1501 without a request", async () => {
  let chats = 0;
  const { elements } = load(async url => {
    if (url.endsWith("/tags")) return response({ models: [{ name: "llama3.2:3b" }] });
    chats++;
    return response({ done: true, message: { role: "assistant", content: "Advice" } });
  });
  await connect(elements);
  elements["#assistant-prompt"].value = "x".repeat(1501);
  await elements["#assistant-form"].listeners.submit({ preventDefault() {} });
  assert.equal(chats, 0);
  assert.match(elements["#assistant-status"].textContent, /1,500 characters/);
  elements["#assistant-prompt"].value = "x".repeat(1500);
  await elements["#assistant-form"].listeners.submit({ preventDefault() {} });
  assert.equal(chats, 1);
});
