// learn.js - Connected to data/course/index.json & unit-*.json (Admin-gated until public launch)
document.addEventListener("DOMContentLoaded", function () {
  const ENABLE_PUBLIC_LEARN = false;
  const ADMIN_LEARN_EMAIL = "gowrishankar7778@gmail.com";

  let courseIndex = null;
  const unitCache = new Map();
  let currentUnitId = null;
  let currentSubIndex = 0;

  const adminGate = document.getElementById("learn-admin-gate");
  const learnSignInBtn = document.getElementById("btn-learn-signin");
  const unitsList = document.getElementById("units-list");
  const subunitsList = document.getElementById("subunits-list");
  const unitTitle = document.getElementById("unit-title");
  const unitDescription = document.getElementById("unit-description");
  const subunitsUl = document.getElementById("subunits-ul");
  const unitQuizCtaCard = document.getElementById("unit-quiz-cta-card");
  const backToUnits = document.getElementById("back-to-units");

  const subunitDetail = document.getElementById("subunit-detail");
  const subunitTitle = document.getElementById("subunit-title");
  const subunitBody = document.getElementById("subunit-body");
  const subunitTakeaways = document.getElementById("subunit-takeaways");
  const backToSubunits = document.getElementById("back-to-subunits");
  const prevBtn = document.getElementById("prev-btn");
  const nextBtn = document.getElementById("next-btn");

  const unitQuizView = document.getElementById("unit-quiz-view");
  const unitQuizHeading = document.getElementById("unit-quiz-heading");
  const unitQuizSubtitle = document.getElementById("unit-quiz-subtitle");
  const unitQuizScoreBanner = document.getElementById("unit-quiz-score-banner");
  const unitQuizForm = document.getElementById("unit-quiz-form");
  const quizBackToSubunits = document.getElementById("quiz-back-to-subunits");
  const quizBackToUnits = document.getElementById("quiz-back-to-units");

  const ask360Btn = document.getElementById("learn-ask360-btn");
  const ask360Box = document.getElementById("learn-ask360-box");
  const ask360Input = document.getElementById("learn-ask360-input");
  const ask360Send = document.getElementById("learn-ask360-send");
  const ask360Response = document.getElementById("learn-ask360-response");

  // Audio Player DOM Elements
  const listenArticleBtn = document.getElementById("learn-listen-article-btn");
  const audioPlayerCard = document.getElementById("learn-audio-player-card");
  const audioEl = document.getElementById("learn-html5-audio");
  const playPauseBtn = document.getElementById("learn-audio-play-pause-btn");
  const playPauseIcon = document.getElementById("learn-audio-play-icon");
  const playPauseLabel = document.getElementById("learn-audio-play-label");
  const rewind10Btn = document.getElementById("learn-audio-rewind-10-btn");
  const forward10Btn = document.getElementById("learn-audio-forward-10-btn");
  const seekSlider = document.getElementById("learn-audio-seek-slider");
  const currentTimeEl = document.getElementById("learn-audio-current-time");
  const totalDurationEl = document.getElementById("learn-audio-total-duration");
  const speedSelect = document.getElementById("learn-audio-speed-select");

  const commentsList = document.getElementById("comments-list");
  const commentName = document.getElementById("comment-name");
  const commentInput = document.getElementById("comment-input");
  const postCommentBtn = document.getElementById("post-comment-btn");

  function escapeHtml(str) {
    if (!str) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatInlineMd(text) {
    let s = escapeHtml(text);
    s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
    return s;
  }

  function renderMarkdown(md) {
    if (!md) return "";
    const lines = String(md).replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i++;
        continue;
      }

      if (/^---+$/.test(trimmed)) {
        out.push("<hr>");
        i++;
        continue;
      }

      const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        const level = Math.min(4, Math.max(2, hMatch[1].length));
        out.push(`<h${level} style="margin:18px 0 8px 0; color:#0f172a;">${formatInlineMd(hMatch[2])}</h${level}>`);
        i++;
        continue;
      }

      // Markdown table
      if (trimmed.startsWith("|") && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
        const headers = trimmed.slice(1, -1).split("|").map((c) => c.trim());
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim().startsWith("|")) {
          rows.push(lines[i].trim().slice(1, -1).split("|").map((c) => c.trim()));
          i++;
        }
        out.push(`<div style="overflow-x:auto; margin:12px 0;"><table style="width:100%; border-collapse:collapse; font-size:0.95rem;"><thead><tr>${headers.map((h) => `<th style="text-align:left; padding:8px 10px; border:1px solid #cbd5e1; background:#f1f5f9;">${formatInlineMd(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td style="padding:8px 10px; border:1px solid #cbd5e1;">${formatInlineMd(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
        continue;
      }

      // Blockquote
      if (trimmed.startsWith(">")) {
        const quoteLines = [];
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
          i++;
        }
        out.push(`<blockquote style="margin:12px 0; padding:10px 14px; border-left:4px solid #2563eb; background:#f8fafc; color:#334155;">${formatInlineMd(quoteLines.join(" "))}</blockquote>`);
        continue;
      }

      // Unordered list
      if (/^[-*]\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^[-*]\s+/, ""));
          i++;
        }
        out.push(`<ul style="margin:8px 0 12px 20px;">${items.map((it) => `<li style="margin-bottom:6px;">${formatInlineMd(it)}</li>`).join("")}</ul>`);
        continue;
      }

      // Ordered list
      if (/^\d+\.\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
          i++;
        }
        out.push(`<ol style="margin:8px 0 12px 20px;">${items.map((it) => `<li style="margin-bottom:6px;">${formatInlineMd(it)}</li>`).join("")}</ol>`);
        continue;
      }

      // Paragraph
      const para = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,4}\s+|[-*]\s+|\d+\.\s+|>|\||---+$)/.test(lines[i].trim())
      ) {
        para.push(lines[i].trim());
        i++;
      }
      out.push(`<p style="margin:0 0 12px 0; line-height:1.7;">${formatInlineMd(para.join(" "))}</p>`);
    }

    return out.join("\n");
  }

  function stripMarkdownForSpeech(md) {
    if (!md) return "";
    return String(md)
      .replace(/^#{1,4}\s+/gm, "")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\|/g, " ")
      .replace(/\n{2,}/g, "\n")
      .trim();
  }

  async function loadCourseIndex() {
    if (courseIndex) return courseIndex;
    const res = await fetch("data/course/index.json");
    if (!res.ok) throw new Error("Failed to load course index");
    courseIndex = await res.json();
    return courseIndex;
  }

  async function loadUnitData(unitId) {
    const idNum = Number(unitId);
    if (unitCache.has(idNum)) return unitCache.get(idNum);
    const res = await fetch(`data/course/unit-${idNum}.json`);
    if (!res.ok) throw new Error(`Failed to load unit ${idNum}`);
    const data = await res.json();
    unitCache.set(idNum, data);
    return data;
  }

  function hideAllLearnViews() {
    if (unitsList) unitsList.hidden = true;
    if (subunitsList) subunitsList.hidden = true;
    if (subunitDetail) subunitDetail.hidden = true;
    if (unitQuizView) unitQuizView.hidden = true;
  }

  async function renderUnitsList() {
    const ul = document.getElementById("units-ul") || (unitsList && unitsList.querySelector("ul"));
    if (!ul) return;

    ul.innerHTML = `<li style="padding:20px; text-align:center; color:#64748b;">Loading Stock Market Course modules...</li>`;
    try {
      const idxData = await loadCourseIndex();
      const units = idxData.units || [];
      ul.innerHTML = "";

      if (units.length === 0) {
        ul.innerHTML = `<li style="padding:20px; text-align:center; color:#64748b;">No learning modules published yet.</li>`;
        return;
      }

      units.forEach((u) => {
        const li = document.createElement("li");
        li.className = "unit-card-item";
        const lessonCount = u.subUnitCount || (u.subunits ? u.subunits.length : 0);
        const quizBadge = u.quizCount > 0
          ? `${u.quizCount}-Question Unit Quiz Ready`
          : "Unit Quiz Coming Soon";
        li.innerHTML = `
          <div class="unit-card">
            <div class="unit-badge">Unit ${u.id}</div>
            <h2><a href="#" class="unit-link" data-unit-id="${u.id}">${escapeHtml(u.title)}</a></h2>
            <p class="unit-desc">${escapeHtml(u.description || "Foundational concepts for stock market learners.")}</p>
            <div class="unit-footer">
              <span class="lesson-count-badge">${lessonCount} Lessons &bull; ${quizBadge}</span>
              <a href="#" class="start-unit-link" data-unit-id="${u.id}">Open Unit &rarr;</a>
            </div>
          </div>
        `;
        ul.appendChild(li);
      });

      ul.querySelectorAll("[data-unit-id]").forEach((link) => {
        link.addEventListener("click", function (e) {
          e.preventDefault();
          const id = Number(this.getAttribute("data-unit-id"));
          history.pushState({ view: "subunits", unitId: id }, "", "#unit-" + id);
          showSubunits(id);
        });
      });
    } catch (err) {
      ul.innerHTML = `<li style="padding:20px; color:#b91c1c;">Could not load course modules. Please refresh.</li>`;
    }
  }

  function showUnits() {
    if (typeof StocksAudioEngine !== "undefined") {
      StocksAudioEngine.stopActivePlayer();
    }
    hideAllLearnViews();
    if (unitsList) unitsList.hidden = false;
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function showSubunits(unitId) {
    if (typeof StocksAudioEngine !== "undefined") {
      StocksAudioEngine.stopActivePlayer();
    }
    currentUnitId = Number(unitId);
    hideAllLearnViews();
    if (subunitsList) subunitsList.hidden = false;
    subunitsUl.innerHTML = `<li style="padding:15px; color:#64748b;">Loading lessons...</li>`;
    if (unitQuizCtaCard) unitQuizCtaCard.hidden = true;

    try {
      const unit = await loadUnitData(currentUnitId);
      unitTitle.textContent = unit.title;
      if (unitDescription) {
        unitDescription.textContent = `${unit.description} (${unit.subUnitCount} lessons, ${Number(unit.totalWords || 0).toLocaleString("en-IN")} words)`;
      }
      subunitsUl.innerHTML = "";

      const lessons = unit.subunits || [];
      if (lessons.length === 0) {
        subunitsUl.innerHTML = `<li style="padding:15px; color:#64748b;">No lessons added to this unit yet.</li>`;
      } else {
        lessons.forEach(function (su, index) {
          const li = document.createElement("li");
          li.className = "lesson-list-item";
          li.innerHTML = `
            <a href="#" class="lesson-heading-link">
              <span class="lesson-num">${escapeHtml(su.id)}</span>
              <span class="lesson-name">${escapeHtml(su.title)}</span>
            </a>
          `;
          li.querySelector("a").addEventListener("click", function (ev) {
            ev.preventDefault();
            history.pushState({ view: "subunit", unitId: currentUnitId, index: index }, "", "#su-" + su.id);
            showSubunit(index);
          });
          subunitsUl.appendChild(li);
        });
      }

      if (unitQuizCtaCard) {
        const quizList = Array.isArray(unit.comprehensiveQuiz) ? unit.comprehensiveQuiz : [];
        unitQuizCtaCard.hidden = false;
        if (quizList.length > 0) {
          unitQuizCtaCard.innerHTML = `
            <h3 style="margin:0 0 6px 0; color:#0f172a;">Unit ${unit.id} Comprehensive Quiz</h3>
            <p style="margin:0 0 12px 0; color:#475569; font-size:0.95rem;">
              Test your mastery across all ${lessons.length} lessons in this unit with ${quizList.length} tough scenario-based questions.
            </p>
            <button type="button" id="btn-open-unit-quiz" class="btn-primary">
              Start Unit ${unit.id} Comprehensive Quiz (${quizList.length} Questions)
            </button>
          `;
          const startBtn = document.getElementById("btn-open-unit-quiz");
          if (startBtn) {
            startBtn.addEventListener("click", () => {
              history.pushState({ view: "quiz", unitId: currentUnitId }, "", "#unit-" + currentUnitId + "-quiz");
              showUnitQuiz(currentUnitId);
            });
          }
        } else {
          unitQuizCtaCard.innerHTML = `
            <h3 style="margin:0 0 6px 0; color:#0f172a;">Unit ${unit.id} Comprehensive Quiz</h3>
            <p style="margin:0; color:#64748b; font-size:0.95rem;">Comprehensive unit quiz is currently being authored and will unlock soon.</p>
          `;
        }
      }

      window.scrollTo({ top: 0, behavior: "smooth" });
      if (unitTitle) unitTitle.focus();
    } catch (err) {
      subunitsUl.innerHTML = `<li style="padding:15px; color:#b91c1c;">Failed to load unit lessons.</li>`;
    }
  }

  async function showSubunit(index) {
    const unit = await loadUnitData(currentUnitId);
    if (!unit || !unit.subunits || !unit.subunits[index]) return;

    currentSubIndex = index;
    const su = unit.subunits[index];

    subunitTitle.textContent = `${su.id}: ${su.title}`;

    const sectionsHtml = [];
    if (su.learningObjectivesMd) {
      sectionsHtml.push(`
        <section aria-label="Learning Objectives" style="margin-bottom:20px; padding:16px; background:#eff6ff; border:1px solid #bfdbfe; border-radius:10px;">
          <h2 style="margin:0 0 8px 0; font-size:1.1rem; color:#1e3a8a;">Learning Objectives</h2>
          ${renderMarkdown(su.learningObjectivesMd)}
        </section>
      `);
    }
    if (su.mainContentMd) {
      sectionsHtml.push(`
        <section aria-label="Main Lesson Content" style="margin-bottom:24px;">
          ${renderMarkdown(su.mainContentMd)}
        </section>
      `);
    }
    if (su.vocabularyMd) {
      sectionsHtml.push(`
        <section aria-label="Key Vocabulary" style="margin-bottom:24px; padding:16px; background:#f8fafc; border:1px solid #cbd5e1; border-radius:10px;">
          <h2 style="margin:0 0 10px 0; font-size:1.1rem; color:#0f172a;">Key Vocabulary</h2>
          ${renderMarkdown(su.vocabularyMd)}
        </section>
      `);
    }
    if (su.practicalQuestionsMd) {
      sectionsHtml.push(`
        <section aria-label="Practical Practice Questions" style="margin-bottom:24px; padding:16px; background:#fefce8; border:1px solid #fde68a; border-radius:10px;">
          <h2 style="margin:0 0 10px 0; font-size:1.1rem; color:#854d0e;">Practical Lesson Questions</h2>
          ${renderMarkdown(su.practicalQuestionsMd)}
        </section>
      `);
    }
    subunitBody.innerHTML = sectionsHtml.join("\n");

    const quizList = Array.isArray(unit.comprehensiveQuiz) ? unit.comprehensiveQuiz : [];
    const isLastLesson = index === unit.subunits.length - 1;
    if (isLastLesson && quizList.length > 0 && subunitTakeaways) {
      subunitTakeaways.innerHTML = `
        <strong>Completed all ${unit.subunits.length} lessons in Unit ${unit.id}!</strong><br>
        <button type="button" id="lesson-end-start-quiz-btn" class="btn-primary" style="margin-top:10px;">
          Take Unit ${unit.id} Comprehensive Quiz (${quizList.length} Questions) &rarr;
        </button>
      `;
      subunitTakeaways.hidden = false;
      const quizBtn = document.getElementById("lesson-end-start-quiz-btn");
      if (quizBtn) {
        quizBtn.addEventListener("click", () => {
          history.pushState({ view: "quiz", unitId: currentUnitId }, "", "#unit-" + currentUnitId + "-quiz");
          showUnitQuiz(currentUnitId);
        });
      }
    } else if (subunitTakeaways) {
      subunitTakeaways.hidden = true;
    }

    if (prevBtn) prevBtn.disabled = index === 0;
    if (nextBtn) nextBtn.disabled = index === unit.subunits.length - 1;

    if (ask360Box) {
      ask360Box.hidden = true;
      if (ask360Btn) ask360Btn.setAttribute("aria-expanded", "false");
      if (ask360Input) ask360Input.value = "";
      if (ask360Response) ask360Response.innerHTML = "";
    }

    loadComments(su.id);

    hideAllLearnViews();
    if (subunitDetail) subunitDetail.hidden = false;
    window.scrollTo({ top: 0, behavior: "smooth" });
    subunitTitle.focus();

    const speechBody = stripMarkdownForSpeech(
      [su.learningObjectivesMd, su.mainContentMd, su.vocabularyMd].filter(Boolean).join("\n\n")
    );
    if (typeof StocksAudioEngine !== "undefined") {
      StocksAudioEngine.mountArticlePlayer(
        {
          id: su.id,
          title: su.title,
          content: speechBody,
          takeaways: ""
        },
        {
          triggerBtn: listenArticleBtn,
          containerEl: audioPlayerCard,
          audioEl: audioEl,
          playPauseBtn: playPauseBtn,
          playPauseIcon: playPauseIcon,
          playPauseLabel: playPauseLabel,
          rewind10Btn: rewind10Btn,
          forward10Btn: forward10Btn,
          seekSlider: seekSlider,
          currentTimeEl: currentTimeEl,
          totalDurationEl: totalDurationEl,
          speedSelect: speedSelect
        }
      );
    }
  }

  async function showUnitQuiz(unitId) {
    if (typeof StocksAudioEngine !== "undefined") {
      StocksAudioEngine.stopActivePlayer();
    }
    currentUnitId = Number(unitId);
    const unit = await loadUnitData(currentUnitId);
    const questions = Array.isArray(unit.comprehensiveQuiz) ? unit.comprehensiveQuiz : [];

    hideAllLearnViews();
    if (unitQuizView) unitQuizView.hidden = false;
    if (unitQuizHeading) unitQuizHeading.textContent = `Unit ${unit.id} Comprehensive Quiz`;
    if (unitQuizSubtitle) {
      unitQuizSubtitle.textContent = `${unit.title} — ${questions.length} tough context-driven questions.`;
    }
    if (unitQuizScoreBanner) {
      unitQuizScoreBanner.hidden = true;
      unitQuizScoreBanner.innerHTML = "";
    }

    if (unitQuizForm) {
      if (questions.length === 0) {
        unitQuizForm.innerHTML = `<p style="color:#64748b;">No comprehensive quiz questions available for this unit yet.</p>`;
      } else {
        const parts = questions.map((q, idx) => {
          const optsHtml = q.options.map((opt, optIdx) => `
            <label style="display:block; padding:8px 10px; margin:6px 0; border:1px solid #e2e8f0; border-radius:8px; cursor:pointer; background:#ffffff;">
              <input type="radio" name="q-${escapeHtml(q.id)}" value="${optIdx}" style="margin-right:8px;">
              <span>${escapeHtml(opt)}</span>
            </label>
          `).join("");

          return `
            <fieldset id="fieldset-${escapeHtml(q.id)}" style="margin-bottom:20px; padding:16px; border:1px solid #cbd5e1; border-radius:10px; background:#f8fafc;">
              <legend style="font-weight:700; color:#0f172a; padding:0 6px;">
                Question ${idx + 1} of ${questions.length} (Lesson ${escapeHtml(q.subunitRef || "")})
              </legend>
              <p style="margin:8px 0 12px 0; line-height:1.6; color:#0f172a;">${escapeHtml(q.question)}</p>
              <div class="quiz-options-group">${optsHtml}</div>
              <div id="feedback-${escapeHtml(q.id)}" hidden style="margin-top:12px; padding:12px; border-radius:8px; font-size:0.95rem;"></div>
            </fieldset>
          `;
        });

        parts.push(`
          <div style="display:flex; flex-wrap:wrap; gap:12px; align-items:center; margin-top:16px;">
            <button type="submit" id="btn-submit-unit-quiz" class="btn-primary">Submit Comprehensive Quiz</button>
            <button type="button" id="btn-retake-unit-quiz" class="btn-secondary" hidden>Retake Quiz</button>
          </div>
        `);

        unitQuizForm.innerHTML = parts.join("\n");

        unitQuizForm.onsubmit = function (ev) {
          ev.preventDefault();
          let score = 0;
          let unanswered = 0;

          questions.forEach((q) => {
            const selected = unitQuizForm.querySelector(`input[name="q-${CSS.escape(q.id)}"]:checked`);
            const fb = document.getElementById(`feedback-${q.id}`);
            const chosenIdx = selected ? Number(selected.value) : -1;
            if (chosenIdx === -1) unanswered++;
            const isCorrect = chosenIdx === q.correctIndex;
            if (isCorrect) score++;

            if (fb) {
              fb.hidden = false;
              fb.style.background = isCorrect ? "#ecfdf5" : "#fef2f2";
              fb.style.border = isCorrect ? "1px solid #6ee7b7" : "1px solid #fca5a5";
              fb.style.color = isCorrect ? "#065f46" : "#991b1b";
              const correctLabel = q.options[q.correctIndex] || "";
              fb.innerHTML = `
                <strong>${isCorrect ? "Correct!" : (chosenIdx === -1 ? "Not Answered." : "Incorrect.")}</strong>
                ${!isCorrect ? `<div><strong>Correct Answer:</strong> ${escapeHtml(correctLabel)}</div>` : ""}
                <div style="margin-top:6px; color:#1e293b;"><strong>Explanation:</strong> ${escapeHtml(q.explanation)}</div>
              `;
            }
          });

          const pct = Math.round((score / questions.length) * 100);
          if (unitQuizScoreBanner) {
            unitQuizScoreBanner.hidden = false;
            unitQuizScoreBanner.style.background = pct >= 70 ? "#ecfdf5" : "#fffbeb";
            unitQuizScoreBanner.style.borderColor = pct >= 70 ? "#6ee7b7" : "#fcd34d";
            unitQuizScoreBanner.innerHTML = `
              <h2 style="margin:0 0 6px 0; font-size:1.15rem; color:#0f172a;">
                Your Score: ${score} / ${questions.length} (${pct}%)
              </h2>
              <p style="margin:0; color:#334155;">
                ${unanswered > 0 ? `${unanswered} question(s) left unanswered. ` : ""}Review each question's explanation below.
              </p>
            `;
            unitQuizScoreBanner.focus?.();
          }

          const retakeBtn = document.getElementById("btn-retake-unit-quiz");
          if (retakeBtn) {
            retakeBtn.hidden = false;
            retakeBtn.onclick = () => showUnitQuiz(currentUnitId);
          }
          window.scrollTo({ top: 0, behavior: "smooth" });
        };
      }
    }

    window.scrollTo({ top: 0, behavior: "smooth" });
    if (unitQuizHeading) unitQuizHeading.focus();
  }

  function loadComments(lessonId) {
    if (!commentsList) return;
    try {
      const saved = JSON.parse(localStorage.getItem("stocks360_comments_" + lessonId) || "[]");
      if (saved.length === 0) {
        commentsList.innerHTML = `<p style="color:#64748b; font-style:italic;">No questions posted yet. Be the first learner to ask a question!</p>`;
      } else {
        commentsList.innerHTML = "";
        saved.forEach((c) => {
          const div = document.createElement("div");
          div.className = "learner-comment-card";
          div.innerHTML = `
            <div class="comment-author-name"><strong>${escapeHtml(c.name)}</strong> <span class="comment-time">${escapeHtml(c.date)}</span></div>
            <p class="comment-body">${escapeHtml(c.text)}</p>
          `;
          commentsList.appendChild(div);
        });
      }
    } catch (e) {
      commentsList.innerHTML = "<p>No comments yet.</p>";
    }
  }

  if (postCommentBtn) {
    postCommentBtn.addEventListener("click", async function () {
      const name = commentName ? commentName.value.trim() : "Anonymous Learner";
      const text = commentInput ? commentInput.value.trim() : "";

      if (!text) {
        alert("Please write your question or thought before submitting.");
        return;
      }

      const unit = currentUnitId ? await loadUnitData(currentUnitId) : null;
      const lesson = unit && unit.subunits ? unit.subunits[currentSubIndex] : null;
      const lessonId = lesson ? lesson.id : "general";

      try {
        const key = "stocks360_comments_" + lessonId;
        const existing = JSON.parse(localStorage.getItem(key) || "[]");
        existing.unshift({
          name: name || "Learner",
          text: text,
          date: new Date().toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })
        });
        localStorage.setItem(key, JSON.stringify(existing));
        loadComments(lessonId);
        if (commentInput) commentInput.value = "";
      } catch (e) {
        alert("Comment saved for this session.");
      }
    });
  }

  if (backToUnits) {
    backToUnits.addEventListener("click", function (e) {
      e.preventDefault();
      history.pushState({ view: "units" }, "", "learn.html");
      showUnits();
    });
  }

  if (backToSubunits) {
    backToSubunits.addEventListener("click", function (e) {
      e.preventDefault();
      history.pushState({ view: "subunits", unitId: currentUnitId }, "", "#unit-" + currentUnitId);
      showSubunits(currentUnitId);
    });
  }

  const lessonBackToModules = document.getElementById("lesson-back-to-modules");
  if (lessonBackToModules) {
    lessonBackToModules.addEventListener("click", function (e) {
      e.preventDefault();
      history.pushState({ view: "units" }, "", "learn.html");
      showUnits();
    });
  }

  if (quizBackToSubunits) {
    quizBackToSubunits.addEventListener("click", function (e) {
      e.preventDefault();
      history.pushState({ view: "subunits", unitId: currentUnitId }, "", "#unit-" + currentUnitId);
      showSubunits(currentUnitId);
    });
  }

  if (quizBackToUnits) {
    quizBackToUnits.addEventListener("click", function (e) {
      e.preventDefault();
      history.pushState({ view: "units" }, "", "learn.html");
      showUnits();
    });
  }

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" || e.key === "Esc") {
      if (ask360Box && !ask360Box.hidden) {
        ask360Box.hidden = true;
        if (ask360Btn) ask360Btn.setAttribute("aria-expanded", "false");
        if (ask360Btn) ask360Btn.focus();
        return;
      }
      if (unitQuizView && !unitQuizView.hidden) {
        history.pushState({ view: "subunits", unitId: currentUnitId }, "", "#unit-" + currentUnitId);
        showSubunits(currentUnitId);
        return;
      }
      if (subunitDetail && !subunitDetail.hidden) {
        history.pushState({ view: "subunits", unitId: currentUnitId }, "", "#unit-" + currentUnitId);
        showSubunits(currentUnitId);
        return;
      }
      if (subunitsList && !subunitsList.hidden) {
        history.pushState({ view: "units" }, "", "learn.html");
        showUnits();
        return;
      }
    }
  });

  if (prevBtn) {
    prevBtn.addEventListener("click", function () {
      if (currentSubIndex > 0) {
        showSubunit(currentSubIndex - 1);
      }
    });
  }

  if (nextBtn) {
    nextBtn.addEventListener("click", async function () {
      const unit = await loadUnitData(currentUnitId);
      if (unit && unit.subunits && currentSubIndex < unit.subunits.length - 1) {
        showSubunit(currentSubIndex + 1);
      }
    });
  }

  if (ask360Btn) {
    ask360Btn.addEventListener("click", function () {
      const isHidden = ask360Box.hidden;
      ask360Box.hidden = !isHidden;
      ask360Btn.setAttribute("aria-expanded", isHidden ? "true" : "false");
      if (isHidden && ask360Input) ask360Input.focus();
    });
  }

  async function handleLearnLessonAsk() {
    if (!ask360Input || !ask360Response) return;
    const q = ask360Input.value.trim();
    if (!q) {
      ask360Response.innerHTML = `<p class="ask360-error">Please type your question about this lesson first.</p>`;
      return;
    }

    const unit = await loadUnitData(currentUnitId);
    const su = unit && unit.subunits ? unit.subunits[currentSubIndex] : null;
    if (!su) return;

    ask360Input.value = "";
    const existingStream = ask360Response.querySelector(".ai-chat-stream");
    if (existingStream) {
      const tempTurn = document.createElement("div");
      tempTurn.style.marginBottom = "10px";
      tempTurn.innerHTML = `<p style="color:#2563eb; font-size:0.9rem; font-weight:500; margin:6px 0;">Thinking...</p>`;
      existingStream.appendChild(tempTurn);
      existingStream.scrollTop = existingStream.scrollHeight;
    } else {
      ask360Response.innerHTML = `<div class="ask360-ai-card" style="padding:12px 16px;"><p style="color:#2563eb; font-weight:500; margin:0;">Thinking...</p></div>`;
    }

    if (typeof StocksGeminiAI !== "undefined") {
      const lessonContext = {
        id: su.id,
        title: (unit ? unit.title + " — " : "") + su.title,
        content: stripMarkdownForSpeech(su.mainContentMd || ""),
        takeaways: stripMarkdownForSpeech(su.learningObjectivesMd || "")
      };
      const result = await StocksGeminiAI.askGroundedContentQuestion(
        q,
        lessonContext,
        "learning module lesson"
      );
      if (result) {
        StocksGeminiAI.renderAiResponseCard(ask360Response, result, function (followUpQ) {
          ask360Input.value = followUpQ;
          handleLearnLessonAsk();
        });
        return;
      }
    }
  }

  if (ask360Send) {
    ask360Send.addEventListener("click", handleLearnLessonAsk);
  }

  if (ask360Input) {
    ask360Input.addEventListener("keypress", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        handleLearnLessonAsk();
      }
    });
  }

  window.addEventListener("popstate", function (e) {
    if (e.state) {
      if (e.state.view === "quiz") {
        showUnitQuiz(e.state.unitId);
      } else if (e.state.view === "subunit") {
        currentUnitId = e.state.unitId;
        showSubunit(e.state.index);
      } else if (e.state.view === "subunits") {
        showSubunits(e.state.unitId);
      } else {
        showUnits();
      }
    } else {
      showUnits();
    }
  });

  function isLearnAuthorized(user) {
    if (ENABLE_PUBLIC_LEARN) return true;
    const email = user && user.email ? String(user.email).trim().toLowerCase() : "";
    return email === ADMIN_LEARN_EMAIL;
  }

  function applyLearnAccessGate(user) {
    const allowed = isLearnAuthorized(user);
    if (adminGate) {
      adminGate.hidden = allowed;
      if (allowed) adminGate.setAttribute("hidden", "");
      else adminGate.removeAttribute("hidden");
    }
    if (allowed) {
      const noViewOpen =
        (!subunitsList || subunitsList.hidden) &&
        (!subunitDetail || subunitDetail.hidden) &&
        (!unitQuizView || unitQuizView.hidden);
      if (unitsList && noViewOpen) {
        unitsList.hidden = false;
        unitsList.removeAttribute("hidden");
      }
      renderUnitsList();
    } else {
      hideAllLearnViews();
    }
  }

  if (learnSignInBtn) {
    learnSignInBtn.addEventListener("click", () => {
      if (typeof StocksAuth !== "undefined" && typeof StocksAuth.showAuthModal === "function") {
        StocksAuth.showAuthModal("signin");
      }
    });
  }

  const curUser = typeof StocksAuth !== "undefined" && typeof StocksAuth.getCurrentUser === "function" ? StocksAuth.getCurrentUser() : null;
  applyLearnAccessGate(curUser);
  if (typeof StocksAuth !== "undefined" && typeof StocksAuth.onAuthStateChanged === "function") {
    StocksAuth.onAuthStateChanged((u) => applyLearnAccessGate(u));
  }
});
