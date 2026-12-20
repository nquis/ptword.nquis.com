(function () {
  'use strict';

  const DATA = window.PASSAPORTE_DATA;
  const CONJ = window.PT_CONJUGATIONS || {};
  const CONJ_TIMINGS = window.PT_CONJ_TIMINGS || {};
  if (!DATA || !Array.isArray(DATA.verbs)) {
    console.error('Passaporte verb data failed to load.');
    return;
  }
  const QUIZ_MATCHER = window.PTQuizMatcher
    ? window.PTQuizMatcher.createMatcher(DATA.verbs)
    : null;

  const PRONOUNS = ['eu', 'tu', 'ele / ela / você', 'nós', 'eles / elas / vocês'];
  const SPOKEN_PRONOUNS = ['eu', 'tu', 'ele', 'nós', 'eles'];
  const TENSES = [
    { key: 'presente',   label: 'Presente',   desc: 'Şimdiki / Geniş Zaman (Presente do Indicativo)' },
    { key: 'passado',    label: 'Passado',    desc: 'Görülen Geçmiş Zaman (Pretérito Perfeito Simples)' },
    { key: 'imperfeito', label: 'Imperfeito', desc: 'Şimdiki Zamanın Hikâyesi (Pretérito Imperfeito)' },
    { key: 'futuro',     label: 'Futuro',     desc: 'Yakın Gelecek Zaman (ir + mastar)' }
  ];
  const TENSE_BY_KEY = new Map(TENSES.map((t) => [t.key, t]));
  const HAS_SPEECH = typeof window !== 'undefined' && 'speechSynthesis' in window;

  const TOTAL_VERBS = DATA.verbs.length; // 240
  const VERB_BY_ID = new Map(DATA.verbs.map((v) => [v.id, v]));
  const COOKIE_LEARNED = 'ptword_learned';
  const COOKIE_PREFS = 'ptword_prefs';
  const COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // 1 year

  /* ==================== COOKIE STORAGE (COMPACT 240-BIT BITMASK) ==================== */
  const Storage = {
    cookiesEnabled: true,

    _getCookie(name) {
      const prefix = name + '=';
      const parts = document.cookie ? document.cookie.split('; ') : [];
      for (let i = 0; i < parts.length; i++) {
        if (parts[i].indexOf(prefix) === 0) {
          return decodeURIComponent(parts[i].slice(prefix.length));
        }
      }
      return null;
    },

    _setCookie(name, value, maxAge = COOKIE_MAX_AGE) {
      document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAge}; SameSite=Lax`;
    },

    checkCookies() {
      try {
        this._setCookie('ptword_probe', '1', 60);
        const ok = this._getCookie('ptword_probe') === '1';
        if (ok) this._setCookie('ptword_probe', '', 0);
        this.cookiesEnabled = ok;
      } catch {
        this.cookiesEnabled = false;
      }
      return this.cookiesEnabled;
    },

    encodeBitmask(learnedSet) {
      const byteLen = Math.ceil(TOTAL_VERBS / 8); // 30 bytes -> 40 Base64 chars
      const bytes = new Uint8Array(byteLen);
      learnedSet.forEach((id) => {
        if (id >= 0 && id < TOTAL_VERBS) {
          bytes[id >> 3] |= 1 << (id & 7);
        }
      });
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    },

    decodeBitmask(str) {
      const set = new Set();
      if (!str) return set;
      try {
        let b64 = str.replace(/-/g, '+').replace(/_/g, '/');
        while (b64.length % 4) b64 += '=';
        const bin = atob(b64);
        for (let i = 0; i < bin.length; i++) {
          const byte = bin.charCodeAt(i);
          if (!byte) continue;
          for (let b = 0; b < 8; b++) {
            if (byte & (1 << b)) {
              const id = (i << 3) + b;
              if (id < TOTAL_VERBS) set.add(id);
            }
          }
        }
      } catch (e) {
        console.warn('Could not decode learned bitmask:', e);
      }
      return set;
    },

    loadLearned() {
      let raw = this._getCookie(COOKIE_LEARNED);
      if (raw === null && !this.cookiesEnabled) {
        try { raw = localStorage.getItem(COOKIE_LEARNED); } catch {}
      }
      return this.decodeBitmask(raw);
    },

    saveLearned(learnedSet) {
      const encoded = this.encodeBitmask(learnedSet);
      this._setCookie(COOKIE_LEARNED, encoded);
      if (!this.cookiesEnabled) {
        try { localStorage.setItem(COOKIE_LEARNED, encoded); } catch {}
      }
    },

    clearLearned() {
      this._setCookie(COOKIE_LEARNED, '', 0);
      try { localStorage.removeItem(COOKIE_LEARNED); } catch {}
    },

    loadPrefs() {
      let raw = this._getCookie(COOKIE_PREFS);
      if (raw === null && !this.cookiesEnabled) {
        try { raw = localStorage.getItem(COOKIE_PREFS); } catch {}
      }
      try {
        const parsed = raw ? JSON.parse(raw) : {};
        return {
          chapter: Number.isInteger(parsed.chapter) ? parsed.chapter : 0,
          shuffle: Boolean(parsed.shuffle)
        };
      } catch {
        return { chapter: 0, shuffle: false };
      }
    },

    savePrefs(prefs) {
      const val = JSON.stringify(prefs);
      this._setCookie(COOKIE_PREFS, val);
      if (!this.cookiesEnabled) {
        try { localStorage.setItem(COOKIE_PREFS, val); } catch {}
      }
    }
  };

  /* ==================== EUROPEAN PORTUGUESE AUDIO PLAYER ==================== */
  const AudioPlayer = {
    audio: null,
    activeBtn: null,
    audioCtx: null,
    activeSource: null,
    spriteCache: new Map(), // slug -> Promise<AudioBuffer>
    playToken: 0,

    _getAudioContext() {
      if (!this.audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx) this.audioCtx = new Ctx();
      }
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        this.audioCtx.resume().catch(() => {});
      }
      return this.audioCtx;
    },

    _loadSpriteBuffer(slug) {
      if (this.spriteCache.has(slug)) return this.spriteCache.get(slug);
      const ctx = this._getAudioContext();
      if (!ctx) return Promise.reject(new Error('No AudioContext'));
      const url = `assets/audio/conj/${slug}.mp3`;
      const p = fetch(url)
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.arrayBuffer();
        })
        .then((buf) => ctx.decodeAudioData(buf))
        .catch((err) => {
          this.spriteCache.delete(slug);
          throw err;
        });
      // Cap cache at 24 decoded sprites to keep mobile RAM lean
      if (this.spriteCache.size >= 24) {
        const oldestKey = this.spriteCache.keys().next().value;
        this.spriteCache.delete(oldestKey);
      }
      this.spriteCache.set(slug, p);
      return p;
    },

    prefetchConjugation(slug) {
      if (!slug || !CONJ_TIMINGS[slug]) return;
      if (this.spriteCache.has(slug)) return;
      // Only decode if AudioContext already exists; otherwise just warm browser HTTP cache
      if (this.audioCtx) {
        this._loadSpriteBuffer(slug).catch(() => {});
      } else {
        fetch(`assets/audio/conj/${slug}.mp3`).catch(() => {});
      }
    },

    stop() {
      this.playToken++;
      if (this.audio) {
        this.audio.pause();
        this.audio.currentTime = 0;
      }
      if (this.activeSource) {
        try { this.activeSource.onended = null; this.activeSource.stop(); } catch {}
        this.activeSource = null;
      }
      if ('speechSynthesis' in window) {
        try { window.speechSynthesis.cancel(); } catch {}
      }
      if (this.activeBtn) {
        this.activeBtn.classList.remove('is-playing');
        this.activeBtn = null;
      }
    },

    play(verb, btnEl) {
      this.stop();
      if (btnEl) {
        this.activeBtn = btnEl;
        btnEl.classList.add('is-playing');
      }

      const finish = () => {
        if (this.activeBtn === btnEl && btnEl) {
          btnEl.classList.remove('is-playing');
          this.activeBtn = null;
        }
      };

      const speakFallback = () => {
        if (!('speechSynthesis' in window)) {
          finish();
          return;
        }
        try {
          const utter = new SpeechSynthesisUtterance(verb.pt);
          utter.lang = 'pt-PT';
          utter.rate = 0.9;
          const voices = window.speechSynthesis.getVoices() || [];
          const ptPT = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('pt-pt'));
          const ptAny = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('pt'));
          if (ptPT) utter.voice = ptPT;
          else if (ptAny) utter.voice = ptAny;
          utter.onend = finish;
          utter.onerror = finish;
          window.speechSynthesis.speak(utter);
        } catch {
          finish();
        }
      };

      try {
        const audio = new Audio(verb.audio);
        this.audio = audio;
        audio.onended = finish;
        audio.onerror = speakFallback;
        const p = audio.play();
        if (p && typeof p.catch === 'function') {
          p.catch(speakFallback);
        }
      } catch {
        speakFallback();
      }
    },

    playConjugation(slug, tenseKey, pronounIdx, fallbackText, targetEl) {
      this.stop();
      const token = this.playToken;
      if (targetEl) {
        this.activeBtn = targetEl;
        targetEl.classList.add('is-playing');
      }

      const finish = () => {
        if (this.playToken !== token) return;
        if (this.activeBtn === targetEl && targetEl) {
          targetEl.classList.remove('is-playing');
          this.activeBtn = null;
        }
      };

      const timings = CONJ_TIMINGS[slug] && CONJ_TIMINGS[slug][tenseKey];
      const slice = timings && timings[pronounIdx];
      if (!slice || !Array.isArray(slice) || slice.length < 2) {
        this.speakText(fallbackText, targetEl);
        return;
      }

      const start = Math.max(0, slice[0]);
      const duration = Math.max(0.15, slice[1] - start);
      const ctx = this._getAudioContext();
      if (!ctx) {
        this.speakText(fallbackText, targetEl);
        return;
      }

      this._loadSpriteBuffer(slug)
        .then((audioBuffer) => {
          if (this.playToken !== token) return;
          const src = ctx.createBufferSource();
          src.buffer = audioBuffer;
          src.connect(ctx.destination);
          this.activeSource = src;
          src.onended = () => {
            if (this.activeSource === src) this.activeSource = null;
            finish();
          };
          const safeDur = Math.min(duration, Math.max(0.05, audioBuffer.duration - start));
          src.start(0, start, safeDur);
        })
        .catch(() => {
          if (this.playToken !== token) return;
          this.speakText(fallbackText, targetEl);
        });
    },

    speakText(text, targetEl) {
      this.stop();
      if (!HAS_SPEECH || !text) return;
      if (targetEl) {
        this.activeBtn = targetEl;
        targetEl.classList.add('is-playing');
      }
      const finish = () => {
        if (this.activeBtn === targetEl && targetEl) {
          targetEl.classList.remove('is-playing');
          this.activeBtn = null;
        }
      };
      try {
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = 'pt-PT';
        utter.rate = 0.88;
        const voices = window.speechSynthesis.getVoices() || [];
        const ptPT = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('pt-pt'));
        const ptAny = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('pt'));
        if (ptPT) utter.voice = ptPT;
        else if (ptAny) utter.voice = ptAny;
        utter.onend = finish;
        utter.onerror = finish;
        window.speechSynthesis.speak(utter);
      } catch {
        finish();
      }
    }
  };

  /* ==================== APP STATE ==================== */
  Storage.checkCookies();
  const prefs = Storage.loadPrefs();

  const state = {
    learned: Storage.loadLearned(), // Set of verb IDs (0..239)
    chapter: prefs.chapter,         // 0 = all chapters, 1..12 = specific chapter
    shuffle: prefs.shuffle,         // false = default book order (1->240), true = shuffled
    queue: [],                      // Ordered array of verb IDs currently in study deck
    repeatIds: new Set(),           // Verbs user clicked "Daha değil!" on in this session
    animating: false,
    mode: 'cards',                  // 'cards' | 'quiz'
    activeTense: 'presente',        // 'presente' | 'passado' | 'imperfeito' | 'futuro'
    quiz: {
      phase: 'empty',               // 'empty' | 'question' | 'feedback' | 'summary'
      totalLearnedAtStart: 0,
      queue: [],
      index: 0,
      answered: 0,
      correct: 0,
      wrong: 0,
      streak: 0,
      bestStreak: 0,
      missedIds: [],
      restoredIds: new Set(),
      hintShown: false,
      lastResult: null
    },
    lastAction: null,               // { type: 'learned'|'repeat', verbId, prevQueue }
    undoTimer: null,
    user: null,                     // { id, email, name, avatarUrl } when signed in
    googleClientId: null,
    authConfigured: false,
    syncState: 'idle',              // 'idle' | 'syncing' | 'synced' | 'error'
    gsiInitialized: false
  };

  /* ==================== DOM REFS ==================== */
  const el = {
    deckStage: document.getElementById('deck-stage'),
    stack: document.getElementById('card-stack'),
    completeCard: document.getElementById('complete-card'),
    completeTitle: document.getElementById('complete-title'),
    completeDesc: document.getElementById('complete-desc'),
    btnCompleteChapters: document.getElementById('btn-complete-chapters'),
    btnCompleteReset: document.getElementById('btn-complete-reset'),

    tabModeCards: document.getElementById('tab-mode-cards'),
    tabModeQuiz: document.getElementById('tab-mode-quiz'),
    quizLearnedBadge: document.getElementById('quiz-learned-badge'),

    quizStage: document.getElementById('quiz-stage'),
    quizEmpty: document.getElementById('quiz-empty'),
    quizEmptyTitle: document.getElementById('quiz-empty-title'),
    quizEmptyDesc: document.getElementById('quiz-empty-desc'),
    btnQuizEmptyCards: document.getElementById('btn-quiz-empty-cards'),
    btnQuizEmptyAll: document.getElementById('btn-quiz-empty-all'),

    quizQuestion: document.getElementById('quiz-question'),
    qCounter: document.getElementById('q-counter'),
    qStreak: document.getElementById('q-streak'),
    qChapter: document.getElementById('q-chapter'),
    qVerb: document.getElementById('q-verb'),
    btnQuizAudio: document.getElementById('btn-quiz-audio'),
    btnQuizHint: document.getElementById('btn-quiz-hint'),
    btnQuizFinish: document.getElementById('btn-quiz-finish'),
    quizForm: document.getElementById('quiz-form'),
    quizInput: document.getElementById('quiz-input'),
    quizHintPreview: document.getElementById('quiz-hint-preview'),
    qHintImg: document.getElementById('q-hint-img'),
    qHintTitle: document.getElementById('q-hint-title'),
    qHintSub: document.getElementById('q-hint-sub'),

    quizFeedback: document.getElementById('quiz-feedback'),
    btnQuizFinishFb: document.getElementById('btn-quiz-finish-fb'),
    fbStamp: document.getElementById('fb-stamp'),
    fbVerb: document.getElementById('fb-verb'),
    fbUserChip: document.getElementById('fb-user-chip'),
    fbNote: document.getElementById('fb-note'),
    fbTr: document.getElementById('fb-tr'),
    fbEn: document.getElementById('fb-en'),
    fbImg: document.getElementById('fb-img'),
    btnFbAudio: document.getElementById('btn-fb-audio'),

    quizSummary: document.getElementById('quiz-summary'),
    sumSeal: document.getElementById('sum-seal'),
    sumPct: document.getElementById('sum-pct'),
    sumSealSub: document.getElementById('sum-seal-sub'),
    sumTitle: document.getElementById('sum-title'),
    sumSub: document.getElementById('sum-sub'),
    sumCorrect: document.getElementById('sum-correct'),
    sumWrong: document.getElementById('sum-wrong'),
    sumStreak: document.getElementById('sum-streak'),
    sumMissedSec: document.getElementById('sum-missed-sec'),
    sumMissedHdr: document.getElementById('sum-missed-hdr'),
    sumMissedList: document.getElementById('sum-missed-list'),

    quizQControls: document.getElementById('quiz-q-controls'),
    btnQuizSkip: document.getElementById('btn-quiz-skip'),
    btnQuizCheck: document.getElementById('btn-quiz-check'),
    quizFbControls: document.getElementById('quiz-fb-controls'),
    btnFbKeep: document.getElementById('btn-fb-keep'),
    btnQuizNext: document.getElementById('btn-quiz-next'),
    quizSumControls: document.getElementById('quiz-sum-controls'),
    btnSumCards: document.getElementById('btn-sum-cards'),
    btnSumRetry: document.getElementById('btn-sum-retry'),

    brandSub: document.getElementById('brand-sub'),
    btnBrand: document.getElementById('btn-brand'),
    btnShuffle: document.getElementById('btn-shuffle'),
    shuffleLabel: document.getElementById('shuffle-label'),
    btnChapters: document.getElementById('btn-chapters'),
    chaptersBtnLabel: document.getElementById('chapters-btn-label'),
    btnStats: document.getElementById('btn-stats'),
    statCounter: document.getElementById('stat-counter'),
    btnAccount: document.getElementById('btn-account'),
    avatarGuestIco: document.getElementById('avatar-guest-ico'),
    headerAvatarImg: document.getElementById('header-avatar-img'),
    headerSyncDot: document.getElementById('header-sync-dot'),
    progressFill: document.getElementById('progress-fill'),
    progressRole: document.getElementById('progress-bar-role'),

    controlsArea: document.getElementById('controls-area'),
    btnNotYet: document.getElementById('btn-not-yet'),
    btnLearned: document.getElementById('btn-learned'),
    hintText: document.getElementById('hint-text'),
    btnUndo: document.getElementById('btn-undo'),

    modal: document.getElementById('chapters-modal'),
    btnCloseModal: document.getElementById('btn-close-modal'),
    authLoggedOut: document.getElementById('auth-logged-out'),
    authLoggedIn: document.getElementById('auth-logged-in'),
    googleSigninBtn: document.getElementById('google-signin-btn'),
    authUnconfigured: document.getElementById('auth-unconfigured'),
    modalAvatarImg: document.getElementById('modal-avatar-img'),
    modalAvatarFallback: document.getElementById('modal-avatar-fallback'),
    modalUserName: document.getElementById('modal-user-name'),
    modalUserEmail: document.getElementById('modal-user-email'),
    btnLogout: document.getElementById('btn-logout'),
    syncStatusLine: document.getElementById('sync-status-line'),
    modalStatBig: document.getElementById('modal-stat-big'),
    modalStatPct: document.getElementById('modal-stat-pct'),
    modalStatFill: document.getElementById('modal-stat-fill'),
    modalRemaining: document.getElementById('modal-remaining'),
    modalRepeat: document.getElementById('modal-repeat'),
    storageBadge: document.getElementById('storage-badge'),
    segDefault: document.getElementById('seg-default'),
    segShuffle: document.getElementById('seg-shuffle'),
    chaptersList: document.getElementById('chapters-list'),

    btnResetAsk: document.getElementById('btn-reset-ask'),
    resetConfirm: document.getElementById('reset-confirm'),
    btnResetCancel: document.getElementById('btn-reset-cancel'),
    btnResetYes: document.getElementById('btn-reset-yes'),
    toast: document.getElementById('toast')
  };

  /* ==================== HELPERS ==================== */
  function shuffleArray(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function getScopeVerbs() {
    if (state.chapter === 0) return DATA.verbs;
    return DATA.verbs.filter((v) => v.ch === state.chapter);
  }

  function buildQueue() {
    const unlearned = getScopeVerbs()
      .filter((v) => !state.learned.has(v.id))
      .map((v) => v.id);
    state.queue = state.shuffle ? shuffleArray(unlearned) : unlearned;
  }

  let toastTimeout = null;
  function showToast(msg) {
    clearTimeout(toastTimeout);
    el.toast.textContent = msg;
    el.toast.classList.remove('hidden');
    toastTimeout = setTimeout(() => el.toast.classList.add('hidden'), 2200);
  }

  const preloadedImgs = new Set();
  function preloadUpcoming() {
    const upcoming = state.queue.slice(0, 5);
    upcoming.forEach((id) => {
      const v = VERB_BY_ID.get(id);
      if (v && !preloadedImgs.has(v.img)) {
        preloadedImgs.add(v.img);
        const im = new Image();
        im.src = v.img;
      }
    });
  }

  function escapeHtml(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* ==================== RENDERING ==================== */
  function updateHeaderAndStats() {
    const scopeVerbs = getScopeVerbs();
    const scopeTotal = scopeVerbs.length;
    const scopeLearned = scopeVerbs.filter((v) => state.learned.has(v.id)).length;
    const pct = scopeTotal > 0 ? Math.round((scopeLearned / scopeTotal) * 100) : 100;

    el.statCounter.textContent = `${scopeLearned} / ${scopeTotal}`;
    el.quizLearnedBadge.textContent = String(scopeLearned);
    if (state.mode === 'quiz' && state.quiz.queue.length > 0) {
      const qPct = Math.round((state.quiz.answered / state.quiz.queue.length) * 100);
      el.progressFill.style.width = `${qPct}%`;
      el.progressRole.setAttribute('aria-valuemax', String(state.quiz.queue.length));
      el.progressRole.setAttribute('aria-valuenow', String(state.quiz.answered));
    } else {
      el.progressFill.style.width = `${pct}%`;
      el.progressRole.setAttribute('aria-valuemax', String(scopeTotal));
      el.progressRole.setAttribute('aria-valuenow', String(scopeLearned));
    }

    if (state.chapter === 0) {
      el.brandSub.textContent = `${TOTAL_VERBS} Fiil • A1/A2`;
      el.chaptersBtnLabel.textContent = 'Bölümler';
    } else {
      const chObj = DATA.chapters.find((c) => c.id === state.chapter);
      el.brandSub.textContent = chObj ? `Bölüm ${chObj.id}: ${chObj.titleTr}` : `Bölüm ${state.chapter}`;
      el.chaptersBtnLabel.textContent = `Bölüm ${state.chapter}`;
    }

    el.btnShuffle.classList.toggle('is-active', state.shuffle);
    el.btnShuffle.setAttribute('aria-pressed', String(state.shuffle));
    el.shuffleLabel.textContent = state.shuffle ? 'Karışık' : 'Karıştır';

    el.segDefault.classList.toggle('active', !state.shuffle);
    el.segShuffle.classList.toggle('active', state.shuffle);

    // Update modal stats (always show global progress in summary card)
    const totalLearned = state.learned.size;
    const totalPct = Math.round((totalLearned / TOTAL_VERBS) * 100);
    el.modalStatBig.textContent = `${totalLearned} / ${TOTAL_VERBS}`;
    el.modalStatPct.textContent = `Fiil öğrenildi • %${totalPct} tamamlandı`;
    el.modalStatFill.style.width = `${totalPct}%`;
    el.modalRemaining.textContent = `Kalan: ${TOTAL_VERBS - totalLearned} fiil`;
    el.modalRepeat.textContent = `Tekrar kuyruğu: ${state.repeatIds.size}`;
    if (state.user) {
      el.storageBadge.textContent = '☁️ Bulut DB Kayıtlı';
      el.storageBadge.classList.add('is-cloud');
      el.btnResetAsk.textContent = '↺ İlerlemeyi Sıfırla (Bulut & Cookie)';
    } else {
      el.storageBadge.textContent = Storage.cookiesEnabled ? '🍪 Cookie Kayıtlı' : '💾 Yerel Kayıt';
      el.storageBadge.classList.remove('is-cloud');
      el.btnResetAsk.textContent = "↺ İlerlemeyi Sıfırla (Cookie'yi Temizle)";
    }
    updateAuthUI();
  }

  function updateAuthUI() {
    if (state.user) {
      el.btnAccount.classList.add('is-signed-in');
      el.headerSyncDot.classList.remove('hidden', 'is-syncing', 'is-error');
      if (state.syncState === 'syncing') el.headerSyncDot.classList.add('is-syncing');
      else if (state.syncState === 'error') el.headerSyncDot.classList.add('is-error');

      if (state.user.avatarUrl) {
        el.headerAvatarImg.src = state.user.avatarUrl;
        el.headerAvatarImg.classList.remove('hidden');
        el.avatarGuestIco.classList.add('hidden');
        el.modalAvatarImg.src = state.user.avatarUrl;
        el.modalAvatarImg.classList.remove('hidden');
        el.modalAvatarFallback.classList.add('hidden');
      } else {
        el.headerAvatarImg.classList.add('hidden');
        el.avatarGuestIco.classList.remove('hidden');
        el.modalAvatarImg.classList.add('hidden');
        el.modalAvatarFallback.textContent = (state.user.name || state.user.email || 'U').charAt(0).toUpperCase();
        el.modalAvatarFallback.classList.remove('hidden');
      }

      el.modalUserName.textContent = state.user.name || 'Kullanıcı';
      el.modalUserEmail.textContent = state.user.email || '';
      el.authLoggedOut.classList.add('hidden');
      el.authLoggedIn.classList.remove('hidden');

      if (state.syncState === 'syncing') {
        el.syncStatusLine.textContent = '⟳ Bulut veritabanına kaydediliyor...';
      } else if (state.syncState === 'error') {
        el.syncStatusLine.textContent = "⚠️ Çevrimdışı — ilerleme geçici olarak Cookie'de";
      } else {
        el.syncStatusLine.textContent = '☁️ Bulut veritabanı (Cloudflare D1) ile senkronize';
      }
    } else {
      el.btnAccount.classList.remove('is-signed-in');
      el.headerAvatarImg.classList.add('hidden');
      el.avatarGuestIco.classList.remove('hidden');
      el.headerSyncDot.classList.add('hidden');
      el.authLoggedIn.classList.add('hidden');
      el.authLoggedOut.classList.remove('hidden');

      if (state.authConfigured && state.googleClientId) {
        el.googleSigninBtn.classList.remove('hidden');
        el.authUnconfigured.classList.add('hidden');
        CloudSync.renderGoogleButton();
      } else {
        el.googleSigninBtn.classList.add('hidden');
        el.authUnconfigured.classList.remove('hidden');
      }
    }
  }

  const SPEAKER_SVG = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
      <path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>
    </svg>`;
  const SPEAKER_MINI_SVG = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
    </svg>`;
  const FLIP_SVG = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8"></path>
      <path d="M3 3v5h5"></path>
    </svg>`;

  function formatConjugationCell(cell) {
    if (!cell) return { html: '—', text: '', isLong: false };
    const prefix = cell[0] || '';
    const highlight = cell[1] || '';
    const kind = cell[2] || 'r';
    const suffix = cell[3] || '';
    const plain = prefix + highlight + suffix;

    let html = '';
    if (kind === 'f') {
      html = (prefix ? `<span class="end-aux">${escapeHtml(prefix)}</span>` : '')
        + escapeHtml(highlight);
    } else if (kind === 'i') {
      html = escapeHtml(prefix) + `<span class="end-irreg">${escapeHtml(highlight)}</span>`;
    } else {
      html = escapeHtml(prefix) + `<span class="end-reg">${escapeHtml(highlight)}</span>`;
    }

    if (suffix) {
      if (suffix.startsWith('-')) {
        const spaceIdx = suffix.indexOf(' ');
        if (spaceIdx > 0) {
          html += `<span class="end-pron">${escapeHtml(suffix.slice(0, spaceIdx))}</span>${escapeHtml(suffix.slice(spaceIdx))}`;
        } else {
          html += `<span class="end-pron">${escapeHtml(suffix)}</span>`;
        }
      } else {
        html += escapeHtml(suffix);
      }
    }

    return { html, text: plain, isLong: plain.length >= 16 };
  }

  function renderConjugationBody(card, verb, tenseKey) {
    const data = CONJ[verb.slug];
    if (!data) return;

    const tenseInfo = TENSE_BY_KEY.get(tenseKey) || TENSES[0];
    const rows = (data.tenses && data.tenses[tenseInfo.key]) || [];

    card.querySelectorAll('.tense-tab').forEach((tab) => {
      const active = tab.dataset.tense === tenseInfo.key;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
    });

    const descEl = card.querySelector('.tense-desc');
    if (descEl) {
      if (tenseInfo.key === 'futuro' && verb.slug === 'ir') {
        descEl.textContent = 'Gelecek Zaman (Futuro Simples)';
      } else {
        descEl.textContent = tenseInfo.desc;
      }
    }

    const hasRowAudio = Boolean(CONJ_TIMINGS[verb.slug] || HAS_SPEECH);
    const noteEl = card.querySelector('.conj-note');
    if (noteEl) {
      let noteText = data.note || '';
      if (noteText.includes('Passado') && tenseInfo.key !== 'passado') {
        noteText = hasRowAudio ? 'Satıra dokunarak çekimli telaffuzu dinleyebilirsiniz' : '';
      } else if (!noteText && hasRowAudio) {
        noteText = 'Satıra dokunarak çekimli telaffuzu dinleyebilirsiniz';
      }
      noteEl.textContent = noteText;
      noteEl.classList.toggle('hidden', !noteText);
    }

    const listEl = card.querySelector('.conj-list');
    if (!listEl) return;

    listEl.innerHTML = PRONOUNS.map((pronoun, idx) => {
      const cell = rows[idx] || null;
      const formatted = formatConjugationCell(cell);
      if (!cell) {
        return `
          <div class="conj-row is-empty">
            <span class="conj-pronoun">${pronoun}</span>
            <span class="conj-form is-dash">—</span>
          </div>
        `;
      }
      const isImpersonal = ['haver', 'chover', 'nevar', 'doer', 'apetecer', 'acontecer'].includes(verb.slug);
      const spoken = isImpersonal ? formatted.text : `${SPOKEN_PRONOUNS[idx]} ${formatted.text}`;
      const audioChip = hasRowAudio
        ? `<span class="conj-audio" aria-hidden="true">${SPEAKER_MINI_SVG}</span>`
        : '';
      return `
        <button type="button" class="conj-row" data-tense="${tenseInfo.key}" data-idx="${idx}" data-speak="${escapeHtml(spoken)}" aria-label="${escapeHtml(pronoun)} ${escapeHtml(formatted.text)} telaffuzunu dinle">
          <span class="conj-pronoun">${pronoun}</span>
          <span class="conj-form ${formatted.isLong ? 'is-long' : ''}">${formatted.html}</span>
          ${audioChip}
        </button>
      `;
    }).join('');

    listEl.querySelectorAll('button.conj-row').forEach((rowBtn) => {
      rowBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      rowBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const tKey = rowBtn.dataset.tense;
        const pIdx = parseInt(rowBtn.dataset.idx, 10);
        const phrase = rowBtn.dataset.speak;
        AudioPlayer.playConjugation(verb.slug, tKey, pIdx, phrase, rowBtn);
      });
    });
  }

  function toggleCardFlip(card, forceState) {
    if (!card || state.animating) return;
    AudioPlayer.stop();
    const nextFlipped = typeof forceState === 'boolean'
      ? forceState
      : !card.classList.contains('is-flipped');
    card.classList.toggle('is-flipped', nextFlipped);
    card.setAttribute('aria-expanded', String(nextFlipped));
    if (nextFlipped) {
      const verb = VERB_BY_ID.get(parseInt(card.dataset.verbId, 10));
      if (verb) AudioPlayer.prefetchConjugation(verb.slug);
    }
  }

  function createCardElement(verb, layerClass) {
    const ptCls = verb.pt.length >= 12 ? 'pt-sm' : verb.pt.length >= 9 ? 'pt-md' : '';
    const trCls = verb.tr.length >= 22 ? 'tr-sm' : '';
    const enCls = verb.en.length >= 22 ? 'en-sm' : '';
    const conjData = CONJ[verb.slug];
    const hasConj = Boolean(conjData);

    const card = document.createElement('article');
    card.className = `verb-card ${layerClass}`;
    card.dataset.verbId = String(verb.id);

    const frontPillsHtml = `
      <div class="card-bottom-pills">
        <button type="button" class="audio-btn" aria-label="${escapeHtml(verb.pt)} telaffuzunu dinle">
          ${SPEAKER_SVG}
          <span>Dinle</span>
        </button>
        ${hasConj ? `
          <button type="button" class="flip-btn is-primary" data-flip-action="open" aria-label="${escapeHtml(verb.pt)} fiil çekimlerini göster">
            ${FLIP_SVG}
            <span>Çekimler</span>
          </button>
        ` : ''}
      </div>
    `;

    let backFaceHtml = '';
    if (layerClass === 'is-active' && hasConj) {
      const badgeCls = `badge-${conjData.badgeKind || 'reg'}`;
      const shortTr = verb.tr.split('/')[0].trim();
      const tabsHtml = TENSES.map((t) => `
        <button type="button" class="tense-tab ${t.key === state.activeTense ? 'active' : ''}" role="tab" aria-selected="${t.key === state.activeTense}" data-tense="${t.key}">
          ${t.label}
        </button>
      `).join('');

      backFaceHtml = `
        <div class="card-face card-back" aria-label="${escapeHtml(verb.pt)} fiil çekimleri">
          <div class="back-header">
            <div class="verb-type-badge ${badgeCls}">${escapeHtml(conjData.badge)}</div>
            <div class="back-title-row">
              <span class="back-verb-pt">${escapeHtml(verb.pt)}</span>
              <span class="back-verb-sep">•</span>
              <span class="back-verb-tr">${escapeHtml(shortTr)}</span>
            </div>
          </div>

          <div class="tense-tabs" role="tablist" aria-label="Fiil zamanları">
            ${tabsHtml}
          </div>
          <div class="tense-desc"></div>

          <div class="conj-list"></div>
          <div class="conj-note"></div>

          <div class="card-bottom-pills">
            <button type="button" class="flip-btn" data-flip-action="close" aria-label="Kartın ön yüzüne dön">
              ${FLIP_SVG}
              <span>Ön yüze dön</span>
            </button>
          </div>
        </div>
      `;
    }

    card.innerHTML = `
      <div class="swipe-stamp stamp-yes" aria-hidden="true">ÖĞRENDİM ✓</div>
      <div class="swipe-stamp stamp-no" aria-hidden="true">DAHA DEĞİL!</div>
      <div class="card-inner">
        <div class="card-face card-front">
          <div class="card-ch-tag">Chapter ${verb.ch} • ${escapeHtml(verb.chTitle)}</div>
          <div class="verb-pt ${ptCls}">${escapeHtml(verb.pt)}</div>
          <div class="verb-tr ${trCls}">${escapeHtml(verb.tr)}</div>
          <div class="verb-en ${enCls}">${escapeHtml(verb.en)}</div>
          <div class="card-art">
            <img src="${verb.img}" alt="${escapeHtml(verb.pt)} — ${escapeHtml(verb.tr)}" draggable="false">
          </div>
          ${frontPillsHtml}
        </div>
        ${backFaceHtml}
      </div>
    `;

    const audioBtn = card.querySelector('.audio-btn');
    if (audioBtn) {
      audioBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      audioBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        AudioPlayer.play(verb, audioBtn);
      });
    }

    card.querySelectorAll('.flip-btn').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => e.stopPropagation());
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleCardFlip(card);
      });
    });

    if (layerClass === 'is-active') {
      if (hasConj) {
        renderConjugationBody(card, verb, state.activeTense);
        card.querySelectorAll('.tense-tab').forEach((tab) => {
          tab.addEventListener('pointerdown', (e) => e.stopPropagation());
          tab.addEventListener('click', (e) => {
            e.stopPropagation();
            AudioPlayer.stop();
            state.activeTense = tab.dataset.tense;
            renderConjugationBody(card, verb, state.activeTense);
          });
        });
      }
      attachSwipeGestures(card, verb, hasConj);
    }
    return card;
  }

  function renderDeck() {
    updateHeaderAndStats();
    preloadUpcoming();
    el.stack.innerHTML = '';

    if (state.queue.length === 0) {
      el.stack.classList.add('hidden');
      el.completeCard.classList.remove('hidden');
      el.btnNotYet.disabled = true;
      el.btnLearned.disabled = true;

      if (state.chapter === 0) {
        el.completeTitle.textContent = 'Pasaport Tamamlandı!';
        el.completeDesc.textContent = `Tebrikler! Kitaptaki ${TOTAL_VERBS} Portekizce fiilin tamamını öğrendiniz.`;
        el.btnCompleteChapters.textContent = 'Bölümleri İncele';
        el.btnCompleteReset.textContent = 'Tüm İlerlemeyi Sıfırla';
      } else {
        const chObj = DATA.chapters.find((c) => c.id === state.chapter);
        el.completeTitle.textContent = 'Bölüm Vizesi Onaylandı!';
        el.completeDesc.textContent = `"${chObj ? chObj.titleTr : 'Bu bölüm'}" içindeki tüm fiilleri tamamladınız.`;
        el.btnCompleteChapters.textContent = 'Başka Bölüm Seç';
        el.btnCompleteReset.textContent = 'Bu Bölümü Tekrar Çalış';
      }
      return;
    }

    el.stack.classList.remove('hidden');
    el.completeCard.classList.add('hidden');
    el.btnNotYet.disabled = false;
    el.btnLearned.disabled = false;

    const visibleIds = state.queue.slice(0, 3);
    const layers = ['is-active', 'is-next', 'is-third'];
    // Append from back to front for crisp DOM stacking
    for (let i = visibleIds.length - 1; i >= 0; i--) {
      const verb = VERB_BY_ID.get(visibleIds[i]);
      if (verb) {
        el.stack.appendChild(createCardElement(verb, layers[i]));
      }
    }
  }

  /* ==================== SWIPE & BUTTON ACTIONS ==================== */
  function showUndoButton() {
    clearTimeout(state.undoTimer);
    el.hintText.classList.add('hidden');
    el.btnUndo.classList.remove('hidden');
    state.undoTimer = setTimeout(() => {
      el.btnUndo.classList.add('hidden');
      el.hintText.classList.remove('hidden');
    }, 5500);
  }

  function hideUndoButton() {
    clearTimeout(state.undoTimer);
    el.btnUndo.classList.add('hidden');
    el.hintText.classList.remove('hidden');
  }

  function commitSwipe(direction) {
    if (state.animating || state.queue.length === 0) return;
    const activeCard = el.stack.querySelector('.verb-card.is-active');
    if (!activeCard) return;

    state.animating = true;
    AudioPlayer.stop();

    const verbId = state.queue[0];
    const prevQueue = state.queue.slice();
    const stampYes = activeCard.querySelector('.stamp-yes');
    const stampNo = activeCard.querySelector('.stamp-no');

    // Show full stamp immediately on button clicks too
    if (direction === 'right') {
      if (stampYes) stampYes.style.opacity = '1';
      if (stampNo) stampNo.style.opacity = '0';
      activeCard.classList.remove('is-dragging');
      activeCard.classList.add('fly-right');

      state.learned.add(verbId);
      state.repeatIds.delete(verbId);
      Storage.saveLearned(state.learned);
      CloudSync.scheduleSave();
      state.queue.shift();
      state.lastAction = { type: 'learned', verbId, prevQueue };
    } else {
      if (stampNo) stampNo.style.opacity = '1';
      if (stampYes) stampYes.style.opacity = '0';
      activeCard.classList.remove('is-dragging');
      activeCard.classList.add('fly-left');

      state.queue.shift();
      state.repeatIds.add(verbId);
      // Re-insert later in the deck (5-8 cards later, or at end if deck is shorter)
      if (state.queue.length === 0) {
        state.queue.push(verbId);
      } else {
        const offset = Math.min(state.queue.length, 5 + Math.floor(Math.random() * 4));
        state.queue.splice(offset, 0, verbId);
      }
      state.lastAction = { type: 'repeat', verbId, prevQueue };
    }

    // Gently promote the card behind during the fly-out
    const nextCard = el.stack.querySelector('.verb-card.is-next');
    if (nextCard) {
      nextCard.style.transform = 'translate3d(0, 0, 0) scale(1)';
      nextCard.style.opacity = '1';
    }

    showUndoButton();

    setTimeout(() => {
      state.animating = false;
      renderDeck();
    }, 310);
  }

  function undoLastAction() {
    if (!state.lastAction || state.animating) return;
    const { type, verbId, prevQueue } = state.lastAction;
    if (type === 'learned') {
      state.learned.delete(verbId);
      Storage.saveLearned(state.learned);
      CloudSync.scheduleSave();
    } else {
      state.repeatIds.delete(verbId);
    }
    state.queue = prevQueue;
    state.lastAction = null;
    hideUndoButton();
    renderDeck();
    showToast('Son işlem geri alındı');
  }

  /* ==================== POINTER DRAG & TAP-TO-FLIP PHYSICS ==================== */
  function attachSwipeGestures(card, _verb, canFlip) {
    let dragging = false;
    let movedPastDeadzone = false;
    let pointerId = null;
    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let dx = 0;
    let dy = 0;
    let lastX = 0;
    let lastTime = 0;
    let velocityX = 0;

    const stampYes = card.querySelector('.stamp-yes');
    const stampNo = card.querySelector('.stamp-no');

    card.addEventListener('pointerdown', (e) => {
      if (state.animating) return;
      if (e.target.closest('.audio-btn, .flip-btn, .tense-tab, button.conj-row')) return;
      if (e.button !== undefined && e.button !== 0) return;

      dragging = true;
      movedPastDeadzone = false;
      pointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      startTime = performance.now();
      lastX = startX;
      lastTime = startTime;
      dx = 0;
      dy = 0;
      velocityX = 0;

      try { card.setPointerCapture(pointerId); } catch {}
    });

    card.addEventListener('pointermove', (e) => {
      if (!dragging || e.pointerId !== pointerId) return;
      const now = performance.now();
      const dt = Math.max(1, now - lastTime);
      dx = e.clientX - startX;
      dy = e.clientY - startY;
      velocityX = (e.clientX - lastX) / dt;
      lastX = e.clientX;
      lastTime = now;

      if (!movedPastDeadzone) {
        if (Math.hypot(dx, dy) < 6) return;
        movedPastDeadzone = true;
        card.classList.add('is-dragging');
      }

      const rot = dx * 0.055;
      card.style.transform = `translate3d(${dx}px, ${dy * 0.22}px, 0) rotate(${rot}deg)`;

      const progress = Math.min(1, Math.abs(dx) / 96);
      if (dx > 0) {
        if (stampYes) stampYes.style.opacity = String(progress);
        if (stampNo) stampNo.style.opacity = '0';
      } else {
        if (stampNo) stampNo.style.opacity = String(progress);
        if (stampYes) stampYes.style.opacity = '0';
      }

      const nextCard = el.stack.querySelector('.verb-card.is-next');
      if (nextCard) {
        const scale = 0.955 + 0.045 * progress;
        const yOff = 12 * (1 - progress);
        nextCard.style.transition = 'none';
        nextCard.style.transform = `translate3d(0, ${yOff}px, 0) scale(${scale})`;
      }
    });

    function snapBack() {
      card.classList.remove('is-dragging');
      card.style.transform = '';
      if (stampYes) stampYes.style.opacity = '0';
      if (stampNo) stampNo.style.opacity = '0';

      const nextCard = el.stack.querySelector('.verb-card.is-next');
      if (nextCard) {
        nextCard.style.transition = '';
        nextCard.style.transform = '';
      }
    }

    function endDrag(e, isCancel) {
      if (!dragging || (pointerId !== null && e.pointerId !== pointerId)) return;
      dragging = false;
      try { card.releasePointerCapture(pointerId); } catch {}
      pointerId = null;

      if (isCancel) {
        snapBack();
        return;
      }

      const elapsed = performance.now() - startTime;
      const dist = Math.hypot(dx, dy);
      if (!movedPastDeadzone && dist < 10 && elapsed < 450 && canFlip) {
        snapBack();
        toggleCardFlip(card);
        return;
      }

      const passedRight = dx > 92 || (velocityX > 0.5 && dx > 34);
      const passedLeft = dx < -92 || (velocityX < -0.5 && dx < -34);

      if (passedRight) {
        commitSwipe('right');
      } else if (passedLeft) {
        commitSwipe('left');
      } else {
        snapBack();
      }
    }

    card.addEventListener('pointerup', (e) => endDrag(e, false));
    card.addEventListener('pointercancel', (e) => endDrag(e, true));
  }

  /* ==================== CHAPTERS & PROGRESS MODAL ==================== */
  function renderChaptersList() {
    const totalLearned = state.learned.size;
    let html = `
      <button type="button" class="ch-row ${state.chapter === 0 ? 'active' : ''} ${totalLearned === TOTAL_VERBS ? 'is-done' : ''}" data-ch="0">
        <span class="ch-badge">★</span>
        <span class="ch-meta">
          <div class="ch-name">Tüm Fiiller (${state.shuffle ? 'Karışık' : '1 → 240 Sıralı'})</div>
          <div class="ch-sub2">Kitaptaki ${TOTAL_VERBS} fiilin tamamı</div>
        </span>
        <span class="ch-cnt">${totalLearned}/${TOTAL_VERBS}</span>
      </button>
    `;

    DATA.chapters.forEach((ch) => {
      const chVerbs = DATA.verbs.filter((v) => v.ch === ch.id);
      const chLearned = chVerbs.filter((v) => state.learned.has(v.id)).length;
      const done = chLearned === chVerbs.length;
      html += `
        <button type="button" class="ch-row ${state.chapter === ch.id ? 'active' : ''} ${done ? 'is-done' : ''}" data-ch="${ch.id}">
          <span class="ch-badge">${done ? '✓' : String(ch.id).padStart(2, '0')}</span>
          <span class="ch-meta">
            <div class="ch-name">${escapeHtml(ch.titleTr)}</div>
            <div class="ch-sub2">${escapeHtml(ch.title)} • ${escapeHtml(ch.sample)}</div>
          </span>
          <span class="ch-cnt">${chLearned}/${chVerbs.length}</span>
        </button>
      `;
    });

    el.chaptersList.innerHTML = html;
    el.chaptersList.querySelectorAll('.ch-row').forEach((btn) => {
      btn.addEventListener('click', () => {
        const chId = parseInt(btn.dataset.ch, 10);
        selectChapter(chId);
        closeModal();
      });
    });
  }

  function openModal() {
    updateHeaderAndStats();
    renderChaptersList();
    el.btnResetAsk.classList.remove('hidden');
    el.resetConfirm.classList.add('hidden');
    el.modal.classList.remove('hidden');
  }

  function closeModal() {
    el.modal.classList.add('hidden');
  }

  function selectChapter(chId) {
    state.chapter = chId;
    state.lastAction = null;
    hideUndoButton();
    Storage.savePrefs({ chapter: state.chapter, shuffle: state.shuffle });
    CloudSync.scheduleSave();
    buildQueue();
    renderDeck();
    if (state.mode === 'quiz') {
      startQuizSession();
    }
  }

  function setShuffle(enabled, announce = true) {
    state.shuffle = enabled;
    state.lastAction = null;
    hideUndoButton();
    Storage.savePrefs({ chapter: state.chapter, shuffle: state.shuffle });
    CloudSync.scheduleSave();
    buildQueue();
    renderDeck();
    if (!el.modal.classList.contains('hidden')) {
      renderChaptersList();
    }
    if (announce) {
      showToast(enabled ? '🔀 Kartlar karıştırıldı' : '📋 Varsayılan bölüm sırasına dönüldü');
    }
  }

  function resetCurrentScope() {
    if (state.chapter === 0) {
      state.learned.clear();
      state.repeatIds.clear();
      Storage.clearLearned();
      CloudSync.deleteProgress();
      showToast('Tüm ilerleme sıfırlandı');
    } else {
      getScopeVerbs().forEach((v) => {
        state.learned.delete(v.id);
        state.repeatIds.delete(v.id);
      });
      Storage.saveLearned(state.learned);
      CloudSync.scheduleSave();
      showToast(`Bölüm ${state.chapter} sıfırlandı`);
    }
    state.lastAction = null;
    hideUndoButton();
    buildQueue();
    renderDeck();
    if (state.mode === 'quiz') {
      startQuizSession();
    }
  }

  function resetAllProgress() {
    state.learned.clear();
    state.repeatIds.clear();
    Storage.clearLearned();
    CloudSync.deleteProgress();
    state.lastAction = null;
    hideUndoButton();
    buildQueue();
    renderDeck();
    if (state.mode === 'quiz') {
      startQuizSession();
    }
    closeModal();
    showToast(state.user ? 'Bulut ve yerel ilerleme sıfırlandı' : 'Cookie temizlendi, tüm fiiller sıfırlandı');
  }

  /* ==================== PRACTICE RECALL QUIZ (TR / EN) ==================== */
  function getQuizScopeLearnedIds() {
    return getScopeVerbs()
      .filter((v) => state.learned.has(v.id))
      .map((v) => v.id);
  }

  function switchMode(mode) {
    if (mode !== 'cards' && mode !== 'quiz') return;
    AudioPlayer.stop();
    state.mode = mode;

    const isQuiz = mode === 'quiz';
    el.tabModeCards.classList.toggle('active', !isQuiz);
    el.tabModeCards.setAttribute('aria-selected', String(!isQuiz));
    el.tabModeQuiz.classList.toggle('active', isQuiz);
    el.tabModeQuiz.setAttribute('aria-selected', String(isQuiz));

    el.deckStage.classList.toggle('hidden', isQuiz);
    el.controlsArea.classList.toggle('hidden', isQuiz);
    el.quizStage.classList.toggle('hidden', !isQuiz);

    if (isQuiz) {
      startQuizSession();
    } else {
      buildQueue();
      renderDeck();
    }
  }

  function startQuizSession(customIds) {
    AudioPlayer.stop();
    const ids = Array.isArray(customIds)
      ? customIds.filter((id) => VERB_BY_ID.has(id))
      : getQuizScopeLearnedIds();

    const q = state.quiz;
    q.totalLearnedAtStart = Array.isArray(customIds) ? ids.length : ids.length;
    q.queue = shuffleArray(ids);
    q.index = 0;
    q.answered = 0;
    q.correct = 0;
    q.wrong = 0;
    q.streak = 0;
    q.bestStreak = 0;
    q.missedIds = [];
    q.restoredIds = new Set();
    q.hintShown = false;
    q.lastResult = null;
    q.phase = q.queue.length > 0 ? 'question' : 'empty';

    renderQuiz();
  }

  function showQuizView(phase) {
    el.quizEmpty.classList.toggle('hidden', phase !== 'empty');
    el.quizQuestion.classList.toggle('hidden', phase !== 'question');
    el.quizFeedback.classList.toggle('hidden', phase !== 'feedback');
    el.quizSummary.classList.toggle('hidden', phase !== 'summary');

    el.quizQControls.classList.toggle('hidden', phase !== 'question');
    el.quizFbControls.classList.toggle('hidden', phase !== 'feedback');
    el.quizSumControls.classList.toggle('hidden', phase !== 'summary');
  }

  function renderQuiz() {
    updateHeaderAndStats();
    const q = state.quiz;
    showQuizView(q.phase);

    if (q.phase === 'empty') {
      const anyGlobalLearned = state.learned.size > 0;
      if (state.chapter !== 0 && anyGlobalLearned) {
        const chObj = DATA.chapters.find((c) => c.id === state.chapter);
        el.quizEmptyTitle.textContent = 'Bu Bölümde Öğrenilen Fiil Yok';
        el.quizEmptyDesc.textContent = `"${chObj ? chObj.titleTr : 'Bu bölüm'}" içinde henüz öğrendiğin fiil yok; ama toplam ${state.learned.size} öğrenilmiş fiilin var.`;
        el.btnQuizEmptyAll.classList.remove('hidden');
      } else {
        el.quizEmptyTitle.textContent = 'Henüz Öğrenilen Fiil Yok';
        el.quizEmptyDesc.textContent = 'Önce kartlar bölümünde bildiğin fiilleri “Öğrendim!” olarak işaretle; sonra burada Türkçe veya İngilizce yazarak kendini test et.';
        el.btnQuizEmptyAll.classList.add('hidden');
      }
      return;
    }

    if (q.phase === 'question') {
      const verb = VERB_BY_ID.get(q.queue[q.index]);
      if (!verb) {
        finishQuizEarly();
        return;
      }
      el.qCounter.textContent = `Soru ${q.index + 1} / ${q.queue.length}`;
      el.qStreak.textContent = `🔥 ${q.streak} Seri`;
      const chObj = DATA.chapters.find((c) => c.id === verb.ch);
      el.qChapter.textContent = chObj ? `Bölüm ${verb.ch} • ${chObj.titleTr}` : `Chapter ${verb.ch} • ${verb.chTitle}`;

      el.qVerb.textContent = verb.pt;
      el.qVerb.className = 'q-verb' + (verb.pt.length >= 13 ? ' pt-sm' : verb.pt.length >= 10 ? ' pt-md' : '');

      el.quizInput.value = '';
      el.quizInput.classList.remove('is-shake');

      // Reset hint visual state
      el.qHintImg.src = verb.img;
      updateQuizHintUI(verb);

      // Focus input smoothly (skip on small touch screens only if unwanted? Actually desktop + explicit tap feels snappy)
      setTimeout(() => {
        if (state.mode === 'quiz' && state.quiz.phase === 'question') {
          try { el.quizInput.focus({ preventScroll: true }); } catch {}
        }
      }, 40);
      return;
    }

    if (q.phase === 'feedback' && q.lastResult) {
      const r = q.lastResult;
      const v = r.verb;
      el.fbStamp.textContent = r.correct ? '✓ DOĞRU CEVAP!' : (r.skipped ? '→ PAS GEÇİLDİ' : '✕ TAM DEĞİL');
      el.fbStamp.className = `res-stamp ${r.correct ? 'ok' : 'bad'}`;

      el.fbVerb.textContent = v.pt;
      if (r.correct) {
        el.fbUserChip.className = 'user-ans-chip ok';
        el.fbUserChip.textContent = `✓ ${r.userText}`;
      } else if (r.skipped) {
        el.fbUserChip.className = 'user-ans-chip bad';
        el.fbUserChip.textContent = 'Cevap yazılmadı';
      } else {
        el.fbUserChip.className = 'user-ans-chip bad';
        el.fbUserChip.innerHTML = `✗ <s>${escapeHtml(r.userText)}</s>`;
      }

      if (r.correct && r.matchKind === 'typo') {
        el.fbNote.textContent = 'Küçük yazım farkı kabul edildi ✓';
        el.fbNote.className = 'fb-note is-ok';
      } else if (r.correct && r.matchKind === 'ascii') {
        el.fbNote.textContent = 'Türkçe karakter farkı kabul edildi ✓';
        el.fbNote.className = 'fb-note is-ok';
      } else if (!r.correct) {
        const stillUnlearned = !state.learned.has(v.id);
        el.fbNote.textContent = stillUnlearned
          ? '↺ Öğrenilenlerden çıkarıldı — tekrar destesine eklendi'
          : '✓ Öğrenildi olarak geri alındı';
        el.fbNote.className = stillUnlearned ? 'fb-note' : 'fb-note is-ok';
      } else {
        el.fbNote.className = 'fb-note hidden';
      }

      el.fbTr.textContent = v.tr;
      el.fbEn.textContent = v.en;
      el.fbImg.src = v.img;
      el.fbImg.alt = `${v.pt} — ${v.tr}`;

      const isLast = q.index + 1 >= q.queue.length;
      el.btnQuizNext.textContent = isLast ? 'Sonucu Gör →' : 'Sonraki Soru →';

      const canRestore = !r.correct && !state.learned.has(v.id);
      el.btnFbKeep.classList.toggle('hidden', !canRestore);
      return;
    }

    if (q.phase === 'summary') {
      const answered = q.answered;
      const pct = answered > 0 ? Math.round((q.correct / answered) * 100) : 0;
      const passed = pct >= 70;

      el.sumPct.textContent = `%${pct}`;
      el.sumSealSub.textContent = passed ? 'APROVADO' : 'TEKRAR';
      el.sumSeal.classList.toggle('is-low', !passed);

      const finishedAll = answered >= q.totalLearnedAtStart;
      el.sumTitle.textContent = finishedAll ? 'Tekrar Tamamlandı!' : 'Test Sonlandırıldı';
      el.sumSub.textContent = `${q.totalLearnedAtStart} öğrenilen fiilden ${answered} tanesini cevapladın • ${q.correct} doğru, ${q.wrong} yanlış`;

      el.sumCorrect.textContent = String(q.correct);
      el.sumWrong.textContent = String(q.wrong);
      el.sumStreak.textContent = `🔥 ${q.bestStreak}`;

      if (q.missedIds.length > 0) {
        el.sumMissedSec.classList.remove('hidden');
        el.sumMissedHdr.textContent = `Öğrenilenlerden Çıkarılanlar (${q.missedIds.length})`;
        el.sumMissedList.innerHTML = q.missedIds.map((id) => {
          const v = VERB_BY_ID.get(id);
          if (!v) return '';
          const restored = state.learned.has(id);
          return `
            <div class="missed-row">
              <div class="missed-word">
                <strong>${escapeHtml(v.pt)}</strong>
                <span>${escapeHtml(v.tr)}</span>
              </div>
              <button type="button" class="requeue-pill ${restored ? 'is-restored' : ''}" data-toggle-learned="${id}">
                ${restored ? '✓ Öğrenildi' : 'Destede • Geri al'}
              </button>
            </div>
          `;
        }).join('');

        el.sumMissedList.querySelectorAll('[data-toggle-learned]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const vid = parseInt(btn.dataset.toggleLearned, 10);
            if (state.learned.has(vid)) {
              state.learned.delete(vid);
            } else {
              state.learned.add(vid);
            }
            Storage.saveLearned(state.learned);
            CloudSync.scheduleSave();
            renderQuiz();
          });
        });

        el.btnSumRetry.textContent = `Yanlışları Tekrarla (${q.missedIds.length})`;
      } else {
        el.sumMissedSec.classList.add('hidden');
        el.sumMissedList.innerHTML = '';
        el.btnSumRetry.textContent = 'Yeni Tekrar Başlat';
      }
    }
  }

  function updateQuizHintUI(verb) {
    const shown = state.quiz.hintShown;
    el.btnQuizHint.classList.toggle('is-open', shown);
    el.btnQuizHint.setAttribute('aria-pressed', String(shown));
    el.quizHintPreview.classList.toggle('is-revealed', shown);
    if (shown) {
      const hintLetter = QUIZ_MATCHER ? QUIZ_MATCHER.getHintLetter(verb) : '';
      el.qHintTitle.textContent = hintLetter ? `İlk Harf: ${hintLetter}` : 'Görsel İpucu Açıldı';
      el.qHintSub.textContent = 'Görsele bakıp anlamını Türkçe veya İngilizce yaz';
    } else {
      el.qHintTitle.textContent = 'Görsel İpucu Gizli';
      el.qHintSub.textContent = 'Takılırsan “İpucu”na dokunarak görseli aç';
    }
  }

  function revealQuizHint() {
    if (state.mode !== 'quiz' || state.quiz.phase !== 'question') return;
    const verb = VERB_BY_ID.get(state.quiz.queue[state.quiz.index]);
    if (!verb) return;
    state.quiz.hintShown = !state.quiz.hintShown;
    updateQuizHintUI(verb);
  }

  function submitQuizAnswer(isSkip = false) {
    if (state.mode !== 'quiz' || state.quiz.phase !== 'question') return;
    const q = state.quiz;
    const verb = VERB_BY_ID.get(q.queue[q.index]);
    if (!verb) return;

    const raw = (el.quizInput.value || '').trim();
    if (!isSkip && !raw) {
      el.quizInput.classList.remove('is-shake');
      void el.quizInput.offsetWidth;
      el.quizInput.classList.add('is-shake');
      el.quizInput.focus();
      return;
    }

    AudioPlayer.stop();
    const evalRes = isSkip
      ? { correct: false, matchKind: 'skip', matchedLang: null }
      : (QUIZ_MATCHER ? QUIZ_MATCHER.evaluate(verb, raw) : { correct: false, matchKind: 'wrong', matchedLang: null });

    q.answered++;
    let unlearned = false;

    if (evalRes.correct) {
      q.correct++;
      q.streak++;
      if (q.streak > q.bestStreak) q.bestStreak = q.streak;
    } else {
      q.wrong++;
      q.streak = 0;
      if (!q.missedIds.includes(verb.id)) {
        q.missedIds.push(verb.id);
      }
      // User-requested behavior: automatically remove wrong/skipped verbs from learned set!
      if (state.learned.has(verb.id)) {
        state.learned.delete(verb.id);
        Storage.saveLearned(state.learned);
        CloudSync.scheduleSave();
        unlearned = true;
      }
    }

    q.lastResult = {
      verb,
      userText: raw,
      skipped: isSkip,
      correct: evalRes.correct,
      matchKind: evalRes.matchKind,
      unlearned
    };
    q.phase = 'feedback';
    renderQuiz();
  }

  function restoreLastQuizVerb() {
    const r = state.quiz.lastResult;
    if (!r || r.correct || !r.verb) return;
    state.learned.add(r.verb.id);
    Storage.saveLearned(state.learned);
    CloudSync.scheduleSave();
    showToast(`"${r.verb.pt}" öğrenildi olarak korundu`);
    renderQuiz();
  }

  function nextQuizQuestion() {
    if (state.mode !== 'quiz' || state.quiz.phase !== 'feedback') return;
    AudioPlayer.stop();
    const q = state.quiz;
    q.index++;
    q.hintShown = false;
    q.lastResult = null;
    if (q.index >= q.queue.length) {
      q.phase = 'summary';
    } else {
      q.phase = 'question';
    }
    renderQuiz();
  }

  function finishQuizEarly() {
    AudioPlayer.stop();
    const q = state.quiz;
    if (q.answered === 0) {
      switchMode('cards');
      return;
    }
    q.phase = 'summary';
    renderQuiz();
  }

  /* ==================== CLOUD SYNC & GOOGLE IDENTITY SERVICES ==================== */
  const CloudSync = {
    saveTimer: null,

    async init() {
      if (window.location.protocol === 'file:') {
        state.authConfigured = false;
        updateAuthUI();
        return;
      }
      try {
        const [cfgRes, meRes] = await Promise.all([
          fetch('/api/config', { credentials: 'same-origin' }),
          fetch('/api/auth/me', { credentials: 'same-origin' }),
        ]);

        if (cfgRes.ok) {
          const cfg = await cfgRes.json();
          state.googleClientId = cfg.googleClientId || null;
          state.authConfigured = Boolean(cfg.configured && cfg.googleClientId);
        }

        if (meRes.ok) {
          const me = await meRes.json();
          if (me.user) {
            this.applyCloudSession(me.user, me.progress);
          }
        }
      } catch {
        // Offline or static-only server: keep running seamlessly in Cookie mode
        state.authConfigured = false;
      }
      updateHeaderAndStats();
      this.waitForGsiAndRender();
    },

    applyCloudSession(user, progress) {
      state.user = user;
      state.syncState = 'synced';
      if (progress) {
        state.learned = Storage.decodeBitmask(progress.learnedMask || '');
        state.chapter = Number.isInteger(progress.chapter) ? progress.chapter : 0;
        state.shuffle = Boolean(progress.shuffle);
        Storage.saveLearned(state.learned);
        Storage.savePrefs({ chapter: state.chapter, shuffle: state.shuffle });
        buildQueue();
        renderDeck();
        if (state.mode === 'quiz') {
          startQuizSession();
        }
      }
    },

    waitForGsiAndRender(attempts = 0) {
      if (!state.authConfigured || !state.googleClientId || state.user) return;
      if (window.google && window.google.accounts && window.google.accounts.id) {
        if (!state.gsiInitialized) {
          window.google.accounts.id.initialize({
            client_id: state.googleClientId,
            callback: (resp) => this.handleGoogleCredential(resp),
            auto_select: false,
            cancel_on_tap_outside: true,
          });
          state.gsiInitialized = true;
        }
        this.renderGoogleButton();
      } else if (attempts < 25) {
        setTimeout(() => this.waitForGsiAndRender(attempts + 1), 250);
      }
    },

    renderGoogleButton() {
      if (!state.gsiInitialized || !el.googleSigninBtn || state.user) return;
      if (el.googleSigninBtn.childElementCount > 0) return;
      try {
        window.google.accounts.id.renderButton(el.googleSigninBtn, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          shape: 'pill',
          text: 'signin_with',
          locale: 'tr',
          width: 260,
        });
      } catch (err) {
        console.warn('Google button render failed:', err);
      }
    },

    async handleGoogleCredential(response) {
      if (!response || !response.credential) return;
      state.syncState = 'syncing';
      updateAuthUI();

      try {
        const guestMask = Storage.encodeBitmask(state.learned);
        const res = await fetch('/api/auth/google', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            credential: response.credential,
            guestMask: state.learned.size > 0 ? guestMask : '',
            guestChapter: state.chapter,
            guestShuffle: state.shuffle,
          }),
        });

        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = await res.json();
        this.applyCloudSession(data.user, data.progress);
        if (!el.modal.classList.contains('hidden')) {
          renderChaptersList();
        }
        const firstName = (data.user.name || '').split(' ')[0] || 'Hoş geldin';
        showToast(data.mergedFromGuest ? `☁️ ${firstName}, ilerlemen bulutla birleştirildi!` : `☁️ Hoş geldin, ${firstName}!`);
      } catch (err) {
        console.error('Google sign-in failed:', err);
        state.syncState = 'error';
        updateAuthUI();
        showToast('Giriş yapılamadı, lütfen tekrar dene');
      }
    },

    scheduleSave() {
      if (!state.user) return;
      state.syncState = 'syncing';
      updateAuthUI();
      clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => this.flushSave(), 280);
    },

    async flushSave() {
      if (!state.user) return;
      try {
        const res = await fetch('/api/progress', {
          method: 'PUT',
          credentials: 'same-origin',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            learnedMask: Storage.encodeBitmask(state.learned),
            chapter: state.chapter,
            shuffle: state.shuffle,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        state.syncState = 'synced';
      } catch {
        state.syncState = 'error';
      }
      updateAuthUI();
    },

    async deleteProgress() {
      if (!state.user) return;
      clearTimeout(this.saveTimer);
      state.syncState = 'syncing';
      updateAuthUI();
      try {
        const res = await fetch('/api/progress', {
          method: 'DELETE',
          credentials: 'same-origin',
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        state.syncState = 'synced';
      } catch {
        state.syncState = 'error';
      }
      updateAuthUI();
    },

    async logout() {
      clearTimeout(this.saveTimer);
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          credentials: 'same-origin',
        });
      } catch {}
      if (window.google?.accounts?.id?.disableAutoSelect) {
        try { window.google.accounts.id.disableAutoSelect(); } catch {}
      }
      state.user = null;
      state.syncState = 'idle';
      // Clear local cookie on logout so shared devices stay private
      state.learned.clear();
      state.repeatIds.clear();
      Storage.clearLearned();
      el.googleSigninBtn.innerHTML = '';
      buildQueue();
      renderDeck();
      if (state.mode === 'quiz') {
        startQuizSession();
      }
      if (!el.modal.classList.contains('hidden')) {
        renderChaptersList();
      }
      this.waitForGsiAndRender();
      showToast('Çıkış yapıldı');
    }
  };

  /* ==================== EVENT WIRING ==================== */
  el.tabModeCards.addEventListener('click', () => switchMode('cards'));
  el.tabModeQuiz.addEventListener('click', () => switchMode('quiz'));

  el.btnQuizEmptyCards.addEventListener('click', () => switchMode('cards'));
  el.btnQuizEmptyAll.addEventListener('click', () => {
    selectChapter(0);
  });

  el.quizForm.addEventListener('submit', (e) => {
    e.preventDefault();
    submitQuizAnswer(false);
  });
  el.btnQuizCheck.addEventListener('click', () => submitQuizAnswer(false));
  el.btnQuizSkip.addEventListener('click', () => submitQuizAnswer(true));
  el.btnQuizHint.addEventListener('click', revealQuizHint);
  el.quizHintPreview.addEventListener('click', revealQuizHint);
  el.btnQuizFinish.addEventListener('click', finishQuizEarly);
  el.btnQuizFinishFb.addEventListener('click', finishQuizEarly);
  el.btnFbKeep.addEventListener('click', restoreLastQuizVerb);
  el.btnQuizNext.addEventListener('click', nextQuizQuestion);

  el.btnQuizAudio.addEventListener('click', () => {
    const v = VERB_BY_ID.get(state.quiz.queue[state.quiz.index]);
    if (v) AudioPlayer.play(v, el.btnQuizAudio);
  });
  el.btnFbAudio.addEventListener('click', () => {
    const v = state.quiz.lastResult && state.quiz.lastResult.verb;
    if (v) AudioPlayer.play(v, el.btnFbAudio);
  });

  el.btnSumCards.addEventListener('click', () => switchMode('cards'));
  el.btnSumRetry.addEventListener('click', () => {
    if (state.quiz.missedIds.length > 0) {
      startQuizSession(state.quiz.missedIds.slice());
    } else {
      startQuizSession();
    }
  });

  el.btnNotYet.addEventListener('click', () => commitSwipe('left'));
  el.btnLearned.addEventListener('click', () => commitSwipe('right'));
  el.btnUndo.addEventListener('click', undoLastAction);

  el.btnShuffle.addEventListener('click', () => setShuffle(!state.shuffle));
  el.segDefault.addEventListener('click', () => setShuffle(false));
  el.segShuffle.addEventListener('click', () => setShuffle(true));

  el.btnBrand.addEventListener('click', openModal);
  el.btnChapters.addEventListener('click', openModal);
  el.btnStats.addEventListener('click', openModal);
  el.btnAccount.addEventListener('click', openModal);
  el.btnLogout.addEventListener('click', () => CloudSync.logout());
  el.btnCloseModal.addEventListener('click', closeModal);
  el.modal.addEventListener('click', (e) => {
    if (e.target === el.modal) closeModal();
  });

  el.btnCompleteChapters.addEventListener('click', openModal);
  el.btnCompleteReset.addEventListener('click', resetCurrentScope);

  el.btnResetAsk.addEventListener('click', () => {
    el.btnResetAsk.classList.add('hidden');
    el.resetConfirm.classList.remove('hidden');
  });
  el.btnResetCancel.addEventListener('click', () => {
    el.resetConfirm.classList.add('hidden');
    el.btnResetAsk.classList.remove('hidden');
  });
  el.btnResetYes.addEventListener('click', resetAllProgress);

  // Desktop keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (!el.modal.classList.contains('hidden')) {
      if (e.key === 'Escape') closeModal();
      return;
    }

    if (state.mode === 'quiz') {
      if (state.quiz.phase === 'feedback' && e.key === 'Enter') {
        e.preventDefault();
        nextQuizQuestion();
      }
      return;
    }

    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      commitSwipe('left');
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      commitSwipe('right');
    } else if (e.key === ' ' || e.key.toLowerCase() === 'f') {
      if (e.target && e.target.tagName === 'BUTTON') return;
      e.preventDefault();
      const activeCard = el.stack.querySelector('.verb-card.is-active');
      if (activeCard) toggleCardFlip(activeCard);
    } else if (e.key.toLowerCase() === 's') {
      if (e.target && e.target.tagName === 'BUTTON') return;
      e.preventDefault();
      const activeCard = el.stack.querySelector('.verb-card.is-active');
      if (activeCard && state.queue.length > 0) {
        const verb = VERB_BY_ID.get(state.queue[0]);
        const btn = activeCard.querySelector('.audio-btn');
        if (verb) AudioPlayer.play(verb, btn);
      }
    } else if (['1', '2', '3', '4'].includes(e.key)) {
      const activeCard = el.stack.querySelector('.verb-card.is-active.is-flipped');
      if (activeCard && state.queue.length > 0) {
        const idx = parseInt(e.key, 10) - 1;
        const verb = VERB_BY_ID.get(state.queue[0]);
        if (verb && TENSES[idx]) {
          state.activeTense = TENSES[idx].key;
          renderConjugationBody(activeCard, verb, state.activeTense);
        }
      }
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      undoLastAction();
    }
  });

  // Warm up browser voices list for speechSynthesis fallback
  if ('speechSynthesis' in window && window.speechSynthesis.onvoiceschanged !== undefined) {
    window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
  }

  /* ==================== BOOT ==================== */
  buildQueue();
  renderDeck();
  CloudSync.init();
})();
