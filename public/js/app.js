(() => {
  "use strict";

  const STORAGE_KEY = "aral_session_state_v1";
  const THEME_KEY = "aral_theme";
  const MAX_BYTES = Number(document.body.dataset.maxUploadBytes || 4194304);
  const MAX_FILES = Number(document.body.dataset.maxFiles || 10);

  const METHOD_LABELS = {
    multiple_choice: "Multiple Choice",
    flashcards: "Flashcards",
    true_false: "True or False",
    identification: "Identification",
    fill_in_the_blanks: "Fill in the Blanks",
    short_answer: "Short Answer",
    mixed: "Mixed Examination",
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

  const state = {
    step: "method",
    method: "multiple_choice",
    queuedFiles: [],
    extracted: null,
    focusChapters: [],
    sessionToken: null,
    expiresAt: null,
    reviewer: null,
    currentIndex: 0,
    answers: {},
    flagged: {},
    practiceFeedback: {},
    flashcardReveals: {},
    flashcardFlipped: false,
    startedAtMs: null,
    elapsedSeconds: 0,
    results: null,
    analytics: null,
    reviewFilter: "all",
  };

  let timerHandle = null;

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

  function saveState() {
    try {
      const serializable = {
        step: state.step === "generate" ? "configure" : state.step,
        method: state.method,
        extracted: state.extracted,
        focusChapters: state.focusChapters,
        sessionToken: state.sessionToken,
        expiresAt: state.expiresAt,
        reviewer: state.reviewer,
        currentIndex: state.currentIndex,
        answers: state.answers,
        flagged: state.flagged,
        practiceFeedback: state.practiceFeedback,
        flashcardReveals: state.flashcardReveals,
        elapsedSeconds: state.elapsedSeconds,
        results: state.results,
        analytics: state.analytics,
      };
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(serializable));
    } catch (_) {}
  }

  function restoreState() {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      Object.assign(state, saved);
    } catch (_) {}
  }

  function showAlert(message, kind = "error") {
    const banner = $("global-alert");
    const textEl = $("global-alert-text");
    textEl.textContent = message;
    banner.classList.remove("hidden", "is-warning");
    if (kind === "warning") banner.classList.add("is-warning");
    banner.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function clearAlert() {
    $("global-alert").classList.add("hidden");
  }

  async function apiJson(url, options = {}) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 90000);
    let response;
    try {
      response = await fetch(url, { ...options, signal: controller.signal });
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error("The request timed out. Please try again or reduce the question count.");
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
    }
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
    const order = ["method", "upload", "configure", "generate", "study", "results"];
    const activeIdx = order.indexOf(state.step);
    document.querySelectorAll("#workflow-stepper .step-item").forEach((li) => {
      const name = li.dataset.step;
      const idx = order.indexOf(name);
      li.classList.toggle("is-active", name === state.step);
      li.classList.toggle("is-complete", idx < activeIdx);

      const btn = li.querySelector(".step-btn");
      if (name === "generate") {
        btn.disabled = true;
      } else if (name === "upload") {
        btn.disabled = !state.method;
      } else if (name === "configure") {
        btn.disabled = !state.extracted;
      } else if (name === "study") {
        btn.disabled = !state.reviewer;
      } else if (name === "results") {
        btn.disabled = !state.analytics;
      } else {
        btn.disabled = false;
      }
    });

    const pill = $("session-pill");
    const clearBtn = $("clear-session-btn");
    if (state.sessionToken || state.extracted) {
      clearBtn.classList.remove("hidden");
    } else {
      clearBtn.classList.add("hidden");
    }

    if (state.sessionToken && state.reviewer) {
      pill.classList.remove("hidden");
      const modeText =
        state.reviewer.method === "flashcards"
          ? "Flashcards"
          : state.reviewer.study_mode === "exam"
          ? "Exam Locked"
          : "Practice";
      $("session-pill-label").textContent = `${METHOD_LABELS[state.reviewer.method]} · ${modeText}`;
    } else {
      pill.classList.add("hidden");
    }
  }

  function goToStep(step) {
    clearAlert();
    state.step = step;
    ["method", "upload", "configure", "generate", "study", "results"].forEach((name) => {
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

  // --- Step 1: Method Selection ---
  function renderMethodCards() {
    document.querySelectorAll("#method-grid .method-card").forEach((card) => {
      const selected = card.dataset.method === state.method;
      card.classList.toggle("is-selected", selected);
      card.setAttribute("aria-pressed", String(selected));
    });
  }

  function initMethodStep() {
    document.querySelectorAll("#method-grid .method-card").forEach((card) => {
      card.addEventListener("click", () => {
        state.method = card.dataset.method;
        renderMethodCards();
        if (state.extracted && state.results) {
          goToStep("configure");
        } else {
          goToStep("upload");
        }
      });
    });
  }

  // --- Step 2: Upload Materials ---
  function addFilesToQueue(fileList) {
    clearAlert();
    const allowed = [".pdf", ".docx", ".pptx", ".txt", ".md"];
    const nextQueue = [...state.queuedFiles];

    for (const file of Array.from(fileList || [])) {
      const lower = file.name.toLowerCase();
      const extOk = allowed.some((ext) => lower.endsWith(ext));
      if (!extOk) {
        showAlert(`Unsupported file "${file.name}". Upload PDF, DOCX, PPTX, TXT, or MD files only.`);
        continue;
      }
      if (nextQueue.length >= MAX_FILES) {
        showAlert(`Maximum ${MAX_FILES} files allowed per extraction.`);
        break;
      }
      const dup = nextQueue.some((f) => f.name === file.name && f.size === file.size);
      if (!dup) nextQueue.push(file);
    }

    const total = nextQueue.reduce((sum, f) => sum + f.size, 0);
    if (total > MAX_BYTES) {
      showAlert(
        `Combined upload is ${formatBytes(total)}, which exceeds the ${formatBytes(MAX_BYTES)} limit for Vercel Functions. Please remove a large file or split it first.`
      );
    }

    state.queuedFiles = nextQueue;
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
    if (state.queuedFiles.length === 0) {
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

    $("extract-btn").disabled = state.queuedFiles.length === 0 || overLimit;

    if (state.extracted) {
      $("extract-empty-hint").classList.add("hidden");
      $("extract-result-body").classList.remove("hidden");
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
    } else {
      $("extract-empty-hint").classList.remove("hidden");
      $("extract-result-body").classList.add("hidden");
    }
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
      const data = await apiJson("/api/extract", { method: "POST", body: formData });
      state.extracted = data;
      state.focusChapters = [];
      saveState();
      renderUploadView();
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

    dropzone.addEventListener("click", () => fileInput.click());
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
    $("proceed-configure-btn").addEventListener("click", () => goToStep("configure"));
  }

  // --- Step 3: Configure Reviewer ---
  function renderConfigureView() {
    $("config-method-badge").textContent = METHOD_LABELS[state.method] || state.method;
    const isFlashcards = state.method === "flashcards";
    $("study-mode-group").querySelector(".segmented-cards").classList.toggle("hidden", isFlashcards);
    $("flashcard-mode-note").classList.toggle("hidden", !isFlashcards);
    $("create-task-toggle-wrap").classList.toggle("hidden", isFlashcards);

    const chaptersWrap = $("config-chapters-list");
    const chapters = (state.extracted && state.extracted.chapters) || [];
    if (chapters.length === 0) {
      chaptersWrap.innerHTML = `<span class="field-hint">AI will automatically identify chapters and topics during generation.</span>`;
    } else {
      chaptersWrap.innerHTML = chapters
        .map((ch) => {
          const active = state.focusChapters.includes(ch);
          return `<button type="button" class="chip-btn ${active ? "is-active" : ""}" data-chapter="${escapeHtml(ch)}">${escapeHtml(ch)}</button>`;
        })
        .join("");

      chaptersWrap.querySelectorAll(".chip-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const ch = btn.dataset.chapter;
          const idx = state.focusChapters.indexOf(ch);
          if (idx >= 0) state.focusChapters.splice(idx, 1);
          else state.focusChapters.push(ch);
          renderConfigureView();
        });
      });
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

    const bloomLevels = Array.from(
      document.querySelectorAll('input[name="bloom_levels"]:checked')
    ).map((el) => el.value);
    const knowledgeDims = Array.from(
      document.querySelectorAll('input[name="knowledge_dimensions"]:checked')
    ).map((el) => el.value);

    if (bloomLevels.length === 0) {
      showAlert("Select at least one Revised Bloom's cognitive level.");
      return;
    }
    if (knowledgeDims.length === 0) {
      showAlert("Select at least one knowledge dimension.");
      return;
    }

    const count = Math.max(3, Math.min(30, Number($("question-count-input").value || 10)));
    const difficulty = $("difficulty-select").value;
    const studyModeEl = document.querySelector('input[name="study_mode"]:checked');
    const studyMode = state.method === "flashcards" ? "practice" : (studyModeEl ? studyModeEl.value : "practice");
    const includeCreate = $("include-create-tasks").checked;

    const payload = {
      source_text: state.extracted.combined_text,
      source_filenames: state.extracted.documents.map((d) => d.filename),
      method: state.method,
      study_mode: studyMode,
      difficulty,
      question_count: count,
      bloom_levels: bloomLevels,
      knowledge_dimensions: knowledgeDims,
      focus_chapters: state.focusChapters,
      include_create_tasks: includeCreate,
    };

    goToStep("generate");

    try {
      const data = await apiJson("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      state.sessionToken = data.session_token;
      state.expiresAt = data.expires_at;
      state.reviewer = data;
      state.currentIndex = 0;
      state.answers = {};
      state.flagged = {};
      state.practiceFeedback = {};
      state.flashcardReveals = {};
      state.flashcardFlipped = false;
      state.elapsedSeconds = 0;
      state.startedAtMs = Date.now();
      state.results = null;
      state.analytics = null;

      goToStep("study");
    } catch (err) {
      goToStep("configure");
      showAlert(err.message);
    }
  }

  function initConfigureStep() {
    const rangeEl = $("question-count-range");
    const numEl = $("question-count-input");
    rangeEl.addEventListener("input", () => (numEl.value = rangeEl.value));
    numEl.addEventListener("input", () => {
      const val = Math.max(3, Math.min(30, Number(numEl.value || 10)));
      rangeEl.value = String(val);
    });
    document.querySelectorAll(".preset-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        rangeEl.value = btn.dataset.count;
        numEl.value = btn.dataset.count;
      });
    });

    $("reset-chapters-btn").addEventListener("click", () => {
      state.focusChapters = [];
      renderConfigureView();
    });

    $("bloom-all-btn").addEventListener("click", () => {
      document.querySelectorAll('input[name="bloom_levels"]').forEach((c) => (c.checked = true));
    });
    $("bloom-hot-btn").addEventListener("click", () => {
      const hot = new Set(["Apply", "Analyze", "Evaluate", "Create"]);
      document.querySelectorAll('input[name="bloom_levels"]').forEach((c) => {
        c.checked = hot.has(c.value);
      });
    });

    $("configure-form").addEventListener("submit", handleGenerate);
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

  function renderStudyView() {
    if (!state.reviewer || !state.reviewer.items.length) return;

    startTimer();
    const rev = state.reviewer;
    const isFlashcards = rev.method === "flashcards";
    $("study-session-title").textContent = rev.title;
    $("study-method-badge").textContent = METHOD_LABELS[rev.method] || rev.method;
    $("study-mode-badge").textContent = isFlashcards
      ? "Active Recall"
      : rev.study_mode === "exam"
      ? "Exam Mode (Locked)"
      : "Practice Mode";
    $("study-progress-badge").textContent = `${countAnswered()} / ${rev.items.length} ${
      isFlashcards ? "Rated" : "Answered"
    }`;
    $("finish-study-btn").textContent = isFlashcards
      ? "Finish & View Summary"
      : "Submit & View Results";

    $("flashcard-workspace").classList.toggle("hidden", !isFlashcards);
    $("quiz-workspace").classList.toggle("hidden", isFlashcards);

    if (isFlashcards) {
      renderCurrentFlashcard();
    } else {
      renderCurrentQuestion();
      renderNavigator();
    }
  }

  // Flashcards
  async function flipFlashcard() {
    const item = state.reviewer.items[state.currentIndex];
    state.flashcardFlipped = !state.flashcardFlipped;
    $("flashcard-card").classList.toggle("is-flipped", state.flashcardFlipped);

    if (state.flashcardFlipped && !state.flashcardReveals[item.id]) {
      $("fc-answer-text").textContent = "Revealing answer...";
      $("fc-explanation-text").textContent = "";
      $("fc-rationale-text").textContent = "";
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
        if (err.status === 401) {
          showAlert("Your encrypted study session expired. Generate a new deck to continue.");
        } else {
          showAlert(err.message);
        }
      }
    }
  }

  function renderCurrentFlashcard() {
    const items = state.reviewer.items;
    const item = items[state.currentIndex];
    const reveal = state.flashcardReveals[item.id];

    $("fc-bloom-front").textContent = item.bloom_level;
    $("fc-knowledge-front").textContent = item.knowledge_dimension;
    $("fc-chapter-front").textContent = `${item.chapter} · ${item.topic}`;
    $("fc-prompt-text").textContent = item.prompt;

    $("fc-bloom-back").textContent = item.bloom_level;
    $("fc-knowledge-back").textContent = item.knowledge_dimension;
    $("fc-chapter-back").textContent = `${item.chapter} · ${item.topic}`;

    if (reveal) {
      $("fc-answer-text").textContent = reveal.answer;
      $("fc-explanation-text").textContent = reveal.explanation;
      $("fc-rationale-text").textContent = reveal.bloom_rationale
        ? `Bloom rationale: ${reveal.bloom_rationale}`
        : "";
      if (reveal.key_takeaway) {
        $("fc-takeaway-text").textContent = `Key takeaway: ${reveal.key_takeaway}`;
        $("fc-takeaway-text").classList.remove("hidden");
      } else {
        $("fc-takeaway-text").classList.add("hidden");
      }
    }

    $("flashcard-card").classList.toggle("is-flipped", state.flashcardFlipped);
    $("fc-counter").textContent = `Card ${state.currentIndex + 1} of ${items.length}`;
    $("fc-prev-btn").disabled = state.currentIndex === 0;
    $("fc-next-btn").disabled = state.currentIndex === items.length - 1;

    const rating = state.answers[item.id];
    $("fc-rate-review").classList.toggle("btn-primary", rating === "review");
    $("fc-rate-review").classList.toggle("btn-outline", rating !== "review");
    $("fc-rate-mastered").classList.toggle("btn-primary", rating === "mastered");
    $("fc-rate-mastered").classList.toggle("btn-outline", rating !== "mastered");
  }

  function rateFlashcard(rating) {
    const items = state.reviewer.items;
    const item = items[state.currentIndex];
    state.answers[item.id] = rating;
    $("study-progress-badge").textContent = `${countAnswered()} / ${items.length} Rated`;
    saveState();

    if (state.currentIndex < items.length - 1) {
      state.currentIndex += 1;
      state.flashcardFlipped = false;
    }
    renderCurrentFlashcard();
  }

  // Quiz / Mixed / Short Answer
  function renderCurrentQuestion() {
    const items = state.reviewer.items;
    const item = items[state.currentIndex];
    const isPractice = state.reviewer.study_mode === "practice";
    const savedAnswer = state.answers[item.id];
    const feedback = state.practiceFeedback[item.id];

    $("q-number-label").textContent = `Question ${state.currentIndex + 1} of ${items.length}`;
    $("q-type-badge").textContent = TYPE_LABELS[item.item_type] || item.item_type;
    $("q-bloom-badge").textContent = item.bloom_level;
    $("q-knowledge-badge").textContent = item.knowledge_dimension;
    $("q-points-badge").textContent = `${item.points} pt${item.points === 1 ? "" : "s"}`;
    $("q-chapter-topic").textContent = `${item.chapter} · ${item.topic}`;
    $("q-prompt").textContent = item.prompt;

    const isFlagged = Boolean(state.flagged[item.id]);
    $("q-flag-btn").setAttribute("aria-pressed", String(isFlagged));
    $("q-flag-btn").querySelector("span").textContent = isFlagged ? "Flagged" : "Flag";

    const answerArea = $("q-answer-area");
    answerArea.innerHTML = "";

    if (item.item_type === "multiple_choice") {
      item.options.forEach((opt, idx) => {
        const letter = String.fromCharCode(65 + idx);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "option-btn";
        if (savedAnswer === idx) btn.classList.add("is-selected");
        if (feedback && savedAnswer === idx) {
          btn.classList.add(feedback.is_correct ? "is-correct" : "is-incorrect");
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
        $("study-progress-badge").textContent = `${countAnswered()} / ${items.length} Answered`;
        renderNavigator();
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
      textarea.addEventListener("input", () => {
        state.answers[item.id] = textarea.value;
        $("study-progress-badge").textContent = `${countAnswered()} / ${items.length} Answered`;
        renderNavigator();
        saveState();
      });
      answerArea.appendChild(textarea);
    }

    // Rubric criteria
    const rubricBox = $("q-rubric-box");
    if (item.rubric_hints && item.rubric_hints.length > 0) {
      rubricBox.classList.remove("hidden");
      $("q-rubric-list").innerHTML = item.rubric_hints
        .map((c) => `<li>${escapeHtml(c)}</li>`)
        .join("");
    } else {
      rubricBox.classList.add("hidden");
    }

    // Practice check button
    const practiceWrap = $("q-practice-actions");
    const checkBtn = $("q-check-btn");
    if (isPractice) {
      practiceWrap.classList.remove("hidden");
      checkBtn.textContent =
        item.item_type === "short_answer" || item.item_type === "create_task"
          ? "Evaluate with AI"
          : "Check Answer";
    } else {
      practiceWrap.classList.add("hidden");
    }

    renderPracticeFeedbackBox(feedback);

    $("q-prev-btn").disabled = state.currentIndex === 0;
    $("q-next-btn").textContent =
      state.currentIndex === items.length - 1 ? "Review & Submit" : "Next";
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
        .map(
          (r) =>
            `<li><strong>${escapeHtml(r.criterion)}</strong> (${escapeHtml(r.met)}): ${escapeHtml(
              r.feedback
            )}</li>`
        )
        .join("");
      box.innerHTML = `
        <p><strong>AI Rubric Score: ${escapeHtml(fb.score_percent)}% (${escapeHtml(fb.verdict)})</strong></p>
        <p>${escapeHtml(fb.feedback)}</p>
        ${rubricRows ? `<ul>${rubricRows}</ul>` : ""}
        <p><strong>Model Answer:</strong> ${escapeHtml(fb.model_answer)}</p>
        <p><strong>Explanation:</strong> ${escapeHtml(fb.explanation)}</p>
      `;
    } else {
      const headline = fb.is_correct ? "Correct" : `Incorrect — Answer: ${fb.correct_answer}`;
      box.innerHTML = `
        <p><strong>${escapeHtml(headline)}</strong></p>
        <p>${escapeHtml(fb.explanation)}</p>
        ${
          fb.bloom_rationale
            ? `<p class="field-hint">Bloom (${escapeHtml(fb.bloom_level)} · ${escapeHtml(
                fb.knowledge_dimension
              )}): ${escapeHtml(fb.bloom_rationale)}</p>`
            : ""
        }
      `;
    }
  }

  async function handlePracticeCheck() {
    clearAlert();
    const item = state.reviewer.items[state.currentIndex];
    const ans = state.answers[item.id];
    if (ans === undefined || ans === null || String(ans).trim() === "") {
      showAlert("Enter or select an answer before checking.", "warning");
      return;
    }

    const btn = $("q-check-btn");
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
      renderCurrentQuestion();
    } catch (err) {
      showAlert(err.message);
    } finally {
      setButtonLoading(btn, false);
    }
  }

  function renderNavigator() {
    const items = state.reviewer.items;
    $("nav-answered-count").textContent = `${countAnswered()}/${items.length}`;
    const grid = $("q-nav-grid");
    grid.innerHTML = items
      .map((item, idx) => {
        const ans = state.answers[item.id];
        const hasAns = ans !== undefined && ans !== null && String(ans).trim() !== "";
        const isCurrent = idx === state.currentIndex;
        const isFlagged = Boolean(state.flagged[item.id]);
        const classes = [
          "nav-tile",
          isCurrent ? "is-current" : "",
          hasAns ? "is-answered" : "",
          isFlagged ? "is-flagged" : "",
        ]
          .filter(Boolean)
          .join(" ");
        return `<button type="button" class="${classes}" data-idx="${idx}" aria-label="Question ${idx + 1}">${
          idx + 1
        }</button>`;
      })
      .join("");

    grid.querySelectorAll(".nav-tile").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.currentIndex = Number(btn.dataset.idx);
        $("submit-confirm-bar").classList.add("hidden");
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
      $("submit-confirm-text").textContent = `${remaining} question${
        remaining === 1 ? " is" : "s are"
      } unanswered. Submit anyway?`;
      $("submit-confirm-bar").classList.remove("hidden");
      return;
    }

    $("submit-confirm-bar").classList.add("hidden");
    const btn = $("finish-study-btn");
    setButtonLoading(btn, true, "Grading...");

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
      stopTimer();
      goToStep("results");
    } catch (err) {
      showAlert(err.message);
    } finally {
      setButtonLoading(btn, false);
    }
  }

  function initStudyStep() {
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
      if (state.currentIndex < state.reviewer.items.length - 1) {
        state.currentIndex += 1;
        state.flashcardFlipped = false;
        renderCurrentFlashcard();
      }
    });
    $("fc-rate-review").addEventListener("click", () => rateFlashcard("review"));
    $("fc-rate-mastered").addEventListener("click", () => rateFlashcard("mastered"));

    $("q-flag-btn").addEventListener("click", () => {
      const item = state.reviewer.items[state.currentIndex];
      state.flagged[item.id] = !state.flagged[item.id];
      saveState();
      renderStudyView();
    });
    $("q-check-btn").addEventListener("click", handlePracticeCheck);
    $("q-prev-btn").addEventListener("click", () => {
      if (state.currentIndex > 0) {
        state.currentIndex -= 1;
        renderStudyView();
      }
    });
    $("q-next-btn").addEventListener("click", () => {
      if (state.currentIndex < state.reviewer.items.length - 1) {
        state.currentIndex += 1;
        renderStudyView();
      } else {
        submitSession(false);
      }
    });

    $("finish-study-btn").addEventListener("click", () => submitSession(false));
    $("confirm-cancel-btn").addEventListener("click", () =>
      $("submit-confirm-bar").classList.add("hidden")
    );
    $("confirm-submit-btn").addEventListener("click", () => submitSession(true));

    document.addEventListener("keydown", (e) => {
      if (state.step !== "study" || !state.reviewer) return;
      const tag = document.activeElement ? document.activeElement.tagName : "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (state.reviewer.method === "flashcards") {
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
        } else if (
          e.key === "ArrowRight" &&
          state.currentIndex < state.reviewer.items.length - 1
        ) {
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
          renderStudyView();
        }
      } else if (item.item_type === "true_false" && (e.key.toLowerCase() === "t" || e.key.toLowerCase() === "f")) {
        state.answers[item.id] = e.key.toLowerCase() === "t" ? "True" : "False";
        renderStudyView();
      }
    });
  }

  // --- Step 6: Results & Export ---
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
          <span><strong>${escapeHtml(s.label)}</strong> (${s.total_items} item${
          s.total_items === 1 ? "" : "s"
        })</span>
          <span class="tabular-nums">${s.accuracy_percent.toFixed(0)}%</span>
        </div>
        <div class="bar-track">
          <div class="bar-fill ${barClass(s.accuracy_percent)}" style="width: ${Math.max(
          4,
          s.accuracy_percent
        )}%;"></div>
        </div>
      </div>`
      )
      .join("");
  }

  function renderMatrix(cells) {
    const map = {};
    (cells || []).forEach((c) => {
      map[`${c.bloom_level}::${c.knowledge_dimension}`] = c;
    });

    const headRow = `<tr><th>Cognitive \\ Knowledge</th>${KNOWLEDGE_DIMS.map(
      (k) => `<th>${escapeHtml(k)}</th>`
    ).join("")}</tr>`;

    const bodyRows = BLOOM_LEVELS.map((b) => {
      const tds = KNOWLEDGE_DIMS.map((k) => {
        const cell = map[`${b}::${k}`];
        if (!cell) return `<td class="matrix-cell is-empty">—</td>`;
        const cls = barClass(cell.accuracy_percent);
        return `<td class="matrix-cell ${cls} tabular-nums">${cell.accuracy_percent.toFixed(
          0
        )}% (${cell.count})</td>`;
      }).join("");
      return `<tr><td class="row-label">${escapeHtml(b)}</td>${tds}</tr>`;
    }).join("");

    $("bloom-matrix-table").innerHTML = `<thead>${headRow}</thead><tbody>${bodyRows}</tbody>`;
  }

  function renderResultsView() {
    const a = state.analytics;
    const r = state.results;
    if (!a || !r) return;

    $("results-subtitle").textContent = `${state.reviewer.title} · ${
      METHOD_LABELS[state.reviewer.method]
    } · Mastery Band: ${a.mastery_band}`;

    $("results-summary-cards").innerHTML = `
      <div class="metric-card">
        <span class="metric-label">Overall Score</span>
        <span class="metric-value tabular-nums">${a.percentage.toFixed(1)}%</span>
        <span class="metric-sub">${escapeHtml(a.mastery_band)}</span>
      </div>
      <div class="metric-card">
        <span class="metric-label">Points Earned</span>
        <span class="metric-value tabular-nums">${a.earned_points} / ${a.max_points}</span>
        <span class="metric-sub">${a.answered_count} of ${a.total_items} answered</span>
      </div>
      <div class="metric-card">
        <span class="metric-label">Item Outcomes</span>
        <span class="metric-value tabular-nums">${a.correct_count} / ${a.partial_count} / ${a.incorrect_count}</span>
        <span class="metric-sub">Correct · Partial · Needs Review</span>
      </div>
      <div class="metric-card">
        <span class="metric-label">Study Time</span>
        <span class="metric-value tabular-nums">${formatDuration(a.elapsed_seconds)}</span>
        <span class="metric-sub">Session active</span>
      </div>
    `;

    renderBars("chart-bloom", a.by_bloom);
    renderBars("chart-knowledge", a.by_knowledge);
    renderMatrix(a.bloom_knowledge_matrix);

    const topicCombined = [...(a.by_chapter || []), ...(a.by_topic || [])].slice(0, 12);
    renderBars("chart-topics", topicCombined);

    const strengthsHtml =
      a.strengths && a.strengths.length
        ? a.strengths
            .map((s) => `<li class="rec-item"><strong>${escapeHtml(s.area)}</strong>: ${escapeHtml(s.advice)}</li>`)
            .join("")
        : `<li class="rec-item">Complete more items to surface strong mastery areas.</li>`;

    const weakHtml =
      a.weak_areas && a.weak_areas.length
        ? a.weak_areas
            .map((w) => `<li class="rec-item"><strong>${escapeHtml(w.area)}</strong>: ${escapeHtml(w.advice)}</li>`)
            .join("")
        : `<li class="rec-item">No weak areas flagged — great command across topics!</li>`;

    $("recommendations-panel").innerHTML = `
      <div><h3>Strengths</h3><ul class="rec-list">${strengthsHtml}</ul></div>
      <div><h3>Focus Next</h3><ul class="rec-list">${weakHtml}</ul></div>
    `;

    renderReviewItemsList();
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
            <span class="bloom-chip">${escapeHtml(item.bloom_level)}</span>
            <span class="badge">${escapeHtml(item.knowledge_dimension)}</span>
            <span class="badge">${escapeHtml(item.chapter)} · ${escapeHtml(item.topic)}</span>
          </div>
          <span class="verdict-pill is-${escapeHtml(item.verdict)} tabular-nums">
            ${escapeHtml(item.verdict.toUpperCase())} · ${item.score_percent.toFixed(0)}%
          </span>
        </div>
        <p class="review-prompt">${escapeHtml(item.prompt)}</p>
        <p class="review-detail"><strong>Your response:</strong> ${escapeHtml(item.user_answer_display)}</p>
        <p class="review-detail"><strong>Expected / Model Answer:</strong> ${escapeHtml(
          item.model_answer || item.correct_answer
        )}</p>
        ${item.feedback ? `<p class="review-detail"><strong>AI Feedback:</strong> ${escapeHtml(item.feedback)}</p>` : ""}
        <p class="review-detail"><strong>Explanation:</strong> ${escapeHtml(item.explanation)}</p>
        ${
          item.bloom_rationale
            ? `<p class="field-hint">Bloom classification rationale: ${escapeHtml(item.bloom_rationale)}</p>`
            : ""
        }
      </article>`
      )
      .join("");
  }

  async function downloadExport(format) {
    clearAlert();
    const includeAnswers = $("export-include-answers").checked;
    const btn = format === "docx" ? $("export-docx-btn") : $("export-md-btn");
    setButtonLoading(btn, true, "Preparing...");

    try {
      const response = await fetch("/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_token: state.sessionToken,
          format,
          include_answers: includeAnswers,
          results: state.results,
          analytics: state.analytics,
        }),
      });
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.detail || "Export failed.");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `aral-reviewer.${format === "docx" ? "docx" : "md"}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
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
    state.queuedFiles = [];
    state.extracted = null;
    state.focusChapters = [];
    state.sessionToken = null;
    state.expiresAt = null;
    state.reviewer = null;
    state.currentIndex = 0;
    state.answers = {};
    state.flagged = {};
    state.practiceFeedback = {};
    state.flashcardReveals = {};
    state.flashcardFlipped = false;
    state.startedAtMs = null;
    state.elapsedSeconds = 0;
    state.results = null;
    state.analytics = null;
    goToStep("method");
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

    $("export-docx-btn").addEventListener("click", () => downloadExport("docx"));
    $("export-md-btn").addEventListener("click", () => downloadExport("markdown"));
    $("export-pdf-btn").addEventListener("click", () => window.print());

    $("study-same-notes-btn").addEventListener("click", () => goToStep("method"));
    $("results-clear-btn").addEventListener("click", clearAllSession);
    $("clear-session-btn").addEventListener("click", clearAllSession);
    $("brand-home-btn").addEventListener("click", () => goToStep("method"));
    $("global-alert-dismiss").addEventListener("click", clearAlert);

    document.querySelectorAll("[data-go-step]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.goStep;
        if (!btn.disabled && target) goToStep(target);
      });
    });

    $("theme-toggle-btn").addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme") || "light";
      const next = current === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch (_) {}
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    restoreState();
    initMethodStep();
    initUploadStep();
    initConfigureStep();
    initStudyStep();
    initResultsAndChrome();
    goToStep(state.step || "method");
  });
})();
