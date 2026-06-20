// Content script — injected on job portals

(function () {
  'use strict';

  if (window.__jobmemo_loaded) return;
  window.__jobmemo_loaded = true;

  // ─── Utility ────────────────────────────────────────────────────────────────

  function escHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ─── State ──────────────────────────────────────────────────────────────────

  let sidebarOpen       = false;
  let analysisCache     = null;
  let companyCache      = {};
  let coverJob          = null;
  let coverFormat       = 'cover_letter';
  let _analyzeMode      = 'auto';   // set during async init
  let _domainActivated  = false;    // set during async init

  // ─── SPA navigation watcher ──────────────────────────────────────────────────
  // LinkedIn, Indeed, Glassdoor are SPAs — the content script fires once but
  // navigation happens via pushState/replaceState without a full page reload.

  function watchNavigation(autoOpen) {
    let lastUrl = location.href;

    const onUrlChange = () => {
      const url = location.href;
      if (url === lastUrl) return;
      lastUrl = url;
      analysisCache = null;
      companyCache  = {};

      if (autoOpen) setTimeout(openSidebar, 900);
    };

    // Patch history API — fires on programmatic navigation
    const origPush    = history.pushState.bind(history);
    const origReplace = history.replaceState.bind(history);
    history.pushState    = (...a) => { origPush(...a);    onUrlChange(); };
    history.replaceState = (...a) => { origReplace(...a); onUrlChange(); };

    // Fires on browser back/forward
    window.addEventListener('popstate', onUrlChange);
  }

  // ─── Domain activation helpers ────────────────────────────────────────────────

  const _hostname = location.hostname;

  async function activateDomain() {
    const { activatedDomains = [] } = await chrome.storage.local.get('activatedDomains');
    if (!activatedDomains.includes(_hostname)) {
      activatedDomains.push(_hostname);
      await chrome.storage.local.set({ activatedDomains });
    }
    _domainActivated = true;
  }

  async function deactivateDomain() {
    const { activatedDomains = [] } = await chrome.storage.local.get('activatedDomains');
    await chrome.storage.local.set({ activatedDomains: activatedDomains.filter(h => h !== _hostname) });
    _domainActivated = false;
  }

  // ─── Trigger FAB ─────────────────────────────────────────────────────────────

  function injectTriggerButton() {
    if (document.getElementById('jobmemo-trigger')) return;
    const btn = document.createElement('button');
    btn.id = 'jobmemo-trigger';
    btn.title = 'JobMemo';
    btn.setAttribute('aria-label', 'Open JobMemo');
    btn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <circle cx="12" cy="12" r="10" fill="#6366f1"/>
      <path d="M8 12l3 3 5-5" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
    btn.addEventListener('click', handleFabClick);
    document.body.appendChild(btn);
  }

  async function handleFabClick() {
    // In manual mode, first click on an unactivated domain saves it permanently
    if (_analyzeMode === 'manual' && !_domainActivated) {
      await activateDomain();
    }
    toggleSidebar();
  }

  // ─── Sidebar markup ──────────────────────────────────────────────────────────

  function createSidebar() {
    const el = document.createElement('div');
    el.id = 'jobmemo-sidebar';
    el.innerHTML = `
      <div class="jm-header">
        <span class="jm-logo">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="10" fill="#6366f1"/>
            <path d="M8 12l3 3 5-5" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          JobMemo
        </span>
        <div class="jm-header-actions">
          <a class="jm-icon-btn" title="View saved jobs" aria-label="View saved jobs" href="${chrome.runtime.getURL('saved.html')}" target="_blank">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>
            </svg>
          </a>
          <button class="jm-icon-btn" id="jm-refresh" title="Re-analyze page" aria-label="Re-analyze page">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
            </svg>
          </button>
          <button class="jm-icon-btn" id="jm-close" title="Close" aria-label="Close sidebar">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
      </div>

      <div class="jm-tabs">
        <button class="jm-tab active" data-tab="jobs">Jobs</button>
        <button class="jm-tab" data-tab="company">Company</button>
      </div>

      <div class="jm-body">
        <!-- Jobs panel -->
        <div class="jm-panel" id="jm-panel-jobs">
          <div class="jm-loading" id="jm-jobs-loading">
            <div class="jm-spinner"></div>
            <span>Analyzing page…</span>
          </div>
          <div id="jm-jobs-content" class="jm-hidden"></div>
        </div>

        <!-- Company panel -->
        <div class="jm-panel jm-hidden" id="jm-panel-company">
          <div id="jm-company-prompt" class="jm-company-prompt">
            <p>Enter a company name to research:</p>
            <div class="jm-company-input-row">
              <input type="text" id="jm-company-input" placeholder="e.g. Stripe" />
              <button id="jm-company-search">Go</button>
            </div>
            <div class="jm-serper-hint" id="jm-serper-hint">
              Tip: Add a Serper.dev key in Settings for live data.
            </div>
          </div>
          <div class="jm-loading jm-hidden" id="jm-company-loading">
            <div class="jm-spinner"></div>
            <span>Researching company…</span>
          </div>
          <div id="jm-company-content" class="jm-hidden"></div>
        </div>

        <!-- Cover letter overlay (sits on top of both panels) -->
        <div class="jm-cover-overlay jm-hidden" id="jm-cover-overlay">
          <div class="jm-cover-header">
            <div class="jm-cover-title" id="jm-cover-title">Cover Letter</div>
            <div class="jm-cover-header-btns">
              <button class="jm-icon-btn" id="jm-cover-copy" title="Copy to clipboard" aria-label="Copy to clipboard">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
                </svg>
              </button>
              <button class="jm-icon-btn" id="jm-cover-regen" title="Regenerate" aria-label="Regenerate">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
                </svg>
              </button>
              <button class="jm-icon-btn" id="jm-cover-close" title="Back" aria-label="Back to job list">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                </svg>
              </button>
            </div>
          </div>
          <div class="jm-loading jm-hidden" id="jm-cover-loading">
            <div class="jm-spinner"></div>
            <span>Writing your cover letter…</span>
          </div>
          <div class="jm-error jm-hidden" id="jm-cover-error"></div>
          <div class="jm-cover-body jm-hidden" id="jm-cover-body">
            <div class="jm-cover-text" id="jm-cover-text"></div>
            <div class="jm-cover-note">✏ Review and personalize before sending.</div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(el);

    // Header buttons
    el.querySelector('#jm-close').addEventListener('click', closeSidebar);
    el.querySelector('#jm-refresh').addEventListener('click', () => { analysisCache = null; runAnalysis(); });

    // Tabs
    el.querySelectorAll('.jm-tab').forEach(tab => {
      tab.addEventListener('click', () => switchTab(tab.dataset.tab));
    });

    // Company search
    const companyInput = el.querySelector('#jm-company-input');
    el.querySelector('#jm-company-search').addEventListener('click', () => runCompanyResearch(companyInput.value.trim()));
    companyInput.addEventListener('keydown', e => { if (e.key === 'Enter') runCompanyResearch(companyInput.value.trim()); });

    // Cover letter overlay buttons
    el.querySelector('#jm-cover-close').addEventListener('click', closeCoverOverlay);
    el.querySelector('#jm-cover-copy').addEventListener('click', copyCoverLetter);
    el.querySelector('#jm-cover-regen').addEventListener('click', () => { if (coverJob) openCoverOverlay(coverJob, coverFormat); });

    return el;
  }

  // ─── Sidebar lifecycle ────────────────────────────────────────────────────────

  function toggleSidebar() { sidebarOpen ? closeSidebar() : openSidebar(); }

  function openSidebar() {
    let sidebar = document.getElementById('jobmemo-sidebar');
    if (!sidebar) sidebar = createSidebar();
    sidebar.classList.add('jm-open');
    sidebarOpen = true;
    const fab = document.getElementById('jobmemo-trigger');
    if (fab) fab.style.setProperty('display', 'none', 'important');
    if (!analysisCache) runAnalysis();
  }

  function closeSidebar() {
    const sidebar = document.getElementById('jobmemo-sidebar');
    if (sidebar) sidebar.classList.remove('jm-open');
    sidebarOpen = false;
    const fab = document.getElementById('jobmemo-trigger');
    if (fab) fab.style.removeProperty('display');
  }

  function switchTab(tab) {
    document.querySelectorAll('.jm-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
    document.getElementById('jm-panel-jobs').classList.toggle('jm-hidden', tab !== 'jobs');
    document.getElementById('jm-panel-company').classList.toggle('jm-hidden', tab !== 'company');
  }

  // ─── Cover letter overlay ─────────────────────────────────────────────────────

  const FORMAT_LABELS = { note: 'Short Note', cover_letter: 'Cover Letter', cold_email: 'Cold Email' };

  async function openCoverOverlay(job, format = 'cover_letter') {
    coverJob    = job;
    coverFormat = format;
    const overlay  = document.getElementById('jm-cover-overlay');
    const loading  = document.getElementById('jm-cover-loading');
    const body     = document.getElementById('jm-cover-body');
    const textEl   = document.getElementById('jm-cover-text');
    const errorEl  = document.getElementById('jm-cover-error');
    const titleEl  = document.getElementById('jm-cover-title');

    titleEl.textContent = `${FORMAT_LABELS[format]} — ${job.title || 'Role'}`;
    overlay.classList.remove('jm-hidden');
    loading.classList.remove('jm-hidden');
    body.classList.add('jm-hidden');
    errorEl.classList.add('jm-hidden');

    const result = await sendMessage('GENERATE_COVER_LETTER', { job, format });

    loading.classList.add('jm-hidden');

    if (result.error) {
      errorEl.textContent = result.error;
      errorEl.classList.remove('jm-hidden');
      return;
    }

    textEl.textContent = result.text;
    body.classList.remove('jm-hidden');
  }

  function closeCoverOverlay() {
    document.getElementById('jm-cover-overlay').classList.add('jm-hidden');
    coverJob = null;
  }

  async function copyCoverLetter() {
    const text = document.getElementById('jm-cover-text')?.textContent || '';
    try {
      await navigator.clipboard.writeText(text);
      const btn = document.getElementById('jm-cover-copy');
      btn.textContent = '✓';
      setTimeout(() => { btn.textContent = '⎘'; }, 2000);
    } catch {}
  }

  // ─── Page → Markdown ──────────────────────────────────────────────────────────

  function pageToMarkdown() {
    const clone = document.body.cloneNode(true);
    ['script', 'style', 'nav', 'footer', 'header', 'iframe', 'noscript', '[aria-hidden="true"]']
      .forEach(sel => { try { clone.querySelectorAll(sel).forEach(el => el.remove()); } catch {} });

    if (typeof TurndownService !== 'undefined') {
      try {
        const td = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-' });
        td.remove(['script', 'style', 'head']);
        return td.turndown(clone.innerHTML).slice(0, 20000);
      } catch {}
    }
    return clone.innerText.replace(/\s{3,}/g, '\n\n').slice(0, 20000);
  }

  // ─── Analysis ─────────────────────────────────────────────────────────────────

  async function runAnalysis() {
    const loading = document.getElementById('jm-jobs-loading');
    const content = document.getElementById('jm-jobs-content');
    if (!loading || !content) return;

    loading.classList.remove('jm-hidden');
    content.classList.add('jm-hidden');
    content.innerHTML = '';
    closeCoverOverlay();

    const result = await sendMessage('ANALYZE_PAGE', { markdown: pageToMarkdown(), url: location.href });

    loading.classList.add('jm-hidden');
    content.classList.remove('jm-hidden');

    if (result.error) {
      content.innerHTML = `<div class="jm-error">${escHtml(result.error)}</div>`;
      return;
    }

    analysisCache = result;
    renderJobs(result);

    // Auto-save all matched jobs silently
    (result.jobs || []).forEach(job => sendMessage('SAVE_JOB', { job, sourceUrl: location.href }));

    // Research every unique company from job cards sequentially, using cache for repeats
    const companies = [...new Set(
      (result.jobs || []).map(j => j.company).filter(Boolean)
    )];
    const primaryCompany = result.company || companies[0] || null;

    if (primaryCompany) {
      const input = document.getElementById('jm-company-input');
      if (input) input.value = primaryCompany;
    }

    // Fire sequentially so we don't hammer the API
    (async () => {
      for (const company of companies) {
        if (company === primaryCompany) {
          document.getElementById('jm-company-prompt')?.classList.add('jm-hidden');
          const loading = document.getElementById('jm-company-loading');
          if (loading) {
            loading.classList.remove('jm-hidden');
            const span = loading.querySelector('span');
            if (span) span.textContent = 'Starting company research…';
          }
        }
        const data = await fetchCompanyData(company);
        if (data && !data.error) {
          patchCardsWithCompanyRating(company, data);
          // Populate Company tab for the primary company
          if (company === primaryCompany) {
            const prompt  = document.getElementById('jm-company-prompt');
            const loading = document.getElementById('jm-company-loading');
            const content = document.getElementById('jm-company-content');
            if (prompt && loading && content) {
              prompt.classList.add('jm-hidden');
              loading.classList.add('jm-hidden');
              content.innerHTML = '';
              content.classList.remove('jm-hidden');
              renderCompany(data, content);
            }
          }
        }
      }
    })();
  }

  // ─── Job rendering ─────────────────────────────────────────────────────────────

  function renderJobs(data) {
    const container = document.getElementById('jm-jobs-content');
    if (!container) return;

    const { jobs = [], recommendation } = data;

    if (!jobs.length) {
      container.innerHTML = `
        <div class="jm-empty">
          <div class="jm-empty-icon">🔍</div>
          <p>No matching jobs found on this page.</p>
          <small>${escHtml(recommendation) || 'Try navigating to a job listings page.'}</small>
        </div>`;
      return;
    }

    const sorted = [...jobs].sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0));

    container.innerHTML = `
      <div class="jm-summary">
        Found <strong>${jobs.length}</strong> matching role${jobs.length !== 1 ? 's' : ''}
        ${recommendation ? `<div class="jm-recommendation">${escHtml(recommendation)}</div>` : ''}
      </div>
      ${sorted.map(renderJobCard).join('')}
    `;

    container.querySelectorAll('.jm-job-card').forEach(card => {
      card.querySelector('.jm-job-header').addEventListener('click', e => {
        if (e.target.closest('.jm-write-btn')) return;
        card.classList.toggle('jm-expanded');
      });
    });

    container.querySelectorAll('.jm-write-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const job = JSON.parse(btn.closest('.jm-job-card').dataset.job); // dataset.job is auto-decoded from the HTML attribute
        openCoverOverlay(job, btn.dataset.format);
      });
    });
  }

  function jobKey(job) {
    return `${(job.title || '').toLowerCase()}|${(job.company || '').toLowerCase()}|${(job.location || '').toLowerCase()}`;
  }

  function renderJobCard(job) {
    const score       = job.matchScore ?? 0;
    const scoreColor  = score >= 80 ? '#22c55e' : score >= 60 ? '#f59e0b' : '#ef4444';
    const pClass      = { High: 'jm-priority-high', Medium: 'jm-priority-med', Low: 'jm-priority-low' }[job.priority] || '';
    const matchReasons= (job.matchReasons || []).map(r => `<li>${escHtml(r)}</li>`).join('');
    const missing     = (job.missingSkills || []).length
      ? `<div class="jm-detail-section"><strong>Gaps:</strong> ${escHtml(job.missingSkills.join(', '))}</div>` : '';
    const salary      = job.salaryRange ? `<span class="jm-salary">${escHtml(job.salaryRange)}</span>` : '';
    const highlights  = (job.highlights || []).map(h => `<li>${escHtml(h)}</li>`).join('');
    const viewLink    = job.url
      ? `<a class="jm-apply-btn" href="${escHtml(job.url)}" target="_blank" rel="noopener noreferrer">View Job →</a>` : '';
    const metaParts   = [job.company, job.location, job.type].filter(Boolean).map(escHtml).join(' · ');

    return `
      <div class="jm-job-card" data-key="${escHtml(jobKey(job))}" data-job="${escHtml(JSON.stringify(job))}">
        <div class="jm-job-header">
          <div class="jm-job-title-row">
            <div>
              <div class="jm-job-title">${escHtml(job.title || 'Untitled Role')}</div>
              <div class="jm-job-meta">${metaParts}</div>
            </div>
            <div class="jm-card-badges">
              <span class="jm-priority-badge ${pClass}">${escHtml(job.priority || 'Low')}</span>
            </div>
          </div>
          <div class="jm-score-bar-wrap">
            <div class="jm-score-bar">
              <div class="jm-score-fill" style="width:${score}%;background:${scoreColor}"></div>
            </div>
            <span class="jm-score-label" style="color:${scoreColor}">${score}%</span>
          </div>
        </div>

        <div class="jm-job-detail">
          ${salary}
          ${highlights ? `<div class="jm-detail-section"><strong>Key requirements:</strong><ul>${highlights}</ul></div>` : ''}
          ${matchReasons ? `<div class="jm-detail-section"><strong>Why it matches:</strong><ul>${matchReasons}</ul></div>` : ''}
          ${missing}
          <div class="jm-action-row">
            ${viewLink}
            <div class="jm-write-btns">
              <button class="jm-write-btn" data-format="note"         title="Short note — 100-150 words, for Easy Apply text boxes"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4z"/></svg>Note</button>
              <button class="jm-write-btn" data-format="cover_letter" title="Traditional cover letter — 250-300 words"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>Letter</button>
              <button class="jm-write-btn" data-format="cold_email"   title="Cold outreach email with subject line"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>Email</button>
            </div>
          </div>
        </div>
      </div>`;
  }

  // ─── Company research ──────────────────────────────────────────────────────────

  async function fetchCompanyData(name) {
    if (!name) return null;
    if (companyCache[name]) return companyCache[name];
    const result = await sendMessage('RESEARCH_COMPANY', { company: name });
    if (!result.error) companyCache[name] = result;
    return result;
  }

  async function runCompanyResearch(name) {
    if (!name) return;

    const loading = document.getElementById('jm-company-loading');
    const content = document.getElementById('jm-company-content');
    const prompt  = document.getElementById('jm-company-prompt');

    prompt.classList.add('jm-hidden');
    loading.classList.remove('jm-hidden');
    content.classList.add('jm-hidden');
    content.innerHTML = '';

    const result = await fetchCompanyData(name);
    loading.classList.add('jm-hidden');

    if (!result || result.error) {
      content.innerHTML = `<div class="jm-error">${escHtml(result?.error || 'No response')}</div>`;
      content.classList.remove('jm-hidden');
      prompt.classList.remove('jm-hidden');
      return;
    }

    content.classList.remove('jm-hidden');
    renderCompany(result, content);
    patchCardsWithCompanyRating(name, result);
  }

  function patchCardsWithCompanyRating(companyName, data) {
    const rating = data.overallRating;
    if (!rating) return;
    const color = rating >= 7 ? '#22c55e' : rating >= 5 ? '#f59e0b' : '#ef4444';

    document.querySelectorAll('.jm-job-card').forEach(card => {
      try {
        const job = JSON.parse(card.dataset.job);
        if ((job.company || '').toLowerCase() !== companyName.toLowerCase()) return;
        if (card.querySelector('.jm-company-chip')) return;
        const badges = card.querySelector('.jm-card-badges');
        if (!badges) return;
        const chip = document.createElement('span');
        chip.className = 'jm-company-chip';
        chip.title = `${data.verdict || 'Neutral'} — ${rating}/10`;
        chip.style.cssText = `color:${color};border-color:${color}`;
        chip.textContent = `${rating}/10`;
        badges.insertBefore(chip, badges.firstChild);
      } catch {}
    });
  }

  function ratingRing(rating, color) {
    const r = 24, circ = +(2 * Math.PI * r).toFixed(2);
    const offset = +(circ * (1 - rating / 10)).toFixed(2);
    return `<svg width="64" height="64" viewBox="0 0 64 64" style="display:block;overflow:visible">
      <circle cx="32" cy="32" r="${r}" fill="none" stroke="#1e1e2e" stroke-width="5"/>
      <circle cx="32" cy="32" r="${r}" fill="none" stroke="${color}" stroke-width="5"
        stroke-dasharray="${circ}" stroke-dashoffset="${offset}"
        stroke-linecap="round" transform="rotate(-90 32 32)"/>
      <text x="32" y="29" text-anchor="middle" fill="${color}" font-size="15" font-weight="800"
        font-family="-apple-system,BlinkMacSystemFont,sans-serif" dominant-baseline="middle">${rating}</text>
      <text x="32" y="43" text-anchor="middle" fill="#475569" font-size="9"
        font-family="-apple-system,BlinkMacSystemFont,sans-serif">/10</text>
    </svg>`;
  }

  function renderCompany(data, container) {
    const ratingColor = data.overallRating >= 7 ? '#22c55e' : data.overallRating >= 5 ? '#f59e0b' : '#ef4444';
    const verdictClass = {
      'Highly Recommended': 'jm-verdict-great',
      'Recommended':        'jm-verdict-good',
      'Neutral':            'jm-verdict-neutral',
      'Caution':            'jm-verdict-warn',
      'Avoid':              'jm-verdict-bad'
    }[data.verdict] || 'jm-verdict-neutral';

    const dims = [
      { key: 'productMarketFit', label: 'Product / PMF' },
      { key: 'financials',       label: 'Financials' },
      { key: 'founders',         label: 'Founders' },
      { key: 'growth',           label: 'Growth' },
      { key: 'stability',        label: 'Stability' }
    ];
    const dimRows = dims.map(({ key, label }) => {
      const d = (data.breakdown || {})[key];
      if (!d) return '';
      const c = d.score >= 7 ? '#22c55e' : d.score >= 5 ? '#f59e0b' : '#ef4444';
      return `<div class="jm-dim-row">
        <div class="jm-dim-header">
          <span class="jm-dim-label">${escHtml(label)}</span>
          <span class="jm-dim-score" style="color:${c}">${d.score}/10</span>
        </div>
        <div class="jm-score-bar"><div class="jm-score-fill" style="width:${d.score * 10}%;background:${c}"></div></div>
        <div class="jm-dim-summary">${escHtml(d.summary || '')}</div>
      </div>`;
    }).join('');

    const dataNote = data.dataSource === 'training_data'
      ? '<div class="jm-data-note">⚠ Based on training data — add a Serper.dev key in Settings for live results.</div>'
      : '';

    const prosHtml = (data.pros || []).map(p => `<span class="jm-pro-chip">✓ ${escHtml(p)}</span>`).join('');
    const consHtml = (data.cons || []).map(c => `<span class="jm-con-chip">✗ ${escHtml(c)}</span>`).join('');

    container.innerHTML = `
      <div class="jm-company-header">
        <div class="jm-company-top">
          <div class="jm-company-left">
            <div class="jm-company-name">${escHtml(data.company)}</div>
            <div class="jm-company-meta">
              ${data.stage && data.stage !== 'Unknown' ? `<span class="jm-chip">${escHtml(data.stage)}</span>` : ''}
              ${data.funding && data.funding !== 'Unknown' ? `<span class="jm-chip">💰 ${escHtml(data.funding)}</span>` : ''}
              ${data.employees && data.employees !== 'Unknown' ? `<span class="jm-chip">👥 ${escHtml(data.employees)}</span>` : ''}
            </div>
            <span class="jm-verdict ${verdictClass}">${escHtml(data.verdict || 'Neutral')}</span>
          </div>
          <div class="jm-company-right">${ratingRing(data.overallRating, ratingColor)}</div>
        </div>
      </div>
      ${dataNote}
      <div class="jm-breakdown">${dimRows}</div>
      ${data.summary ? `<div class="jm-company-summary">${escHtml(data.summary)}</div>` : ''}
      ${prosHtml || consHtml ? `<div class="jm-pros-cons">
        ${prosHtml ? `<div class="jm-pros"><div class="jm-pc-title">Strengths</div><div class="jm-pc-chips">${prosHtml}</div></div>` : ''}
        ${consHtml ? `<div class="jm-cons"><div class="jm-pc-title">Watch out</div><div class="jm-pc-chips">${consHtml}</div></div>` : ''}
      </div>` : ''}
      <button class="jm-research-again" id="jm-research-new">Research another company</button>
    `;

    container.querySelector('#jm-research-new').addEventListener('click', () => {
      container.classList.add('jm-hidden');
      document.getElementById('jm-company-prompt').classList.remove('jm-hidden');
      const input = document.getElementById('jm-company-input');
      input.value = '';
      input.focus();
    });
  }

  // ─── Message helper ────────────────────────────────────────────────────────────

  function sendMessage(type, payload = {}) {
    return new Promise(resolve => {
      chrome.runtime.sendMessage({ type, payload }, response => {
        if (chrome.runtime.lastError) resolve({ error: chrome.runtime.lastError.message });
        else resolve(response || { error: 'No response' });
      });
    });
  }

  // ─── Escape-to-close ───────────────────────────────────────────────────────

  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const overlay = document.getElementById('jm-cover-overlay');
    if (overlay && !overlay.classList.contains('jm-hidden')) {
      closeCoverOverlay();
      return;
    }
    if (sidebarOpen) closeSidebar();
  });

  // ─── Status push listener ─────────────────────────────────────────────────────

  chrome.runtime.onMessage.addListener((message) => {
    if (message.type !== 'STATUS') return;
    const { context, text } = message.payload;
    if (context === 'jobs') {
      const span = document.querySelector('#jm-jobs-loading span');
      if (span) span.textContent = text;
    } else if (context === 'company') {
      const loading = document.getElementById('jm-company-loading');
      if (!loading) return;
      loading.classList.remove('jm-hidden');
      document.getElementById('jm-company-prompt')?.classList.add('jm-hidden');
      const span = loading.querySelector('span');
      if (span) span.textContent = text;
    }
  });

  // ─── Init ──────────────────────────────────────────────────────────────────────

  (async () => {
    const { analyzeMode = 'auto', activatedDomains = [] } =
      await chrome.storage.local.get(['analyzeMode', 'activatedDomains']);

    _analyzeMode     = analyzeMode;
    _domainActivated = activatedDomains.includes(_hostname);

    if (_analyzeMode === 'off') return;

    const shouldAutoOpen = _analyzeMode === 'auto' || _domainActivated;
    watchNavigation(shouldAutoOpen);
    injectTriggerButton();
    if (shouldAutoOpen) openSidebar();
  })();

})();
