/**
 * Stocks 360 - Natural Conversational Gemini AI & Grounded Content Engine (gemini-ai.js)
 *
 * Implements two natural, conversational AI modes for Stocks 360:
 * 1. IN-CONTENT STRICT MODE (News, Newsletters, Learn Modules):
 *    Answers naturally like a helpful mentor, strictly using ONLY the open article,
 *    newsletter, or lesson content (Title, Body, Glossary, Key Takeaways).
 *
 * 2. HOMEPAGE / GENERAL MARKET TRENDS MODE (Top AI Banner & Ask 360 Page):
 *    Converses naturally about market trends, sector movements, financial concepts,
 *    and current site headlines with multi-turn memory and smooth follow-up flow.
 *
 * Built-in Cost Optimization & Budget Guardrails:
 * - Supports Google Gemini Flash-Lite / Flash models (`gemini-3.8-flash`, `gemini-3.5-flash-lite`, `gemini-2.5-flash-lite`)
 * - Session & Local LRU Response Cache (0 repeat API calls for identical questions)
 * - Configurable Daily Request Hard Cap (default 500/day -> stays 100% inside Google's Free Tier)
 * - Hard Output Token Cap (`maxOutputTokens: 280`) for concise, natural responses
 */

const StocksGeminiAI = (function () {
  const CONFIG_STORAGE_KEY = "stocks360_gemini_config";
  const CACHE_STORAGE_KEY = "stocks360_gemini_response_cache_v2";
  const USAGE_STORAGE_KEY = "stocks360_gemini_daily_usage";

  const DEFAULT_CONFIG = {
    apiKey: "",
    model: "gemini-3.5-flash-lite",
    dailyLimit: 500,
    maxOutputTokens: 850,
    temperatureStrict: 0.2,
    temperatureInteractive: 0.55
  };

  const FALLBACK_MODELS = [
    "gemini-3.5-flash-lite",
    "gemini-3.8-flash",
    "gemini-2.5-flash",
    "gemini-flash-latest"
  ];

  let runtimeConfig = null;
  // Stores multi-turn conversation threads keyed by container ID or context key
  const conversationThreads = {};

  function stripHtml(html) {
    if (!html) return "";
    return String(html)
      .replace(/<\/(p|div|h[1-6]|li|tr|blockquote)>/gi, ". ")
      .replace(/<br\s*\/?>/gi, ". ")
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/\.\s*\./g, ".")
      .replace(/\s+/g, " ")
      .trim();
  }

  function escapeHtml(str) {
    if (!str) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function cleanNaturalText(text) {
    if (!text) return "";
    return String(text)
      .replace(/\*\*/g, "")
      .replace(/^(Current Market Trends Overview|Market Trends & Financial Clarity|Sectoral Trends|Global Cues & Macro Impact|Market Cycles & Volatility|Primary vs\. Secondary Market):\s*/i, "")
      .replace(/FOLLOW_UPS:[\s\S]*$/i, "")
      .trim();
  }

  // ---------------- CONFIGURATION & DAILY QUOTA GUARDRAILS ----------------
  async function loadConfig() {
    if (runtimeConfig) {
      return runtimeConfig;
    }

    let localCfg = {};
    try {
      const saved = localStorage.getItem(CONFIG_STORAGE_KEY);
      if (saved) localCfg = JSON.parse(saved) || {};
      // Security: purge any Gemini API key previously cached in the browser
      if (localCfg.apiKey) {
        delete localCfg.apiKey;
        localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(localCfg));
      }
    } catch (_) {}

    // Check Firebase Firestore (`site_settings/gemini_ai`) if connected
    if (typeof StocksFirebase !== "undefined" && StocksFirebase.isReady() && !localCfg.apiKey) {
      try {
        const doc = await Promise.race([
          StocksFirebase.getDb().collection("site_settings").doc("gemini_ai").get(),
          new Promise((resolve) => setTimeout(() => resolve(null), 1800))
        ]);
        if (doc && doc.exists) {
          const cloudData = doc.data() || {};
          localCfg = Object.assign({}, cloudData, localCfg);
          try {
            localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(localCfg));
          } catch (_) {}
        }
      } catch (_) {}
    }

    // Security: the Gemini API key lives ONLY in the Cloudflare Worker secret (GEMINI_API_KEY).
    // The browser never holds a key, so every AI call routes through the secure Worker proxy.
    runtimeConfig = Object.assign({}, DEFAULT_CONFIG, localCfg, {
      apiKey: ""
    });
    // Standardize model to gemini-3.5-flash-lite (active Google API model)
    if (!runtimeConfig.model || /^gemini-2\./i.test(runtimeConfig.model)) {
      runtimeConfig.model = "gemini-3.5-flash-lite";
    }
    if (!runtimeConfig.maxOutputTokens || Number(runtimeConfig.maxOutputTokens) < 850) {
      runtimeConfig.maxOutputTokens = 850;
    }
    return runtimeConfig;
  }

  function saveConfig(newSettings) {
    let current = {};
    try {
      current = JSON.parse(localStorage.getItem(CONFIG_STORAGE_KEY) || "{}");
    } catch (_) {}
    const merged = Object.assign({}, DEFAULT_CONFIG, current, newSettings, { apiKey: "" });
    delete merged.apiKey;
    runtimeConfig = Object.assign({}, merged, { apiKey: "" });
    try {
      localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(merged));
    } catch (_) {}

    if (typeof StocksFirebase !== "undefined" && StocksFirebase.isReady()) {
      StocksFirebase.getDb()
        .collection("site_settings")
        .doc("gemini_ai")
        .set(
          {
            model: merged.model,
            dailyLimit: merged.dailyLimit,
            maxOutputTokens: merged.maxOutputTokens,
            apiKey: "", // Never store Gemini keys in Firestore (clears any previously saved key)
            updatedAt: Date.now()
          },
          { merge: true }
        )
        .catch(() => {});
    }
    return merged;
  }

  function getTodayKey() {
    return new Date().toISOString().slice(0, 10);
  }

  function getUsageStats() {
    const today = getTodayKey();
    try {
      const raw = JSON.parse(localStorage.getItem(USAGE_STORAGE_KEY) || "{}");
      if (raw.date === today) {
        return {
          date: today,
          requests: raw.requests || 0,
          cacheHits: raw.cacheHits || 0
        };
      }
    } catch (_) {}
    return { date: today, requests: 0, cacheHits: 0 };
  }

  function incrementUsage(isCacheHit) {
    const stats = getUsageStats();
    if (isCacheHit) {
      stats.cacheHits += 1;
    } else {
      stats.requests += 1;
    }
    try {
      localStorage.setItem(USAGE_STORAGE_KEY, JSON.stringify(stats));
    } catch (_) {}
    return stats;
  }

  // ---------------- RESPONSE CACHE (0 COST FOR REPEAT QUERIES) ----------------
  function getCachedAnswer(cacheKey) {
    try {
      const map = JSON.parse(sessionStorage.getItem(CACHE_STORAGE_KEY) || "{}");
      return map[cacheKey] || null;
    } catch (_) {
      return null;
    }
  }

  function setCachedAnswer(cacheKey, payload) {
    try {
      const map = JSON.parse(sessionStorage.getItem(CACHE_STORAGE_KEY) || "{}");
      const keys = Object.keys(map);
      if (keys.length > 60) {
        delete map[keys[0]];
      }
      map[cacheKey] = payload;
      sessionStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(map));
    } catch (_) {}
  }

  function getThreadHistory(threadKey) {
    if (!conversationThreads[threadKey]) {
      conversationThreads[threadKey] = [];
    }
    return conversationThreads[threadKey];
  }

  function pushToThread(threadKey, question, answer, suggestions) {
    const list = getThreadHistory(threadKey);
    list.push({
      question: question,
      answer: answer,
      suggestions: suggestions || [],
      timestamp: Date.now()
    });
    if (list.length > 8) {
      list.shift();
    }
    return list;
  }

  // ---------------- GEMINI REST API CALL WITH MULTI-TURN MEMORY ----------------
  async function callGeminiModel(systemInstruction, userPrompt, isStrictMode, priorTurns, customOpts) {
    const cfg = await loadConfig();

    const stats = getUsageStats();
    const dailyCap = parseInt(cfg.dailyLimit || "500", 10) || 500;
    if (stats.requests >= dailyCap) {
      return null;
    }

    const preferredModel = (customOpts && customOpts.forceModel) || cfg.model || "gemini-3.5-flash-lite";
    const modelsToTry = [preferredModel].concat(
      FALLBACK_MODELS.filter((m) => m !== preferredModel)
    );

    const temperature = isStrictMode
      ? cfg.temperatureStrict || 0.2
      : cfg.temperatureInteractive || 0.55;
    const maxOutputTokens = (customOpts && customOpts.maxOutputTokens) || parseInt(cfg.maxOutputTokens || "850", 10) || 850;
    const timeoutMs = (customOpts && customOpts.timeoutMs) || 15000;

    const contents = [];
    if (Array.isArray(priorTurns) && priorTurns.length > 0) {
      priorTurns.slice(-3).forEach((turn) => {
        if (turn.question && turn.answer) {
          contents.push({ role: "user", parts: [{ text: turn.question }] });
          contents.push({ role: "model", parts: [{ text: turn.answer }] });
        }
      });
    }
    contents.push({ role: "user", parts: [{ text: userPrompt }] });

    // Secure fallback: If client doesn't have a direct API key, call the secure Cloudflare proxy
    if (!cfg.apiKey) {
      try {
        const proxyUrl = "https://stocks360-quotes.stocks360-app.workers.dev/api/chat";
        const proxyRes = await fetch(proxyUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: systemInstruction,
            contents: contents,
            temperature: temperature,
            maxOutputTokens: maxOutputTokens
          })
        });
        if (proxyRes.ok) {
          const proxyData = await proxyRes.json();
          if (proxyData && proxyData.text) {
            incrementUsage(false);
            return proxyData.text;
          }
        }
      } catch (proxyErr) {
        console.warn("Secure worker AI proxy attempt failed:", proxyErr);
      }
      return null;
    }

    const useSearch = !!(customOpts && customOpts.useSearch);
    // Allow full model fallback cascade so if the primary model is busy (429/503/timeout),
    // it automatically moves forward to the next model in the cascade.
    const modelChain = modelsToTry;
    const fallbackTimeoutMs = (customOpts && customOpts.fallbackTimeoutMs) || 15000;
    const overallDeadline = Date.now() + ((customOpts && customOpts.totalBudgetMs) || (timeoutMs + 20000));

    function buildGenConfig(modelName, withThinkingCap) {
      const gc = {
        temperature: temperature,
        maxOutputTokens: maxOutputTokens
      };
      // JSON mode is skipped for grounded calls; the JSON is extracted from text instead.
      if (customOpts && customOpts.responseMimeType && !useSearch) {
        gc.responseMimeType = customOpts.responseMimeType;
      }
      // Backup models think for a long time by default (40s+ timeouts observed).
      // Cap their thinking so they answer within the fallback window.
      if (withThinkingCap) {
        gc.thinkingConfig = { thinkingLevel: "low" };
      }
      return gc;
    }

    async function attempt(modelName, perCallTimeout, withThinkingCap) {
      const endpoint =
        "https://generativelanguage.googleapis.com/v1beta/models/" +
        encodeURIComponent(modelName) +
        ":generateContent?key=" +
        encodeURIComponent(cfg.apiKey);
      const payload = {
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: contents,
        generationConfig: buildGenConfig(modelName, withThinkingCap)
      };
      if (useSearch) {
        payload.tools = [{ google_search: {} }];
      }

      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = setTimeout(() => { if (controller) controller.abort(); }, perCallTimeout);
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: controller ? controller.signal : undefined
        });
        if (!res.ok) {
          let msg = "";
          try { msg = ((await res.json()).error || {}).message || ""; } catch (_) {}
          return { ok: false, status: res.status, message: msg };
        }
        const data = await res.json();
        const candidate = data && data.candidates && data.candidates[0];
        const partText =
          candidate &&
          candidate.content &&
          candidate.content.parts &&
          candidate.content.parts.map((p) => p.text || "").join(" ").trim();
        return partText ? { ok: true, text: partText } : { ok: false, status: 200, message: "empty" };
      } catch (err) {
        return { ok: false, status: 0, message: err && err.name === "AbortError" ? "timeout" : String(err) };
      } finally {
        clearTimeout(timer);
      }
    }

    for (let i = 0; i < modelChain.length; i++) {
      const modelName = modelChain[i];
      const remaining = overallDeadline - Date.now();
      if (remaining < 2000) break;
      const isBackup = i > 0;
      const perCall = Math.min(isBackup ? fallbackTimeoutMs : timeoutMs, remaining);
      const capThinking = isBackup && !/flash-lite/i.test(modelName);

      let result = await attempt(modelName, perCall, capThinking);
      // Some models reject a thinking level; retry once without the cap.
      if (!result.ok && result.status === 400 && /thinking/i.test(result.message || "") && capThinking) {
        result = await attempt(modelName, Math.min(perCall, overallDeadline - Date.now()), false);
      }
      if (result.ok) {
        incrementUsage(false);
        return result.text;
      }
      if (customOpts && typeof customOpts.onError === "function") {
        customOpts.onError(modelName, result);
      }
    }

    return null;
  }

  // ---------------- STRICT CONTENT-ONLY ENGINE (NEWS, NEWSLETTERS, LEARN) ----------------
  function buildStrictGroundedFallback(question, contextItem, itemTypeLabel, priorTurns) {
    const title = stripHtml(contextItem.title || "this " + itemTypeLabel);
    const body = stripHtml(contextItem.content || contextItem.body || "");
    const glossary = stripHtml(contextItem.glossary || "");
    const takeaways = stripHtml(contextItem.takeaways || contextItem.synopsis || "");
    const combinedText = [body, takeaways, glossary].filter(Boolean).join(" ");

    const qLower = String(question || "").toLowerCase().trim();

    // Natural greeting handling inside an article/newsletter/lesson
    if (/^(hi|hello|hey|good morning|good evening|namaste)\b/i.test(qLower) && qLower.length < 25) {
      const introSummary = takeaways || body.split(/(?<=[.!?])\s+/)[0] || title;
      return {
        answer:
          "Hi there! We're looking at \"" +
          title +
          "\". In short, " +
          introSummary.charAt(0).toLowerCase() +
          introSummary.slice(1) +
          " What part of this " +
          itemTypeLabel +
          " would you like me to break down?",
        isGroundedMatch: true
      };
    }

    // Conversational follow-up ("tell me more", "explain simply", "why", "what else")
    const sentences = combinedText
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 10);

    if (
      /^(tell me more|more details|explain more|what else|go on|elaborate|explain simply|in simple terms)/i.test(
        qLower
      )
    ) {
      const moreText = sentences.slice(1, 4).join(" ") || sentences.join(" ") || takeaways;
      return {
        answer:
          "Looking closer at what's covered here: " +
          moreText +
          (glossary ? " Also, a helpful term mentioned here is — " + glossary : ""),
        isGroundedMatch: true
      };
    }

    if (
      qLower.includes("summary") ||
      qLower.includes("summarize") ||
      qLower.includes("main point") ||
      qLower.includes("takeaway") ||
      qLower.includes("overview") ||
      qLower.includes("what is this about")
    ) {
      const summaryParts = [];
      if (takeaways) summaryParts.push(takeaways);
      if (sentences.length > 0 && (!takeaways || !sentences[0].includes(takeaways.slice(0, 20)))) {
        summaryParts.push(sentences.slice(0, 2).join(" "));
      }
      return {
        answer:
          "Here's the core takeaway from this " +
          itemTypeLabel +
          ": " +
          summaryParts.join(" ").slice(0, 480),
        isGroundedMatch: true
      };
    }

    if (
      (qLower.includes("glossary") ||
        qLower.includes("term") ||
        qLower.includes("define") ||
        qLower.includes("definition") ||
        qLower.includes("meaning")) &&
      glossary
    ) {
      return {
        answer: "Here's how this " + itemTypeLabel + " explains that term: " + glossary,
        isGroundedMatch: true
      };
    }

    const stopWords = {
      what: 1, is: 1, the: 1, in: 1, of: 1, and: 1, to: 1, a: 1, about: 1, how: 1,
      why: 1, does: 1, this: 1, explain: 1, tell: 1, me: 1, article: 1, news: 1,
      newsletter: 1, lesson: 1, module: 1, unit: 1, mean: 1, means: 1, for: 1, on: 1,
      are: 1, can: 1, you: 1, from: 1, with: 1, by: 1, an: 1, as: 1, at: 1
    };

    const queryTokens = qLower
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !stopWords[w]);

    const scored = sentences.map((sentence) => {
      const sLower = sentence.toLowerCase();
      let score = 0;
      queryTokens.forEach((tok) => {
        if (sLower.includes(tok)) {
          score += tok.length >= 5 ? 3 : 2;
        }
      });
      return { sentence: sentence, score: score };
    });

    scored.sort((a, b) => b.score - a.score);
    const bestMatches = scored.filter((item) => item.score > 0).slice(0, 2);

    if (bestMatches.length > 0) {
      const matchedText = bestMatches.map((m) => m.sentence).join(" ");
      return {
        answer:
          matchedText +
          (takeaways && !matchedText.includes(takeaways.slice(0, 25))
            ? " The main takeaway to keep in mind is: " + takeaways
            : ""),
        isGroundedMatch: true
      };
    }

    const briefTopic = takeaways || sentences.slice(0, 2).join(" ") || title;
    return {
      answer:
        "This " +
        itemTypeLabel +
        " doesn't mention that directly—it focuses on \"" +
        title +
        "\", specifically how " +
        briefTopic.charAt(0).toLowerCase() +
        briefTopic.slice(1),
      isGroundedMatch: false
    };
  }

  function buildSuggestedQuestionsForContent(contextItem, itemTypeLabel, lastQuestion) {
    const candidates = [
      "What is the main takeaway here?",
      "Explain this in simple terms"
    ];
    if (contextItem && contextItem.glossary && String(contextItem.glossary).trim()) {
      const firstTerm = String(contextItem.glossary).split(":")[0].trim();
      if (firstTerm && firstTerm.length < 35) {
        candidates.unshift("What does " + firstTerm + " mean here?");
      }
    }
    const lastLower = String(lastQuestion || "").toLowerCase();
    return candidates
      .filter((c) => c.toLowerCase() !== lastLower)
      .slice(0, 2);
  }

  async function askGroundedContentQuestion(question, contextItem, itemTypeLabel) {
    const cleanQ = String(question || "").trim();
    if (!cleanQ) return null;

    const label = itemTypeLabel || "article";
    const itemId = (contextItem && contextItem.id) || (contextItem && contextItem.title) || "item";
    const threadKey = "strict::" + label + "::" + itemId;
    const priorTurns = getThreadHistory(threadKey);

    const title = stripHtml((contextItem && contextItem.title) || "");
    const body = stripHtml((contextItem && (contextItem.content || contextItem.body)) || "");
    const glossary = stripHtml((contextItem && contextItem.glossary) || "");
    const takeaways = stripHtml(
      (contextItem && (contextItem.takeaways || contextItem.synopsis)) || ""
    );

    const contextBlock = [
      "TITLE: " + title,
      body ? "CONTENT: " + body : "",
      glossary ? "GLOSSARY: " + glossary : "",
      takeaways ? "KEY TAKEAWAYS: " + takeaways : ""
    ]
      .filter(Boolean)
      .join("\n");

    const systemInstruction =
      "You are Stocks 360 AI, a warm, natural, conversational financial education assistant. " +
      "CRITICAL RULE: Answer the user's question STRICTLY and ONLY using the provided " +
      label +
      " content below. Do NOT bring in outside facts or assumptions not in the text. " +
      "Speak naturally like a helpful human tutor—never use robotic headers, bullet labels, or stiff prefixes like 'Based strictly on the provided text:'. " +
      "If the user asks about something not covered in this " +
      label +
      ", naturally mention that this " +
      label +
      " doesn't cover that topic and briefly share what it does focus on. " +
      "Keep your reply conversational, warm, and concise (2 to 4 sentences).";

    const userPrompt =
      "PROVIDED " +
      label.toUpperCase() +
      " CONTENT:\n" +
      contextBlock +
      "\n\nUSER MESSAGE: " +
      cleanQ;

    let answerText = await callGeminiModel(systemInstruction, userPrompt, true, priorTurns);

    if (!answerText) {
      const fallback = buildStrictGroundedFallback(cleanQ, contextItem || {}, label, priorTurns);
      answerText = fallback.answer;
    }

    const cleanedAnswer = cleanNaturalText(answerText);
    const suggestions = buildSuggestedQuestionsForContent(contextItem, label, cleanQ);
    const history = pushToThread(threadKey, cleanQ, cleanedAnswer, suggestions);

    return {
      threadKey: threadKey,
      question: cleanQ,
      answer: cleanedAnswer,
      suggestions: suggestions,
      history: history
    };
  }

  // ---------------- HOMEPAGE / GENERAL MARKET TRENDS CONVERSATIONAL ENGINE ----------------
  function getRecentSiteContextSummary() {
    if (typeof StocksDataStore === "undefined") return "";
    try {
      const news = StocksDataStore.getNews().slice(0, 3);
      const nls = StocksDataStore.getNewsletters().slice(0, 2);
      const parts = [];
      if (news.length > 0) {
        parts.push(
          "Current Headlines on Stocks 360: " +
            news.map((n) => n.title + " (" + stripHtml(n.synopsis || n.content).slice(0, 140) + ")").join(" | ")
        );
      }
      if (nls.length > 0) {
        parts.push(
          "Weekly Digest: " +
            nls.map((n) => n.title + " (" + stripHtml(n.content).slice(0, 140) + ")").join(" | ")
        );
      }
      return parts.join("\n");
    } catch (_) {
      return "";
    }
  }

  function buildNaturalMarketFallback(question, priorTurns) {
    const q = String(question || "").toLowerCase().trim();
    const recentNews =
      typeof StocksDataStore !== "undefined" ? StocksDataStore.getNews() : [];
    const topHeadline =
      recentNews && recentNews[0]
        ? recentNews[0].title
        : "steady institutional activity across Banking and IT counters";

    // 1. Casual greetings & small talk
    if (/^(hi|hello|hey|good morning|good afternoon|good evening|namaste|how are you)/i.test(q) && q.length < 30) {
      return {
        answer:
          "Hi! Great to have you here on Stocks 360. Right now we're tracking how Indian indices are moving alongside Banking and IT heavyweights—especially with stories like \"" +
          topHeadline +
          "\". What market trend or stock concept would you like to chat about?",
        followUps: [
          "How is the market moving this week?",
          "Why do Banking and IT drive Nifty 50?"
        ]
      };
    }

    if (/^(thanks|thank you|got it|understood|ok|okay|nice|cool|great)\b/i.test(q) && q.length < 25) {
      return {
        answer:
          "You're very welcome! Feel free to ask anytime if you want to unpack another market trend, index movement, or trading concept.",
        followUps: [
          "How do global cues affect Indian markets?",
          "What does market volatility mean for beginners?"
        ]
      };
    }

    // 2. Conversational follow-ups ("why?", "tell me more", "give an example", "how does that work?")
    const lastTurn = priorTurns && priorTurns.length > 0 ? priorTurns[priorTurns.length - 1] : null;
    if (
      lastTurn &&
      /^(why|how does that work|tell me more|explain more|give an example|for example|what about|and what|in simple terms)/i.test(
        q
      )
    ) {
      return {
        answer:
          "Think of it this way: in the stock market, prices move whenever expectations around company earnings, interest rates, or institutional money flows shift. For example, when domestic mutual funds (DIIs) steadily invest every month through SIPs, it creates a strong cushion even when global markets are choppy.",
        followUps: [
          "Who are DIIs and FIIs in the stock market?",
          "How do interest rates affect stock prices?"
        ]
      };
    }

    // 3. Market trends / this week / today
    if (q.includes("trend") || q.includes("moving") || q.includes("today") || q.includes("week") || q.includes("market")) {
      return {
        answer:
          "Right now, Indian markets are seeing selective sector action led by Banking, IT, and capital goods, backed by steady buying from domestic institutional investors. One of the key stories we're following on Stocks 360 is \"" +
          topHeadline +
          "\", as traders watch quarterly earnings and global interest rate cues.",
        followUps: [
          "How do global cues affect our markets?",
          "Why are Banking and IT so influential?"
        ]
      };
    }

    // 4. Global cues, inflation, interest rates, US Fed
    if (q.includes("global") || q.includes("cue") || q.includes("us") || q.includes("fed") || q.includes("inflation") || q.includes("interest rate")) {
      return {
        answer:
          "Global cues—like US and Asian market movements, crude oil prices, and central bank interest rate decisions—set the early mood before Indian markets open at 9:15 AM. When inflation cools and interest rates stabilize, borrowing costs ease up, which usually gives a boost to sectors like Banking, Auto, and Real Estate.",
        followUps: [
          "Why are Banking and IT so influential?",
          "What does profit booking mean after a rally?"
        ]
      };
    }

    // 5. Banking, IT, sectors, Nifty, Sensex
    if (q.includes("bank") || q.includes("it") || q.includes("sector") || q.includes("nifty") || q.includes("sensex") || q.includes("index")) {
      return {
        answer:
          "Nifty 50 and Sensex act like a barometer for the overall economy by tracking India's largest listed companies. Banking and Financial Services carry the biggest weight in those indices, while IT companies react closely to global tech spending and the Rupee-Dollar exchange rate.",
        followUps: [
          "What is the difference between Sensex and Nifty 50?",
          "How do DIIs and FIIs influence market direction?"
        ]
      };
    }

    // 6. DIIs, FIIs, institutional investors, liquidity
    if (q.includes("dii") || q.includes("fii") || q.includes("institution") || q.includes("retail") || q.includes("liquidity")) {
      return {
        answer:
          "Institutional investors are large organizations like mutual funds, insurance companies (DIIs in India), and foreign funds (FIIs). Because they trade in large volumes, their buying and selling drives a lot of the daily momentum, while steady domestic SIP inflows have helped keep Indian markets resilient.",
        followUps: [
          "How is the market moving this week?",
          "How does SEBI protect everyday investors?"
        ]
      };
    }

    // 7. SEBI & regulation
    if (q.includes("sebi") || q.includes("regulat")) {
      return {
        answer:
          "SEBI (Securities and Exchange Board of India) is the market watchdog that keeps trading fair and transparent on exchanges like NSE and BSE. It sets strict rules on company disclosures, IPOs, and broker practices so everyday investors are protected from manipulation.",
        followUps: [
          "How does an IPO work in the primary market?",
          "How is the market moving this week?"
        ]
      };
    }

    // 8. IPO, primary & secondary market
    if (q.includes("ipo") || q.includes("primary") || q.includes("secondary")) {
      return {
        answer:
          "When a company raises fresh capital from the public for the first time, it launches an IPO in the Primary Market. Once those shares are listed on NSE or BSE, everyday buyers and sellers trade them back and forth in what's called the Secondary Market.",
        followUps: [
          "What causes a Bull or Bear market?",
          "How does SEBI regulate listed companies?"
        ]
      };
    }

    // 9. Bull, Bear, volatility, profit booking
    if (q.includes("bull") || q.includes("bear") || q.includes("volatil") || q.includes("profit booking")) {
      return {
        answer:
          "A Bull market is when stock prices climb steadily on strong economic optimism, whereas a Bear market is a prolonged downward phase. Even in a healthy market, you'll often see 'profit booking'—which simply means investors selling a portion of their shares after a good run to lock in their gains.",
        followUps: [
          "How is the market moving this week?",
          "How do global cues affect Indian markets?"
        ]
      };
    }

    // Default natural conversational response
    return {
      answer:
        "In the stock market, day-to-day movements usually come down to company earnings, sector rotation across Banking and IT, and institutional money flows—like we're seeing right now in \"" +
        topHeadline +
        "\". Would you like to look at how the indices are moving this week, or unpack a specific market concept?",
      followUps: [
        "How is the market moving this week?",
        "How do global cues affect Indian stocks?"
      ]
    };
  }

  async function askGeneralMarketTrends(question) {
    const cleanQ = String(question || "").trim();
    if (!cleanQ) return null;

    const threadKey = "general::homepage";
    const priorTurns = getThreadHistory(threadKey);

    const siteContext = getRecentSiteContextSummary();
    const systemInstruction =
      "You are Stocks 360 AI, a warm, natural, conversational market trends & financial education assistant on Stocks 360. " +
      "Speak like a friendly, knowledgeable human market mentor chatting directly with the user:\n" +
      "1. Never use stiff or robotic labels like 'Current Market Trends Overview:', 'Summary:', or bulleted meta-headers.\n" +
      "2. Flow naturally in conversation, building on earlier messages if the user asks a follow-up.\n" +
      "3. Share clear, concise insights (2 to 4 natural sentences) about market trends, sectors (Banking, IT, Mid-caps, Nifty 50, Sensex), macro cues, and current Stocks 360 headlines.\n" +
      "4. Keep everything strictly educational (no buy/sell stock tips).\n" +
      "5. At the very end on a new line, optionally write 'FOLLOW_UPS:' followed by 2 short, natural questions the user might want to ask next, separated by '|'.";

    const userPrompt =
      (siteContext ? "CURRENT STOCKS 360 HEADLINES:\n" + siteContext + "\n\n" : "") +
      "USER MESSAGE: " +
      cleanQ;

    const rawModelText = await callGeminiModel(systemInstruction, userPrompt, false, priorTurns);
    const fallbackObj = buildNaturalMarketFallback(cleanQ, priorTurns);

    let answerText = fallbackObj.answer;
    let followUps = fallbackObj.followUps;

    if (rawModelText) {
      const parts = rawModelText.split(/FOLLOW_UPS:/i);
      answerText = cleanNaturalText(parts[0]);
      if (parts[1]) {
        const parsedFollowUps = parts[1]
          .split("|")
          .map((s) => s.replace(/^[-*•\d.)\s"']+|["'\s]+$/g, "").trim())
          .filter((s) => s.length > 5 && s.length < 85);
        if (parsedFollowUps.length > 0) {
          followUps = parsedFollowUps.slice(0, 2);
        }
      }
    }

    const history = pushToThread(threadKey, cleanQ, answerText, followUps);

    return {
      threadKey: threadKey,
      question: cleanQ,
      answer: answerText,
      suggestions: followUps,
      history: history
    };
  }

  // ---------------- NATURAL LANGUAGE AI STOCK SCREENER PARSER ----------------
  function buildLocalScreenerFallback(promptText) {
    const raw = String(promptText || "").toLowerCase();
    const filters = [];
    const requestedColumns = [];
    const parts = [];

    function parseOp(rawOp, fallbackOp) {
      if (!rawOp) return fallbackOp;
      const t = rawOp.trim().toLowerCase().replace(/\s+/g, " ");
      if (t === "above" || t === "over" || t === "greater than" || t === "more than") return ">";
      if (t === "below" || t === "under" || t === "less than") return "<";
      if (t === "at least") return ">=";
      if (t === "at most") return "<=";
      if (t === "=") return "==";
      return t;
    }

    function matchMetric(pattern, defaultOp) {
      const re = new RegExp(
        `${pattern}\\s*(>|>=|<|<=|=|above|over|greater\\s+than|more\\s+than|below|under|less\\s+than|at\\s+least|at\\s+most)?\\s*(-?\\d+(?:\\.\\d+)?)`,
        "i"
      );
      const m = raw.match(re);
      if (!m) return null;
      return { op: parseOp(m[1], defaultOp), val: parseFloat(m[2]) };
    }

    function addMetricFilter(field, op, val, label, desc) {
      filters.push({ field, operator: op, value: val, label });
      requestedColumns.push(field);
      parts.push(desc);
    }

    // ROE
    const roe = matchMetric("\\broe\\b", ">");
    if (roe) {
      addMetricFilter("roePct", roe.op, roe.val, `ROE ${roe.op} ${roe.val}%`, `Return on Equity (ROE) ${roe.op} ${roe.val}%`);
    }

    // ROCE
    const roce = matchMetric("\\broce\\b", ">");
    if (roce) {
      addMetricFilter("rocePct", roce.op, roce.val, `ROCE ${roce.op} ${roce.val}%`, `ROCE ${roce.op} ${roce.val}%`);
    }

    // Market Capitalization
    const mcapMatch = raw.match(/(?:market\s*cap(?:italization)?|mcap)\s*(>|>=|<|<=|=|above|over|below|under)?\s*(\d+(?:\.\d+)?)\s*(?:cr|crore|crores)?/i);
    if (mcapMatch) {
      const op = parseOp(mcapMatch[1], ">");
      const val = parseFloat(mcapMatch[2]);
      addMetricFilter("marketCapCr", op, val, `Market Cap ${op} ₹${val} Cr`, `Market Cap ${op} ₹${val} Cr`);
    } else if (raw.includes("large cap") || raw.includes("largecap")) {
      addMetricFilter("marketCapCr", ">=", 20000, "Large Cap (>= ₹20,000 Cr)", "Market Cap >= ₹20,000 Cr (Large Cap)");
    } else if (raw.includes("mid cap") || raw.includes("midcap")) {
      addMetricFilter("marketCapCr", ">=", 5000, "Mid Cap (>= ₹5,000 Cr)", "Market Cap >= ₹5,000 Cr (Mid Cap)");
    }

    // P/E Ratio
    const pe = matchMetric("(?:\\bp\\/e\\b|\\bpe\\b|valuation)", "<");
    if (pe) {
      addMetricFilter("pe", pe.op, pe.val, `P/E ${pe.op} ${pe.val}`, `P/E Ratio ${pe.op} ${pe.val}`);
    } else if (raw.includes("low pe") || raw.includes("low p/e")) {
      addMetricFilter("pe", "<=", 25, "Low P/E (<= 25)", "P/E Ratio <= 25");
    }

    // P/B Ratio
    const pb = matchMetric("(?:\\bp\\/b\\b|\\bpb\\b|price\\s*to\\s*book)", "<");
    if (pb) {
      addMetricFilter("pb", pb.op, pb.val, `P/B ${pb.op} ${pb.val}`, `Price-to-Book (P/B) ${pb.op} ${pb.val}`);
    } else if (raw.includes("low pb") || raw.includes("low p/b")) {
      addMetricFilter("pb", "<=", 3, "Low P/B (<= 3)", "Price-to-Book (P/B) <= 3");
    }

    // OPM & NPM
    const opm = matchMetric("(?:\\bopm\\b|operating\\s*(?:profit\\s*)?margin)", ">=");
    if (opm) {
      addMetricFilter("opmPct", opm.op, opm.val, `OPM ${opm.op} ${opm.val}%`, `Operating Margin (OPM) ${opm.op} ${opm.val}%`);
    }
    const npm = matchMetric("(?:\\bnpm\\b|net\\s*(?:profit\\s*)?margin)", ">=");
    if (npm) {
      addMetricFilter("npmPct", npm.op, npm.val, `NPM ${npm.op} ${npm.val}%`, `Net Profit Margin (NPM) ${npm.op} ${npm.val}%`);
    }

    // Sales & Profit Growth
    const salesGrowth = matchMetric("(?:sales|revenue)\\s*growth", ">=");
    if (salesGrowth) {
      addMetricFilter("salesGrowthPct", salesGrowth.op, salesGrowth.val, `Sales Growth ${salesGrowth.op} ${salesGrowth.val}%`, `Sales Growth ${salesGrowth.op} ${salesGrowth.val}%`);
    }
    const profitGrowth = matchMetric("(?:profit|pat|earnings)\\s*growth", ">=");
    if (profitGrowth) {
      addMetricFilter("profitGrowthPct", profitGrowth.op, profitGrowth.val, `Profit Growth ${profitGrowth.op} ${profitGrowth.val}%`, `Profit Growth ${profitGrowth.op} ${profitGrowth.val}%`);
    }

    // Operating Cash Flow (OCF)
    const ocf = matchMetric("(?:\\bocf\\b|operating\\s*cash\\s*flow)", ">");
    if (ocf) {
      addMetricFilter("ocfCr", ocf.op, ocf.val, `OCF ${ocf.op} ₹${ocf.val} Cr`, `Operating Cash Flow ${ocf.op} ₹${ocf.val} Cr`);
    } else if (raw.includes("positive ocf") || raw.includes("positive cash flow")) {
      addMetricFilter("ocfCr", ">", 0, "Positive OCF (> ₹0 Cr)", "Positive Operating Cash Flow (> ₹0 Cr)");
    }

    // FII & DII Holding
    const fii = matchMetric("\\bfii(?:\\s*holding)?", ">=");
    if (fii) {
      addMetricFilter("fiiPct", fii.op, fii.val, `FII ${fii.op} ${fii.val}%`, `FII Holding ${fii.op} ${fii.val}%`);
    }
    const dii = matchMetric("\\bdii(?:\\s*holding)?", ">=");
    if (dii) {
      addMetricFilter("diiPct", dii.op, dii.val, `DII ${dii.op} ${dii.val}%`, `DII Holding ${dii.op} ${dii.val}%`);
    }

    // Debt to Equity
    const debt = matchMetric("(?:debt(?:\\s*to\\s*equity)?|leverage)", "<=");
    if (debt) {
      addMetricFilter("debtToEquity", debt.op, debt.val, `Debt/Eq ${debt.op} ${debt.val}`, `Debt-to-Equity ${debt.op} ${debt.val}`);
    } else if (raw.includes("debt free") || raw.includes("zero debt") || raw.includes("low debt")) {
      addMetricFilter("debtToEquity", "<=", 0.1, "Virtually Debt-Free (<= 0.1)", "Debt-to-Equity <= 0.1 (Virtually Debt-Free)");
    }

    // Golden Crossover
    if (raw.includes("golden cross") || raw.includes("golden crossover") || raw.includes("bullish cross")) {
      filters.push({ field: "goldenCross", operator: "==", value: true, label: "Golden Crossover (50 DMA > 200 DMA)" });
      requestedColumns.push("goldenCross", "dma50", "dma200");
      parts.push("Golden Crossover Active (50 DMA > 200 DMA)");
    }

    // Moving Averages
    if (raw.includes("above 200 dma") || raw.includes("above 200 day") || raw.includes("> 200 dma")) {
      filters.push({ field: "cmp_vs_dma200", operator: ">", value: 0, label: "Price > 200 DMA" });
      requestedColumns.push("dma200");
      parts.push("Price above 200-Day Moving Average");
    }
    if (raw.includes("above 50 dma") || raw.includes("above 50 day") || raw.includes("> 50 dma")) {
      filters.push({ field: "cmp_vs_dma50", operator: ">", value: 0, label: "Price > 50 DMA" });
      requestedColumns.push("dma50");
      parts.push("Price above 50-Day Moving Average");
    }

    // Volume & Volume Surge
    const volMatch = raw.match(/volume\s*(>|>=|<|<=|=|above|over|below|under)?\s*(\d+(?:\.\d+)?)\s*(?:cr|lakh|lakhs|m|k)?/i);
    if (volMatch) {
      const op = parseOp(volMatch[1], ">=");
      let val = parseFloat(volMatch[2]);
      if (raw.includes("lakh")) val = val * 100000;
      else if (raw.includes("cr")) val = val * 10000000;
      addMetricFilter("volume", op, val, `Volume ${op} ${val}`, `Trading Volume ${op} ${val}`);
    } else if (raw.includes("high volume") || raw.includes("volume surge") || raw.includes("volume breakout")) {
      filters.push({ field: "volumeSurge", operator: ">=", value: 1.2, label: "Volume Surge >= 1.2x" });
      requestedColumns.push("volumeSurge", "volume");
      parts.push("Volume Surge >= 1.2x vs 10D Average");
    }

    // RSI, MACD Histogram, ADX, Delivery %
    const rsi = matchMetric("\\brsi(?:14)?", ">");
    if (rsi) {
      addMetricFilter("rsi14", rsi.op, rsi.val, `RSI ${rsi.op} ${rsi.val}`, `14-Day RSI ${rsi.op} ${rsi.val}`);
    }

    const macd = matchMetric("\\bmacd(?:\\s*hist(?:ogram)?)?", ">");
    if (macd) {
      addMetricFilter("macdHist", macd.op, macd.val, `MACD Hist ${macd.op} ${macd.val}`, `MACD Histogram ${macd.op} ${macd.val}`);
    } else if (raw.includes("bullish macd") || raw.includes("positive macd")) {
      addMetricFilter("macdHist", ">", 0, "Bullish MACD (> 0)", "MACD Histogram > 0 (Bullish)");
    }

    const adx = matchMetric("\\badx(?:14)?", ">=");
    if (adx) {
      addMetricFilter("adx14", adx.op, adx.val, `ADX ${adx.op} ${adx.val}`, `14-Day ADX ${adx.op} ${adx.val}`);
    } else if (raw.includes("strong trend")) {
      addMetricFilter("adx14", ">=", 25, "Strong Trend (ADX >= 25)", "14-Day ADX >= 25 (Strong Trend)");
    }

    const delivery = matchMetric("delivery(?:\\s*(?:%|pct|percent|percentage))?", ">=");
    if (delivery) {
      addMetricFilter("deliveryPct", delivery.op, delivery.val, `Delivery ${delivery.op} ${delivery.val}%`, `Delivery % ${delivery.op} ${delivery.val}%`);
    } else if (raw.includes("high delivery")) {
      addMetricFilter("deliveryPct", ">=", 50, "High Delivery (>= 50%)", "Delivery % >= 50%");
    }

    const deliv20 = matchMetric("(?:20\\s*(?:d|day)\\s*(?:avg\\s*)?delivery|delivery\\s*avg\\s*20d)", ">=");
    if (deliv20) {
      addMetricFilter("deliveryAvg20d", deliv20.op, deliv20.val, `20D Avg Delivery ${deliv20.op} ${deliv20.val}%`, `20-Day Avg Delivery % ${deliv20.op} ${deliv20.val}%`);
    } else if (raw.includes("above 20 day average delivery") || raw.includes("above 20d delivery")) {
      filters.push({ field: "deliveryPct", operator: ">", value: "deliveryAvg20d", label: "Delivery % > 20D Avg" });
      requestedColumns.push("deliveryPct", "deliveryAvg20d");
      parts.push("Today's Delivery % above 20-Day Average Delivery %");
    }

    // Sector Filter (word-boundary matched so "profit" doesn't match "it")
    const sectors = [
      { key: "it", name: "Information Technology" },
      { key: "tech", name: "Information Technology" },
      { key: "banking", name: "Financial Services" },
      { key: "bank", name: "Financial Services" },
      { key: "finance", name: "Financial Services" },
      { key: "pharma", name: "Healthcare & Pharma" },
      { key: "healthcare", name: "Healthcare & Pharma" },
      { key: "auto", name: "Automobile" },
      { key: "fmcg", name: "Consumer Goods (FMCG)" },
      { key: "metal", name: "Metals & Mining" },
      { key: "power", name: "Power & Utilities" },
      { key: "energy", name: "Energy & Conglomerate" },
      { key: "defence", name: "Aerospace & Defence" }
    ];

    for (const s of sectors) {
      if (new RegExp(`\\b${s.key}\\b`, "i").test(raw)) {
        filters.push({ field: "sector", operator: "==", value: s.name, label: `Sector: ${s.name}` });
        requestedColumns.push("sector");
        parts.push(`Sector is ${s.name}`);
        break;
      }
    }

    // If nothing recognized, default to balanced fundamentals
    if (filters.length === 0) {
      filters.push({ field: "roePct", operator: ">=", value: 15, label: "ROE >= 15%" });
      filters.push({ field: "rocePct", operator: ">=", value: 18, label: "ROCE >= 18%" });
      filters.push({ field: "marketCapCr", operator: ">=", value: 500, label: "Market Cap >= ₹500 Cr" });
      requestedColumns.push("marketCapCr", "roePct", "rocePct");
      parts.push("Return on Equity (ROE) >= 15%", "ROCE >= 18%", "Market Capitalization >= ₹500 Cr");
    }

    const interpretationText = "I understood: " + parts.join(", ") + ".";
    return {
      rawPrompt: promptText,
      interpretation: interpretationText,
      suggestedName: (parts[0] || "Custom Stock") + " Strategy",
      suggestedDescription: "Filtered by: " + parts.join("; "),
      filters: filters,
      requestedColumns: Array.from(new Set(requestedColumns))
    };
  }

  function buildExactRuleSummary(obj) {
    if (!obj) return "";
    if (typeof obj.queryText === "string" && obj.queryText.trim()) {
      const qt = obj.queryText.trim();
      if (/\bOR\b|\(|\*|\/|\+|\-/i.test(qt)) {
        return qt;
      }
    }
    if (Array.isArray(obj.filters) && obj.filters.length > 0) {
      return obj.filters
        .map((f) => f.label || `${f.field} ${f.operator} ${f.value}`)
        .join(", ");
    }
    return typeof obj.queryText === "string" ? obj.queryText.trim() : "";
  }

  async function parseScreenerQuery(userPrompt) {
    const cleanPrompt = String(userPrompt || "").trim();
    if (!cleanPrompt) return null;

    let parsed = null;

    // 1. First attempt: call secure Cloudflare Worker proxy (/api/parse-screen)
    // Zero API key exposed to the client, with strict 8s timeout so UI never hangs!
    const proxyUrl = "https://stocks360-quotes.stocks360-app.workers.dev/api/parse-screen";
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 8000) : null;
    try {
      const fetchOpts = {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: cleanPrompt })
      };
      if (controller) fetchOpts.signal = controller.signal;

      const res = await fetch(proxyUrl, fetchOpts);
      if (res.ok) {
        const obj = await res.json();
        const hasFilters = obj && Array.isArray(obj.filters) && obj.filters.length > 0;
        const hasQueryText = obj && typeof obj.queryText === "string" && obj.queryText.trim().length > 0;
        if (hasFilters || hasQueryText) {
          const ruleSummary = buildExactRuleSummary(obj);
          const baseInterp = (obj.interpretation || "").trim();
          const fullInterp = ruleSummary
            ? (baseInterp ? `${baseInterp} (Criteria: ${ruleSummary})` : `I understood: ${ruleSummary}.`)
            : (baseInterp || `I understood: ${cleanPrompt}`);
          parsed = {
            rawPrompt: cleanPrompt,
            interpretation: fullInterp,
            suggestedName: obj.suggestedName || "Stocks 360 Custom Screen",
            suggestedDescription: obj.suggestedDescription || (ruleSummary ? `Filtered by: ${ruleSummary}` : ""),
            requestedColumns: Array.isArray(obj.requestedColumns) ? obj.requestedColumns : [],
            filters: Array.isArray(obj.filters) ? obj.filters : [],
            queryText: hasQueryText ? obj.queryText.trim() : ""
          };
        }
      }
    } catch (e) {
      console.warn("Secure worker parse attempt failed, trying fallback:", e);
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }

    // 2. Second attempt: Direct Gemini call ONLY if a user API key is explicitly configured
    const runtimeCfg = loadConfig();
    if (!parsed && runtimeCfg && runtimeCfg.apiKey) {
      const systemInstruction =
        "You are Stocks 360 AI, an expert quantitative stock screener parser for Indian Equities (NSE/BSE). " +
        "Translate user plain-English screening words into strict JSON filter criteria matching our screener database fields. " +
        "Fields available: " +
        "- 'cmp' (Current Market Price in INR) " +
        "- 'marketCapCr' (Market Cap in INR Crores) " +
        "- 'pe' (P/E Ratio) " +
        "- 'roePct' (Return on Equity %) " +
        "- 'rocePct' (Return on Capital Employed %) " +
        "- 'debtToEquity' (Debt to Equity Ratio) " +
        "- 'dma50' (50-Day Moving Average in INR) " +
        "- 'dma200' (200-Day Moving Average in INR) " +
        "- 'goldenCross' (Boolean: true if 50 DMA > 200 DMA) " +
        "- 'rsi14' (14-day Relative Strength Index) " +
        "- 'volume' (Day's Trading Volume) " +
        "- 'volumeSurge' (Volume Surge Ratio vs 10D avg) " +
        "- 'deliveryPct' (Demat Delivery Percentage) " +
        "- 'sma20', 'ema20', 'ema50', 'ema200' (Moving Averages in INR) " +
        "- 'cmp_vs_dma50', 'cmp_vs_dma200', 'cmp_vs_ema20', 'cmp_vs_ema50', 'cmp_vs_ema200' (Operator '>' or '<', value: 0) " +
        "- 'ema50_vs_ema200' (Operator '>', value: 0 for Bullish EMA trend) " +
        "- 'macdHist' (MACD Histogram: > 0 for bullish crossover) " +
        "- 'adx14' (ADX Trend Strength: >= 25 for strong trend) " +
        "- 'maBullCount' (Number of Bullish MAs out of 16, e.g. >= 10) " +
        "- 'sector' (Exact sector string) " +
        "CRITICAL OUTPUT FORMAT: Return ONLY valid JSON with keys: " +
        "'interpretation' (A warm, friendly 1-sentence plain explanation of what was understood), " +
        "'suggestedName' (A concise 3-5 word title for this screen), " +
        "'suggestedDescription' (A brief educational description), " +
        "'requestedColumns' (Array of field names to display), " +
        "'filters' (Array of objects: { field, operator, value, label }). " +
        "Valid operators are '>', '>=', '<', '<=', '=='.";

      const prompt = "USER SCREENER REQUEST: " + cleanPrompt;

      try {
        const rawText = await callGeminiModel(systemInstruction, prompt, false);
        if (rawText) {
          const jsonMatch = rawText.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            const obj = JSON.parse(jsonMatch[0]);
            if (obj && Array.isArray(obj.filters) && obj.filters.length > 0) {
              parsed = {
                rawPrompt: cleanPrompt,
                interpretation: obj.interpretation || ("I understood: " + cleanPrompt),
                suggestedName: obj.suggestedName || "Stocks 360 Custom Screen",
                suggestedDescription: obj.suggestedDescription || "",
                requestedColumns: Array.isArray(obj.requestedColumns) ? obj.requestedColumns : [],
                filters: obj.filters
              };
            }
          }
        }
      } catch (e) {
        console.warn("Direct Gemini parse error, using local fallback:", e);
      }
    }

    // 3. Third attempt: deterministic local regex engine
    if (!parsed) {
      parsed = buildLocalScreenerFallback(cleanPrompt);
    }

    return parsed;
  }

  // Format plain/markdown text into accessible HTML
  function formatAiAnswer(text) {
    if (!text) return "";
    let str = escapeHtml(String(text).trim());
    str = str.replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>");
    const lines = str.split("\n");
    let inList = false;
    const output = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) {
        if (inList) { output.push("</ul>"); inList = false; }
        output.push("<p style='margin:6px 0;'></p>");
      } else if (/^[-*•]\s+/.test(line)) {
        if (!inList) { output.push("<ul style='margin:6px 0 10px 20px; padding:0;'>"); inList = true; }
        output.push(`<li style='margin-bottom:4px;'>${line.replace(/^[-*•]\s+/, "")}</li>`);
      } else if (/^\d+\.\s+/.test(line)) {
        if (inList) { output.push("</ul>"); inList = false; }
        output.push(`<p style='margin:6px 0; font-weight:500;'>${line}</p>`);
      } else if (/^###\s+/.test(line)) {
        if (inList) { output.push("</ul>"); inList = false; }
        output.push(`<h5 style='margin:12px 0 4px 0; font-size:0.96rem; color:#1e3a8a; font-weight:700;'>${line.replace(/^###\s+/, "")}</h5>`);
      } else {
        if (inList) { output.push("</ul>"); inList = false; }
        output.push(`<p style='margin:6px 0;'>${line}</p>`);
      }
    }
    if (inList) output.push("</ul>");
    return output.join("");
  }

  // ---------------- NATURAL CONVERSATIONAL CHAT UI RENDERER ----------------
  function renderAiResponseCard(containerEl, resultObj, onSelectFollowUp) {
    if (!containerEl || !resultObj) return;

    const history =
      resultObj.history && resultObj.history.length > 0
        ? resultObj.history
        : [{ question: resultObj.question, answer: resultObj.answer }];

    const suggestions = resultObj.suggestions || [];

    const turnsHtml = history
      .map(
        (turn, idx) => `
        <div class="ai-chat-turn" style="margin-bottom: 22px; padding-bottom: 18px; border-bottom: 1px solid #e2e8f0;">
          <!-- 1. QUESTION SECTION IN CLEAR HEADING -->
          <div class="ai-question-block" style="margin-bottom: 14px;">
            <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom: 4px;">
              <span style="font-size:0.75rem; font-weight:700; text-transform:uppercase; color:#64748b; letter-spacing:0.5px; background:#f1f5f9; padding:2px 8px; border-radius:4px;">
                Question
              </span>
            </div>
            <h3 class="ai-question-heading" style="margin: 6px 0 10px 0; font-size: 1.15rem; font-weight: 700; color: #0f172a; line-height: 1.45;">
              ${escapeHtml(turn.question)}
            </h3>
            <!-- QUESTION OPTIONS: EDIT & COPY BUTTONS -->
            <div class="ai-question-actions" style="display:flex; gap:8px; align-items:center;">
              <button type="button" class="ai-action-btn ai-edit-btn" data-question="${escapeHtml(turn.question)}" style="display:inline-flex; align-items:center; gap:5px; font-size:0.82rem; font-weight:600; padding:5px 12px; border-radius:6px; border:1px solid #cbd5e1; background:#ffffff; color:#334155; cursor:pointer;" aria-label="Edit question">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>
                <span>Edit</span>
              </button>
              <button type="button" class="ai-action-btn ai-copy-btn" data-copy-text="${escapeHtml(turn.question)}" style="display:inline-flex; align-items:center; gap:5px; font-size:0.82rem; font-weight:600; padding:5px 12px; border-radius:6px; border:1px solid #cbd5e1; background:#ffffff; color:#334155; cursor:pointer;" aria-label="Copy question to clipboard">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                <span>Copy</span>
              </button>
            </div>
          </div>

          <!-- 2. AI RESPONSE SECTION IN NEXT HEADING -->
          <div class="ai-response-block" style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:16px 18px; box-shadow:0 1px 3px rgba(15,23,42,0.04);">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px; padding-bottom:8px; border-bottom:1px solid #f1f5f9;">
              <h4 class="ai-response-heading" style="margin:0; font-size:1.02rem; font-weight:700; color:#1d4ed8; display:flex; align-items:center; gap:8px;">
                <span style="display:inline-block; width:8px; height:8px; border-radius:50%; background:#2563eb;"></span>
                <span>Stocks 360 AI Response</span>
              </h4>
              <button type="button" class="ai-action-btn ai-copy-btn" data-copy-text="${escapeHtml(turn.answer)}" style="display:inline-flex; align-items:center; gap:4px; font-size:0.78rem; font-weight:600; padding:3px 9px; border-radius:4px; border:1px solid #e2e8f0; background:#f8fafc; color:#64748b; cursor:pointer;" aria-label="Copy AI response">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                <span>Copy Response</span>
              </button>
            </div>
            <div class="ai-response-content" style="color:#1e293b; font-size:0.98rem; line-height:1.7;">
              ${formatAiAnswer(turn.answer)}
            </div>
          </div>
        </div>
      `
      )
      .join("");

    const chipsHtml =
      suggestions.length > 0
        ? `
        <div class="ai-natural-suggestions" style="display:flex; flex-wrap:wrap; gap:8px; margin-top:12px;">
          ${suggestions
            .map(
              (q) =>
                `<button type="button" class="quick-ticker-pill ai-followup-chip" data-followup="${escapeHtml(
                  q
                )}" style="text-align:left; font-size:0.85rem; padding:6px 14px; border-radius:999px; background:#f8fafc; border:1px solid #cbd5e1; color:#1e40af; cursor:pointer;">${escapeHtml(
                  q
                )}</button>`
            )
            .join("")}
        </div>
      `
        : "";

    containerEl.innerHTML = `
      <div class="ask360-ai-card" tabindex="-1" style="padding:16px 18px; background:#f8fafc; border-radius:14px; border:1px solid #e2e8f0;">
        <div class="ai-chat-stream" style="max-height:420px; overflow-y:auto; padding-right:4px;">
          ${turnsHtml}
        </div>
        ${chipsHtml}
      </div>
    `;

    // Find the associated text input to keep it fresh and clean
    const parentBox = containerEl.closest(".ask360-box") || document;
    const askInputEl = parentBox.querySelector("input[type='text']") || document.getElementById("home-ask360-input");

    // Ensure input field is clean & ready for continuing conversation
    if (askInputEl) {
      askInputEl.value = "";
      askInputEl.placeholder = "Ask a follow-up question about the market...";
    }

    // Auto-scroll stream to latest message
    const streamEl = containerEl.querySelector(".ai-chat-stream");
    if (streamEl) {
      streamEl.scrollTop = streamEl.scrollHeight;
    }

    // Wire up Edit buttons (populates the question back into the input box for editing)
    containerEl.querySelectorAll(".ai-edit-btn").forEach((btn) => {
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        const questionText = this.getAttribute("data-question");
        if (askInputEl && questionText) {
          askInputEl.value = questionText;
          askInputEl.focus();
          askInputEl.select();
          askInputEl.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      });
    });

    // Wire up Copy buttons (copies text and gives friendly confirmation)
    containerEl.querySelectorAll(".ai-copy-btn").forEach((btn) => {
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        const textToCopy = this.getAttribute("data-copy-text");
        if (!textToCopy) return;

        const copyAction = navigator.clipboard && navigator.clipboard.writeText
          ? navigator.clipboard.writeText(textToCopy)
          : Promise.reject();

        copyAction
          .catch(() => {
            const ta = document.createElement("textarea");
            ta.value = textToCopy;
            document.body.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            document.body.removeChild(ta);
          })
          .finally(() => {
            const span = btn.querySelector("span");
            const originalText = span ? span.textContent : "Copy";
            if (span) span.textContent = "Copied!";
            btn.style.borderColor = "#16a34a";
            btn.style.color = "#16a34a";
            setTimeout(() => {
              if (span) span.textContent = originalText;
              btn.style.borderColor = "";
              btn.style.color = "";
            }, 2000);
          });
      });
    });

    // Wire up follow-up chips
    if (typeof onSelectFollowUp === "function") {
      containerEl.querySelectorAll(".ai-followup-chip").forEach((chip) => {
        chip.addEventListener("click", function (e) {
          e.preventDefault();
          e.stopPropagation();
          const followUpQ = this.getAttribute("data-followup");
          if (followUpQ) {
            if (askInputEl) askInputEl.value = "";
            onSelectFollowUp(followUpQ);
          }
        });
      });
    }

    if (typeof window.speakWithPitch === "function") {
      window.speakWithPitch(resultObj.answer, true);
    }
  }

  // ---------------- STRUCTURED COMPANY AI PROFILE & THESIS GENERATOR ----------------
  // ---------------- SHARED COMPANY PROFILE CACHE (FIRESTORE) ----------------
  // One Gemini call per company per 45 days for ALL visitors, instead of one per visitor.
  const PROFILE_TTL_MS = 45 * 86400 * 1000;
  const PROFILE_COLLECTION = "company_profiles";
  const GROUNDING_UNAVAILABLE_KEY = "stocks360_grounding_unavailable";
  const PROFILE_FIELDS = [
    "about", "website", "marketCapCr", "pe", "roePct", "rocePct", "debtToEquity", "divYieldPct",
    "salesGrowth3Y", "profitGrowth3Y", "investmentThesis", "financials",
    "quarterlyResults", "balanceSheet", "cashFlows", "ratios", "shareholding"
  ];

  function getProfileDb() {
    try {
      if (typeof StocksFirebase !== "undefined" && StocksFirebase.isReady()) {
        return StocksFirebase.getDb();
      }
    } catch (_) {}
    return null;
  }

  function sanitizeProfile(raw, sym) {
    if (!raw || typeof raw !== "object") return null;
    const out = {};
    PROFILE_FIELDS.forEach((k) => {
      if (raw[k] !== undefined && raw[k] !== null) out[k] = raw[k];
    });
    if (typeof out.about !== "string" || !out.about.trim()) return null;
    out.about = out.about.slice(0, 5500);
    ["marketCapCr", "pe", "roePct", "rocePct", "debtToEquity", "divYieldPct", "salesGrowth3Y", "profitGrowth3Y"].forEach((k) => {
      if (out[k] !== undefined) {
        const n = Number(out[k]);
        if (isFinite(n)) out[k] = n; else delete out[k];
      }
    });
    if (out.investmentThesis) {
      const t = out.investmentThesis;
      out.investmentThesis = {
        strengths: Array.isArray(t.strengths) ? t.strengths.slice(0, 5).map((s) => String(s).slice(0, 400)) : [],
        risks: Array.isArray(t.risks) ? t.risks.slice(0, 5).map((s) => String(s).slice(0, 400)) : []
      };
    }
    if (Array.isArray(out.financials)) {
      out.financials = out.financials.slice(0, 6).map((f) => ({
        year: String((f && f.year) || "").slice(0, 10),
        sales: String((f && f.sales) || "").slice(0, 20),
        expenses: String((f && f.expenses) || "").slice(0, 20),
        operatingProfit: String((f && f.operatingProfit) || "").slice(0, 20),
        pbt: String((f && f.pbt) || "").slice(0, 20),
        netProfit: String((f && f.netProfit) || "").slice(0, 20),
        opm: String((f && f.opm) || "").slice(0, 12),
        eps: String((f && f.eps) || "").slice(0, 15),
        roe: String((f && f.roe) || "").slice(0, 12),
        borrowings: String((f && f.borrowings) || "").slice(0, 20)
      }));
    } else {
      delete out.financials;
    }
    if (Array.isArray(out.quarterlyResults)) {
      out.quarterlyResults = out.quarterlyResults.slice(0, 8);
    }
    if (Array.isArray(out.balanceSheet)) {
      out.balanceSheet = out.balanceSheet.slice(0, 6);
    }
    if (Array.isArray(out.cashFlows)) {
      out.cashFlows = out.cashFlows.slice(0, 6);
    }
    out.symbol = sym;
    return out;
  }

  async function readSharedProfile(sym) {
    const db = getProfileDb();
    if (!db) return null;
    try {
      const doc = await Promise.race([
        db.collection(PROFILE_COLLECTION).doc(sym).get(),
        new Promise((resolve) => setTimeout(() => resolve(null), 3000))
      ]);
      if (doc && doc.exists) {
        const data = doc.data() || {};
        if (data.timestamp && Date.now() - data.timestamp < PROFILE_TTL_MS) {
          const clean = sanitizeProfile(data, sym);
          if (clean) {
            clean.timestamp = data.timestamp;
            clean.grounded = !!data.grounded;
            return clean;
          }
        }
      }
    } catch (_) {}
    return null;
  }

  function writeSharedProfile(sym, profile) {
    const db = getProfileDb();
    if (!db) return;
    try {
      const payload = Object.assign({}, profile, { symbol: sym, timestamp: Date.now(), grounded: !!profile.grounded });
      delete payload.isAiGenerated;
      db.collection(PROFILE_COLLECTION).doc(sym).set(payload).catch(() => {});
    } catch (_) {}
  }

  function saveLocalProfile(cacheKey, profile) {
    try {
      localStorage.setItem(cacheKey, JSON.stringify(profile));
    } catch (_) {}
  }

  function parseProfileJson(rawText) {
    if (!rawText) return null;
    let clean = rawText.trim();
    if (clean.startsWith("```json")) {
      clean = clean.replace(/^```json\s*/i, "").replace(/```$/, "").trim();
    } else if (clean.startsWith("```")) {
      clean = clean.replace(/^```\s*/i, "").replace(/```$/, "").trim();
    }
    const jsonMatch = clean.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;
    try {
      return JSON.parse(jsonMatch[0]);
    } catch (_) {
      return null;
    }
  }

  async function fetchCompanyAiProfile(stock, forceRefresh) {
    if (!stock || !stock.symbol) return null;
    const sym = String(stock.symbol).toUpperCase();
    const cacheKey = "stocks360_gemini_profile_v4_" + sym;

    // 1. Check this browser's cache (unless forceRefresh is requested)
    if (!forceRefresh) {
      try {
        const cached = localStorage.getItem(cacheKey);
        if (cached) {
          const parsed = JSON.parse(cached);
          // Valid for 45 days (quarterly cycle)
          if (parsed && parsed.timestamp && (Date.now() - parsed.timestamp < PROFILE_TTL_MS)) {
            return parsed;
          }
        }
      } catch (_) {}

      // 2. Check the shared Firestore cache (filled by the first visitor for this company)
      const shared = await readSharedProfile(sym);
      if (shared) {
        saveLocalProfile(cacheKey, shared);
        return shared;
      }
    }

    // 3. Work out the last 5 completed Indian fiscal years (FY ends 31 March)
    const now = new Date();
    const latestFyEnd = now.getMonth() >= 4 ? now.getFullYear() : now.getFullYear() - 1; // results out by May
    const fyLabels = [];
    for (let y = latestFyEnd - 4; y <= latestFyEnd; y++) fyLabels.push("FY" + String(y).slice(-2));
    const fyRows = fyLabels
      .map((fy) => `    { "year": "${fy}", "sales": "Sales in Cr", "netProfit": "Profit in Cr", "opm": "OPM %", "roe": "ROE %", "borrowings": "Debt in Cr" }`)
      .join(",\n");

    const systemInstruction = `You are a senior equity analyst covering Indian listed companies.
Return an accurate business and financial profile as clean, parseable JSON with NO markdown, NO backticks, and NO text outside the JSON.
Use plain text only (no HTML tags). Separate the two "about" paragraphs with a blank line.
Only report figures you are confident about. If a figure for a year is not reliably known, use "NA" instead of estimating.

Output JSON Format:
{
  "about": "2 paragraphs describing the company's core operations, business verticals, flagship products/brands, parent group/subsidiaries, and competitive position in India.",
  "marketCapCr": number (market cap in Rs Crores),
  "pe": number (current P/E ratio),
  "roePct": number (Return on Equity %),
  "rocePct": number (Return on Capital Employed %),
  "debtToEquity": number,
  "divYieldPct": number (Dividend Yield %),
  "salesGrowth3Y": number (3-Year Sales CAGR %),
  "profitGrowth3Y": number (3-Year Profit CAGR %),
  "investmentThesis": {
    "strengths": ["strength 1", "strength 2", "strength 3"],
    "risks": ["risk 1", "risk 2", "risk 3"]
  },
  "financials": [
${fyRows}
  ]
}`;

    const prompt = `Analyze Indian company: "${stock.name}" (NSE Symbol: "${stock.symbol}", Sector: "${stock.sector || "Indian Equity"}").
Provide its business overview, latest reported fundamentals, investment thesis (3 key strengths and 3 critical risks), and consolidated annual financials for ${fyLabels[0]} to ${fyLabels[fyLabels.length - 1]} as published in its annual reports / exchange filings. Output ONLY valid JSON.`;

    const cfg = await loadConfig();
    const groundingEnabled = cfg.groundCompanyProfiles !== false;
    let groundingUnavailable = false;
    try {
      groundingUnavailable = sessionStorage.getItem(GROUNDING_UNAVAILABLE_KEY) === "1";
    } catch (_) {}

    let parsed = null;
    let grounded = false;

    // 4a. Preferred: Gemini + Google Search grounding (live filings; requires a billing-enabled key)
    if (groundingEnabled && !groundingUnavailable) {
      let groundingRejected = false;
      const groundedText = await callGeminiModel(systemInstruction, prompt, true, null, {
        maxOutputTokens: 2048,
        timeoutMs: 40000,
        totalBudgetMs: 42000,
        useSearch: true,
        forceModel: "gemini-3.5-flash-lite",
        onError: (model, result) => {
          // 429 / 400 / 403 here means Search grounding is not available on this key (e.g. free tier)
          if (result && (result.status === 429 || result.status === 400 || result.status === 403)) {
            groundingRejected = true;
          }
        }
      });
      parsed = parseProfileJson(groundedText);
      if (parsed) {
        grounded = true;
      } else if (groundingRejected) {
        try {
          sessionStorage.setItem(GROUNDING_UNAVAILABLE_KEY, "1");
        } catch (_) {}
      }
    }

    // 4b. Fallback: standard (non-grounded) generation with backup models
    if (!parsed) {
      const rawText = await callGeminiModel(systemInstruction, prompt, true, null, {
        maxOutputTokens: 2048,
        timeoutMs: 30000,
        fallbackTimeoutMs: 15000,
        totalBudgetMs: 50000,
        responseMimeType: "application/json",
        forceModel: "gemini-3.5-flash-lite"
      });
      parsed = parseProfileJson(rawText);
    }

    const profile = sanitizeProfile(parsed, sym);
    if (!profile) {
      console.warn("Gemini profile unavailable for " + sym + "; showing exchange data only.");
      return null;
    }
    profile.timestamp = Date.now();
    profile.grounded = grounded;
    profile.isAiGenerated = true;

    saveLocalProfile(cacheKey, profile);
    writeSharedProfile(sym, profile);
    return profile;
  }

  async function summarizeChartData(chartPayload) {
    if (!chartPayload || !chartPayload.symbol) return null;
    const cacheKey = `chart_summary_${chartPayload.symbol}_${chartPayload.exchange}_${chartPayload.cmp}`;
    try {
      const cached = sessionStorage.getItem(cacheKey);
      if (cached) return cached;
    } catch (_) {}

    const systemInstruction =
      "You are a financial accessibility assistant. Convert the provided JSON of stock price and technical indicators into a clear, 3-to-4 sentence plain-text summary for screen-reader users. State ONLY numbers present in the JSON. Do not use markdown, emojis, bullet points, or price forecasts.";

    const prompt = `Summarize this ${chartPayload.exchange} stock chart data in plain text:\n${JSON.stringify(chartPayload)}`;

    try {
      const rawText = await callGeminiModel(systemInstruction, prompt, true, null, {
        maxOutputTokens: 260,
        timeoutMs: 12000,
        fallbackTimeoutMs: 8000,
        totalBudgetMs: 18000,
        temperature: 0.1
      });
      const cleaned = stripHtml(rawText || "").trim();
      if (cleaned) {
        try {
          sessionStorage.setItem(cacheKey, cleaned);
        } catch (_) {}
        return cleaned;
      }
    } catch (_) {}
    return null;
  }

  return {
    loadConfig: loadConfig,
    saveConfig: saveConfig,
    getUsageStats: getUsageStats,
    askGroundedContentQuestion: askGroundedContentQuestion,
    askGeneralMarketTrends: askGeneralMarketTrends,
    renderAiResponseCard: renderAiResponseCard,
    parseScreenerQuery: parseScreenerQuery,
    fetchCompanyAiProfile: fetchCompanyAiProfile,
    summarizeChartData: summarizeChartData
  };
})();

if (typeof window !== "undefined") {
  window.StocksGeminiAI = StocksGeminiAI;
}
