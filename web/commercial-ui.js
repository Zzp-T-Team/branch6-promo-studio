/* =====================================================================
   Promo Studio Commercial UI Module
   Auth · User Center · Recharge & Cards · Usage Analytics · Admin Console
   ===================================================================== */
(function () {
  "use strict";

  const SHOP_URL = "https://wzyp.cn/shop/261BN7IY";
  const YOUJU_HOME_URL = "https://bianju.webaiproxy.top/";
  const VIEW_AS_KEY = "promo_view_as_member";

  const TIERS = [
    { yuan: 10, tag: "", eq: "约 5~10 条成品" },
    { yuan: 20, tag: "", eq: "约 10~20 条成品" },
    { yuan: 30, tag: "推荐", eq: "约 15~30 条成品" },
    { yuan: 50, tag: "热门", eq: "高频创作优选" },
    { yuan: 100, tag: "团队", eq: "工作室批量包" },
  ];

  const ACTION_LABELS = {
    ai_storyboard: "✨ AI 智能编排",
    ai_gemini: "✨ AI 智能编排",
    url_ingest: "🌐 网页链接拆解",
    render_campaign_pack: "📦 三画幅全渠道包",
    render_30fps: "🎬 30FPS 导出",
    render_60fps: "⚡ 60FPS 高刷导出",
    render_mp4: "🎬 MP4 云端渲染",
  };

  let _cfg = {
    onSessionChange: () => {},
    getAgyStatus: () => null,
  };
  let _session = null;
  let _authTab = "pw";
  let _centerTab = "overview";
  let _adminTab = "overview";
  let _usageDays = 30;
  let _selectedYuan = 30;
  let _admFilter = "all";
  let _cardFilter = "all";
  let _adminCache = { overview: null, users: [], cards: [] };
  let _challenges = { reg: "", sms: "", reset: "", sec: "" };
  let _timers = {};

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function pts(micro, unit = "积分") {
    const val = (Number(micro || 0) / 1_000_000).toFixed(2).replace(/\.?0+$/, "");
    return unit ? `${val} ${unit}` : val;
  }

  function fmtDate(isoOrEpoch) {
    if (!isoOrEpoch) return "—";
    try {
      const d = typeof isoOrEpoch === "number" ? new Date(isoOrEpoch * 1000) : new Date(isoOrEpoch);
      if (Number.isNaN(d.getTime())) return String(isoOrEpoch);
      return d.toLocaleString("zh-CN", { hour12: false });
    } catch {
      return String(isoOrEpoch);
    }
  }

  function isViewAsMember() {
    return localStorage.getItem(VIEW_AS_KEY) === "1";
  }

  function effectiveAdmin(sess) {
    const u = sess?.user;
    if (!u) return false;
    const realAdmin = Boolean(u.can_admin || u.role === "admin");
    return realAdmin && !isViewAsMember();
  }

  async function api(url, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (opts.body && typeof opts.body === "string" && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    const res = await fetch(url, { credentials: "same-origin", ...opts, headers });
    let data = {};
    if (res.status !== 204) {
      const ct = res.headers.get("content-type") || "";
      data = ct.includes("json") ? await res.json().catch(() => ({})) : { detail: await res.text().catch(() => "") };
    }
    if (!res.ok) {
      const err = new Error(data.detail || `请求失败 (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function toast(msg, type = "info") {
    const stack = $("#promo-toast-stack");
    if (!stack) return;
    const item = document.createElement("div");
    item.className = `cui-toast ${type === "ok" ? "ok" : type === "err" ? "err" : ""}`;
    const icon = type === "ok" ? "✅" : type === "err" ? "⚠️" : "✨";
    item.innerHTML = `<span>${icon}</span><span style="flex:1;">${esc(msg)}</span>`;
    stack.appendChild(item);
    setTimeout(() => {
      item.style.opacity = "0";
      item.style.transition = "opacity 0.2s";
      setTimeout(() => item.remove(), 220);
    }, 3200);
  }

  function startCooldown(key, btnEl, sec) {
    if (_timers[key]) clearInterval(_timers[key]);
    let left = Number(sec || 60);
    const tick = () => {
      if (!btnEl) return;
      if (left <= 0) {
        clearInterval(_timers[key]);
        _timers[key] = null;
        btnEl.disabled = false;
        btnEl.textContent = "获取验证码";
      } else {
        btnEl.disabled = true;
        btnEl.textContent = `${left} 秒后重发`;
        left -= 1;
      }
    };
    tick();
    _timers[key] = setInterval(tick, 1000);
  }

  function closePopover() {
    const pop = $("#cui-user-popover");
    const btn = $("#btn-open-account");
    if (pop) pop.classList.remove("open");
    if (btn) btn.setAttribute("aria-expanded", "false");
  }

  function closeAllModals() {
    ["#modal-auth", "#modal-center", "#modal-admin"].forEach((id) => {
      const el = $(id);
      if (el) el.classList.remove("open");
    });
    closePopover();
  }

  /* ---------------- DOM Shell Injection ---------------- */
  function mountDom() {
    if ($("#modal-auth")) return;

    const wrap = document.createElement("div");
    wrap.innerHTML = `
      <!-- Floating User Profile Popover -->
      <div class="cui-popover" id="cui-user-popover" role="menu"></div>

      <!-- Split-Screen Commercial Auth Modal -->
      <div class="modal-bg" id="modal-auth">
        <div class="modal cui-auth-modal">
          <div class="cui-auth-grid">
            <aside class="cui-auth-showcase">
              <div class="cui-showcase-brand">
                <img src="./defaults/brand-icon.webp" alt="有剧" />
                <div>
                  <div style="color:#fff;">有剧 · 视觉大片工坊</div>
                  <div style="font-size:11px; color:var(--muted); font-weight:500;">AI 短剧宣传片与模块化动效工作台</div>
                </div>
              </div>

              <div class="cui-showcase-card-wrap">
                <div class="cui-showcase-card-back"></div>
                <div class="cui-showcase-card">
                  <div class="cui-showcase-meta"><span>分镜手记 · SCENE 01</span><span>60FPS</span></div>
                  <div class="cui-showcase-act">第一幕 · 商业级动效</div>
                  <div class="cui-showcase-title">一句创意 · 成片直出</div>
                  <p class="cui-showcase-copy">
                    8 套旗舰设计系统 × 11 种模块化空间转场 × 9 种高能粒子氛围，支持云端 1080×1920 高刷 MP4 一键导出。
                  </p>
                </div>
              </div>

              <div>
                <div class="cui-benefits">
                  <div class="cui-benefit">🎁 注册即赠 5 积分体验</div>
                  <div class="cui-benefit">🪙 WB- / PM- 卡密全互通</div>
                  <div class="cui-benefit">🧠 Gemini 专属导演编排</div>
                  <div class="cui-benefit">🛡 有剧管理员原密直登</div>
                </div>
                <div class="cui-showcase-foot" style="margin-top:16px;">
                  <span>有剧创作生态 · Promo Studio v4</span>
                  <a href="${YOUJU_HOME_URL}" target="_blank" rel="noopener noreferrer">前往有剧工作台 ↗</a>
                </div>
              </div>
            </aside>

            <section class="cui-auth-form-pane">
              <div>
                <div class="cui-auth-head-row">
                  <div>
                    <h2 class="cui-auth-title" id="cui-auth-heading">登录视觉大片工坊</h2>
                    <p class="cui-auth-sub" id="cui-auth-desc">使用手机号、用户名和密码登录，或切换短信验证码快速验证。</p>
                  </div>
                  <button type="button" class="cui-close-x" id="cui-auth-close" aria-label="关闭">✕</button>
                </div>

                <div class="auth-tabs cui-seg-tabs" id="auth-tabs">
                  <button type="button" class="auth-tab active" data-atab="pw">密码登录</button>
                  <button type="button" class="auth-tab" data-atab="sms">验证码登录</button>
                  <button type="button" class="auth-tab" data-atab="reg">注册送5分</button>
                  <button type="button" class="auth-tab" data-atab="reset">重置密码</button>
                  <button type="button" class="auth-tab" data-atab="admin">管理员</button>
                </div>

                <div class="err-banner" id="auth-err" style="margin-top:12px;"></div>
                <div class="cui-banner-info" id="auth-info" style="margin-top:12px;"></div>

                <!-- Tab: Password Login -->
                <form class="cui-auth-panel" data-apane="pw" style="margin-top:14px; display:flex; flex-direction:column; gap:13px;" novalidate>
                  <div class="cui-field">
                    <label for="pw-ident">手机号或用户名</label>
                    <input class="cui-input" id="pw-ident" type="text" autocomplete="username" maxlength="32" placeholder="输入注册手机号 / 用户名" />
                  </div>
                  <div class="cui-field">
                    <div class="cui-field-label-row">
                      <label for="pw-pass">登录密码</label>
                      <button type="button" class="cui-inline-link" id="cui-link-forgot">忘记密码？重置密码</button>
                    </div>
                    <div class="cui-input-wrap">
                      <input class="cui-input pw-pad" id="pw-pass" type="password" autocomplete="current-password" maxlength="128" placeholder="输入账号密码" />
                      <button type="button" class="cui-pw-eye" data-toggle-pw="pw-pass" title="显示/隐藏密码">👁</button>
                    </div>
                  </div>
                  <button type="submit" class="cui-submit-btn" id="btn-do-pw">立即登录工坊 →</button>
                </form>

                <!-- Tab: SMS Login -->
                <form class="cui-auth-panel" data-apane="sms" style="margin-top:14px; display:none; flex-direction:column; gap:13px;" novalidate>
                  <div class="cui-field">
                    <label for="sms-phone">中国大陆手机号</label>
                    <div class="cui-input-wrap">
                      <span class="cui-phone-prefix">+86</span>
                      <input class="cui-input phone-pad" id="sms-phone" type="tel" inputmode="numeric" maxlength="11" placeholder="11 位手机号" />
                    </div>
                  </div>
                  <div class="cui-field">
                    <label for="sms-code">短信验证码</label>
                    <div class="cui-sms-row">
                      <input class="cui-input mono" id="sms-code" type="text" inputmode="numeric" maxlength="6" placeholder="6 位数字验证码" />
                      <button type="button" class="cui-sms-btn" id="btn-send-sms-login">获取验证码</button>
                    </div>
                  </div>
                  <button type="submit" class="cui-submit-btn" id="btn-do-sms">验证并进入工坊 →</button>
                </form>

                <!-- Tab: Register -->
                <form class="cui-auth-panel" data-apane="reg" style="margin-top:14px; display:none; flex-direction:column; gap:11px;" novalidate>
                  <div class="cui-field">
                    <label for="reg-phone">绑定手机号</label>
                    <div class="cui-input-wrap">
                      <span class="cui-phone-prefix">+86</span>
                      <input class="cui-input phone-pad" id="reg-phone" type="tel" inputmode="numeric" maxlength="11" placeholder="11 位中国大陆手机号" />
                    </div>
                  </div>
                  <div class="cui-field">
                    <label for="reg-code">短信验证码</label>
                    <div class="cui-sms-row">
                      <input class="cui-input mono" id="reg-code" type="text" inputmode="numeric" maxlength="6" placeholder="6 位数字验证码" />
                      <button type="button" class="cui-sms-btn" id="btn-send-sms-reg">获取验证码</button>
                    </div>
                  </div>
                  <div class="cui-field">
                    <label for="reg-user">设置用户名</label>
                    <input class="cui-input" id="reg-user" type="text" maxlength="32" placeholder="3–32 位，汉字或字母开头" />
                  </div>
                  <div class="cui-field">
                    <label for="reg-pass">设置登录密码</label>
                    <div class="cui-input-wrap">
                      <input class="cui-input pw-pad" id="reg-pass" type="password" autocomplete="new-password" maxlength="128" placeholder="至少 6 个字符" />
                      <button type="button" class="cui-pw-eye" data-toggle-pw="reg-pass" title="显示/隐藏密码">👁</button>
                    </div>
                  </div>
                  <button type="submit" class="cui-submit-btn" id="btn-do-reg">注册并领取 5 积分 →</button>
                </form>

                <!-- Tab: Reset Password -->
                <form class="cui-auth-panel" data-apane="reset" style="margin-top:14px; display:none; flex-direction:column; gap:11px;" novalidate>
                  <div class="cui-field">
                    <label for="rst-phone">注册手机号</label>
                    <div class="cui-input-wrap">
                      <span class="cui-phone-prefix">+86</span>
                      <input class="cui-input phone-pad" id="rst-phone" type="tel" inputmode="numeric" maxlength="11" placeholder="输入绑定手机号" />
                    </div>
                  </div>
                  <div class="cui-field">
                    <label for="rst-code">短信验证码</label>
                    <div class="cui-sms-row">
                      <input class="cui-input mono" id="rst-code" type="text" inputmode="numeric" maxlength="6" placeholder="6 位验证码" />
                      <button type="button" class="cui-sms-btn" id="btn-send-sms-rst">获取验证码</button>
                    </div>
                  </div>
                  <div class="cui-field">
                    <label for="rst-pass">设置新密码</label>
                    <div class="cui-input-wrap">
                      <input class="cui-input pw-pad" id="rst-pass" type="password" autocomplete="new-password" maxlength="128" placeholder="至少 6 个字符的新密码" />
                      <button type="button" class="cui-pw-eye" data-toggle-pw="rst-pass" title="显示/隐藏密码">👁</button>
                    </div>
                  </div>
                  <button type="submit" class="cui-submit-btn" id="btn-do-rst">重置密码并自动登录 →</button>
                </form>

                <!-- Tab: Admin Login -->
                <form class="cui-auth-panel" data-apane="admin" style="margin-top:14px; display:none; flex-direction:column; gap:12px;" novalidate>
                  <div class="cui-banner-warn" style="font-size:11.5px;">
                    🛡 <strong>有剧管理员免密同步通道</strong>：可直接使用有剧工作台已有管理员账号（如 张正轩 / 史梓桐 / u87）与原密码直登，或使用内置 <code style="background:rgba(0,0,0,0.25); padding:1px 5px; border-radius:4px;">admin</code> 账号。
                  </div>
                  <div class="cui-field">
                    <label for="adm-user">管理员账号 / 用户名 / 手机号</label>
                    <input class="cui-input" id="adm-user" type="text" autocomplete="username" maxlength="32" value="admin" placeholder="admin 或有剧管理员用户名" />
                  </div>
                  <div class="cui-field">
                    <label for="adm-pass">管理员密码</label>
                    <div class="cui-input-wrap">
                      <input class="cui-input pw-pad" id="adm-pass" type="password" autocomplete="current-password" maxlength="128" placeholder="请输入管理员密码" />
                      <button type="button" class="cui-pw-eye" data-toggle-pw="adm-pass" title="显示/隐藏密码">👁</button>
                    </div>
                  </div>
                  <button type="submit" class="cui-submit-btn" id="btn-do-adm" style="background:linear-gradient(125deg,#7c3aed,#3b82f6); box-shadow:0 8px 22px rgba(124,58,237,0.34);">进入商业管理后台 →</button>
                </form>
              </div>

              <div class="cui-auth-foot" id="cui-auth-foot"></div>
            </section>
          </div>
        </div>
      </div>

      <!-- Unified Two-Pane Commercial User Center & Recharge Modal -->
      <div class="modal-bg" id="modal-center">
        <div class="modal cui-shell-modal">
          <div class="cui-shell-layout">
            <aside class="cui-shell-rail">
              <div>
                <div class="cui-rail-user" id="cui-center-rail-user"></div>
                <nav class="cui-rail-nav" id="cui-center-nav">
                  <button type="button" class="cui-rail-btn active" data-ctab="overview"><span>✨</span><span>账号概览</span></button>
                  <button type="button" class="cui-rail-btn" data-ctab="recharge"><span>🪙</span><span>充值与兑换</span></button>
                  <button type="button" class="cui-rail-btn" data-ctab="usage"><span>📊</span><span>我的用量</span></button>
                  <button type="button" class="cui-rail-btn" data-ctab="security"><span>🔐</span><span>账号安全</span></button>
                </nav>
              </div>
              <div class="cui-rail-foot" id="cui-center-rail-foot"></div>
            </aside>
            <main class="cui-shell-main">
              <div class="cui-shell-topbar">
                <div>
                  <h3 id="cui-center-title">账号概览</h3>
                  <p id="cui-center-sub">查看余额、兑换额度卡密、消费统计与密码安全设置</p>
                </div>
                <div style="display:flex; align-items:center; gap:8px;">
                  <button type="button" class="cui-close-x" id="cui-center-close" aria-label="关闭">✕</button>
                </div>
              </div>
              <div class="cui-shell-scroll" id="cui-center-body"></div>
            </main>
          </div>
        </div>
      </div>

      <!-- Commercial Admin Console Modal -->
      <div class="modal-bg" id="modal-admin">
        <div class="modal cui-shell-modal admin-wide">
          <div class="cui-shell-layout">
            <aside class="cui-shell-rail">
              <div>
                <div style="padding:8px 10px 12px; border-bottom:1px solid rgba(255,255,255,0.08);">
                  <div style="font-size:13px; font-weight:800; color:#ddd6fe;">🛡 管理控制台</div>
                  <div style="font-size:11px; color:var(--muted); margin-top:2px;">有剧 · 视觉大片工坊运营后台</div>
                </div>
                <nav class="cui-rail-nav" id="cui-admin-nav" style="margin-top:10px;">
                  <button type="button" class="cui-rail-btn admin-active active" data-admtab="overview"><span>📈</span><span>运营总览</span></button>
                  <button type="button" class="cui-rail-btn admin-active" data-admtab="users"><span>👥</span><span>用户与积分</span></button>
                  <button type="button" class="cui-rail-btn admin-active" data-admtab="cards"><span>🎟️</span><span>卡密发卡中心</span></button>
                  <button type="button" class="cui-rail-btn admin-active" data-admtab="ledger"><span>🧾</span><span>全站消费流水</span></button>
                </nav>
              </div>
              <div class="cui-rail-foot">
                <button type="button" class="cui-pop-item" id="cui-adm-refresh"><span>🔄 刷新后台数据</span></button>
                <button type="button" class="cui-pop-item" id="cui-adm-to-center"><span>👤 回到个人中心</span></button>
              </div>
            </aside>
            <main class="cui-shell-main">
              <div class="cui-shell-topbar">
                <div>
                  <h3 id="cui-admin-title">运营总览</h3>
                  <p id="cui-admin-sub">全站成员状态、积分发行核销及大模型与渲染任务流水监控</p>
                </div>
                <button type="button" class="cui-close-x" id="cui-admin-close" aria-label="关闭">✕</button>
              </div>
              <div class="cui-shell-scroll" id="cui-admin-body"></div>
            </main>
          </div>
        </div>
      </div>

      <!-- Toast Stack -->
      <div id="promo-toast-stack" aria-live="polite"></div>
    `;
    document.body.appendChild(wrap);
    bindStaticEvents();
  }

  function bindStaticEvents() {
    $("#cui-auth-close").addEventListener("click", () => $("#modal-auth").classList.remove("open"));
    $("#cui-center-close").addEventListener("click", () => $("#modal-center").classList.remove("open"));
    $("#cui-admin-close").addEventListener("click", () => $("#modal-admin").classList.remove("open"));

    ["#modal-auth", "#modal-center", "#modal-admin"].forEach((id) => {
      const el = $(id);
      el.addEventListener("click", (e) => {
        if (e.target === el) el.classList.remove("open");
      });
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closePopover();
        closeAllModals();
      }
    });

    document.addEventListener("click", (e) => {
      const pop = $("#cui-user-popover");
      const btn = $("#btn-open-account");
      if (pop && pop.classList.contains("open")) {
        if (!pop.contains(e.target) && (!btn || !btn.contains(e.target))) {
          closePopover();
        }
      }
    });

    // Eye password toggles inside Auth modal
    $$("[data-toggle-pw]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const input = document.getElementById(btn.dataset.togglePw);
        if (!input) return;
        const show = input.type === "password";
        input.type = show ? "text" : "password";
        btn.textContent = show ? "🙈" : "👁";
      });
    });

    // Auth Tabs
    $$("#auth-tabs .auth-tab").forEach((b) => {
      b.addEventListener("click", () => switchAuthTab(b.dataset.atab));
    });
    $("#cui-link-forgot").addEventListener("click", () => switchAuthTab("reset"));

    // SMS Senders in Auth Modal
    const sendSms = async (purpose, phoneSel, key, btnEl) => {
      setAuthErr("");
      const phone = $(phoneSel).value.trim();
      if (!/^1[3-9][0-9]{9}$/.test(phone)) return setAuthErr("请输入 11 位中国大陆手机号");
      try {
        const r = await api("/api/auth/code", { method: "POST", body: JSON.stringify({ purpose, phone }) });
        _challenges[key] = r.challenge;
        startCooldown(`auth_${key}`, btnEl, r.retry_after || 60);
        const info = $("#auth-info");
        info.style.display = "block";
        info.textContent = r.dev_code
          ? `开发测试验证码：${r.dev_code}（5 分钟内有效）`
          : "短信验证码已发送至您的手机，5 分钟内有效。";
      } catch (err) {
        setAuthErr(err.message);
      }
    };

    $("#btn-send-sms-login").addEventListener("click", (e) => sendSms("login", "#sms-phone", "sms", e.currentTarget));
    $("#btn-send-sms-reg").addEventListener("click", (e) => sendSms("register", "#reg-phone", "reg", e.currentTarget));
    $("#btn-send-sms-rst").addEventListener("click", (e) => sendSms("reset", "#rst-phone", "reset", e.currentTarget));

    // Auth Form Submissions
    $('[data-apane="pw"]').addEventListener("submit", async (e) => {
      e.preventDefault();
      setAuthErr("");
      const identifier = $("#pw-ident").value.trim();
      const password = $("#pw-pass").value;
      if (!identifier || !password) return setAuthErr("请输入账号和密码");
      try {
        await api("/api/auth/password", { method: "POST", body: JSON.stringify({ identifier, password }) });
        $("#pw-pass").value = "";
        $("#modal-auth").classList.remove("open");
        await refreshSession();
        toast("登录成功，欢迎回来！", "ok");
      } catch (err) {
        setAuthErr(err.message);
      }
    });

    $('[data-apane="sms"]').addEventListener("submit", async (e) => {
      e.preventDefault();
      setAuthErr("");
      const phone = $("#sms-phone").value.trim();
      const code = $("#sms-code").value.trim();
      if (!/^1[3-9][0-9]{9}$/.test(phone)) return setAuthErr("请输入 11 位手机号");
      if (!_challenges.sms) return setAuthErr("请先获取短信验证码");
      if (!/^[0-9]{6}$/.test(code)) return setAuthErr("请输入 6 位短信验证码");
      try {
        await api("/api/auth/verify", { method: "POST", body: JSON.stringify({ phone, challenge: _challenges.sms, code }) });
        $("#modal-auth").classList.remove("open");
        await refreshSession();
        toast("验证成功，已进入视觉工坊", "ok");
      } catch (err) {
        setAuthErr(err.message);
      }
    });

    $('[data-apane="reg"]').addEventListener("submit", async (e) => {
      e.preventDefault();
      setAuthErr("");
      const phone = $("#reg-phone").value.trim();
      const code = $("#reg-code").value.trim();
      const username = $("#reg-user").value.trim();
      const password = $("#reg-pass").value;
      if (!/^1[3-9][0-9]{9}$/.test(phone)) return setAuthErr("请输入 11 位手机号");
      if (!_challenges.reg) return setAuthErr("请先获取注册验证码");
      if (!/^[0-9]{6}$/.test(code)) return setAuthErr("请输入 6 位数字验证码");
      if (!/^[a-zA-Z\u4e00-\u9fff][a-zA-Z0-9_\u4e00-\u9fff]{2,31}$/.test(username)) {
        return setAuthErr("用户名为 3–32 个字符，汉字或字母开头");
      }
      if (password.length < 6) return setAuthErr("登录密码至少需要 6 个字符");
      try {
        await api("/api/auth/register", {
          method: "POST",
          body: JSON.stringify({ phone, challenge: _challenges.reg, code, username, password }),
        });
        $("#reg-pass").value = "";
        $("#modal-auth").classList.remove("open");
        await refreshSession();
        toast("注册成功！已赠送 5 体验积分", "ok");
      } catch (err) {
        setAuthErr(err.message);
      }
    });

    $('[data-apane="reset"]').addEventListener("submit", async (e) => {
      e.preventDefault();
      setAuthErr("");
      const phone = $("#rst-phone").value.trim();
      const code = $("#rst-code").value.trim();
      const password = $("#rst-pass").value;
      if (!/^1[3-9][0-9]{9}$/.test(phone)) return setAuthErr("请输入 11 位手机号");
      if (!_challenges.reset) return setAuthErr("请先获取短信验证码");
      if (!/^[0-9]{6}$/.test(code)) return setAuthErr("请输入 6 位数字验证码");
      if (password.length < 6) return setAuthErr("新密码至少需要 6 个字符");
      try {
        await api("/api/auth/password/reset", {
          method: "POST",
          body: JSON.stringify({ phone, challenge: _challenges.reset, code, password }),
        });
        $("#rst-pass").value = "";
        $("#modal-auth").classList.remove("open");
        await refreshSession();
        toast("密码已重置并自动登录", "ok");
      } catch (err) {
        setAuthErr(err.message);
      }
    });

    $('[data-apane="admin"]').addEventListener("submit", async (e) => {
      e.preventDefault();
      setAuthErr("");
      const username = $("#adm-user").value.trim();
      const password = $("#adm-pass").value;
      if (!username || !password) return setAuthErr("请输入管理员账号与密码");
      try {
        await api("/api/auth/admin", { method: "POST", body: JSON.stringify({ username, password }) });
        $("#adm-pass").value = "";
        $("#modal-auth").classList.remove("open");
        localStorage.removeItem(VIEW_AS_KEY);
        await refreshSession();
        toast("管理员身份验证成功", "ok");
      } catch (err) {
        setAuthErr(err.message);
      }
    });

    // Center & Admin Rail Navs
    $$("#cui-center-nav .cui-rail-btn").forEach((btn) => {
      btn.addEventListener("click", () => openCenter(btn.dataset.ctab));
    });
    $$("#cui-admin-nav .cui-rail-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchAdminTab(btn.dataset.admtab));
    });
    $("#cui-adm-refresh").addEventListener("click", () => loadAdminData(true));
    $("#cui-adm-to-center").addEventListener("click", () => {
      $("#modal-admin").classList.remove("open");
      openCenter("overview");
    });
  }

  function setAuthErr(msg) {
    const el = $("#auth-err");
    if (!el) return;
    el.style.display = msg ? "block" : "none";
    el.textContent = msg || "";
  }

  function switchAuthTab(tab) {
    _authTab = tab;
    setAuthErr("");
    const meta = {
      pw: ["登录视觉大片工坊", "使用手机号或用户名与密码登录，畅享 8 套商业动态视觉。"],
      sms: ["手机验证码登录", "免记密码，接收 6 位短信验证码快速进入工坊。"],
      reg: ["注册账号 · 立领 5 积分", "验证中国大陆手机号并设置密码，立即开启 AI 智能大片创作。"],
      reset: ["重置账号密码", "验证绑定手机号并设置新密码，重置后将自动登录并下线其他设备。"],
      admin: ["管理员控制台登录", "支持内置 admin 账号与有剧工作台已有管理员账号原密码直登。"],
    };
    const [t, d] = meta[tab] || meta.pw;
    $("#cui-auth-heading").textContent = t;
    $("#cui-auth-desc").textContent = d;

    $$("#auth-tabs .auth-tab").forEach((b) => b.classList.toggle("active", b.dataset.atab === tab));
    $$(".cui-auth-panel").forEach((p) => {
      p.style.display = p.dataset.apane === tab ? "flex" : "none";
    });

    const foot = $("#cui-auth-foot");
    if (tab === "reg") {
      foot.innerHTML = `
        <div>已有工坊账号？ <button type="button" class="cui-link-strong" data-jump-tab="pw">立即登录</button></div>
        <button type="button" class="cui-inline-link" data-jump-tab="admin">🛡 管理员后台入口</button>
      `;
    } else if (tab === "admin") {
      foot.innerHTML = `
        <div>普通创作者？ <button type="button" class="cui-link-strong" data-jump-tab="pw">返回成员登录</button></div>
      `;
    } else {
      foot.innerHTML = `
        <div>还没有账号？ <button type="button" class="cui-link-strong" data-jump-tab="reg">免费注册领 5 积分</button></div>
        <button type="button" class="cui-inline-link" data-jump-tab="admin">🛡 管理员后台入口</button>
      `;
    }
    $$("[data-jump-tab]", foot).forEach((b) => b.addEventListener("click", () => switchAuthTab(b.dataset.jumpTab)));
  }

  function openAuth(tab = "pw", notice = "") {
    closePopover();
    $("#modal-center").classList.remove("open");
    $("#modal-admin").classList.remove("open");
    switchAuthTab(tab);
    const info = $("#auth-info");
    if (notice) {
      info.style.display = "block";
      info.textContent = notice;
    } else {
      info.style.display = "none";
      info.textContent = "";
    }
    $("#modal-auth").classList.add("open");
  }

  /* ---------------- Topbar & Popover ---------------- */
  function renderTopbar() {
    const bar = $("#auth-bar");
    if (!bar) return;
    const u = _session?.user;
    const c = _session?.credit;

    if (!u) {
      bar.innerHTML = `
        <button type="button" class="cui-btn-login" id="btn-login-ghost">登录</button>
        <button type="button" class="cui-btn-signup" id="btn-open-auth">✨ 免费注册 · 送 5 积分</button>
      `;
      $("#btn-login-ghost").addEventListener("click", () => openAuth("pw"));
      $("#btn-open-auth").addEventListener("click", () => openAuth("reg"));
      return;
    }

    const isAdminNow = effectiveAdmin(_session);
    const exempt = Boolean(c?.exempt);
    const balMicro = c?.balance_micro ?? 0;
    const isLow = !exempt && balMicro <= 0;

    let creditClass = "cui-credit-pill";
    let creditHtml = `🪙 <span class="tabular">${pts(balMicro)}</span> <span class="cui-pill-tag">充值</span>`;
    if (exempt) {
      creditClass += " exempt";
      creditHtml = `👑 免扣费 <span class="cui-pill-tag">管理员</span>`;
    } else if (isLow) {
      creditClass += " low";
      creditHtml = `⚠️ 余额 ${pts(balMicro)} <span class="cui-pill-tag">去充值</span>`;
    }

    const adminBtnHtml = isAdminNow
      ? `<button type="button" class="cui-admin-pill" id="btn-open-admin">🛡 管理后台</button>`
      : "";
    const initial = esc((u.username || u.phone || "U").slice(0, 1).toUpperCase());

    bar.innerHTML = `
      <button type="button" class="${creditClass}" id="btn-open-credits" title="充值、兑换卡密与账单明细">${creditHtml}</button>
      ${adminBtnHtml}
      <button type="button" class="cui-avatar-btn" id="btn-open-account" aria-expanded="false" title="账号中心与设置">
        <span class="cui-avatar-circle">${initial}</span>
        <span>${esc(u.username || u.phone || "成员")}</span>
        <span style="font-size:10px; opacity:0.65;">▾</span>
      </button>
    `;

    $("#btn-open-credits").addEventListener("click", () => openCenter(exempt ? "overview" : "recharge"));
    if (isAdminNow && $("#btn-open-admin")) {
      $("#btn-open-admin").addEventListener("click", () => openAdmin("overview"));
    }
    $("#btn-open-account").addEventListener("click", (e) => {
      e.stopPropagation();
      togglePopover();
    });
    renderPopover();
  }

  function renderPopover() {
    const pop = $("#cui-user-popover");
    const u = _session?.user;
    if (!pop || !u) return;
    const c = _session?.credit;
    const realAdmin = Boolean(u.can_admin || u.role === "admin");
    const isAdminNow = effectiveAdmin(_session);
    const viewingAsMember = realAdmin && isViewAsMember();
    const initial = esc((u.username || u.phone || "U").slice(0, 1).toUpperCase());
    const roleBadge = isAdminNow
      ? `<span class="cui-badge purple">管理员</span>`
      : viewingAsMember
        ? `<span class="cui-badge amber">用户视角中</span>`
        : `<span class="cui-badge slate">创作者</span>`;

    const granted = Math.max(1, Number(c?.granted_micro || 0));
    const bal = Math.max(0, Number(c?.balance_micro || 0));
    const pct = c?.exempt ? 100 : Math.min(100, Math.round((bal / granted) * 100));

    pop.innerHTML = `
      <div class="cui-pop-header">
        <span class="cui-avatar-circle lg">${initial}</span>
        <div class="cui-pop-meta">
          <div class="cui-pop-name">
            <span style="truncate">${esc(u.username || "创作者")}</span>
            ${roleBadge}
          </div>
          <div class="cui-pop-phone">${esc(u.phone || "内置系统管理员")}</div>
        </div>
      </div>

      <div class="cui-pop-credit-box">
        <div class="cui-pop-credit-row">
          <span style="color:#cbd5e1; font-weight:600;">当前可用积分</span>
          <strong class="tabular" style="color:#fff; font-size:14px;">${c?.exempt ? "∞ 管理员豁免" : pts(c?.balance_micro)}</strong>
        </div>
        <div class="cui-pop-bar"><div style="width:${pct}%"></div></div>
        <div style="display:flex; justify-content:space-between; font-size:10.5px; color:var(--muted);">
          <span>累计获得 ${c?.exempt ? "∞" : pts(c?.granted_micro)}</span>
          <span>已消耗 ${pts(c?.used_micro)}</span>
        </div>
      </div>

      <div class="cui-pop-menu">
        <button type="button" class="cui-pop-item" data-pop-center="overview"><span>✨ 个人中心</span><span style="opacity:0.5;">→</span></button>
        <button type="button" class="cui-pop-item" data-pop-center="recharge"><span>🪙 充值与兑换</span><span class="cui-badge brand">WB / PM</span></button>
        <button type="button" class="cui-pop-item" data-pop-center="usage"><span>📊 我的用量统计</span><span style="opacity:0.5;">→</span></button>
        <button type="button" class="cui-pop-item" data-pop-center="security"><span>🔐 账号与密码安全</span><span style="opacity:0.5;">→</span></button>
        ${realAdmin ? `
          <div class="cui-pop-sep"></div>
          ${isAdminNow ? `<button type="button" class="cui-pop-item" id="pop-go-admin"><span>🛡 管理后台</span><span class="cui-badge purple">Admin</span></button>` : ""}
          <button type="button" class="cui-pop-item" id="pop-toggle-view"><span>${viewingAsMember ? "🛡 回到管理员视角" : "👁 切换到用户视角"}</span></button>
        ` : ""}
        <div class="cui-pop-sep"></div>
        <a class="cui-pop-item" href="${YOUJU_HOME_URL}" target="_blank" rel="noopener noreferrer"><span>🎬 返回有剧工作台</span><span style="opacity:0.6;">↗</span></a>
        <button type="button" class="cui-pop-item danger" id="pop-logout"><span>🚪 退出登录</span></button>
      </div>
    `;

    $$("[data-pop-center]", pop).forEach((b) => {
      b.addEventListener("click", () => {
        closePopover();
        openCenter(b.dataset.popCenter);
      });
    });
    if ($("#pop-go-admin", pop)) {
      $("#pop-go-admin", pop).addEventListener("click", () => {
        closePopover();
        openAdmin("overview");
      });
    }
    if ($("#pop-toggle-view", pop)) {
      $("#pop-toggle-view", pop).addEventListener("click", () => {
        toggleMemberView();
      });
    }
    $("#pop-logout", pop).addEventListener("click", doLogout);
  }

  function togglePopover() {
    const pop = $("#cui-user-popover");
    const btn = $("#btn-open-account");
    if (!pop) return;
    const next = !pop.classList.contains("open");
    if (next) {
      renderPopover();
      pop.classList.add("open");
      if (btn) btn.setAttribute("aria-expanded", "true");
    } else {
      closePopover();
    }
  }

  function toggleMemberView() {
    if (isViewAsMember()) localStorage.removeItem(VIEW_AS_KEY);
    else localStorage.setItem(VIEW_AS_KEY, "1");
    closePopover();
    renderTopbar();
    renderCenterRail();
    if ($("#modal-center").classList.contains("open")) {
      openCenter(_centerTab);
    }
    toast(isViewAsMember() ? "已切换为普通成员预览视角" : "已恢复管理员视角", "info");
  }

  async function doLogout() {
    closeAllModals();
    try {
      await api("/api/auth/logout", { method: "POST", body: "{}" });
    } finally {
      await refreshSession();
      toast("已安全退出登录", "info");
    }
  }

  /* ---------------- Unified User Center (#modal-center) ---------------- */
  function renderCenterRail() {
    const u = _session?.user;
    if (!u) return;
    const realAdmin = Boolean(u.can_admin || u.role === "admin");
    const viewingAsMember = realAdmin && isViewAsMember();
    const initial = esc((u.username || u.phone || "U").slice(0, 1).toUpperCase());

    $("#cui-center-rail-user").innerHTML = `
      <span class="cui-avatar-circle">${initial}</span>
      <div style="min-width:0; flex:1;">
        <div style="font-size:12.5px; font-weight:800; color:#fff; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${esc(u.username || "创作者")}</div>
        <div style="font-size:10.5px; color:var(--muted); margin-top:1px;">${esc(u.phone || "内置管理员")}</div>
      </div>
    `;

    $("#cui-center-rail-foot").innerHTML = `
      ${realAdmin ? `<button type="button" class="cui-pop-item" id="rail-toggle-view"><span>${viewingAsMember ? "🛡 回到管理员视角" : "👁 切换到用户视角"}</span></button>` : ""}
      <a class="cui-pop-item" href="${YOUJU_HOME_URL}" target="_blank" rel="noopener noreferrer"><span>🎬 有剧工作台</span><span>↗</span></a>
      <button type="button" class="cui-pop-item danger" id="rail-logout"><span>🚪 退出登录</span></button>
    `;

    if ($("#rail-toggle-view")) $("#rail-toggle-view").addEventListener("click", toggleMemberView);
    $("#rail-logout").addEventListener("click", doLogout);
  }

  async function openCenter(tab = "overview", notice = "") {
    if (!_session?.user) {
      openAuth("pw", "请先登录后查看个人中心与积分额度。");
      return;
    }
    closePopover();
    $("#modal-auth").classList.remove("open");
    $("#modal-admin").classList.remove("open");

    _centerTab = tab;
    renderCenterRail();
    $$("#cui-center-nav .cui-rail-btn").forEach((b) => b.classList.toggle("active", b.dataset.ctab === tab));

    const headers = {
      overview: ["账号概览", "查看个人身份、当前积分余额、配额进度与工坊计费透明规则"],
      recharge: ["充值与卡密兑换", "支持有剧通用 WB- 兑换码与视觉大片工坊 PM- 专属积分卡"],
      usage: ["我的用量统计", "查看 AI 编排与 MP4 渲染调用次数、每日消耗与明细流水"],
      security: ["账号与密码安全", "支持通过原密码或绑定手机验证码修改登录密码"],
    };
    const [title, sub] = headers[tab] || headers.overview;
    $("#cui-center-title").textContent = title;
    $("#cui-center-sub").textContent = sub;
    $("#modal-center").classList.add("open");

    const body = $("#cui-center-body");
    body.innerHTML = `<div class="cui-card" style="text-align:center; color:var(--muted); padding:28px;">正在加载数据…</div>`;

    if (tab === "overview") await renderCenterOverview(body);
    else if (tab === "recharge") await renderCenterRecharge(body, notice);
    else if (tab === "usage") await renderCenterUsage(body);
    else if (tab === "security") renderCenterSecurity(body);
  }

  async function renderCenterOverview(body) {
    const u = _session.user;
    const c = _session.credit || {};
    const exempt = Boolean(c.exempt);
    const bal = c.balance_micro || 0;
    const granted = Math.max(1, c.granted_micro || 0);
    const pct = exempt ? 100 : Math.min(100, Math.round((Math.max(0, bal) / granted) * 100));
    const trial = c.trial || {};

    let recentHtml = `<p style="color:var(--muted); font-size:12px;">暂无最近记录</p>`;
    try {
      const ledger = await api("/api/credits/redemptions");
      const usages = (ledger.usages || []).slice(0, 5);
      if (usages.length) {
        recentHtml = `
          <div class="cui-table-wrap">
            <table class="cui-table">
              <thead><tr><th>时间</th><th>功能模块</th><th>模型 / 详情</th><th>消耗</th></tr></thead>
              <tbody>
                ${usages.map((x) => `
                  <tr>
                    <td class="tabular" style="color:var(--muted);">${esc(fmtDate(x.created_at))}</td>
                    <td><strong>${esc(ACTION_LABELS[x.action] || x.action)}</strong></td>
                    <td style="color:var(--muted);">${esc(x.detail || x.model || "—")}</td>
                    <td class="tabular" style="color:#fda4af; font-weight:700;">-${pts(x.cost_micro)}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        `;
      }
    } catch {}

    body.innerHTML = `
      <div class="cui-credit-hero">
        <div class="cui-hero-top">
          <div>
            <div style="font-size:11.5px; color:#fed7aa; font-weight:700;">AVAILABLE CREDITS · 当前可用积分</div>
            <div class="cui-hero-num">${exempt ? "∞ 免扣费特权" : pts(bal, "")} <span style="font-size:14px; font-weight:600; color:var(--muted);">${exempt ? "" : "积分"}</span></div>
          </div>
          <div style="display:flex; gap:8px;">
            <button type="button" class="cui-btn-signup" id="ov-go-recharge">🪙 充值 / 兑换卡密</button>
            <button type="button" class="cui-btn-login" id="ov-go-usage">📊 详细消费统计</button>
          </div>
        </div>
        <div class="cui-pop-bar" style="height:7px;"><div style="width:${pct}%"></div></div>
        <div class="cui-hero-sub-stats">
          <div class="cui-mini-stat"><span>累计获得积分</span><strong>${exempt ? "∞" : pts(c.granted_micro)}</strong></div>
          <div class="cui-mini-stat"><span>累计已用积分</span><strong>${pts(c.used_micro)}</strong></div>
          <div class="cui-mini-stat"><span>累计购卡充值</span><strong>${pts(trial.paid_micro ?? 0)}</strong></div>
        </div>
      </div>

      ${(!exempt && trial.active) ? `
        <div class="cui-banner-info" style="display:flex; align-items:center; justify-content:space-between; gap:10px;">
          <span>✨ 体验提示：当前正在使用新手体验额度。购买任意一张额度卡（满 ${trial.unlock_points || 10} 积分）即可解锁全套批量导出与有剧高级权益。</span>
          <button type="button" class="cui-sms-btn" id="ov-unlock-btn">立即充值</button>
        </div>
      ` : ""}

      <div class="cui-card">
        <div class="cui-card-title">
          <span>💎 透明计费标准</span>
          <span class="cui-badge green">1 元 = 1 积分</span>
        </div>
        <div class="cui-kpi-4">
          <div class="cui-kpi-card"><div class="k-lbl">在线预览调试</div><div class="k-val" style="color:#86efac;">免费</div><div class="k-hint">全部 8 套视觉自由预览</div></div>
          <div class="cui-kpi-card"><div class="k-lbl">AI 智能编排</div><div class="k-val">0.5 <span style="font-size:12px;">分</span></div><div class="k-hint">Gemini 专属导演引擎</div></div>
          <div class="cui-kpi-card"><div class="k-lbl">30fps 云端 MP4</div><div class="k-val">1.0 <span style="font-size:12px;">分</span></div><div class="k-hint">1080×1920 高清导出</div></div>
          <div class="cui-kpi-card"><div class="k-lbl">60fps 高刷 MP4</div><div class="k-val">2.0 <span style="font-size:12px;">分</span></div><div class="k-hint">电影级丝滑高帧成片</div></div>
        </div>
      </div>

      <div class="cui-card">
        <div class="cui-card-title">
          <span>👤 账号身份信息</span>
          <button type="button" class="cui-inline-link" id="ov-go-sec">修改密码 →</button>
        </div>
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(170px,1fr)); gap:10px; font-size:12px;">
          <div class="cui-mini-stat"><span>用户名</span><strong>${esc(u.username)}</strong></div>
          <div class="cui-mini-stat"><span>绑定手机</span><strong>${esc(u.phone || "系统管理员")}</strong></div>
          <div class="cui-mini-stat"><span>注册时间</span><strong style="font-size:12.5px;">${esc(u.created ? new Date(u.created * 1000).toLocaleDateString("zh-CN") : "系统内置")}</strong></div>
        </div>
      </div>

      <div class="cui-card">
        <div class="cui-card-title"><span>🧾 最近消费动态</span><button type="button" class="cui-inline-link" id="ov-more-usage">查看全部 →</button></div>
        ${recentHtml}
      </div>
    `;

    $("#ov-go-recharge").addEventListener("click", () => openCenter("recharge"));
    $("#ov-go-usage").addEventListener("click", () => openCenter("usage"));
    $("#ov-go-sec").addEventListener("click", () => openCenter("security"));
    $("#ov-more-usage").addEventListener("click", () => openCenter("usage"));
    if ($("#ov-unlock-btn")) $("#ov-unlock-btn").addEventListener("click", () => openCenter("recharge"));
  }

  async function renderCenterRecharge(body, notice = "") {
    const u = _session.user;
    const c = _session.credit || {};
    const bal = c.balance_micro || 0;
    const exempt = Boolean(c.exempt);

    let ledger = { grants: [], usages: [] };
    try {
      ledger = await api("/api/credits/redemptions");
    } catch {}

    body.innerHTML = `
      ${notice ? `<div class="cui-banner-warn">⚡ ${esc(notice)}</div>` : ""}
      ${(!exempt && bal <= 0) ? `<div class="err-banner" style="display:block;">当前可用积分为 0，无法启动 AI 智能编排或云端 MP4 导出。请购买卡密或兑换额度后继续创作。</div>` : ""}

      <div class="cui-recharge-grid">
        <section class="cui-card">
          <div class="cui-card-title">
            <span>🛒 选择充值档位 · 链动小铺官方直营</span>
            <span class="cui-badge brand">WB- / PM- 通用</span>
          </div>
          <p style="font-size:12px; color:var(--muted); line-height:1.6;">
            前往链动小铺选择「工作台积分」商品，下单后在订单页复制 <strong style="color:#fff;">WB-</strong> 开头的兑换码（全系列正式工作台通用），也可使用管理员发放的 <strong style="color:#fff;">PM-</strong> 专属兑换卡。
          </p>
          <div class="cui-tier-grid" id="cui-tier-grid">
            ${TIERS.map((t) => `
              <button type="button" class="cui-tier-card ${_selectedYuan === t.yuan ? "selected" : ""}" data-yuan="${t.yuan}">
                ${t.tag ? `<span class="cui-tier-tag">${t.tag}</span>` : ""}
                <div class="cui-tier-price">¥${t.yuan}</div>
                <div class="cui-tier-pts">${t.yuan} 积分</div>
                <div class="cui-tier-eq">${t.eq}</div>
              </button>
            `).join("")}
          </div>
          <div style="display:flex; align-items:center; justify-content:space-between; font-size:11.5px; color:var(--muted); padding:6px 10px; border-radius:9px; background:rgba(255,255,255,0.03);">
            <span>当前选中：<strong style="color:#fff;">¥${_selectedYuan} 档位（${_selectedYuan} 积分）</strong></span>
            <span>约可 AI 编排 ${_selectedYuan * 2} 次或导出 ${_selectedYuan} 条视频</span>
          </div>
          <a class="cui-shop-cta" href="${SHOP_URL}" target="_blank" rel="noopener noreferrer">前往链动小铺购买 ¥${_selectedYuan} 积分卡密 ↗</a>
        </section>

        <section class="cui-card">
          <div class="cui-card-title">
            <span>🎟 兑换到当前账号</span>
            <span class="cui-badge green">实时到账</span>
          </div>
          <div style="padding:10px 12px; border-radius:10px; background:rgba(255,255,255,0.035); border:1px solid rgba(255,255,255,0.08); font-size:12px;">
            <div style="color:var(--muted);">到账账号</div>
            <div style="margin-top:3px; font-weight:800; color:#fff;">${esc(u.username)} <span style="font-weight:500; color:var(--muted);">(${esc(u.phone || "管理员")})</span></div>
            <div style="margin-top:4px; font-size:11.5px; color:#fde68a;">当前余额：${exempt ? "∞ 免扣费" : pts(bal)}</div>
          </div>

          <form id="cui-redeem-form" style="display:flex; flex-direction:column; gap:10px;">
            <div class="cui-field">
              <div class="cui-field-label-row">
                <label for="cui-redeem-input">兑换码卡密</label>
                <button type="button" class="cui-inline-link" id="cui-btn-paste">📋 从剪贴板粘贴</button>
              </div>
              <input class="cui-input mono" id="cui-redeem-input" type="text" placeholder="粘贴 WB- 或 PM- 开头兑换码" autocomplete="off" spellcheck="false" maxlength="100" />
            </div>
            <button type="submit" class="cui-submit-btn" id="cui-btn-redeem">确认兑换积分 →</button>
            <div id="cui-redeem-status" aria-live="polite" style="font-size:12px;"></div>
          </form>
        </section>
      </div>

      <div class="cui-card">
        <div class="cui-card-title"><span>📜 最近充值与赠送记录</span><span style="font-size:11px; color:var(--muted);">近 ${(ledger.grants || []).length} 条</span></div>
        <div class="cui-table-wrap">
          <table class="cui-table">
            <thead><tr><th>时间</th><th>来源 / 说明</th><th>来源渠道</th><th>额度变动</th></tr></thead>
            <tbody>
              ${(ledger.grants || []).length === 0
                ? `<tr><td colspan="4" style="text-align:center; color:var(--muted); padding:20px;">暂无兑换与入账记录</td></tr>`
                : ledger.grants.map((g) => `
                  <tr>
                    <td class="tabular" style="color:var(--muted);">${esc(fmtDate(g.created_at))}</td>
                    <td><strong>${esc(g.reason)}</strong></td>
                    <td><span class="cui-badge slate">${esc(g.created_by || "system")}</span></td>
                    <td class="tabular" style="font-weight:800; color:${g.amount_micro >= 0 ? "#86efac" : "#fca5a5"};">${g.amount_micro >= 0 ? "+" : ""}${pts(g.amount_micro)}</td>
                  </tr>
                `).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;

    $$("#cui-tier-grid .cui-tier-card").forEach((card) => {
      card.addEventListener("click", () => {
        _selectedYuan = Number(card.dataset.yuan || 30);
        renderCenterRecharge(body, notice);
      });
    });

    $("#cui-btn-paste").addEventListener("click", async () => {
      try {
        const txt = await navigator.clipboard.readText();
        if (txt) $("#cui-redeem-input").value = txt.trim();
      } catch {
        toast("浏览器限制自动读取剪贴板，请按 Ctrl+V 手动粘贴", "info");
      }
    });

    $("#cui-redeem-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const inp = $("#cui-redeem-input");
      const btn = $("#cui-btn-redeem");
      const status = $("#cui-redeem-status");
      const code = inp.value.trim();
      if (!code) {
        status.innerHTML = `<div class="err-banner" style="display:block;">请先输入或粘贴 WB- / PM- 兑换码</div>`;
        return;
      }
      btn.disabled = true;
      btn.textContent = "正在核销兑换…";
      status.innerHTML = "";
      try {
        const res = await api("/api/credits/redemptions", { method: "POST", body: JSON.stringify({ code }) });
        await refreshSession();
        toast(`兑换成功！已到账 ${pts(res.amount_micro)}`, "ok");
        await renderCenterRecharge(body, "");
      } catch (err) {
        status.innerHTML = `<div class="err-banner" style="display:block;">${esc(err.message)}</div>`;
        btn.disabled = false;
        btn.textContent = "确认兑换积分 →";
      }
    });
  }

  async function renderCenterUsage(body) {
    let data = null;
    try {
      data = await api(`/api/credits/usage?days=${_usageDays}`);
    } catch (err) {
      body.innerHTML = `<div class="err-banner" style="display:block;">用量数据加载失败：${esc(err.message)}</div>`;
      return;
    }

    const total = data.total || { calls: 0, cost_micro: 0 };
    const byAction = data.by_action || [];
    const byDay = data.by_day || [];
    const recent = data.recent || [];
    const maxAct = Math.max(1, ...byAction.map((r) => r.cost_micro || 0));
    const maxDay = Math.max(1, ...byDay.map((r) => r.cost_micro || 0));

    body.innerHTML = `
      <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px;">
        <div class="cui-pills" id="cui-usage-days">
          ${[1, 7, 30].map((d) => `
            <button type="button" class="cui-pill-btn ${_usageDays === d ? "active" : ""}" data-days="${d}">${d === 1 ? "今天" : `近 ${d} 天`}</button>
          `).join("")}
        </div>
        <span style="font-size:12px; color:var(--muted);">统计周期：${_usageDays === 1 ? "近 24 小时" : `近 ${_usageDays} 天`}（按北京时间统计）</span>
      </div>

      <div class="cui-kpi-3">
        <div class="cui-kpi-card"><div class="k-lbl">⚡ 累计调用次数</div><div class="k-val">${total.calls}</div><div class="k-hint">包含 AI 智能编排与云端 MP4 导出</div></div>
        <div class="cui-kpi-card"><div class="k-lbl">🪙 周期消耗积分</div><div class="k-val" style="color:#fda4af;">${pts(total.cost_micro)}</div><div class="k-hint">折合人民币约 ¥${(total.cost_micro / 1_000_000).toFixed(2)}</div></div>
        <div class="cui-kpi-card"><div class="k-lbl">💎 当前可用余额</div><div class="k-val" style="color:#86efac;">${data.credit?.exempt ? "∞" : pts(data.credit?.balance_micro)}</div><div class="k-hint">${data.credit?.exempt ? "管理员免扣费" : "余额随时可兑换补充"}</div></div>
      </div>

      <div style="display:grid; grid-template-columns:1fr 1fr; gap:14px;">
        <div class="cui-card">
          <div class="cui-card-title"><span>🧩 按功能模块分布</span></div>
          <div class="cui-table-wrap">
            <table class="cui-table">
              <thead><tr><th>功能块</th><th>调用</th><th>占比</th><th>消耗</th></tr></thead>
              <tbody>
                ${byAction.length === 0 ? `<tr><td colspan="4" style="text-align:center; color:var(--muted); padding:18px;">暂无数据</td></tr>` : byAction.map((r) => `
                  <tr>
                    <td>${esc(ACTION_LABELS[r.action] || r.action)}</td>
                    <td class="tabular">${r.calls}</td>
                    <td><div class="cui-bar-track"><div class="cui-bar-fill" style="width:${Math.round((r.cost_micro / maxAct) * 100)}%"></div></div></td>
                    <td class="tabular">${pts(r.cost_micro)}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>

        <div class="cui-card">
          <div class="cui-card-title"><span>📅 按日期（北京时间）</span></div>
          <div class="cui-table-wrap">
            <table class="cui-table">
              <thead><tr><th>日期</th><th>调用</th><th>占比</th><th>消耗</th></tr></thead>
              <tbody>
                ${byDay.length === 0 ? `<tr><td colspan="4" style="text-align:center; color:var(--muted); padding:18px;">暂无数据</td></tr>` : byDay.slice(0, 12).map((r) => `
                  <tr>
                    <td class="tabular">${esc(r.day)}</td>
                    <td class="tabular">${r.calls}</td>
                    <td><div class="cui-bar-track"><div class="cui-bar-fill" style="width:${Math.round((r.cost_micro / maxDay) * 100)}%"></div></div></td>
                    <td class="tabular">${pts(r.cost_micro)}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="cui-card">
        <div class="cui-card-title"><span>🧾 最近消费明细（近 50 条）</span></div>
        <div class="cui-table-wrap">
          <table class="cui-table">
            <thead><tr><th>时间</th><th>功能模块</th><th>模型</th><th>明细描述</th><th>消耗积分</th></tr></thead>
            <tbody>
              ${recent.length === 0 ? `<tr><td colspan="5" style="text-align:center; color:var(--muted); padding:22px;">暂无消费明细</td></tr>` : recent.map((r) => `
                <tr>
                  <td class="tabular" style="color:var(--muted); white-space:nowrap;">${esc(fmtDate(r.created_at))}</td>
                  <td><strong>${esc(ACTION_LABELS[r.action] || r.action)}</strong></td>
                  <td style="font-family:monospace; color:var(--muted);">${esc(r.model || "—")}</td>
                  <td style="color:#cbd5e1;">${esc(r.detail || "—")}</td>
                  <td class="tabular" style="font-weight:700;">${pts(r.cost_micro)}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;

    $$("#cui-usage-days .cui-pill-btn").forEach((b) => {
      b.addEventListener("click", () => {
        _usageDays = Number(b.dataset.days || 30);
        renderCenterUsage(body);
      });
    });
  }

  function renderCenterSecurity(body) {
    const u = _session.user;
    if (!u.phone) {
      body.innerHTML = `
        <div class="cui-card">
          <div class="cui-card-title"><span>🔐 修改登录密码</span><span class="cui-badge purple">系统内置账号</span></div>
          <p style="font-size:12.5px; color:#cbd5e1; line-height:1.7;">
            当前使用的是内置系统管理员账号 <strong style="color:#fff;">admin</strong>（未绑定手机号），登录凭据由服务器环境变量
            <code style="background:rgba(255,255,255,0.08); padding:2px 6px; border-radius:5px;">WORKBENCH_ADMIN_PASSWORD_HASH</code>
            统一托管，不支持在网页中直接更改。若使用个人手机注册账号或同步的有剧管理员手机账号，可在此自助修改登录密码。
          </p>
        </div>
      `;
      return;
    }

    let verifyBy = "password";
    const draw = () => {
      body.innerHTML = `
        <div class="cui-card" style="max-width:580px;">
          <div class="cui-card-title">
            <span>🔐 修改登录密码</span>
            <button type="button" class="cui-inline-link" id="sec-toggle-method">
              ${verifyBy === "password" ? "忘记当前密码？改用手机验证码" : "记得原密码？返回原密码验证"}
            </button>
          </div>
          <p style="font-size:12px; color:var(--muted); line-height:1.6;">
            当前账号绑定手机号：<strong style="color:#fff;">${esc(u.phone)}</strong>。修改密码成功后，其他设备上已登录的会话将自动失效退出。
          </p>
          <div class="err-banner" id="sec-err"></div>
          <div class="cui-banner-ok" id="sec-ok" style="display:none;"></div>

          <form id="sec-form" style="display:flex; flex-direction:column; gap:13px;" novalidate>
            ${verifyBy === "password" ? `
              <div class="cui-field">
                <label for="sec-cur-pw">当前密码</label>
                <div class="cui-input-wrap">
                  <input class="cui-input pw-pad" id="sec-cur-pw" type="password" autocomplete="current-password" placeholder="输入当前登录密码" />
                  <button type="button" class="cui-pw-eye" data-sec-eye="sec-cur-pw">👁</button>
                </div>
              </div>
            ` : `
              <div class="cui-field">
                <label for="sec-phone">完整绑定手机号</label>
                <div class="cui-input-wrap">
                  <span class="cui-phone-prefix">+86</span>
                  <input class="cui-input phone-pad" id="sec-phone" type="tel" inputmode="numeric" maxlength="11" placeholder="输入完整 11 位手机号 (${esc(u.phone)})" />
                </div>
              </div>
              <div class="cui-field">
                <label for="sec-code">短信验证码</label>
                <div class="cui-sms-row">
                  <input class="cui-input mono" id="sec-code" type="text" inputmode="numeric" maxlength="6" placeholder="6 位验证码" />
                  <button type="button" class="cui-sms-btn" id="sec-send-sms">获取验证码</button>
                </div>
              </div>
            `}

            <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
              <div class="cui-field">
                <label for="sec-new-pw">新密码</label>
                <div class="cui-input-wrap">
                  <input class="cui-input pw-pad" id="sec-new-pw" type="password" autocomplete="new-password" placeholder="至少 6 个字符" />
                  <button type="button" class="cui-pw-eye" data-sec-eye="sec-new-pw">👁</button>
                </div>
              </div>
              <div class="cui-field">
                <label for="sec-conf-pw">确认新密码</label>
                <div class="cui-input-wrap">
                  <input class="cui-input pw-pad" id="sec-conf-pw" type="password" autocomplete="new-password" placeholder="再次输入新密码" />
                  <button type="button" class="cui-pw-eye" data-sec-eye="sec-conf-pw">👁</button>
                </div>
              </div>
            </div>

            <button type="submit" class="cui-submit-btn" id="sec-submit">保存新密码</button>
          </form>
        </div>
      `;

      $("#sec-toggle-method", body).addEventListener("click", () => {
        verifyBy = verifyBy === "password" ? "sms" : "password";
        draw();
      });

      $$("[data-sec-eye]", body).forEach((btn) => {
        btn.addEventListener("click", () => {
          const inp = document.getElementById(btn.dataset.secEye);
          if (!inp) return;
          const show = inp.type === "password";
          inp.type = show ? "text" : "password";
          btn.textContent = show ? "🙈" : "👁";
        });
      });

      if ($("#sec-send-sms", body)) {
        $("#sec-send-sms", body).addEventListener("click", async (e) => {
          const errEl = $("#sec-err", body);
          const okEl = $("#sec-ok", body);
          errEl.style.display = "none";
          okEl.style.display = "none";
          const phone = $("#sec-phone", body).value.trim();
          if (!/^1[3-9][0-9]{9}$/.test(phone)) {
            errEl.style.display = "block";
            errEl.textContent = "请输入完整的 11 位绑定手机号";
            return;
          }
          try {
            const r = await api("/api/auth/code", { method: "POST", body: JSON.stringify({ purpose: "reset", phone }) });
            _challenges.sec = r.challenge;
            startCooldown("sec_sms", e.currentTarget, r.retry_after || 60);
            okEl.style.display = "block";
            okEl.textContent = r.dev_code ? `开发测试验证码：${r.dev_code}` : "验证码已发送，5 分钟内有效。";
          } catch (err) {
            errEl.style.display = "block";
            errEl.textContent = err.message;
          }
        });
      }

      $("#sec-form", body).addEventListener("submit", async (e) => {
        e.preventDefault();
        const errEl = $("#sec-err", body);
        const okEl = $("#sec-ok", body);
        errEl.style.display = "none";
        okEl.style.display = "none";
        const newPw = $("#sec-new-pw", body).value;
        const confPw = $("#sec-conf-pw", body).value;
        if (newPw.length < 6) {
          errEl.style.display = "block";
          errEl.textContent = "新密码至少需要 6 个字符";
          return;
        }
        if (newPw !== confPw) {
          errEl.style.display = "block";
          errEl.textContent = "两次输入的新密码不一致";
          return;
        }
        const payload = { new_password: newPw };
        if (verifyBy === "password") {
          const curPw = $("#sec-cur-pw", body).value;
          if (!curPw) {
            errEl.style.display = "block";
            errEl.textContent = "请输入当前登录密码";
            return;
          }
          payload.current_password = curPw;
        } else {
          const phone = $("#sec-phone", body).value.trim();
          const code = $("#sec-code", body).value.trim();
          if (!/^1[3-9][0-9]{9}$/.test(phone)) {
            errEl.style.display = "block";
            errEl.textContent = "请输入完整的 11 位绑定手机号";
            return;
          }
          if (!_challenges.sec || !/^[0-9]{6}$/.test(code)) {
            errEl.style.display = "block";
            errEl.textContent = "请先获取并填写 6 位短信验证码";
            return;
          }
          payload.phone = phone;
          payload.challenge = _challenges.sec;
          payload.code = code;
        }
        try {
          await api("/api/auth/password/change", { method: "POST", body: JSON.stringify(payload) });
          $("#sec-new-pw", body).value = "";
          $("#sec-conf-pw", body).value = "";
          if ($("#sec-cur-pw", body)) $("#sec-cur-pw", body).value = "";
          okEl.style.display = "block";
          okEl.textContent = "密码已修改成功，其他设备已退出登录。";
          toast("登录密码已更新", "ok");
        } catch (err) {
          errEl.style.display = "block";
          errEl.textContent = err.message;
        }
      });
    };

    draw();
  }

  /* ---------------- Commercial Admin Console (#modal-admin) ---------------- */
  async function openAdmin(tab = "overview") {
    if (!effectiveAdmin(_session)) {
      toast("需要管理员权限", "err");
      return;
    }
    closePopover();
    $("#modal-auth").classList.remove("open");
    $("#modal-center").classList.remove("open");
    $("#modal-admin").classList.add("open");
    await switchAdminTab(tab, true);
  }

  async function switchAdminTab(tab, forceFetch = false) {
    _adminTab = tab;
    $$("#cui-admin-nav .cui-rail-btn").forEach((b) => b.classList.toggle("active", b.dataset.admtab === tab));
    const titles = {
      overview: ["运营总览", "全站成员状态、积分发行核销及大模型与渲染引擎状态"],
      users: ["用户与积分管理", "搜索过滤成员、快捷加减积分、停用/启用或强制踢下线"],
      cards: ["PM 卡密发卡中心", "批量生成视觉大片工坊 PM- 兑换码、导出核销与审计列表"],
      ledger: ["全站消费流水", "监控全站 AI 智能编排与云端 MP4 导出消费明细"],
    };
    const [t, s] = titles[tab] || titles.overview;
    $("#cui-admin-title").textContent = t;
    $("#cui-admin-sub").textContent = s;

    if (forceFetch || !_adminCache.overview) {
      await loadAdminData(false);
    } else {
      renderAdminBody();
    }
  }

  async function loadAdminData(notify = true) {
    const body = $("#cui-admin-body");
    body.innerHTML = `<div class="cui-card" style="text-align:center; color:var(--muted); padding:28px;">正在同步后台运营数据…</div>`;
    try {
      const [ov, users, cards] = await Promise.all([
        api("/api/admin/overview"),
        api("/api/admin/users"),
        api("/api/admin/cards").catch(() => []),
      ]);
      _adminCache = { overview: ov, users, cards };
      renderAdminBody();
      if (notify) toast("后台数据已刷新", "ok");
    } catch (err) {
      body.innerHTML = `<div class="err-banner" style="display:block;">加载管理后台失败：${esc(err.message)}</div>`;
    }
  }

  function renderAdminBody() {
    const body = $("#cui-admin-body");
    if (_adminTab === "overview") renderAdminOverview(body);
    else if (_adminTab === "users") renderAdminUsers(body);
    else if (_adminTab === "cards") renderAdminCards(body);
    else if (_adminTab === "ledger") renderAdminLedger(body);
  }

  function renderAdminOverview(body) {
    const ov = _adminCache.overview || {};
    const users = ov.users || {};
    const agy = _cfg.getAgyStatus() || {};
    const rec = (ov.recent_usages || []).slice(0, 8);

    body.innerHTML = `
      <div class="cui-kpi-4">
        <div class="cui-kpi-card">
          <div class="k-lbl">👥 注册成员 / 在线</div>
          <div class="k-val">${users.total ?? 0} <span style="font-size:14px; color:#86efac;">/ ${users.online ?? 0}</span></div>
          <div class="k-hint">已停用账号：${users.disabled ?? 0}</div>
        </div>
        <div class="cui-kpi-card">
          <div class="k-lbl">🪙 累计积分发放</div>
          <div class="k-val" style="color:#86efac;">${pts(ov.granted_total_micro, "")}</div>
          <div class="k-hint">包含注册赠送与卡密兑换</div>
        </div>
        <div class="cui-kpi-card">
          <div class="k-lbl">⚡ 全站消耗积分</div>
          <div class="k-val" style="color:#fda4af;">${pts(ov.usage_total_micro, "")}</div>
          <div class="k-hint">累计调用 ${ov.usage_calls ?? 0} 次</div>
        </div>
        <div class="cui-kpi-card">
          <div class="k-lbl">🎟️ 待核销 / 已核销卡密</div>
          <div class="k-val" style="color:#93c5fd;">${ov.cards_unused ?? 0} <span style="font-size:14px; color:var(--muted);">/ ${ov.cards_used ?? 0}</span></div>
          <div class="k-hint">PM- 专属本地卡密库存</div>
        </div>
      </div>

      <div class="cui-card">
        <div class="cui-card-title"><span>🔌 引擎与账号同步状态</span></div>
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px,1fr)); gap:10px;">
          <div class="cui-mini-stat">
            <span>有剧管理员数据库只读桥接</span>
            <strong>${ov.youju_sync_ready ? '<span class="cui-badge green">● 已连通（原密直登）</span>' : '<span class="cui-badge amber">未配置 PROMO_YOUJU_DB_PATH</span>'}</strong>
          </div>
          <div class="cui-mini-stat">
            <span>Google Gemini 专属导演引擎</span>
            <strong>${agy.online ? '<span class="cui-badge green">● 在线就绪</span>' : '<span class="cui-badge red">● 离线等待重连</span>'}</strong>
          </div>
        </div>
      </div>

      <div class="cui-card">
        <div class="cui-card-title"><span>🧾 全站最新消费动态</span><button type="button" class="cui-inline-link" id="adm-ov-ledger">查看全部流水 →</button></div>
        <div class="cui-table-wrap">
          <table class="cui-table">
            <thead><tr><th>时间</th><th>用户</th><th>功能</th><th>详情</th><th>消耗</th></tr></thead>
            <tbody>
              ${rec.length === 0 ? `<tr><td colspan="5" style="text-align:center; color:var(--muted); padding:18px;">暂无全站消费记录</td></tr>` : rec.map((r) => `
                <tr>
                  <td class="tabular" style="color:var(--muted);">${esc(fmtDate(r.created_at))}</td>
                  <td><strong>${esc(r.username)}</strong></td>
                  <td>${esc(ACTION_LABELS[r.action] || r.action)}</td>
                  <td style="color:var(--muted);">${esc(r.detail || r.model || "—")}</td>
                  <td class="tabular">${pts(r.cost_micro)}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;
    $("#adm-ov-ledger").addEventListener("click", () => switchAdminTab("ledger"));
  }

  function renderAdminUsers(body) {
    const users = _adminCache.users || [];
    body.innerHTML = `
      <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px;">
        <div class="cui-pills" id="adm-user-filters">
          ${[
            ["all", "全部"],
            ["online", "在线"],
            ["admin", "管理员"],
            ["low", "余额不足"],
            ["disabled", "已停用"],
          ].map(([k, lbl]) => `
            <button type="button" class="cui-pill-btn purple ${_admFilter === k ? "active" : ""}" data-uf="${k}">${lbl}</button>
          `).join("")}
        </div>
        <input class="cui-input" id="adm-search" type="text" placeholder="搜索用户名或手机号…" style="width:220px; height:34px;" />
      </div>

      <div class="cui-table-wrap">
        <table class="cui-table">
          <thead><tr><th>成员 / 手机</th><th>状态</th><th>可用积分</th><th>已用</th><th>快捷调分</th><th>账号管控</th></tr></thead>
          <tbody id="adm-users-tbody"></tbody>
        </table>
      </div>
    `;

    const drawRows = () => {
      const q = ($("#adm-search").value || "").trim().toLowerCase();
      const filtered = users.filter((u) => {
        if (q && !(String(u.username || "").toLowerCase().includes(q) || String(u.phone || "").includes(q))) return false;
        if (_admFilter === "online") return u.status === "online";
        if (_admFilter === "admin") return u.role === "admin";
        if (_admFilter === "low") return !u.credit?.exempt && (u.credit?.balance_micro || 0) <= 0;
        if (_admFilter === "disabled") return Boolean(u.disabled);
        return true;
      });
      const tbody = $("#adm-users-tbody");
      if (!filtered.length) {
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:var(--muted); padding:24px;">无匹配成员</td></tr>`;
        return;
      }
      tbody.innerHTML = filtered.map((u) => {
        const isAdm = u.role === "admin";
        const statusBadge = u.disabled
          ? `<span class="cui-badge red">已停用</span>`
          : `<span style="font-size:12px;"><span class="cui-dot ${u.status === "online" ? "on" : ""}"></span>${u.status === "online" ? "在线" : "离线"}</span>`;
        const balTxt = u.credit?.exempt ? `<span class="cui-badge purple">免扣费</span>` : `<strong class="tabular" style="color:${(u.credit?.balance_micro || 0) <= 0 ? "#fca5a5" : "#fde68a"};">${pts(u.credit?.balance_micro, "")}</strong>`;
        return `
          <tr>
            <td>
              <div style="display:flex; align-items:center; gap:6px;">
                <strong>${esc(u.username)}</strong>
                ${isAdm ? `<span class="cui-badge purple">管理员</span>` : ""}
              </div>
              <div style="font-size:11px; color:var(--muted); font-family:monospace;">${esc(u.phone)}</div>
            </td>
            <td>${statusBadge}</td>
            <td>${balTxt}</td>
            <td class="tabular" style="color:var(--muted);">${u.credit?.exempt ? "—" : pts(u.credit?.used_micro, "")}</td>
            <td>
              <div style="display:flex; gap:4px; flex-wrap:wrap;">
                <button type="button" class="btn" data-adm-add="${esc(u.phone)}" data-amt="10" style="padding:3px 7px; font-size:11px;">+10</button>
                <button type="button" class="btn" data-adm-add="${esc(u.phone)}" data-amt="50" style="padding:3px 7px; font-size:11px;">+50</button>
                <button type="button" class="btn" data-adm-add="${esc(u.phone)}" data-amt="-5" style="padding:3px 7px; font-size:11px;">-5</button>
              </div>
            </td>
            <td>
              <div style="display:flex; gap:5px; flex-wrap:wrap;">
                <button type="button" class="btn" data-adm-toggle="${esc(u.phone)}" data-dis="${u.disabled ? 0 : 1}" style="padding:3px 8px; font-size:11px; ${u.disabled ? "color:#86efac;" : "color:#fca5a5;"}">
                  ${u.disabled ? "启用" : "停用"}
                </button>
                <button type="button" class="btn" data-adm-kick="${esc(u.phone)}" style="padding:3px 8px; font-size:11px;">踢下线</button>
              </div>
            </td>
          </tr>
        `;
      }).join("");

      $$("[data-adm-add]", tbody).forEach((b) => {
        b.addEventListener("click", async () => {
          const phone = b.dataset.admAdd;
          const amt = Number(b.dataset.amt);
          try {
            await api(`/api/admin/users/${encodeURIComponent(phone)}/credits`, {
              method: "POST",
              body: JSON.stringify({ amount_yuan: amt, note: "管理后台快捷调分" }),
            });
            toast(`已为用户调整 ${amt > 0 ? "+" : ""}${amt} 积分`, "ok");
            await loadAdminData(false);
          } catch (err) {
            toast(err.message, "err");
          }
        });
      });

      $$("[data-adm-toggle]", tbody).forEach((b) => {
        b.addEventListener("click", async () => {
          const phone = b.dataset.admToggle;
          const dis = b.dataset.dis === "1";
          try {
            await api(`/api/admin/users/${encodeURIComponent(phone)}`, {
              method: "PATCH",
              body: JSON.stringify({ disabled: dis }),
            });
            toast(dis ? "已停用账号并踢出登录态" : "已恢复启用账号", "ok");
            await loadAdminData(false);
          } catch (err) {
            toast(err.message, "err");
          }
        });
      });

      $$("[data-adm-kick]", tbody).forEach((b) => {
        b.addEventListener("click", async () => {
          const phone = b.dataset.admKick;
          try {
            await api(`/api/admin/users/${encodeURIComponent(phone)}/logout`, { method: "POST", body: "{}" });
            toast("已强制清除该用户所有会话", "ok");
            await loadAdminData(false);
          } catch (err) {
            toast(err.message, "err");
          }
        });
      });
    };

    $$("#adm-user-filters .cui-pill-btn").forEach((b) => {
      b.addEventListener("click", () => {
        _admFilter = b.dataset.uf;
        $$("#adm-user-filters .cui-pill-btn").forEach((x) => x.classList.toggle("active", x === b));
        drawRows();
      });
    });
    $("#adm-search").addEventListener("input", drawRows);
    drawRows();
  }

  function renderAdminCards(body) {
    const cards = _adminCache.cards || [];
    let issueYuan = 10;

    body.innerHTML = `
      <div class="cui-card">
        <div class="cui-card-title"><span>🎟️ 批量生成 PM- 专属积分卡密</span><span class="cui-badge purple">支持 10 / 20 / 30 / 50 / 100 面额</span></div>
        <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px;">
          <div class="cui-pills" id="adm-yuan-pills">
            ${[10, 20, 30, 50, 100].map((y) => `
              <button type="button" class="cui-pill-btn purple ${issueYuan === y ? "active" : ""}" data-y="${y}">¥${y}</button>
            `).join("")}
          </div>
          <div style="display:flex; align-items:center; gap:8px;">
            <label for="adm-card-cnt" style="font-size:12px; color:var(--muted);">数量</label>
            <input class="cui-input tabular" id="adm-card-cnt" type="number" value="5" min="1" max="50" style="width:76px; height:34px; text-align:center;" />
            <button type="button" class="cui-submit-btn" id="btn-adm-issue" style="width:auto; height:34px; padding:0 16px; font-size:12px;">生成 PM- 卡密</button>
          </div>
        </div>
        <div id="adm-issued-wrap" style="display:none; flex-direction:column; gap:8px; margin-top:4px;">
          <textarea class="cui-input mono" id="adm-issued-out" rows="4" readonly style="height:auto; padding:10px; line-height:1.6;"></textarea>
          <div style="display:flex; gap:8px;">
            <button type="button" class="btn" id="btn-adm-copy-cards">📋 复制全部卡密</button>
            <button type="button" class="btn" id="btn-adm-dl-cards">⬇ 导出 TXT 文件</button>
          </div>
        </div>
      </div>

      <div class="cui-card">
        <div class="cui-card-title">
          <span>📋 卡密发行与核销审计（近 100 张）</span>
          <div class="cui-pills" id="adm-card-filters">
            <button type="button" class="cui-pill-btn purple ${_cardFilter === "all" ? "active" : ""}" data-cf="all">全部</button>
            <button type="button" class="cui-pill-btn purple ${_cardFilter === "unused" ? "active" : ""}" data-cf="unused">待核销</button>
            <button type="button" class="cui-pill-btn purple ${_cardFilter === "used" ? "active" : ""}" data-cf="used">已核销</button>
          </div>
        </div>
        <div class="cui-table-wrap">
          <table class="cui-table">
            <thead><tr><th>哈希指纹</th><th>面额</th><th>状态</th><th>生成时间</th><th>核销用户 / 时间</th></tr></thead>
            <tbody id="adm-cards-tbody"></tbody>
          </table>
        </div>
      </div>
    `;

    const drawCards = () => {
      const list = cards.filter((c) => (_cardFilter === "all" ? true : c.status === _cardFilter));
      const tbody = $("#adm-cards-tbody", body);
      tbody.innerHTML = list.length === 0
        ? `<tr><td colspan="5" style="text-align:center; color:var(--muted); padding:20px;">暂无卡密记录</td></tr>`
        : list.map((c) => `
          <tr>
            <td style="font-family:monospace; color:#93c5fd;">#${esc(c.code_preview)}</td>
            <td class="tabular"><strong>${c.yuan} 积分</strong></td>
            <td>${c.status === "used" ? `<span class="cui-badge slate">已核销</span>` : `<span class="cui-badge green">待核销</span>`}</td>
            <td class="tabular" style="color:var(--muted);">${esc(fmtDate(c.created_at))}</td>
            <td style="color:var(--muted);">${c.status === "used" ? `${esc(c.redeemed_by || "用户")} · ${esc(fmtDate(c.redeemed_at))}` : "—"}</td>
          </tr>
        `).join("");
    };

    $$("#adm-yuan-pills .cui-pill-btn", body).forEach((b) => {
      b.addEventListener("click", () => {
        issueYuan = Number(b.dataset.y || 10);
        $$("#adm-yuan-pills .cui-pill-btn", body).forEach((x) => x.classList.toggle("active", x === b));
      });
    });

    $("#btn-adm-issue", body).addEventListener("click", async () => {
      const cnt = Math.min(50, Math.max(1, Number($("#adm-card-cnt", body).value || 1)));
      try {
        const r = await api("/api/admin/cards/issue", { method: "POST", body: JSON.stringify({ yuan: issueYuan, count: cnt }) });
        $("#adm-issued-wrap", body).style.display = "flex";
        $("#adm-issued-out", body).value = (r.codes || []).join("\n");
        toast(`已生成 ${cnt} 张 ¥${issueYuan} 卡密`, "ok");
        const freshCards = await api("/api/admin/cards").catch(() => _adminCache.cards);
        _adminCache.cards = freshCards;
        drawCards();
      } catch (err) {
        toast(err.message, "err");
      }
    });

    $("#btn-adm-copy-cards", body).addEventListener("click", async () => {
      const txt = $("#adm-issued-out", body).value;
      if (!txt) return;
      try {
        await navigator.clipboard.writeText(txt);
        toast("已复制全部卡密到剪贴板", "ok");
      } catch {
        toast("复制失败，请手动选中复制", "err");
      }
    });

    $("#btn-adm-dl-cards", body).addEventListener("click", () => {
      const txt = $("#adm-issued-out", body).value;
      if (!txt) return;
      const blob = new Blob([txt + "\n"], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `promo-cards-${issueYuan}y.txt`;
      a.click();
      URL.revokeObjectURL(url);
    });

    $$("#adm-card-filters .cui-pill-btn", body).forEach((b) => {
      b.addEventListener("click", () => {
        _cardFilter = b.dataset.cf;
        $$("#adm-card-filters .cui-pill-btn", body).forEach((x) => x.classList.toggle("active", x === b));
        drawCards();
      });
    });

    drawCards();
  }

  function renderAdminLedger(body) {
    const rows = _adminCache.overview?.recent_usages || [];
    body.innerHTML = `
      <div class="cui-card">
        <div class="cui-card-title"><span>🧾 全站近 40 条模型与导出消费流水</span></div>
        <div class="cui-table-wrap">
          <table class="cui-table">
            <thead><tr><th>时间</th><th>用户</th><th>功能模块</th><th>调用模型</th><th>详情备注</th><th>消耗积分</th></tr></thead>
            <tbody>
              ${rows.length === 0 ? `<tr><td colspan="6" style="text-align:center; color:var(--muted); padding:22px;">暂无全站流水</td></tr>` : rows.map((r) => `
                <tr>
                  <td class="tabular" style="color:var(--muted); white-space:nowrap;">${esc(fmtDate(r.created_at))}</td>
                  <td><strong>${esc(r.username)}</strong></td>
                  <td>${esc(ACTION_LABELS[r.action] || r.action)}</td>
                  <td style="font-family:monospace; color:var(--muted);">${esc(r.model || "—")}</td>
                  <td style="color:#cbd5e1;">${esc(r.detail || "—")}</td>
                  <td class="tabular" style="font-weight:700;">${pts(r.cost_micro)}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  /* ---------------- Public API ---------------- */
  async function refreshSession() {
    try {
      _session = await api("/api/auth/session");
    } catch {
      _session = null;
    }
    renderTopbar();
    if (typeof _cfg.onSessionChange === "function") {
      _cfg.onSessionChange(_session);
    }
    return _session;
  }

  async function init(cfg = {}) {
    _cfg = { ..._cfg, ...cfg };
    mountDom();
    await refreshSession();
  }

  window.PromoCommercialUI = {
    init,
    refreshSession,
    getSession: () => _session,
    openAuth,
    openCenter,
    openAdmin,
    toast,
  };
})();
