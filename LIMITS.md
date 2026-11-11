# Product limits

These limits describe the current source behavior. They are not platform or release qualification evidence. This file does not itself establish qualification for a Claude Code version or native capability baseline.

| Area | Current limit |
| --- | --- |
| Managed policy | Claude Code retains native and managed permission processing in every mode, including auto mode, and decides whether to admit `SubagentHandback`. The mod does not override native denial or managed permission ceilings. After native `ask`, the WebFetch replacement may request scoped one-time approval for the exact checked action; that approval does not persist as a permission grant. |
| Safe mode | No separate safe-mode behavior is implemented or qualified by this mod. Claude Code's native controls remain authoritative. |
| Takeover | There is no global conversation or inference takeover mode. The mod handles supported plugin hooks in process; Claude Code retains orchestration, native agent dispatch, tool execution, permission ceilings, and conversation storage. Native Claude routes remain native. WebSearch and WebFetch have explicit hook-based integrations with native Claude fallback stages described below. |
| VS Code panel | No VS Code panel is provided or qualified. |
| Claude cloud | Claude cloud-specific workflows are not provided or qualified. Directly configured Anthropic Messages endpoints are a separate provider route. |
| Early-access APIs | No early-access API is claimed. Claude Code version changes require qualification against the public plugin hook surface used by the mod. |

## Hook and inference boundaries

"Hook-only" describes the plugin integration, not the absence of local HTTP routes. The session helper currently exposes authenticated local `POST /step` and `POST /status` routes over a private Unix socket or Windows named pipe. API-STD09 remains open: its route inventory, OpenAPI 3.1 contract, normalized status and step paths, problem responses, and stream error semantics have not all been delivered and accepted.

The mod can route visible `turn.step` requests and auxiliary model events exposed by Claude Code's plugin hooks. Internal inference with no public callback remains native and cannot be redirected or reported as routed. In particular, Claude Code's auto-mode classifier remains native. The local helper API and hook-based tool integrations do not provide provider-family parity for every internal Claude Code operation.

WebSearch tries the selected provider's search when supported, then configured search services by priority, then Claude Code's native WebSearch with the current session's Anthropic account. That native fallback applies to search only, not ordinary inference. WebFetch tries supported provider-hosted fetch, configured fetch services by priority, then Claude Code's native WebFetch last using the session's host authorization. Native permission processing still runs before the WebFetch hook takes over. Failure of the final native WebFetch stage is terminal; no later direct retrieval or selected-model extraction runs.

The plugin-facing `turn.step` hook result has no typed provider-error result carrying HTTP status or error class. A failed provider request or stream is handled inside the helper and returned to the hook as a step failure; the hook then ends with a null stop reason and diagnostics. The CLI may still report `is_error: false`. This does not provide native API-error accounting, automatic error UI, or process exit-status parity. Throwing from the hook is not a substitute because Claude Code may continue with its native request. The helper's local HTTP transport is a separate layer: malformed requests, bad authentication, and unknown paths receive HTTP errors before the stream starts, while overload or step failures after the response begins use the NDJSON step stream. API-STD09 remains open for standardizing those local response contracts.

## Compaction boundaries

Claude Code still decides when to compact and what summary becomes the new transcript. Plugin-triggered compaction does not invoke the native `PreCompact` or `PostCompact` callbacks and cannot create Claude Code's collapsed "Compacted" transcript row. Long-history recovery is read-only and supports persisted text and completed ordinary native tool records only. The public history API returns at most 4096 rows; when that is insufficient, recovery matches persisted records in the compact event's exact UUID order and refuses files larger than the native 4 MiB read bound. Every event UUID must have one matching persisted record, and recovered history must match the event projection and the available native API suffix. Missing, unreadable, partial, conflicting, or ambiguous records and incomplete tool exchanges are refused. Same-session meta or virtual rows are unsupported even when they may be archived; content replacements and unsupported content, including media, thinking or annotated blocks and MCP result metadata, are refused. A refusal skips compaction and keeps the existing history.

## Model metadata

For non-Claude models, family, input and output limits, modalities, and knowledge cutoff are not native Claude Code model fields. The mod only writes capabilities that the provider reports; unknown values are not inferred. Claude Code applies per-model context windows written to settings at launch, so newly discovered or refreshed values may require restarting Claude Code. If a reported context window is below 100000 tokens, Claude Code cannot accept it as a per-model window and uses the configured largest window instead.

Synthetic fixtures and source inspection do not establish paid inference, provider-wide conformance, rendered terminal UI behavior, or live runtime hot reload. Those claims require their own qualification evidence. For the detailed host API boundaries, see [Host API requests](docs/host-limits.md).
