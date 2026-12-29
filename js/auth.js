/**
 * Stocks 360 - Authentication & User Security Manager (auth.js)
 * Provides accessible Sign-In / Sign-Up with:
 * - Google Sign-In (Firebase Auth)
 * - Email / Password registration & login
 * - Safe user data storage in Firebase Firestore & Auth
 * - Full WCAG AA/AAA keyboard and screen-reader accessibility
 */

const StocksAuth = (function () {
  let currentUser = null;
  const authListeners = [];

  function getStoredUser() {
    try {
      const raw = localStorage.getItem("stocks360_active_user");
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function setStoredUser(userObj) {
    currentUser = userObj;
    try {
      if (userObj) {
        localStorage.setItem("stocks360_active_user", JSON.stringify(userObj));
      } else {
        localStorage.removeItem("stocks360_active_user");
      }
    } catch (_) {}
    notifyListeners();
    updateNavAuthUI();
  }

  function notifyListeners() {
    authListeners.forEach((fn) => {
      try {
        fn(currentUser);
      } catch (e) {
        console.error("Auth listener error:", e);
      }
    });
  }

  function init() {
    currentUser = getStoredUser();

    if (typeof firebase !== "undefined" && firebase.apps && firebase.apps.length > 0 && typeof firebase.auth === "function") {
      try {
        firebase.auth().onAuthStateChanged((fbUser) => {
          if (fbUser) {
            const userObj = {
              uid: fbUser.uid,
              displayName: fbUser.displayName || fbUser.email.split("@")[0],
              email: fbUser.email,
              photoURL: fbUser.photoURL || null,
              providerId: fbUser.providerData[0] ? fbUser.providerData[0].providerId : "password"
            };
            setStoredUser(userObj);
            syncUserToFirestore(userObj);
            loadUserProfileFromFirestore(userObj.uid);
            flushPendingWatchlistAction();
          } else {
            // Keep local guest if user previously signed in locally, or clear
            if (currentUser && currentUser.isGuest) {
              // keep guest
            } else {
              setStoredUser(null);
            }
          }
        });
      } catch (err) {
        console.warn("StocksAuth: Firebase auth listener error:", err);
      }
    }

    ensureAuthModalDOM();
    updateNavAuthUI();
  }

  async function syncUserToFirestore(userObj) {
    if (!userObj || !userObj.uid) return;
    if (typeof StocksFirebase !== "undefined" && StocksFirebase.isReady()) {
      try {
        await StocksFirebase.getDb()
          .collection("users")
          .doc(userObj.uid)
          .set(
            {
              uid: userObj.uid,
              displayName: userObj.displayName,
              email: userObj.email,
              photoURL: userObj.photoURL,
              providerId: userObj.providerId,
              lastLoginAt: Date.now()
            },
            { merge: true }
          );
      } catch (e) {
        console.warn("Failed to sync user profile to Firestore:", e);
      }
    }
  }

  // ---------- WATCHLIST & SUBSCRIPTION STORE (PER-USER FIRESTORE + LOCALSTORAGE) ----------
  let pendingWatchlistAction = null;

  function getWatchlistStorageKey(uid) {
    return `stocks360_user_watchlist_${uid || "guest"}`;
  }

  function getSubscriptionStorageKey(uid) {
    return `stocks360_user_subscription_${uid || "guest"}`;
  }

  function readLocalWatchlist(uid) {
    try {
      const raw = localStorage.getItem(getWatchlistStorageKey(uid));
      const parsed = raw ? JSON.parse(raw) : null;
      return {
        stocks: Array.isArray(parsed && parsed.stocks) ? parsed.stocks : [],
        mutualFunds: Array.isArray(parsed && parsed.mutualFunds) ? parsed.mutualFunds : []
      };
    } catch (_) {
      return { stocks: [], mutualFunds: [] };
    }
  }

  function writeLocalWatchlist(uid, wl) {
    try {
      localStorage.setItem(getWatchlistStorageKey(uid), JSON.stringify(wl));
    } catch (_) {}
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new CustomEvent("stocks360:watchlist", { detail: wl }));
    }
  }

  async function syncWatchlistToWorker(wl) {
    try {
      if (typeof firebase === "undefined" || !firebase.auth || !firebase.auth().currentUser) return;
      const idToken = await firebase.auth().currentUser.getIdToken();
      if (!idToken) return;
      const symbols = [];
      (wl && Array.isArray(wl.stocks) ? wl.stocks : []).forEach((s) => {
        if (s && s.symbol) symbols.push(String(s.symbol).trim().toUpperCase());
        if (s && s.bseCode) symbols.push(String(s.bseCode).trim().toUpperCase());
      });
      await fetch("https://stocks360-quotes.stocks360-app.workers.dev/api/watchlist-sync", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify({ symbols })
      });
    } catch (_) {}
  }

  async function saveWatchlistToFirestore(uid, wl) {
    if (!uid || typeof StocksFirebase === "undefined" || !StocksFirebase.isReady()) return;
    try {
      await StocksFirebase.getDb()
        .collection("users")
        .doc(uid)
        .set({ watchlist: wl, watchlistUpdatedAt: Date.now() }, { merge: true });
      syncWatchlistToWorker(wl);
    } catch (e) {
      console.warn("Failed to sync watchlist to Firestore:", e);
    }
  }

  async function loadUserProfileFromFirestore(uid) {
    if (!uid || typeof StocksFirebase === "undefined" || !StocksFirebase.isReady()) return;
    try {
      const snap = await StocksFirebase.getDb().collection("users").doc(uid).get();
      if (!snap.exists) return;
      const data = snap.data() || {};
      if (data.watchlist && (Array.isArray(data.watchlist.stocks) || Array.isArray(data.watchlist.mutualFunds))) {
        const local = readLocalWatchlist(uid);
        const stockMap = new Map();
        [...(data.watchlist.stocks || []), ...local.stocks].forEach((s) => {
          if (s && s.symbol) stockMap.set(String(s.symbol).toUpperCase(), s);
        });
        const mfMap = new Map();
        [...(data.watchlist.mutualFunds || []), ...local.mutualFunds].forEach((m) => {
          if (m && m.schemeCode) mfMap.set(String(m.schemeCode), m);
        });
        const merged = { stocks: Array.from(stockMap.values()), mutualFunds: Array.from(mfMap.values()) };
        writeLocalWatchlist(uid, merged);
        syncWatchlistToWorker(merged);
      }
      if (data.subscription) {
        try {
          localStorage.setItem(getSubscriptionStorageKey(uid), JSON.stringify(data.subscription));
        } catch (_) {}
        if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
          window.dispatchEvent(new CustomEvent("stocks360:subscription", { detail: data.subscription }));
        }
      }
    } catch (e) {
      console.warn("Failed to load user profile from Firestore:", e);
    }
  }

  function getWatchlist() {
    if (!currentUser || !currentUser.uid) return { stocks: [], mutualFunds: [] };
    return readLocalWatchlist(currentUser.uid);
  }

  function isStockWatched(symbol) {
    if (!currentUser || !currentUser.uid || !symbol) return false;
    const sym = String(symbol).trim().toUpperCase();
    return readLocalWatchlist(currentUser.uid).stocks.some((s) => String(s.symbol).toUpperCase() === sym);
  }

  function isMfWatched(schemeCode) {
    if (!currentUser || !currentUser.uid || !schemeCode) return false;
    const code = String(schemeCode).trim();
    return readLocalWatchlist(currentUser.uid).mutualFunds.some((m) => String(m.schemeCode) === code);
  }

  function toggleStockWatchlist(stockObj, forceAdd = false) {
    if (!currentUser || !currentUser.uid) {
      pendingWatchlistAction = { type: "stock", item: stockObj };
      showAuthModal("signin");
      return { signedIn: false, watched: false };
    }
    const sym = String((stockObj && stockObj.symbol) || "").trim().toUpperCase();
    if (!sym) return { signedIn: true, watched: false };
    const wl = readLocalWatchlist(currentUser.uid);
    const idx = wl.stocks.findIndex((s) => String(s.symbol).toUpperCase() === sym);
    let watched = false;
    if (idx > -1 && !forceAdd) {
      wl.stocks.splice(idx, 1);
      watched = false;
    } else if (idx === -1) {
      wl.stocks.unshift({
        symbol: sym,
        name: String(stockObj.name || sym),
        exchange: String(stockObj.exchanges || stockObj.exchange || "NSE"),
        bseCode: String(stockObj.bseCode || ""),
        addedAt: Date.now()
      });
      watched = true;
    } else {
      watched = true;
    }
    writeLocalWatchlist(currentUser.uid, wl);
    saveWatchlistToFirestore(currentUser.uid, wl);
    return { signedIn: true, watched };
  }

  function toggleMfWatchlist(mfObj, forceAdd = false) {
    if (!currentUser || !currentUser.uid) {
      pendingWatchlistAction = { type: "mf", item: mfObj };
      showAuthModal("signin");
      return { signedIn: false, watched: false };
    }
    const code = String((mfObj && mfObj.schemeCode) || "").trim();
    if (!code) return { signedIn: true, watched: false };
    const wl = readLocalWatchlist(currentUser.uid);
    const idx = wl.mutualFunds.findIndex((m) => String(m.schemeCode) === code);
    let watched = false;
    if (idx > -1 && !forceAdd) {
      wl.mutualFunds.splice(idx, 1);
      watched = false;
    } else if (idx === -1) {
      wl.mutualFunds.unshift({
        schemeCode: code,
        name: String(mfObj.name || mfObj.shortName || code),
        shortName: String(mfObj.shortName || mfObj.name || code),
        category: String(mfObj.category || ""),
        fundHouse: String(mfObj.fundHouse || ""),
        addedAt: Date.now()
      });
      watched = true;
    } else {
      watched = true;
    }
    writeLocalWatchlist(currentUser.uid, wl);
    saveWatchlistToFirestore(currentUser.uid, wl);
    return { signedIn: true, watched };
  }

  function flushPendingWatchlistAction() {
    if (!pendingWatchlistAction || !currentUser || !currentUser.uid) return;
    const action = pendingWatchlistAction;
    pendingWatchlistAction = null;
    if (action.type === "stock") toggleStockWatchlist(action.item, true);
    else if (action.type === "mf") toggleMfWatchlist(action.item, true);
  }

  function getSubscription() {
    const fallback = {
      planName: "Stocks 360 Free",
      costLabel: "₹0 / year",
      status: "Free Tier",
      activatedAt: null,
      endsAt: null
    };
    if (!currentUser || !currentUser.uid) return fallback;
    try {
      const raw = localStorage.getItem(getSubscriptionStorageKey(currentUser.uid));
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && parsed.planName ? { ...fallback, ...parsed } : fallback;
    } catch (_) {
      return fallback;
    }
  }

  // ---------- MODAL DOM INJECTION ----------
  function ensureAuthModalDOM() {
    if (document.getElementById("stocks360-auth-modal")) return;

    const modal = document.createElement("div");
    modal.id = "stocks360-auth-modal";
    modal.className = "stocks360-modal-overlay";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "auth-modal-title");
    modal.hidden = true;
    modal.style.display = "none";

    modal.innerHTML = `
      <div class="stocks360-modal-card" tabindex="-1">
        <button type="button" class="modal-close-btn" id="auth-modal-close" aria-label="Close authentication dialog">&times;</button>
        
        <div class="modal-header">
          <div class="brand-badge-small">
            <span class="pulse-dot"></span> Stocks 360 Account
          </div>
          <h2 id="auth-modal-title" style="margin-top: 8px; font-size: 1.45rem;">Sign In to Stocks 360</h2>
          <p id="auth-modal-sub" class="modal-subtitle" style="color: #64748b; font-size: 0.92rem; margin-top: 4px;">
            Track your stocks, mutual funds, and screeners.
          </p>
        </div>

        <div id="auth-modal-alert" class="auth-alert" role="alert" hidden></div>

        <!-- MODE TABS: SIGN IN VS CREATE ACCOUNT -->
        <div role="tablist" aria-label="Account mode" style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-top: 14px; background: #f1f5f9; padding: 4px; border-radius: 8px;">
          <button type="button" role="tab" id="auth-tab-signin" aria-selected="true" style="padding: 8px 10px; border-radius: 6px; border: none; font-weight: 700; cursor: pointer; background: #ffffff; color: #0f172a; box-shadow: 0 1px 2px rgba(0,0,0,0.06);">
            Sign In
          </button>
          <button type="button" role="tab" id="auth-tab-signup" aria-selected="false" style="padding: 8px 10px; border-radius: 6px; border: none; font-weight: 600; cursor: pointer; background: transparent; color: #475569;">
            Create Account
          </button>
        </div>

        <!-- SOCIAL SIGN-IN PROVIDERS -->
        <div class="social-auth-group" style="display: flex; flex-direction: column; gap: 10px; margin: 18px 0 16px 0;">
          <button type="button" class="btn-social btn-google" id="btn-auth-google">
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
              <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
              <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
              <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
            </svg>
            <span>Continue with Google</span>
          </button>
          
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 8px;">
            <button type="button" class="btn-social btn-apple" id="btn-auth-apple">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 6.37c.66-.82 1.11-1.96.99-3.1-.96.04-2.12.64-2.8 1.44-.61.71-1.14 1.87-1 2.98 1.07.08 2.16-.53 2.81-1.32z"/>
              </svg>
              <span>Sign in with Apple</span>
            </button>
            <button type="button" class="btn-social btn-facebook" id="btn-auth-facebook">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="#1877F2" aria-hidden="true">
                <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>
              </svg>
              <span>Sign in with Facebook</span>
            </button>
          </div>
        </div>

        <div class="auth-divider">
          <span>or with email</span>
        </div>

        <!-- EMAIL AUTH FORM -->
        <form id="auth-email-form" style="margin-top: 14px;">
          <div class="form-group" id="auth-group-name" hidden>
            <label for="auth-input-name">Your Full Name</label>
            <input type="text" id="auth-input-name" placeholder="e.g. Ramesh Sharma" autocomplete="name">
          </div>

          <div class="form-group">
            <label for="auth-input-email">Email Address <span class="required">*</span></label>
            <input type="email" id="auth-input-email" required placeholder="name@example.com" autocomplete="email">
          </div>

          <div class="form-group">
            <label for="auth-input-password">Password <span class="required">*</span></label>
            <input type="password" id="auth-input-password" required placeholder="At least 6 characters" minlength="6" autocomplete="current-password">
          </div>

          <button type="submit" class="btn-primary large" id="auth-submit-btn" style="width: 100%; margin-top: 10px;">
            Sign In
          </button>
        </form>

        <div class="auth-switch-box" style="margin-top: 16px; text-align: center; font-size: 0.92rem; color: #64748b;">
          <span id="auth-switch-text">Don't have an account yet?</span>
          <button type="button" id="auth-toggle-mode-btn" class="text-link-btn" style="font-weight: 700; color: #2563eb; background: none; border: none; cursor: pointer; padding: 4px;">
            Create an Account
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    // Event listeners
    const closeBtn = document.getElementById("auth-modal-close");
    closeBtn.addEventListener("click", closeAuthModal);

    modal.addEventListener("click", (e) => {
      if (e.target === modal) closeAuthModal();
    });

    document.addEventListener("keydown", (e) => {
      if ((e.key === "Escape" || e.key === "Esc") && !modal.hidden) {
        closeAuthModal();
      }
    });

    // Provider buttons
    document.getElementById("btn-auth-google").addEventListener("click", signInWithGoogle);
    document.getElementById("btn-auth-apple").addEventListener("click", signInWithApple);
    document.getElementById("btn-auth-facebook").addEventListener("click", signInWithFacebook);

    // Mode toggle (Sign In vs Sign Up)
    let isSignUpMode = false;
    const toggleBtn = document.getElementById("auth-toggle-mode-btn");
    const tabSignin = document.getElementById("auth-tab-signin");
    const tabSignup = document.getElementById("auth-tab-signup");
    const titleEl = document.getElementById("auth-modal-title");
    const nameGroup = document.getElementById("auth-group-name");
    const submitBtn = document.getElementById("auth-submit-btn");
    const switchText = document.getElementById("auth-switch-text");

    function applyAuthModalMode(signUp) {
      isSignUpMode = !!signUp;
      if (tabSignin && tabSignup) {
        tabSignin.setAttribute("aria-selected", isSignUpMode ? "false" : "true");
        tabSignup.setAttribute("aria-selected", isSignUpMode ? "true" : "false");
        tabSignin.style.background = isSignUpMode ? "transparent" : "#ffffff";
        tabSignin.style.color = isSignUpMode ? "#475569" : "#0f172a";
        tabSignin.style.fontWeight = isSignUpMode ? "600" : "700";
        tabSignup.style.background = isSignUpMode ? "#ffffff" : "transparent";
        tabSignup.style.color = isSignUpMode ? "#0f172a" : "#475569";
        tabSignup.style.fontWeight = isSignUpMode ? "700" : "600";
      }
      if (isSignUpMode) {
        titleEl.textContent = "Create Your Stocks 360 Account";
        nameGroup.hidden = false;
        submitBtn.textContent = "Create Account & Sign In";
        switchText.textContent = "Already have an account?";
        toggleBtn.textContent = "Sign In here";
      } else {
        titleEl.textContent = "Sign In to Stocks 360";
        nameGroup.hidden = true;
        submitBtn.textContent = "Sign In";
        switchText.textContent = "Don't have an account yet?";
        toggleBtn.textContent = "Create an Account";
      }
    }

    if (tabSignin) tabSignin.addEventListener("click", () => applyAuthModalMode(false));
    if (tabSignup) tabSignup.addEventListener("click", () => applyAuthModalMode(true));
    toggleBtn.addEventListener("click", () => applyAuthModalMode(!isSignUpMode));
    modal._applyAuthMode = applyAuthModalMode;

    // Email form submit
    document.getElementById("auth-email-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = document.getElementById("auth-input-email").value.trim();
      const password = document.getElementById("auth-input-password").value;
      const name = document.getElementById("auth-input-name").value.trim();

      if (!email || !password) return;

      submitBtn.disabled = true;
      submitBtn.textContent = "Authenticating...";

      try {
        if (isSignUpMode) {
          await signUpWithEmail(name, email, password);
        } else {
          await signInWithEmail(email, password);
        }
        closeAuthModal();
      } catch (err) {
        showModalAlert(err.message || "Authentication failed. Please verify credentials.");
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = isSignUpMode ? "Create Account & Sign In" : "Sign In";
      }
    });
  }

  function showModalAlert(msg) {
    const el = document.getElementById("auth-modal-alert");
    if (!el) return;
    el.hidden = false;
    el.textContent = msg;
    el.style.display = "block";
  }

  function hideModalAlert() {
    const el = document.getElementById("auth-modal-alert");
    if (el) {
      el.hidden = true;
      el.style.display = "none";
      el.textContent = "";
    }
  }

  let lastFocusedBeforeModal = null;

  function showAuthModal(mode) {
    ensureAuthModalDOM();
    const modal = document.getElementById("stocks360-auth-modal");
    if (!modal) return;
    lastFocusedBeforeModal = document.activeElement;
    hideModalAlert();
    modal.hidden = false;
    modal.style.display = "flex";
    modal.classList.add("open");

    if (typeof modal._applyAuthMode === "function") {
      modal._applyAuthMode(mode === "signup");
    }

    const focusTarget =
      document.getElementById(mode === "signup" ? "auth-tab-signup" : "auth-tab-signin") ||
      document.getElementById("auth-input-email") ||
      modal.querySelector(".stocks360-modal-card");
    if (focusTarget && typeof focusTarget.focus === "function") {
      setTimeout(() => focusTarget.focus(), 30);
    }
  }

  function closeAuthModal() {
    const modal = document.getElementById("stocks360-auth-modal");
    if (modal) {
      modal.hidden = true;
      modal.style.display = "none";
      modal.classList.remove("open");
    }
    if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === "function") {
      try { lastFocusedBeforeModal.focus(); } catch (_) {}
      lastFocusedBeforeModal = null;
    }
  }

  // ---------- AUTH ACTIONS ----------
  async function signInWithOAuthPopup(buildProvider, providerId, providerLabel) {
    if (typeof firebase !== "undefined" && firebase.apps && firebase.apps.length > 0 && typeof firebase.auth === "function") {
      try {
        const provider = buildProvider();
        const res = await firebase.auth().signInWithPopup(provider);
        if (res && res.user) {
          const fallbackName = res.user.email ? res.user.email.split("@")[0] : providerLabel + " User";
          const userObj = {
            uid: res.user.uid,
            displayName: res.user.displayName || fallbackName,
            email: res.user.email || "",
            photoURL: res.user.photoURL,
            providerId: providerId
          };
          setStoredUser(userObj);
          syncUserToFirestore(userObj);
          closeAuthModal();
        }
      } catch (err) {
        if (err && (err.code === "auth/popup-closed-by-user" || err.code === "auth/cancelled-popup-request")) {
          return;
        }
        if (err && err.code === "auth/operation-not-allowed") {
          showModalAlert(providerLabel + " Sign-In is not enabled yet in Firebase Console. Please sign in with Google or Email for now.");
        } else {
          showModalAlert((err && err.message) || providerLabel + " Sign-In failed. Please try again.");
        }
      }
    } else {
      // Fallback demo account for local sandbox preview
      const demoUser = {
        uid: "user_demo_" + Date.now().toString(36),
        displayName: "Demo Investor",
        email: "investor@stocks360.local",
        photoURL: null,
        providerId: providerId,
        isGuest: true
      };
      setStoredUser(demoUser);
      closeAuthModal();
    }
  }

  function signInWithGoogle() {
    return signInWithOAuthPopup(() => new firebase.auth.GoogleAuthProvider(), "google.com", "Google");
  }

  function signInWithApple() {
    return signInWithOAuthPopup(() => {
      const provider = new firebase.auth.OAuthProvider("apple.com");
      provider.addScope("email");
      provider.addScope("name");
      return provider;
    }, "apple.com", "Apple");
  }

  function signInWithFacebook() {
    return signInWithOAuthPopup(() => new firebase.auth.FacebookAuthProvider(), "facebook.com", "Facebook");
  }

  async function signInWithEmail(email, password) {
    if (typeof firebase !== "undefined" && firebase.apps && firebase.apps.length > 0 && typeof firebase.auth === "function") {
      const cred = await firebase.auth().signInWithEmailAndPassword(email, password);
      if (cred && cred.user) {
        const userObj = {
          uid: cred.user.uid,
          displayName: cred.user.displayName || cred.user.email.split("@")[0],
          email: cred.user.email,
          photoURL: cred.user.photoURL,
          providerId: "password"
        };
        setStoredUser(userObj);
        syncUserToFirestore(userObj);
      }
    } else {
      const demoUser = {
        uid: "user_" + btoa(email).slice(0, 10),
        displayName: email.split("@")[0],
        email: email,
        photoURL: null,
        providerId: "password"
      };
      setStoredUser(demoUser);
    }
  }

  async function signUpWithEmail(name, email, password) {
    if (typeof firebase !== "undefined" && firebase.apps && firebase.apps.length > 0 && typeof firebase.auth === "function") {
      const cred = await firebase.auth().createUserWithEmailAndPassword(email, password);
      if (cred && cred.user) {
        if (name && cred.user.updateProfile) {
          await cred.user.updateProfile({ displayName: name });
        }
        const userObj = {
          uid: cred.user.uid,
          displayName: name || email.split("@")[0],
          email: cred.user.email,
          photoURL: null,
          providerId: "password"
        };
        setStoredUser(userObj);
        syncUserToFirestore(userObj);
      }
    } else {
      const demoUser = {
        uid: "user_" + btoa(email).slice(0, 10),
        displayName: name || email.split("@")[0],
        email: email,
        photoURL: null,
        providerId: "password"
      };
      setStoredUser(demoUser);
    }
  }

  async function signOut() {
    if (typeof firebase !== "undefined" && firebase.apps && firebase.apps.length > 0 && typeof firebase.auth === "function") {
      try {
        await firebase.auth().signOut();
      } catch (_) {}
    }
    setStoredUser(null);
  }

  function requireAuth(onAuthenticatedCallback) {
    if (currentUser) {
      if (typeof onAuthenticatedCallback === "function") {
        onAuthenticatedCallback(currentUser);
      }
      return true;
    }

    showAuthModal("signin");
    const unsubscribe = onAuthStateChanged((user) => {
      if (user) {
        unsubscribe();
        if (typeof onAuthenticatedCallback === "function") {
          onAuthenticatedCallback(user);
        }
      }
    });
    return false;
  }

  function onAuthStateChanged(cb) {
    authListeners.push(cb);
    return () => {
      const idx = authListeners.indexOf(cb);
      if (idx > -1) authListeners.splice(idx, 1);
    };
  }

  // ---------- TOP NAV UI UPDATER ----------
  function updateNavAuthUI() {
    updateAdminAsk360Visibility();
    const authContainer = document.getElementById("nav-auth-container");
    if (!authContainer) return;

    if (currentUser) {
      const initial = (currentUser.displayName || currentUser.email || "U").charAt(0).toUpperCase();
      authContainer.innerHTML = `
        <div class="user-profile-menu">
          <button type="button" id="user-profile-btn" class="user-pill-btn" aria-expanded="false" aria-haspopup="true">
            <span class="user-avatar-badge">${initial}</span>
            <span class="user-name-label">${escapeHtml(currentUser.displayName || "Investor")}</span>
          </button>
          <div id="user-profile-dropdown" class="user-dropdown-card" hidden>
            <div class="user-dropdown-info">
              <strong>${escapeHtml(currentUser.displayName || "Investor")}</strong>
              <small>${escapeHtml(currentUser.email || "")}</small>
            </div>
            <hr style="margin: 8px 0; border: none; border-top: 1px solid #e2e8f0;">
            <a href="profile.html" class="dropdown-link">My Profile</a>
            <button type="button" id="user-signout-btn" class="dropdown-link-btn" style="color: #dc2626;">Sign Out</button>
          </div>
        </div>
      `;

      const pBtn = document.getElementById("user-profile-btn");
      const drop = document.getElementById("user-profile-dropdown");
      const outBtn = document.getElementById("user-signout-btn");

      if (pBtn && drop) {
        pBtn.addEventListener("click", () => {
          const isClosed = drop.hidden;
          drop.hidden = !isClosed;
          pBtn.setAttribute("aria-expanded", isClosed ? "true" : "false");
        });
      }

      if (outBtn) {
        outBtn.addEventListener("click", () => {
          signOut();
        });
      }
    } else {
      authContainer.innerHTML = `
        <button type="button" class="btn-signin-nav" id="btn-top-signin" aria-haspopup="dialog">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="margin-right: 5px;">
            <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"></path>
            <polyline points="10 17 15 12 10 7"></polyline>
            <line x1="15" y1="12" x2="3" y2="12"></line>
          </svg>
          Sign In
        </button>
      `;

      const signBtn = document.getElementById("btn-top-signin");
      if (signBtn) {
        signBtn.addEventListener("click", () => showAuthModal("signin"));
      }
    }
  }

  function isAdminUser() {
    return Boolean(
      currentUser &&
      !currentUser.isGuest &&
      currentUser.email &&
      String(currentUser.email).trim().toLowerCase() === "gowrishankar7778@gmail.com"
    );
  }

  function updateAdminAsk360Visibility() {
    // Hidden for all users as of now; change `false` to `isAdminUser()` or `true` to restore.
    const allowed = false;
    document.querySelectorAll(".stock360-ai-section, #learn-ask360-btn, #detail-ask360-btn, #nl-ask360-btn").forEach((el) => {
      el.hidden = !allowed;
      if (allowed) el.removeAttribute("hidden");
      else el.setAttribute("hidden", "");
    });
    if (!allowed) {
      document.querySelectorAll("#home-ask360-drawer, #learn-ask360-box, #detail-ask360-box, #nl-ask360-box").forEach((box) => {
        box.hidden = true;
        box.setAttribute("hidden", "");
      });
    }
    const adminPayAllowed = isAdminUser();
    document.querySelectorAll(".admin-only-payment-nav, .admin-only-learn-nav").forEach((el) => {
      el.hidden = !adminPayAllowed;
      if (adminPayAllowed) el.removeAttribute("hidden");
      else el.setAttribute("hidden", "");
    });
  }

  function escapeHtml(str) {
    if (!str) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  return {
    init: init,
    getCurrentUser: () => currentUser,
    requireAuth: requireAuth,
    showAuthModal: showAuthModal,
    closeAuthModal: closeAuthModal,
    signInWithGoogle: signInWithGoogle,
    signInWithEmail: signInWithEmail,
    signUpWithEmail: signUpWithEmail,
    signOut: signOut,
    onAuthStateChanged: onAuthStateChanged,
    updateNavAuthUI: updateNavAuthUI,
    getWatchlist: getWatchlist,
    isStockWatched: isStockWatched,
    isMfWatched: isMfWatched,
    toggleStockWatchlist: toggleStockWatchlist,
    toggleMfWatchlist: toggleMfWatchlist,
    getSubscription: getSubscription,
    isAdminUser: isAdminUser
  };
})();

if (typeof window !== "undefined") {
  window.StocksAuth = StocksAuth;
}
