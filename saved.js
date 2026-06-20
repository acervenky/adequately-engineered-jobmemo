// Saved jobs dashboard

(async function () {
  'use strict';

  // ─── State ────────────────────────────────────────────────────────────────

  let allJobs = [];
  let filtered = [];
  let companyResearch = {};

  // ─── DOM refs ─────────────────────────────────────────────────────────────

  const searchInput    = document.getElementById('search-input');
  const clearSearch    = document.getElementById('clear-search');
  const filterPriority = document.getElementById('filter-priority');
  const filterStatus   = document.getElementById('filter-status');
  const sortBy         = document.getElementById('sort-by');
  const jobList        = document.getElementById('job-list');
  const emptyState     = document.getElementById('empty-state');
  const noResults      = document.getElementById('no-results');
  const totalBadge     = document.getElementById('total-badge');
  const statsStrip     = document.getElementById('stats-strip');
  const exportBtn      = document.getElementById('export-btn');

  // ─── Load ─────────────────────────────────────────────────────────────────

  async function load() {
    const { savedJobs = [], companyResearch: cr = {} } = await chrome.storage.local.get(['savedJobs', 'companyResearch']);
    allJobs = savedJobs;
    companyResearch = cr;
    updateStats();
    applyFilters();
  }

  // ─── Filters & sort ───────────────────────────────────────────────────────

  function applyFilters() {
    const q        = searchInput.value.trim().toLowerCase();
    const priority = filterPriority.value;
    const status   = filterStatus.value;
    const sort     = sortBy.value;

    filtered = allJobs.filter(job => {
      if (priority && job.priority !== priority) return false;
      if (status   && job.status   !== status)   return false;
      if (q) {
        const haystack = `${job.title} ${job.company} ${job.location}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    const [field, dir] = sort.split('_');
    filtered.sort((a, b) => {
      let va = a[field], vb = b[field];
      if (field === 'company') { va = (va || '').toLowerCase(); vb = (vb || '').toLowerCase(); }
      if (field === 'userRating') { va = va ?? -1; vb = vb ?? -1; }
      if (va === undefined || va === null) va = '';
      if (vb === undefined || vb === null) vb = '';
      if (va < vb) return dir === 'asc' ? -1 : 1;
      if (va > vb) return dir === 'asc' ? 1 : -1;
      return 0;
    });

    render();
  }

  // ─── Stats strip ──────────────────────────────────────────────────────────

  function updateStats() {
    const total  = allJobs.length;
    const counts = {
      High:         allJobs.filter(j => j.priority === 'High').length,
      Medium:       allJobs.filter(j => j.priority === 'Medium').length,
      applied:      allJobs.filter(j => j.status === 'applied').length,
      interviewing: allJobs.filter(j => j.status === 'interviewing').length,
      offer:        allJobs.filter(j => j.status === 'offer').length
    };

    totalBadge.textContent = `${total} job${total !== 1 ? 's' : ''}`;

    statsStrip.innerHTML = [
      counts.High         ? `<div class="stat-pill high"><span class="stat-num">${counts.High}</span> High match</div>` : '',
      counts.Medium       ? `<div class="stat-pill medium"><span class="stat-num">${counts.Medium}</span> Medium match</div>` : '',
      counts.applied      ? `<div class="stat-pill applied"><span class="stat-num">${counts.applied}</span> Applied</div>` : '',
      counts.interviewing ? `<div class="stat-pill interview"><span class="stat-num">${counts.interviewing}</span> Interviewing</div>` : '',
      counts.offer        ? `<div class="stat-pill offer"><span class="stat-num">${counts.offer}</span> Offer</div>` : ''
    ].join('');
  }

  // ─── Render ───────────────────────────────────────────────────────────────

  function render() {
    jobList.innerHTML = '';
    emptyState.classList.toggle('hidden', allJobs.length > 0);
    noResults.classList.toggle('hidden', allJobs.length === 0 || filtered.length > 0);

    if (!filtered.length) return;

    filtered.forEach(job => {
      const card = buildCard(job);
      jobList.appendChild(card);
    });
  }

  function buildCard(job) {
    const score      = job.matchScore ?? 0;
    const scoreClass = score >= 80 ? 'high' : score >= 60 ? 'medium' : 'low';
    const scoreColor = score >= 80 ? '#22c55e' : score >= 60 ? '#f59e0b' : '#ef4444';
    const pClass     = { High: 'priority-high', Medium: 'priority-medium', Low: 'priority-low' }[job.priority] || 'priority-low';
    const sClass     = `status-${job.status || 'saved'}`;
    const sLabel     = { saved: 'Saved', applied: 'Applied', interviewing: 'Interviewing', offer: 'Offer 🎉', rejected: 'Rejected' }[job.status] || 'Saved';

    const savedDate  = job.savedAt ? new Date(job.savedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    const stale      = staleness(job.savedAt, job.status);
    const metaParts  = [job.company, job.location, job.type].filter(Boolean);

    const companyData = companyResearch[(job.company || '').toLowerCase()];
    const companyChip = companyData?.overallRating != null ? (() => {
      const r = companyData.overallRating;
      const color = r >= 7 ? '#22c55e' : r >= 5 ? '#f59e0b' : '#ef4444';
      const src = companyData.dataSource === 'live_search'
        ? '<span style="color:#34d399;font-size:7px;vertical-align:middle">●</span>'
        : '<span style="color:#818cf8;font-size:7px;vertical-align:middle">●</span>';
      return `<span class="jc-company-chip" style="color:${color};border-color:${color}" title="${escHtml(companyData.verdict || '')}">${src} ${r}/10</span>`;
    })() : '';

    const companyPanel = companyData ? buildCompanyPanel(companyData) : '';

    const matchReasons = (job.matchReasons || []).map(r => `<li>${escHtml(r)}</li>`).join('');
    const missingSkills= (job.missingSkills || []).map(s => `<span class="jc-pill gap">${escHtml(s)}</span>`).join('');
    const highlights   = (job.highlights || []).map(h => `<li>${escHtml(h)}</li>`).join('');

    const sourceUrl = job.sourceUrl || job.url || job.pageUrl || '';
    const sourceLink = sourceUrl
      ? `<a class="jc-source-link" href="${escHtml(sourceUrl)}" target="_blank" rel="noopener">↗ View Job</a>`
      : '';

    const stars = [1, 2, 3, 4, 5].map(n =>
      `<span class="star ${(job.userRating || 0) >= n ? 'active' : ''}" data-star="${n}" role="button" tabindex="0" aria-label="Rate ${n} star${n !== 1 ? 's' : ''}">★</span>`
    ).join('');

    const card = document.createElement('div');
    card.className = 'job-card';
    card.dataset.id = job.id;

    card.innerHTML = `
      <div class="jc-summary">
        <div>
          <div class="jc-title">${escHtml(job.title || 'Untitled Role')}</div>
          <div class="jc-meta">${metaParts.map(escHtml).join('<span class="sep">·</span>')}</div>
        </div>
        <div class="jc-right">
          <div class="jc-score ${scoreClass}">${score}%</div>
          <div class="jc-badges">
            <span class="priority-badge ${pClass}">${escHtml(job.priority || 'Low')}</span>
            <span class="status-badge ${sClass}">${sLabel}</span>
            ${companyChip}
            ${stale ? `<span class="jc-stale ${stale.cls}" title="${stale.tip}">${stale.label}</span>` : ''}
          </div>
        </div>
      </div>

      <div class="jc-score-bar-row">
        <div class="jc-score-bar">
          <div class="jc-score-fill" style="width:${score}%;background:${scoreColor}"></div>
        </div>
      </div>

      <div class="jc-detail">
        <div class="jc-detail-inner">

          <div class="jc-quick-bar">
            <select class="status-select">
              ${['saved','applied','interviewing','offer','rejected'].map(s =>
                `<option value="${s}" ${job.status === s ? 'selected' : ''}>${
                  { saved:'Saved', applied:'Applied', interviewing:'Interviewing', offer:'Offer', rejected:'Rejected' }[s]
                }</option>`
              ).join('')}
            </select>
            ${sourceLink}
            <div class="jc-bar-sep"></div>
            <div class="star-rating">${stars}</div>
            <button class="jc-delete" title="Remove" aria-label="Remove this job">🗑</button>
          </div>

          ${matchReasons ? `<div>
            <div class="jc-section-label">Why it matches</div>
            <ul class="jc-match-list">${matchReasons}</ul>
          </div>` : ''}

          ${missingSkills ? `<div>
            <div class="jc-section-label">Skill gaps</div>
            <div class="jc-pills">${missingSkills}</div>
          </div>` : ''}

          ${highlights ? `<div class="jc-highlights">
            <div class="jc-section-label">Key requirements</div>
            <ul>${highlights}</ul>
          </div>` : ''}

          ${companyPanel}

          <textarea class="jc-notes" placeholder="Notes — interview prep, contacts, deadlines…">${escHtml(job.notes || '')}</textarea>

        </div>
      </div>
    `;

    // Expand/collapse on summary click
    card.querySelector('.jc-summary').addEventListener('click', () => {
      card.classList.toggle('expanded');
    });

    // Company research toggle
    const coPanel = card.querySelector('.jc-company-panel');
    if (coPanel) {
      coPanel.querySelector('.jc-company-toggle').addEventListener('click', () => {
        coPanel.classList.toggle('open');
      });
    }

    // Status change
    card.querySelector('.status-select').addEventListener('change', async e => {
      await updateJob(job.id, { status: e.target.value });
      // Update badge in place
      const badge = card.querySelector('.status-badge');
      const newStatus = e.target.value;
      badge.className = `status-badge status-${newStatus}`;
      badge.textContent = { saved:'Saved', applied:'Applied', interviewing:'Interviewing', offer:'Offer 🎉', rejected:'Rejected' }[newStatus];
      updateStats();
    });

    // Star rating
    card.querySelectorAll('.star').forEach(star => {
      const rate = async () => {
        const rating = parseInt(star.dataset.star, 10);
        await updateJob(job.id, { userRating: rating });
        card.querySelectorAll('.star').forEach((s, i) => {
          s.classList.toggle('active', i < rating);
        });
      };
      star.addEventListener('click', rate);
      star.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); rate(); }
      });
    });

    // Notes auto-save on blur
    const notesEl = card.querySelector('.jc-notes');
    notesEl.addEventListener('blur', async () => {
      await updateJob(job.id, { notes: notesEl.value });
    });

    // Delete
    card.querySelector('.jc-delete').addEventListener('click', async e => {
      e.stopPropagation();
      if (!confirm('Remove this job from your saved list?')) return;
      await deleteJob(job.id);
      allJobs = allJobs.filter(j => j.id !== job.id);
      card.remove();
      updateStats();
      emptyState.classList.toggle('hidden', allJobs.length > 0);
    });

    return card;
  }

  // ─── Company research panel ───────────────────────────────────────────────

  function buildCompanyPanel(data) {
    const r = data.overallRating ?? 0;
    const rColor = r >= 7 ? '#22c55e' : r >= 5 ? '#f59e0b' : '#ef4444';
    const src = data.dataSource === 'live_search'
      ? '<span style="color:#34d399;font-size:7px;vertical-align:middle">●</span> Live data'
      : '<span style="color:#818cf8;font-size:7px;vertical-align:middle">●</span> AI training data';
    const verdictClass = {
      'Highly Recommended': 'verdict-great',
      'Recommended':        'verdict-good',
      'Neutral':            'verdict-neutral',
      'Caution':            'verdict-warn',
      'Avoid':              'verdict-bad'
    }[data.verdict] || 'verdict-neutral';

    const dims = [
      { key: 'productMarketFit', label: 'PMF' },
      { key: 'financials',       label: 'Financials' },
      { key: 'founders',         label: 'Founders' },
      { key: 'growth',           label: 'Growth' },
      { key: 'stability',        label: 'Stability' }
    ];
    const dimRows = dims.map(({ key, label }) => {
      const d = (data.breakdown || {})[key];
      if (!d) return '';
      const c = d.score >= 7 ? '#22c55e' : d.score >= 5 ? '#f59e0b' : '#ef4444';
      return `<div class="jc-dim-row">
        <span class="jc-dim-label">${label}</span>
        <div class="jc-dim-bar"><div class="jc-dim-fill" style="width:${d.score*10}%;background:${c}"></div></div>
        <span class="jc-dim-score" style="color:${c}">${d.score}/10</span>
        <span class="jc-dim-summary">${escHtml(d.summary || '')}</span>
      </div>`;
    }).join('');

    const prosChips = (data.pros || []).map(p => `<span class="jc-pc-chip jc-pro-chip">✓ ${escHtml(p)}</span>`).join('');
    const consChips = (data.cons || []).map(c => `<span class="jc-pc-chip jc-con-chip">✗ ${escHtml(c)}</span>`).join('');
    const meta = [
      data.stage && data.stage !== 'Unknown' ? data.stage : null,
      data.funding && data.funding !== 'Unknown' ? `💰 ${data.funding}` : null,
      data.employees && data.employees !== 'Unknown' ? `👥 ${data.employees}` : null
    ].filter(Boolean).map(m => `<span class="jc-co-chip">${escHtml(m)}</span>`).join('');

    return `
      <div class="jc-company-panel">
        <div class="jc-company-toggle">
          <span class="jc-toggle-label">Company research</span>
          <span class="jc-toggle-line"></span>
          <div class="jc-co-preview">
            <span class="jc-verdict ${verdictClass}">${escHtml(data.verdict || 'Neutral')}</span>
            <span class="jc-co-overall" style="color:${rColor}">${r}/10</span>
            <span class="jc-data-src">${src}</span>
          </div>
          <span class="jc-toggle-icon">▾</span>
        </div>
        <div class="jc-co-body">
          ${meta ? `<div class="jc-co-meta">${meta}</div>` : ''}
          ${data.summary ? `<p class="jc-co-summary">${escHtml(data.summary)}</p>` : ''}
          ${dimRows ? `<div class="jc-dims">${dimRows}</div>` : ''}
          ${prosChips || consChips ? `<div class="jc-co-proscons">
            ${prosChips ? `<div class="jc-co-pros"><div class="jc-pc-title">Strengths</div><div class="jc-pc-chips">${prosChips}</div></div>` : ''}
            ${consChips ? `<div class="jc-co-cons"><div class="jc-pc-title">Watch out</div><div class="jc-pc-chips">${consChips}</div></div>` : ''}
          </div>` : ''}
        </div>
      </div>`;
  }

  // ─── Storage helpers ──────────────────────────────────────────────────────

  async function updateJob(id, updates) {
    const job = allJobs.find(j => j.id === id);
    if (!job) return;
    Object.assign(job, updates);
    await chrome.storage.local.set({ savedJobs: allJobs });
  }

  async function deleteJob(id) {
    allJobs = allJobs.filter(j => j.id !== id);
    await chrome.storage.local.set({ savedJobs: allJobs });
  }

  // ─── Export ───────────────────────────────────────────────────────────────

  exportBtn.addEventListener('click', () => {
    const rows = [
      ['Title', 'Company', 'Location', 'Type', 'Match %', 'Priority', 'Status', 'My Rating', 'Salary', 'Source URL', 'Saved Date', 'Notes']
    ];
    allJobs.forEach(j => rows.push([
      j.title || '',
      j.company || '',
      j.location || '',
      j.type || '',
      j.matchScore ?? '',
      j.priority || '',
      j.status || '',
      j.userRating ?? '',
      j.salaryRange || '',
      j.sourceUrl || j.url || j.pageUrl || '',
      j.savedAt ? new Date(j.savedAt).toLocaleDateString() : '',
      (j.notes || '').replace(/\n/g, ' ')
    ]));

    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = `jobmemo-saved-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  });

  // ─── Filter listeners ─────────────────────────────────────────────────────

  searchInput.addEventListener('input', () => {
    clearSearch.classList.toggle('hidden', !searchInput.value);
    applyFilters();
  });
  clearSearch.addEventListener('click', () => {
    searchInput.value = '';
    clearSearch.classList.add('hidden');
    applyFilters();
  });
  filterPriority.addEventListener('change', applyFilters);
  filterStatus.addEventListener('change', applyFilters);
  sortBy.addEventListener('change', applyFilters);

  // ─── Stale indicator ─────────────────────────────────────────────────────

  function staleness(savedAt, status) {
    if (!savedAt) return null;
    const ageDays = Math.floor((Date.now() - new Date(savedAt).getTime()) / 86_400_000);
    if (ageDays < 7) return null; // fresh — no indicator
    // Only flag jobs still sitting at "saved" (not yet acted on)
    if (ageDays >= 30 && status === 'saved') {
      return { label: `⚠ ${ageDays}d old`, cls: 'jc-stale-danger', tip: 'This job was saved over a month ago and may be closed.' };
    }
    if (ageDays >= 14 && status === 'saved') {
      return { label: `${ageDays}d old`, cls: 'jc-stale-warn', tip: 'This job is two weeks old — worth checking if it\'s still open.' };
    }
    return null;
  }

  // ─── Utility ──────────────────────────────────────────────────────────────

  function escHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ─── Boot ─────────────────────────────────────────────────────────────────

  await load();

})();
