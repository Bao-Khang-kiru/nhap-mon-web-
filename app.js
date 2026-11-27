(() => {
  const DATA = window.QUIZ_DATA;
  const ALL_QUESTIONS = DATA.questions;
  const FRAGMENTS = DATA.fragments;

  const STORAGE_KEY = "ct188_quiz_progress_v1";
  const THEME_KEY = "ct188_quiz_theme_v1";

  // State
  let progress = loadProgress(); // { answers: { [id]: idx }, revealed: { [id]: bool }, flags: { [id]: bool } }
  let currentMode = "practice";

  // Practice state
  let practiceList = [];
  let practiceIndex = 0;

  // Exam state
  let examQuestions = [];
  let examAnswers = {}; // { [id]: idx }
  let examTimerId = null;
  let examRemainingSec = 0;
  let examSubmitted = false;

  // Helpers
  function loadProgress() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          answers: parsed.answers || {},
          revealed: parsed.revealed || {},
          flags: parsed.flags || {}
        };
      }
    } catch (_) {}
    return { answers: {}, revealed: {}, flags: {} };
  }

  function saveProgress() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
    } catch (_) {}
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function renderTableNode(rows) {
    const tbl = el("table", "q-table");
    rows.forEach((r) => {
      const tr = el("tr");
      r.forEach((cell) => {
        tr.appendChild(el("td", null, cell));
      });
      tbl.appendChild(tr);
    });
    return tbl;
  }

  function appendQuestionBody(container, q, displayIndexLabel) {
    // Header meta
    const meta = el("div", "q-meta");
    const badges = el("div", "q-badges");

    if (displayIndexLabel) {
      badges.appendChild(el("span", "badge badge-source", displayIndexLabel));
    }
    badges.appendChild(
      el("span", "badge", `${q.sourceLabel} · Câu ${q.origNum} · Trang ${q.page}`)
    );
    badges.appendChild(el("span", "badge", q.topic));
    if (q.isPartial) {
      badges.appendChild(el("span", "badge badge-warn", "Khuyết trang PDF"));
    }
    meta.appendChild(badges);

    const isFlagged = Boolean(progress.flags[q.id]);
    const flagBtn = el(
      "button",
      `flag-btn${isFlagged ? " flagged" : ""}`,
      isFlagged ? "★ Đã đánh dấu" : "☆ Đánh dấu"
    );
    flagBtn.type = "button";
    flagBtn.addEventListener("click", () => {
      progress.flags[q.id] = !progress.flags[q.id];
      if (!progress.flags[q.id]) delete progress.flags[q.id];
      saveProgress();
      flagBtn.classList.toggle("flagged", Boolean(progress.flags[q.id]));
      flagBtn.textContent = progress.flags[q.id] ? "★ Đã đánh dấu" : "☆ Đánh dấu";
      if (currentMode === "practice") renderPracticeGrid();
    });
    meta.appendChild(flagBtn);
    container.appendChild(meta);

    // Table before (e.g., Page 14 partial table)
    if (q.table && q.tablePosition === "before") {
      container.appendChild(renderTableNode(q.table));
    }

    // Code before (e.g., CT188 Q24, Q35, Q37, Q38)
    if (q.code && q.codePosition === "before") {
      const pre = el("pre", "q-code");
      pre.appendChild(el("code", null, q.code));
      container.appendChild(pre);
    }

    // Question prompt
    container.appendChild(el("div", "q-title", q.question));

    // Table after (e.g., CT188 Q19)
    if (q.table && q.tablePosition !== "before") {
      container.appendChild(renderTableNode(q.table));
    }

    // Code after
    if (q.code && q.codePosition !== "before") {
      const pre = el("pre", "q-code");
      pre.appendChild(el("code", null, q.code));
      container.appendChild(pre);
    }
  }

  // ==================== THEME ====================
  const themeBtn = document.getElementById("themeToggle");
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    themeBtn.textContent = theme === "dark" ? "☀️" : "🌙";
  }
  const savedTheme = localStorage.getItem(THEME_KEY) || "light";
  applyTheme(savedTheme);
  themeBtn.addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    localStorage.setItem(THEME_KEY, next);
    applyTheme(next);
  });

  // ==================== MODE TABS ====================
  const tabBtns = document.querySelectorAll(".tab-btn");
  const views = {
    practice: document.getElementById("practiceView"),
    exam: document.getElementById("examView"),
    bank: document.getElementById("bankView")
  };

  tabBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.mode;
      currentMode = mode;
      tabBtns.forEach((b) => {
        const active = b === btn;
        b.classList.toggle("active", active);
        b.setAttribute("aria-selected", String(active));
      });
      Object.entries(views).forEach(([k, v]) => {
        v.classList.toggle("active", k === mode);
      });
      if (mode === "practice") renderPracticeAll();
      if (mode === "bank") renderBank();
    });
  });

  // ==================== PRACTICE MODE ====================
  const practiceSourceEl = document.getElementById("practiceSource");
  const practiceTopicEl = document.getElementById("practiceTopic");
  const practiceStatusEl = document.getElementById("practiceStatus");
  const shuffleEl = document.getElementById("shuffleQuestions");
  const instantEl = document.getElementById("instantFeedback");
  const resetBtn = document.getElementById("resetProgressBtn");
  const practiceCardEl = document.getElementById("practiceCard");
  const practiceGridEl = document.getElementById("practiceGrid");
  const prevBtn = document.getElementById("prevQuestionBtn");
  const nextBtn = document.getElementById("nextQuestionBtn");
  const posLabelEl = document.getElementById("practicePosLabel");

  function rebuildPracticeList(keepId) {
    const src = practiceSourceEl.value;
    const topic = practiceTopicEl.value;
    const status = practiceStatusEl.value;

    let filtered = ALL_QUESTIONS.filter((q) => {
      if (src !== "all" && q.source !== src) return false;
      if (topic !== "all" && q.topic !== topic) return false;
      if (status === "unanswered" && progress.answers[q.id] !== undefined) return false;
      if (status === "wrong") {
        const chosen = progress.answers[q.id];
        if (chosen === undefined || chosen === q.answerIndex) return false;
      }
      if (status === "flagged" && !progress.flags[q.id]) return false;
      return true;
    });

    if (shuffleEl.checked) {
      filtered = shuffleArray(filtered);
    }
    practiceList = filtered;

    if (keepId) {
      const idx = practiceList.findIndex((q) => q.id === keepId);
      practiceIndex = idx >= 0 ? idx : 0;
    } else {
      practiceIndex = 0;
    }
    renderPracticeAll();
  }

  function updatePracticeStats() {
    const count = practiceList.length;
    let correct = 0;
    let wrong = 0;
    let done = 0;

    practiceList.forEach((q) => {
      const ans = progress.answers[q.id];
      if (ans !== undefined) {
        done++;
        if (ans === q.answerIndex) correct++;
        else wrong++;
      }
    });

    document.getElementById("statFilteredCount").textContent = String(count);
    document.getElementById("statCorrect").textContent = String(correct);
    document.getElementById("statWrong").textContent = String(wrong);
    document.getElementById("statDone").textContent = count ? `${Math.round((done / count) * 100)}%` : "0%";
  }

  function renderPracticeCard() {
    practiceCardEl.innerHTML = "";
    if (!practiceList.length) {
      practiceCardEl.appendChild(
        el("div", "empty-state", "Không có câu hỏi nào phù hợp với bộ lọc hiện tại.")
      );
      posLabelEl.textContent = "0 / 0";
      prevBtn.disabled = true;
      nextBtn.disabled = true;
      return;
    }

    if (practiceIndex >= practiceList.length) practiceIndex = practiceList.length - 1;
    if (practiceIndex < 0) practiceIndex = 0;

    const q = practiceList[practiceIndex];
    appendQuestionBody(practiceCardEl, q, `Câu ${practiceIndex + 1} / ${practiceList.length}`);

    const chosen = progress.answers[q.id];
    const isRevealed = Boolean(progress.revealed[q.id]) || (instantEl.checked && chosen !== undefined);

    const optsWrap = el("div", "options-list");
    q.options.forEach((opt, idx) => {
      const btn = el("button", "option-btn");
      btn.type = "button";
      if (chosen === idx) btn.classList.add("selected");
      if (isRevealed) {
        if (idx === q.answerIndex) btn.classList.add("correct");
        else if (chosen === idx && chosen !== q.answerIndex) btn.classList.add("wrong");
      }

      btn.appendChild(el("span", "opt-prefix", `${opt.label}${opt.sep || "."}`));
      btn.appendChild(el("span", "opt-text", opt.text));

      btn.addEventListener("click", () => {
        progress.answers[q.id] = idx;
        if (instantEl.checked) {
          progress.revealed[q.id] = true;
        }
        saveProgress();
        renderPracticeAll();
      });

      optsWrap.appendChild(btn);
    });
    practiceCardEl.appendChild(optsWrap);

    if (!isRevealed) {
      const actionRow = el("div", null);
      actionRow.style.marginTop = "12px";
      const checkBtn = el("button", "btn btn-secondary btn-sm", "Xem đáp án");
      checkBtn.type = "button";
      checkBtn.addEventListener("click", () => {
        progress.revealed[q.id] = true;
        saveProgress();
        renderPracticeAll();
      });
      actionRow.appendChild(checkBtn);
      practiceCardEl.appendChild(actionRow);
    }

    if (isRevealed) {
      const correctOpt = q.options[q.answerIndex];
      const isCorrect = chosen === q.answerIndex;
      const fbClass = chosen === undefined ? "" : isCorrect ? " ok" : " bad";
      const fb = el("div", `answer-feedback${fbClass}`);
      const titleLine =
        chosen === undefined
          ? `Đáp án đúng: ${correctOpt.label}${correctOpt.sep || "."} ${correctOpt.text}`
          : isCorrect
          ? `✓ Chính xác! Đáp án: ${correctOpt.label}${correctOpt.sep || "."}`
          : `✕ Chưa đúng. Đáp án đúng là ${correctOpt.label}${correctOpt.sep || "."} (${correctOpt.text})`;
      fb.appendChild(el("div", null, titleLine)).style.fontWeight = "600";
      if (q.answerNote) {
        const noteEl = el("div", "muted", q.answerNote);
        noteEl.style.fontSize = "0.82rem";
        noteEl.style.marginTop = "4px";
        fb.appendChild(noteEl);
      }
      practiceCardEl.appendChild(fb);
    }

    posLabelEl.textContent = `${practiceIndex + 1} / ${practiceList.length}`;
    prevBtn.disabled = practiceIndex === 0;
    nextBtn.disabled = practiceIndex >= practiceList.length - 1;
  }

  function renderPracticeGrid() {
    practiceGridEl.innerHTML = "";
    practiceList.forEach((q, idx) => {
      const btn = el("button", "grid-num", String(idx + 1));
      btn.type = "button";
      if (idx === practiceIndex) btn.classList.add("current");
      const chosen = progress.answers[q.id];
      const isRevealed = Boolean(progress.revealed[q.id]) || (instantEl.checked && chosen !== undefined);
      if (chosen !== undefined) {
        if (isRevealed) {
          btn.classList.add(chosen === q.answerIndex ? "ok" : "bad");
        } else {
          btn.classList.add("answered");
        }
      }
      if (progress.flags[q.id]) btn.classList.add("flagged");
      btn.title = `${q.sourceLabel} - Câu ${q.origNum}`;
      btn.addEventListener("click", () => {
        practiceIndex = idx;
        renderPracticeCard();
        renderPracticeGrid();
      });
      practiceGridEl.appendChild(btn);
    });
  }

  function renderPracticeAll() {
    updatePracticeStats();
    renderPracticeCard();
    renderPracticeGrid();
  }

  [practiceSourceEl, practiceTopicEl, practiceStatusEl, shuffleEl].forEach((node) => {
    node.addEventListener("change", () => rebuildPracticeList());
  });
  instantEl.addEventListener("change", () => renderPracticeAll());

  prevBtn.addEventListener("click", () => {
    if (practiceIndex > 0) {
      practiceIndex--;
      renderPracticeCard();
      renderPracticeGrid();
    }
  });

  nextBtn.addEventListener("click", () => {
    if (practiceIndex < practiceList.length - 1) {
      practiceIndex++;
      renderPracticeCard();
      renderPracticeGrid();
    }
  });

  resetBtn.addEventListener("click", () => {
    if (!confirm("Bạn có chắc muốn xóa toàn bộ tiến độ ôn tập và đánh dấu?")) return;
    progress = { answers: {}, revealed: {}, flags: {} };
    saveProgress();
    rebuildPracticeList();
  });

  // Keyboard shortcuts in Practice Mode
  document.addEventListener("keydown", (e) => {
    if (currentMode !== "practice") return;
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    if (!practiceList.length) return;

    const q = practiceList[practiceIndex];
    if (e.key === "ArrowLeft") {
      if (practiceIndex > 0) {
        practiceIndex--;
        renderPracticeCard();
        renderPracticeGrid();
      }
    } else if (e.key === "ArrowRight") {
      if (practiceIndex < practiceList.length - 1) {
        practiceIndex++;
        renderPracticeCard();
        renderPracticeGrid();
      }
    } else if (e.key.toLowerCase() === "f") {
      progress.flags[q.id] = !progress.flags[q.id];
      if (!progress.flags[q.id]) delete progress.flags[q.id];
      saveProgress();
      renderPracticeAll();
    } else {
      const map = { "1": 0, "2": 1, "3": 2, "4": 3, a: 0, b: 1, c: 2, d: 3 };
      const optIdx = map[e.key.toLowerCase()];
      if (optIdx !== undefined && optIdx < q.options.length) {
        progress.answers[q.id] = optIdx;
        if (instantEl.checked) progress.revealed[q.id] = true;
        saveProgress();
        renderPracticeAll();
      }
    }
  });

  // ==================== EXAM MODE ====================
  const examSetupEl = document.getElementById("examSetup");
  const examRunnerEl = document.getElementById("examRunner");
  const examResultEl = document.getElementById("examResult");
  const examListEl = document.getElementById("examQuestionsList");
  const examGridEl = document.getElementById("examGrid");
  const examTimerEl = document.getElementById("examTimer");
  const examAnsweredInfoEl = document.getElementById("examAnsweredInfo");
  const examReviewListEl = document.getElementById("examReviewList");

  function formatDuration(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function stopExamTimer() {
    if (examTimerId) {
      clearInterval(examTimerId);
      examTimerId = null;
    }
  }

  function startExam() {
    const src = document.getElementById("examSource").value;
    const topic = document.getElementById("examTopic").value;
    const countVal = document.getElementById("examCount").value;
    const minutes = parseInt(document.getElementById("examMinutes").value, 10);
    const doShuffle = document.getElementById("examShuffle").checked;

    let pool = ALL_QUESTIONS.filter((q) => {
      if (src !== "all" && q.source !== src) return false;
      if (topic !== "all" && q.topic !== topic) return false;
      return true;
    });

    if (!pool.length) {
      alert("Không có câu hỏi nào trong cấu hình đã chọn.");
      return;
    }

    if (doShuffle) pool = shuffleArray(pool);
    if (countVal !== "all") {
      pool = pool.slice(0, Math.min(parseInt(countVal, 10), pool.length));
    }

    examQuestions = pool;
    examAnswers = {};
    examSubmitted = false;

    document.getElementById("examTitle").textContent = `Đề thi (${pool.length} câu)`;
    examSetupEl.classList.add("hidden");
    examResultEl.classList.add("hidden");
    examRunnerEl.classList.remove("hidden");

    renderExamRunner();

    stopExamTimer();
    if (minutes > 0) {
      examRemainingSec = minutes * 60;
      examTimerEl.classList.remove("urgent");
      examTimerEl.textContent = formatDuration(examRemainingSec);
      examTimerId = setInterval(() => {
        examRemainingSec--;
        examTimerEl.textContent = formatDuration(Math.max(0, examRemainingSec));
        if (examRemainingSec <= 60) examTimerEl.classList.add("urgent");
        if (examRemainingSec <= 0) {
          stopExamTimer();
          submitExam(true);
        }
      }, 1000);
    } else {
      examTimerEl.classList.remove("urgent");
      examTimerEl.textContent = "∞";
    }
  }

  function updateExamAnsweredMeta() {
    const answeredCount = Object.keys(examAnswers).length;
    examAnsweredInfoEl.textContent = `${answeredCount} / ${examQuestions.length} đã chọn`;
  }

  function renderExamRunner() {
    examListEl.innerHTML = "";
    examGridEl.innerHTML = "";
    updateExamAnsweredMeta();

    examQuestions.forEach((q, idx) => {
      const card = el("div", "card question-card");
      card.id = `exam-q-${idx}`;
      appendQuestionBody(card, q, `Câu ${idx + 1} / ${examQuestions.length}`);

      const optsWrap = el("div", "options-list");
      q.options.forEach((opt, optIdx) => {
        const btn = el("button", "option-btn");
        btn.type = "button";
        btn.appendChild(el("span", "opt-prefix", `${opt.label}${opt.sep || "."}`));
        btn.appendChild(el("span", "opt-text", opt.text));
        btn.addEventListener("click", () => {
          examAnswers[q.id] = optIdx;
          optsWrap.querySelectorAll(".option-btn").forEach((b, bi) => {
            b.classList.toggle("selected", bi === optIdx);
          });
          const gbtn = examGridEl.children[idx];
          if (gbtn) gbtn.classList.add("answered");
          updateExamAnsweredMeta();
        });
        optsWrap.appendChild(btn);
      });
      card.appendChild(optsWrap);
      examListEl.appendChild(card);

      const gbtn = el("button", "grid-num", String(idx + 1));
      gbtn.type = "button";
      gbtn.addEventListener("click", () => {
        card.scrollIntoView({ behavior: "smooth", block: "center" });
      });
      examGridEl.appendChild(gbtn);
    });
  }

  function submitExam(auto = false) {
    if (examSubmitted) return;
    const answeredCount = Object.keys(examAnswers).length;
    if (!auto && answeredCount < examQuestions.length) {
      const ok = confirm(
        `Bạn mới trả lời ${answeredCount}/${examQuestions.length} câu. Bạn vẫn muốn nộp bài?`
      );
      if (!ok) return;
    }

    examSubmitted = true;
    stopExamTimer();

    let correctCount = 0;
    const topicStats = {};
    examQuestions.forEach((q) => {
      if (!topicStats[q.topic]) topicStats[q.topic] = { ok: 0, total: 0 };
      topicStats[q.topic].total++;
      if (examAnswers[q.id] === q.answerIndex) {
        correctCount++;
        topicStats[q.topic].ok++;
      }
    });

    const score10 = ((correctCount / examQuestions.length) * 10).toFixed(2);
    document.getElementById("resultScore10").textContent = score10;
    document.getElementById("resultFraction").textContent = `Đúng ${correctCount} / ${examQuestions.length} câu (${Math.round((correctCount / examQuestions.length) * 100)}%)`;

    const breakdownEl = document.getElementById("resultTopicBreakdown");
    breakdownEl.innerHTML = "";
    Object.entries(topicStats).forEach(([t, st]) => {
      breakdownEl.appendChild(el("span", "stat-pill", `${t}: ${st.ok}/${st.total}`));
    });

    examRunnerEl.classList.add("hidden");
    examResultEl.classList.remove("hidden");
    renderExamReview(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderExamReview(onlyWrong) {
    examReviewListEl.innerHTML = "";
    const items = examQuestions
      .map((q, idx) => ({ q, idx, chosen: examAnswers[q.id] }))
      .filter((item) => !onlyWrong || item.chosen !== item.q.answerIndex);

    if (!items.length) {
      examReviewListEl.appendChild(
        el("div", "card empty-state", "Tuyệt vời! Bạn không làm sai câu nào.")
      );
      return;
    }

    items.forEach(({ q, idx, chosen }) => {
      const card = el("div", "card question-card");
      appendQuestionBody(card, q, `Câu ${idx + 1} / ${examQuestions.length}`);
      const optsWrap = el("div", "options-list");
      q.options.forEach((opt, optIdx) => {
        const btn = el("button", "option-btn");
        btn.disabled = true;
        if (optIdx === q.answerIndex) btn.classList.add("correct");
        else if (chosen === optIdx) btn.classList.add("wrong");
        btn.appendChild(el("span", "opt-prefix", `${opt.label}${opt.sep || "."}`));
        btn.appendChild(el("span", "opt-text", opt.text));
        optsWrap.appendChild(btn);
      });
      card.appendChild(optsWrap);

      const correctOpt = q.options[q.answerIndex];
      const isOk = chosen === q.answerIndex;
      const fb = el("div", `answer-feedback ${isOk ? "ok" : "bad"}`);
      const msg =
        chosen === undefined
          ? `Chưa chọn đáp án. Đáp án đúng: ${correctOpt.label}${correctOpt.sep || "."} (${correctOpt.text})`
          : isOk
          ? `✓ Bạn trả lời đúng (${correctOpt.label}${correctOpt.sep || "."}).`
          : `✕ Bạn chọn ${q.options[chosen].label}${q.options[chosen].sep || "."} — Đáp án đúng: ${correctOpt.label}${correctOpt.sep || "."} (${correctOpt.text})`;
      fb.appendChild(el("div", null, msg)).style.fontWeight = "600";
      if (q.answerNote) {
        const noteEl = el("div", "muted", q.answerNote);
        noteEl.style.fontSize = "0.82rem";
        noteEl.style.marginTop = "4px";
        fb.appendChild(noteEl);
      }
      card.appendChild(fb);
      examReviewListEl.appendChild(card);
    });
  }

  document.getElementById("startExamBtn").addEventListener("click", startExam);
  document.getElementById("submitExamBtn").addEventListener("click", () => submitExam(false));
  document.getElementById("quitExamBtn").addEventListener("click", () => {
    if (!confirm("Thoát bài thi hiện tại?")) return;
    stopExamTimer();
    examRunnerEl.classList.add("hidden");
    examSetupEl.classList.remove("hidden");
  });
  document.getElementById("retakeExamBtn").addEventListener("click", () => {
    examResultEl.classList.add("hidden");
    examSetupEl.classList.remove("hidden");
  });
  document.getElementById("reviewWrongBtn").addEventListener("click", () => renderExamReview(true));
  document.getElementById("reviewAllBtn").addEventListener("click", () => renderExamReview(false));

  // ==================== BANK MODE ====================
  const bankSearchEl = document.getElementById("bankSearch");
  const bankSourceEl = document.getElementById("bankSource");
  const bankTopicEl = document.getElementById("bankTopic");
  const bankShowAnswersEl = document.getElementById("bankShowAnswers");
  const bankListEl = document.getElementById("bankList");
  const bankCountLabelEl = document.getElementById("bankCountLabel");
  const fragmentsListEl = document.getElementById("fragmentsList");

  function renderFragments() {
    fragmentsListEl.innerHTML = "";
    FRAGMENTS.forEach((fr) => {
      const box = el("div", "fragment-item");
      box.appendChild(el("strong", null, `${fr.origNum} (Trang ${fr.page}) — `));
      box.appendChild(el("span", null, fr.note));
      const pre = el("pre", null, fr.rawLines.join("\n"));
      box.appendChild(pre);
      fragmentsListEl.appendChild(box);
    });
  }

  function renderBank() {
    const kw = bankSearchEl.value.trim().toLowerCase();
    const src = bankSourceEl.value;
    const topic = bankTopicEl.value;
    const showAns = bankShowAnswersEl.checked;

    const list = ALL_QUESTIONS.filter((q) => {
      if (src !== "all" && q.source !== src) return false;
      if (topic !== "all" && q.topic !== topic) return false;
      if (kw) {
        const hay = [
          q.origNum,
          q.question,
          q.code || "",
          q.topic,
          ...q.options.map((o) => o.text)
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    bankCountLabelEl.textContent = String(list.length);
    bankListEl.innerHTML = "";

    if (!list.length) {
      bankListEl.appendChild(
        el("div", "card empty-state", "Không tìm thấy câu hỏi phù hợp.")
      );
      return;
    }

    const frag = document.createDocumentFragment();
    list.forEach((q, idx) => {
      const card = el("div", "card question-card");
      appendQuestionBody(card, q, `#${idx + 1}`);

      const optsWrap = el("div", "options-list");
      q.options.forEach((opt, optIdx) => {
        const btn = el("button", "option-btn");
        btn.disabled = true;
        if (showAns && optIdx === q.answerIndex) {
          btn.classList.add("correct");
        }
        btn.appendChild(el("span", "opt-prefix", `${opt.label}${opt.sep || "."}`));
        btn.appendChild(el("span", "opt-text", opt.text));
        optsWrap.appendChild(btn);
      });
      card.appendChild(optsWrap);

      if (showAns && q.answerNote) {
        const note = el("div", "muted", q.answerNote);
        note.style.fontSize = "0.82rem";
        note.style.marginTop = "10px";
        card.appendChild(note);
      }

      frag.appendChild(card);
    });
    bankListEl.appendChild(frag);
  }

  [bankSearchEl, bankSourceEl, bankTopicEl, bankShowAnswersEl].forEach((node) => {
    node.addEventListener("input", renderBank);
    node.addEventListener("change", renderBank);
  });

  // Init
  renderFragments();
  rebuildPracticeList();
})();
