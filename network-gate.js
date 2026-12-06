(() => {
  const root = document.documentElement;
  const style = document.createElement("style");
  style.textContent = `
    html:not(.network-verified) body { visibility: hidden !important; }
    .network-gate { position: fixed; inset: 0; z-index: 2147483000; display: grid; place-items: center; padding: 22px; background: radial-gradient(ellipse at 50% 0%,#1c2b55 0%,#080d18 62%); color: #f4f7fb; font: 15px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif; }
    .network-gate-card { width: min(480px,100%); padding: 30px 24px; border: 1px solid #35496d; border-radius: 22px; background: linear-gradient(155deg,#192742,#0d1525); text-align: center; box-shadow: 0 24px 80px #0008; }
    .network-gate-icon { font-size: 34px; margin-bottom: 12px; }
    .network-gate h1 { margin: 0 0 10px; font-size: 25px; }
    .network-gate p { color: #bac8dc; margin: 8px 0; }
    .network-gate button { margin-top: 18px; padding: 12px 22px; border: 0; border-radius: 12px; background: linear-gradient(135deg,#3479ed,#6759db); color: white; font-weight: 800; }
  `;
  document.head.appendChild(style);

  function showGate(title, message, detail) {
    root.classList.add("network-verified");
    const gate = document.createElement("main");
    gate.className = "network-gate";
    gate.innerHTML = `
      <section class="network-gate-card" role="alert">
        <div class="network-gate-icon" aria-hidden="true">🔒</div>
        <h1></h1><p class="network-gate-message"></p><p class="network-gate-detail"></p>
        <button type="button">Try again</button>
      </section>`;
    gate.querySelector("h1").textContent = title;
    gate.querySelector(".network-gate-message").textContent = message;
    gate.querySelector(".network-gate-detail").textContent = detail;
    gate.querySelector("button").addEventListener("click", () => location.reload());
    document.body.appendChild(gate);
  }

  const RECHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;
  let checking = false;

  async function runAccessCheck() {
    if (checking) return;
    checking = true;
    try {
      const response = await fetch("/api/access-check", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Accept": "application/json" }
      });
      let result = {};
      try { result = await response.json(); } catch {}

      if (response.ok && result.allowed === true) {
        root.classList.add("network-verified");
        return;
      }

      const code = String(result.code || "");
      const isNetworkBlock = /VPN_DETECTED|PROXY_DETECTED|TOR_DETECTED|DATACENTER_DETECTED|EGRESS_SERVICE_DETECTED/.test(code);
      const title = isNetworkBlock ? "VPN or Proxy Detected" : "Network Verification Failed";
      const message = result.reason || result.message || "We could not verify this network connection.";
      const detail = isNetworkBlock
        ? "Turn off your VPN, proxy or Tor connection, then try again. Ordinary Private DNS settings are not detectable by this website."
        : "Please check your internet connection and try again. If verification remains unavailable, contact support.";
      showGate(title, message + " " + detail, "Network access is rechecked every 12 hours while this page remains open.");
    } catch {
      showGate(
        "Network Verification Unavailable",
        "The network security check could not be reached.",
        "Check your connection and try again. Ordinary Private DNS settings are not detectable by this website."
      );
    } finally {
      checking = false;
    }
  }

  runAccessCheck();
  window.setInterval(runAccessCheck, RECHECK_INTERVAL_MS);
})();