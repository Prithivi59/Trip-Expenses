(function(){
  "use strict";

  var KEY_V2 = "trip-expenses-v2";
  var KEY_V1 = "trip-expenses-v1";
  var KEY_SYNC = "trip-expenses-sync-v1";

  var DEFAULT_CATS = [
    { name: "Food", icon: "🍽️", color: "#0f766e" },
    { name: "Travel", icon: "🚌", color: "#0284c7" },
    { name: "Stay", icon: "🏨", color: "#7c3aed" },
    { name: "Shopping", icon: "🛍️", color: "#db2777" },
    { name: "Fun", icon: "🎟️", color: "#d97706" },
    { name: "Other", icon: "📌", color: "#64748b" }
  ];
  var PALETTE = ["#0f766e","#0284c7","#7c3aed","#db2777","#d97706","#059669","#dc2626","#4f46e5","#0d9488","#ea580c"];

  var CURRENCIES = [
    { code: "INR", symbol: "₹", locale: "en-IN", label: "₹ INR" },
    { code: "USD", symbol: "$", locale: "en-US", label: "$ USD" },
    { code: "EUR", symbol: "€", locale: "de-DE", label: "€ EUR" },
    { code: "GBP", symbol: "£", locale: "en-GB", label: "£ GBP" },
    { code: "JPY", symbol: "¥", locale: "ja-JP", label: "¥ JPY" },
    { code: "AED", symbol: "د.إ ", locale: "en-AE", label: "AED" },
    { code: "SGD", symbol: "S$", locale: "en-SG", label: "S$ SGD" },
    { code: "THB", symbol: "฿", locale: "th-TH", label: "฿ THB" }
  ];

  var state = {
    theme: "auto",
    activeTripId: "",
    trips: []
  };

  var ui = {
    tab: "expenses",
    editingId: null,
    filterCat: "ALL",
    search: "",
    sort: "newest",
    selectedSplit: null,
    newTripMembers: ["Me"],
    undoBuffer: null,
    toastTimer: null,
    syncVersion: 0,
    syncAvailable: null,
    pushTimer: null,
    pushing: false,
    dirty: false,
    pendingRemote: null
  };

  function $(id){ return document.getElementById(id); }
  function uid(){ return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function todayISO(){
    var d = new Date();
    var off = d.getTimezoneOffset() * 60000;
    return new Date(d.getTime() - off).toISOString().slice(0, 10);
  }
  function clone(o){ return JSON.parse(JSON.stringify(o)); }

  function createTripObj(opts){
    opts = opts || {};
    return {
      id: uid(),
      name: opts.name || "My Trip",
      budget: Number(opts.budget) || 0,
      currency: opts.currency || "INR",
      startDate: opts.startDate || "",
      endDate: opts.endDate || "",
      members: Array.isArray(opts.members) && opts.members.length ? opts.members : ["Me"],
      categories: Array.isArray(opts.categories) && opts.categories.length ? opts.categories : clone(DEFAULT_CATS),
      items: Array.isArray(opts.items) ? opts.items : []
    };
  }

  function activeTrip(){
    var t = state.trips.find(function(x){ return x.id === state.activeTripId; });
    if (!t && state.trips.length){
      t = state.trips[0];
      state.activeTripId = t.id;
    }
    return t;
  }

  function getCurr(code){
    return CURRENCIES.find(function(c){ return c.code === code; }) || CURRENCIES[0];
  }

  function fmtMoney(n, trip){
    var c = getCurr((trip || activeTrip()).currency);
    var val = Number(n) || 0;
    var abs = Math.abs(val);
    var formatted = abs.toLocaleString(c.locale, { maximumFractionDigits: 2 });
    return (val < 0 ? "-" : "") + c.symbol + formatted;
  }

  function esc(s){
    return String(s == null ? "" : s).replace(/[&<>"']/g, function(ch){
      return { "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[ch];
    });
  }

  function load(){
    try{
      var raw = localStorage.getItem(KEY_V2);
      if (raw){
        var parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.trips) && parsed.trips.length){
          state = parsed;
          state.trips.forEach(normalizeTrip);
          if (!state.theme) state.theme = "auto";
          return;
        }
      }
      // Migrate from v1 if present
      var v1raw = localStorage.getItem(KEY_V1);
      if (v1raw){
        var v1 = JSON.parse(v1raw);
        if (v1 && Array.isArray(v1.items)){
          var migrated = createTripObj({
            name: v1.trip || "My Trip",
            budget: Number(v1.budget) || 0,
            items: v1.items.map(function(it){
              return {
                id: String(it.id || uid()),
                amount: Number(it.amount) || 0,
                cat: it.cat || "Other",
                ic: it.ic || "📌",
                note: it.note || "",
                date: it.date || "",
                paidBy: "Me",
                splitBetween: ["Me"]
              };
            })
          });
          state.trips = [migrated];
          state.activeTripId = migrated.id;
          save();
          return;
        }
      }
    }catch(e){}
    var def = createTripObj({ name: "Goa Trip" });
    state.trips = [def];
    state.activeTripId = def.id;
    save();
  }

  function normalizeTrip(t){
    if (!t.id) t.id = uid();
    if (!Array.isArray(t.members) || !t.members.length) t.members = ["Me"];
    if (!Array.isArray(t.categories) || !t.categories.length) t.categories = clone(DEFAULT_CATS);
    if (!Array.isArray(t.items)) t.items = [];
    if (!t.currency) t.currency = "INR";
    t.budget = Number(t.budget) || 0;
    t.items.forEach(function(it){
      it.id = String(it.id || uid());
      it.amount = Number(it.amount) || 0;
      if (!it.paidBy || t.members.indexOf(it.paidBy) === -1) it.paidBy = t.members[0];
      if (!Array.isArray(it.splitBetween) || !it.splitBetween.length){
        it.splitBetween = t.members.slice();
      }else{
        it.splitBetween = it.splitBetween.filter(function(m){ return t.members.indexOf(m) !== -1; });
        if (!it.splitBetween.length) it.splitBetween = t.members.slice();
      }
    });
  }

  var syncCfg = { dbUrl: "", room: "" };

  function cleanDbUrl(raw){
    var u = String(raw || "").trim().replace(/\.json$/i, "").replace(/\/+$/, "");
    if (/^https:\/\/[a-zA-Z0-9.-]+(\/.*)?$/.test(u)) return u;
    if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/.*)?$/i.test(u)) return u;
    return "";
  }

  function cleanRoom(raw){
    var r = String(raw || "").trim().replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-|-$/g, "");
    return r || "trip-room";
  }

  function loadSyncCfg(){
    try{
      var raw = localStorage.getItem(KEY_SYNC);
      if (raw){
        var d = JSON.parse(raw);
        if (d && d.dbUrl){
          syncCfg.dbUrl = cleanDbUrl(d.dbUrl);
          syncCfg.room = cleanRoom(d.room);
        }
      }
    }catch(e){}
  }

  function saveSyncCfg(){
    try{ localStorage.setItem(KEY_SYNC, JSON.stringify(syncCfg)); }catch(e){}
  }

  function parseSyncHash(){
    try{
      var h = (location.hash || "").replace(/^#/, "");
      if (!h || h.indexOf("db=") === -1) return false;
      var params = new URLSearchParams(h);
      var db = cleanDbUrl(params.get("db") || "");
      var rm = cleanRoom(params.get("room") || "");
      if (!db) return false;
      syncCfg.dbUrl = db;
      syncCfg.room = rm;
      saveSyncCfg();
      if (history && history.replaceState){
        history.replaceState(null, "", location.pathname + location.search);
      }else{
        location.hash = "";
      }
      return true;
    }catch(e){ return false; }
  }

  function getSyncEndpoint(){
    if (syncCfg.dbUrl){
      return {
        mode: "cloud",
        url: syncCfg.dbUrl + "/rooms/" + encodeURIComponent(syncCfg.room || "trip-room") + ".json"
      };
    }
    if (location.protocol === "http:" || location.protocol === "https:"){
      return { mode: "local", url: "/api/state" };
    }
    return null;
  }

  function renderSyncCard(){
    if (!$("syncDbUrl")) return;
    $("syncDbUrl").value = syncCfg.dbUrl || "";
    $("syncRoom").value = syncCfg.room || "";
    $("clearSyncCfg").style.display = syncCfg.dbUrl ? "block" : "none";
    $("syncModeLabel").textContent = syncCfg.dbUrl ? ("Cloud · " + syncCfg.room) : (ui.syncAvailable ? "Local Wi-Fi" : "Off");
  }

  function save(skipSync){
    try{ localStorage.setItem(KEY_V2, JSON.stringify(state)); }catch(e){}
    if (!skipSync){
      ui.dirty = true;
      schedulePush();
    }
  }

  function setSyncStatus(mode, text){
    var el = $("syncStatus");
    if (!el) return;
    el.className = "badge sync-badge" + (mode === "ok" ? " is-ok" : (mode === "warn" ? " is-warn" : ""));
    el.textContent = text;
  }

  function isEditingSensitiveField(){
    if (document.querySelector(".modal-backdrop.open")) return true;
    var active = document.activeElement;
    if (!active) return false;
    if (active.id === "tripNameInput" || active.id === "tripBudgetInput" || active.id === "syncDbUrl" || active.id === "syncRoom") return true;
    if (active.hasAttribute && active.hasAttribute("data-edit-member-idx")) return true;
    return false;
  }

  function applyRemotePayload(payload){
    if (!payload || !payload.data || !Array.isArray(payload.data.trips) || !payload.data.trips.length) return;
    if (isEditingSensitiveField()){
      ui.pendingRemote = payload;
      return;
    }
    ui.pendingRemote = null;
    payload.data.trips.forEach(normalizeTrip);
    state.trips = payload.data.trips;
    if (payload.data.activeTripId && state.trips.some(function(t){ return t.id === payload.data.activeTripId; })){
      state.activeTripId = payload.data.activeTripId;
    }else if (!state.trips.some(function(t){ return t.id === state.activeTripId; })){
      state.activeTripId = state.trips[0].id;
    }
    ui.syncVersion = payload.version || ui.syncVersion;
    save(true);
    render();
  }

  function schedulePush(){
    var ep = getSyncEndpoint();
    if (!ep) return;
    if (ep.mode === "local" && ui.syncAvailable === false) return;
    clearTimeout(ui.pushTimer);
    setSyncStatus("warn", "🔄 Syncing…");
    ui.pushTimer = setTimeout(pushState, 220);
  }

  function pushState(){
    var ep = getSyncEndpoint();
    if (!ep) return;
    if (ui.pushing){
      schedulePush();
      return;
    }
    ui.pushing = true;
    ui.dirty = false;
    var nextVer = (ui.syncVersion || 0) + 1;
    var reqBody = ep.mode === "cloud"
      ? { version: nextVer, updatedAt: new Date().toISOString(), data: { activeTripId: state.activeTripId, trips: state.trips } }
      : { data: { activeTripId: state.activeTripId, trips: state.trips } };
    fetch(ep.url, {
      method: ep.mode === "cloud" ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(reqBody)
    }).then(function(res){
      if (ep.mode === "local" && (res.status === 404 || res.status === 405)){
        ui.syncAvailable = false;
        setSyncStatus("", "📱 Local only");
        renderSyncCard();
        return null;
      }
      if (!res.ok) throw new Error("Sync failed");
      return res.json();
    }).then(function(payload){
      ui.pushing = false;
      if (!payload) return;
      ui.syncAvailable = true;
      if (payload.version) ui.syncVersion = payload.version;
      if (ui.dirty){
        schedulePush();
      }else{
        setSyncStatus("ok", ep.mode === "cloud" ? "🟢 Cloud synced" : "🟢 Synced");
        renderSyncCard();
      }
    }).catch(function(){
      ui.pushing = false;
      if (ep.mode === "cloud" || ui.syncAvailable !== false) setSyncStatus("warn", "📴 Offline");
    });
  }

  function pullState(){
    var ep = getSyncEndpoint();
    if (!ep){
      setSyncStatus("", "📱 Local only");
      return;
    }
    if (ep.mode === "local" && ui.syncAvailable === false) return;
    if (ui.dirty || ui.pushing) return;
    fetch(ep.url, { cache: "no-store" })
      .then(function(res){
        if (ep.mode === "local" && (res.status === 404 || res.status === 405)){
          ui.syncAvailable = false;
          setSyncStatus("", "📱 Local only");
          renderSyncCard();
          return undefined;
        }
        if (!res.ok) throw new Error("Pull failed");
        return res.json();
      })
      .then(function(payload){
        if (payload === undefined) return;
        ui.syncAvailable = true;
        if (!payload || payload.version === 0 && !payload.data){
          pushState();
          return;
        }
        if (payload.version > ui.syncVersion && payload.data){
          applyRemotePayload(payload);
        }
        setSyncStatus("ok", ep.mode === "cloud" ? "🟢 Cloud synced" : "🟢 Synced");
        renderSyncCard();
      })
      .catch(function(){
        if (ep.mode === "cloud" || ui.syncAvailable !== false) setSyncStatus("warn", "📴 Offline");
      });
  }

  function initSync(){
    loadSyncCfg();
    var joinedViaLink = parseSyncHash();
    renderSyncCard();
    if (!getSyncEndpoint()){
      ui.syncAvailable = false;
      setSyncStatus("", "📱 Local only");
      return;
    }
    if (joinedViaLink){
      setSyncStatus("warn", "🔄 Connecting…");
      showToast("Cloud sync connected ✓");
    }
    pullState();
    setInterval(function(){
      if (document.visibilityState === "visible") pullState();
    }, 2500);
    window.addEventListener("focus", pullState);
    document.addEventListener("visibilitychange", function(){
      if (document.visibilityState === "visible") pullState();
    });
    document.addEventListener("focusout", function(){
      setTimeout(function(){
        if (ui.pendingRemote && !isEditingSensitiveField()){
          applyRemotePayload(ui.pendingRemote);
        }
      }, 150);
    });
  }

  function showToast(msg, actionLabel, actionFn){
    clearTimeout(ui.toastTimer);
    $("toastMsg").textContent = msg;
    var btn = $("toastAction");
    if (actionLabel && typeof actionFn === "function"){
      btn.textContent = actionLabel;
      btn.style.display = "inline-block";
      btn.onclick = function(){
        btn.style.display = "none";
        $("toast").classList.remove("show");
        actionFn();
      };
    }else{
      btn.style.display = "none";
      btn.onclick = null;
    }
    $("toast").classList.add("show");
    ui.toastTimer = setTimeout(function(){
      $("toast").classList.remove("show");
    }, actionLabel ? 4500 : 2200);
  }

  function applyTheme(){
    var root = document.documentElement;
    if (state.theme === "light" || state.theme === "dark"){
      root.setAttribute("data-theme", state.theme);
    }else{
      root.removeAttribute("data-theme");
    }
    var icons = { auto: "🌓", light: "☀️", dark: "🌙" };
    $("themeBtn").textContent = icons[state.theme] || "🌓";
    $("themeBtn").title = "Theme: " + state.theme;
    var isDark = state.theme === "dark" || (state.theme === "auto" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
    $("metaThemeColor").setAttribute("content", isDark ? "#0d1015" : "#0f766e");
  }

  function catColor(trip, catName){
    var found = trip.categories.find(function(c){ return c.name === catName; });
    if (found && found.color) return found.color;
    var idx = Math.abs(catName.split("").reduce(function(a,c){ return a + c.charCodeAt(0); }, 0)) % PALETTE.length;
    return PALETTE[idx];
  }

  function renderTripSwitcher(){
    var sel = $("tripSwitcher");
    sel.innerHTML = state.trips.map(function(t){
      return '<option value="' + esc(t.id) + '">' + esc(t.name || "Untitled trip") + "</option>";
    }).join("");
    sel.value = state.activeTripId;
  }

  function renderCurrencySelects(){
    var opts = CURRENCIES.map(function(c){
      return '<option value="' + c.code + '">' + esc(c.label) + "</option>";
    }).join("");
    $("tripCurrency").innerHTML = opts;
    $("newTripCurr").innerHTML = opts;
  }

  function renderCategorySelect(trip){
    var sel = $("cat");
    var prev = sel.value;
    sel.innerHTML = trip.categories.map(function(c){
      return '<option value="' + esc(c.name) + "|" + esc(c.icon) + '">' + esc(c.icon + " " + c.name) + "</option>";
    }).join("");
    if (prev && Array.prototype.some.call(sel.options, function(o){ return o.value === prev; })){
      sel.value = prev;
    }
  }

  function renderHero(trip){
    var total = trip.items.reduce(function(a, x){ return a + x.amount; }, 0);
    $("total").textContent = fmtMoney(total, trip);
    $("heroMeta").textContent = (trip.name || "Trip") + " · Total spent";

    var badge = $("tripDatesBadge");
    if (trip.startDate || trip.endDate){
      badge.style.display = "inline-flex";
      badge.textContent = "📅 " + (trip.startDate || "…") + " → " + (trip.endDate || "…");
    }else{
      badge.style.display = "none";
    }

    var b = Number(trip.budget) || 0;
    var left = $("left"), bar = $("pbar");
    bar.classList.remove("is-warn", "is-over");
    if (b > 0){
      var pct = Math.min(100, (total / b) * 100);
      bar.style.width = pct.toFixed(1) + "%";
      if (total > b){
        bar.classList.add("is-over");
        left.textContent = fmtMoney(total - b, trip) + " over " + fmtMoney(b, trip) + " budget";
        left.className = "muted over";
      }else if (pct >= 80){
        bar.classList.add("is-warn");
        left.textContent = fmtMoney(b - total, trip) + " left of " + fmtMoney(b, trip) + " (" + Math.round(100 - pct) + "%)";
        left.className = "muted warn-text";
      }else{
        left.textContent = fmtMoney(b - total, trip) + " left of " + fmtMoney(b, trip) + " (" + Math.round(pct) + "% used)";
        left.className = "muted";
      }
    }else{
      bar.style.width = "0%";
      left.textContent = "Set a budget in Trips tab to track what’s left";
      left.className = "muted";
    }

    // Quick stats
    $("statCount").textContent = String(trip.items.length);
    var uniqueDays = {};
    var byCat = {};
    trip.items.forEach(function(x){
      if (x.date) uniqueDays[x.date] = true;
      byCat[x.cat] = (byCat[x.cat] || { sum: 0, ic: x.ic });
      byCat[x.cat].sum += x.amount;
    });
    var dayCount = Object.keys(uniqueDays).length || (trip.items.length ? 1 : 0);
    $("statDailyAvg").textContent = dayCount ? fmtMoney(total / dayCount, trip) : fmtMoney(0, trip);
    var topKey = Object.keys(byCat).sort(function(a, c){ return byCat[c].sum - byCat[a].sum; })[0];
    $("statTopCat").textContent = topKey ? (byCat[topKey].ic + " " + topKey) : "—";
  }

  function renderSplitForm(trip){
    var box = $("splitFields");
    if (trip.members.length < 2){
      box.style.display = "none";
      return;
    }
    box.style.display = "block";
    var paidSel = $("paidBy");
    var prevPaid = paidSel.value;
    paidSel.innerHTML = trip.members.map(function(m){
      return '<option value="' + esc(m) + '">' + esc(m) + "</option>";
    }).join("");
    if (prevPaid && trip.members.indexOf(prevPaid) !== -1) paidSel.value = prevPaid;

    if (!ui.selectedSplit){
      ui.selectedSplit = trip.members.slice();
    }else{
      ui.selectedSplit = ui.selectedSplit.filter(function(m){ return trip.members.indexOf(m) !== -1; });
      if (!ui.selectedSplit.length) ui.selectedSplit = trip.members.slice();
    }
    $("splitChips").innerHTML = trip.members.map(function(m){
      var active = ui.selectedSplit.indexOf(m) !== -1;
      return '<button type="button" class="chip' + (active ? " active" : "") + '" data-split-member="' + esc(m) + '">' + esc(m) + "</button>";
    }).join("");
  }

  function renderExpensesTab(trip){
    $("amtCurr").textContent = getCurr(trip.currency).symbol.trim();
    renderCategorySelect(trip);
    renderSplitForm(trip);

    // Filter chips
    var catsPresent = ["ALL"];
    trip.categories.forEach(function(c){ catsPresent.push(c.name); });
    trip.items.forEach(function(x){
      if (catsPresent.indexOf(x.cat) === -1) catsPresent.push(x.cat);
    });
    if (catsPresent.indexOf(ui.filterCat) === -1) ui.filterCat = "ALL";
    $("filterChips").innerHTML = catsPresent.map(function(cName){
      var catObj = trip.categories.find(function(c){ return c.name === cName; });
      var label = cName === "ALL" ? "All" : ((catObj ? catObj.icon + " " : "") + cName);
      return '<button type="button" class="chip' + (ui.filterCat === cName ? " active" : "") + '" data-filter-cat="' + esc(cName) + '">' + esc(label) + "</button>";
    }).join("");

    // Filter + search + sort
    var q = ui.search.trim().toLowerCase();
    var filtered = trip.items.filter(function(x){
      if (ui.filterCat !== "ALL" && x.cat !== ui.filterCat) return false;
      if (q){
        var hay = (x.note + " " + x.cat + " " + (x.paidBy || "") + " " + (x.date || "")).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    filtered.sort(function(a, b){
      if (ui.sort === "oldest") return (a.date || "").localeCompare(b.date || "") || a.id.localeCompare(b.id);
      if (ui.sort === "high") return b.amount - a.amount;
      if (ui.sort === "low") return a.amount - b.amount;
      return (b.date || "").localeCompare(a.date || "") || b.id.localeCompare(a.id);
    });

    $("filteredCount").textContent = filtered.length !== trip.items.length
      ? "(" + filtered.length + " of " + trip.items.length + ")"
      : (trip.items.length ? "(" + trip.items.length + ")" : "");

    var multiMember = trip.members.length > 1;
    $("list").innerHTML = filtered.length ? filtered.map(function(x){
      var splitMeta = multiMember
        ? ' · <span>Paid by ' + esc(x.paidBy) + (x.splitBetween.length < trip.members.length ? " (" + x.splitBetween.length + " split)" : "") + "</span>"
        : "";
      return '<div class="item">' +
        '<span class="ic">' + esc(x.ic || "📌") + "</span>" +
        '<div class="m"><b>' + esc(x.note || x.cat) + "</b>" +
        '<div class="sub"><span>' + esc(x.cat) + "</span>" + (x.date ? " · <span>" + esc(x.date) + "</span>" : "") + splitMeta + "</div></div>" +
        '<div class="right"><span class="amt">' + fmtMoney(x.amount, trip) + "</span>" +
        '<div class="actions">' +
        '<button class="act-btn" data-edit-id="' + esc(x.id) + '" title="Edit" aria-label="Edit expense">✏️</button>' +
        '<button class="act-btn del" data-del-id="' + esc(x.id) + '" title="Delete" aria-label="Delete expense">×</button>' +
        "</div></div></div>";
    }).join("") : '<div class="empty-state">' + (trip.items.length ? "No matching expenses." : "No expenses yet. Add your first one above!") + "</div>";
  }

  function renderInsightsTab(trip){
    var total = trip.items.reduce(function(a, x){ return a + x.amount; }, 0);
    $("insightsTotal").textContent = fmtMoney(total, trip);

    var by = {};
    trip.items.forEach(function(x){
      if (!by[x.cat]) by[x.cat] = { sum: 0, ic: x.ic, count: 0, color: catColor(trip, x.cat) };
      by[x.cat].sum += x.amount;
      by[x.cat].count += 1;
    });
    var keys = Object.keys(by).sort(function(a, c){ return by[c].sum - by[a].sum; });

    if (!keys.length || total <= 0){
      $("donutArea").innerHTML = '<div class="empty-state">Add expenses to view category breakdown.</div>';
      $("bk").innerHTML = "";
    }else{
      var r = 56, cx = 77, cy = 77, circ = 2 * Math.PI * r, offset = 0;
      var circles = keys.map(function(k){
        var frac = by[k].sum / total;
        var len = frac * circ;
        var seg = '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="' + by[k].color +
          '" stroke-width="22" stroke-dasharray="' + len.toFixed(2) + " " + (circ - len).toFixed(2) +
          '" stroke-dashoffset="' + (-offset).toFixed(2) + '" transform="rotate(-90 ' + cx + " " + cy + ')"/>';
        offset += len;
        return seg;
      }).join("");

      var legend = keys.map(function(k){
        var pct = Math.round((by[k].sum / total) * 100);
        return '<div class="legend-row"><span class="legend-left"><span class="dot" style="background:' + by[k].color + '"></span><span>' + esc(by[k].ic + " " + k) + '</span></span><b>' + pct + "%</b></div>";
      }).join("");

      $("donutArea").innerHTML =
        '<div class="donut-wrap">' +
        '<svg class="donut-svg" viewBox="0 0 154 154" aria-label="Category spending chart">' +
        circles +
        '<text x="77" y="73" text-anchor="middle" fill="var(--muted)" font-size="11" font-weight="600">TOTAL</text>' +
        '<text x="77" y="91" text-anchor="middle" fill="var(--text)" font-size="14" font-weight="800">' + esc(fmtMoney(total, trip)) + "</text>" +
        "</svg>" +
        '<div class="donut-legend">' + legend + "</div></div>";

      $("bk").innerHTML = keys.map(function(k){
        var p = (by[k].sum / total) * 100;
        return '<div class="cat"><div class="t"><span>' + esc(by[k].ic + " " + k) + ' <span class="muted">(' + by[k].count + ')</span></span><span><b>' + fmtMoney(by[k].sum, trip) + '</b> <span class="muted">(' + Math.round(p) + '%)</span></span></div>' +
          '<div class="b"><div style="width:' + p.toFixed(1) + "%;background:" + by[k].color + '"></div></div></div>';
      }).join("");
    }

    // Daily spending SVG bar chart
    var byDay = {};
    trip.items.forEach(function(x){
      if (x.date) byDay[x.date] = (byDay[x.date] || 0) + x.amount;
    });
    var days = Object.keys(byDay).sort();
    if (!days.length){
      $("dailyChart").innerHTML = '<div class="empty-state">No dated expenses yet.</div>';
      $("dailyAvgLabel").textContent = "";
    }else{
      var recentDays = days.slice(-10);
      var maxDay = Math.max.apply(null, recentDays.map(function(d){ return byDay[d]; })) || 1;
      var avgDay = recentDays.reduce(function(a, d){ return a + byDay[d]; }, 0) / recentDays.length;
      $("dailyAvgLabel").textContent = "Avg " + fmtMoney(avgDay, trip) + "/day";

      var w = Math.max(320, recentDays.length * 46), h = 150, padB = 26, padT = 20, chartH = h - padB - padT;
      var colW = w / recentDays.length;
      var barW = Math.min(28, colW * 0.56);
      var avgY = padT + chartH - (avgDay / maxDay) * chartH;

      var bars = recentDays.map(function(d, idx){
        var val = byDay[d];
        var bh = Math.max(3, (val / maxDay) * chartH);
        var x = idx * colW + (colW - barW) / 2;
        var y = padT + chartH - bh;
        var shortD = d.slice(5);
        return '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + bh.toFixed(1) + '" rx="5" fill="var(--accent)"></rect>' +
          '<text x="' + (x + barW / 2).toFixed(1) + '" y="' + (y - 5).toFixed(1) + '" text-anchor="middle" fill="var(--muted)" font-size="10">' + esc(val >= 1000 ? (val / 1000).toFixed(1) + "k" : String(Math.round(val))) + "</text>" +
          '<text x="' + (x + barW / 2).toFixed(1) + '" y="' + (h - 7) + '" text-anchor="middle" fill="var(--muted)" font-size="10">' + esc(shortD) + "</text>";
      }).join("");

      $("dailyChart").innerHTML =
        '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + " " + h + '" style="display:block;max-width:100%">' +
        '<line x1="0" y1="' + avgY.toFixed(1) + '" x2="' + w + '" y2="' + avgY.toFixed(1) + '" stroke="var(--warn)" stroke-dasharray="4 4" stroke-width="1.2"/>' +
        bars + "</svg>";
    }

    // Highlights
    if (trip.items.length){
      var maxItem = trip.items.reduce(function(a, b){ return b.amount > a.amount ? b : a; }, trip.items[0]);
      $("hlMax").textContent = fmtMoney(maxItem.amount, trip);
      $("hlAvg").textContent = fmtMoney(total / trip.items.length, trip);
      $("hlDays").textContent = String(days.length || 1);
    }else{
      $("hlMax").textContent = "—";
      $("hlAvg").textContent = "—";
      $("hlDays").textContent = "0";
    }

    // Budget pace note
    var paceEl = $("budgetPaceNote");
    if (trip.budget > 0 && trip.startDate && trip.endDate && trip.endDate >= trip.startDate){
      var msDay = 86400000;
      var totalTripDays = Math.round((new Date(trip.endDate) - new Date(trip.startDate)) / msDay) + 1;
      var remaining = trip.budget - total;
      var today = todayISO();
      var remDays = today <= trip.endDate
        ? Math.max(1, Math.round((new Date(trip.endDate) - new Date(today < trip.startDate ? trip.startDate : today)) / msDay) + 1)
        : 0;
      if (remaining >= 0 && remDays > 0){
        paceEl.textContent = "📅 " + totalTripDays + "-day trip · You can spend up to " + fmtMoney(remaining / remDays, trip) + "/day for the remaining " + remDays + " day(s).";
      }else if (remaining < 0){
        paceEl.textContent = "⚠️ You’ve exceeded your " + totalTripDays + "-day trip budget by " + fmtMoney(Math.abs(remaining), trip) + ".";
      }else{
        paceEl.textContent = "Trip ended with " + fmtMoney(remaining, trip) + " unspent.";
      }
    }else{
      paceEl.textContent = "Tip: Set start & end dates plus a budget in Trips tab for daily pace guidance.";
    }
  }

  function computeBalances(trip){
    var bal = {};
    trip.members.forEach(function(m){ bal[m] = { paid: 0, share: 0, net: 0 }; });
    trip.items.forEach(function(x){
      var payer = bal[x.paidBy] ? x.paidBy : trip.members[0];
      var splitters = (x.splitBetween || []).filter(function(m){ return !!bal[m]; });
      if (!splitters.length) splitters = trip.members.slice();
      bal[payer].paid += x.amount;
      var each = x.amount / splitters.length;
      splitters.forEach(function(m){ bal[m].share += each; });
    });
    trip.members.forEach(function(m){
      bal[m].net = Math.round((bal[m].paid - bal[m].share) * 100) / 100;
    });
    return bal;
  }

  function computeSettlements(trip, bal){
    var debtors = [], creditors = [];
    trip.members.forEach(function(m){
      var net = bal[m].net;
      if (net < -0.01) debtors.push({ name: m, amt: -net });
      else if (net > 0.01) creditors.push({ name: m, amt: net });
    });
    debtors.sort(function(a, b){ return b.amt - a.amt; });
    creditors.sort(function(a, b){ return b.amt - a.amt; });

    var tx = [], i = 0, j = 0;
    while (i < debtors.length && j < creditors.length){
      var pay = Math.min(debtors[i].amt, creditors[j].amt);
      if (pay > 0.01){
        tx.push({ from: debtors[i].name, to: creditors[j].name, amount: pay });
      }
      debtors[i].amt -= pay;
      creditors[j].amt -= pay;
      if (debtors[i].amt <= 0.01) i++;
      if (creditors[j].amt <= 0.01) j++;
    }
    return tx;
  }

  function renderSplitTab(trip){
    $("memberCount").textContent = trip.members.length + (trip.members.length === 1 ? " person" : " people");
    $("memberList").innerHTML = trip.members.map(function(m, idx){
      var rm = trip.members.length > 1
        ? '<button type="button" class="icon-btn" data-rm-member="' + esc(m) + '" aria-label="Remove ' + esc(m) + '">×</button>'
        : "";
      return '<div class="member-edit-row">' +
        '<input type="text" value="' + esc(m) + '" data-edit-member-idx="' + idx + '" placeholder="Person ' + (idx + 1) + '" autocapitalize="words" enterkeyhint="done">' +
        rm + "</div>";
    }).join("");

    var bal = computeBalances(trip);
    $("balancesList").innerHTML = trip.members.map(function(m){
      var b = bal[m];
      var cls = b.net > 0.01 ? "ok-text" : (b.net < -0.01 ? "over" : "muted");
      var label = b.net > 0.01 ? ("gets " + fmtMoney(b.net, trip)) : (b.net < -0.01 ? ("owes " + fmtMoney(-b.net, trip)) : "settled");
      return '<div class="balance-row"><div><b>' + esc(m) + '</b><div class="muted">Paid ' + fmtMoney(b.paid, trip) + " · Share " + fmtMoney(b.share, trip) + '</div></div><span class="' + cls + '">' + label + "</span></div>";
    }).join("");

    var tx = computeSettlements(trip, bal);
    $("copySettleBtn").style.display = tx.length ? "inline-block" : "none";
    $("settlementsList").innerHTML = tx.length ? tx.map(function(s){
      return '<div class="settle-row"><span><b>' + esc(s.from) + '</b><span class="settle-arrow">→</span><b>' + esc(s.to) + "</b></span><b>" + fmtMoney(s.amount, trip) + "</b></div>";
    }).join("") : '<div class="empty-state">All settled up! 🎉</div>';
  }

  function renderTripsTab(trip){
    $("tripNameInput").value = trip.name || "";
    $("tripBudgetInput").value = trip.budget || "";
    $("tripCurrency").value = trip.currency || "INR";
    $("tripStart").value = trip.startDate || "";
    $("tripEnd").value = trip.endDate || "";

    $("tripsList").innerHTML = state.trips.map(function(t){
      var sum = t.items.reduce(function(a, x){ return a + x.amount; }, 0);
      var isAct = t.id === trip.id;
      return '<div class="trip-item' + (isAct ? " is-active" : "") + '">' +
        '<div style="min-width:0;flex:1"><b>' + esc(t.name || "Untitled") + (isAct ? " (active)" : "") + '</b>' +
        '<div class="muted">' + t.items.length + " items · " + fmtMoney(sum, t) + (t.budget ? " / " + fmtMoney(t.budget, t) : "") + "</div></div>" +
        '<div style="display:flex;gap:6px;flex-shrink:0">' +
        (!isAct ? '<button class="btn-secondary btn-sm" data-switch-trip="' + esc(t.id) + '">Open</button>' : "") +
        (state.trips.length > 1 ? '<button class="btn-danger btn-sm" data-del-trip="' + esc(t.id) + '" aria-label="Delete trip">Delete</button>' : "") +
        "</div></div>";
    }).join("");

    $("catManagerList").innerHTML = trip.categories.map(function(c, idx){
      var canDel = trip.categories.length > 1;
      return '<span class="member-pill">' + esc(c.icon + " " + c.name) +
        (canDel ? '<button type="button" data-del-cat="' + idx + '" aria-label="Delete category">×</button>' : "") +
        "</span>";
    }).join("");
  }

  function render(){
    var trip = activeTrip();
    renderTripSwitcher();
    renderHero(trip);
    renderExpensesTab(trip);
    renderInsightsTab(trip);
    renderSplitTab(trip);
    renderTripsTab(trip);
  }

  function switchTab(name){
    ui.tab = name;
    document.querySelectorAll(".tab-btn").forEach(function(b){
      var act = b.getAttribute("data-tab") === name;
      b.classList.toggle("active", act);
      b.setAttribute("aria-selected", act ? "true" : "false");
    });
    document.querySelectorAll(".tab-panel").forEach(function(p){
      p.classList.toggle("active", p.id === "tab-" + name);
    });
  }

  function resetForm(){
    ui.editingId = null;
    $("editBanner").style.display = "none";
    $("add").textContent = "Add expense";
    $("amt").value = "";
    $("note").value = "";
    $("date").value = todayISO();
    var trip = activeTrip();
    ui.selectedSplit = trip.members.slice();
    renderSplitForm(trip);
  }

  function addCustomCategory(icon, name){
    var trip = activeTrip();
    name = (name || "").trim();
    icon = (icon || "✨").trim() || "✨";
    if (!name){ showToast("Enter a category name"); return false; }
    if (trip.categories.some(function(c){ return c.name.toLowerCase() === name.toLowerCase(); })){
      showToast("Category already exists");
      return false;
    }
    var color = PALETTE[trip.categories.length % PALETTE.length];
    trip.categories.push({ name: name, icon: icon, color: color });
    save();
    render();
    $("cat").value = name + "|" + icon;
    showToast("Added " + icon + " " + name);
    return true;
  }

  // Event bindings
  document.querySelector(".tabs").addEventListener("click", function(e){
    var btn = e.target.closest("[data-tab]");
    if (btn) switchTab(btn.getAttribute("data-tab"));
  });

  $("themeBtn").addEventListener("click", function(){
    var order = ["auto", "light", "dark"];
    state.theme = order[(order.indexOf(state.theme) + 1) % order.length];
    save();
    applyTheme();
    showToast("Theme: " + state.theme);
  });

  $("tripSwitcher").addEventListener("change", function(){
    state.activeTripId = this.value;
    ui.filterCat = "ALL";
    ui.search = "";
    $("searchInput").value = "";
    resetForm();
    save();
    render();
  });

  // Add or update expense
  function submitExpense(){
    var trip = activeTrip();
    var a = parseFloat($("amt").value);
    if (!Number.isFinite(a) || a <= 0){
      $("amt").focus();
      showToast("Enter a valid amount");
      return;
    }
    var c = $("cat").value.split("|");
    var catName = c[0] || "Other";
    var catIcon = c[1] || "📌";
    var paidBy = trip.members.length > 1 ? $("paidBy").value : trip.members[0];
    var splitBetween = (trip.members.length > 1 && ui.selectedSplit && ui.selectedSplit.length)
      ? ui.selectedSplit.slice()
      : trip.members.slice();

    if (ui.editingId){
      var item = trip.items.find(function(x){ return x.id === ui.editingId; });
      if (item){
        item.amount = a;
        item.cat = catName;
        item.ic = catIcon;
        item.note = $("note").value.trim();
        item.date = $("date").value;
        item.paidBy = paidBy;
        item.splitBetween = splitBetween;
        showToast("Expense updated");
      }
      resetForm();
    }else{
      trip.items.push({
        id: uid(),
        amount: a,
        cat: catName,
        ic: catIcon,
        note: $("note").value.trim(),
        date: $("date").value,
        paidBy: paidBy,
        splitBetween: splitBetween
      });
      $("amt").value = "";
      $("note").value = "";
      ui.selectedSplit = trip.members.slice();
      showToast("Expense added");
    }
    save();
    render();
  }

  $("add").addEventListener("click", submitExpense);
  ["amt", "note"].forEach(function(id){
    $(id).addEventListener("keydown", function(e){
      if (e.key === "Enter"){ e.preventDefault(); submitExpense(); }
    });
  });

  $("cancelEdit").addEventListener("click", resetForm);

  $("splitChips").addEventListener("click", function(e){
    var btn = e.target.closest("[data-split-member]");
    if (!btn) return;
    var m = btn.getAttribute("data-split-member");
    var idx = ui.selectedSplit.indexOf(m);
    if (idx !== -1){
      if (ui.selectedSplit.length === 1){ showToast("At least 1 person must be selected"); return; }
      ui.selectedSplit.splice(idx, 1);
    }else{
      ui.selectedSplit.push(m);
    }
    renderSplitForm(activeTrip());
  });

  $("filterChips").addEventListener("click", function(e){
    var btn = e.target.closest("[data-filter-cat]");
    if (!btn) return;
    ui.filterCat = btn.getAttribute("data-filter-cat");
    renderExpensesTab(activeTrip());
  });

  $("searchInput").addEventListener("input", function(){
    ui.search = this.value;
    renderExpensesTab(activeTrip());
  });

  $("sortOrder").addEventListener("change", function(){
    ui.sort = this.value;
    renderExpensesTab(activeTrip());
  });

  $("list").addEventListener("click", function(e){
    var trip = activeTrip();
    var delBtn = e.target.closest("[data-del-id]");
    if (delBtn){
      var id = delBtn.getAttribute("data-del-id");
      var idx = trip.items.findIndex(function(x){ return x.id === id; });
      if (idx === -1) return;
      var removed = trip.items.splice(idx, 1)[0];
      if (ui.editingId === id) resetForm();
      save();
      render();
      ui.undoBuffer = { tripId: trip.id, item: removed, index: idx };
      showToast("Expense deleted", "Undo", function(){
        if (!ui.undoBuffer) return;
        var target = state.trips.find(function(t){ return t.id === ui.undoBuffer.tripId; });
        if (target){
          target.items.splice(Math.min(ui.undoBuffer.index, target.items.length), 0, ui.undoBuffer.item);
          save();
          render();
        }
        ui.undoBuffer = null;
      });
      return;
    }

    var editBtn = e.target.closest("[data-edit-id]");
    if (editBtn){
      var eid = editBtn.getAttribute("data-edit-id");
      var it = trip.items.find(function(x){ return x.id === eid; });
      if (!it) return;
      ui.editingId = it.id;
      $("editBanner").style.display = "flex";
      $("add").textContent = "Save changes";
      $("amt").value = it.amount;
      $("note").value = it.note || "";
      $("date").value = it.date || "";
      // Ensure category exists in dropdown
      var catVal = it.cat + "|" + (it.ic || "📌");
      if (!Array.prototype.some.call($("cat").options, function(o){ return o.value === catVal; })){
        trip.categories.push({ name: it.cat, icon: it.ic || "📌", color: catColor(trip, it.cat) });
        renderCategorySelect(trip);
      }
      $("cat").value = catVal;
      if (trip.members.length > 1){
        $("paidBy").value = it.paidBy;
        ui.selectedSplit = it.splitBetween.slice();
        renderSplitForm(trip);
      }
      $("amt").focus();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  });

  // Split tab events
  function addMember(){
    var trip = activeTrip();
    var name = $("newMemberName").value.trim();
    if (!name) return;
    if (trip.members.some(function(m){ return m.toLowerCase() === name.toLowerCase(); })){
      showToast("Traveler already added");
      return;
    }
    trip.members.push(name);
    $("newMemberName").value = "";
    ui.selectedSplit = trip.members.slice();
    save();
    render();
    showToast("Added " + name);
  }
  $("addMemberBtn").addEventListener("click", addMember);
  $("newMemberName").addEventListener("keydown", function(e){
    if (e.key === "Enter"){ e.preventDefault(); addMember(); }
  });

  $("memberList").addEventListener("click", function(e){
    var btn = e.target.closest("[data-rm-member]");
    if (!btn) return;
    var name = btn.getAttribute("data-rm-member");
    var trip = activeTrip();
    if (trip.members.length <= 1) return;
    trip.members = trip.members.filter(function(m){ return m !== name; });
    normalizeTrip(trip);
    ui.selectedSplit = trip.members.slice();
    save();
    render();
  });

  function commitMemberRename(inputEl){
    var idx = Number(inputEl.getAttribute("data-edit-member-idx"));
    var trip = activeTrip();
    var oldName = trip.members[idx];
    if (oldName == null) return;
    var nextName = inputEl.value.trim();
    if (!nextName){
      inputEl.value = oldName;
      return;
    }
    if (nextName === oldName) return;
    if (trip.members.some(function(m, i){ return i !== idx && m.toLowerCase() === nextName.toLowerCase(); })){
      showToast(nextName + " already exists");
      inputEl.value = oldName;
      return;
    }
    trip.members[idx] = nextName;
    trip.items.forEach(function(it){
      if (it.paidBy === oldName) it.paidBy = nextName;
      if (Array.isArray(it.splitBetween)){
        it.splitBetween = it.splitBetween.map(function(m){ return m === oldName ? nextName : m; });
      }
    });
    if (Array.isArray(ui.selectedSplit)){
      ui.selectedSplit = ui.selectedSplit.map(function(m){ return m === oldName ? nextName : m; });
    }
    save();
    render();
    showToast("Renamed to " + nextName);
  }
  $("memberList").addEventListener("change", function(e){
    var inp = e.target.closest("[data-edit-member-idx]");
    if (inp) commitMemberRename(inp);
  });
  $("memberList").addEventListener("keydown", function(e){
    var inp = e.target.closest("[data-edit-member-idx]");
    if (inp && e.key === "Enter"){
      e.preventDefault();
      inp.blur();
    }
  });

  $("copySettleBtn").addEventListener("click", function(){
    var trip = activeTrip();
    var bal = computeBalances(trip);
    var tx = computeSettlements(trip, bal);
    var text = (trip.name || "Trip") + " settlements:\n" + tx.map(function(s){
      return s.from + " → " + s.to + ": " + fmtMoney(s.amount, trip);
    }).join("\n");
    copyText(text, "Settlements copied ✓");
  });

  // Trips & settings tab events
  $("tripNameInput").addEventListener("input", function(){
    activeTrip().name = this.value;
    save();
    renderTripSwitcher();
    renderHero(activeTrip());
    renderTripsTabListOnly();
  });
  function renderTripsTabListOnly(){
    var trip = activeTrip();
    $("tripsList").querySelectorAll(".trip-item.is-active b").forEach(function(b){
      b.textContent = (trip.name || "Untitled") + " (active)";
    });
  }
  $("tripBudgetInput").addEventListener("input", function(){
    activeTrip().budget = Number(this.value) || 0;
    save();
    renderHero(activeTrip());
    renderInsightsTab(activeTrip());
  });
  $("tripCurrency").addEventListener("change", function(){
    activeTrip().currency = this.value;
    save();
    render();
  });
  $("tripStart").addEventListener("change", function(){
    activeTrip().startDate = this.value;
    save();
    renderHero(activeTrip());
    renderInsightsTab(activeTrip());
  });
  $("tripEnd").addEventListener("change", function(){
    activeTrip().endDate = this.value;
    save();
    renderHero(activeTrip());
    renderInsightsTab(activeTrip());
  });

  $("tripsList").addEventListener("click", function(e){
    var sw = e.target.closest("[data-switch-trip]");
    if (sw){
      state.activeTripId = sw.getAttribute("data-switch-trip");
      ui.filterCat = "ALL";
      resetForm();
      save();
      render();
      showToast("Switched to " + (activeTrip().name || "trip"));
      return;
    }
    var del = e.target.closest("[data-del-trip]");
    if (del && state.trips.length > 1){
      var id = del.getAttribute("data-del-trip");
      var target = state.trips.find(function(t){ return t.id === id; });
      if (confirm('Delete trip "' + ((target && target.name) || "Untitled") + '"?')){
        state.trips = state.trips.filter(function(t){ return t.id !== id; });
        if (state.activeTripId === id) state.activeTripId = state.trips[0].id;
        resetForm();
        save();
        render();
        showToast("Trip deleted");
      }
    }
  });

  $("addCustomCatBtn").addEventListener("click", function(){
    if (addCustomCategory($("customCatIcon").value, $("customCatName").value)){
      $("customCatIcon").value = "";
      $("customCatName").value = "";
    }
  });
  $("customCatName").addEventListener("keydown", function(e){
    if (e.key === "Enter"){ e.preventDefault(); $("addCustomCatBtn").click(); }
  });
  $("catManagerList").addEventListener("click", function(e){
    var btn = e.target.closest("[data-del-cat]");
    if (!btn) return;
    var trip = activeTrip();
    if (trip.categories.length <= 1) return;
    var idx = Number(btn.getAttribute("data-del-cat"));
    trip.categories.splice(idx, 1);
    save();
    render();
  });

  // Modals
  function openModal(id){ $(id).classList.add("open"); }
  function closeModal(id){
    $(id).classList.remove("open");
    if (ui.pendingRemote && !ui.dirty && !isEditingSensitiveField()){
      applyRemotePayload(ui.pendingRemote);
    }
  }

  $("openCatModal").addEventListener("click", function(){
    $("modalCatIcon").value = "✨";
    $("modalCatName").value = "";
    openModal("catModal");
    $("modalCatName").focus();
  });
  $("closeCatModal").addEventListener("click", function(){ closeModal("catModal"); });
  $("saveModalCat").addEventListener("click", function(){
    if (addCustomCategory($("modalCatIcon").value, $("modalCatName").value)){
      closeModal("catModal");
    }
  });
  $("modalCatName").addEventListener("keydown", function(e){
    if (e.key === "Enter"){ e.preventDefault(); $("saveModalCat").click(); }
  });

  function renderNewTripMembers(){
    $("newTripMemberList").innerHTML = ui.newTripMembers.map(function(m, idx){
      var rm = ui.newTripMembers.length > 1
        ? '<button type="button" class="icon-btn" data-rm-new-member="' + idx + '" aria-label="Remove person ' + (idx + 1) + '">×</button>'
        : "";
      return '<div class="member-edit-row">' +
        '<input type="text" value="' + esc(m) + '" data-new-member-idx="' + idx + '" placeholder="Person ' + (idx + 1) + '" autocapitalize="words" enterkeyhint="' + (idx === ui.newTripMembers.length - 1 ? "done" : "next") + '">' +
        rm + "</div>";
    }).join("");

    var len = ui.newTripMembers.length;
    $("newTripHeadPresets").querySelectorAll(".chip").forEach(function(c){
      c.classList.toggle("active", Number(c.getAttribute("data-head-preset")) === len);
    });
  }

  function openNewTripModal(){
    $("newTripName").value = "";
    $("newTripBudget").value = "";
    $("newTripCurr").value = activeTrip().currency || "INR";
    $("newTripStart").value = "";
    $("newTripEnd").value = "";
    ui.newTripMembers = [""];
    renderNewTripMembers();
    openModal("tripModal");
    $("newTripName").focus();
  }
  $("newTripQuick").addEventListener("click", openNewTripModal);
  $("newTripBtn").addEventListener("click", openNewTripModal);
  $("closeTripModal").addEventListener("click", function(){ closeModal("tripModal"); });

  $("addNewTripMemberBtn").addEventListener("click", function(){
    ui.newTripMembers.push("");
    renderNewTripMembers();
    var inputs = $("newTripMemberList").querySelectorAll("input");
    if (inputs.length) inputs[inputs.length - 1].focus();
  });

  $("newTripMemberList").addEventListener("input", function(e){
    var inp = e.target.closest("[data-new-member-idx]");
    if (!inp) return;
    var idx = Number(inp.getAttribute("data-new-member-idx"));
    ui.newTripMembers[idx] = inp.value;
  });

  $("newTripMemberList").addEventListener("keydown", function(e){
    var inp = e.target.closest("[data-new-member-idx]");
    if (!inp || e.key !== "Enter") return;
    e.preventDefault();
    var idx = Number(inp.getAttribute("data-new-member-idx"));
    var next = $("newTripMemberList").querySelector('[data-new-member-idx="' + (idx + 1) + '"]');
    if (next){
      next.focus();
    }else{
      $("createTripConfirm").click();
    }
  });

  $("newTripMemberList").addEventListener("click", function(e){
    var rm = e.target.closest("[data-rm-new-member]");
    if (!rm) return;
    var idx = Number(rm.getAttribute("data-rm-new-member"));
    if (ui.newTripMembers.length > 1){
      ui.newTripMembers.splice(idx, 1);
      renderNewTripMembers();
    }
  });

  $("newTripHeadPresets").addEventListener("click", function(e){
    var btn = e.target.closest("[data-head-preset]");
    if (!btn) return;
    var count = Number(btn.getAttribute("data-head-preset")) || 1;
    if (ui.newTripMembers.length > count){
      ui.newTripMembers = ui.newTripMembers.slice(0, count);
    }else{
      while (ui.newTripMembers.length < count) ui.newTripMembers.push("");
    }
    renderNewTripMembers();
    var firstEmpty = Array.prototype.find.call($("newTripMemberList").querySelectorAll("input"), function(el){ return !el.value.trim(); });
    if (firstEmpty) firstEmpty.focus();
  });

  $("createTripConfirm").addEventListener("click", function(){
    var start = $("newTripStart").value;
    var end = $("newTripEnd").value;
    if (start && end && end < start){
      showToast("End date must be on or after start date");
      $("newTripEnd").focus();
      return;
    }
    var seen = {}, members = [];
    ui.newTripMembers.forEach(function(raw, idx){
      var fallback = ui.newTripMembers.length === 1 ? "Me" : ("Person " + (idx + 1));
      var n = (raw || "").trim() || fallback;
      if (!seen[n.toLowerCase()]){
        seen[n.toLowerCase()] = true;
        members.push(n);
      }
    });
    if (!members.length) members = ["Me"];
    var name = $("newTripName").value.trim() || ("Trip " + (state.trips.length + 1));
    var t = createTripObj({
      name: name,
      budget: Number($("newTripBudget").value) || 0,
      currency: $("newTripCurr").value || "INR",
      startDate: start,
      endDate: end,
      members: members
    });
    state.trips.push(t);
    state.activeTripId = t.id;
    ui.filterCat = "ALL";
    resetForm();
    save();
    render();
    closeModal("tripModal");
    showToast("Created " + name);
  });
  ["newTripName", "newTripBudget"].forEach(function(id){
    $(id).addEventListener("keydown", function(e){
      if (e.key === "Enter"){ e.preventDefault(); $("createTripConfirm").click(); }
    });
  });

  ["catModal", "tripModal"].forEach(function(id){
    $(id).addEventListener("click", function(e){
      if (e.target === this) closeModal(id);
    });
  });
  document.addEventListener("keydown", function(e){
    if (e.key === "Escape"){
      closeModal("catModal");
      closeModal("tripModal");
    }
  });

  // Export & Import helpers
  function copyText(text, successMsg){
    if (navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(text).then(function(){ showToast(successMsg); }).catch(fallbackCopy);
    }else{
      fallbackCopy();
    }
    function fallbackCopy(){
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try{ document.execCommand("copy"); showToast(successMsg); }catch(e){ showToast("Copy failed"); }
      document.body.removeChild(ta);
    }
  }

  function downloadFile(filename, content, mime){
    var blob = new Blob([content], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function(){ URL.revokeObjectURL(url); }, 1000);
  }

  function slug(s){ return (s || "trip").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "trip"; }

  $("expSummary").addEventListener("click", function(){
    var trip = activeTrip();
    var total = trip.items.reduce(function(a, x){ return a + x.amount; }, 0);
    var lines = [
      (trip.name || "Trip") + " – total " + fmtMoney(total, trip) + (trip.budget ? " of " + fmtMoney(trip.budget, trip) : "")
    ];
    trip.items.forEach(function(x){
      lines.push((x.date || "") + " " + x.cat + " " + fmtMoney(x.amount, trip) + (x.note ? " (" + x.note + ")" : "") + (trip.members.length > 1 ? " [paid by " + x.paidBy + "]" : ""));
    });
    copyText(lines.join("\n"), "Summary copied ✓");
  });

  $("expCsv").addEventListener("click", function(){
    var trip = activeTrip();
    var curr = trip.currency;
    function csvCell(v){
      var s = String(v == null ? "" : v);
      if (/^[=+\-@]/.test(s)) s = "'" + s;
      return '"' + s.replace(/"/g, '""') + '"';
    }
    var rows = [["Date", "Category", "Note", "Amount", "Currency", "Paid By", "Split Among"].map(csvCell).join(",")];
    trip.items.forEach(function(x){
      rows.push([
        x.date || "",
        x.cat,
        x.note || "",
        x.amount,
        curr,
        x.paidBy || "",
        (x.splitBetween || []).join("; ")
      ].map(csvCell).join(","));
    });
    downloadFile(slug(trip.name) + "-expenses.csv", rows.join("\r\n"), "text/csv;charset=utf-8");
    showToast("CSV exported ✓");
  });

  $("expJson").addEventListener("click", function(){
    downloadFile("trip-expenses-backup.json", JSON.stringify(state, null, 2), "application/json");
    showToast("Backup downloaded ✓");
  });

  $("impJsonBtn").addEventListener("click", function(){ $("impJsonFile").click(); });
  $("impJsonFile").addEventListener("change", function(){
    var file = this.files && this.files[0];
    this.value = "";
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function(){
      try{
        var data = JSON.parse(String(reader.result || ""));
        if (data && Array.isArray(data.trips) && data.trips.length){
          data.trips.forEach(normalizeTrip);
          state.trips = data.trips;
          state.activeTripId = data.activeTripId || data.trips[0].id;
          if (data.theme) state.theme = data.theme;
          save();
          applyTheme();
          resetForm();
          render();
          showToast("Backup restored ✓");
        }else if (data && Array.isArray(data.items)){
          var imported = createTripObj({ name: data.trip || "Imported Trip", budget: data.budget || 0, items: data.items });
          normalizeTrip(imported);
          state.trips.push(imported);
          state.activeTripId = imported.id;
          save();
          resetForm();
          render();
          showToast("Trip imported ✓");
        }else{
          showToast("Invalid backup file");
        }
      }catch(e){
        showToast("Could not read JSON file");
      }
    };
    reader.readAsText(file);
  });

  $("syncStatus").addEventListener("click", function(){
    switchTab("trips");
    var card = $("cloudSyncCard");
    if (card) card.scrollIntoView({ behavior: "smooth", block: "center" });
  });

  $("genSyncRoom").addEventListener("click", function(){
    var base = slug((activeTrip() && activeTrip().name) || "trip").slice(0, 12);
    $("syncRoom").value = base + "-" + Math.random().toString(36).slice(2, 6);
  });

  $("saveSyncCfg").addEventListener("click", function(){
    var db = cleanDbUrl($("syncDbUrl").value);
    if (!db){
      showToast("Enter a valid https:// Firebase URL");
      $("syncDbUrl").focus();
      return;
    }
    var room = cleanRoom($("syncRoom").value);
    $("syncDbUrl").value = db;
    $("syncRoom").value = room;
    syncCfg.dbUrl = db;
    syncCfg.room = room;
    saveSyncCfg();
    ui.syncVersion = 0;
    ui.syncAvailable = true;
    ui.dirty = false;
    renderSyncCard();
    setSyncStatus("warn", "🔄 Connecting…");
    pullState();
    showToast("Cloud sync saved");
  });

  $("copySyncLink").addEventListener("click", function(){
    var db = cleanDbUrl($("syncDbUrl").value || syncCfg.dbUrl);
    if (!db){
      showToast("Connect a Firebase URL first");
      $("syncDbUrl").focus();
      return;
    }
    var room = cleanRoom($("syncRoom").value || syncCfg.room);
    var base = (location.protocol === "http:" || location.protocol === "https:")
      ? (location.origin + location.pathname)
      : "trip-expenses.html";
    var link = base + "#db=" + encodeURIComponent(db) + "&room=" + encodeURIComponent(room);
    copyText(link, "Invite link copied ✓");
  });

  $("clearSyncCfg").addEventListener("click", function(){
    syncCfg.dbUrl = "";
    syncCfg.room = "";
    saveSyncCfg();
    ui.syncVersion = 0;
    ui.syncAvailable = null;
    ui.dirty = false;
    renderSyncCard();
    pullState();
    showToast("Cloud sync disconnected");
  });

  $("clrTrip").addEventListener("click", function(){
    var trip = activeTrip();
    if (!trip.items.length){ showToast("No expenses to clear"); return; }
    if (confirm('Delete all expenses in "' + (trip.name || "this trip") + '"?')){
      trip.items = [];
      resetForm();
      save();
      render();
      showToast("Expenses cleared");
    }
  });

  // Offline / PWA manifest & service worker registration (safe for both http(s) and file://)
  function initPWA(){
    try{
      var isHttp = location.protocol === "https:" || location.protocol === "http:";
      var link = document.createElement("link");
      link.rel = "manifest";
      if (isHttp){
        link.href = "manifest.webmanifest";
        document.head.appendChild(link);
        if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")){
          navigator.serviceWorker.register("./sw.js").catch(function(){});
        }
      }else{
        var manifest = {
          name: "Trip Expenses",
          short_name: "Trip Expenses",
          start_url: ".",
          display: "standalone",
          background_color: "#f4f6f8",
          theme_color: "#0f766e",
          icons: [{
            src: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 192 192'%3E%3Crect width='192' height='192' rx='42' fill='%230f766e'/%3E%3Ctext x='50%25' y='54%25' dominant-baseline='middle' text-anchor='middle' font-size='96'%3E%E2%9C%88%EF%B8%8F%3C/text%3E%3C/svg%3E",
            sizes: "192x192",
            type: "image/svg+xml"
          }]
        };
        var mBlob = new Blob([JSON.stringify(manifest)], { type: "application/manifest+json" });
        link.href = URL.createObjectURL(mBlob);
        document.head.appendChild(link);
      }
    }catch(e){}
  }

  // Init
  load();
  applyTheme();
  renderCurrencySelects();
  $("date").value = todayISO();
  render();
  initPWA();
  initSync();
})();
