(function () {
  const WORKER_BASE = "https://stocks360-quotes.stocks360-app.workers.dev";
  const btn = document.getElementById("btn-admin-upgrade-pro");
  const statusEl = document.getElementById("admin-pro-status");

  if (!btn) return;

  function setStatus(msg, isError) {
    if (!statusEl) return;
    statusEl.textContent = msg;
    statusEl.style.color = isError ? "#b91c1c" : "#15803d";
  }

  async function getIdToken() {
    if (typeof firebase === "undefined" || !firebase.auth) return null;
    const user = firebase.auth().currentUser;
    if (!user) return null;
    return user.getIdToken();
  }

  async function refreshStatus() {
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch(`${WORKER_BASE}/api/subscription-status`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.active && data.subscription) {
        const exp = data.subscription.expiresAt ? data.subscription.expiresAt.slice(0, 10) : "";
        setStatus(`Pro Plan Active (${data.subscription.mode === "live" ? "Live" : "Test Mode"})${exp ? " — valid until " + exp : ""}.`, false);
        btn.textContent = "Test Checkout Again — ₹963/year";
      }
    } catch (_) {}
  }

  if (typeof firebase !== "undefined" && firebase.auth) {
    firebase.auth().onAuthStateChanged((user) => {
      if (user) refreshStatus();
    });
  }

  btn.addEventListener("click", async () => {
    const token = await getIdToken();
    if (!token) {
      setStatus("Please sign in first to test Razorpay checkout.", true);
      return;
    }
    if (typeof window.Razorpay !== "function") {
      setStatus("Razorpay checkout script is still loading. Please try again in a second.", true);
      return;
    }

    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Creating Order...";
    setStatus("Creating Razorpay test order...", false);

    try {
      const orderRes = await fetch(`${WORKER_BASE}/api/razorpay-order`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ plan: "pro_annual" })
      });
      const orderData = await orderRes.json().catch(() => ({}));
      if (!orderRes.ok || !orderData.ok) {
        throw new Error(orderData.error || "Could not create Razorpay order");
      }

      const selectedMethodEl = document.querySelector('input[name="rzp_pay_method"]:checked');
      const chosenMethod = selectedMethodEl ? selectedMethodEl.value : "upi";

      const user = firebase.auth().currentUser;
      const rzp = new window.Razorpay({
        key: orderData.keyId,
        amount: orderData.amount,
        currency: orderData.currency,
        name: "Stocks 360",
        description: "Annual Pro Plan (Test Mode)",
        order_id: orderData.orderId,
        method: chosenMethod,
        config: {
          display: {
            blocks: {
              selected: {
                name: chosenMethod === "upi" ? "Pay via UPI" : (chosenMethod === "card" ? "Pay via Card" : "Pay via NetBanking"),
                instruments: [{ method: chosenMethod }]
              }
            },
            sequence: ["block.selected"],
            preferences: {
              show_default_blocks: false
            }
          }
        },
        prefill: {
          email: (user && user.email) || ""
        },
        theme: { color: "#0f172a" },
        handler: async function (response) {
          setStatus("Verifying payment signature...", false);
          try {
            const verifyRes = await fetch(`${WORKER_BASE}/api/razorpay-verify`, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json"
              },
              body: JSON.stringify(response)
            });
            const verifyData = await verifyRes.json().catch(() => ({}));
            if (!verifyRes.ok || !verifyData.ok) {
              throw new Error(verifyData.error || "Payment verification failed");
            }
            setStatus(`Payment verified! Pro Plan Active (${response.razorpay_payment_id}).`, false);
            btn.textContent = "Test Checkout Again — ₹963/year";
          } catch (vErr) {
            setStatus((vErr && vErr.message) || "Verification failed.", true);
          } finally {
            btn.disabled = false;
            btn.focus();
          }
        },
        modal: {
          ondismiss: function () {
            btn.disabled = false;
            btn.textContent = origText;
            setStatus("Checkout closed before payment.", true);
            btn.focus();
          }
        }
      });

      rzp.on("payment.failed", function (resp) {
        btn.disabled = false;
        btn.textContent = origText;
        const msg = resp && resp.error && resp.error.description ? resp.error.description : "Payment failed";
        setStatus(`Payment failed: ${msg}`, true);
      });

      rzp.open();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = origText;
      setStatus((err && err.message) || "Unable to start Razorpay checkout.", true);
    }
  });
})();
