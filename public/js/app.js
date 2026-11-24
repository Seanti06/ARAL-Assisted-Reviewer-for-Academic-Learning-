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
    short_answer: "Short-Answer Questions",
    mixed: "Mixed Examination",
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
    create_task: "Create Practical Task",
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

  function showToast(message, kind = "success") {
    const region = $("toast-region");
    Array.from(region.children).forEach((el) => {
      if (el.textContent === message) el.remove();
    });
    const toast = document.createElement("div");
    toast.className = `toast-item is-${kind}`;
    toast.textContent = message;
    region.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3600);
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

    const startFlow = () => goToStep("method");
    $("hero-start-btn").addEventListener("click", startFlow);
    if ($("landing-final-cta")) $("landing-final-cta").addEventListener("click", startFlow);

    document.querySelectorAll("[data-preview-tab]").forEach((tab) => {
      tab.addEventListener("click", () => {
        const mode = tab.dataset.previewTab;
        document.querySelectorAll("[data-preview-tab]").forEach((t) => {
          const active = t === tab;
          t.classList.toggle("active", active);
          t.setAttribute("aria-selected", String(active));
        });
        $("hero-preview-quiz").classList.toggle("hidden", mode !== "quiz");
        $("hero-preview-flashcard").classList.toggle("hidden", mode !== "flashcard");
      });
    });

    const miniFc = $("hero-mini-fc");
    if (miniFc) {
      let flipped = false;
      miniFc.addEventListener("click", () => {
        flipped = !flipped;
        miniFc.classList.toggle("is-flipped", flipped);
        $("hero-fc-side").textContent = flipped ? "Back · Tap to flip" : "Front · Tap to flip";
        $("hero-fc-text").textContent = flipped
          ? "Jupiter — the fifth planet from the Sun."
          : "What is the largest planet in our solar system?";
      });
    }

    document.querySelectorAll("#hero-preview-options .preview-opt").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#hero-preview-options .preview-opt").forEach((b) => {
          b.classList.remove("is-correct", "is-wrong");
        });
        const ok = btn.dataset.correct === "true";
        btn.classList.add(ok ? "is-correct" : "is-wrong");
        const fb = $("hero-preview-feedback");
        if (fb) {
          fb.textContent = ok
            ? "Correct! There are 7 continents on Earth."
            : "Incorrect — there are 7 continents on Earth.";
          fb.classList.toggle("is-good", ok);
          fb.classList.toggle("is-bad", !ok);
        }
      });
    });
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
    const totalBytes = state.queuedFiles.reduce((sum, f) => sum + f.size, 0);
    const pct = Math.min(100, Math.round((totalBytes / MAX_BYTES) * 100));
    const overLimit = totalBytes > MAX_BYTES;

    $("upload-size-text").textContent = `${formatBytes(totalBytes)} / ${formatBytes(MAX_BYTES)}`;
    const bar = $("upload-size-bar");
    bar.style.width = `${pct}%`;
    bar.classList.toggle("is-warn", pct >= 80 && !overLimit);
    bar.classList.toggle("is-over", overLimit);
    $("upload-size-bar-wrap").setAttribute("aria-valuenow", String(pct));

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

      const preview = state.extracted.combined_text.slice(0, 900);
      $("extract-text-preview").textContent =
        state.extracted.combined_text.length > 900 ? `${preview}...` : preview;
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
    setButtonLoading(btn, true, "Extracting...");
    try {
      const data = await apiJson("/api/extract", { method: "POST", body: formData, retryOnDrop: true });
      state.extracted = data;
      state.focusChapters = [];
      saveState();
      renderUploadView();
      openExtractModal();
      showToast("Documents extracted and validated!", "success");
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

  function splitTextIntoContentSegments(rawText, maxChars = 12000) {
    const trimmed = String(rawText || "").trim();
    if (!trimmed) return [];
    if (trimmed.length <= maxChars) return [trimmed];

    const headerMatch = trimmed.match(/^(=== SOURCE: [^\n]+ ===)\s*/);
    const header = headerMatch ? headerMatch[1] : "";
    const body = headerMatch ? trimmed.slice(headerMatch[0].length) : trimmed;

    let paragraphs = body.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    if (paragraphs.length <= 1) {
      paragraphs = body.split(/\n/).map((p) => p.trim()).filter(Boolean);
    }

    const segments = [];
    let current = [];
    let currentLen = header ? header.length + 2 : 0;

    for (let para of paragraphs) {
      while (para.length > maxChars - 200) {
        let cut = para.lastIndexOf(" ", maxChars - 200);
        if (cut <= 0) cut = maxChars - 200;
        const piece = para.slice(0, cut).trim();
        if (current.length) {
          const joined = current.join("\n\n");
          segments.push(header ? `${header}\n${joined}` : joined);
          current = [];
          currentLen = header ? header.length + 2 : 0;
        }
        segments.push(header ? `${header}\n${piece}` : piece);
        para = para.slice(cut).trim();
      }
      if (!para) continue;
      if (current.length && currentLen + para.length + 2 > maxChars) {
        const joined = current.join("\n\n");
        segments.push(header ? `${header}\n${joined}` : joined);
        current = [para];
        currentLen = (header ? header.length + 2 : 0) + para.length;
      } else {
        current.push(para);
        currentLen += para.length + 2;
      }
    }
    if (current.length) {
      const joined = current.join("\n\n");
      segments.push(header ? `${header}\n${joined}` : joined);
    }
    return segments.length ? segments : [trimmed];
  }

  function buildSequentialUnits(extracted) {
    const units = [];
    const docs = (extracted && extracted.documents) || [];
    const docsWithText = docs.filter((d) => d && d.extracted_text && d.extracted_text.trim().length >= 20);

    if (docsWithText.length > 0) {
      docsWithText.forEach((doc) => {
        const segs = splitTextIntoContentSegments(doc.extracted_text, 12000);
        segs.forEach((segText, idx) => {
          const label = segs.length > 1 ? `${doc.filename} (Section ${idx + 1}/${segs.length})` : doc.filename;
          units.push({ filename: doc.filename, label, text: segText });
        });
      });
      return units;
    }

    // Fallback for older sessionStorage state without per-doc extracted_text
    const rawBlocks = String((extracted && extracted.combined_text) || "")
      .split(/(?=^=== SOURCE: )/m)
      .map((s) => s.trim())
      .filter(Boolean);
    rawBlocks.forEach((blk, blkIdx) => {
      const m = blk.match(/^=== SOURCE: ([^\n]+?) ===/);
      const fname = m ? m[1].trim() : (docs[blkIdx] && docs[blkIdx].filename) || `Document ${blkIdx + 1}`;
      const segs = splitTextIntoContentSegments(blk, 12000);
      segs.forEach((segText, idx) => {
        const label = segs.length > 1 ? `${fname} (Section ${idx + 1}/${segs.length})` : fname;
        units.push({ filename: fname, label, text: segText });
      });
    });
    return units;
  }

  function updateConfigSummary() {
    const diffEl = document.querySelector('input[name="difficulty"]:checked');
    const diff = diffEl ? diffEl.value : "medium";
    const modeEl = document.querySelector('input[name="study_mode"]:checked');
    const mode = state.method === "flashcards" ? "Flip Cards" : modeEl && modeEl.value === "exam" ? "Exam" : "Practice";
    const units = state.extracted ? buildSequentialUnits(state.extracted) : [];
    const docCount = (state.extracted && state.extracted.documents && state.extracted.documents.filter((d) => !d.ocr_required || d.word_count >= 15).length) || 1;
    const coverageLabel =
      docCount > 1
        ? `Sequential Queue (${docCount} docs · Full content)`
        : units.length > 1
        ? `Sequential Queue (${units.length} sections · Full content)`
        : "Full content (35+)";

    $("config-summary-box").innerHTML = `
      <dt>Method</dt><dd>${escapeHtml(METHOD_LABELS[state.method] || state.method)}</dd>
      <dt>Coverage</dt><dd>${escapeHtml(coverageLabel)}</dd>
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

  async function runGeneration(queueOrPayload) {
    if (isGenerating) return;
    isGenerating = true;

    let queueJob = queueOrPayload;
    if (!queueJob || !Array.isArray(queueJob.units)) {
      const fallbackUnits = state.extracted ? buildSequentialUnits(state.extracted) : [];
      queueJob = {
        units: fallbackUnits.length
          ? fallbackUnits
          : [
              {
                filename: (queueOrPayload && queueOrPayload.source_filenames && queueOrPayload.source_filenames[0]) || "Document",
                label: (queueOrPayload && queueOrPayload.source_filenames && queueOrPayload.source_filenames[0]) || "Document",
                text: (queueOrPayload && queueOrPayload.source_text) || "",
              },
            ],
        baseConfig: queueOrPayload || state.lastGeneratePayload,
        completedIndex: 0,
        runningToken: null,
        latestReviewer: null,
      };
    }

    state.generationQueue = queueJob;
    state.pendingGeneration = true;
    saveState();
    goToStep("generate");

    const totalUnits = queueJob.units.length;
    const totalUploadedWords = Number((state.extracted && state.extracted.total_words) || 0);
    $("gen-error-panel").classList.add("hidden");
    $("gen-complete-panel").classList.add("hidden");
    $("gen-skeleton").classList.remove("hidden");

    if (genStageTimer) clearInterval(genStageTimer);

    try {
      for (let idx = queueJob.completedIndex || 0; idx < totalUnits; idx += 1) {
        const unit = queueJob.units[idx];
        const prevItemCount =
          queueJob.latestReviewer && Array.isArray(queueJob.latestReviewer.items)
            ? queueJob.latestReviewer.items.length
            : 0;

        if (idx > (queueJob.completedIndex || 0)) {
          await new Promise((resolve) => setTimeout(resolve, 650));
        }

        const basePct = Math.round((idx / totalUnits) * 86) + 10;
        const nextPctCeiling = Math.round(((idx + 1) / totalUnits) * 86) + 8;
        $("gen-progress-bar").style.width = `${basePct}%`;
        $("gen-progress-pct").textContent = totalUnits > 1 ? `Queue ${idx + 1} / ${totalUnits}` : "In Progress";
        $("generating-status").textContent =
          totalUnits > 1
            ? `Queue ${idx + 1} of ${totalUnits}: Parsing all content in "${unit.label}"${prevItemCount ? ` (${prevItemCount} questions built so far)` : ""}...`
            : `Parsing all content in "${unit.label}" and preparing your questions...`;

        setGenerationStageState(idx === 0 ? 3 : 4, false);
        const unitStartMs = Date.now();
        if (genStageTimer) clearInterval(genStageTimer);
        genStageTimer = setInterval(() => {
          const elapsedSec = (Date.now() - unitStartMs) / 1000;
          const visualStage = elapsedSec < 4 ? 3 : elapsedSec < 11 ? 4 : 5;
          setGenerationStageState(visualStage, false);
          const creep = Math.min(nextPctCeiling, Math.round(basePct + elapsedSec * (totalUnits > 1 ? 1.1 : 2.0)));
          $("gen-progress-bar").style.width = `${creep}%`;
        }, 1000);

        const stepPayload = {
          ...queueJob.baseConfig,
          source_text: unit.text,
          source_filenames: [unit.filename],
          append_to_token: queueJob.runningToken,
          is_final_chunk: idx === totalUnits - 1,
          queue_total_units: totalUnits,
          total_uploaded_words: totalUploadedWords,
        };

        const data = await apiJson("/api/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(stepPayload),
          retryOnDrop: true,
          onResuming: () => {
            $("generating-status").textContent = `Tab returned — resuming queue step ${idx + 1} of ${totalUnits}...`;
          },
        });

        queueJob.runningToken = data.session_token;
        queueJob.latestReviewer = data;
        queueJob.completedIndex = idx + 1;
        state.generationQueue = queueJob;
        saveState();
      }

      if (genStageTimer) clearInterval(genStageTimer);
      const finalData = queueJob.latestReviewer;
      setGenerationStageState(7, true);
      $("gen-progress-bar").style.width = "100%";
      $("gen-progress-pct").textContent = "100%";
      $("gen-skeleton").classList.add("hidden");
      const completeMsgEl = document.querySelector("#gen-complete-panel .complete-msg");
      if (completeMsgEl && finalData && Array.isArray(finalData.items)) {
        completeMsgEl.textContent = `Your reviewer is ready — ${finalData.items.length} questions generated!`;
      }
      $("gen-complete-panel").classList.remove("hidden");

      state.pendingGeneration = false;
      state.generationQueue = null;
      state.sessionToken = finalData.session_token;
      state.expiresAt = finalData.expires_at;
      state.reviewer = finalData;
      state.originalReviewer = finalData;
      state.currentIndex = 0;
      state.fcOrder = finalData.items.map((_, i) => i);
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
      showToast(`Reviewer generated (${finalData.items.length} questions)!`, "success");
    } catch (err) {
      if (genStageTimer) clearInterval(genStageTimer);
      state.pendingGeneration = false;
      saveState();
      $("gen-skeleton").classList.add("hidden");
      const doneSteps = queueJob.completedIndex || 0;
      const savedCount =
        queueJob.latestReviewer && Array.isArray(queueJob.latestReviewer.items)
          ? queueJob.latestReviewer.items.length
          : 0;
      $("gen-error-text").textContent =
        doneSteps > 0
          ? `${err.message} (${doneSteps} of ${totalUnits} queue steps & ${savedCount} questions are saved — click Retry Generation to continue right where it left off.)`
          : err.message;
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

    const units = buildSequentialUnits(state.extracted);
    if (!units.length) {
      showAlert("No readable document content found to generate from.");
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

    const baseConfig = {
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

    state.lastGeneratePayload = baseConfig;
    const queueJob = {
      units,
      baseConfig,
      completedIndex: 0,
      runningToken: null,
      latestReviewer: null,
    };

    await runGeneration(queueJob);
  }

  function initConfigureStep() {
    document.querySelectorAll('input[name="difficulty"], input[name="study_mode"]').forEach((el) => {
      el.addEventListener("change", updateConfigSummary);
    });

    $("configure-form").addEventListener("submit", handleGenerate);
    $("gen-retry-btn").addEventListener("click", () => {
      if (state.generationQueue) runGeneration(state.generationQueue);
      else if (state.lastGeneratePayload) runGeneration(state.lastGeneratePayload);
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
    $("study-progress-bar").style.width = `${pct}%`;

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
      $("fc-answer-text").textContent = "Revealing answer...";
      $("fc-explanation-text").textContent = "";
      $("fc-takeaway-text").classList.add("hidden");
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
        $("fc-takeaway-text").textContent = `Key takeaway: ${reveal.key_takeaway}`;
        $("fc-takeaway-text").classList.remove("hidden");
      } else {
        $("fc-takeaway-text").classList.add("hidden");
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
    $("study-progress-bar").style.width = `${Math.round((done / items.length) * 100)}%`;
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
        $("study-progress-bar").style.width = `${Math.round((done / items.length) * 100)}%`;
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
          ? "Draft your design, proposal, or scenario solution addressing each rubric criterion..."
          : "Write a clear, concise explanation grounded in your notes...";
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
        $("study-progress-bar").style.width = `${Math.round((done / items.length) * 100)}%`;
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
      const rubricRows = fb.rubric_breakdown
        .map((r) => `<li><strong>${escapeHtml(r.criterion)}</strong> (${escapeHtml(r.met)}): ${escapeHtml(r.feedback)}</li>`)
        .join("");
      box.innerHTML = `
        <p><strong>AI Rubric Score: ${escapeHtml(fb.score_percent)}% (${escapeHtml(fb.verdict)})</strong></p>
        <p>${escapeHtml(fb.feedback)}</p>
        ${rubricRows ? `<ul>${rubricRows}</ul>` : ""}
        <p><strong>Correct Answer:</strong> ${escapeHtml(fb.model_answer)}</p>
        ${state.showExplanations ? `<p><strong>Explanation:</strong> ${escapeHtml(fb.explanation)}</p>` : ""}
      `;
    } else {
      const headline = fb.is_correct ? "Correct" : `Incorrect — Correct Answer: ${fb.correct_answer}`;
      box.innerHTML = `
        <p><strong>${escapeHtml(headline)}</strong></p>
        ${state.showExplanations ? `<p>${escapeHtml(fb.explanation)}</p>` : ""}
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
    setButtonLoading(btn, true, isSubjective ? "Evaluating..." : "Checking...");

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
    document.querySelectorAll("#q-nav-legend .practice-only-legend").forEach((el) => {
      el.classList.toggle("hidden", !isPractice);
    });
    $("nav-answered-count").textContent = `${countAnswered()}/${items.length}`;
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
    if (btn) setButtonLoading(btn, true, "Grading...");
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
          <div class="bar-fill" data-pct="${s.accuracy_percent}"></div>
        </div>
      </div>`
      )
      .join("");

    // Set width via DOM property so strict CSP (no inline style attributes) never blocks bar widths.
    el.querySelectorAll(".bar-fill").forEach((bar) => {
      const pct = Number(bar.dataset.pct || 0);
      bar.style.width = pct > 0 ? `${Math.max(4, pct)}%` : "0%";
    });
  }

  function renderResultsView() {
    const a = state.analytics;
    const r = state.results;
    if (!a || !r) return;

    $("results-subtitle").textContent = `${state.reviewer.title} · ${METHOD_LABELS[state.reviewer.method]} · Mastery Band: ${a.mastery_band}`;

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
        <span class="metric-sub">Full mastery</span>
      </div>
      <div class="metric-card">
        <span class="metric-label">Needs Review</span>
        <span class="metric-value tabular-nums is-warn-text" id="res-miss-num">0</span>
        <span class="metric-sub">${a.partial_count} partial · ${a.incorrect_count} incorrect</span>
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
        : `<li class="rec-item">No weak topics flagged — great work!</li>`;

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
                    ? `<li><span class="print-opt-correct">${escapeHtml(opt)} &#10003;</span></li>`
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
      <p class="print-sheet-meta">${escapeHtml(METHOD_LABELS[state.reviewer.method] || "")} &middot; ${items.length} Questions &amp; Answer Key</p>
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
            <span class="badge">${escapeHtml(item.chapter)} · ${escapeHtml(item.topic)}</span>
          </div>
          <span class="verdict-pill is-${escapeHtml(item.verdict)}">
            ${escapeHtml(item.verdict.toUpperCase())}
          </span>
        </div>
        <p class="review-prompt">${escapeHtml(item.prompt)}</p>
        <p class="review-detail"><strong>Your response:</strong> ${escapeHtml(item.user_answer_display)}</p>
        <p class="review-detail"><strong>Correct Answer:</strong> ${escapeHtml(item.model_answer || item.correct_answer)}</p>
        ${item.feedback ? `<p class="review-detail"><strong>AI Feedback:</strong> ${escapeHtml(item.feedback)}</p>` : ""}
        ${state.showExplanations ? `<p class="review-detail"><strong>Explanation:</strong> ${escapeHtml(item.explanation)}</p>` : ""}
      </article>`
      )
      .join("");
  }

  async function retryIncorrectQuestions() {
    const missedIds = (state.results || []).filter((item) => item.verdict !== "correct").map((item) => item.id);
    if (missedIds.length === 0) return;

    const btn = $("retry-incorrect-btn");
    setButtonLoading(btn, true, "Preparing Retry...");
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
    document.querySelectorAll("#review-filter-tabs .filter-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        state.reviewFilter = tab.dataset.filter;
        document.querySelectorAll("#review-filter-tabs .filter-tab").forEach((t) => {
          const active = t === tab;
          t.classList.toggle("active", active);
          t.setAttribute("aria-selected", String(active));
        });
        renderReviewItemsList();
      });
    });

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
