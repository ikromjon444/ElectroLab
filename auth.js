(function () {
  const API_URL = 'https://circuitsimulator.onrender.com';

  const style = document.createElement('style');
  style.textContent = `
    .auth-gate {
      position: fixed;
      inset: 0;
      z-index: 99999;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      background: radial-gradient(circle at top left, #1e293b 0%, #0f172a 55%, #020617 100%);
      font-family: Inter, "Segoe UI", system-ui, -apple-system, sans-serif;
    }
    .auth-gate.hidden { display: none !important; }

    .auth-box {
      width: 100%;
      max-width: 420px;
      background: rgba(30, 41, 59, 0.9);
      backdrop-filter: blur(16px);
      border: 1px solid rgba(148, 163, 184, 0.2);
      border-radius: 18px;
      padding: 32px 28px;
      box-shadow: 0 25px 60px rgba(0, 0, 0, 0.55);
      color: #f8fafc;
    }

    .auth-logo { display: flex; align-items: center; justify-content: center; gap: 10px; margin-bottom: 8px; }
    .auth-logo-icon {
      width: 38px; height: 38px; border-radius: 10px;
      background: linear-gradient(135deg, #3b82f6, #6366f1);
      display: grid; place-items: center; font-size: 19px;
      box-shadow: 0 6px 16px rgba(59, 130, 246, 0.4);
    }
    .auth-logo-text { font-size: 22px; font-weight: 800; letter-spacing: 0.3px; }
    .auth-subtitle { text-align: center; color: #94a3b8; font-size: 13.5px; margin-bottom: 24px; }

    .auth-tabs {
      display: grid; grid-template-columns: 1fr 1fr; gap: 6px;
      background: #0f172a; padding: 5px; border-radius: 11px; margin-bottom: 20px;
      border: 1px solid rgba(148, 163, 184, 0.15);
    }
    .auth-tab {
      padding: 9px; border: none; border-radius: 8px; background: transparent;
      color: #94a3b8; font-size: 13.5px; font-weight: 700; cursor: pointer; transition: all 0.18s ease;
    }
    .auth-tab.active {
      background: #2563eb; color: #ffffff;
      box-shadow: 0 4px 12px rgba(37, 99, 235, 0.35);
    }

    .auth-field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 15px; }
    .auth-field label { font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.6px; color: #cbd5e1; }
    .auth-field input {
      width: 100%; padding: 11px 13px; border-radius: 10px; border: 1px solid #334155;
      background: #0f172a; color: #f8fafc; font-size: 14.5px;
    }
    .auth-field input:focus {
      outline: none; border-color: #3b82f6;
      box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.25);
    }

    .auth-err { color: #f87171; font-size: 13px; min-height: 20px; margin-bottom: 10px; text-align: center; font-weight: 500; }

    .auth-submit-btn {
      width: 100%; padding: 12px; border: none; border-radius: 10px;
      background: linear-gradient(135deg, #2563eb, #4f46e5);
      color: #ffffff; font-size: 14.5px; font-weight: 700; cursor: pointer;
      box-shadow: 0 8px 20px rgba(37, 99, 235, 0.35);
    }
    .auth-submit-btn:disabled { opacity: 0.6; cursor: not-allowed; }

    .auth-toolbar-bar { display: flex; align-items: center; gap: 8px; flex: 0 0 auto; margin-left: auto; }
    .auth-toolbar-bar:empty { display: none; }
    @media (min-width: 961px) and (max-width: 1500px) { .toolbar .status-pill { margin-left: 0; } }
    .user-chip { max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .user-chip {
      font-size: 12px; font-weight: 700; color: #1e293b;
      background: #f1f5f9; border: 1px solid #cbd5e1; padding: 6px 11px; border-radius: 8px;
    }
    .btn-admin-link {
      background: #7c3aed !important; border-color: #7c3aed !important;
      color: #ffffff !important; text-decoration: none; display: inline-flex; align-items: center;
    }
    .btn-logout-edge { background: #fef2f2 !important; border-color: #fca5a5 !important; color: #dc2626 !important; }
    .btn-logout-edge:hover { background: #dc2626 !important; color: #ffffff !important; }
    @media (max-width: 960px), (max-height: 520px) {
      .auth-toolbar-bar { order: 4; gap: 6px; margin-left: 0; }
      .user-chip { display: none; }
      .auth-toolbar-bar .btn { min-height: 34px; padding-inline: 10px; white-space: nowrap; }
      .brand-text { display: none; }
    }
  `;
  document.head.appendChild(style);

  const gateHtml = `
    <div class="auth-gate" id="auth-gate">
      <div class="auth-box">
        <div class="auth-logo">
          <div class="auth-logo-icon">⚡</div>
          <div class="auth-logo-text">CircuitLab</div>
        </div>
        <p class="auth-subtitle">Sign in or create an account to launch the workbench</p>
        <div class="auth-tabs">
          <button type="button" class="auth-tab active" id="tab-login">Sign In</button>
          <button type="button" class="auth-tab" id="tab-reg">Create Account</button>
        </div>
        <form id="auth-form">
          <div class="auth-field" id="field-username" style="display:none;">
            <label>Username</label>
            <input type="text" id="auth-username" maxlength="30" placeholder="e.g. AlexEngineer" />
          </div>
          <div class="auth-field">
            <label>Email Address</label>
            <input type="email" id="auth-email" maxlength="80" required placeholder="you@example.com" />
          </div>
          <div class="auth-field">
            <label>Password</label>
            <input type="password" id="auth-password" minlength="6" maxlength="64" required placeholder="Min. 6 characters" />
          </div>
          <div class="auth-err" id="auth-err"></div>
          <button type="submit" class="auth-submit-btn" id="auth-submit">Sign In to Workbench</button>
        </form>
      </div>
    </div>
  `;
  document.body.insertAdjacentHTML('beforeend', gateHtml);

  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let mode = 'login';
  let heartbeatTimer = null;
  let heartbeatToken = null;
  let heartbeatInFlight = false;
  const gate = document.getElementById('auth-gate');
  const errEl = document.getElementById('auth-err');
  const userField = document.getElementById('field-username');
  const usernameInput = document.getElementById('auth-username');
  const submitBtn = document.getElementById('auth-submit');

  document.getElementById('tab-login').onclick = () => {
    mode = 'login';
    document.getElementById('tab-login').classList.add('active');
    document.getElementById('tab-reg').classList.remove('active');
    userField.style.display = 'none';
    usernameInput.required = false;
    submitBtn.textContent = 'Sign In to Workbench';
    errEl.textContent = '';
  };

  document.getElementById('tab-reg').onclick = () => {
    mode = 'register';
    document.getElementById('tab-reg').classList.add('active');
    document.getElementById('tab-login').classList.remove('active');
    userField.style.display = 'flex';
    usernameInput.required = true;
    submitBtn.textContent = 'Create Account & Enter';
    errEl.textContent = '';
  };

  document.getElementById('auth-form').onsubmit = async (e) => {
    e.preventDefault();
    errEl.textContent = '';
    submitBtn.disabled = true;
    const prevText = submitBtn.textContent;
    submitBtn.textContent = 'Please wait...';

    const email = document.getElementById('auth-email').value.trim();
    const password = document.getElementById('auth-password').value;
    const username = usernameInput.value.trim();

    try {
      const url = mode === 'login' ? `${API_URL}/api/login` : `${API_URL}/api/register`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, email, password })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.token) {
        errEl.textContent = data.error || 'Authentication failed';
        submitBtn.disabled = false;
        submitBtn.textContent = prevText;
        return;
      }
      localStorage.setItem('circuitlab_token', data.token);
      submitBtn.disabled = false;
      submitBtn.textContent = prevText;
      await syncAuthState();
    } catch {
      errEl.textContent = 'Connection failed. Please try again.';
      submitBtn.disabled = false;
      submitBtn.textContent = prevText;
    }
  };

  function stopHeartbeat() {
    if (heartbeatTimer !== null) {
      window.clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    heartbeatToken = null;
    heartbeatInFlight = false;
  }

  async function sendHeartbeat(token) {
    if (!token || document.visibilityState !== 'visible' || heartbeatInFlight) return;

    heartbeatInFlight = true;
    try {
      const res = await fetch(`${API_URL}/api/ping`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });

      // A deleted account or expired token must no longer retain a local session.
      if ((res.status === 401 || res.status === 404) && localStorage.getItem('circuitlab_token') === token) {
        localStorage.removeItem('circuitlab_token');
        stopHeartbeat();
        gate.classList.remove('hidden');
        const bar = document.getElementById('auth-toolbar-bar');
        if (bar) bar.innerHTML = '';
      }
    } catch {
      // A temporary network failure should not log the user out.
    } finally {
      heartbeatInFlight = false;
    }
  }

  function startHeartbeat(token) {
    if (!token) {
      stopHeartbeat();
      return;
    }
    if (heartbeatToken === token && heartbeatTimer !== null) return;

    stopHeartbeat();
    heartbeatToken = token;
    // Send once immediately, then every 30 seconds while the tab is visible.
    void sendHeartbeat(token);
    heartbeatTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void sendHeartbeat(token);
    }, 30 * 1000);
  }

  document.addEventListener('visibilitychange', () => {
    const token = localStorage.getItem('circuitlab_token');
    if (document.visibilityState === 'visible' && token) {
      startHeartbeat(token);
      void sendHeartbeat(token);
    }
  });

  async function syncAuthState() {
    const toolbar = document.querySelector('.toolbar');
    let bar = document.getElementById('auth-toolbar-bar');
    if (toolbar && !bar) {
      bar = document.createElement('div');
      bar.id = 'auth-toolbar-bar';
      bar.className = 'auth-toolbar-bar';
      const rightToggle = document.getElementById('toggle-right-sidebar');
      if (rightToggle && rightToggle.parentNode === toolbar) toolbar.insertBefore(bar, rightToggle);
      else toolbar.appendChild(bar);
    }

    const token = localStorage.getItem('circuitlab_token');
    if (!token) {
      stopHeartbeat();
      gate.classList.remove('hidden');
      if (bar) bar.innerHTML = '';
      return;
    }

    try {
      const res = await fetch(`${API_URL}/api/me`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (!res.ok) {
        localStorage.removeItem('circuitlab_token');
        stopHeartbeat();
        gate.classList.remove('hidden');
        if (bar) bar.innerHTML = '';
        return;
      }

      const { user } = await res.json();
      gate.classList.add('hidden');
      startHeartbeat(token);

      if (bar) {
        bar.innerHTML = `
          <span class="user-chip">👤 ${esc(user.username)}</span>
          ${user.role === 'admin' ? `<a href="admin.html" class="btn btn-small btn-admin-link">👑 Admin</a>` : ''}
          <button type="button" class="btn btn-small btn-logout-edge" id="btn-logout">Logout</button>
        `;
        document.getElementById('btn-logout').onclick = () => {
          localStorage.removeItem('circuitlab_token');
          stopHeartbeat();
          document.getElementById('auth-form').reset();
          gate.classList.remove('hidden');
          bar.innerHTML = '';
        };
      }
    } catch {
      gate.classList.remove('hidden');
    }
  }

  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', syncAuthState);
  else syncAuthState();
})();
