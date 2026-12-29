// learn.js - Clean Unit/Sub-Unit/Quiz navigation + Cloudflare Llama Ask AI (Admin-gated until public launch)
document.addEventListener("DOMContentLoaded", function () {
  const ENABLE_PUBLIC_LEARN = false;
  const ADMIN_LEARN_EMAIL = "gowrishankar7778@gmail.com";
  const LEARN_AI_ENDPOINT = "https://stocks360-quotes.stocks360-app.workers.dev/api/learn-ask-ai";

  let courseIndex = null;
  const unitCache = new Map();
  let currentUnitId = null;
  let currentSubIndex = 0;
  let learnAiHistory = [];
  let activeReadAloudBtn = null;

  function stopAiReadAloud() {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch (_) {}
    }
    if (activeReadAloudBtn) {
      activeReadAloudBtn.textContent = "Read Aloud";
      activeReadAloudBtn.setAttribute("aria-pressed", "false");
      activeReadAloudBtn = null;
    }
  }

  function speakWithBrowserTts(text, btn) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      alert("Browser text-to-speech is not supported on this device.");
      return;
    }
    const wasSameActive = activeReadAloudBtn === btn;
    stopAiReadAloud();
    if (wasSameActive) return;

    const clean = stripMarkdownForSpeech(text);
    if (!clean) return;
    const utter = new SpeechSynthesisUtterance(clean);
    const voices = window.speechSynthesis.getVoices() || [];
    const enIn = voices.find((v) => /en[-_]?IN/i.test(v.lang)) || voices.find((v) => /^en/i.test(v.lang));
    if (enIn) utter.voice = enIn;
    utter.lang = (enIn && enIn.lang) || "en-IN";
    utter.rate = 1.0;

    activeReadAloudBtn = btn;
    btn.textContent = "Stop Reading";
    btn.setAttribute("aria-pressed", "true");
    utter.onend = () => {
      if (activeReadAloudBtn === btn) stopAiReadAloud();
    };
    utter.onerror = () => {
      if (activeReadAloudBtn === btn) stopAiReadAloud();
    };
    window.speechSynthesis.speak(utter);
  }

  const adminGate = document.getElementById("learn-admin-gate");
  const learnSignInBtn = document.getElementById("btn-learn-signin");
  const unitsList = document.getElementById("units-list");
  const subunitsList = document.getElementById("subunits-list");
  const unitTitle = document.getElementById("unit-title");
  const subunitsUl = document.getElementById("subunits-ul");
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
  const unitQuizScoreBanner = document.getElementById("unit-quiz-score-banner");
  const unitQuizForm = document.getElementById("unit-quiz-form");
  const quizBackToSubunits = document.getElementById("quiz-back-to-subunits");
  const quizBackToUnits = document.getElementById("quiz-back-to-units");

  const ask360Btn = document.getElementById("learn-ask360-btn");
  const ask360Box = document.getElementById("learn-ask360-box");
  const ask360Input = document.getElementById("learn-ask360-input");
  const ask360Send = document.getElementById("learn-ask360-send");
  const ask360Close = document.getElementById("learn-ask360-close");
  const ask360Response = document.getElementById("learn-ask360-response");
  const ask360Wrapper = document.querySelector(".learn-ask-wrapper");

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
  const speedBtn = document.getElementById("learn-audio-speed-btn");
  const speedListbox = document.getElementById("learn-audio-speed-listbox");

  function initSpeedComboBox() {
    if (!speedBtn || !speedListbox || !speedSelect) return;
    const options = Array.from(speedListbox.querySelectorAll('[role="option"]'));

    function openCombo(focusIdx) {
      speedListbox.hidden = false;
      speedListbox.removeAttribute("hidden");
      speedBtn.setAttribute("aria-expanded", "true");
      const curVal = speedSelect.value || "1";
      const targetIdx = typeof focusIdx === "number"
        ? focusIdx
        : Math.max(0, options.findIndex((o) => o.getAttribute("data-value") === curVal));
      if (options[targetIdx]) options[targetIdx].focus();
    }

    function collapseCombo(restoreFocus) {
      speedListbox.hidden = true;
      speedListbox.setAttribute("hidden", "");
      speedBtn.setAttribute("aria-expanded", "false");
      if (restoreFocus) speedBtn.focus();
    }

    function selectOption(optEl, restoreFocus) {
      if (!optEl) return;
      const val = optEl.getAttribute("data-value") || "1";
      const label = optEl.textContent.trim();
      speedSelect.value = val;
      speedBtn.textContent = label;
      options.forEach((o) => {
        const isSel = o === optEl;
        o.setAttribute("aria-selected", isSel ? "true" : "false");
        o.style.background = isSel ? "#eff6ff" : "#ffffff";
        o.style.fontWeight = isSel ? "600" : "400";
      });
      collapseCombo(restoreFocus);
      speedSelect.dispatchEvent(new Event("change", { bubbles: true }));
    }

    speedBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (speedListbox.hidden) openCombo();
      else collapseCombo(false);
    });

    speedBtn.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (speedListbox.hidden) openCombo();
        else collapseCombo(false);
      } else if ((e.key === "Escape" || e.key === "Esc") && !speedListbox.hidden) {
        e.preventDefault();
        collapseCombo(true);
      }
    });

    options.forEach((optEl, idx) => {
      optEl.addEventListener("click", (e) => {
        e.stopPropagation();
        selectOption(optEl, false);
        speedBtn.blur();
      });
      optEl.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown" || e.key === "Down") {
          e.preventDefault();
          options[(idx + 1) % options.length].focus();
        } else if (e.key === "ArrowUp" || e.key === "Up") {
          e.preventDefault();
          options[(idx - 1 + options.length) % options.length].focus();
        } else if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectOption(optEl, false);
          speedBtn.blur();
        } else if (e.key === "Escape" || e.key === "Esc") {
          e.preventDefault();
          collapseCombo(false);
          speedBtn.blur();
        } else if (e.key === "Tab") {
          collapseCombo(false);
        }
      });
    });

    document.addEventListener("click", (e) => {
      if (!speedListbox.hidden && !speedBtn.contains(e.target) && !speedListbox.contains(e.target)) {
        collapseCombo(false);
      }
    });
  }
  initSpeedComboBox();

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

      if (trimmed.startsWith(">")) {
        const quoteLines = [];
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
          i++;
        }
        out.push(`<blockquote style="margin:12px 0; padding:10px 14px; border-left:4px solid #2563eb; background:#f8fafc; color:#334155;">${formatInlineMd(quoteLines.join(" "))}</blockquote>`);
        continue;
      }

      if (/^[-*]\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^[-*]\s+/, ""));
          i++;
        }
        out.push(`<ul style="margin:8px 0 12px 20px;">${items.map((it) => `<li style="margin-bottom:6px;">${formatInlineMd(it)}</li>`).join("")}</ul>`);
        continue;
      }

      if (/^\d+\.\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
          i++;
        }
        out.push(`<ol style="margin:8px 0 12px 20px;">${items.map((it) => `<li style="margin-bottom:6px;">${formatInlineMd(it)}</li>`).join("")}</ol>`);
        continue;
      }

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
      .replace(/\r\n?/g, "\n")
      .replace(/^---+\s*$/gm, "")
      .replace(/^\|[\s:|-]+\|\s*$/gm, "")
      .replace(/^#{1,4}\s+/gm, "")
      .replace(/^\s*[-*]\s+/gm, "")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/(\d+)\s*[-–—]\s*(\d+)/g, "$1 to $2")
      .replace(/\s+[-–—]+\s+/g, ": ")
      .replace(/^\s*[-–—]+\s*/gm, "")
      .replace(/\|/g, ", ")
      .replace(/\n{2,}/g, "\n")
      .trim();
  }

  function parsePracticalScenarios(md) {
    if (!md) return [];
    const norm = String(md).replace(/\r\n?/g, "\n");
    const blocks = norm.split(/\n(?=(?:###\s*)?Scenario\s+\d+[:.\s])/i).filter((b) => b.trim());
    const out = [];
    for (const block of blocks) {
      const lines = block.split("\n");
      const titleMatch = lines[0].match(/^(?:###\s*)?(Scenario\s+\d+[:.\s].+)$/i);
      if (!titleMatch) continue;
      const title = titleMatch[1].trim();
      const rest = lines.slice(1).join("\n");
      const optStart = rest.search(/(?:^|\n)Option\s+A[:.)]/i);
      if (optStart < 0) continue;
      const preOpts = rest.slice(0, optStart).trim();
      const qLabelMatch = preOpts.match(/(?:^|\n)Question:\s*([\s\S]+)$/i);
      const scenarioBody = qLabelMatch ? preOpts.slice(0, qLabelMatch.index).trim() : preOpts;
      const question = qLabelMatch ? qLabelMatch[1].trim() : "";

      const optMatches = [...rest.matchAll(/(?:^|\n)Option\s+([A-D])[:.)]\s*([^\n]+)/gi)];
      const ansMatch = rest.match(/(?:^|\n)(?:Correct\s+)?Answer:\s*(?:Option\s*)?([A-D])\b/i);
      const expMatch = rest.match(/(?:^|\n)(?:Answer\s+)?Explanation:\s*([\s\S]*?)$/i);
      if (optMatches.length >= 2 && ansMatch) {
        out.push({
          title,
          scenarioBody,
          question,
          options: optMatches.map((m) => `Option ${m[1].toUpperCase()}: ${m[2].trim()}`),
          correctIndex: ansMatch[1].toUpperCase().charCodeAt(0) - 65,
          explanation: expMatch ? expMatch[1].trim() : ""
        });
      }
    }
    return out;
  }

  function bindPracticalQuizHandlers(suId, scenarios) {
    if (!scenarios || scenarios.length === 0) return;

    function evaluateScenario(idx) {
      const sc = scenarios[idx];
      const name = `prac-${suId}-${idx}`;
      const selected = subunitBody.querySelector(`input[name="${CSS.escape(name)}"]:checked`);
      const fb = document.getElementById(`prac-fb-${suId}-${idx}`);
      if (!fb) return;

      const chosenIdx = selected ? Number(selected.value) : -1;
      const isCorrect = chosenIdx === sc.correctIndex;
      fb.hidden = false;
      fb.style.background = isCorrect ? "#ecfdf5" : "#fef2f2";
      fb.style.border = isCorrect ? "1px solid #6ee7b7" : "1px solid #fca5a5";
      fb.style.color = isCorrect ? "#065f46" : "#991b1b";
      const correctLabel = sc.options[sc.correctIndex] || "";
      fb.innerHTML = `
        <strong>${isCorrect ? "Correct!" : (chosenIdx === -1 ? "Please select an option first." : "Incorrect.")}</strong>
        ${chosenIdx !== -1 && !isCorrect ? `<div><strong>Correct Answer:</strong> ${escapeHtml(correctLabel)}</div>` : ""}
        ${chosenIdx !== -1 && sc.explanation ? `<div style="margin-top:6px; color:#1e293b;"><strong>Explanation:</strong> ${escapeHtml(sc.explanation)}</div>` : ""}
      `;
    }

    scenarios.forEach((_, idx) => {
      const btn = document.getElementById(`prac-check-${suId}-${idx}`);
      if (btn) btn.addEventListener("click", () => evaluateScenario(idx));
    });

    const checkAllBtn = document.getElementById(`prac-check-all-${suId}`);
    if (checkAllBtn) {
      checkAllBtn.addEventListener("click", () => {
        scenarios.forEach((_, idx) => evaluateScenario(idx));
      });
    }
  }

  function setAskDrawerOpen(open) {
    if (!ask360Box || !ask360Btn) return;
    if (open) {
      ask360Box.hidden = false;
      ask360Box.removeAttribute("hidden");
      ask360Box.style.overflow = "hidden";
      ask360Box.style.maxHeight = "0px";
      ask360Box.classList.add("is-open");
      requestAnimationFrame(() => {
        ask360Box.style.maxHeight = ask360Box.scrollHeight + "px";
      });
      setTimeout(() => {
        if (ask360Box.classList.contains("is-open")) {
          ask360Box.style.maxHeight = "none";
          ask360Box.style.overflow = "visible";
        }
      }, 300);
      ask360Btn.setAttribute("aria-expanded", "true");
      if (ask360Input) ask360Input.focus();
    } else {
      if (!ask360Box.classList.contains("is-open") && ask360Box.hidden) return;
      ask360Box.style.overflow = "hidden";
      ask360Box.style.maxHeight = ask360Box.scrollHeight + "px";
      requestAnimationFrame(() => {
        ask360Box.classList.remove("is-open");
        ask360Box.style.maxHeight = "0px";
      });
      ask360Btn.setAttribute("aria-expanded", "false");
      setTimeout(() => {
        if (!ask360Box.classList.contains("is-open")) {
          ask360Box.hidden = true;
          ask360Box.setAttribute("hidden", "");
          ask360Box.style.maxHeight = "";
        }
      }, 300);
    }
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
    const ul = document.getElementById("units-ul");
    if (!ul) return;

    ul.innerHTML = `<li style="padding:14px; color:#64748b;">Loading units...</li>`;
    try {
      const idxData = await loadCourseIndex();
      const units = idxData.units || [];
      ul.innerHTML = "";

      if (units.length === 0) {
        ul.innerHTML = `<li style="padding:14px; color:#64748b;">No units published yet.</li>`;
        return;
      }

      units.forEach((u) => {
        const li = document.createElement("li");
        li.className = "learn-clean-list-item";
        li.innerHTML = `<a href="#unit-${u.id}" data-unit-id="${u.id}">${escapeHtml(u.title)}</a>`;
        li.querySelector("a").addEventListener("click", function (e) {
          e.preventDefault();
          const id = Number(this.getAttribute("data-unit-id"));
          history.pushState({ view: "subunits", unitId: id }, "", "#unit-" + id);
          showSubunits(id);
        });
        ul.appendChild(li);
      });
    } catch (err) {
      ul.innerHTML = `<li style="padding:14px; color:#b91c1c;">Could not load units. Please refresh.</li>`;
    }
  }

  function showUnits() {
    stopAiReadAloud();
    if (typeof StocksAudioEngine !== "undefined") {
      StocksAudioEngine.stopActivePlayer();
    }
    hideAllLearnViews();
    if (unitsList) unitsList.hidden = false;
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function showSubunits(unitId) {
    stopAiReadAloud();
    if (typeof StocksAudioEngine !== "undefined") {
      StocksAudioEngine.stopActivePlayer();
    }
    currentUnitId = Number(unitId);
    hideAllLearnViews();
    if (subunitsList) subunitsList.hidden = false;
    subunitsUl.innerHTML = `<li style="padding:14px; color:#64748b;">Loading sub-units...</li>`;

    try {
      const unit = await loadUnitData(currentUnitId);
      unitTitle.textContent = unit.title;
      subunitsUl.innerHTML = "";

      const lessons = unit.subunits || [];
      if (lessons.length === 0) {
        subunitsUl.innerHTML = `<li style="padding:14px; color:#64748b;">No sub-units added to this unit yet.</li>`;
      } else {
        lessons.forEach(function (su, index) {
          const li = document.createElement("li");
          li.className = "learn-clean-list-item";
          li.innerHTML = `<a href="#su-${escapeHtml(su.id)}">${escapeHtml(su.id)}: ${escapeHtml(su.title)}</a>`;
          li.querySelector("a").addEventListener("click", function (ev) {
            ev.preventDefault();
            history.pushState({ view: "subunit", unitId: currentUnitId, index: index }, "", "#su-" + su.id);
            showSubunit(index);
          });
          subunitsUl.appendChild(li);
        });
      }

      const quizList = Array.isArray(unit.comprehensiveQuiz) ? unit.comprehensiveQuiz : [];
      const quizLi = document.createElement("li");
      quizLi.className = "learn-clean-list-item is-quiz";
      if (quizList.length > 0) {
        quizLi.innerHTML = `<a href="#unit-${unit.id}-quiz">Unit ${unit.id} Comprehensive Quiz (${quizList.length} Questions)</a>`;
        quizLi.querySelector("a").addEventListener("click", function (ev) {
          ev.preventDefault();
          history.pushState({ view: "quiz", unitId: currentUnitId }, "", "#unit-" + currentUnitId + "-quiz");
          showUnitQuiz(currentUnitId);
        });
      } else {
        quizLi.innerHTML = `<span style="display:block; padding:14px 18px; border:1px dashed #cbd5e1; border-radius:10px; color:#64748b;">Unit ${unit.id} Comprehensive Quiz (Coming Soon)</span>`;
      }
      subunitsUl.appendChild(quizLi);

      window.scrollTo({ top: 0, behavior: "smooth" });
      if (unitTitle) unitTitle.focus();
    } catch (err) {
      subunitsUl.innerHTML = `<li style="padding:14px; color:#b91c1c;">Failed to load unit sub-units.</li>`;
    }
  }

  async function showSubunit(index) {
    stopAiReadAloud();
    const unit = await loadUnitData(currentUnitId);
    if (!unit || !unit.subunits || !unit.subunits[index]) return;

    currentSubIndex = index;
    const su = unit.subunits[index];
    learnAiHistory = [];

    subunitTitle.textContent = `${su.id}: ${su.title}`;

    // Reset smooth collapsible Ask AI drawer
    if (ask360Box) {
      ask360Box.classList.remove("is-open");
      ask360Box.hidden = true;
      ask360Box.setAttribute("hidden", "");
      if (ask360Btn) ask360Btn.setAttribute("aria-expanded", "false");
      if (ask360Input) ask360Input.value = "";
      if (ask360Response) ask360Response.innerHTML = "";
    }

    const sectionsHtml = [];
    if (su.learningObjectivesMd) {
      sectionsHtml.push(`
        <div style="margin-bottom:20px; padding:16px; background:#eff6ff; border:1px solid #bfdbfe; border-radius:10px;">
          <h2 style="margin:0 0 8px 0; font-size:1.1rem; color:#1e3a8a;">Learning Objectives</h2>
          ${renderMarkdown(su.learningObjectivesMd)}
        </div>
      `);
    }
    if (su.mainContentMd) {
      sectionsHtml.push(`
        <div style="margin-bottom:24px;">
          ${renderMarkdown(su.mainContentMd)}
        </div>
      `);
    }
    if (su.vocabularyMd) {
      sectionsHtml.push(`
        <div style="margin-bottom:24px; padding:16px; background:#f8fafc; border:1px solid #cbd5e1; border-radius:10px;">
          <h2 style="margin:0 0 10px 0; font-size:1.1rem; color:#0f172a;">Key Vocabulary</h2>
          ${renderMarkdown(su.vocabularyMd)}
        </div>
      `);
    }
    let parsedScenarios = [];
    if (su.practicalQuestionsMd) {
      parsedScenarios = parsePracticalScenarios(su.practicalQuestionsMd);
      if (parsedScenarios.length > 0) {
        const scenarioCards = parsedScenarios.map((sc, idx) => {
          const optsHtml = sc.options.map((opt, optIdx) => `
            <label style="display:block; padding:8px 10px; margin:6px 0; border:1px solid #e2e8f0; border-radius:8px; cursor:pointer; background:#ffffff;">
              <input type="radio" name="prac-${escapeHtml(su.id)}-${idx}" value="${optIdx}" style="margin-right:8px;">
              <span>${escapeHtml(opt)}</span>
            </label>
          `).join("");
          return `
            <fieldset style="margin:14px 0; padding:14px; border:1px solid #fde68a; border-radius:10px; background:#ffffff;">
              <legend style="font-weight:700; color:#854d0e; padding:0 6px;">${escapeHtml(sc.title)}</legend>
              ${sc.scenarioBody ? `<p style="margin:8px 0; line-height:1.6; color:#0f172a;">${escapeHtml(sc.scenarioBody)}</p>` : ""}
              ${sc.question ? `<p style="margin:8px 0 10px 0; font-weight:600; color:#0f172a;">${escapeHtml(sc.question)}</p>` : ""}
              <div>${optsHtml}</div>
              <button type="button" id="prac-check-${escapeHtml(su.id)}-${idx}" class="btn-secondary" style="margin-top:8px;">Check Answer</button>
              <div id="prac-fb-${escapeHtml(su.id)}-${idx}" aria-live="polite" hidden style="margin-top:10px; padding:10px 12px; border-radius:8px; font-size:0.95rem;"></div>
            </fieldset>
          `;
        }).join("\n");
        sectionsHtml.push(`
          <div style="margin-bottom:24px; padding:16px; background:#fefce8; border:1px solid #fde68a; border-radius:10px;">
            <h2 style="margin:0 0 10px 0; font-size:1.1rem; color:#854d0e;">Practical Questions</h2>
            ${scenarioCards}
            <button type="button" id="prac-check-all-${escapeHtml(su.id)}" class="btn-primary" style="margin-top:8px;">Check All ${parsedScenarios.length} Answers</button>
          </div>
        `);
      } else {
        sectionsHtml.push(`
          <div style="margin-bottom:24px; padding:16px; background:#fefce8; border:1px solid #fde68a; border-radius:10px;">
            <h2 style="margin:0 0 10px 0; font-size:1.1rem; color:#854d0e;">Practical Questions</h2>
            ${renderMarkdown(su.practicalQuestionsMd)}
          </div>
        `);
      }
    }
    subunitBody.innerHTML = sectionsHtml.join("\n");
    bindPracticalQuizHandlers(su.id, parsedScenarios);

    const quizList = Array.isArray(unit.comprehensiveQuiz) ? unit.comprehensiveQuiz : [];
    const isLastLesson = index === unit.subunits.length - 1;
    if (isLastLesson && quizList.length > 0 && subunitTakeaways) {
      subunitTakeaways.innerHTML = `
        <a href="#unit-${unit.id}-quiz" id="lesson-end-start-quiz-link" class="btn-primary" style="display:inline-block; text-decoration:none;">
          Take Unit ${unit.id} Comprehensive Quiz (${quizList.length} Questions)
        </a>
      `;
      subunitTakeaways.hidden = false;
      const quizLink = document.getElementById("lesson-end-start-quiz-link");
      if (quizLink) {
        quizLink.addEventListener("click", (ev) => {
          ev.preventDefault();
          history.pushState({ view: "quiz", unitId: currentUnitId }, "", "#unit-" + currentUnitId + "-quiz");
          showUnitQuiz(currentUnitId);
        });
      }
    } else if (subunitTakeaways) {
      subunitTakeaways.hidden = true;
    }

    if (prevBtn) prevBtn.disabled = index === 0;
    if (nextBtn) nextBtn.disabled = index === unit.subunits.length - 1;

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
          audioUrl: su.audioUrl || "",
          skipFirestoreBackfill: true,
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
    if (unitQuizScoreBanner) {
      unitQuizScoreBanner.hidden = true;
      unitQuizScoreBanner.innerHTML = "";
    }

    if (unitQuizForm) {
      if (questions.length === 0) {
        unitQuizForm.innerHTML = `<p style="color:#64748b;">No comprehensive quiz questions available for this unit yet.</p>`;
      } else {
        let qIndex = 0;
        const answers = new Array(questions.length).fill(-1);
        const marked = new Set();

        function renderQuizResults() {
          let score = 0;
          let unanswered = 0;

          const reviewCards = questions.map((q, idx) => {
            const chosenIdx = answers[idx];
            if (chosenIdx === -1) unanswered++;
            const isCorrect = chosenIdx === q.correctIndex;
            if (isCorrect) score++;
            const correctLabel = q.options[q.correctIndex] || "";
            const chosenLabel = chosenIdx >= 0 ? (q.options[chosenIdx] || "") : "Not Answered";
            const bg = isCorrect ? "#ecfdf5" : "#fef2f2";
            const border = isCorrect ? "#6ee7b7" : "#fca5a5";
            const statusColor = isCorrect ? "#065f46" : "#991b1b";

            return `
              <div style="margin-bottom:16px; padding:14px; border:1px solid ${border}; border-radius:10px; background:${bg};">
                <h2 style="margin:0 0 6px 0; font-size:1.05rem; color:${statusColor};">
                  Question ${idx + 1} of ${questions.length} — ${isCorrect ? "Correct" : (chosenIdx === -1 ? "Not Answered" : "Incorrect")}
                </h2>
                <p style="margin:0 0 8px 0; color:#0f172a; line-height:1.55;">${escapeHtml(q.question)}</p>
                <div style="font-size:0.95rem; color:#1e293b;"><strong>Your Answer:</strong> ${escapeHtml(chosenLabel)}</div>
                ${!isCorrect ? `<div style="font-size:0.95rem; color:#065f46; margin-top:4px;"><strong>Correct Answer:</strong> ${escapeHtml(correctLabel)}</div>` : ""}
                <div style="margin-top:8px; font-size:0.95rem; color:#1e293b;"><strong>Explanation:</strong> ${escapeHtml(q.explanation)}</div>
              </div>
            `;
          });

          const pct = Math.round((score / questions.length) * 100);
          if (unitQuizScoreBanner) {
            unitQuizScoreBanner.hidden = false;
            unitQuizScoreBanner.style.background = pct >= 70 ? "#ecfdf5" : "#fffbeb";
            unitQuizScoreBanner.style.borderColor = pct >= 70 ? "#6ee7b7" : "#fcd34d";
            unitQuizScoreBanner.setAttribute("tabindex", "-1");
            unitQuizScoreBanner.innerHTML = `
              <h2 style="margin:0 0 6px 0; font-size:1.2rem; color:#0f172a;">
                Your Score: ${score} / ${questions.length} (${pct}%)
              </h2>
              <p style="margin:0; color:#334155;">
                ${unanswered > 0 ? `${unanswered} question(s) left unanswered. ` : ""}Review each question's explanation below.
              </p>
            `;
          }

          unitQuizForm.innerHTML = `
            <div style="margin-bottom:16px;">
              <button type="button" id="btn-retake-unit-quiz" class="btn-primary">Retake Quiz</button>
            </div>
            ${reviewCards.join("\n")}
          `;
          const retakeBtn = document.getElementById("btn-retake-unit-quiz");
          if (retakeBtn) retakeBtn.onclick = () => showUnitQuiz(currentUnitId);
          window.scrollTo({ top: 0, behavior: "smooth" });
          if (unitQuizScoreBanner) unitQuizScoreBanner.focus();
        }

        function renderActiveQuestion(focusLegend) {
          const q = questions[qIndex];
          const isMarked = marked.has(qIndex);
          const isLast = qIndex === questions.length - 1;
          const optsHtml = q.options.map((opt, optIdx) => `
            <label style="display:block; padding:10px 12px; margin:6px 0; border:1px solid #cbd5e1; border-radius:8px; cursor:pointer; background:#ffffff;">
              <input type="radio" name="active-quiz-opt" value="${optIdx}" ${answers[qIndex] === optIdx ? "checked" : ""} style="margin-right:8px;">
              <span>${escapeHtml(opt)}</span>
            </label>
          `).join("");

          const sortedMarked = Array.from(marked).sort((a, b) => a - b);
          const markedHtml = sortedMarked.length > 0 ? `
            <div id="quiz-marked-panel" aria-live="polite" style="margin-top:20px; padding:14px; border:1px solid #fcd34d; border-radius:10px; background:#fffbeb;">
              <h2 style="margin:0 0 8px 0; font-size:1.05rem; color:#92400e;">Marked Questions for Review (${sortedMarked.length})</h2>
              <div style="display:flex; flex-wrap:wrap; gap:8px;">
                ${sortedMarked.map((mIdx) => `
                  <button type="button" class="btn-secondary quiz-jump-marked" data-qidx="${mIdx}">
                    Question ${mIdx + 1}${answers[mIdx] === -1 ? " (Unanswered)" : ""}
                  </button>
                `).join("")}
              </div>
            </div>
          ` : `<div id="quiz-marked-panel" aria-live="polite" hidden></div>`;

          unitQuizForm.innerHTML = `
            <fieldset style="margin-bottom:16px; padding:16px; border:1px solid #cbd5e1; border-radius:10px; background:#f8fafc;">
              <legend id="active-quiz-legend" tabindex="-1" style="font-weight:700; color:#0f172a; padding:0 6px;">
                Question ${qIndex + 1} of ${questions.length}${isMarked ? " — Marked for Review" : ""}
              </legend>
              <p style="margin:8px 0 12px 0; line-height:1.6; color:#0f172a;">${escapeHtml(q.question)}</p>
              <div class="quiz-options-group">${optsHtml}</div>
            </fieldset>

            <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center;">
              <button type="button" id="btn-quiz-prev" class="btn-secondary" ${qIndex === 0 ? "disabled" : ""}>Previous Question</button>
              <button type="button" id="btn-quiz-mark" class="btn-secondary" aria-pressed="${isMarked ? "true" : "false"}">
                ${isMarked ? "Unmark Question" : "Mark Question"}
              </button>
              ${!isLast
                ? `<button type="button" id="btn-quiz-next" class="btn-primary">Next Question</button>`
                : `<button type="submit" id="btn-submit-unit-quiz" class="btn-primary">Submit</button>`
              }
            </div>
            <div id="quiz-submit-confirm" hidden tabindex="-1" style="margin-top:16px; padding:14px; border:1px solid #f59e0b; border-radius:10px; background:#fffbeb;"></div>
            ${markedHtml}
          `;

          unitQuizForm.querySelectorAll('input[name="active-quiz-opt"]').forEach((radio) => {
            radio.addEventListener("change", () => {
              answers[qIndex] = Number(radio.value);
            });
          });

          const prevQBtn = document.getElementById("btn-quiz-prev");
          const markQBtn = document.getElementById("btn-quiz-mark");
          const nextQBtn = document.getElementById("btn-quiz-next");

          if (prevQBtn) {
            prevQBtn.addEventListener("click", () => {
              if (qIndex > 0) {
                qIndex--;
                renderActiveQuestion(true);
              }
            });
          }
          if (markQBtn) {
            markQBtn.addEventListener("click", () => {
              if (marked.has(qIndex)) marked.delete(qIndex);
              else marked.add(qIndex);
              renderActiveQuestion(false);
              const refreshedMarkBtn = document.getElementById("btn-quiz-mark");
              if (refreshedMarkBtn) refreshedMarkBtn.focus();
            });
          }
          if (nextQBtn) {
            nextQBtn.addEventListener("click", () => {
              if (qIndex < questions.length - 1) {
                qIndex++;
                renderActiveQuestion(true);
              }
            });
          }

          unitQuizForm.querySelectorAll(".quiz-jump-marked").forEach((jumpBtn) => {
            jumpBtn.addEventListener("click", () => {
              qIndex = Number(jumpBtn.getAttribute("data-qidx"));
              renderActiveQuestion(true);
            });
          });

          unitQuizForm.onsubmit = (ev) => {
            ev.preventDefault();
            const unansweredIdxs = answers
              .map((a, idx) => (a === -1 ? idx : -1))
              .filter((idx) => idx !== -1);
            if (marked.size > 0 || unansweredIdxs.length > 0) {
              const confirmBox = document.getElementById("quiz-submit-confirm");
              if (confirmBox) {
                const summaryParts = [];
                if (marked.size > 0) summaryParts.push(`${marked.size} marked question(s)`);
                if (unansweredIdxs.length > 0) summaryParts.push(`${unansweredIdxs.length} unanswered question(s)`);
                const jumpBtns = Array.from(new Set([...sortedMarked, ...unansweredIdxs]))
                  .sort((a, b) => a - b)
                  .map((idx) => {
                    const tags = [];
                    if (marked.has(idx)) tags.push("Marked");
                    if (answers[idx] === -1) tags.push("Unanswered");
                    return `<button type="button" class="btn-secondary quiz-confirm-jump" data-qidx="${idx}">Review Question ${idx + 1} (${tags.join(", ")})</button>`;
                  }).join(" ");

                confirmBox.hidden = false;
                confirmBox.innerHTML = `
                  <h2 style="margin:0 0 8px 0; font-size:1.05rem; color:#92400e;">
                    Review Before Submitting
                  </h2>
                  <p style="margin:0 0 10px 0; color:#1e293b;">
                    You still have ${summaryParts.join(" and ")}. Jump to any question below or confirm submission.
                  </p>
                  <div style="display:flex; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
                    ${jumpBtns}
                  </div>
                  <div style="display:flex; flex-wrap:wrap; gap:10px;">
                    <button type="button" id="btn-quiz-confirm-submit" class="btn-primary">Confirm and Submit</button>
                    <button type="button" id="btn-quiz-cancel-submit" class="btn-secondary">Cancel</button>
                  </div>
                `;
                confirmBox.querySelectorAll(".quiz-confirm-jump").forEach((jb) => {
                  jb.addEventListener("click", () => {
                    qIndex = Number(jb.getAttribute("data-qidx"));
                    renderActiveQuestion(true);
                  });
                });
                const confirmBtn = document.getElementById("btn-quiz-confirm-submit");
                const cancelBtn = document.getElementById("btn-quiz-cancel-submit");
                if (confirmBtn) confirmBtn.addEventListener("click", () => renderQuizResults());
                if (cancelBtn) {
                  cancelBtn.addEventListener("click", () => {
                    confirmBox.hidden = true;
                    const subBtn = document.getElementById("btn-submit-unit-quiz");
                    if (subBtn) subBtn.focus();
                  });
                }
                confirmBox.focus();
                return;
              }
            }
            renderQuizResults();
          };

          if (focusLegend) {
            window.scrollTo({ top: 0, behavior: "smooth" });
            const legend = document.getElementById("active-quiz-legend");
            if (legend) legend.focus();
          }
        }

        renderActiveQuestion(false);
      }
    }

    window.scrollTo({ top: 0, behavior: "smooth" });
    if (unitQuizHeading) unitQuizHeading.focus();
  }

  if (backToUnits) {
    backToUnits.addEventListener("click", function (e) {
      e.preventDefault();
      history.pushState({ view: "units" }, "", "learn-stock-market.html");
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
      history.pushState({ view: "units" }, "", "learn-stock-market.html");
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
      history.pushState({ view: "units" }, "", "learn-stock-market.html");
      showUnits();
    });
  }

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" || e.key === "Esc") {
      if (speedListbox && !speedListbox.hidden) {
        speedListbox.hidden = true;
        speedListbox.setAttribute("hidden", "");
        if (speedBtn) {
          speedBtn.setAttribute("aria-expanded", "false");
          speedBtn.focus();
        }
        return;
      }
      if (ask360Box && ask360Box.classList.contains("is-open")) {
        setAskDrawerOpen(false);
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
        history.pushState({ view: "units" }, "", "learn-stock-market.html");
        showUnits();
        return;
      }
    }
  });

  if (prevBtn) {
    prevBtn.addEventListener("click", function () {
      if (currentSubIndex > 0) {
        const prevSu = unitCache.get(currentUnitId)?.subunits?.[currentSubIndex - 1];
        if (prevSu) {
          history.pushState({ view: "subunit", unitId: currentUnitId, index: currentSubIndex - 1 }, "", "#su-" + prevSu.id);
        }
        showSubunit(currentSubIndex - 1);
      }
    });
  }

  if (nextBtn) {
    nextBtn.addEventListener("click", async function () {
      const unit = await loadUnitData(currentUnitId);
      if (unit && unit.subunits && currentSubIndex < unit.subunits.length - 1) {
        const nextSu = unit.subunits[currentSubIndex + 1];
        if (nextSu) {
          history.pushState({ view: "subunit", unitId: currentUnitId, index: currentSubIndex + 1 }, "", "#su-" + nextSu.id);
        }
        showSubunit(currentSubIndex + 1);
      }
    });
  }

  if (ask360Btn) {
    ask360Btn.addEventListener("click", function () {
      const isOpen = ask360Box && ask360Box.classList.contains("is-open");
      setAskDrawerOpen(!isOpen);
    });
  }

  if (ask360Close) {
    ask360Close.addEventListener("click", function () {
      setAskDrawerOpen(false);
      if (ask360Btn) ask360Btn.focus();
    });
  }

  if (listenArticleBtn) {
    listenArticleBtn.addEventListener("click", function () {
      if (ask360Box && ask360Box.classList.contains("is-open")) {
        setAskDrawerOpen(false);
      }
    });
  }

  if (ask360Wrapper) {
    ask360Wrapper.addEventListener("focusout", function () {
      setTimeout(() => {
        if (
          ask360Box &&
          ask360Box.classList.contains("is-open") &&
          document.activeElement &&
          document.activeElement !== document.body &&
          !ask360Wrapper.contains(document.activeElement)
        ) {
          setAskDrawerOpen(false);
        }
      }, 120);
    });
  }

  async function handleLearnLessonAsk() {
    if (!ask360Input || !ask360Response) return;
    const q = ask360Input.value.trim();
    if (!q) {
      ask360Response.innerHTML = `<p class="ask360-error">Please type your question about this sub-unit first.</p>`;
      return;
    }

    const unit = await loadUnitData(currentUnitId);
    const su = unit && unit.subunits ? unit.subunits[currentSubIndex] : null;
    if (!su) return;

    ask360Input.value = "";
    const statusEl = document.createElement("p");
    statusEl.style.cssText = "color:#2563eb; font-size:0.9rem; font-weight:600; margin:6px 0;";
    statusEl.textContent = "Thinking with Stocks 360 AI (Llama)...";
    ask360Response.appendChild(statusEl);

    try {
      const lessonContext = [
        su.learningObjectivesMd,
        su.mainContentMd,
        su.vocabularyMd
      ].filter(Boolean).join("\n\n");

      const res = await fetch(LEARN_AI_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: q,
          title: `${su.id}: ${su.title}`,
          content: stripMarkdownForSpeech(lessonContext),
          history: learnAiHistory
        })
      });
      const data = await res.json();
      statusEl.remove();

      if (!res.ok || !data || !data.ok || !data.answer) {
        const errP = document.createElement("p");
        errP.style.cssText = "color:#b91c1c; margin:6px 0;";
        errP.textContent = (data && data.error) || "Could not reach Stocks 360 AI right now.";
        ask360Response.appendChild(errP);
        return;
      }

      learnAiHistory.push({ role: "user", content: q }, { role: "assistant", content: data.answer });
      if (learnAiHistory.length > 8) learnAiHistory = learnAiHistory.slice(-8);

      const turnDiv = document.createElement("div");
      turnDiv.className = "learn-ai-turn";
      turnDiv.style.cssText = "margin:12px 0; padding:14px; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px;";
      turnDiv.innerHTML = `
        <h1 class="learn-ai-q-heading" tabindex="-1" style="margin:0 0 8px 0; font-size:1.2rem; color:#0f172a;">${escapeHtml(q)}</h1>
        <button type="button" class="btn-secondary learn-ai-copy-q" style="margin-bottom:12px;">Copy Question</button>
        <h2 class="learn-ai-a-heading" style="margin:0 0 8px 0; font-size:1.05rem; color:#1e3a8a;">Stocks 360 AI said</h2>
        <div class="learn-ai-a-body">${renderMarkdown(data.answer)}</div>
        <div class="learn-ai-a-actions" style="display:flex; flex-wrap:wrap; gap:8px; margin-top:12px;">
          <button type="button" class="btn-secondary learn-ai-copy-a">Copy Response</button>
          <button type="button" class="btn-secondary learn-ai-like" aria-pressed="false">Like Response</button>
          <button type="button" class="btn-secondary learn-ai-dislike" aria-pressed="false">Dislike Response</button>
          <button type="button" class="btn-secondary learn-ai-read" aria-pressed="false">Read Aloud</button>
        </div>
      `;

      const copyQBtn = turnDiv.querySelector(".learn-ai-copy-q");
      const copyABtn = turnDiv.querySelector(".learn-ai-copy-a");
      const likeBtn = turnDiv.querySelector(".learn-ai-like");
      const dislikeBtn = turnDiv.querySelector(".learn-ai-dislike");
      const readBtn = turnDiv.querySelector(".learn-ai-read");

      if (copyQBtn) {
        copyQBtn.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(q);
            copyQBtn.textContent = "Copied Question!";
            setTimeout(() => { copyQBtn.textContent = "Copy Question"; }, 1800);
          } catch (_) {}
        });
      }
      if (copyABtn) {
        copyABtn.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(stripMarkdownForSpeech(data.answer));
            copyABtn.textContent = "Copied Response!";
            setTimeout(() => { copyABtn.textContent = "Copy Response"; }, 1800);
          } catch (_) {}
        });
      }
      if (likeBtn && dislikeBtn) {
        likeBtn.addEventListener("click", () => {
          const next = likeBtn.getAttribute("aria-pressed") !== "true";
          likeBtn.setAttribute("aria-pressed", next ? "true" : "false");
          likeBtn.textContent = next ? "Liked Response" : "Like Response";
          if (next) {
            dislikeBtn.setAttribute("aria-pressed", "false");
            dislikeBtn.textContent = "Dislike Response";
          }
        });
        dislikeBtn.addEventListener("click", () => {
          const next = dislikeBtn.getAttribute("aria-pressed") !== "true";
          dislikeBtn.setAttribute("aria-pressed", next ? "true" : "false");
          dislikeBtn.textContent = next ? "Disliked Response" : "Dislike Response";
          if (next) {
            likeBtn.setAttribute("aria-pressed", "false");
            likeBtn.textContent = "Like Response";
          }
        });
      }
      if (readBtn) {
        readBtn.addEventListener("click", () => speakWithBrowserTts(data.answer, readBtn));
      }

      ask360Response.appendChild(turnDiv);
      const qHeading = turnDiv.querySelector(".learn-ai-q-heading");
      if (qHeading) qHeading.focus();
    } catch (err) {
      statusEl.remove();
      const errP = document.createElement("p");
      errP.style.cssText = "color:#b91c1c; margin:6px 0;";
      errP.textContent = "Network error while contacting Stocks 360 AI.";
      ask360Response.appendChild(errP);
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

  async function routeFromHash() {
    const hash = window.location.hash || "";
    const quizMatch = hash.match(/^#unit-(\d+)-quiz$/);
    if (quizMatch) {
      await showUnitQuiz(Number(quizMatch[1]));
      return true;
    }
    const suMatch = hash.match(/^#su-(\d+)\.(\d+)$/);
    if (suMatch) {
      const unitId = Number(suMatch[1]);
      const suId = `${suMatch[1]}.${suMatch[2]}`;
      currentUnitId = unitId;
      const unit = await loadUnitData(unitId);
      const idx = (unit.subunits || []).findIndex((s) => s.id === suId);
      if (idx >= 0) {
        await showSubunit(idx);
        return true;
      }
    }
    const unitMatch = hash.match(/^#unit-(\d+)$/);
    if (unitMatch) {
      await showSubunits(Number(unitMatch[1]));
      return true;
    }
    return false;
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
      routeFromHash().then((handled) => {
        if (!handled) showUnits();
      });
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
      renderUnitsList();
      routeFromHash().then((handled) => {
        if (!handled) {
          const noViewOpen =
            (!subunitsList || subunitsList.hidden) &&
            (!subunitDetail || subunitDetail.hidden) &&
            (!unitQuizView || unitQuizView.hidden);
          if (unitsList && noViewOpen) {
            unitsList.hidden = false;
            unitsList.removeAttribute("hidden");
          }
        }
      });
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
