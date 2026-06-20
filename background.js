// Service Worker — API calls, job saving, multi-provider LLM

const SERPER_API = 'https://google.serper.dev/search';

// ─── Startup ──────────────────────────────────────────────────────────────────
// Runs each time the service worker wakes — refresh the icon badge immediately
updateBadge();

// ─── Message routing ──────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then(sendResponse)
    .catch(err => sendResponse({ error: err.message }));
  return true;
});

async function handleMessage(message, sender) {
  const tabId = sender?.tab?.id;
  switch (message.type) {
    case 'PARSE_RESUME':         return parseResume(message.payload.text);
    case 'ANALYZE_PAGE':         return analyzePage(message.payload.markdown, message.payload.url, tabId);
    case 'RESEARCH_COMPANY':     return researchCompany(message.payload.company, tabId);
    case 'GENERATE_COVER_LETTER':return generateCoverLetter(message.payload.job, message.payload.format);
    case 'TEST_LLM':             return testLLM();
    case 'GET_PROFILE':          return getProfile();
    case 'CLEAR_PROFILE':
      await chrome.storage.local.remove(['profile', 'profileUpdatedAt']);
      return { success: true };
    case 'SAVE_JOB':
      const saved = await saveJob(message.payload.job, message.payload.sourceUrl);
      await updateBadge();
      return saved;
    case 'GET_SAVED_JOBS':       return getSavedJobs();
    case 'UPDATE_JOB':           return updateJob(message.payload.id, message.payload.updates);
    case 'DELETE_JOB':
      const deleted = await deleteJob(message.payload.id);
      await updateBadge();
      return deleted;
    case 'GET_SAVED_IDS':        return getSavedIds();
    default:
      throw new Error(`Unknown message type: ${message.type}`);
  }
}

// ─── Badge ────────────────────────────────────────────────────────────────────

async function updateBadge() {
  try {
    const { savedJobs = [] } = await chrome.storage.local.get('savedJobs');
    const n = savedJobs.length;
    chrome.action.setBadgeText({ text: n > 0 ? (n > 99 ? '99+' : String(n)) : '' });
    chrome.action.setBadgeBackgroundColor({ color: '#6366f1' });
  } catch {}
}

// ─── Status push ─────────────────────────────────────────────────────────────

async function pushStatus(tabId, context, text) {
  if (!tabId) return;
  try { await chrome.tabs.sendMessage(tabId, { type: 'STATUS', payload: { context, text } }); }
  catch {}
}

// ─── Service worker keepalive ─────────────────────────────────────────────────
// MV3 service workers sleep after ~30s of inactivity.
// Periodic chrome.storage.session writes reset the inactivity timer.

async function withKeepalive(fn) {
  let active = true;
  const ping = () => {
    if (!active) return;
    chrome.storage.session?.set({ _kl: Date.now() }).catch(() => {});
    setTimeout(ping, 20_000);
  };
  ping();
  try {
    return await fn();
  } finally {
    active = false;
  }
}

// ─── Fetch with timeout ────────────────────────────────────────────────────────
// Every provider/search call goes through this so a hung request fails loudly
// instead of leaving the sidebar spinning forever.

async function fetchTimeout(url, opts, timeoutMs = 30_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: controller.signal });
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`Request timed out after ${timeoutMs / 1000}s`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// ─── Settings ─────────────────────────────────────────────────────────────────

async function getSettings() {
  return chrome.storage.local.get([
    'llmProvider', 'llmKey', 'llmModel', 'llmBaseUrl',
    'serperKey', 'profile', 'savedJobs', 'jobPreferences'
  ]);
}

// ─── Multi-provider LLM ───────────────────────────────────────────────────────

async function callLLM(systemPrompt, userContent, maxTokens = 2048, temperature = 0) {
  return withKeepalive(() => callLLMInner(systemPrompt, userContent, maxTokens, temperature));
}

async function callLLMInner(systemPrompt, userContent, maxTokens, temperature) {
  const { llmProvider = 'anthropic', llmKey, llmModel, llmBaseUrl } = await getSettings();
  if (!llmKey) throw new Error('No API key configured. Open Settings to add one.');

  switch (llmProvider) {
    case 'anthropic':
      return callAnthropic(llmKey, llmModel || 'claude-haiku-4-5-20251001', systemPrompt, userContent, maxTokens, temperature);
    case 'openai':
      return callOpenAICompat(llmKey, llmModel || 'gpt-4o-mini', 'https://api.openai.com', systemPrompt, userContent, maxTokens, temperature);
    case 'gemini':
      return callGemini(llmKey, llmModel || 'gemini-2.5-flash', systemPrompt, userContent, maxTokens, temperature);
    case 'openrouter':
      return callOpenAICompat(llmKey, llmModel || 'google/gemini-2.5-flash', 'https://openrouter.ai/api', systemPrompt, userContent, maxTokens, temperature);
    case 'custom':
      if (!llmBaseUrl) throw new Error('Base URL required for custom provider. Set it in Settings.');
      return callOpenAICompat(llmKey, llmModel, llmBaseUrl.replace(/\/$/, ''), systemPrompt, userContent, maxTokens, temperature);
    default:
      throw new Error(`Unknown provider "${llmProvider}". Open Settings to reconfigure.`);
  }
}

async function callAnthropic(key, model, system, user, maxTokens, temperature) {
  const res = await fetchTimeout('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true'
    },
    body: JSON.stringify({ model, max_tokens: maxTokens, temperature, system, messages: [{ role: 'user', content: user }] })
  }, 30_000);
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error?.message || `Anthropic ${res.status}`); }
  return (await res.json()).content[0].text;
}

async function callOpenAICompat(key, model, baseUrl, system, user, maxTokens, temperature) {
  const isOpenRouter = baseUrl.includes('openrouter.ai');

  // Some open-source models don't support a separate system role —
  // merge it into the first user message so the request always works.
  const messages = system
    ? [{ role: 'user', content: `${system}\n\n${user}` }]
    : [{ role: 'user', content: user }];

  const res = await fetchTimeout(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'authorization': `Bearer ${key}`,
      ...(isOpenRouter && {
        'http-referer': 'https://jobmemo.extension',
        'x-title': 'JobMemo'
      })
    },
    body: JSON.stringify({ model, max_tokens: maxTokens, temperature, messages })
  }, 30_000);

  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    const msg = e.error?.message || e.message || 'Unknown error';
    throw new Error(`[${res.status}] ${msg} — model: ${model}`);
  }

  const data = await res.json();
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error(`Empty response from model "${model}". It may not support this request format.`);
  return content;
}

async function callGemini(key, model, system, user, maxTokens, temperature) {
  const res = await fetchTimeout(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { maxOutputTokens: maxTokens, temperature }
      })
    },
    30_000
  );
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error?.message || `Gemini ${res.status}`); }
  return (await res.json()).candidates[0].content.parts[0].text;
}

function extractJSON(raw) {
  return raw.replace(/^```(?:json)?\s*/m, '').replace(/\s*```\s*$/m, '').trim();
}

// ─── LLM connection test ──────────────────────────────────────────────────────

async function testLLM() {
  try {
    const text = await callLLM('You are a test assistant. Reply with exactly the word: OK', 'ping', 20);
    return { success: true, response: text.trim() };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

// ─── Serper (optional) ────────────────────────────────────────────────────────

async function serperSearch(query) {
  const { serperKey } = await getSettings();
  if (!serperKey) throw new Error('SERPER_UNAVAILABLE');
  const res = await fetchTimeout(SERPER_API, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': serperKey },
    body: JSON.stringify({ q: query, num: 5 })
  }, 15_000);
  if (!res.ok) throw new Error(`Serper ${res.status}`);
  return res.json();
}

// ─── Resume parsing ───────────────────────────────────────────────────────────

async function parseResume(resumeText) {
  const system = `You are a professional resume parser. Extract structured information and return ONLY valid JSON — no explanation, no markdown fences.`;
  const prompt = `Parse this resume into the following JSON structure exactly:
{
  "name": "string",
  "email": "string",
  "phone": "string",
  "location": "string",
  "title": "string — current or most recent role title",
  "summary": "string — 2-3 sentence professional summary",
  "skills": {
    "technical": ["array of technical skills"],
    "soft": ["array of soft skills"],
    "tools": ["frameworks, tools, platforms"],
    "languages": ["programming languages"]
  },
  "experience": [
    { "company": "string", "role": "string", "duration": "string", "years": 2.5, "highlights": ["string"] }
  ],
  "education": [
    { "institution": "string", "degree": "string", "year": 2020 }
  ],
  "preferences": {
    "targetRoles": ["roles based on experience"],
    "targetIndustries": ["relevant industries"],
    "seniority": "Junior|Mid|Senior|Staff|Lead|Principal|Manager|Director",
    "workStyle": "Remote|Hybrid|On-site|Flexible"
  },
  "yearsOfExperience": 5,
  "topStrengths": ["top 5 professional strengths"]
}
RESUME:
${resumeText}`;

  const raw = await callLLM(system, prompt, 4096);
  const cleaned = extractJSON(raw);

  let profile;
  try {
    profile = JSON.parse(cleaned);
  } catch (e) {
    // Truncated JSON means the model hit its max output tokens mid-response
    if (cleaned.length > 200) {
      throw new Error(
        'The model ran out of output tokens before finishing. ' +
        'Try a model with higher output limits or switch to a paid tier (e.g. google/gemini-2.5-flash without :free).'
      );
    }
    throw new Error(`Could not parse resume response: ${e.message}`);
  }

  await chrome.storage.local.set({ profile, profileUpdatedAt: new Date().toISOString() });
  return { success: true, profile };
}

// ─── Page analysis ────────────────────────────────────────────────────────────

async function analyzePage(pageMarkdown, pageUrl, tabId) {
  const { profile, jobPreferences } = await getSettings();
  if (!profile) return { error: 'No profile found. Upload your resume first via the extension popup.' };

  const profileSnippet = JSON.stringify({
    title: profile.title,
    yearsOfExperience: profile.yearsOfExperience,
    seniority: profile.preferences?.seniority,
    skills: profile.skills,
    targetRoles: profile.preferences?.targetRoles,
    topStrengths: profile.topStrengths
  }, null, 2);

  // Build preferences context and 6th rubric category when preferences are set
  const hasPrefs = jobPreferences && (
    jobPreferences.salaryMin ||
    (jobPreferences.workType && jobPreferences.workType.length > 0) ||
    jobPreferences.locations
  );

  let prefSection = '';
  let rubric;

  if (hasPrefs) {
    const sym = { USD:'$', EUR:'€', GBP:'£', CAD:'CA$', AUD:'AU$', INR:'₹', SGD:'SG$' }[jobPreferences.currency || 'USD'] || '$';
    const prefLines = [];
    if (jobPreferences.salaryMin)
      prefLines.push(`  Minimum salary: ${sym}${jobPreferences.salaryMin.toLocaleString()} / ${jobPreferences.salaryPeriod || 'annual'}`);
    if (jobPreferences.workType?.length)
      prefLines.push(`  Preferred work type: ${jobPreferences.workType.join(', ')}`);
    if (jobPreferences.locations)
      prefLines.push(`  Preferred locations: ${jobPreferences.locations}`);
    prefSection = `\nCANDIDATE PREFERENCES (carry significant weight — treat as hard requirements where possible):\n${prefLines.join('\n')}`;

    rubric = `SCORING RUBRIC — add points from each category (max 100 total):
1. Core skills match (0-30 pts): Count what % of required skills appear in candidate's list. Multiply by 0.3. E.g. 8/10 skills = 24 pts.
2. Seniority match (0-20 pts): Exact match = 20, one level off = 12, two levels off = 5, more = 0.
3. Domain / industry fit (0-15 pts): Same domain = 15, adjacent = 9, unrelated = 0.
4. Role title alignment (0-10 pts): Exact match to target roles = 10, close variant = 6, different function = 0.
5. Experience years (0-5 pts): Meets minimum = 5, within 1 yr short = 3, 2+ yrs short = 0.
6. Candidate preferences (0-20 pts) — significant weight, treat mismatches as disqualifiers:
   - Salary (0-10 pts): meets/exceeds minimum = 10; salary unknown = 5; below minimum = 0.
   - Work type (0-6 pts): job type in preferred list = 6; one step off (e.g. hybrid vs remote) = 3; not preferred = 0. Award 6 if no preference set.
   - Location (0-4 pts): matches preferred city/region = 4; remote job and remote is preferred = 4; no match = 0. Award 4 if no preference set.

Total = sum of all six categories (max 100).
Priority: High ≥ 80, Medium 60-79, Low 40-59. Exclude jobs scoring < 40.`;
  } else {
    rubric = `SCORING RUBRIC — add points from each category:
1. Core skills match (0-40 pts): Count what % of the job's required skills appear in candidate's skills list. Multiply by 0.4. E.g. 8/10 skills = 32 pts.
2. Seniority match (0-20 pts): Exact level match = 20, one level off = 12, two levels off = 5, more = 0.
3. Domain / industry fit (0-20 pts): Same domain (e.g. AI/ML, fintech) = 20, adjacent = 12, unrelated = 0.
4. Role title alignment (0-10 pts): Title matches candidate's target roles exactly = 10, close variant = 6, different function = 0.
5. Experience years (0-10 pts): Candidate meets minimum years required = 10, within 1 year short = 6, 2+ years short = 0.

Total = sum of all five categories (max 100).
Priority: High ≥ 80, Medium 60-79, Low 40-59. Exclude jobs scoring < 40.`;
  }

  const system = `You are a job matching expert. Analyze job portal pages and score opportunities against a candidate profile using a strict, deterministic rubric. Return ONLY valid JSON.`;
  const prompt = `Score each job on this page against the candidate profile using the rubric below. Be consistent — the same job + profile must always produce the same score.

CANDIDATE:
${profileSnippet}
${prefSection}

PAGE URL: ${pageUrl}

PAGE CONTENT (markdown):
${pageMarkdown.slice(0, 15000)}

${rubric}

Return this JSON structure:
{
  "pageType": "job_list | job_detail | company_page | other",
  "company": "primary company name if detectable, else null",
  "jobs": [
    {
      "title": "string", "company": "string", "location": "string",
      "type": "Full-time | Part-time | Contract | Internship",
      "matchScore": 85,
      "priority": "High | Medium | Low",
      "matchReasons": ["specific skill or experience that matches a requirement"],
      "missingSkills": ["skills explicitly required but absent from candidate profile"],
      "salaryRange": "string or null",
      "url": "absolute URL to this specific job or null",
      "highlights": ["2-3 key requirements from the job"]
    }
  ],
  "totalFound": 0,
  "recommendation": "1-2 sentence overall take for this candidate"
}
Sort jobs array by matchScore descending.`;

  await pushStatus(tabId, 'jobs', 'Scoring jobs against your profile…');
  const raw = await callLLM(system, prompt, 4096, 0);
  const cleaned = extractJSON(raw);
  try {
    return JSON.parse(cleaned);
  } catch (e) {
    if (cleaned.length > 200) {
      throw new Error('Model hit output limit mid-response. Try a model without the :free tier cap.');
    }
    throw new Error(`Could not parse page analysis: ${e.message}`);
  }
}

// ─── Writing generation (note / cover letter / cold email) ───────────────────

async function generateCoverLetter(job, format = 'cover_letter') {
  const { profile } = await getSettings();
  if (!profile) return { error: 'No profile found. Upload your resume first.' };

  const skills = [
    ...(profile.skills?.technical || []),
    ...(profile.skills?.languages || [])
  ].slice(0, 8).join(', ');

  const recentRole = (profile.experience || [])[0];
  const recentExp  = recentRole
    ? `${recentRole.role} at ${recentRole.company}: ${(recentRole.highlights || []).slice(0, 2).join('; ')}`
    : '';

  const jobCtx = `Role: ${job.title} at ${job.company || 'the company'}
Location: ${job.location || 'Not specified'}
Key requirements: ${(job.highlights || []).join('; ')}
Why candidate fits: ${(job.matchReasons || []).join('; ')}`;

  let system, prompt, maxTokens;

  if (format === 'note') {
    // ── Short impactful note (LinkedIn Easy Apply, short text boxes) ──────────
    system = `You write punchy, human application notes for job seekers. No formal structure. Sound like a real person, not a template. 100-150 words max.`;
    prompt = `Write a short application note for this job.

CANDIDATE: ${profile.name || 'candidate'}, ${profile.title}, ${profile.yearsOfExperience} yrs exp
Top skills: ${skills}
${recentExp ? `Recent: ${recentExp}` : ''}

${jobCtx}

Structure (no labels, just flowing text):
- Sentence 1: One specific thing about the role/company that genuinely excites them — not generic enthusiasm
- Middle: One concrete proof point from experience that maps directly to a requirement
- Close: One sentence, confident and human

No "Dear Hiring Manager". No "I am writing to apply". No filler. Start straight with the hook.`;
    maxTokens = 400;

  } else if (format === 'cold_email') {
    // ── Cold email to recruiter / hiring manager ───────────────────────────────
    system = `You write effective cold outreach emails for job seekers contacting recruiters or hiring managers directly. Always include a Subject line. Conversational, specific, respectful of their time.`;
    prompt = `Write a cold email about this role.

CANDIDATE: ${profile.name || 'candidate'}, ${profile.title}, ${profile.yearsOfExperience} yrs exp
Top skills: ${skills}
${recentExp ? `Recent: ${recentExp}` : ''}
Summary: ${profile.summary || ''}

${jobCtx}

Format — return exactly this structure:
Subject: [one compelling subject line]

[email body — 3 short paragraphs, 150-200 words total]

Para 1: Why reaching out + one specific observation about their company/role that shows you've done homework
Para 2: One concrete proof point that matches their needs — a real number or outcome if possible
Para 3: A clear, low-friction ask (e.g. "Would a 15-min call this week work?") — not "I'd love to discuss opportunities"

Tone: warm, direct, peer-to-peer. Not salesy. Like a message from someone a mutual contact would vouch for.`;
    maxTokens = 500;

  } else {
    // ── Traditional cover letter ───────────────────────────────────────────────
    system = `You write compelling, authentic cover letters. Return ONLY the letter body — no subject line, no date, no address block. Start with a strong hook, not "I am writing to apply".`;
    prompt = `Write a cover letter for this job application.

CANDIDATE:
Name: ${profile.name || 'the candidate'}
Title: ${profile.title} — ${profile.yearsOfExperience} years experience
Core skills: ${skills}
Strengths: ${(profile.topStrengths || []).join(', ')}
Summary: ${profile.summary || ''}
${recentExp ? `Recent role: ${recentExp}` : ''}

${jobCtx}
${job.missingSkills?.length ? `Gaps to acknowledge or spin: ${job.missingSkills.join(', ')}` : ''}

Three tight paragraphs:
1. Hook — what specifically excites them about THIS role/company (not generic)
2. Evidence — 2 concrete achievements that directly address the job requirements, with specifics
3. Close — forward-looking, confident, specific next step

Under 300 words. Professional but not stiff. No "Dear Hiring Manager" opener.`;
    maxTokens = 1000;
  }

  const text = await callLLM(system, prompt, maxTokens, 0.7);
  return { success: true, text: text.trim(), format };
}

// ─── Company research ─────────────────────────────────────────────────────────
//
// Two modes depending on provider + Serper availability:
//
// 1. AGENTIC  (OpenRouter + Serper key present)
//    Uses OpenAI-compatible function/tool calling so the LLM drives the search
//    itself. It receives a `web_search` tool and decides what to query, how many
//    times, and when it has enough data. Up to MAX_SEARCH_TURNS rounds.
//    → researchCompanyAgentic()
//
// 2. STATIC  (all other providers, or no Serper key)
//    Pre-fires 3 hardcoded Serper queries (funding / founders / traction),
//    concatenates the snippets into a single context block, and passes that to
//    the LLM in one shot. Simple and provider-agnostic, but the LLM cannot
//    follow up or refine its queries.
//    → researchCompanyStatic()
//
// Both paths share the same cache check and write logic at the top of
// researchCompany() and produce the same JSON shape.

const MAX_SEARCH_TURNS = 6; // max tool-call rounds before we give up
// MV3 service workers face a hard lifetime cap (~5 min) regardless of keepalive
// activity. Stop searching well before that and finalize with whatever we have,
// rather than risk the worker getting killed mid-request with no result at all.
const AGENTIC_DEADLINE_MS = 3.5 * 60 * 1000;

async function researchCompany(companyName, tabId) {
  // Return persisted result if it exists and is less than 7 days old
  const { companyResearch = {} } = await chrome.storage.local.get('companyResearch');
  const cached = companyResearch[companyName.toLowerCase()];
  if (cached && cached._cachedAt) {
    const ageMs = Date.now() - new Date(cached._cachedAt).getTime();
    if (ageMs < 7 * 24 * 60 * 60 * 1000) return cached;
  }

  const { llmProvider, llmKey, llmModel, serperKey } = await getSettings();
  const useAgentic = llmProvider === 'openrouter' && !!serperKey;

  const result = await withKeepalive(() =>
    useAgentic
      ? researchCompanyAgentic(companyName, llmKey, llmModel || 'google/gemini-2.5-flash', serperKey, tabId)
      : researchCompanyStatic(companyName, !!serperKey, tabId)
  );

  // Persist for future cache hits
  const { companyResearch: cr = {} } = await chrome.storage.local.get('companyResearch');
  cr[companyName.toLowerCase()] = { ...result, _cachedAt: new Date().toISOString() };
  await chrome.storage.local.set({ companyResearch: cr });

  return result;
}

// ── Agentic path (OpenRouter + tool calling) ───────────────────────────────

async function researchCompanyAgentic(companyName, llmKey, llmModel, serperKey, tabId) {
  const TOOL = {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'Search the web for current, factual information. Run targeted queries one at a time.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'A specific search query, e.g. "Stripe Series C 2024" or "Stripe founders background"' }
        },
        required: ['query']
      }
    }
  };

  const SYSTEM = `You are a startup analyst helping job seekers evaluate companies as employers.
You have a web_search tool. Use it to gather current facts before writing your analysis.

RESEARCH STRATEGY (run these in order, adapt based on results):
1. Funding / valuation / investors
2. Founders / CEO / leadership team
3. Product, customers, and growth signals
4. Recent news (layoffs, pivots, controversy, awards)

Run up to 5 searches. Stop early if you have enough signal.

STRICT RULES:
- Only state facts present in search results or universally known public facts.
- Never invent numbers, client names, investor names, or revenue figures.
- If evidence is thin, score conservatively (5/10) and say so explicitly.
- Cite the source in every breakdown summary: "Per search results, raised $9M Series A in 2021."

When done searching, output ONLY this JSON (no markdown fences, no commentary):
{
  "company": "${companyName}",
  "overallRating": 7.5,
  "dataSource": "live_search",
  "breakdown": {
    "productMarketFit": { "score": 8, "summary": "one sentence citing source" },
    "financials":       { "score": 7, "summary": "one sentence citing source" },
    "founders":         { "score": 8, "summary": "one sentence citing source" },
    "growth":           { "score": 7, "summary": "one sentence citing source" },
    "stability":        { "score": 6, "summary": "one sentence citing source" }
  },
  "pros": ["evidence-backed pros"],
  "cons": ["evidence-backed cons"],
  "stage": "Seed|Series A|Series B|Series C|Growth|Public|Unknown",
  "funding": "exact figure or 'Unknown'",
  "employees": "headcount or 'Unknown'",
  "summary": "2-3 sentences strictly from search data",
  "verdict": "Highly Recommended|Recommended|Neutral|Caution|Avoid"
}`;

  const messages = [
    { role: 'user', content: `Research "${companyName}" as a potential employer. Gather data with web_search, then return the JSON analysis.` }
  ];

  const deadline = Date.now() + AGENTIC_DEADLINE_MS;

  for (let turn = 0; turn < MAX_SEARCH_TURNS; turn++) {
    if (Date.now() > deadline) {
      await pushStatus(tabId, 'company', 'Time budget reached — wrapping up with what we have…');
      return finalizeAgenticResearch(messages, llmKey, llmModel, SYSTEM);
    }

    const res = await fetchTimeout('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'authorization': `Bearer ${llmKey}`,
        'http-referer': 'https://jobmemo.extension',
        'x-title': 'JobMemo'
      },
      body: JSON.stringify({
        model: llmModel,
        messages: [{ role: 'system', content: SYSTEM }, ...messages],
        tools: [TOOL],
        tool_choice: 'auto',
        max_tokens: 2000,
        temperature: 0
      })
    }, 30_000);

    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      throw new Error(e.error?.message || `OpenRouter ${res.status}`);
    }

    const data = await res.json();
    const choice = data.choices?.[0];
    const msg    = choice?.message;

    // Append the assistant turn to history
    messages.push(msg);

    if (choice?.finish_reason === 'tool_calls' && msg?.tool_calls?.length) {
      // Push status with the query the model chose to search
      try {
        const { query } = JSON.parse(msg.tool_calls[0].function.arguments);
        await pushStatus(tabId, 'company', `Searching: "${query}"…`);
      } catch {}
      // Execute each requested search and feed results back
      const toolResults = await Promise.all(
        msg.tool_calls.map(async tc => {
          let content;
          try {
            const { query } = JSON.parse(tc.function.arguments);
            const sr = await serperSearchWithKey(query, serperKey);
            content = sr?.organic?.slice(0, 5)
              .map(x => `[${x.title}] ${x.snippet}`)
              .join('\n') || 'No results found.';
          } catch (err) {
            content = `Search failed: ${err.message}`;
          }
          return { role: 'tool', tool_call_id: tc.id, content };
        })
      );
      messages.push(...toolResults);
      continue;
    }

    // Model is done — parse final JSON
    if (msg?.content) {
      await pushStatus(tabId, 'company', 'Building analysis…');
      try {
        return JSON.parse(extractJSON(msg.content));
      } catch {
        // Model returned prose instead of JSON — ask once more with forced JSON mode
        return finalizeAgenticResearch(messages, llmKey, llmModel, SYSTEM);
      }
    }

    throw new Error('Empty response from model during company research');
  }

  // Loop exhausted MAX_SEARCH_TURNS without the deadline tripping first — finalize anyway.
  return finalizeAgenticResearch(messages, llmKey, llmModel, SYSTEM);
}

// Forces a final JSON-only response from whatever research has been gathered so far.
// Used both when the model returns prose instead of JSON and when the time budget
// or turn limit runs out before the model finishes searching on its own.
async function finalizeAgenticResearch(messages, llmKey, llmModel, SYSTEM) {
  const forcedMessages = [
    ...messages,
    { role: 'user', content: 'Output your analysis now as valid JSON only, exactly matching the schema in the system prompt, using whatever search results you already have. No prose, no markdown.' }
  ];
  const res = await fetchTimeout('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'authorization': `Bearer ${llmKey}`,
      'http-referer': 'https://jobmemo.extension',
      'x-title': 'JobMemo'
    },
    body: JSON.stringify({
      model: llmModel,
      messages: [{ role: 'system', content: SYSTEM }, ...forcedMessages],
      response_format: { type: 'json_object' },
      max_tokens: 2000,
      temperature: 0
    })
  }, 30_000);

  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    throw new Error(e.error?.message || `OpenRouter ${res.status}`);
  }
  const data = await res.json();
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('No JSON response from model');
  return JSON.parse(content);
}

// ── Static path (all other providers) ─────────────────────────────────────

async function researchCompanyStatic(companyName, hasSerper, tabId) {
  let context = 'No live search data provided.';

  if (hasSerper) {
    await pushStatus(tabId, 'company', 'Searching funding, founders & growth data…');
    const [funding, founders, traction] = await Promise.all([
      serperSearch(`"${companyName}" funding valuation investors 2024 2025`).catch(() => null),
      serperSearch(`"${companyName}" founders CEO team background`).catch(() => null),
      serperSearch(`"${companyName}" product market fit customers revenue growth`).catch(() => null)
    ]);
    const snip = r => r?.organic?.slice(0, 4).map(x => `• ${x.title}: ${x.snippet}`).join('\n') || 'No data.';
    context = `=== FUNDING ===\n${snip(funding)}\n\n=== FOUNDERS ===\n${snip(founders)}\n\n=== TRACTION ===\n${snip(traction)}`;
  }

  const system = `You are a startup analyst helping job seekers evaluate companies. Return ONLY valid JSON.

STRICT RULES:
1. ONLY state facts explicitly present in the search snippets below OR universally known public facts.
2. NEVER invent numbers, client names, investor names, or revenue figures.
3. Score conservatively (5/10) when evidence is thin.
4. Cite the evidence in every summary: "Per search results, raised $9M Series A in 2021."`;

  const prompt = `Evaluate "${companyName}" for a job seeker using ONLY the data below.

${context}

Return this JSON — use "Unknown" for any field not supported by the data:
{
  "company": "${companyName}",
  "overallRating": 7.5,
  "dataSource": "${hasSerper ? 'live_search' : 'training_data'}",
  "breakdown": {
    "productMarketFit": { "score": 8, "summary": "one sentence citing source" },
    "financials":       { "score": 7, "summary": "one sentence citing source" },
    "founders":         { "score": 8, "summary": "one sentence citing source" },
    "growth":           { "score": 7, "summary": "one sentence citing source" },
    "stability":        { "score": 6, "summary": "one sentence citing source" }
  },
  "pros": ["grounded in evidence only"],
  "cons": ["grounded in evidence only"],
  "stage": "Seed|Series A|Series B|Series C|Growth|Public|Unknown",
  "funding": "exact figure or 'Unknown'",
  "employees": "headcount or 'Unknown'",
  "summary": "2-3 sentences based strictly on found data",
  "verdict": "Highly Recommended|Recommended|Neutral|Caution|Avoid"
}`;

  await pushStatus(tabId, 'company', hasSerper ? 'Analyzing search results…' : 'Analyzing with AI knowledge…');
  const raw = await callLLM(system, prompt, 2000);
  try {
    return JSON.parse(extractJSON(raw));
  } catch (e) {
    throw new Error(`Company research returned invalid JSON: ${e.message}`);
  }
}

// Variant of serperSearch that takes an explicit key (used by agentic path
// which already has the key in scope without re-reading storage).
async function serperSearchWithKey(query, key) {
  const res = await fetchTimeout(SERPER_API, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key },
    body: JSON.stringify({ q: query, num: 5 })
  }, 15_000);
  if (!res.ok) throw new Error(`Serper ${res.status}`);
  return res.json();
}

// ─── Profile ──────────────────────────────────────────────────────────────────

async function getProfile() {
  const { profile, profileUpdatedAt } = await chrome.storage.local.get(['profile', 'profileUpdatedAt']);
  return { profile: profile || null, profileUpdatedAt: profileUpdatedAt || null };
}

// ─── Saved jobs ───────────────────────────────────────────────────────────────

async function saveJob(job, sourceUrl) {
  const { savedJobs = [] } = await chrome.storage.local.get('savedJobs');
  const key = `${(job.title || '').toLowerCase()}|${(job.company || '').toLowerCase()}|${(job.location || '').toLowerCase()}`;
  const existing = savedJobs.find(j =>
    `${(j.title || '').toLowerCase()}|${(j.company || '').toLowerCase()}|${(j.location || '').toLowerCase()}` === key
  );
  if (existing) return { success: false, reason: 'already_saved', job: existing };

  const saved = {
    ...job,
    id: `job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    sourceUrl: job.url || sourceUrl,
    pageUrl: sourceUrl,
    savedAt: new Date().toISOString(),
    status: 'saved',
    userRating: null,
    notes: ''
  };
  savedJobs.unshift(saved);
  await chrome.storage.local.set({ savedJobs });
  return { success: true, job: saved };
}

async function getSavedJobs() {
  const { savedJobs = [] } = await chrome.storage.local.get('savedJobs');
  return { jobs: savedJobs };
}

async function getSavedIds() {
  const { savedJobs = [] } = await chrome.storage.local.get('savedJobs');
  return {
    ids: savedJobs.map(j => `${(j.title || '').toLowerCase()}|${(j.company || '').toLowerCase()}|${(j.location || '').toLowerCase()}`)
  };
}

async function updateJob(id, updates) {
  const { savedJobs = [] } = await chrome.storage.local.get('savedJobs');
  const idx = savedJobs.findIndex(j => j.id === id);
  if (idx === -1) return { success: false, reason: 'not_found' };
  savedJobs[idx] = { ...savedJobs[idx], ...updates };
  await chrome.storage.local.set({ savedJobs });
  return { success: true, job: savedJobs[idx] };
}

async function deleteJob(id) {
  const { savedJobs = [] } = await chrome.storage.local.get('savedJobs');
  await chrome.storage.local.set({ savedJobs: savedJobs.filter(j => j.id !== id) });
  return { success: true };
}
