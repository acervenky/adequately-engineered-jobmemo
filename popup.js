// Popup script — resume upload, profile display, saved jobs count

(async function () {
  'use strict';

  const viewUpload   = document.getElementById('view-upload');
  const viewProfile  = document.getElementById('view-profile');
  const dropZone     = document.getElementById('drop-zone');
  const fileInput    = document.getElementById('file-input');
  const uploadStatus = document.getElementById('upload-status');
  const statusText   = document.getElementById('upload-status-text');
  const uploadError  = document.getElementById('upload-error');
  const openOptions  = document.getElementById('open-options');
  const btnReupload  = document.getElementById('btn-reupload');
  const btnOptions   = document.getElementById('btn-options');
  const savedLink    = document.getElementById('saved-link');
  const savedCount   = document.getElementById('saved-count');

  // ─── Wiring ───────────────────────────────────────────────────────────────

  openOptions.addEventListener('click', e => { e.preventDefault(); chrome.runtime.openOptionsPage(); });
  btnOptions.addEventListener('click', () => chrome.runtime.openOptionsPage());
  btnReupload.addEventListener('click', showUploadView);

  savedLink.href = chrome.runtime.getURL('saved.html');

  dropZone.addEventListener('click', (e) => {
    if (e.target.closest('label')) return; // label already triggers the input natively
    fileInput.click();
  });
  dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('drag-over'); });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
  dropZone.addEventListener('drop', e => {
    e.preventDefault();
    dropZone.classList.remove('drag-over');
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  });
  fileInput.addEventListener('change', () => { if (fileInput.files[0]) handleFile(fileInput.files[0]); });

  // ─── Page status + manual activate ───────────────────────────────────────

  const SUPPORTED_RE = [
    /linkedin\.com\/jobs/i,
    /indeed\.com/i,
    /glassdoor\.com\/job/i,
    /glassdoor\.com\/Jobs/i,
    /wellfound\.com/i,
    /jobs\.lever\.co/i,
    /boards\.greenhouse\.io/i,
    /myworkdayjobs\.com/i,
    /workatastartup\.com/i,
    /ashbyhq\.com/i
  ];

  async function checkPageStatus() {
    const dot  = document.getElementById('page-status-dot');
    const text = document.getElementById('page-status-text');
    const btn  = document.getElementById('activate-btn');

    let tab;
    try {
      [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    } catch {}

    const url = tab?.url || '';

    // Chrome internal pages — can never inject
    if (!url || url.startsWith('chrome://') || url.startsWith('chrome-extension://') || url.startsWith('about:') || url.startsWith('edge://')) {
      dot.className = 'page-status-dot error';
      text.textContent = 'Not available on browser pages';
      return;
    }

    const fullHostname = new URL(url).hostname;
    const hostname     = fullHostname.replace(/^www\./, '');
    const isSupported  = SUPPORTED_RE.some(r => r.test(url));

    const { analyzeMode = 'auto', activatedDomains = [] } =
      await chrome.storage.local.get(['analyzeMode', 'activatedDomains']);

    const isDomainActivated = activatedDomains.includes(fullHostname);

    if (analyzeMode === 'auto' && isSupported) {
      // Auto mode — always on for supported sites
      dot.className = 'page-status-dot active';
      text.textContent = `Auto-analyzing — ${hostname}`;

    } else if (analyzeMode === 'manual' && isSupported) {
      // Manual mode — show per-domain activation toggle
      if (isDomainActivated) {
        dot.className = 'page-status-dot active';
        text.textContent = `Active — ${hostname}`;
        btn.textContent = 'Deactivate';
        btn.classList.remove('hidden');
        btn.addEventListener('click', async () => {
          const { activatedDomains: ad = [] } = await chrome.storage.local.get('activatedDomains');
          await chrome.storage.local.set({ activatedDomains: ad.filter(h => h !== fullHostname) });
          dot.className = 'page-status-dot inactive';
          text.textContent = `Deactivated — ${hostname}`;
          btn.classList.add('hidden');
        });
      } else {
        dot.className = 'page-status-dot inactive';
        text.textContent = `Manual — ${hostname}`;
        btn.textContent = 'Activate here';
        btn.classList.remove('hidden');
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          btn.textContent = '…';
          const { activatedDomains: ad = [] } = await chrome.storage.local.get('activatedDomains');
          if (!ad.includes(fullHostname)) ad.push(fullHostname);
          await chrome.storage.local.set({ activatedDomains: ad });
          dot.className = 'page-status-dot active';
          text.textContent = `Activated — ${hostname}`;
          btn.classList.add('hidden');
        });
      }

    } else if (analyzeMode === 'off' && isSupported) {
      dot.className = 'page-status-dot inactive';
      text.textContent = `Sidebar off — ${hostname}`;

    } else {
      // Unsupported site — not in the manifest's static content_scripts list.
      // "Activate here" registers a persistent dynamic content script (scoped to
      // this origin) so it keeps working on reload/revisit, instead of a one-off
      // injection that relied on the temporary activeTab grant and forgot itself
      // the moment the tab navigated away.
      const scriptId = `dyn_${fullHostname.replace(/[^a-zA-Z0-9]/g, '_')}`;

      if (isDomainActivated) {
        dot.className = 'page-status-dot active';
        text.textContent = `Active — ${hostname}`;
        btn.textContent = 'Deactivate';
        btn.classList.remove('hidden');
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try { await chrome.scripting.unregisterContentScripts({ ids: [scriptId] }); } catch {}
          const { activatedDomains: ad = [] } = await chrome.storage.local.get('activatedDomains');
          await chrome.storage.local.set({ activatedDomains: ad.filter(h => h !== fullHostname) });
          dot.className = 'page-status-dot inactive';
          text.textContent = `Deactivated — ${hostname}`;
          btn.textContent = 'Activate here';
          btn.disabled = false;
        });
      } else {
        dot.className = 'page-status-dot inactive';
        text.textContent = hostname;
        btn.textContent = 'Activate here';
        btn.classList.remove('hidden');

        btn.addEventListener('click', async () => {
          btn.disabled = true;
          btn.textContent = '…';
          try {
            const origin = `https://${fullHostname}/*`;
            const granted = await chrome.permissions.request({ origins: [origin] });
            if (!granted) throw new Error('Permission denied for this site.');

            // Register so this site auto-activates on future visits, not just this tab.
            try { await chrome.scripting.unregisterContentScripts({ ids: [scriptId] }); } catch {}
            await chrome.scripting.registerContentScripts([{
              id: scriptId,
              matches: [origin],
              js: ['lib/turndown.js', 'content.js'],
              css: ['sidebar.css'],
              runAt: 'document_idle',
              persistAcrossSessions: true
            }]);

            const { activatedDomains: ad = [] } = await chrome.storage.local.get('activatedDomains');
            if (!ad.includes(fullHostname)) ad.push(fullHostname);
            await chrome.storage.local.set({ activatedDomains: ad });

            // Registration only applies to future loads — inject into the current tab too.
            await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['lib/turndown.js'] });
            await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
            await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ['sidebar.css'] });

            dot.className = 'page-status-dot active';
            text.textContent = `Activated — analyzing page…`;
            btn.textContent = 'Deactivate';
            btn.disabled = false;
          } catch (err) {
            dot.className = 'page-status-dot error';
            text.textContent = err.message.includes('Cannot access')
              ? 'Cannot inject into this page'
              : `Error: ${err.message}`;
            btn.disabled = false;
            btn.textContent = 'Activate here';
          }
        });
      }
    }
  }

  checkPageStatus();

  // ─── Init ─────────────────────────────────────────────────────────────────

  const [{ profile, profileUpdatedAt }, { jobs: saved = [] }] = await Promise.all([
    sendMessage('GET_PROFILE'),
    sendMessage('GET_SAVED_JOBS')
  ]);

  updateSavedCount(saved.length);

  if (profile) {
    renderProfile(profile, profileUpdatedAt);
  } else {
    showUploadView();
  }

  // ─── File handling ────────────────────────────────────────────────────────

  async function handleFile(file) {
    showError('');
    const ext = file.name.split('.').pop().toLowerCase();

    if (!['pdf', 'docx', 'txt'].includes(ext)) {
      showError('Unsupported format. Please upload a PDF, DOCX, or TXT file.');
      return;
    }

    setLoading(true, 'Reading file…');

    try {
      let text = '';

      if (ext === 'txt') {
        text = await readAsText(file);
      } else if (ext === 'pdf') {
        text = await extractPDF(file);
      } else if (ext === 'docx') {
        text = await extractDOCX(file);
      }

      if (!text || text.trim().length < 50) {
        throw new Error('Could not extract enough text. Try a different file format.');
      }

      setLoading(true, 'Building your profile with AI…');

      const result = await sendMessage('PARSE_RESUME', { text });
      if (result.error) throw new Error(result.error);

      renderProfile(result.profile, new Date().toISOString());
    } catch (err) {
      setLoading(false);
      showError(err.message || 'Something went wrong. Please try again.');
    }
  }

  // ─── File readers ─────────────────────────────────────────────────────────

  function readAsText(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = e => resolve(e.target.result);
      reader.onerror = () => reject(new Error('Failed to read file.'));
      reader.readAsText(file);
    });
  }

  async function extractPDF(file) {
    if (typeof pdfjsLib === 'undefined') {
      throw new Error('PDF.js not loaded. Re-run setup.ps1.');
    }
    pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('lib/pdf.worker.min.js');
    const buffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      pages.push(content.items.map(item => item.str).join(' '));
    }
    return pages.join('\n\n');
  }

  async function extractDOCX(file) {
    if (typeof mammoth === 'undefined') {
      throw new Error('Mammoth.js not loaded. Re-run setup.ps1.');
    }
    const buffer = await file.arrayBuffer();
    const result = await mammoth.extractRawText({ arrayBuffer: buffer });
    return result.value;
  }

  // ─── UI helpers ───────────────────────────────────────────────────────────

  function setLoading(on, msg = '') {
    uploadStatus.classList.toggle('hidden', !on);
    if (msg) statusText.textContent = msg;
  }

  function showError(msg) {
    uploadError.textContent = msg;
    uploadError.classList.toggle('hidden', !msg);
  }

  function showUploadView() {
    viewProfile.classList.add('hidden');
    viewUpload.classList.remove('hidden');
    setLoading(false);
    showError('');
    fileInput.value = '';
  }

  function updateSavedCount(n) {
    savedCount.textContent = n;
    savedCount.classList.toggle('has-items', n > 0);
  }

  function renderProfile(profile, updatedAt) {
    setLoading(false);
    viewUpload.classList.add('hidden');
    viewProfile.classList.remove('hidden');

    document.getElementById('profile-name').textContent = profile.name || 'Your Profile';
    document.getElementById('profile-title').textContent = profile.title || '';
    document.getElementById('profile-yoe').textContent =
      profile.yearsOfExperience ? `${profile.yearsOfExperience} yrs` : profile.preferences?.seniority || '';

    const metaParts = [profile.location, profile.preferences?.seniority, profile.preferences?.workStyle].filter(Boolean);
    document.getElementById('profile-meta').textContent = metaParts.join(' · ');

    const skillsList = document.getElementById('skills-list');
    skillsList.innerHTML = '';
    const allSkills = [
      ...(profile.skills?.technical || []).slice(0, 6),
      ...(profile.skills?.languages || []).slice(0, 4),
      ...(profile.skills?.tools || []).slice(0, 3)
    ].slice(0, 16);
    allSkills.forEach((skill, i) => {
      const chip = document.createElement('span');
      chip.className = 'skill-chip' + (i < 6 ? ' highlight' : '');
      chip.textContent = skill;
      skillsList.appendChild(chip);
    });

    const rolesList = document.getElementById('roles-list');
    rolesList.innerHTML = '';
    (profile.preferences?.targetRoles || []).slice(0, 5).forEach(role => {
      const chip = document.createElement('span');
      chip.className = 'role-chip';
      chip.textContent = role;
      rolesList.appendChild(chip);
    });

    document.getElementById('summary-text').textContent = profile.summary || '';
  }

  // ─── Message helper ───────────────────────────────────────────────────────

  function sendMessage(type, payload = {}) {
    return new Promise(resolve => {
      chrome.runtime.sendMessage({ type, payload }, response => {
        if (chrome.runtime.lastError) resolve({ error: chrome.runtime.lastError.message });
        else resolve(response || {});
      });
    });
  }

})();
