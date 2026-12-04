(() => {
  "use strict";

  const STORAGE_KEY = "aral_session_state_v2";
  const MAX_BYTES = Number(document.body.dataset.maxUploadBytes || 4194304);
  const MAX_FILES = Number(document.body.dataset.maxFiles || 10);

  const METHOD_LABELS = {
    multiple_choice: "Multiple Choice",
    flashcards: "Flashcards",
    true_false: "True or False",
    identification: "Identification",
    fill_in_the_blanks: "Fill in the Blanks",
    short_answer: "Short Answer",
    mixed: "Mixed Quiz",
  };

  const DIFFICULTY_LABELS = {
    easy: "Easy",
    medium: "Normal",
    hard: "Hard",
    mixed: "Normal",
  };

  const TYPE_LABELS = {
    multiple_choice: "Multiple Choice",
    flashcard: "Flashcard",
    true_false: "True / False",
    identification: "Identification",
    fill_in_the_blanks: "Fill in the Blanks",
    short_answer: "Short Answer",
    create_task: "Scenario Task",
  };

  const BLOOM_LEVELS = ["Remember", "Understand", "Apply", "Analyze", "Evaluate", "Create"];
  const KNOWLEDGE_DIMS = ["Factual", "Conceptual", "Procedural", "Metacognitive"];

  const DEFAULT_BLOOM_DIST = {
    Remember: 15,
    Understand: 20,
    Apply: 20,
    Analyze: 20,
    Evaluate: 15,
    Create: 10,
  };

  const BLOOM_META = {
    Remember: { color: "#64748B", desc: "Recall facts, terms, definitions, and basic concepts." },
    Understand: { color: "#2563EB", desc: "Explain ideas, summarize principles, and interpret meaning." },
    Apply: { color: "#0D9488", desc: "Use procedures and concepts in new situations." },
    Analyze: { color: "#4F46E5", desc: "Break down relationships, compare causes, and spot patterns." },
    Evaluate: { color: "#D97706", desc: "Justify decisions, critique claims, and weigh evidence." },
    Create: { color: "#7C3AED", desc: "Synthesize original designs, proposals, or scenario plans." },
  };

  const state = {
    step: "landing",
    method: null,
    queuedFiles: [],
    extracted: null,
    focusChapters: [],
    bloomDistribution: { ...DEFAULT_BLOOM_DIST },
    showExplanations: true,
    randomizeOrder: true,
    sessionToken: null,
    expiresAt: null,
    reviewer: null,
    originalReviewer: null,
    currentIndex: 0,
    fcOrder: [],
    fcDifficultOnly: false,
    answers: {},
    flagged: {},
    practiceFeedback: {},
    flashcardReveals: {},
    flashcardFlipped: false,
    startedAtMs: null,
    elapsedSeconds: 0,
    results: null,
    originalResults: null,
    isRetrySession: false,
    analytics: null,
    reviewFilter: "all",
    lastGeneratePayload: null,
  };

  let timerHandle = null;
  let genStageTimer = null;
  let modalConfirmHandler = null;

  const $ = (id) => document.getElementById(id);

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const mins = String(Math.floor(s / 60)).padStart(2, "0");
    const rem = String(s % 60).padStart(2, "0");
    return `${mins}:${rem}`;
  }

  let toastTimerHandle = null;

  function clearToast() {
    if (toastTimerHandle) {
      clearTimeout(toastTimerHandle);
      toastTimerHandle = null;
    }
    const region = $("toast-region");
    if (region) region.innerHTML = "";
  }

  function showToast(message, kind = "success") {
    const region = $("toast-region");
    if (toastTimerHandle) {
      clearTimeout(toastTimerHandle);
      toastTimerHandle = null;
    }
    region.innerHTML = "";
    const toast = document.createElement("div");
    toast.className = `toast-item is-${kind}`;
    toast.textContent = message;
    region.appendChild(toast);

    const dismiss = () => {
      toast.classList.add("is-leaving");
      setTimeout(() => {
        toast.remove();
      }, 150);
    };

    const scheduleDismiss = (delayMs = 3600) => {
      if (toastTimerHandle) clearTimeout(toastTimerHandle);
      toastTimerHandle = setTimeout(dismiss, delayMs);
    };

    toast.addEventListener("pointerenter", () => {
      if (toastTimerHandle) {
        clearTimeout(toastTimerHandle);
        toastTimerHandle = null;
      }
    });
    toast.addEventListener("pointerleave", () => scheduleDismiss(1600));
    scheduleDismiss(3600);
  }

  function openModal({ title, body, okLabel = "Confirm", onConfirm }) {
    $("confirm-modal-title").textContent = title;
    $("confirm-modal-body").textContent = body;
    $("confirm-modal-ok").textContent = okLabel;
    modalConfirmHandler = onConfirm;
    $("confirm-modal").classList.remove("hidden");
    $("confirm-modal-ok").focus();
  }

  function closeModal() {
    $("confirm-modal").classList.add("hidden");
    modalConfirmHandler = null;
  }

  function saveState() {
    try {
      const serializable = {
        step: state.step === "generate" ? "configure" : state.step,
        method: state.method,
        extracted: state.extracted,
        focusChapters: state.focusChapters,
        bloomDistribution: state.bloomDistribution,
        showExplanations: state.showExplanations,
        randomizeOrder: state.randomizeOrder,
        sessionToken: state.sessionToken,
        expiresAt: state.expiresAt,
        reviewer: state.reviewer,
        originalReviewer: state.originalReviewer,
        currentIndex: state.currentIndex,
        fcOrder: state.fcOrder,
        fcDifficultOnly: state.fcDifficultOnly,
        answers: state.answers,
        flagged: state.flagged,
        practiceFeedback: state.practiceFeedback,
        flashcardReveals: state.flashcardReveals,
        elapsedSeconds: state.elapsedSeconds,
        results: state.results,
        originalResults: state.originalResults,
        isRetrySession: Boolean(state.isRetrySession),
        analytics: state.analytics,
        lastGeneratePayload: state.lastGeneratePayload,
        generationQueue: state.generationQueue || null,
        pendingGeneration: Boolean(state.pendingGeneration),
      };
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(serializable));
    } catch (_) {}
  }

  function restoreState() {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved && saved.expiresAt && Date.parse(saved.expiresAt) <= Date.now()) {
        saved.sessionToken = null;
        saved.expiresAt = null;
        if (saved.step === "study") {
          saved.step = saved.extracted ? "configure" : "landing";
        }
      }
      Object.assign(state, saved);
    } catch (_) {}
  }

  function showAlert(message, kind = "error") {
    const banner = $("global-alert");
    $("global-alert-text").textContent = message;
    banner.classList.remove("hidden", "is-warning");
    if (kind === "warning") banner.classList.add("is-warning");
    banner.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function clearAlert() {
    $("global-alert").classList.add("hidden");
  }

  function waitForVisibleTab() {
    if (document.visibilityState === "visible") return Promise.resolve();
    return new Promise((resolve) => {
      const onVis = () => {
        if (document.visibilityState === "visible") {
          document.removeEventListener("visibilitychange", onVis);
          resolve();
        }
      };
      document.addEventListener("visibilitychange", onVis);
    });
  }

  function withActiveLock(fn) {
    if (typeof navigator !== "undefined" && navigator.locks && typeof navigator.locks.request === "function") {
      return navigator.locks.request("aral-active-request", fn);
    }
    return fn();
  }

  function isTransientNetworkDrop(err) {
    if (!err) return false;
    if (err.name === "TypeError") return true;
    const msg = String(err.message || "").toLowerCase();
    return msg.includes("failed to fetch") || msg.includes("load failed") || msg.includes("networkerror");
  }

  async function apiJson(url, options = {}) {
    const retryOnDrop = Boolean(options.retryOnDrop);
    const onResuming = typeof options.onResuming === "function" ? options.onResuming : null;
    const maxAttempts = retryOnDrop ? 2 : 1;

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const controller = new AbortController();
      const timeoutMs = options.timeoutMs || 70000;
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
      const reqStartMs = Date.now();
      let response;
      try {
        const fetchOpts = { ...options, signal: controller.signal };
        delete fetchOpts.timeoutMs;
        delete fetchOpts.retryOnDrop;
        delete fetchOpts.onResuming;
        response = await fetch(url, fetchOpts);
      } catch (err) {
        clearTimeout(timeoutId);
        const elapsedMs = Date.now() - reqStartMs;
        if (attempt < maxAttempts && isTransientNetworkDrop(err) && elapsedMs < 10000) {
          if (onResuming) onResuming();
          await new Promise((resolve) => setTimeout(resolve, 900));
          continue;
        }
        if (err && err.name === "AbortError") {
          throw new Error("The request timed out. Please try again.");
        }
        if (isTransientNetworkDrop(err)) {
          throw new Error("Network connection dropped. Please click Retry.");
        }
        throw err;
      }
      clearTimeout(timeoutId);

      if (!response.ok) {
        let detail = `Request failed (${response.status}).`;
        try {
          const err = await response.json();
          if (err && err.detail) {
            detail = Array.isArray(err.detail)
              ? err.detail.map((d) => d.msg || d).join(" ")
              : String(err.detail);
          }
        } catch (_) {}
        const error = new Error(detail);
        error.status = response.status;
        throw error;
      }
      return response.json();
    }
  }

  function setButtonLoading(btn, loading, busyLabel) {
    if (!btn) return;
    if (loading) {
      btn.dataset.origLabel = btn.textContent;
      btn.disabled = true;
      btn.setAttribute("aria-busy", "true");
      if (busyLabel) btn.textContent = busyLabel;
    } else {
      btn.disabled = false;
      btn.removeAttribute("aria-busy");
      if (btn.dataset.origLabel) btn.textContent = btn.dataset.origLabel;
    }
  }

  function updateStepper() {
    const stepperBar = $("stepper-bar");
    const isLanding = state.step === "landing";
    stepperBar.classList.toggle("hidden", isLanding);

    const order = ["method", "upload", "configure", "generate", "study", "results"];
    const activeIdx = order.indexOf(state.step);
    const topNav = document.querySelector(".top-nav");
    if (topNav) {
      topNav.classList.toggle("hidden", state.step !== "landing");
    }

    document.querySelectorAll("#workflow-stepper .step-item").forEach((li) => {
      const name = li.dataset.step;
      const idx = order.indexOf(name);
      li.classList.toggle("is-active", name === state.step);
      li.classList.toggle("is-complete", idx < activeIdx);

      const btn = li.querySelector(".step-btn");
      if (name === "generate") btn.disabled = true;
      else if (name === "upload") btn.disabled = !state.method;
      else if (name === "configure") btn.disabled = !state.extracted || !state.method;
      else if (name === "study") btn.disabled = !state.reviewer;
      else if (name === "results") btn.disabled = !state.analytics;
      else btn.disabled = false;
    });
  }

  function goToStep(step) {
    if (step === "upload" && !state.method) {
      showToast("Please select a reviewing method first.", "warning");
      step = "method";
    }
    if (step === "configure" && !state.extracted) {
      showToast("Please upload and extract your documents first.", "warning");
      step = state.method ? "upload" : "method";
    }

    clearAlert();
    clearToast();
    state.step = step;
    ["landing", "method", "upload", "configure", "generate", "study", "results"].forEach((name) => {
      $(`view-${name}`).classList.toggle("hidden", name !== step);
    });

    if (step !== "study") stopTimer();

    if (step === "method") renderMethodCards();
    if (step === "upload") renderUploadView();
    if (step === "configure") renderConfigureView();
    if (step === "study") renderStudyView();
    if (step === "results") renderResultsView();

    updateStepper();
    saveState();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // --- Landing ---
  function initLanding() {
    const scrollToLandingSection = (sectionId) => {
      if (state.step !== "landing") goToStep("landing");
      setTimeout(() => {
        const el = $(sectionId);
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 60);
    };

    $("nav-how-btn").addEventListener("click", () => scrollToLandingSection("landing-how-it-works"));
    $("nav-methods-btn").addEventListener("click", () => scrollToLandingSection("landing-methods-overview"));
    if ($("nav-faq-btn")) $("nav-faq-btn").addEventListener("click", () => scrollToLandingSection("landing-faq"));
    if ($("nav-feedback-btn")) $("nav-feedback-btn").addEventListener("click", () => scrollToLandingSection("landing-feedback"));

    const feedbackForm = $("feedback-form");
    const feedbackInput = $("feedback-comment-input");
    const feedbackCount = $("feedback-char-count");
    const feedbackStatus = $("feedback-status");
    const feedbackSubmitBtn = $("feedback-submit-btn");
    if (feedbackInput && feedbackCount) {
      feedbackInput.addEventListener("input", () => {
        feedbackCount.textContent = `${feedbackInput.value.length} / 2000`;
        if (feedbackStatus && !feedbackStatus.classList.contains("hidden")) {
          feedbackStatus.classList.add("hidden");
          feedbackStatus.classList.remove("is-success", "is-error");
        }
      });
    }
    if (feedbackForm && feedbackInput) {
      feedbackForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const comment = feedbackInput.value.trim();
        if (comment.length < 3) {
          if (feedbackStatus) {
            feedbackStatus.textContent = "Please write a short comment before sending.";
            feedbackStatus.classList.remove("hidden", "is-success");
            feedbackStatus.classList.add("is-error");
          }
          feedbackInput.focus();
          return;
        }
        setButtonLoading(feedbackSubmitBtn, true, "Sending...");
        try {
          const data = await apiJson("/api/feedback", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ comment }),
            timeoutMs: 15000,
          });
          feedbackInput.value = "";
          if (feedbackCount) feedbackCount.textContent = "0 / 2000";
          const okMsg = data.message || "Thank you! Your comment was sent anonymously.";
          if (feedbackStatus) {
            feedbackStatus.textContent = okMsg;
            feedbackStatus.classList.remove("hidden", "is-error");
            feedbackStatus.classList.add("is-success");
          }
          showToast(okMsg, "success");
        } catch (err) {
          const errMsg = err && err.message ? err.message : "Could not send feedback right now.";
          if (feedbackStatus) {
            feedbackStatus.textContent = errMsg;
            feedbackStatus.classList.remove("hidden", "is-success");
            feedbackStatus.classList.add("is-error");
          }
          showToast(errMsg, "error");
        } finally {
          setButtonLoading(feedbackSubmitBtn, false);
        }
      });
    }

    const startFlow = () => goToStep("method");
    $("hero-start-btn").addEventListener("click", startFlow);
    if ($("landing-final-cta")) $("landing-final-cta").addEventListener("click", startFlow);

    const quickMethodBtns = document.querySelectorAll("[data-quick-method]");
    quickMethodBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const chosen = btn.dataset.quickMethod;
        if (!chosen) return;
        quickMethodBtns.forEach((b) => b.classList.remove("is-selected"));
        btn.classList.add("is-selected");
        state.method = chosen;
        saveState();
        goToStep("upload");
      });
    });

    const heroStageEl = $("hero-preview-stage");

    const bindHeroOptionGroup = (container) => {
      if (!container) return;
      const buttons = container.querySelectorAll(".preview-opt");
      buttons.forEach((btn) => {
        btn.addEventListener("click", () => {
          buttons.forEach((b) => b.classList.remove("is-correct", "is-wrong"));
          btn.classList.add(btn.dataset.correct === "true" ? "is-correct" : "is-wrong");
        });
      });
    };

    const renderHeroFormatPreview = (methodId, fromUserClick = false) => {
      if (!heroStageEl) return;
      document.querySelectorAll("[data-preview-tab]").forEach((tab) => {
        const active = tab.dataset.previewTab === methodId;
        tab.classList.toggle("active", active);
        tab.classList.toggle("is-highlighted", active && fromUserClick);
        tab.setAttribute("aria-selected", String(active));
      });

      if (methodId === "multiple_choice") {
        heroStageEl.innerHTML = `
          <p class="preview-question">Which planet is known as the Red Planet?</p>
          <div class="preview-options">
            <button type="button" class="preview-opt" data-correct="false"><span class="opt-letter">A.</span><span>Venus</span><span class="opt-check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"/></svg></span></button>
            <button type="button" class="preview-opt" data-correct="true"><span class="opt-letter">B.</span><span>Mars</span><span class="opt-check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"/></svg></span></button>
            <button type="button" class="preview-opt" data-correct="false"><span class="opt-letter">C.</span><span>Jupiter</span><span class="opt-check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"/></svg></span></button>
            <button type="button" class="preview-opt" data-correct="false"><span class="opt-letter">D.</span><span>Saturn</span><span class="opt-check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"/></svg></span></button>
          </div>
        `;
        bindHeroOptionGroup(heroStageEl);
        return;
      }

      if (methodId === "flashcards") {
        heroStageEl.innerHTML = `
          <div class="mini-fc-stage">
            <button type="button" class="mini-flashcard" id="hero-mini-fc" aria-label="Flip flashcard" aria-pressed="false">
              <span class="mini-fc-face mini-fc-front">
                <span class="mini-fc-tag" id="hero-fc-side">Front (tap to flip)</span>
                <strong class="mini-fc-text" id="hero-fc-text">What is the boiling point of water at sea level?</strong>
              </span>
              <span class="mini-fc-face mini-fc-back">
                <span class="mini-fc-tag">Back (tap to flip)</span>
                <strong class="mini-fc-text">100&deg;C (212&deg;F). Water turns from liquid to steam.</strong>
              </span>
            </button>
          </div>
        `;
        const fc = $("hero-mini-fc");
        if (fc) {
          let flipped = false;
          fc.addEventListener("click", () => {
            flipped = !flipped;
            fc.classList.toggle("is-flipped", flipped);
            fc.setAttribute("aria-pressed", String(flipped));
          });
        }
        return;
      }

      if (methodId === "true_false") {
        heroStageEl.innerHTML = `
          <p class="preview-question">Statement: The Sun rises in the east and sets in the west.</p>
          <div class="preview-options">
            <button type="button" class="preview-opt" data-correct="true"><span class="opt-letter">A.</span><span>True</span><span class="opt-check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"/></svg></span></button>
            <button type="button" class="preview-opt" data-correct="false"><span class="opt-letter">B.</span><span>False</span><span class="opt-check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"/></svg></span></button>
          </div>
        `;
        bindHeroOptionGroup(heroStageEl);
        return;
      }

      if (methodId === "identification") {
        heroStageEl.innerHTML = `
          <p class="preview-question">Identify the natural satellite that orbits the Earth.</p>
          <div class="format-type-box">
            <input type="text" id="hero-id-input" class="input-field" placeholder="Type your answer (e.g. Moon)" autocomplete="off">
            <button type="button" id="hero-id-check" class="btn btn-outline">Check</button>
          </div>
          <p id="hero-id-result" class="format-check-note hidden" aria-live="polite"></p>
        `;
        const idInput = $("hero-id-input");
        const idBtn = $("hero-id-check");
        const idRes = $("hero-id-result");
        if (idBtn && idInput && idRes) {
          idBtn.addEventListener("click", () => {
            const val = idInput.value.trim().toLowerCase();
            const ok = val === "moon" || val === "the moon";
            idRes.textContent = ok
              ? "Correct: The Moon."
              : "Expected answer: Moon.";
            idRes.classList.remove("hidden", "is-good", "is-bad");
            idRes.classList.add(ok ? "is-good" : "is-bad");
          });
        }
        return;
      }

      if (methodId === "fill_in_the_blanks") {
        heroStageEl.innerHTML = `
          <p class="preview-question">Plants release ________ into the air while making food from sunlight.</p>
          <div class="preview-options">
            <button type="button" class="preview-opt" data-correct="false"><span class="opt-letter">A.</span><span>helium</span><span class="opt-check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"/></svg></span></button>
            <button type="button" class="preview-opt" data-correct="true"><span class="opt-letter">B.</span><span>oxygen</span><span class="opt-check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"/></svg></span></button>
            <button type="button" class="preview-opt" data-correct="false"><span class="opt-letter">C.</span><span>neon</span><span class="opt-check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"/></svg></span></button>
          </div>
        `;
        bindHeroOptionGroup(heroStageEl);
        return;
      }

      if (methodId === "short_answer") {
        heroStageEl.innerHTML = `
          <p class="preview-question">Why is reviewing a little every day better than cramming the night before?</p>
          <ul class="format-rubric-list">
            <li>Mentions better long-term memory recall</li>
            <li>Notes less stress before exam day</li>
          </ul>
          <div>
            <button type="button" id="hero-sa-toggle" class="btn btn-outline btn-sm">Reveal Correct Answer</button>
          </div>
          <div id="hero-sa-model" class="format-model-box hidden">
            <strong>Correct Answer:</strong> Short daily reviews help your brain remember lessons longer without getting overwhelmed the night before.
          </div>
        `;
        const saBtn = $("hero-sa-toggle");
        const saModel = $("hero-sa-model");
        if (saBtn && saModel) {
          saBtn.addEventListener("click", () => {
            const willShow = saModel.classList.contains("hidden");
            saModel.classList.toggle("hidden", !willShow);
            saBtn.textContent = willShow ? "Hide Correct Answer" : "Reveal Correct Answer";
          });
        }
        return;
      }

      heroStageEl.innerHTML = `
        <div>
          <span class="format-mixed-tag">Combined Review Set</span>
          <p class="preview-question">Mixed mode blends Multiple Choice, True/False, Identification, Fill in the Blanks, and Short Answer in one quiz.</p>
        </div>
        <div class="preview-options">
          <button type="button" class="preview-opt" data-correct="true"><span class="opt-letter">A.</span><span>True. Mixes different question types in one exam.</span><span class="opt-check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"/></svg></span></button>
          <button type="button" class="preview-opt" data-correct="false"><span class="opt-letter">B.</span><span>False. Repeats one question type only.</span><span class="opt-check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"/></svg></span></button>
        </div>
      `;
      bindHeroOptionGroup(heroStageEl);
    };

    document.querySelectorAll("[data-preview-tab]").forEach((tab) => {
      tab.addEventListener("click", () => {
        const mode = tab.dataset.previewTab;
        if (mode) renderHeroFormatPreview(mode, true);
      });
    });

    renderHeroFormatPreview("multiple_choice");
  }

  // --- Step 1: Method Selection ---
  function renderMethodCards() {
    document.querySelectorAll("#method-grid .method-card").forEach((card) => {
      const selected = card.dataset.method === state.method;
      card.classList.toggle("is-selected", selected);
      card.setAttribute("aria-pressed", String(selected));
    });

    const hasMethod = Boolean(state.method);
    $("method-continue-btn").disabled = !hasMethod;
    $("method-clear-btn").disabled = !hasMethod;
    const ind = $("method-selected-indicator");
    if (hasMethod) {
      ind.classList.remove("hidden");
      $("method-selected-name").textContent = METHOD_LABELS[state.method] || state.method;
    } else {
      ind.classList.add("hidden");
    }
  }

  function initMethodStep() {
    document.querySelectorAll("#method-grid .method-card").forEach((card) => {
      card.addEventListener("click", () => {
        state.method = card.dataset.method;
        renderMethodCards();
        saveState();
      });
    });

    $("method-continue-btn").addEventListener("click", () => {
      if (!state.method) return;
      goToStep("upload");
    });

    $("method-clear-btn").addEventListener("click", () => {
      state.method = null;
      renderMethodCards();
      saveState();
    });

    $("method-back-btn").addEventListener("click", () => goToStep("landing"));
  }

  // --- Step 2: Document Upload ---
  function addFilesToQueue(fileList) {
    clearAlert();
    const allowed = [".pdf", ".docx", ".pptx", ".txt", ".md"];
    const nextQueue = [...state.queuedFiles];

    for (const file of Array.from(fileList || [])) {
      const lower = file.name.toLowerCase();
      if (!allowed.some((ext) => lower.endsWith(ext))) {
        showAlert(`Unsupported file "${file.name}". Upload PDF, DOCX, PPTX, TXT, or MD files only.`);
        continue;
      }
      if (nextQueue.length >= MAX_FILES) {
        showAlert(`Maximum ${MAX_FILES} files allowed per session.`);
        break;
      }
      if (!nextQueue.some((f) => f.name === file.name && f.size === file.size)) {
        nextQueue.push(file);
      }
    }

    const total = nextQueue.reduce((sum, f) => sum + f.size, 0);
    if (total > MAX_BYTES) {
      showAlert(
        `Combined upload is ${formatBytes(total)}, exceeding the ${formatBytes(MAX_BYTES)} limit. Remove a file first.`
      );
    }

    state.queuedFiles = nextQueue;
    state.extracted = null;
    state.focusChapters = [];
    renderUploadView();
  }

  function renderUploadView() {
    $("upload-method-label").textContent = METHOD_LABELS[state.method] || "Study Reviewer";
    document.querySelectorAll(".method-dropdown-item[data-switch-method]").forEach((item) => {
      item.classList.toggle("is-active", item.dataset.switchMethod === state.method);
    });
    const totalBytes = state.queuedFiles.reduce((sum, f) => sum + f.size, 0);
    const pct = Math.min(100, Math.round((totalBytes / MAX_BYTES) * 100));
    const overLimit = totalBytes > MAX_BYTES;

    const sizeText = $("upload-size-text");
    sizeText.textContent = `${formatBytes(totalBytes)} / ${formatBytes(MAX_BYTES)}`;
    sizeText.classList.toggle("is-warn-text", pct >= 80 && !overLimit);
    sizeText.classList.toggle("is-bad-text", overLimit);

    const sizeBar = $("upload-size-bar");
    const sizeBarWrap = $("upload-size-bar-wrap");
    if (sizeBar) {
      sizeBar.style.transform = `scaleX(${Math.max(0, Math.min(1, pct / 100))})`;
      sizeBar.classList.toggle("is-warn", pct >= 80 && !overLimit);
      sizeBar.classList.toggle("is-over", overLimit);
    }
    if (sizeBarWrap) {
      sizeBarWrap.setAttribute("aria-valuenow", String(pct));
    }

    const listEl = $("file-queue-list");
    const emptyEl = $("file-queue-empty");
    const hasFiles = state.queuedFiles.length > 0;
    $("add-more-files-btn").classList.toggle("hidden", !hasFiles);
    $("remove-all-files-btn").classList.toggle("hidden", !hasFiles);

    if (!hasFiles) {
      listEl.classList.add("hidden");
      emptyEl.classList.remove("hidden");
    } else {
      emptyEl.classList.add("hidden");
      listEl.classList.remove("hidden");
      listEl.innerHTML = state.queuedFiles
        .map((file, idx) => {
          const ext = file.name.split(".").pop().toUpperCase();
          return `<li class="file-row">
            <div class="file-meta">
              <span class="badge">${escapeHtml(ext)}</span>
              <span class="file-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</span>
              <span class="file-size tabular-nums">${escapeHtml(formatBytes(file.size))}</span>
              <span class="badge is-valid">Ready</span>
            </div>
            <button type="button" class="btn-icon-only remove-file-btn" data-idx="${idx}" aria-label="Remove ${escapeHtml(file.name)}">
              <svg class="icon" viewBox="0 0 24 24"><path d="M18 6L6 18M6 6l12 12"/></svg>
            </button>
          </li>`;
        })
        .join("");

      listEl.querySelectorAll(".remove-file-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.queuedFiles.splice(Number(btn.dataset.idx), 1);
          state.extracted = null;
          state.focusChapters = [];
          clearAlert();
          renderUploadView();
        });
      });
    }

    $("extract-btn").disabled = !hasFiles || overLimit;
    $("view-extract-modal-btn").classList.toggle("hidden", !state.extracted);

    if (state.extracted) {
      $("extract-words").textContent = state.extracted.total_words.toLocaleString();
      $("extract-chapter-count").textContent = String(state.extracted.chapters.length);

      const warnWrap = $("extract-warnings");
      if (state.extracted.warnings && state.extracted.warnings.length > 0) {
        warnWrap.classList.remove("hidden");
        warnWrap.innerHTML = state.extracted.warnings
          .map((w) => `<div class="warning-item">${escapeHtml(w)}</div>`)
          .join("");
      } else {
        warnWrap.classList.add("hidden");
        warnWrap.innerHTML = "";
      }

      const chapWrap = $("extract-chapters-wrap");
      if (state.extracted.chapters && state.extracted.chapters.length > 0) {
        chapWrap.classList.remove("hidden");
        $("extract-chapters-chips").innerHTML = state.extracted.chapters
          .map((ch) => `<span class="badge">${escapeHtml(ch)}</span>`)
          .join("");
      } else {
        chapWrap.classList.add("hidden");
      }

      const cleanPreviewSource = String(state.extracted.combined_text || "")
        .replace(/^===\s*SOURCE:\s*([^=]+?)\s*===\s*/gm, "$1\n")
        .trim();
      const preview = cleanPreviewSource.slice(0, 900);
      $("extract-text-preview").textContent =
        cleanPreviewSource.length > 900 ? `${preview}...` : preview;
    }
  }

  function openExtractModal() {
    if (!state.extracted) return;
    $("extract-modal").classList.remove("hidden");
  }

  function closeExtractModal() {
    $("extract-modal").classList.add("hidden");
  }

  async function handleExtract() {
    clearAlert();
    const total = state.queuedFiles.reduce((s, f) => s + f.size, 0);
    if (total > MAX_BYTES) {
      showAlert(`Combined upload exceeds ${formatBytes(MAX_BYTES)}. Remove a file first.`);
      return;
    }
    const formData = new FormData();
    state.queuedFiles.forEach((f) => formData.append("files", f));

    const btn = $("extract-btn");
    setButtonLoading(btn, true, "Reading…");
    try {
      const data = await apiJson("/api/extract", { method: "POST", body: formData, retryOnDrop: true });
      state.extracted = data;
      state.focusChapters = [];
      saveState();
      renderUploadView();
      openExtractModal();
      showToast("Files ready.", "success");
      if (data.warnings && data.warnings.length > 0) {
        showAlert(data.warnings[0], "warning");
      }
    } catch (err) {
      showAlert(err.message);
    } finally {
      setButtonLoading(btn, false);
    }
  }

  function initUploadStep() {
    const dropzone = $("dropzone");
    const fileInput = $("file-input");

    dropzone.addEventListener("click", (e) => {
      if (e.target.id === "browse-files-btn") return;
      fileInput.click();
    });
    $("browse-files-btn").addEventListener("click", () => fileInput.click());
    $("add-more-files-btn").addEventListener("click", () => fileInput.click());
    $("remove-all-files-btn").addEventListener("click", () => {
      state.queuedFiles = [];
      state.extracted = null;
      state.focusChapters = [];
      clearAlert();
      renderUploadView();
    });

    dropzone.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        fileInput.click();
      }
    });
    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("is-dragover");
    });
    dropzone.addEventListener("dragleave", () => dropzone.classList.remove("is-dragover"));
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("is-dragover");
      addFilesToQueue(e.dataTransfer.files);
    });

    fileInput.addEventListener("change", () => {
      addFilesToQueue(fileInput.files);
      fileInput.value = "";
    });

    $("extract-btn").addEventListener("click", handleExtract);
    $("view-extract-modal-btn").addEventListener("click", openExtractModal);
    $("extract-modal-close").addEventListener("click", closeExtractModal);
    $("extract-modal-back").addEventListener("click", closeExtractModal);
    $("extract-modal").addEventListener("click", (e) => {
      if (e.target === $("extract-modal")) closeExtractModal();
    });
    $("proceed-configure-btn").addEventListener("click", () => {
      closeExtractModal();
      goToStep("configure");
    });
  }

  // --- Step 3: Configure Reviewer ---
  function computeAutoQuestionCount() {
    const words = Number((state.extracted && state.extracted.total_words) || 500);
    return Math.max(35, Math.round(words / 65));
  }

  function updateConfigSummary() {
    const diffEl = document.querySelector('input[name="difficulty"]:checked');
    const diff = diffEl ? diffEl.value : "medium";
    const modeEl = document.querySelector('input[name="study_mode"]:checked');
    const mode = state.method === "flashcards" ? "Flip Cards" : modeEl && modeEl.value === "exam" ? "Exam" : "Practice";

    $("config-summary-box").innerHTML = `
      <dt>Method</dt><dd>${escapeHtml(METHOD_LABELS[state.method] || state.method)}</dd>
      <dt>Questions</dt><dd>Full document (35+)</dd>
      <dt>Difficulty</dt><dd>${escapeHtml(DIFFICULTY_LABELS[diff] || diff)}</dd>
      <dt>Study Mode</dt><dd>${escapeHtml(mode)}</dd>
    `;

    $("generate-btn").disabled = false;
  }

  function renderConfigureView() {
    $("config-method-badge").textContent = METHOD_LABELS[state.method] || state.method;
    const isFlashcards = state.method === "flashcards";
    $("study-mode-group").querySelector(".segmented-cards").classList.toggle("hidden", isFlashcards);
    $("flashcard-mode-note").classList.toggle("hidden", !isFlashcards);
    const supportsCreateTasks = state.method === "short_answer" || state.method === "mixed";
    $("create-task-toggle-wrap").classList.toggle("hidden", !supportsCreateTasks);
    if (!supportsCreateTasks) $("include-create-tasks").checked = false;

    updateConfigSummary();
  }

  function setGenerationStageState(activeStage, isComplete = false) {
    document.querySelectorAll("#gen-stages-list .gen-stage").forEach((li) => {
      const num = Number(li.dataset.stage);
      li.classList.remove("is-done", "is-active");
      if (isComplete || num < activeStage) li.classList.add("is-done");
      else if (num === activeStage) li.classList.add("is-active");
    });
  }

  let isGenerating = false;

  async function runGeneration(payload) {
    if (isGenerating) return;
    isGenerating = true;
    state.lastGeneratePayload = payload;
    state.generationQueue = null;
    state.pendingGeneration = true;
    saveState();
    goToStep("generate");
    $("generating-status").textContent = "Analyzing your study material and preparing your questions…";
    $("gen-error-panel").classList.add("hidden");
    $("gen-complete-panel").classList.add("hidden");
    $("gen-progress-bar").style.transform = "scaleX(0.38)";
    $("gen-progress-pct").textContent = "In Progress";
    setGenerationStageState(3, false);

    if (genStageTimer) clearInterval(genStageTimer);
    const genStartMs = Date.now();
    genStageTimer = setInterval(() => {
      const elapsedSec = (Date.now() - genStartMs) / 1000;
      const visualStage = elapsedSec < 4 ? 3 : elapsedSec < 10 ? 4 : 5;
      setGenerationStageState(visualStage, false);
      const pctScale = Math.min(0.92, (38 + elapsedSec * 2.1) / 100);
      $("gen-progress-bar").style.transform = `scaleX(${pctScale.toFixed(3)})`;
    }, 800);

    try {
      const data = await apiJson("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        timeoutMs: 42000,
        retryOnDrop: true,
        onResuming: () => {
          $("generating-status").textContent = "Tab returned. Resuming reviewer generation…";
        },
      });

      if (genStageTimer) clearInterval(genStageTimer);
      setGenerationStageState(7, true);
      $("gen-progress-bar").style.transform = "scaleX(1)";
      $("gen-progress-pct").textContent = "100%";
      const completeMsgEl = document.querySelector("#gen-complete-panel .complete-msg");
      if (completeMsgEl) {
        completeMsgEl.textContent = "Your personalized reviewer is ready!";
      }
      $("gen-complete-panel").classList.remove("hidden");

      state.pendingGeneration = false;
      state.sessionToken = data.session_token;
      state.expiresAt = data.expires_at;
      state.reviewer = data;
      state.originalReviewer = data;
      state.currentIndex = 0;
      state.fcOrder = data.items.map((_, i) => i);
      state.fcDifficultOnly = false;
      state.answers = {};
      state.flagged = {};
      state.practiceFeedback = {};
      state.flashcardReveals = {};
      state.flashcardFlipped = false;
      state.elapsedSeconds = 0;
      state.startedAtMs = Date.now();
      state.results = null;
      state.originalResults = null;
      state.isRetrySession = false;
      state.analytics = null;
      saveState();
      showToast("Reviewer generated successfully!", "success");
    } catch (err) {
      if (genStageTimer) clearInterval(genStageTimer);
      state.pendingGeneration = false;
      saveState();
      $("gen-error-text").textContent = err.message;
      $("gen-error-panel").classList.remove("hidden");
    } finally {
      isGenerating = false;
    }
  }

  async function handleGenerate(e) {
    e.preventDefault();
    clearAlert();
    if (!state.extracted || !state.extracted.combined_text) {
      showAlert("Please upload and extract your study materials first.");
      goToStep("upload");
      return;
    }

    const count = computeAutoQuestionCount();
    const diffEl = document.querySelector('input[name="difficulty"]:checked');
    const difficulty = diffEl ? diffEl.value : "medium";
    const studyModeEl = document.querySelector('input[name="study_mode"]:checked');
    const studyMode = state.method === "flashcards" ? "practice" : studyModeEl ? studyModeEl.value : "practice";

    state.showExplanations = $("show-explanations").checked;
    state.randomizeOrder = $("randomize-order").checked;

    const payload = {
      source_text: state.extracted.combined_text,
      source_filenames: state.extracted.documents.map((d) => d.filename),
      method: state.method,
      study_mode: studyMode,
      difficulty,
      question_count: count,
      auto_count: true,
      bloom_levels: [...BLOOM_LEVELS],
      bloom_distribution: { ...DEFAULT_BLOOM_DIST },
      knowledge_dimensions: [...KNOWLEDGE_DIMS],
      focus_chapters: [],
      include_create_tasks: $("include-create-tasks").checked,
      randomize_order: state.randomizeOrder,
    };

    await runGeneration(payload);
  }

  function initConfigureStep() {
    document.querySelectorAll('input[name="difficulty"], input[name="study_mode"]').forEach((el) => {
      el.addEventListener("change", updateConfigSummary);
    });

    $("configure-form").addEventListener("submit", handleGenerate);
    $("gen-retry-btn").addEventListener("click", () => {
      if (state.lastGeneratePayload) runGeneration(state.lastGeneratePayload);
    });
    $("gen-back-btn").addEventListener("click", () => goToStep("configure"));
    $("gen-start-study-btn").addEventListener("click", () => goToStep("study"));
  }

  // --- Step 5: Study Workspace ---
  function startTimer() {
    stopTimer();
    if (!state.startedAtMs) {
      state.startedAtMs = Date.now() - state.elapsedSeconds * 1000;
    }
    const tick = () => {
      state.elapsedSeconds = Math.floor((Date.now() - state.startedAtMs) / 1000);
      $("study-timer").textContent = formatDuration(state.elapsedSeconds);
    };
    tick();
    timerHandle = setInterval(tick, 1000);
  }

  function stopTimer() {
    if (timerHandle) {
      clearInterval(timerHandle);
      timerHandle = null;
    }
  }

  function countAnswered() {
    if (!state.reviewer) return 0;
    return state.reviewer.items.filter((item) => {
      const ans = state.answers[item.id];
      return ans !== undefined && ans !== null && String(ans).trim() !== "";
    }).length;
  }

  function getActiveFlashcardIndices() {
    const items = state.reviewer.items;
    const base = state.fcOrder.length === items.length ? state.fcOrder : items.map((_, i) => i);
    if (!state.fcDifficultOnly) return base;
    const diff = base.filter((idx) => state.answers[items[idx].id] === "review");
    return diff.length > 0 ? diff : base;
  }

  function renderStudyView() {
    if (!state.reviewer || !state.reviewer.items.length) return;

    startTimer();
    const rev = state.reviewer;
    const isFlashcards = rev.method === "flashcards";
    const total = rev.items.length;
    const done = countAnswered();
    const pct = Math.round((done / total) * 100);

    $("study-session-title").textContent = rev.title;
    $("study-method-badge").textContent = METHOD_LABELS[rev.method] || rev.method;
    $("study-mode-badge").textContent = isFlashcards
      ? "Active Recall"
      : rev.study_mode === "exam"
      ? "Examination Mode (Locked)"
      : "Practice Mode";
    $("study-progress-badge").textContent = `${done} / ${total} ${isFlashcards ? "Rated" : "Answered"}`;
    $("study-progress-bar").style.transform = `scaleX(${(done / total).toFixed(3)})`;

    $("flashcard-workspace").classList.toggle("hidden", !isFlashcards);
    $("quiz-workspace").classList.toggle("hidden", isFlashcards);

    if (isFlashcards) {
      $("fc-deck-summary").classList.add("hidden");
      $("flashcard-stage").classList.remove("hidden");
      $("fc-nav-bar").classList.remove("hidden");
      renderCurrentFlashcard();
    } else {
      renderCurrentQuestion();
      renderNavigator();
    }
  }

  // Flashcards
  async function flipFlashcard() {
    const indices = getActiveFlashcardIndices();
    const item = state.reviewer.items[indices[state.currentIndex]];
    state.flashcardFlipped = !state.flashcardFlipped;
    $("flashcard-card").classList.toggle("is-flipped", state.flashcardFlipped);

    if (state.flashcardFlipped && !state.flashcardReveals[item.id]) {
      $("fc-answer-text").textContent = "Revealing answer…";
      $("fc-explanation-text").textContent = "";
      $("fc-takeaway-wrap").classList.add("hidden");
      try {
        const revealed = await apiJson("/api/flashcards/reveal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ session_token: state.sessionToken, item_id: item.id }),
        });
        state.flashcardReveals[item.id] = revealed;
        saveState();
        renderCurrentFlashcard();
      } catch (err) {
        showAlert(err.message);
      }
    }
  }

  function renderCurrentFlashcard() {
    const items = state.reviewer.items;
    const indices = getActiveFlashcardIndices();
    if (state.currentIndex >= indices.length) state.currentIndex = 0;
    const item = items[indices[state.currentIndex]];
    const reveal = state.flashcardReveals[item.id];

    const reviewCount = items.filter((it) => state.answers[it.id] === "review").length;
    const diffBtn = $("fc-filter-difficult-btn");
    diffBtn.classList.toggle("hidden", reviewCount === 0);
    diffBtn.textContent = state.fcDifficultOnly ? "All Cards" : `Difficult Only (${reviewCount})`;

    $("fc-card-num").textContent = `Card #${state.currentIndex + 1}`;
    $("fc-prompt-text").textContent = item.prompt;

    if (reveal) {
      $("fc-answer-text").textContent = reveal.answer;
      $("fc-explanation-text").textContent = state.showExplanations ? reveal.explanation : "";
      if (reveal.key_takeaway) {
        $("fc-takeaway-text").textContent = `Keywords: ${reveal.key_takeaway}`;
        $("fc-takeaway-wrap").classList.remove("hidden");
      } else {
        $("fc-takeaway-wrap").classList.add("hidden");
      }
    }

    $("flashcard-card").classList.toggle("is-flipped", state.flashcardFlipped);
    $("fc-counter").textContent = `Card ${state.currentIndex + 1} of ${indices.length}`;
    $("fc-prev-btn").disabled = state.currentIndex === 0;
    $("fc-next-btn").textContent = state.currentIndex === indices.length - 1 ? "Finish Deck" : "Next Card";

    const rating = state.answers[item.id];
    $("fc-rate-review").classList.toggle("btn-primary", rating === "review");
    $("fc-rate-mastered").classList.toggle("btn-primary", rating === "mastered");
  }

  function showFlashcardDeckSummary() {
    const items = state.reviewer.items;
    const knowCount = items.filter((it) => state.answers[it.id] === "mastered").length;
    const revCount = items.filter((it) => state.answers[it.id] === "review").length;

    $("fc-summary-total").textContent = String(items.length);
    $("fc-summary-know").textContent = String(knowCount);
    $("fc-summary-review").textContent = String(revCount);
    $("fc-review-difficult-btn").classList.toggle("hidden", revCount === 0);

    $("flashcard-stage").classList.add("hidden");
    $("fc-nav-bar").classList.add("hidden");
    $("fc-deck-summary").classList.remove("hidden");
  }

  function rateFlashcard(rating) {
    const items = state.reviewer.items;
    const indices = getActiveFlashcardIndices();
    const item = items[indices[state.currentIndex]];
    state.answers[item.id] = rating;
    const done = countAnswered();
    $("study-progress-badge").textContent = `${done} / ${items.length} Rated`;
    $("study-progress-bar").style.transform = `scaleX(${(done / items.length).toFixed(3)})`;
    saveState();

    showToast(rating === "mastered" ? "Marked as Know It" : "Added to Difficult Cards", rating === "mastered" ? "success" : "warning");

    if (state.currentIndex < indices.length - 1) {
      state.currentIndex += 1;
      state.flashcardFlipped = false;
      renderCurrentFlashcard();
    } else {
      showFlashcardDeckSummary();
    }
  }

  // Quiz
  function updateQuizActionButtons(item, items) {
    const isPractice = state.reviewer.study_mode === "practice";
    const nextBtn = $("q-next-btn");
    $("q-prev-btn").disabled = state.currentIndex === 0;

    if (isPractice && !state.practiceFeedback[item.id]) {
      const ans = state.answers[item.id];
      const hasAns = ans !== undefined && ans !== null && String(ans).trim() !== "";
      nextBtn.textContent = "Confirm Answer";
      nextBtn.disabled = !hasAns;
    } else {
      nextBtn.textContent = state.currentIndex === items.length - 1 ? "Evaluate Answers" : "Next Question";
      nextBtn.disabled = false;
    }
  }

  function renderCurrentQuestion() {
    const items = state.reviewer.items;
    const item = items[state.currentIndex];
    const savedAnswer = state.answers[item.id];
    const feedback = state.practiceFeedback[item.id];

    $("q-number-label").textContent = `Question ${state.currentIndex + 1} of ${items.length}`;
    $("q-type-badge").textContent = TYPE_LABELS[item.item_type] || item.item_type;
    $("q-prompt").textContent = item.prompt;

    const answerArea = $("q-answer-area");
    const charCounter = $("q-char-counter");
    answerArea.innerHTML = "";
    charCounter.classList.add("hidden");

    if (item.item_type === "multiple_choice") {
      item.options.forEach((opt, idx) => {
        const letter = String.fromCharCode(65 + idx);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "option-btn";
        if (savedAnswer === idx) btn.classList.add("is-selected");
        if (feedback) {
          if (savedAnswer === idx) {
            btn.classList.add(feedback.is_correct ? "is-correct" : "is-incorrect");
          } else if (!feedback.is_correct && opt === feedback.correct_answer) {
            btn.classList.add("is-correct");
          }
        }
        btn.innerHTML = `<span class="option-key">${letter}</span><span>${escapeHtml(opt)}</span>`;
        btn.addEventListener("click", () => {
          state.answers[item.id] = idx;
          delete state.practiceFeedback[item.id];
          saveState();
          renderStudyView();
        });
        answerArea.appendChild(btn);
      });
    } else if (item.item_type === "true_false") {
      const row = document.createElement("div");
      row.className = "tf-row";
      ["True", "False"].forEach((val, idx) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "option-btn";
        if (savedAnswer === val) btn.classList.add("is-selected");
        if (feedback) {
          if (savedAnswer === val) {
            btn.classList.add(feedback.is_correct ? "is-correct" : "is-incorrect");
          } else if (!feedback.is_correct && val === feedback.correct_answer) {
            btn.classList.add("is-correct");
          }
        }
        btn.innerHTML = `<span class="option-key">${idx === 0 ? "T" : "F"}</span><span>${val}</span>`;
        btn.addEventListener("click", () => {
          state.answers[item.id] = val;
          delete state.practiceFeedback[item.id];
          saveState();
          renderStudyView();
        });
        row.appendChild(btn);
      });
      answerArea.appendChild(row);
    } else if (item.item_type === "identification" || item.item_type === "fill_in_the_blanks") {
      const input = document.createElement("input");
      input.type = "text";
      input.className = "input-field";
      input.placeholder =
        item.item_type === "fill_in_the_blanks"
          ? "Type the missing word or phrase..."
          : "Type the exact term or concept...";
      input.value = savedAnswer ? String(savedAnswer) : "";
      input.addEventListener("input", () => {
        state.answers[item.id] = input.value;
        delete state.practiceFeedback[item.id];
        renderPracticeFeedbackBox(null);
        const done = countAnswered();
        $("study-progress-badge").textContent = `${done} / ${items.length} Answered`;
        $("study-progress-bar").style.transform = `scaleX(${(done / items.length).toFixed(3)})`;
        renderNavigator();
        updateQuizActionButtons(item, items);
        saveState();
      });
      answerArea.appendChild(input);
    } else {
      const textarea = document.createElement("textarea");
      textarea.className = "input-field textarea-field";
      textarea.placeholder =
        item.item_type === "create_task"
          ? "Write your answer covering each point below..."
          : "Write a clear answer based on your notes...";
      textarea.value = savedAnswer ? String(savedAnswer) : "";
      charCounter.classList.remove("hidden");
      charCounter.textContent = `${textarea.value.length} characters`;
      textarea.addEventListener("input", () => {
        state.answers[item.id] = textarea.value;
        delete state.practiceFeedback[item.id];
        renderPracticeFeedbackBox(null);
        charCounter.textContent = `${textarea.value.length} characters`;
        const done = countAnswered();
        $("study-progress-badge").textContent = `${done} / ${items.length} Answered`;
        $("study-progress-bar").style.transform = `scaleX(${(done / items.length).toFixed(3)})`;
        renderNavigator();
        updateQuizActionButtons(item, items);
        saveState();
      });
      answerArea.appendChild(textarea);
    }

    const rubricBox = $("q-rubric-box");
    if (item.rubric_hints && item.rubric_hints.length > 0) {
      rubricBox.classList.remove("hidden");
      $("q-rubric-list").innerHTML = item.rubric_hints.map((c) => `<li>${escapeHtml(c)}</li>`).join("");
    } else {
      rubricBox.classList.add("hidden");
    }

    renderPracticeFeedbackBox(feedback);
    updateQuizActionButtons(item, items);
  }

  function renderPracticeFeedbackBox(fb) {
    const box = $("q-feedback-box");
    if (!fb) {
      box.classList.add("hidden");
      box.innerHTML = "";
      return;
    }

    box.classList.remove("hidden", "is-correct", "is-partial", "is-incorrect");
    const statusClass =
      fb.verdict === "correct" || fb.is_correct
        ? "is-correct"
        : fb.verdict === "partial"
        ? "is-partial"
        : "is-incorrect";
    box.classList.add(statusClass);

    if (fb.rubric_breakdown) {
      const verdictLabel = fb.verdict
        ? fb.verdict.charAt(0).toUpperCase() + fb.verdict.slice(1)
        : "Reviewed";
      const rubricRows = fb.rubric_breakdown
        .map((r) => `<li><strong>${escapeHtml(r.criterion)}</strong> (${escapeHtml(r.met)}): ${escapeHtml(r.feedback)}</li>`)
        .join("");
      box.innerHTML = `
        <p><strong>Score: ${escapeHtml(fb.score_percent)}% (${escapeHtml(verdictLabel)})</strong></p>
        <p>${escapeHtml(fb.feedback)}</p>
        ${rubricRows ? `<ul>${rubricRows}</ul>` : ""}
        <p><strong>Correct Answer:</strong> ${escapeHtml(fb.model_answer)}</p>
        ${state.showExplanations ? `<p><strong>Explanation:</strong> ${escapeHtml(fb.explanation)}</p>` : ""}
      `;
    } else {
      const currentItem = state.reviewer && state.reviewer.items ? state.reviewer.items[state.currentIndex] : null;
      const highlightsChoice = Boolean(
        currentItem && (currentItem.item_type === "multiple_choice" || currentItem.item_type === "true_false")
      );
      const headline = fb.is_correct
        ? "Correct."
        : highlightsChoice
        ? "Incorrect."
        : `Incorrect. Correct answer: ${fb.correct_answer}`;
      box.innerHTML = `
        <p><strong>${escapeHtml(headline)}</strong></p>
        ${highlightsChoice || state.showExplanations ? `<p>${escapeHtml(fb.explanation)}</p>` : ""}
      `;
    }
  }

  async function handlePracticeCheck() {
    clearAlert();
    const item = state.reviewer.items[state.currentIndex];
    const ans = state.answers[item.id];
    if (ans === undefined || ans === null || String(ans).trim() === "") {
      showToast("Enter or select an answer before checking.", "warning");
      return;
    }

    const btn = $("q-next-btn");
    const isSubjective = item.item_type === "short_answer" || item.item_type === "create_task";
    setButtonLoading(btn, true, isSubjective ? "Evaluating…" : "Checking…");

    try {
      const endpoint = isSubjective ? "/api/short-answer/evaluate" : "/api/quiz/check-answer";
      const body = isSubjective
        ? { session_token: state.sessionToken, item_id: item.id, response_text: String(ans) }
        : { session_token: state.sessionToken, item_id: item.id, answer: ans };

      const data = await apiJson(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      state.practiceFeedback[item.id] = data;
      saveState();
      setButtonLoading(btn, false);
      renderCurrentQuestion();
    } catch (err) {
      setButtonLoading(btn, false);
      showAlert(err.message);
    }
  }

  function renderNavigator() {
    const items = state.reviewer.items;
    const isPractice = state.reviewer.study_mode === "practice";
    const hasPartialTypes = items.some((it) => it.item_type === "short_answer" || it.item_type === "create_task");
    document.querySelectorAll("#q-nav-legend .exam-only-legend").forEach((el) => {
      el.classList.toggle("hidden", isPractice);
    });
    document.querySelectorAll("#q-nav-legend .practice-only-legend").forEach((el) => {
      const needsPartial = el.classList.contains("partial-only-legend");
      el.classList.toggle("hidden", !isPractice || (needsPartial && !hasPartialTypes));
    });
    const countLabel = `${countAnswered()}/${items.length}`;
    $("nav-answered-count").textContent = countLabel;
    const toggleCount = $("nav-toggle-count");
    if (toggleCount) toggleCount.textContent = countLabel;
    const grid = $("q-nav-grid");
    grid.innerHTML = items
      .map((item, idx) => {
        const ans = state.answers[item.id];
        const hasAns = ans !== undefined && ans !== null && String(ans).trim() !== "";
        const fb = state.practiceFeedback[item.id];
        let stateClass = "";
        if (fb) {
          stateClass =
            fb.verdict === "correct" || fb.is_correct
              ? "is-correct"
              : fb.verdict === "partial"
              ? "is-partial"
              : "is-incorrect";
        } else if (hasAns) {
          stateClass = "is-answered";
        }
        const classes = [
          "nav-tile",
          stateClass,
          idx === state.currentIndex ? "is-current" : "",
        ]
          .filter(Boolean)
          .join(" ");
        return `<button type="button" class="${classes}" data-idx="${idx}" aria-label="Question ${idx + 1}">${idx + 1}</button>`;
      })
      .join("");

    grid.querySelectorAll(".nav-tile").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.currentIndex = Number(btn.dataset.idx);
        renderStudyView();
      });
    });
  }

  async function submitSession(force = false) {
    clearAlert();
    const total = state.reviewer.items.length;
    const answered = countAnswered();
    if (!force && answered < total && state.reviewer.method !== "flashcards") {
      const remaining = total - answered;
      openModal({
        title: "Submit Incomplete Reviewer?",
        body: `You still have ${remaining} unanswered question${remaining === 1 ? "" : "s"}. Unanswered items will be marked for review.`,
        okLabel: "Submit Anyway",
        onConfirm: () => submitSession(true),
      });
      return;
    }

    const btn =
      state.reviewer?.method === "flashcards" ? $("fc-finish-summary-btn") : $("q-next-btn");
    if (btn) setButtonLoading(btn, true, "Grading…");
    try {
      const data = await apiJson("/api/quiz/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_token: state.sessionToken,
          answers: state.answers,
          elapsed_seconds: state.elapsedSeconds,
        }),
      });
      state.sessionToken = data.completed_token;
      state.expiresAt = data.expires_at;
      state.analytics = data.analytics;
      state.results = data.results;
      if (!state.isRetrySession || !state.originalResults) {
        state.originalResults = data.results;
      }
      stopTimer();
      goToStep("results");
    } catch (err) {
      showAlert(err.message);
    } finally {
      setButtonLoading(btn, false);
    }
  }

  function initStudyStep() {
    $("study-exit-btn").addEventListener("click", () => {
      openModal({
        title: "Leave This Study Session?",
        body: "If you leave this session, your current reviewer and progress will be lost.",
        okLabel: "Leave to Home",
        onConfirm: clearAllSession,
      });
    });

    $("flashcard-card").addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      flipFlashcard();
    });
    $("flashcard-card").addEventListener("keydown", (e) => {
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        flipFlashcard();
      }
    });
    $("fc-flip-btn").addEventListener("click", flipFlashcard);
    $("fc-prev-btn").addEventListener("click", () => {
      if (state.currentIndex > 0) {
        state.currentIndex -= 1;
        state.flashcardFlipped = false;
        renderCurrentFlashcard();
      }
    });
    $("fc-next-btn").addEventListener("click", () => {
      const indices = getActiveFlashcardIndices();
      if (state.currentIndex < indices.length - 1) {
        state.currentIndex += 1;
        state.flashcardFlipped = false;
        renderCurrentFlashcard();
      } else {
        showFlashcardDeckSummary();
      }
    });
    $("fc-shuffle-btn").addEventListener("click", () => {
      const arr = [...state.fcOrder];
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      state.fcOrder = arr;
      state.currentIndex = 0;
      state.flashcardFlipped = false;
      renderCurrentFlashcard();
      showToast("Flashcard deck shuffled", "success");
    });
    $("fc-filter-difficult-btn").addEventListener("click", () => {
      state.fcDifficultOnly = !state.fcDifficultOnly;
      state.currentIndex = 0;
      state.flashcardFlipped = false;
      renderCurrentFlashcard();
    });
    $("fc-rate-review").addEventListener("click", () => rateFlashcard("review"));
    $("fc-rate-mastered").addEventListener("click", () => rateFlashcard("mastered"));
    $("fc-restart-btn").addEventListener("click", () => {
      state.fcDifficultOnly = false;
      state.currentIndex = 0;
      state.flashcardFlipped = false;
      renderStudyView();
    });
    $("fc-review-difficult-btn").addEventListener("click", () => {
      state.fcDifficultOnly = true;
      state.currentIndex = 0;
      state.flashcardFlipped = false;
      renderStudyView();
    });
    $("fc-finish-summary-btn").addEventListener("click", () => submitSession(true));

    $("q-prev-btn").addEventListener("click", () => {
      if (state.currentIndex > 0) {
        state.currentIndex -= 1;
        renderStudyView();
      }
    });
    $("q-next-btn").addEventListener("click", () => {
      const items = state.reviewer.items;
      const item = items[state.currentIndex];
      if (state.reviewer.study_mode === "practice" && !state.practiceFeedback[item.id]) {
        handlePracticeCheck();
        return;
      }
      if (state.currentIndex < items.length - 1) {
        state.currentIndex += 1;
        renderStudyView();
      } else {
        submitSession(false);
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !$("extract-modal").classList.contains("hidden")) {
        closeExtractModal();
        return;
      }
      if (e.key === "Escape" && !$("confirm-modal").classList.contains("hidden")) {
        closeModal();
        return;
      }
      if (state.step !== "study" || !state.reviewer) return;
      const tag = document.activeElement ? document.activeElement.tagName : "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (state.reviewer.method === "flashcards") {
        const indices = getActiveFlashcardIndices();
        if (e.key === " ") {
          e.preventDefault();
          flipFlashcard();
        } else if (e.key === "1" && state.flashcardFlipped) {
          rateFlashcard("review");
        } else if (e.key === "2" && state.flashcardFlipped) {
          rateFlashcard("mastered");
        } else if (e.key === "ArrowLeft" && state.currentIndex > 0) {
          state.currentIndex -= 1;
          state.flashcardFlipped = false;
          renderCurrentFlashcard();
        } else if (e.key === "ArrowRight" && state.currentIndex < indices.length - 1) {
          state.currentIndex += 1;
          state.flashcardFlipped = false;
          renderCurrentFlashcard();
        }
        return;
      }

      const item = state.reviewer.items[state.currentIndex];
      if (item.item_type === "multiple_choice" && ["1", "2", "3", "4"].includes(e.key)) {
        const idx = Number(e.key) - 1;
        if (idx < item.options.length) {
          state.answers[item.id] = idx;
          delete state.practiceFeedback[item.id];
          saveState();
          renderStudyView();
        }
      } else if (item.item_type === "true_false" && (e.key.toLowerCase() === "t" || e.key.toLowerCase() === "f")) {
        state.answers[item.id] = e.key.toLowerCase() === "t" ? "True" : "False";
        delete state.practiceFeedback[item.id];
        saveState();
        renderStudyView();
      }
    });
  }

  // --- Step 6: Results & Analytics ---
  function animateCount(el, target, suffix = "", decimals = 0) {
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.textContent = `${target.toFixed(decimals)}${suffix}`;
      return;
    }
    const start = performance.now();
    const duration = 520;
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const val = target * (1 - Math.pow(1 - t, 3));
      el.textContent = `${val.toFixed(decimals)}${suffix}`;
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function barClass(pct) {
    if (pct >= 80) return "is-good";
    if (pct >= 60) return "is-mid";
    return "is-low";
  }

  function renderBars(containerId, stats) {
    const el = $(containerId);
    if (!stats || stats.length === 0) {
      el.innerHTML = `<p class="empty-state">No data recorded.</p>`;
      return;
    }
    el.innerHTML = stats
      .map(
        (s) => `
      <div>
        <div class="bar-row-head">
          <span><strong>${escapeHtml(s.label)}</strong> (${s.total_items} item${s.total_items === 1 ? "" : "s"})</span>
          <span class="tabular-nums">${s.accuracy_percent.toFixed(0)}%</span>
        </div>
        <div class="bar-track">
          <div class="bar-fill ${barClass(s.accuracy_percent)}" data-pct="${s.accuracy_percent}"></div>
        </div>
      </div>`
      )
      .join("");

    // Set scaleX via DOM property so strict CSP (no inline style attributes) never blocks bar widths.
    el.querySelectorAll(".bar-fill").forEach((bar) => {
      const pct = Number(bar.dataset.pct || 0);
      const scale = pct > 0 ? Math.max(0.04, Math.min(1, pct / 100)) : 0;
      bar.style.transform = `scaleX(${scale.toFixed(3)})`;
    });
  }

  function renderResultsView() {
    const a = state.analytics;
    const r = state.results;
    if (!a || !r) return;

    $("results-subtitle").textContent = `${state.reviewer.title} / ${METHOD_LABELS[state.reviewer.method]} / Level: ${a.mastery_band}`;

    const missed = r.filter((item) => item.verdict !== "correct");
    $("retry-incorrect-btn").classList.toggle("hidden", missed.length === 0);

    $("results-summary-cards").innerHTML = `
      <div class="metric-card">
        <span class="metric-label">Final Score</span>
        <span class="metric-value tabular-nums">${a.earned_points} / ${a.max_points}</span>
        <span class="metric-sub">${escapeHtml(a.mastery_band)}</span>
      </div>
      <div class="metric-card">
        <span class="metric-label">Percentage</span>
        <span class="metric-value tabular-nums" id="res-pct-num">0%</span>
        <span class="metric-sub">${a.answered_count} of ${a.total_items} answered</span>
      </div>
      <div class="metric-card">
        <span class="metric-label">Correct Answers</span>
        <span class="metric-value tabular-nums is-good-text" id="res-ok-num">0</span>
        <span class="metric-sub">Answered right</span>
      </div>
      <div class="metric-card">
        <span class="metric-label">Needs Review</span>
        <span class="metric-value tabular-nums is-warn-text" id="res-miss-num">0</span>
        <span class="metric-sub">${a.partial_count} partial, ${a.incorrect_count} incorrect</span>
      </div>
      <div class="metric-card">
        <span class="metric-label">Completion Time</span>
        <span class="metric-value tabular-nums">${formatDuration(a.elapsed_seconds)}</span>
        <span class="metric-sub">Active study</span>
      </div>
    `;

    animateCount($("res-pct-num"), a.percentage, "%", 1);
    animateCount($("res-ok-num"), a.correct_count, "", 0);
    animateCount($("res-miss-num"), a.partial_count + a.incorrect_count, "", 0);

    const insightStats =
      a.by_chapter && a.by_chapter.length > 1 ? a.by_chapter : a.by_topic || a.by_chapter || [];
    renderBars("chart-topics", insightStats.slice(0, 12));

    const strengthsHtml =
      a.strengths && a.strengths.length
        ? a.strengths.map((s) => `<li class="rec-item"><strong>${escapeHtml(s.area)}</strong>: ${escapeHtml(s.advice)}</li>`).join("")
        : `<li class="rec-item">Answer more questions correctly to highlight your strongest topics.</li>`;

    const weakHtml =
      a.weak_areas && a.weak_areas.length
        ? a.weak_areas.map((w) => `<li class="rec-item"><strong>${escapeHtml(w.area)}</strong>: ${escapeHtml(w.advice)}</li>`).join("")
        : `<li class="rec-item">No weak topics flagged. Good work.</li>`;

    $("recommendations-panel").innerHTML = `
      <div><h3>Strengths</h3><ul class="rec-list">${strengthsHtml}</ul></div>
      <div><h3>Focus Next</h3><ul class="rec-list">${weakHtml}</ul></div>
    `;

    renderReviewItemsList();
    renderPrintStudySheet();
  }

  function renderPrintStudySheet() {
    const sheet = $("print-study-sheet");
    const items = state.originalResults || state.results || [];
    if (!sheet || !items.length) return;

    const sourceReviewer = state.originalReviewer || state.reviewer;
    const title = (sourceReviewer && sourceReviewer.title) || "ARAL Study Reviewer";
    const rowsHtml = items
      .map((item, idx) => {
        const num = idx + 1;
        const normCorrect = (item.correct_answer || "").trim().toLowerCase();
        const optsHtml =
          item.options && item.options.length
            ? `<ol class="print-opts" type="A">${item.options
                .map((opt) => {
                  const isCorrect = opt.trim().toLowerCase() === normCorrect;
                  return isCorrect
                    ? `<li><span class="print-opt-correct">${escapeHtml(opt)} (Correct)</span></li>`
                    : `<li>${escapeHtml(opt)}</li>`;
                })
                .join("")}</ol>`
            : "";
        const answerText = item.model_answer || item.correct_answer;
        const inlineAnswer =
          item.options && item.options.length
            ? ""
            : `<p class="print-ans"><strong>Answer:</strong> <span class="print-opt-correct">${escapeHtml(answerText)}</span></p>`;
        const explanationText = item.explanation || answerText;
        return `<div class="print-item">
          <p class="print-q">${num}. ${escapeHtml(item.prompt)}</p>
          ${optsHtml}
          ${inlineAnswer}
          <p class="print-ans"><strong>Explanation:</strong> ${escapeHtml(explanationText)}</p>
        </div>`;
      })
      .join("");

    sheet.innerHTML = `
      <h1 class="print-sheet-title">${escapeHtml(title)}</h1>
      <p class="print-sheet-meta">${escapeHtml(METHOD_LABELS[state.reviewer.method] || "")}, ${items.length} Questions &amp; Answer Key</p>
      ${rowsHtml}
    `;
  }

  function renderReviewItemsList() {
    const filter = state.reviewFilter;
    const indexed = (state.results || []).map((item, idx) => ({ item, num: idx + 1 }));
    const filtered = indexed.filter(({ item }) => {
      if (filter === "needs_review") return item.verdict !== "correct";
      if (filter === "correct") return item.verdict === "correct";
      if (filter === "create") return item.item_type === "create_task";
      return true;
    });

    const el = $("results-items-list");
    if (filtered.length === 0) {
      el.innerHTML = `<p class="empty-state">No items match this filter.</p>`;
      return;
    }

    el.innerHTML = filtered
      .map(
        ({ item, num }) => `
      <article class="review-item">
        <div class="review-item-head">
          <div class="question-tags">
            <strong>#${num}</strong>
            <span class="badge">${escapeHtml(TYPE_LABELS[item.item_type] || item.item_type)}</span>
            <span class="badge">${escapeHtml(item.chapter)} / ${escapeHtml(item.topic)}</span>
          </div>
          <span class="verdict-pill is-${escapeHtml(item.verdict)}">
            ${escapeHtml(item.verdict.toUpperCase())}
          </span>
        </div>
        <p class="review-prompt">${escapeHtml(item.prompt)}</p>
        <p class="review-detail"><strong>Your response:</strong> ${escapeHtml(item.user_answer_display)}</p>
        <p class="review-detail"><strong>Correct Answer:</strong> ${escapeHtml(item.model_answer || item.correct_answer)}</p>
        ${item.feedback ? `<p class="review-detail"><strong>Feedback:</strong> ${escapeHtml(item.feedback)}</p>` : ""}
        ${state.showExplanations ? `<p class="review-detail"><strong>Explanation:</strong> ${escapeHtml(item.explanation)}</p>` : ""}
      </article>`
      )
      .join("");
  }

  async function retryIncorrectQuestions() {
    const missedIds = (state.results || []).filter((item) => item.verdict !== "correct").map((item) => item.id);
    if (missedIds.length === 0) return;

    const btn = $("retry-incorrect-btn");
    setButtonLoading(btn, true, "Preparing Retry…");
    try {
      const data = await apiJson("/api/quiz/retry-incorrect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_token: state.sessionToken, incorrect_item_ids: missedIds }),
      });
      state.sessionToken = data.session_token;
      state.expiresAt = data.expires_at;
      state.reviewer = data;
      state.isRetrySession = true;
      state.currentIndex = 0;
      state.fcOrder = data.items.map((_, i) => i);
      state.fcDifficultOnly = false;
      state.answers = {};
      state.flagged = {};
      state.practiceFeedback = {};
      state.flashcardReveals = {};
      state.flashcardFlipped = false;
      state.elapsedSeconds = 0;
      state.startedAtMs = Date.now();
      state.results = null;
      state.analytics = null;
      saveState();
      goToStep("study");
      showToast(`Retrying ${missedIds.length} missed question${missedIds.length === 1 ? "" : "s"} in Practice Mode`, "success");
    } catch (err) {
      showAlert(err.message);
    } finally {
      setButtonLoading(btn, false);
    }
  }

  async function clearAllSession() {
    stopTimer();
    try {
      await fetch("/api/session/clear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_token: state.sessionToken }),
      });
    } catch (_) {}

    sessionStorage.removeItem(STORAGE_KEY);
    state.method = null;
    state.queuedFiles = [];
    state.extracted = null;
    state.focusChapters = [];
    state.sessionToken = null;
    state.expiresAt = null;
    state.reviewer = null;
    state.originalReviewer = null;
    state.currentIndex = 0;
    state.fcOrder = [];
    state.fcDifficultOnly = false;
    state.answers = {};
    state.flagged = {};
    state.practiceFeedback = {};
    state.flashcardReveals = {};
    state.flashcardFlipped = false;
    state.startedAtMs = null;
    state.elapsedSeconds = 0;
    state.results = null;
    state.originalResults = null;
    state.isRetrySession = false;
    state.analytics = null;
    state.lastGeneratePayload = null;
    state.generationQueue = null;
    state.pendingGeneration = false;
    goToStep("landing");
    showToast("Session cleared", "success");
  }

  function initResultsAndChrome() {
    const filterSelect = $("review-filter-select");
    if (filterSelect) {
      filterSelect.addEventListener("change", () => {
        state.reviewFilter = filterSelect.value;
        renderReviewItemsList();
      });
    }

    $("retry-incorrect-btn").addEventListener("click", retryIncorrectQuestions);
    $("export-pdf-btn").addEventListener("click", () => {
      renderPrintStudySheet();
      window.print();
    });

    $("study-same-notes-btn").addEventListener("click", () => goToStep("method"));
    $("results-home-btn").addEventListener("click", () => goToStep("landing"));
    $("brand-home-btn").addEventListener("click", () => goToStep("landing"));
    $("global-alert-dismiss").addEventListener("click", clearAlert);

    $("confirm-modal-cancel").addEventListener("click", closeModal);
    $("confirm-modal-close").addEventListener("click", closeModal);
    $("confirm-modal-ok").addEventListener("click", () => {
      const fn = modalConfirmHandler;
      closeModal();
      if (typeof fn === "function") fn();
    });
    $("confirm-modal").addEventListener("click", (e) => {
      if (e.target === $("confirm-modal")) closeModal();
    });

    document.querySelectorAll("[data-go-step]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.goStep;
        if (!btn.disabled && target) goToStep(target);
      });
    });

    const changeMethodWrap = $("config-method-dropdown");
    const changeMethodBtn = $("config-change-method-btn");
    if (changeMethodWrap && changeMethodBtn) {
      const setMenuOpen = (open) => {
        changeMethodWrap.classList.toggle("is-open", open);
        changeMethodBtn.setAttribute("aria-expanded", String(open));
      };
      changeMethodBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        setMenuOpen(!changeMethodWrap.classList.contains("is-open"));
      });
      document.addEventListener("click", (e) => {
        if (!changeMethodWrap.contains(e.target)) setMenuOpen(false);
      });
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") setMenuOpen(false);
      });
    }

    document.querySelectorAll(".method-dropdown-item[data-switch-method]").forEach((item) => {
      item.addEventListener("click", () => {
        const nextMethod = item.dataset.switchMethod;
        if (!nextMethod) return;
        state.method = nextMethod;
        saveState();
        renderMethodCards();
        renderUploadView();
        renderConfigureView();
        const wrap = item.closest(".method-dropdown-wrap");
        if (wrap) wrap.classList.remove("is-open");
        const trigger = $("config-change-method-btn");
        if (trigger) trigger.setAttribute("aria-expanded", "false");
        showToast(`Switched to ${METHOD_LABELS[nextMethod] || nextMethod}`, "success");
      });
    });

    const toggleNavBtn = $("toggle-nav-btn");
    if (toggleNavBtn) {
      toggleNavBtn.addEventListener("click", () => {
        const navPanel = $("navigator-panel");
        const workspace = $("quiz-workspace");
        if (!navPanel || !workspace) return;
        const willOpen = navPanel.classList.contains("hidden");
        navPanel.classList.toggle("hidden", !willOpen);
        workspace.classList.toggle("has-nav-open", willOpen);
        toggleNavBtn.setAttribute("aria-expanded", String(willOpen));
      });
    }

    document.querySelectorAll(".results-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        const target = tab.dataset.resultsTab;
        document.querySelectorAll(".results-tab").forEach((t) => {
          const isMatch = t === tab;
          t.classList.toggle("active", isMatch);
          t.setAttribute("aria-selected", String(isMatch));
        });
        $("results-tab-review").classList.toggle("hidden", target !== "review");
        $("results-tab-insights").classList.toggle("hidden", target !== "insights");
      });
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    document.documentElement.setAttribute("data-theme", "light");
    restoreState();
    initLanding();
    initMethodStep();
    initUploadStep();
    initConfigureStep();
    initStudyStep();
    initResultsAndChrome();
    if (state.pendingGeneration && (state.generationQueue || state.lastGeneratePayload)) {
      runGeneration(state.generationQueue || state.lastGeneratePayload);
    } else {
      goToStep(state.step || "landing");
    }
  });
})();
