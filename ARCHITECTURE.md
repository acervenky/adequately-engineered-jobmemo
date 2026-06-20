# JobMemo — Architecture Notes

## Overview

Browser extension (Manifest V3) that injects a sidebar into job portals, analyzes
job listings against the user's resume profile, and researches companies — all via
a user-supplied LLM API key stored locally.

---

## Files

| File | Role |
|---|---|
| `manifest.json` | MV3 manifest — permissions, content script rules, service worker |
| `background.js` | Service worker: all LLM calls, Serper, storage, job CRUD |
| `content.js` | Injected into job portals: sidebar UI, page → markdown, SPA nav watcher |
| `popup.html/css/js` | Extension popup: resume upload, profile preview |
| `options.html/css/js` | Full-page settings: LLM provider, Serper key, job preferences |
| `saved.html/css/js` | Full-page saved jobs dashboard |
| `sidebar.css` | Styles injected alongside `content.js` |

---

## Data flow

```
User visits job portal
  └─ content.js injected → sidebar created → runAnalysis()
       ├─ pageToMarkdown() — strips nav/script/style, converts DOM to text
       ├─ ANALYZE_PAGE → background.js → callLLM() → scored job list
       ├─ SAVE_JOB × N → background.js → chrome.storage.local { savedJobs }
       └─ company research loop (see below)
```

---

## Company research — two modes

Company research runs automatically after job analysis, once per unique company
found on the page.

### Mode 1 — Agentic (OpenRouter + Serper key)

Activated when `llmProvider === 'openrouter'` AND a Serper key is configured.

The LLM receives an OpenAI-compatible `web_search` **tool definition** and drives
the research itself in a multi-turn conversation loop:

```
Round 1:  LLM decides what to search → calls web_search("Stripe Series C 2024")
          Extension runs the Serper query, returns snippets as a tool result
Round 2:  LLM reads snippets → calls web_search("Stripe Patrick Collison background")
Round 3:  LLM calls web_search("Stripe layoffs 2024")
Round 4:  LLM has enough data → emits final JSON (finish_reason: "stop")
```

- Up to `MAX_SEARCH_TURNS = 6` rounds (defined in `background.js`)
- The LLM chooses its own queries, order, and when to stop
- Tool results are appended to the message history so the model has full context
- On error, individual search failures are returned as `"Search failed: ..."` tool
  content so the model can continue without crashing

**Why OpenRouter only?**
OpenRouter exposes an OpenAI-compatible `/v1/chat/completions` endpoint with
`tools` support across 200+ models. Implementing per-provider tool calling
(Anthropic uses a different schema; Gemini uses a third schema) would triple the
code. OpenRouter is the pragmatic single-integration point.

### Mode 2 — Static (all other providers)

Used when provider is not OpenRouter, or no Serper key is set.

Three hardcoded queries always fire in parallel, their snippets are concatenated
into a single context block, and the LLM analyzes that block in one shot:

```
serperSearch("Company" funding valuation 2024)   ─┐
serperSearch("Company" founders CEO background)   ─┼─ Promise.all → context string → single LLM call
serperSearch("Company" product customers growth)  ─┘
```

The LLM cannot refine queries or follow up. Adequate for well-known companies;
misses niche or recently pivoted companies where the right query isn't obvious.

### Cache

Both modes share the same cache layer in `researchCompany()`:

- Keyed by `companyName.toLowerCase()` in `chrome.storage.local.companyResearch`
- TTL: 7 days (checked via `_cachedAt` ISO timestamp)
- Within a single page session, `content.js` also maintains an in-memory
  `companyCache {}` that prevents duplicate IPC calls for the same company
  (e.g. 10 job cards all from "Stripe")

---

## LLM provider routing

`callLLM()` in `background.js` reads `llmProvider` from storage and dispatches:

| Provider | Function | Notes |
|---|---|---|
| `anthropic` | `callAnthropic()` | Uses `/v1/messages`, `x-api-key` header |
| `openai` | `callOpenAICompat()` | `/v1/chat/completions`, Bearer token |
| `gemini` | `callGemini()` | REST with `?key=` param, different body schema |
| `openrouter` | `callOpenAICompat()` | Same as OpenAI but different base URL + extra headers |
| `custom` | `callOpenAICompat()` | User-supplied base URL, must be OpenAI-compatible |

`callOpenAICompat()` merges the system prompt into the first user message for
compatibility with models that don't support a separate `system` role.

The agentic company research (`researchCompanyAgentic`) makes its own `fetch`
directly to OpenRouter rather than going through `callLLM`, because it needs
full control over the `tools`, `tool_choice`, and multi-turn `messages` array.

---

## Storage schema

```
chrome.storage.local {
  profile:           { name, title, skills, experience, preferences, ... }
  profileUpdatedAt:  ISO string
  llmProvider:       "anthropic" | "openai" | "gemini" | "openrouter" | "custom"
  llmKey:            string
  llmModel:          string
  llmBaseUrl:        string (custom provider only)
  serperKey:         string
  savedJobs:         Job[]
  companyResearch:   { [companyName_lower]: CompanyResult & { _cachedAt: ISO } }
  jobPreferences:    { currency, salaryMin, salaryPeriod, workType[], locations }
}
```

---

## SPA navigation

LinkedIn, Indeed, and Glassdoor are SPAs. `content.js` patches `history.pushState`
and `history.replaceState` and listens to `popstate` to detect URL changes. On each
navigation:
- `analysisCache` is cleared → next sidebar open re-analyzes
- `companyCache` is cleared → forces IPC to background (which still hits storage cache)

---

## Service worker keepalive

MV3 service workers sleep after ~30 s of inactivity, which kills in-flight LLM
requests. `withKeepalive(fn)` wraps long operations with a `chrome.storage.session`
write every 20 s to reset the inactivity timer.
