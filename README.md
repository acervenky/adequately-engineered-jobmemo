<div align="center">

# JobMemo

### *Know If You're a Fit. Know If They're Worth It. Then Apply.*

**Part of the *Adequately Engineered by Venky* Series**

> *Real problem. Boring stack. Thing actually works. No backend to go down at 2am, no subscription, no ATS theatre. Just a browser extension that does exactly what it says and gets out of the way.*

[![MV3](https://img.shields.io/badge/Chrome_Extension-Manifest_V3-blue?style=for-the-badge)](#)
[![BYOLLM](https://img.shields.io/badge/LLM-Bring_Your_Own-purple?style=for-the-badge)](#)
[![Backend](https://img.shields.io/badge/Backend-None-red?style=for-the-badge)](#)
[![Storage](https://img.shields.io/badge/Storage-Local_Only-green?style=for-the-badge)](#)
[![License](https://img.shields.io/badge/License-CC%20BY--NC%204.0-yellow?style=for-the-badge)](https://creativecommons.org/licenses/by-nc/4.0/)

**Supported Portals:** LinkedIn · Indeed · Glassdoor · Wellfound · Lever · Greenhouse · Workday · Y Combinator · Ashby

</div>

---

> **🔒 YOUR DATA STAYS WHERE YOU PUT IT:** JobMemo has no backend. Your resume, your API key, your job history — all of it lives in `chrome.storage.local`. Nothing leaves your browser except the API calls you authorize, going directly to the LLM endpoint you configure. Run it on Ollama and nothing leaves your machine at all. No account. No proxy. No telemetry.

---

<div align="center">
  <video src="https://github.com/user-attachments/assets/62d11fa5-4457-4a8c-b167-b28c31c32cbd" autoplay loop muted playsinline width="700"></video>
</div>

## 🆚 The Problem vs. The Adequate Solution

You know the workflow.

Open LinkedIn. Find a job. Open a new tab. Paste the JD into Claude. Ask if you're a good fit. Switch back. Click the company name. Google them. Open another tab. Check Glassdoor. Search Crunchbase. Ask if they're funded. Check if they're layoff-happy. Close tabs. Open next job. Repeat twenty times until you've lost the will to apply.

The LLM is right there. The problem is the workflow — constant context-switching, manual copy-paste, and every tool you reach for assumes you've already decided to apply. Simplify tracks applications. Jobscan optimises your resume. Teal has a kanban board. None of them help you with the decision that happens before any of that.

**The Obvious (Wrong) Solution:** Paste the JD into a fresh chat, ask "am I a fit?" Twenty times a day, twenty clean slates — no memory of the last nineteen jobs you checked, no fixed criteria, so the same job could score differently depending on how you phrased the question. Then repeat it for "is this company any good?" — except now you're guessing whether the model's training data even knows this company exists, or if it's just confidently making something up.

**The Adequate Solution:** JobMemo puts the AI directly on the job portal — same page, no tab-switching. Every job is scored against the same rubric, the same weights, your same extracted profile, at temperature zero, so the same job and profile always produce the same score, not a mood. Company verdicts are backed by live search when you have a key, and cached for 7 days either way, so you're not re-asking "is Stripe worth it" from scratch every time it shows up on a list page.

---

## What It Does

### Profile Match and Job Scoring

The sidebar reads every listing on the current page, converts the DOM to markdown, and asks the LLM to score each role against your extracted resume profile. Not keyword matching — an actual judgment call about fit.

Every job gets:

| | |
|---|---|
| **Score 0–100** | Weighted match against your skills, seniority, experience, and preferences |
| **Priority** | High / Medium / Low — so you know where to start |
| **Match reasons** | Specific things that align — skills, domain, level |
| **Gap reasons** | What's missing — so you can decide if the gap matters |

The scoring prompt sees your full profile: skills, years of experience, education, job preferences, minimum salary, preferred work type. And the full job description. Results auto-save the moment they appear — there's no save button.

The rubric isn't a black box — it's handed to the model verbatim, every time, at temperature 0:

| Category | No preferences set | Preferences set |
|---|---|---|
| Core skills match | 0–40 pts | 0–30 pts |
| Seniority match | 0–20 pts | 0–20 pts |
| Domain / industry fit | 0–20 pts | 0–15 pts |
| Role title alignment | 0–10 pts | 0–10 pts |
| Experience years | 0–10 pts | 0–5 pts |
| Candidate preferences (salary / work type / location) | — | 0–20 pts |

Same job, same profile, same score — always. `High ≥ 80 · Medium 60–79 · Low 40–59` — anything under 40 doesn't make the list.

---

### Company Research

Every job listing is also a bet on a company. Before you spend time on an application, you should know: are they funded? Who are the founders? Are they growing or quietly on life support?

JobMemo researches the company and returns a structured verdict:

| | |
|---|---|
| **Verdict** | Recommended / Neutral / Caution / Avoid |
| **Rating** | 1–10 overall employer score |
| **Funding** | Stage, last round, key investors |
| **Founders** | Background, prior companies, track record |
| **PMF** | Product-market fit signals |
| **Growth** | Hiring trajectory, revenue signals, expansion |
| **Stability** | Layoff history, financial health, runway signals |
| **Pros / Cons** | Specific positive signals and risk factors |
| **Sources** | URLs when live search is used |

Results cache for 7 days. Looking up the same company twice doesn't cost you an API call.

The data source indicator on the rating chip tells you whether the verdict came from live web search (green ● — fresh) or the model's training knowledge (indigo ● — may be dated). Green is better.

---

### Agentic Research

With an OpenRouter key and a Serper key, company research upgrades from a single LLM call into a multi-turn agent that drives its own investigation.

The model decides what to search, reads the results, decides what to look for next, and continues until it has enough signal — up to 6 turns. You watch it work:

```
Searching: "Acme Corp Series B funding investors 2024"…
Searching: "Acme Corp layoffs glassdoor reviews"…
Searching: "Acme Corp ARR growth product traction"…
Building analysis…
```

The queries the model chooses are telling. If it pivots from funding to layoffs after the first result, it picked up on something. The reasoning surfaces in real time, not after the fact.

---

### Cover Generation

Three output types, none of them templates:

| | |
|---|---|
| **Note** | 2–3 sentences for Easy Apply text boxes. Doesn't sound like every other applicant's. |
| **Cover Letter** | Full letter. References your actual experience against the actual requirements. |
| **Cold Email** | Direct outreach. Reason for interest, relevant background, clear ask. |

Generated from your extracted profile and the job description on the page. Changing jobs means changing the context — the output changes with it.

---

### Saved Jobs Dashboard

Every analyzed job auto-saves. The dashboard gives you the full picture across everything you've looked at:

- **Status tracking** — Saved → Applied → Interviewing → Offer / Rejected
- **Notes** — per job, persistent
- **Star rating** — 0–5, for your own signal
- **Company panel** — the full research verdict inline, without re-fetching
- **Search** — across titles, companies, descriptions
- **CSV export** — everything, with all metadata, for your own records

---

## 🔒 Security & Privacy

JobMemo has no backend. This is a constraint and a feature.

- **No proxy, no logging, no rate limiting on our side** — every API call goes from your browser directly to the LLM endpoint you configured. We never see it.
- **One network context**: the service worker is the only place that touches the network. Content scripts send messages, the worker makes the call, the response comes back. That's the whole architecture.
- **No database to breach, no account to compromise, no server to go down** — there isn't one.
- **Stateless agentic loop**: the ReAct research loop runs inside the service worker with no persistent connection and no WebSocket — every turn is a plain `fetch`, nothing to leak between sessions.

```
turn 1: LLM picks query  → "Stripe Series B funding investors"
         → Serper search → results injected as tool response
turn 2: LLM picks query  → "Stripe layoffs glassdoor reviews"
         → Serper search → results injected
...up to 6 turns...
final:  LLM synthesises  → structured verdict JSON
```

Each query gets pushed to the sidebar as a live status update via `chrome.tabs.sendMessage`. The content script updates the loading text in real time — so you're not staring at a spinner wondering what's happening.

---

## 🛠️ Tech Stack

| Component | Tech | Why |
|---|---|---|
| Extension type | Chrome MV3 | Current standard. Service worker + host_permissions. |
| Content injection | Content script + scoped CSS | Shadow DOM not needed; CSS namespaced manually. |
| All API calls | Service worker | Only MV3 context that can make unrestricted CORS requests. |
| LLM routing | Native fetch | Anthropic, OpenAI, Gemini, OpenRouter, Ollama, custom — handled inline. No SDK. |
| Agentic research | OpenRouter tool_calls ReAct loop | Standard function-calling. Works with any model that supports tool use. |
| Live web search | Serper.dev | Simplest JSON search API. 2,500 free calls/month. |
| Storage | chrome.storage.local | The right database for a browser extension. Local, fast, private. |
| SPA navigation | history API override + popstate | Re-analyzes on every navigation without a full page reload. Handles LinkedIn, Indeed, and every other SPA. |
| Resume parsing | LLM via service worker | PDF/DOCX/TXT → structured profile. No local parser dependency. |

---

## 🚀 Setup

**1. Load the extension**

```
chrome://extensions → Enable Developer mode → Load unpacked → select this folder
```

**2. Upload your resume**

Click the JobMemo icon → upload a PDF, DOCX, or TXT file. The extension sends it to your LLM, extracts a structured profile, and stores it locally. You do this once.

**3. Add an LLM**

Gear icon → Settings → AI Provider. Pick what works for you:

**Ollama** (free, fully local — nothing leaves your machine):
```
Provider:  Custom
Base URL:  http://localhost:11434
Model:     qwen2.5:latest  (or any model you've pulled)
API Key:   ollama
```

**Cloud provider** — Anthropic, OpenAI, Gemini, or OpenRouter. Add your key, pick a model, save.

**4. Navigate to a supported portal**

Sidebar opens automatically. Start scrolling.

For manual control: Settings → Analyze Mode → Manual. Click the FAB (bottom-right of the page) when you want to trigger analysis.

**Job board not in the list?** Open the popup on that page anyway and click **Activate here**. It requests permission scoped to that one origin and registers the sidebar there permanently — it survives reloads and browser restarts, no need to re-activate every visit.

---

## 🔑 Providers

Keys are stored in `chrome.storage.local`. They leave your browser exactly once per API call, going directly to the endpoint you configured. No proxy. No third party sees your key or your resume.

| Provider | Default model | Notes |
|---|---|---|
| Anthropic | claude-haiku-4-5-20251001 | Fast, cheap, good for extraction |
| OpenAI | gpt-4o-mini | Solid cheap default |
| Google Gemini | gemini-2.5-flash | Free tier available |
| OpenRouter | google/gemini-2.5-flash | Required for agentic research |
| Ollama | your choice | Free, local, zero data leaves your machine |
| Custom | whatever you set | Any OpenAI-compatible endpoint |

**For live company data:** add a [Serper.dev](https://serper.dev) key in Settings. Free tier is 2,500 searches/month. Without it, company research falls back to the model's training knowledge — still useful, just not current.

**For agentic research:** OpenRouter key + Serper key. OpenRouter exposes `tool_calls` across hundreds of models with a single API format. Without it, company research runs as a single-shot synthesis instead.

---

## 📁 Files

```
popup.{html,js,css}     Resume upload + profile preview (340px popup)
options.{html,js,css}   Settings — provider, Serper key, job preferences
saved.{html,js,css}     Saved jobs dashboard — status, notes, export
content.js              Injected sidebar (360px) — runs on supported portals
sidebar.css             Sidebar styles, isolated from host page CSS
background.js           Service worker — all API calls, LLM routing, storage
```

All state lives in `chrome.storage.local`. The sidebar patches `history.pushState` and `replaceState` and listens to `popstate` so it re-analyzes on every SPA navigation without a page reload.

---

## ❌ What It Doesn't Do

| Scenario | Reason |
|---|---|
| **Apply for you** | It's not an ATS. It helps you decide, not act. |
| **Optimise your resume for ATS keyword matching** | Different problem, and arguably the wrong game. |
| **Run in the background or send alerts** | It works when you're on the page. No background agent, no push notifications. |
| **Auto-recognize portals not in the curated list** | Use **Activate here** from the popup (see Setup) — works on any site, just not automatic out of the box. |
| **Tailor your resume per application** | Scoring shows you the gap. What you do with that is still up to you. |

---

## 📄 License

[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) — free for personal and educational use. Commercial use requires explicit permission.

---

<div align="center">

**Adequately Engineered with ☕ by Venky**

*Because sometimes, adequate is perfect.*

[IndITR — The Tax Agent That Doesn't Let AI Do The Math →](https://github.com/acervenky/adequately-engineered-inditr)

</div>
