// Options page — BYO LLM config, optional Serper, profile management

(async function () {
  'use strict';

  // ─── Provider metadata ────────────────────────────────────────────────────

  const PROVIDERS = {
    anthropic: {
      keyPlaceholder: 'sk-ant-…',
      keyHint: 'Get yours at <strong>console.anthropic.com</strong>',
      models: [
        { value: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5 — fast & cheap (recommended)' },
        { value: 'claude-sonnet-4-6',         label: 'Claude Sonnet 4.6 — balanced' },
        { value: 'claude-opus-4-8',           label: 'Claude Opus 4.8 — most capable' },
        { value: '__custom__',                label: 'Custom model ID…' }
      ],
      defaultModel: 'claude-haiku-4-5-20251001',
      modelHint: 'Haiku is fast and cheap — great for job matching.'
    },
    openai: {
      keyPlaceholder: 'sk-…',
      keyHint: 'Get yours at <strong>platform.openai.com</strong>',
      models: [
        { value: 'gpt-4o-mini',   label: 'GPT-4o mini — fast & cheap (recommended)' },
        { value: 'gpt-4.1-mini',  label: 'GPT-4.1 mini — faster, cheaper' },
        { value: 'gpt-4o',        label: 'GPT-4o — more capable' },
        { value: 'gpt-4.1',       label: 'GPT-4.1 — latest flagship' },
        { value: '__custom__',    label: 'Custom model ID…' }
      ],
      defaultModel: 'gpt-4o-mini',
      modelHint: 'GPT-4o mini offers the best cost-to-performance ratio.'
    },
    gemini: {
      keyPlaceholder: 'AIza…',
      keyHint: 'Get yours at <strong>aistudio.google.com</strong>',
      models: [
        { value: 'gemini-2.5-flash',   label: 'Gemini 2.5 Flash — fast & free tier (recommended)' },
        { value: 'gemini-2.5-pro',     label: 'Gemini 2.5 Pro — more capable' },
        { value: 'gemini-2.0-flash',   label: 'Gemini 2.0 Flash' },
        { value: '__custom__',         label: 'Custom model ID…' }
      ],
      defaultModel: 'gemini-2.5-flash',
      modelHint: 'Gemini 2.5 Flash has a generous free tier.'
    },
    openrouter: {
      keyPlaceholder: 'sk-or-…',
      keyHint: 'Get yours at <strong>openrouter.ai</strong> — access 300+ models',
      models: [
        { value: 'google/gemini-2.5-flash',          label: 'Gemini 2.5 Flash — fast & cheap (recommended)' },
        { value: 'deepseek/deepseek-v4-pro',         label: 'DeepSeek V4 Pro — best value' },
        { value: 'google/gemini-2.5-pro',            label: 'Gemini 2.5 Pro — more capable' },
        { value: 'openai/gpt-4o-mini',               label: 'GPT-4o mini' },
        { value: 'meta-llama/llama-4-maverick',      label: 'Llama 4 Maverick' },
        { value: '__custom__',                        label: 'Custom model ID…' }
      ],
      defaultModel: 'google/gemini-2.5-flash',
      modelHint: 'Paste any OpenRouter model ID in the custom field — find them at openrouter.ai/models'
    },
    custom: {
      keyPlaceholder: 'your-api-key (or leave blank if none)',
      keyHint: 'API key for your endpoint (Bearer token). Leave blank if not required.',
      models: [{ value: '__custom__', label: 'Enter model ID below…' }],
      defaultModel: '__custom__',
      modelHint: 'Must be OpenAI-compatible (/v1/chat/completions).'
    }
  };

  // ─── DOM refs ─────────────────────────────────────────────────────────────

  const providerSelect   = document.getElementById('llm-provider');
  const baseUrlField     = document.getElementById('field-base-url');
  const baseUrlInput     = document.getElementById('llm-base-url');
  const customCorsWarn   = document.getElementById('custom-cors-warn');
  const llmKeyInput      = document.getElementById('llm-key');
  const keyHintEl        = document.getElementById('key-hint');
  const modelSelect      = document.getElementById('llm-model-select');
  const modelCustomInput = document.getElementById('llm-model-custom');
  const modelHintEl      = document.getElementById('model-hint');
  const saveLlmBtn       = document.getElementById('save-llm');
  const saveLlmMsg       = document.getElementById('save-llm-msg');
  const saveLlmError     = document.getElementById('save-llm-error');

  const serperInput  = document.getElementById('serper-key');
  const serperStatus = document.getElementById('serper-status');
  const saveSerperBtn= document.getElementById('save-serper');
  const saveSerperMsg= document.getElementById('save-serper-msg');

  const profileStatus  = document.getElementById('profile-status');
  const profileActions = document.getElementById('profile-actions');
  const clearProfileBtn= document.getElementById('clear-profile');

  // ─── Load saved settings ──────────────────────────────────────────────────

  const stored = await chrome.storage.local.get([
    'llmProvider', 'llmKey', 'llmModel', 'llmBaseUrl',
    'serperKey', 'profile', 'profileUpdatedAt', 'jobPreferences', 'analyzeMode'
  ]);

  if (stored.llmProvider) providerSelect.value = stored.llmProvider;
  if (stored.llmKey)      llmKeyInput.value    = stored.llmKey;
  if (stored.llmBaseUrl)  baseUrlInput.value   = stored.llmBaseUrl;

  updateProviderUI(providerSelect.value, stored.llmModel);
  updateSerperStatus(stored.serperKey);
  renderProfileStatus(stored.profile, stored.profileUpdatedAt);

  if (stored.serperKey) serperInput.value = stored.serperKey;

  // Analyze mode
  const modeVal = stored.analyzeMode || 'auto';
  const modeRadio = document.querySelector(`#analyze-mode input[value="${modeVal}"]`);
  if (modeRadio) modeRadio.checked = true;
  document.querySelectorAll('#analyze-mode input[type="radio"]').forEach(radio => {
    radio.addEventListener('change', async () => {
      await chrome.storage.local.set({ analyzeMode: radio.value });
    });
  });

  loadJobPreferences(stored.jobPreferences);

  // ─── Provider change ──────────────────────────────────────────────────────

  providerSelect.addEventListener('change', () => updateProviderUI(providerSelect.value));
  modelSelect.addEventListener('change', () => {
    modelCustomInput.style.display = modelSelect.value === '__custom__' ? 'block' : 'none';
  });

  function updateProviderUI(provider, savedModel) {
    const meta = PROVIDERS[provider] || PROVIDERS.anthropic;

    // Key placeholder / hint
    llmKeyInput.placeholder = meta.keyPlaceholder;
    keyHintEl.innerHTML = meta.keyHint;

    // Base URL visibility
    const needsUrl = provider === 'custom';
    baseUrlField.style.display = needsUrl ? 'block' : 'none';
    customCorsWarn.style.display = needsUrl ? 'block' : 'none';

    // Model dropdown
    modelSelect.innerHTML = meta.models
      .map(m => `<option value="${m.value}">${m.label}</option>`)
      .join('');

    if (savedModel && savedModel !== '__custom__') {
      const known = meta.models.find(m => m.value === savedModel);
      if (known) {
        modelSelect.value = savedModel;
      } else {
        // Saved model isn't in the dropdown — put it in custom
        const customOpt = modelSelect.querySelector('[value="__custom__"]');
        if (customOpt) {
          modelSelect.value = '__custom__';
          modelCustomInput.value = savedModel;
        }
      }
    } else if (!savedModel) {
      modelSelect.value = meta.defaultModel;
    }

    const isCustomModel = modelSelect.value === '__custom__';
    modelCustomInput.style.display = isCustomModel ? 'block' : 'none';

    modelHintEl.textContent = meta.modelHint;
  }

  // ─── Save LLM settings ────────────────────────────────────────────────────

  // ─── Test LLM connection ──────────────────────────────────────────────────

  document.getElementById('test-llm').addEventListener('click', async (e) => {
    const btn       = e.currentTarget;
    const resultEl  = document.getElementById('test-result');

    btn.disabled    = true;
    btn.textContent = 'Testing…';
    resultEl.className = 'test-result hidden';

    // Save current values to storage so background.js can use them during test
    const provider  = providerSelect.value;
    const key       = llmKeyInput.value.trim();
    const baseUrl   = baseUrlInput.value.trim().replace(/\/$/, '');
    const isCustomM = modelSelect.value === '__custom__';
    const model     = isCustomM ? modelCustomInput.value.trim() : modelSelect.value;

    if (!key) {
      showTestResult(false, 'Enter an API key first.');
      btn.disabled = false;
      btn.textContent = 'Test Connection';
      return;
    }

    await chrome.storage.local.set({ llmProvider: provider, llmKey: key, llmModel: model, llmBaseUrl: baseUrl });

    const result = await new Promise(resolve => {
      chrome.runtime.sendMessage({ type: 'TEST_LLM', payload: {} }, r => {
        if (chrome.runtime.lastError) resolve({ success: false, error: chrome.runtime.lastError.message });
        else resolve(r || { success: false, error: 'No response' });
      });
    });

    showTestResult(result.success, result.success
      ? `Connected ✓  Model replied: "${result.response}"`
      : result.error
    );

    btn.disabled    = false;
    btn.textContent = 'Test Connection';
  });

  function showTestResult(ok, msg) {
    const el = document.getElementById('test-result');
    el.className   = `test-result ${ok ? 'success' : 'failure'}`;
    el.innerHTML   = `<span class="test-icon">${ok ? '✓' : '✗'}</span><span class="test-detail">${msg}</span>`;
  }

  // ─── Save LLM settings ────────────────────────────────────────────────────

  saveLlmBtn.addEventListener('click', async () => {
    saveLlmMsg.classList.add('hidden');
    saveLlmError.classList.add('hidden');

    const provider  = providerSelect.value;
    const key       = llmKeyInput.value.trim();
    const baseUrl   = baseUrlInput.value.trim().replace(/\/$/, '');
    const isCustomM = modelSelect.value === '__custom__';
    const model     = isCustomM ? modelCustomInput.value.trim() : modelSelect.value;

    if (!key && provider !== 'custom') {
      showLlmError('API key is required.');
      return;
    }
    if (provider === 'custom' && !baseUrl) {
      showLlmError('Base URL is required for custom provider.');
      return;
    }
    if (provider === 'custom' && !model) {
      showLlmError('Model ID is required for custom provider.');
      return;
    }

    // Request optional host permission only for fully-custom endpoints
    if (provider === 'custom') {
      try {
        await chrome.permissions.request({ origins: ['<all_urls>'] });
      } catch {}
    }

    await chrome.storage.local.set({ llmProvider: provider, llmKey: key, llmModel: model, llmBaseUrl: baseUrl });
    saveLlmMsg.classList.remove('hidden');
    setTimeout(() => saveLlmMsg.classList.add('hidden'), 3000);
  });

  function showLlmError(msg) {
    saveLlmError.textContent = msg;
    saveLlmError.classList.remove('hidden');
  }

  // ─── Visibility toggles ───────────────────────────────────────────────────

  document.querySelectorAll('.btn-toggle-vis').forEach(btn => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.target);
      input.type = input.type === 'password' ? 'text' : 'password';
    });
  });

  // ─── Serper ───────────────────────────────────────────────────────────────

  saveSerperBtn.addEventListener('click', async () => {
    const key = serperInput.value.trim();
    await chrome.storage.local.set({ serperKey: key });
    updateSerperStatus(key);
    saveSerperMsg.classList.remove('hidden');
    setTimeout(() => saveSerperMsg.classList.add('hidden'), 3000);
  });

  function updateSerperStatus(key) {
    if (key) {
      serperStatus.textContent = '✓ Serper key saved — live company research enabled';
      serperStatus.className = 'serper-status active';
    } else {
      serperStatus.textContent = 'No key set — company research will use AI training data only';
      serperStatus.className = 'serper-status inactive';
    }
  }

  // ─── Profile ──────────────────────────────────────────────────────────────

  clearProfileBtn.addEventListener('click', async () => {
    if (!confirm('Clear your saved resume profile? You\'ll need to re-upload your resume.')) return;
    await chrome.storage.local.remove(['profile', 'profileUpdatedAt']);
    renderProfileStatus(null, null);
  });

  // ─── Job Preferences ─────────────────────────────────────────────────────

  function loadJobPreferences(prefs) {
    if (!prefs) return;
    if (prefs.currency)     document.getElementById('pref-currency').value     = prefs.currency;
    if (prefs.salaryMin)    document.getElementById('pref-salary-min').value   = prefs.salaryMin;
    if (prefs.salaryPeriod) document.getElementById('pref-salary-period').value = prefs.salaryPeriod;
    if (prefs.locations)    document.getElementById('pref-locations').value    = prefs.locations;
    if (Array.isArray(prefs.workType)) {
      document.querySelectorAll('#pref-work-type input[type="checkbox"]').forEach(cb => {
        cb.checked = prefs.workType.includes(cb.value);
      });
    }
  }

  document.getElementById('save-prefs').addEventListener('click', async () => {
    const salaryMin = document.getElementById('pref-salary-min').value.trim();
    const prefs = {
      currency:     document.getElementById('pref-currency').value,
      salaryMin:    salaryMin ? Number(salaryMin) : null,
      salaryPeriod: document.getElementById('pref-salary-period').value,
      workType:     [...document.querySelectorAll('#pref-work-type input:checked')].map(cb => cb.value),
      locations:    document.getElementById('pref-locations').value.trim()
    };
    await chrome.storage.local.set({ jobPreferences: prefs });
    const msg = document.getElementById('save-prefs-msg');
    msg.classList.remove('hidden');
    setTimeout(() => msg.classList.add('hidden'), 3000);
  });

  function renderProfileStatus(profile, updatedAt) {
    if (!profile) {
      profileStatus.innerHTML = '<div class="no-profile">No profile found. Upload your resume via the extension popup.</div>';
      profileActions.classList.add('hidden');
      return;
    }

    const meta = [
      profile.yearsOfExperience && `${profile.yearsOfExperience} yrs exp`,
      profile.preferences?.seniority,
      profile.location
    ].filter(Boolean);

    profileStatus.innerHTML = `
      <div class="profile-card">
        <div class="profile-card-name">${profile.name || 'Your Profile'}</div>
        <div class="profile-card-title">${profile.title || ''}</div>
        <div class="profile-card-meta">${meta.join(' · ')}</div>
        ${updatedAt ? `<div class="profile-updated">Updated: ${new Date(updatedAt).toLocaleString()}</div>` : ''}
      </div>`;

    profileActions.classList.remove('hidden');
  }

})();
