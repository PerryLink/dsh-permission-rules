# Upstream seams requested by dsh-permission-rules

This file records the DeepSeek Harness extension points the plugin would use
if the host exposed them. The plugin already degrades on its own where it can
(self-protection, fail-closed remote hosts, the JSONL ledger); these are the
parts that cannot be made into a guarantee from a normal plugin.

The requests are written for DSH `0.3.x`; none is required for the current
release to run.

## 1. A supported third-party audit/event sink

**Problem.** `appendPluginRecord()` is the only way to write a marked
audit row on 0.3.x, but its contract says it is for packages under
`packages/experimental/` and that external plugins must not call it. The
`Session.append` surface that accepted `{ ignorable: true }` no longer
accepts it on the 0.3.x line. A plugin therefore has no supported way to
write an ignorable, forward-compatible audit event.

**Current workaround.** The plugin uses the experimental appender when the
host exposes it, falls back to marker detection on older hosts, and offers
`auditLedgerPath` as an independent JSONL ledger.

**Request.** Publish one of:

- a stable `appendIgnorableEvent()` / `appendPluginRecord()` API with a
  documented namespace and compatibility policy; or
- a Host service that accepts plugin-scoped, schema-versioned audit rows and
  owns their durable encoding.

**Acceptance.** A third-party package outside the DSH repository can write
an ignorable row on a supported release, survive resume/fork, and keep the
row opaque to model-visible history.

## 2. Per-execution network identity

**Problem.** The plugin injects proxy environment variables into the host
process, so every spawned child sees the same `HTTP_PROXY`. A connection
carries no session/tool-call identity except `tools/guard` attribution by
"newest in-flight shell", which becomes ambiguous with concurrent agents or
background jobs. The plugin intersects all candidate sessions for a target
to fail safe, which is correct but cannot express per-agent network policy.

**Current workaround.** A single process-wide proxy; per-session mode and
agent candidates are applied when attribution is unambiguous; concurrent
sessions get the intersection, and `ask` is refused because there is no
single agent to attach the approval to.

**Request.** A scoped spawn hook (or an extension of `ctx.shellEnv`) that can
add a sanitized, per-execution network route or proxy credential without
mutating `process.env`. A per-execution route token would let the local proxy
map a connection to a session *before* adjudication.

**Acceptance.** Two concurrent sessions can have different network rules
without relying on timing, and `ctx.approval.request()` observes the right
agent/call id.

## 3. Host egress policy hook

**Problem.** DSH's launch-time HTTP proxy selects one process-wide transport
for `fetch`; it is routing, not a policy gate. The plugin cannot intercept
LLM/web-search/HTTP-MCP calls or present per-request approval decisions
without replacing the global dispatcher, which would conflict with the
launcher's policy.

**Request.** A per-request egress decision hook (or a policy-aware dispatcher
factory) with the same lifecycle guarantees as the existing launch proxy:
resolve the request's destination once, ask a named policy provider, and
preserve DNS-pinning semantics.

**Acceptance.** A plugin can allow/deny/ask one host-level request, including
models, web search and HTTP MCP, and the launcher's proxy still composes
under it.

## 4. Tool capability metadata from MCP and third-party tools

**Problem.** Rules can match tool names, but MCP `readOnlyHint` /
`destructiveHint` annotations and similar metadata are not carried into the
tool definition. A permission policy must guess from names and schemas.

**Current workaround.** The plugin exposes
`ctx.permissionRulesRuntime.describeTool(name, descriptor)` for its own
semantic effects and extra argument keys; built-in tools carry descriptors;
unclassified MCP tools carry the explicit `unknown` effect.

**Request.** Preserve MCP annotations and an optional tool-authored effect
descriptor on registered tool definitions, exposed to policy layers. The
absence of metadata should remain explicit (`unknown`), not treated as safe.

**Acceptance.** A rule can block destructive MCP tools without matching
their display names, and a third-party plugin can declare its tool's effects
once.

## 5. Third-party permission preset / policy contribution

**Problem.** `permission-presets` supports a fixed `auto` integration and
otherwise only deployment-configured sandbox/approval pairs. A deterministic
policy layer cannot appear as a selectable bundle or provide exemptions to
the native Auto Review.

**Request.**

- a contribution API for named presets (the contributor owns enforcement);
- a deterministic-policy provider hook so Auto Review can skip a model call
  for a call a local rule already allows or denies, without bypassing the
  rule;
- a way for an external policy package to state its supported knobs.

**Acceptance.** `/permission` can select a bundle that is known to be backed
by a deterministic policy, and Auto Review can consume its decisions without
spending a reviewer call.

## 6. Network and execution-host enforcement in the sandbox boundary

**Problem.** Execution hosts, PTC workers and external subagents are outside
this host's proxy. A shell command dispatched to a remote host, a direct
`run_code` effect, or an out-of-process child can reach the network without
this plugin. The plugin refuses remote shell and warns in `/rules doctor`,
but a policy layer cannot impose its rules on those target hosts.

**Request.**

- network policy as a first-class part of the sandbox / execution-host
  contract, with an explicit "unmanaged" state rather than implicit full
  access;
- a PTC host API that tells a policy layer which effects a program can
  perform (or an explicit "opaque" marker);
- a way to report back from a remote execution host whether the policy
  travelled with the call.

**Acceptance.** A deployment can choose fail-closed for remote/PTC/opaque
effects, and a tool result can explain which enforcement layer actually
applied.

## 7. Data-flow and taint provenance

**Problem.** A permission rule sees one call's arguments, not where those
arguments came from. The plugin can forbid `read` of a secret or an egress
destination, but it cannot tell that an allowed `write`/network argument was
derived from a secret read earlier in the turn. It also cannot inspect the
body of an outbound request at the proxy (the proxy is a CONNECT/HTTP routing
layer; encryption and streaming put the payload outside a destination-based
decision).

**Current workaround.** Network block records redact URL credentials, bearer
tokens, common `key=value` secrets, and provider token shapes. Rules can
combine path, effect, agent, profile, and network dimensions, and a strict
deployment can deny `run_code`/egress. This is policy by destination and
capability, not content taint.

**Request.**

- optional provenance tags on tool results (for example "contains secret read
  from path X") that later calls and the network decision hook can consume;
- a content-aware egress hook at the point where a request body is available,
  with a stable way to ask a policy provider without replacing the global
  dispatcher;
- a host-level redaction result channel so a policy layer can mask content
  before it reaches the model without mutating tool contracts.

**Acceptance.** A deployment can express "content derived from these secret
files may not leave through any web, shell, PTC, or MCP channel" as one policy,
and a blocked decision explains the provenance rather than only the target.
