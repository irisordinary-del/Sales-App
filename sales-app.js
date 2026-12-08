// === sales-app.js ===
// v2 — 2026-05-21 | fixes: BUG-10 TAB_STORAGE_KEY per-user, perf cleanup

// ✅ Inline toast
function _fmtB(n) {
    if (!n) return '0';
    return Math.round(n).toLocaleString('th-TH');
}

function showSalesToast(msg, isError) {
    let t = document.getElementById('sales-toast');
    if (!t) {
        t = document.createElement('div');
        t.id = 'sales-toast';
        t.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%) translateY(80px);background:#1f2937;color:#fff;padding:10px 20px;border-radius:10px;font-size:13px;z-index:9999;transition:transform 0.3s,opacity 0.3s;opacity:0;';
        document.body.appendChild(t);
    }
    t.style.background = isError ? '#dc2626' : '#1f2937';
    t.innerText = msg;
    t.style.transform = 'translateX(-50%) translateY(0)';
    t.style.opacity   = '1';
    clearTimeout(t._tid);
    t._tid = setTimeout(() => { t.style.transform = 'translateX(-50%) translateY(80px)'; t.style.opacity = '0'; }, 3000);
}

const firebaseConfig = {
    apiKey:            "AIzaSyDCYxJf0eHryjVJ8_INoWw_uTN14UMaEWE",
    authDomain:        "route-plan-71e2e.firebaseapp.com",
    projectId:         "route-plan-71e2e",
    storageBucket:     "route-plan-71e2e.firebasestorage.app",
    messagingSenderId: "486778971661",
    appId:             "1:486778971661:web:2ef83fa1eeb09ec6665744",
};
firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();
// ✅ FIX (2026-10-09): get() แบบไม่ระบุ source อ่านจาก server ก่อน (ออฟไลน์ค่อยใช้แคช) — แคช IndexedDB
// (enablePersistence ด้านล่าง) เคยทำให้ซุปเห็นแผนเดือนหน้าเป็นข้อมูลเก่า แล้วส่งคำขอจัดลำดับบนข้อมูลนั้น
// (402V09 พ.ย. 2026-10-08) · ลากสลับลำดับร้านก็เขียน stores ทั้งก้อนจากข้อมูลที่ get() มา จึงต้องสดเสมอ
(function () {
    const D = firebase.firestore.DocumentReference && firebase.firestore.DocumentReference.prototype;
    if (!D || typeof D.get !== 'function' || D.get._serverFirst) return;
    const orig = D.get;
    // สัญญาณอ่อนในพื้นที่: รอ server ไม่เกิน 4 วิ แล้วถอยไปแบบเดิม (แคช) — แอปยังเปิดได้แม้เน็ตไม่ดี
    D.get = function (opts) {
        if (opts) return orig.call(this, opts);
        const self = this;
        return new Promise((resolve, reject) => {
            let done = false;
            const fallback = () => { if (done) return; done = true; orig.call(self).then(resolve, reject); };
            orig.call(self, { source: 'server' }).then(v => { if (!done) { done = true; resolve(v); } }, fallback);
            setTimeout(fallback, 4000);
        });
    };
    D.get._serverFirst = true;
})();

// ✅ FIX (2026-07-12): เจอ error ซ้ำๆ ตลอด "WebChannelConnection RPC 'Listen' stream
// transport errored" + 404 บน google.firestore.v1.Firestore/Listen ในทุกอุปกรณ์/เบราว์เซอร์
// ที่ทดสอบ (desktop, mobile, InPrivate, ปกติ) — นี่คือปัญหาที่รู้จักกันดีของ Firestore SDK:
// เครือข่าย/ไฟร์วอลล์/proxy บางที่บล็อกการเชื่อมต่อแบบ streaming (WebChannel/gRPC-over-HTTP2)
// แต่ยอมให้ long-polling ผ่านได้ปกติ ทำให้ query ที่พึ่งพา cache/realtime listener ได้ข้อมูลว่าง
// ทั้งที่เซิร์ฟเวอร์มีข้อมูลจริงครบ (แม้แต่ .get({source:'server'}) ก็ยัง throw 'unavailable')
// บังคับใช้ long-polling แก้ปัญหานี้ที่ต้นตอ — คนละสาเหตุกับ cache/race condition ที่แก้ไปก่อนหน้า
db.settings({ experimentalForceLongPolling: true });

// Enable persistence — รองรับ offline และหลาย tab
// ✅ FIX: InPrivate / browser ที่ block storage จะ throw error แต่ app ยังทำงานปกติ (online mode)
db.enablePersistence({ synchronizeTabs: true }).catch(err => {
    if (err.code === 'failed-precondition') {
        console.warn('[DB] Multiple tabs open: offline persistence disabled');
    } else if (err.code === 'unimplemented') {
        console.warn('[DB] Browser does not support offline persistence');
    } else {
        // InPrivate / storage blocked → ทำงาน online ปกติ ไม่ต้องแจ้ง user
        console.warn('[DB] Persistence unavailable (private/restricted mode), running online only');
    }
});

// ─── ErrorMsg — แปล error code ของ Firebase เป็นข้อความไทยที่ user เข้าใจได้ ──
// (คัดลอกมาจาก app-config.js เพราะ sales.html ไม่ได้โหลดไฟล์นั้น)
const ErrorMsg = {
    _map: {
        'permission-denied':    'ไม่มีสิทธิ์ทำรายการนี้ กรุณาติดต่อแอดมิน',
        'unavailable':          'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่',
        'deadline-exceeded':    'การเชื่อมต่อช้าเกินไป กรุณาลองใหม่อีกครั้ง',
        'not-found':            'ไม่พบข้อมูลที่ต้องการ อาจถูกลบไปแล้ว',
        'already-exists':       'มีข้อมูลนี้อยู่แล้วในระบบ',
        'resource-exhausted':   'ระบบมีผู้ใช้งานพร้อมกันมาก กรุณาลองใหม่อีกสักครู่',
        'cancelled':            'การทำรายการถูกยกเลิกกลางทาง กรุณาลองใหม่',
        'unauthenticated':      'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่',
        'failed-precondition':  'ไม่สามารถทำรายการได้ในขณะนี้ (อาจมีการแก้ไขซ้อนกัน) กรุณาลองใหม่',
        'invalid-argument':     'ข้อมูลที่กรอกไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง',
    },
    translate: (e) => {
        if (!e) return 'เกิดข้อผิดพลาดที่ไม่ทราบสาเหตุ';
        if (e.code && ErrorMsg._map[e.code]) return ErrorMsg._map[e.code];
        // ข้อความไทยที่โค้ดเรา throw เอง (เช่น 'Username "401" มีอยู่แล้ว') = บอกสาเหตุจริง → แสดงตรง ๆ (2026-12-02)
        if (!e.code && typeof e.message === 'string' && /[฀-๿]/.test(e.message)) return e.message;
        console.warn('[ErrorMsg] ไม่รู้จัก error code:', e.code, '| message เดิม:', e.message);
        return 'เกิดข้อผิดพลาดที่ไม่คาดคิด กรุณาลองใหม่ หรือติดต่อผู้ดูแลระบบถ้ายังไม่หาย';
    },
};

let docMain  = db.collection('appData').doc('v1_main');
const colSales = db.collection('v1_sales_chunks');

let State = {
    myRoute: "", allStores: [], routeStores: [], sales: {},
    currentDay: "", isLoaded: false, mapNeedsFit: true,
    calendarConfig: null, activePlanYM: null, currentPlanYM: '',
    viewMode: 'sales', centerId: null, allRoutes: {}, routeList: [],
    _filterMarket: '',
    planList: [], planCache: {}, planCenterDocId: '',
    campaignIcons: {}, // { custCode: [{iconUrl, name}] } — icons ของ campaign ที่ active
};
let map = null, mapMarkers = [], sortableList = null, markerClusterGroup = null;

// ─── Tab config ───────────────────────────────────────────────────────────
const VALID_TABS     = ['dashboard', 'stores', 'route', 'activities'];
const DEFAULT_TAB    = 'dashboard';
const FORCE_DEFAULT_TAB = true;

// ✅ FIX BUG-10: TAB_STORAGE_KEY รวม username → ไม่ cross กัน ถ้าหลาย user ใช้ browser เดียวกัน
// ใช้ getter เพื่อรอให้ Auth.getSession() พร้อมก่อน
function _getTabKey() {
    try { return `sales_last_tab_${Auth.getSession()?.username || 'guest'}`; }
    catch(e) { return 'sales_last_tab_guest'; }
}

// ==========================================
// 🗺️ RouteNav — เปิดร้านทั้งวันใน Google Maps (✅ NEW 2026-12-02, ปรับ 2026-12-08)
// เฉพาะ Sup (route_supervisor) / ASM — เซลไม่เห็นปุ่ม (ผู้ใช้กำหนด 2026-12-08; role 'supervisor'/'admin' ถูกส่งไป index.html อยู่แล้ว)
// ลิงก์ Google Maps ใส่ได้ ~10 จุดต่อครั้ง (จุดแวะ 9 + ปลายทาง 1) → แบ่งร้านตามลำดับคิวเป็นช่วงละ 10 ร้าน
// ลิงก์ส่งได้แค่พิกัด ตั้งชื่อหมุดไม่ได้ (ส่งชื่อร้านแทน = Maps เอาไปค้นหา อาจพาไปผิดที่) → แผ่นนี้จึงแสดง
//   "จุดที่ N = คิว X ชื่อร้าน" ตรงกับลำดับจุดแวะใน Maps + ปุ่ม 📍 นำทางไปร้านเดียว
// ไม่ใส่ origin = Google Maps เริ่มจากตำแหน่งปัจจุบันของผู้ใช้
// อ่านลำดับจากรายการที่แสดงอยู่ (#route-store-list) = ลำดับหลังแก้ไขลำดับแล้ว; ซ่อนปุ่มระหว่างแก้ลำดับ (ยังไม่กด ✓)
// ร้านไม่มีพิกัดข้ามไปและแจ้งจำนวน
// ==========================================
const RouteNav = {
    PER_LEG: 10,

    allowed: () => typeof App !== 'undefined' && App.isSupervisor(),

    syncButton: (count) => {
        const b = document.getElementById('gmaps-day-btn');
        if (!b) return;
        if (typeof count !== 'number') count = document.querySelectorAll('#route-store-list > .store-item[data-id]').length;
        const editing = typeof UI !== 'undefined' && UI._editMode;
        b.style.display = (RouteNav.allowed() && count > 0 && !editing) ? 'block' : 'none';
        if (editing) RouteNav.close();
    },

    _stores: () => {
        const ids = [...document.querySelectorAll('#route-store-list > .store-item[data-id]')].map(el => el.getAttribute('data-id'));
        const byId = new Map((State.allStores || []).map(s => [String(s.id), s]));
        return ids.map((id, i) => ({ s: byId.get(String(id)), seq: i + 1 })).filter(x => x.s);
    },
    _hasGeo: (s) => {
        const lat = Number(s.lat), lng = Number(s.lng);
        return Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    },
    _pt: (x) => `${Number(x.s.lat)},${Number(x.s.lng)}`,
    _url: (leg) => {
        const dest = leg[leg.length - 1];
        const way  = leg.slice(0, -1).map(RouteNav._pt).join('|');
        return 'https://www.google.com/maps/dir/?api=1&travelmode=driving'
            + '&destination=' + encodeURIComponent(RouteNav._pt(dest))
            + (way ? '&waypoints=' + encodeURIComponent(way) : '');
    },
    _legs: () => {
        const all  = RouteNav._stores();
        const geo  = all.filter(x => RouteNav._hasGeo(x.s));
        const legs = [];
        for (let i = 0; i < geo.length; i += RouteNav.PER_LEG) legs.push(geo.slice(i, i + RouteNav.PER_LEG));
        return { legs, skipped: all.filter(x => !RouteNav._hasGeo(x.s)) };
    },

    open: () => {
        if (!RouteNav.allowed()) return;
        if (typeof UI !== 'undefined' && UI._editMode) { showSalesToast('⚠️ กด ✓ ยืนยันลำดับก่อน แล้วค่อยเปิด Maps', true); return; }
        const { legs, skipped } = RouteNav._legs();
        if (!legs.length) { showSalesToast('⚠️ ไม่มีร้านที่มีพิกัดในวันนี้', true); return; }
        RouteNav._sheet(legs, skipped);
    },

    _sheet: (legs, skipped) => {
        RouteNav.close();
        const esc = (t) => String(t || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
        const total = legs.reduce((n, l) => n + l.length, 0);
        const one   = (x) => 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=' + encodeURIComponent(RouteNav._pt(x));
        const cards = legs.map((leg, i) => {
            const a = leg[0], z = leg[leg.length - 1];
            const stops = leg.map((x, j) => `
                <div style="display:flex;align-items:center;gap:8px;padding:6px 2px;border-top:1px solid #ecfdf5;">
                    <span style="flex-shrink:0;min-width:46px;font-size:10px;font-weight:800;color:#059669;">จุดที่ ${j + 1}</span>
                    <span style="flex:1;min-width:0;font-size:12px;color:#111827;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                        <b style="color:#6b7280;font-weight:700;">${x.seq}.</b> ${esc(x.s.name)}${x.s.code ? ` <span style="color:#9ca3af;font-size:10px;">${esc(x.s.code)}</span>` : ''}</span>
                    <a href="${one(x)}" target="_blank" rel="noopener" title="นำทางไปร้านนี้ร้านเดียว"
                        style="flex-shrink:0;font-size:11px;font-weight:700;padding:3px 8px;border-radius:7px;border:1px solid #d1d5db;background:#fff;color:#374151;text-decoration:none;">📍 นำทาง</a>
                </div>`).join('');
            return `<div style="border:1px solid #d1fae5;border-radius:12px;background:#f0fdf4;margin-bottom:10px;overflow:hidden;">
                <a href="${RouteNav._url(leg)}" target="_blank" rel="noopener" onclick="RouteNav._mark(this)"
                    style="display:flex;align-items:center;gap:10px;padding:12px;text-decoration:none;color:#065f46;">
                    <span style="flex-shrink:0;width:30px;height:30px;border-radius:50%;background:#059669;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:13px;">${i + 1}</span>
                    <span style="flex:1;min-width:0;">
                        <span style="display:block;font-weight:800;font-size:13px;">${legs.length > 1 ? `ช่วงที่ ${i + 1} · ` : ''}คิว ${a.seq}–${z.seq} (${leg.length} ร้าน)</span>
                        <span style="display:block;font-size:11px;color:#047857;">เปิดเส้นทางใน Google Maps</span>
                    </span>
                    <span style="flex-shrink:0;font-size:12px;font-weight:800;background:#059669;color:#fff;padding:6px 10px;border-radius:8px;">เปิด ↗</span>
                </a>
                <div style="background:#fff;padding:2px 10px 4px;">${stops}</div>
            </div>`;
        }).join('');
        const skip = skipped.length
            ? `<div style="font-size:11px;color:#b45309;background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:8px 10px;margin-bottom:8px;">
                   ⚠️ ข้าม ${skipped.length} ร้านที่ไม่มีพิกัด: ${skipped.map(x => `${x.seq}. ${esc(x.s.name)}`).join(', ')}</div>` : '';
        const el = document.createElement('div');
        el.id = 'route-nav-sheet';
        el.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,0.45);display:flex;align-items:flex-end;justify-content:center;';
        el.onclick = (e) => { if (e.target === el) RouteNav.close(); };
        el.innerHTML = `
            <div style="background:#fff;width:100%;max-width:480px;border-radius:18px 18px 0 0;padding:16px 16px calc(16px + env(safe-area-inset-bottom));max-height:85vh;overflow-y:auto;font-family:inherit;">
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px;">
                    <div style="font-weight:900;font-size:15px;color:#111827;">🗺️ เปิดใน Google Maps</div>
                    <button onclick="RouteNav.close()" aria-label="ปิด" style="border:none;background:none;font-size:20px;color:#9ca3af;cursor:pointer;">✕</button>
                </div>
                <div style="font-size:11px;color:#6b7280;margin-bottom:12px;line-height:1.5;">
                    ${total} ร้าน ตามลำดับคิว เริ่มจากตำแหน่งปัจจุบันของคุณ${legs.length > 1 ? ` · Google Maps เปิดได้ครั้งละ ${RouteNav.PER_LEG} จุด จึงแบ่งเป็น ${legs.length} ช่วง` : ''}<br>
                    ใน Maps หมุดไม่มีชื่อร้าน — <b>"จุดที่"</b> ด้านล่างเรียงตรงกับจุดแวะใน Maps</div>
                ${skip}${cards}
            </div>`;
        document.body.appendChild(el);
    },
    _mark: (a) => { a.style.background = '#e5e7eb'; a.style.color = '#4b5563'; },
    close: () => document.getElementById('route-nav-sheet')?.remove(),
};

const UI = {
    // ✅ Edit order mode
    _editMode: false,
    startEditOrder: () => {
        UI._editMode = true;
        document.getElementById('edit-order-btn').style.display    = 'none';
        document.getElementById('confirm-order-btn').style.display = 'block';
        RouteNav.syncButton();   // ซ่อนปุ่ม Maps ระหว่างแก้ลำดับ
        // ✅ UX-FIX-6: visual indicator ว่ากำลัง edit อยู่
        const panel = document.getElementById('route-side-panel');
        if (panel) panel.classList.add('edit-mode');
        document.querySelectorAll('.drag-handle').forEach(h => {
            h.style.opacity       = '1';
            h.style.pointerEvents = 'auto';
            h.style.color         = '#2563eb';
            h.style.fontSize      = '20px';
        });
        document.querySelectorAll('.store-item').forEach(el => el.classList.add('edit-mode-on'));
        if (window._sortableInstance) window._sortableInstance.option('disabled', false);
        showSalesToast('✏️ ลากแถบ ≡ เพื่อสลับลำดับ แล้วกด ✓ ยืนยัน');
    },
    confirmEditOrder: () => {
        UI._editMode = false;
        document.getElementById('edit-order-btn').style.display    = 'block';
        document.getElementById('confirm-order-btn').style.display = 'none';
        // ✅ UX-FIX-6: ปิด visual indicator
        const panel = document.getElementById('route-side-panel');
        if (panel) panel.classList.remove('edit-mode');
        document.querySelectorAll('.drag-handle').forEach(h => {
            h.style.opacity       = '0';
            h.style.pointerEvents = 'none';
            h.style.color         = '';
            h.style.fontSize      = '';
        });
        document.querySelectorAll('.store-item').forEach(el => el.classList.remove('edit-mode-on'));
        if (window._sortableInstance) window._sortableInstance.option('disabled', true);
        Processor._updateSeqBadges();
        Processor.handleDrag();
        RouteNav.syncButton();   // แสดงปุ่ม Maps กลับ (ลำดับใหม่)
        showSalesToast('✅ บันทึกลำดับเรียบร้อย');
    },

    switchTab: (id) => {
        if (!VALID_TABS.includes(id)) id = DEFAULT_TAB;

        // ✅ FIX: ปุ่ม bottom nav ใช้ class "bnav-item" ไม่ใช่ "nav-item"
        // ของเดิม query ผิด class ทำให้ active state ค้าง ไม่หลุดตอนสลับ tab (หลายปุ่มสว่างพร้อมกัน)
        document.querySelectorAll('.bnav-item').forEach(el => el.classList.remove('active'));
        const navEl = document.getElementById('nav-' + id);
        if (navEl) navEl.classList.add('active');

        document.querySelectorAll('.app-tab').forEach(el => el.classList.remove('active'));
        const tabEl = document.getElementById('tab-' + id);
        if (tabEl) tabEl.classList.add('active');

        // บันทึก tab ล่าสุด
        localStorage.setItem(_getTabKey(), id);
        localStorage.setItem('sales_tab_date', new Date().toDateString());

        if (id === 'route') {
            if (typeof RouteConfirm !== 'undefined') RouteConfirm.renderBanner();
            // ✅ NEW: อัปเดตสถานะ "มีคำขอย้ายวันค้างอยู่" ต่อร้าน + เปิดฟังการเปลี่ยนแปลงแบบ realtime
            if (typeof MoveRequest !== 'undefined' && (!App.isSupervisor() || SupervisorUI._selectedRoute)) {
                MoveRequest.refreshPendingSet();
                MoveRequest.startLiveListener();
            }
            setTimeout(() => {
                if (App.isSupervisor()) {
                    if (!SupervisorUI._selectedRoute) {
                        SupervisorUI.renderRouteGrid();
                    } else {
                        if (!map) MapCtrl.initAndDraw();
                        else { map.invalidateSize(); if (State.mapNeedsFit) MapCtrl.fitBounds(); }
                    }
                } else {
                    if (!map) MapCtrl.initAndDraw();
                    else { map.invalidateSize(); if (State.mapNeedsFit) MapCtrl.fitBounds(); }
                }
            }, 200);
        }

        if (id === 'activities' && typeof ActivityCtrl !== 'undefined') {
            ActivityCtrl.init();
        }

        // ✅ UX-FIX: Supervisor/ASM เข้า tab ร้านค้าได้เลย — แสดงร้านทั้งหมดทุกสาย
        // ไม่ต้องเลือกสายก่อน (แยกออกจาก tab คิวงานที่ดูรายสาย)
        UI._redirectingToRoute = false;
    },

    restoreTab: () => {
        // ✅ ข้อ 4: ไม่จำ tab เดิม — เริ่มต้นใหม่ทุกครั้ง route tab เสมอ
        UI.switchTab('route');
    },

    searchStores: (val) => {
        const q = val.toLowerCase().trim();
        document.querySelectorAll('#all-store-list > div[data-search]').forEach(el => {
            el.style.display = (el.getAttribute('data-search')||'').toLowerCase().includes(q) ? 'flex' : 'none';
        });
    },

    openModal: (id) => {
        const s = State.allStores.find(x => x.id === id);
        if (!s) return;
        document.getElementById('m-name').textContent     = s.name;
        document.getElementById('m-id').textContent       = 'ID: ' + s.id;
        document.getElementById('m-nav-btn').onclick = () =>
            window.open(`https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}&travelmode=driving`);
        if (typeof StoreHistory !== 'undefined') StoreHistory.openFor(id);
        document.getElementById('store-modal').classList.remove('hidden');
    },

    closeModal: () => document.getElementById('store-modal').classList.add('hidden'),

    _sortMode: 'seq',
    toggleSort: () => {
        const p   = document.getElementById('sort-panel');
        const btn = document.getElementById('sort-btn');
        const open = p.style.display === 'flex';
        p.style.display     = open ? 'none'    : 'flex';
        btn.style.background  = open ? '#f3f4f6' : '#2563eb';
        btn.style.color       = open ? '#374151' : '#fff';
        btn.style.borderColor = open ? '#e5e7eb' : '#2563eb';
    },
    applySort: (mode) => {
        UI._sortMode = mode;
        document.querySelectorAll('.sort-opt-btn').forEach(b => b.classList.remove('active'));
        const active = document.querySelector(`.sort-opt-btn[onclick="UI.applySort('${mode}')"]`);
        if (active) active.classList.add('active');
        const p   = document.getElementById('sort-panel');
        const btn = document.getElementById('sort-btn');
        if (p)   p.style.display     = 'none';
        if (btn) { btn.style.background = '#f3f4f6'; btn.style.color = '#374151'; btn.style.borderColor = '#e5e7eb'; }
        if (typeof Processor !== 'undefined') Processor.stores();
    },
};

// LoadBar defined in sales.html inline script

// ✅ Guard: รอ Leaflet พร้อมก่อน init map (ป้องกัน defer โหลดไม่ทัน)
function waitForLeaflet(cb, tries = 0) {
    if (typeof L !== 'undefined' && typeof L.map === 'function') { cb(); return; }
    if (tries > 50) { console.warn('[Map] Leaflet timeout'); return; } // timeout 5 วิ
    setTimeout(() => waitForLeaflet(cb, tries + 1), 100);
}

const App = {
    checkAuth: () => {
        Auth.renewSession?.();
        const session        = Auth.getSession();
        const supervisorRoles = ['admin', 'supervisor', 'route_supervisor', 'asm'];
        if (session?.role === 'sales') {
            State.myRoute  = session.username;
            State.viewMode = 'sales';
            // ✅ FIX: set centerId สำหรับ sales ด้วย (ใช้ดึง sellout ถูก path)
            State.centerId = session.centerId || State.myRoute.match(/^(\d+)/)?.[1] || '';
            App.start();
        } else if (session && ['route_supervisor','asm'].includes(session.role)) {
            State.myRoute  = session.username;
            State.viewMode = session.role;
            State.centerId = session.centerId;
            App.startSupervisor();
        } else if (session && supervisorRoles.includes(session.role)) {
            window.location.replace('index.html');
        } else {
            window.location.replace('login.html');
        }
    },

    isSupervisor: () => ['route_supervisor','asm'].includes(State.viewMode),

    // ✅ โหลด active campaigns → build custCode → icons map
    _loadCampaignIcons: async () => {
        try {
            const session   = Auth.getSession();
            const centerId  = State.centerId || session?.centerId || '';
            const centerDoc = centerId ? (centerId + '_main') : (session?.centerDoc || '');
            if (!centerId && !centerDoc) return;

            const nowYM = (() => {
                const d = new Date();
                return `${d.getFullYear()}_${String(d.getMonth()+1).padStart(2,'0')}`;
            })();

            // helper: สร้าง list ของ YYYY_MM ระหว่าง startYM และ endYM
            const getMonthRange = (startYM, endYM) => {
                const months = [];
                let [y, m] = startYM.split('_').map(Number);
                const [ey, em] = endYM.split('_').map(Number);
                while (y < ey || (y === ey && m <= em)) {
                    months.push(`${y}_${String(m).padStart(2,'0')}`);
                    m++; if (m > 12) { m = 1; y++; }
                }
                return months;
            };

            // โหลด campaigns
            let snap = await db.collection('skuDistribution')
                .where('centerId', '==', centerDoc).get();
            if (snap.empty && centerId) {
                snap = await db.collection('skuDistribution')
                    .where('centerId', '==', centerId).get();
            }

            const icons = {};
            const isSup = App.isSupervisor();
            const username = session?.username?.toUpperCase() || '';

            for (const doc of snap.docs) {
                const c = doc.data();
                if (!c.iconUrl) continue;
                if ((c.endYM || '') < nowYM.slice(0,7).replace('-','_')) continue;
                // ✅ หน้าสายวิ่งโชว์เฉพาะ Campaign "สินค้ากระจาย" (ตามสาย) — โหมด "ระบุร้านเอง"
                // ย้ายไปโชว์ในหน้า "กิจกรรม" แทนแล้ว กันซ้ำซ้อน
                if (c.scopeMode === 'custom') continue;

                const groups = c.groups || [];
                const kws = groups.flatMap(g => (g.keywords || []).map(k => k.toLowerCase()));
                if (!kws.length) continue;

                // ✅ โหลดทุกเดือนใน campaign range ตั้งแต่เริ่ม campaign
                const startYM = c.startYM || nowYM;
                const endYM   = c.endYM   || nowYM;
                const months  = getMonthRange(startYM, endYM);

                // ✅ PERF: โหลดทุกเดือนพร้อมกัน (Promise.all) แทนทีละเดือน — เร็วขึ้นตามจำนวนเดือน
                // ปลอดภัยเพราะ SalesDashboard._loadChunks มี cache + in-flight dedup อยู่แล้ว
                const monthResults = await Promise.all(months.map(async ym => {
                    try {
                        if (typeof SalesDashboard !== 'undefined' && SalesDashboard._loadChunks) {
                            return await SalesDashboard._loadChunks(ym);
                        }
                        const cs = await db.collection('sellout').doc(ym).collection('chunks').get();
                        let rows = [];
                        cs.forEach(d => rows = rows.concat(d.data().rows || []));
                        return rows;
                    } catch (e) { return []; /* เดือนนี้ไม่มีข้อมูล ข้ามไป */ }
                }));
                const allRows = monthResults.flat();

                if (!allRows.length) continue;

                // ✅ FIX: Supervisor/ASM username (เช่น "RS402") ไม่ใช่รูปแบบ sCode ในข้อมูล
                // ถ้ากรองด้วย sCode === username จะได้ 0 แถวเสมอ — Supervisor ดูทั้งศูนย์แทน
                const myRows = (username && !isSup)
                    ? allRows.filter(r => String(r.sCode || '').toUpperCase() === username)
                    : allRows;

                // หา custCode ที่ซื้อสินค้าใน campaign นี้จริงๆ ตลอดช่วง
                // ช่วงวันที่ + ขวดขั้นต่ำ (CampaignRule ใน bottle-dist.js) — ถึงเกณฑ์กลุ่มใดกลุ่มหนึ่งก็นับ
                const boughtStores = new Set(
                    (typeof CampaignRule !== 'undefined'
                        ? CampaignRule.filterAny(c, myRows)
                        : myRows.filter(r => kws.some(k =>
                            (r.prodCode || '').toLowerCase().includes(k) ||
                            (r.prodName || '').toLowerCase().includes(k))))
                        .map(r => String(r.custCode || '').trim())
                );

                console.log(`[CampaignIcons] ${c.name}: ${boughtStores.size} ร้านที่ซื้อตลอด campaign (${startYM}→${endYM})`);

                // ใส่ icon เฉพาะร้านที่ซื้อแล้ว
                boughtStores.forEach(custCode => {
                    if (!icons[custCode]) icons[custCode] = [];
                    if (!icons[custCode].find(x => x.iconUrl === c.iconUrl)) {
                        icons[custCode].push({ iconUrl: c.iconUrl, name: c.name, bought: true });
                    }
                });
            }

            State.campaignIcons = icons;
            console.log(`[CampaignIcons] รวม ${Object.keys(icons).length} ร้านที่มี icon`);
            if (State.isLoaded) {
                try { if (State.currentDay) Processor.routeList(); } catch(e) { console.warn('[App] re-render routeList หลังโหลด campaign icons ไม่สำเร็จ:', e); }
                try { Processor.stores(); } catch(e) { console.warn('[App] re-render stores หลังโหลด campaign icons ไม่สำเร็จ:', e); }
            }
        } catch(e) {
            console.warn('_loadCampaignIcons:', e);
        }
    },
    _getWithTimeout: (ref, ms = 8000) =>
        Promise.race([ref.get(), new Promise((_,rej) => setTimeout(() => rej(new Error('timeout')), ms))]),

    // ✅ FIX (2026-09-14): ตัด loadPlanList ออก — ไม่มีจุดเรียกใช้เหลือแล้ว (App.start()/startSupervisor()
    // เขียน logic เดียวกันนี้แบบ inline เองแทน ไม่เคยเรียกฟังก์ชันนี้จริง)

    loadPlanData: async (ym) => {
        if (Object.prototype.hasOwnProperty.call(State.planCache, ym) &&
            State.planCache[ym]?._ok) return State.planCache[ym];
        const centerDocId = State.planCenterDocId;
        // ✅ ระบบใหม่: ดึงจาก plans/{ym}/routes/{myRoute}
        try {
            const planRef  = db.collection('appData').doc(centerDocId).collection('plans').doc(ym);
            const routeRef = planRef.collection('routes').doc(State.myRoute);
            const [cfgSnap, routeSnap] = await Promise.all([
                App._getWithTimeout(planRef,   15000),
                App._getWithTimeout(routeRef,  15000),
            ]);
            const planConfig     = cfgSnap.exists   ? (cfgSnap.data().calendarConfig || null) : null;
            // ✅ RPN V0: ซ่อนร้าน "ออกจากแผน" + ใช้วันที่จริงจาก RPN (ดู RpnCompat)
            const stores         = RpnCompat.clean(ym, State.myRoute, routeSnap.exists ? routeSnap.data().stores : []);
            const routeRpn       = { [State.myRoute]: routeSnap.exists ? RpnCompat.calOf(routeSnap.data(), stores) : null };
            // ✅ ตั้งค่าปฏิทินเฉพาะสาย (ถ้ามี) ใช้แทนค่า default ของศูนย์สำหรับสายนี้
            const routeOverride  = routeSnap.exists ? (routeSnap.data().calendarOverride || null) : null;
            const calendarConfig = routeOverride || planConfig;
            // ✅ NEW (2026-08-29): ดึงสถานะ "ยืนยันรับสายวิ่ง" มาด้วยเลย — ไม่ต้องอ่านซ้ำ (ดู RouteConfirm)
            const confirmedBy    = routeSnap.exists ? (routeSnap.data().confirmedBy || null) : null;
            const confirmedAt    = routeSnap.exists ? (routeSnap.data().confirmedAt || null) : null;
            State.planCache[ym]  = {
                stores, calendarConfig, ym, _ok: true,
                routeOverrides: { [State.myRoute]: routeOverride },
                routeRpn,
                confirmedBy, confirmedAt,
            };
            return State.planCache[ym];
        } catch(e) {
            console.warn('loadPlanData:', ym, e);
            const fallback = ym === State.activePlanYM && State.allStores.length > 0
                ? { stores: State.allStores, calendarConfig: State.calendarConfig, ym, _ok: true, routeOverrides: State.activeRouteOverrides || {}, routeRpn: State.activeRouteRpn || {} }
                : null;
            if (fallback) State.planCache[ym] = fallback;
            return fallback || { stores: [], calendarConfig: null, ym };
        }
    },

    switchToPlan: async (ym) => {
        // ✅ FIX (2026-10-10): Supervisor/ASM — planCache ของเดือนเก็บร้าน "ทุกสาย" (loadPlanDataForSup) เดิมใช้
        // data.stores ตรง ๆ ทำให้เลือกสายไว้ (402C02) แล้วกดวันที่ในปฏิทินข้ามเดือน → รายชื่อ/แผนที่ขึ้นร้านทุกสาย
        // (Day 16 = 275 ร้าน) · และเดิมเรียก loadPlanData ซึ่งโหลดแค่สายเดียวมาเก็บเป็นแคชของทั้งเดือน
        const sup  = App.isSupervisor();
        const data = sup ? await App.loadPlanDataForSup(ym) : await App.loadPlanData(ym);
        if (sup) {
            if (data.routeStores) State.allRoutes = data.routeStores;
            State.activeRouteOverrides = data.routeOverrides || {};
            State.activeRouteRpn       = data.routeRpn || {};
            const _r = SupervisorUI._selectedRoute;
            State.allStores = _r ? (RpnCompat.storesOfRoute(data, _r, data.stores || []) || []) : (data.stores || []);
        } else {
            State.allStores = data.stores;
        }
        State.calendarConfig = data.calendarConfig;
        State.activePlanYM   = data.ym;
        State._filterMarket  = '';
        if (State.isLoaded) { Processor.run(); CalendarCtrl.render(); }
        if (typeof RouteConfirm !== 'undefined') RouteConfirm.renderBanner();
        if (typeof NotifCtrl !== 'undefined') NotifCtrl.refresh();
    },

    startSupervisor: async () => {
        // ── clone จาก start() ── ไม่แตะ Sales เลย ──────────────────────
        document.getElementById('main-header').classList.remove('hidden');
        document.getElementById('main-content').classList.remove('hidden');
        const _bnav = document.getElementById('bottom-nav');
        if (_bnav) _bnav.style.display = 'grid';

        const session   = Auth.getSession();
        const roleLabel = State.viewMode === 'asm' ? '🏢 ASM' : '👁 Sup';
        const _dispName = session?.displayName || session?.username || '';
        document.getElementById('user-route-label').innerText =
            roleLabel + ' · ' + _dispName;

        // ซ่อน day bar + edit btn จนกว่าจะเลือกสาย
        const _dayRow = document.getElementById('day-select')?.closest('div[style*="border-bottom"]');
        if (_dayRow) _dayRow.style.display = 'none';
        const _editBtn = document.getElementById('edit-order-btn');
        if (_editBtn) _editBtn.style.display = 'none';

        document.getElementById('loader').style.display = 'flex';
        LoadBar.show();
        LoadBar.setProgress(10, 'กำลังเชื่อมต่อ...');

        // ── Step 1: ดึง centerDoc (เหมือน start()) ────────────────────
        const centerIdRaw  = session?.centerId || '';
        const _centerDocId = centerIdRaw ? (centerIdRaw + '_main') : 'v1_main';
        State.centerId        = centerIdRaw;
        State.planCenterDocId = _centerDocId;
        const _centerRef      = db.collection('appData').doc(_centerDocId);

        let _centerSnap;
        try { _centerSnap = await App._getWithTimeout(_centerRef, 6000); }
        catch(e) { _centerSnap = { exists: false, data: () => ({}) }; }

        const _centerData = _centerSnap?.exists ? _centerSnap.data() : {};
        State.planList       = (_centerData.planList || []).sort().reverse();

        // ✅ CHANGE (2026-09-04): ตัดขั้นตอน "ตั้งเป็นเดือนที่ใช้งานจริง" ออก — ยึดวันที่จริงเป็นหลักแทน
        // พอปฏิทินขึ้นเดือนใหม่ ระบบสลับให้อัตโนมัติ ไม่ต้องรอแอดมินกดยืนยัน (เดิมอ่าน centerData.currentPlanYM
        // ซึ่งต้องกดปุ่ม publish ก่อนถึงจะเปลี่ยน) — ถ้ายังไม่มี Plan ของเดือนจริงนี้ (แอดมินยังไม่ได้สร้าง)
        // fallback ไปที่ Plan ล่าสุดที่มีอยู่แทน กันเซลเห็นหน้าว่างเปล่า
        const _nowYM = (() => { const d=new Date(); return `${d.getFullYear()}_${String(d.getMonth()+1).padStart(2,'0')}`; })();
        const _useYM = State.planList.includes(_nowYM) ? _nowYM : (State.planList[0] || _nowYM);
        State.activePlanYM   = _useYM;
        State.currentPlanYM  = _useYM;

        LoadBar.setProgress(20, `📅 Plan ${_useYM}...`);

        // ── Step 2: ดึง plan metadata ─────────────────────────────────────
        const _planRef = _centerRef.collection('plans').doc(_useYM);
        let _planSnap;
        // ✅ FIX: เพิ่ม timeout เป็น 15 วิ + retry 1 ครั้งถ้า timeout
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                _planSnap = await App._getWithTimeout(_planRef, 15000);
                if (_planSnap) break;
            } catch(e) {
                console.warn(`startSupervisor plan fetch attempt ${attempt+1}:`, e.message);
                if (attempt === 0) await new Promise(r => setTimeout(r, 1000));
            }
        }

        const _planData      = _planSnap?.exists ? _planSnap.data() : {};
        State.calendarConfig = _planData.calendarConfig || null;
        // ✅ FIX: fallback ไปใช้ routeList จาก centerDoc ถ้า plan doc ไม่มี
        // ✅ RPN V0: ตัดสายเทียม "รอจัดสาย" ออก (ดู RpnCompat)
        State.routeList      = RpnCompat.cleanRouteList((_planData.routeList?.length > 0
            ? _planData.routeList
            : _centerData.routeList) || [])
            .sort((a,b) => a.localeCompare(b,'th',{numeric:true}));

        LoadBar.setProgress(30, `โหลด ${State.routeList.length} สาย...`);

        // ── Step 3: โหลด stores ทุกสาย batch 5 (เหมือนเดิม) ─────────
        const _routesCol = _planRef.collection('routes');
        const BATCH = 5;
        let loaded = 0;
        State.allRoutes = {};
        State.allStores = [];
        // ✅ NEW (2026-08-29): เก็บสถานะ "ยืนยันรับสายวิ่ง" ของแต่ละสายไว้ด้วย (ดู RouteConfirm)
        const _confirmations = {};
        // ✅ FIX (2026-09-05): เก็บ calendarOverride ต่อสายไว้ด้วย — ขาดจุดนี้ทำให้ Supervisor เปิดดู
        // ปฏิทินของเดือนที่ใช้งานอยู่ (active month) แล้วไม่เห็น override เฉพาะสายเลย ตกไปใช้
        // ค่า default ของศูนย์เสมอ ทั้งที่เดือนอื่นๆ (โหลดผ่าน loadPlanDataForSup) เห็น override ถูกต้อง
        const _routeOverridesActive = {};
        const _routeRpnActive = {};

        for (let i = 0; i < State.routeList.length; i += BATCH) {
            const chunk = State.routeList.slice(i, i + BATCH);
            await Promise.all(chunk.map(async (routeId) => {
                try {
                    const rd = await App._getWithTimeout(_routesCol.doc(routeId), 8000);
                    State.allRoutes[routeId] = RpnCompat.clean(_useYM, routeId, rd.exists ? rd.data().stores : []);
                    _routeRpnActive[routeId] = rd.exists ? RpnCompat.calOf(rd.data(), State.allRoutes[routeId]) : null;
                    _confirmations[routeId]  = rd.exists ? { confirmedBy: rd.data().confirmedBy || null, confirmedAt: rd.data().confirmedAt || null } : { confirmedBy: null, confirmedAt: null };
                    _routeOverridesActive[routeId] = rd.exists ? (rd.data().calendarOverride || null) : null;
                } catch(e) { State.allRoutes[routeId] = []; }
            }));
            loaded += chunk.length;
            LoadBar.setProgress(30 + Math.round(loaded / Math.max(State.routeList.length,1) * 45),
                `โหลด ${loaded}/${State.routeList.length} สาย...`);
        }
        State.allStores = Object.values(State.allRoutes).flat();
        State.activeRouteOverrides = _routeOverridesActive;
        State.activeRouteRpn       = _routeRpnActive;

        // seed planCache เดือน active — ปฏิทินใช้ได้ทันที
        State.planCache[_useYM] = {
            stores:         State.allStores,
            calendarConfig: State.calendarConfig,
            ym:             _useYM,
            _ok:            true,
            confirmations:  _confirmations,
            routeOverrides: _routeOverridesActive,
            routeRpn:       _routeRpnActive,
            routeStores:    State.allRoutes,
        };

        LoadBar.setProgress(80, 'โหลดยอดขาย...');

        // ── Step 4: sales non-blocking (เหมือน start()) ───────────────
        colSales.get().then(snap => {
            let merged = {};
            snap.forEach(doc => Object.assign(merged, doc.data()));
            State.sales = merged;
        }).catch((e) => console.warn('[App] startSupervisor: โหลด colSales ไม่สำเร็จ (KPI badge บนแผนที่อาจไม่ขึ้น):', e));

        LoadBar.done();
        document.getElementById('loader').style.display = 'none';
        State.isLoaded = true;
        SupervisorUI.init();
        if (typeof NotifCtrl !== 'undefined') NotifCtrl.refresh();

        // ── Step 5: calendar init — โหลด config เดือนอื่น background ──
        // เหมือน openPopup ของ Sales
        if (State.planList.length > 0) {
            Promise.all(State.planList
                .filter(ym => ym !== _useYM)
                .map(ym => App.loadPlanDataForSup(ym).catch((e) => console.warn('[App] preload plan เดือน', ym, 'ไม่สำเร็จ:', e)))
            ).then(() => {
                if (typeof CalendarCtrl !== 'undefined') CalendarCtrl.render();
            });
        }
        if (typeof CalendarCtrl !== 'undefined') CalendarCtrl.init();

        // ✅ FIX: เดิม Supervisor/ASM ไม่เคยเห็น campaign icon (โหมด "ตามสายวิ่ง") เลย
        // เพราะ _loadCampaignIcons() ถูกเรียกแค่ใน start() (flow ของ Sales) เท่านั้น
        App._loadCampaignIcons().catch((e) => console.warn('[App] startSupervisor: โหลด campaign icons ไม่สำเร็จ:', e));

        const searchEl = document.getElementById('search-input');
        if (searchEl) searchEl.oninput = (e) => {
            const q = e.target.value.toLowerCase().trim();
            document.querySelectorAll('#all-store-list > div[data-search]').forEach(el => {
                el.style.display = (el.getAttribute('data-search')||'').toLowerCase().includes(q) ? 'flex' : 'none';
            });
        };
        UI.switchTab('dashboard');
    },

    // ── loadPlanDataForSup: ดึง calendarConfig + stores ต่อเดือน ──────
    // เรียกเฉพาะ Supervisor — Sales ใช้ loadPlanData ปกติ
    loadPlanDataForSup: async (ym) => {
        if (Object.prototype.hasOwnProperty.call(State.planCache, ym) &&
            State.planCache[ym]?._ok) return State.planCache[ym];
        const centerDocId = State.planCenterDocId;
        try {
            const planRef        = db.collection('appData').doc(centerDocId).collection('plans').doc(ym);
            const cfgSnap        = await App._getWithTimeout(planRef, 10000);
            const calendarConfig = cfgSnap.exists ? (cfgSnap.data().calendarConfig || null) : null;
            const routeList      = RpnCompat.cleanRouteList(cfgSnap.exists ? (cfgSnap.data().routeList || []) : []);
            // โหลด stores ทุกสาย batch 5 — เก็บ calendarOverride ของแต่ละสายไว้ด้วย
            // (ใช้ตอน Supervisor เลือกดูสายที่มี override เฉพาะตัว)
            let stores = [];
            const routeOverrides = {};
            const routeRpn = {}, routeStores = {};
            // ✅ NEW (2026-08-29): เก็บสถานะ "ยืนยันรับสายวิ่ง" ของแต่ละสายไว้ด้วย (ดู RouteConfirm)
            const confirmations = {};
            const BATCH = 5;
            for (let i = 0; i < routeList.length; i += BATCH) {
                const chunk = routeList.slice(i, i + BATCH);
                const docs  = await Promise.all(
                    chunk.map(r => planRef.collection('routes').doc(r).get().catch(() => null))
                );
                docs.forEach((d, idx) => {
                    if (d?.exists) {
                        const rs = RpnCompat.clean(ym, chunk[idx], d.data().stores);
                        routeStores[chunk[idx]] = rs;
                        routeRpn[chunk[idx]]    = RpnCompat.calOf(d.data(), rs);
                        stores = stores.concat(rs);
                        routeOverrides[chunk[idx]] = d.data().calendarOverride || null;
                        confirmations[chunk[idx]]  = { confirmedBy: d.data().confirmedBy || null, confirmedAt: d.data().confirmedAt || null };
                    }
                });
            }
            State.planCache[ym] = { stores, calendarConfig, ym, _ok: true, routeOverrides, confirmations, routeRpn, routeStores };
        } catch(e) {
            console.warn('loadPlanDataForSup:', ym, e);
            return { stores: [], calendarConfig: null, ym };
        }
        return State.planCache[ym];
    },

    logout: () => { Auth.logout(); },

    loadCalendarConfig: async (centerDocId, ym) => {
        // ✅ ระบบใหม่: calendarConfig อยู่ใน plans/{ym}
        try {
            const snap = await db.collection('appData').doc(centerDocId).collection('plans').doc(ym).get();
            State.calendarConfig = snap.exists ? (snap.data().calendarConfig || null) : null;
            if (typeof CalendarCtrl !== 'undefined') CalendarCtrl.render();
        } catch(e) {
            console.warn('loadCalendarConfig:', e);
            State.calendarConfig = null;
        }
    },

    start: async () => {
        document.getElementById('main-header').classList.remove('hidden');
        document.getElementById('main-content').classList.remove('hidden');
        const _bnav = document.getElementById('bottom-nav');
        if (_bnav) _bnav.style.display = 'grid';
        // ✅ UX-FIX-1: แสดงชื่อจริงแทน username รหัส
        const _sess = Auth.getSession();
        const _displayName = _sess?.displayName || _sess?.username || State.myRoute;
        document.getElementById('user-route-label').innerText = _displayName;
        document.getElementById('loader').style.display = 'flex';
        LoadBar.show();

        let isMainLoaded = false, isSalesLoaded = false;

        const checkReady = () => {
            if (!isMainLoaded && !isSalesLoaded) {
                LoadBar.setProgress(15, 'กำลังโหลดข้อมูลร้านค้า...');
            } else if (isMainLoaded && !isSalesLoaded) {
                LoadBar.setProgress(60, 'โหลดข้อมูลร้านเสร็จ... กำลังโหลดยอดขาย');
            } else if (!isMainLoaded && isSalesLoaded) {
                LoadBar.setProgress(40, 'โหลดยอดขายเสร็จ... กำลังโหลดร้านค้า');
            }
            if (isMainLoaded && isSalesLoaded) {
                LoadBar.done();
                document.getElementById('loader').style.display = 'none';
                Processor.run();
                if (!State.isLoaded) {
                    UI.restoreTab();
                    State.isLoaded = true;
                    if (typeof CalendarCtrl !== 'undefined') CalendarCtrl.init();
                    waitForLeaflet(() => MapCtrl.initAndDraw());
                    // ✅ โหลด campaign icons background
                    App._loadCampaignIcons().catch((e) => console.warn('[App] start: โหลด campaign icons ไม่สำเร็จ:', e));
                    if (typeof NotifCtrl !== 'undefined') NotifCtrl.refresh();
                    // ✅ NEW: เปิดฟัง moveRequests ของสายตัวเองแบบ realtime ตั้งแต่เข้าแอป
                    if (typeof MoveRequest !== 'undefined') { MoveRequest.refreshPendingSet(); MoveRequest.startLiveListener(); }
                }
            }
        };

        const _centerMatch = State.myRoute.match(/^(\d+)/);
        const _centerDocId = _centerMatch ? (_centerMatch[1] + '_main') : 'v1_main';
        docMain = db.collection('appData').doc(_centerDocId);

        const _centerRef = db.collection('appData').doc(_centerDocId);
        LoadBar.setProgress(15, 'กำลังเชื่อมต่อ...');

        // ✅ ระบบใหม่: ดึง centerDoc เพื่อหา currentPlanYM + planList
        let _centerSnap;
        try { _centerSnap = await App._getWithTimeout(_centerRef, 6000); }
        catch(e) { _centerSnap = { exists: false, data: () => ({}) }; }

        const _centerData    = _centerSnap?.exists ? _centerSnap.data() : {};
        State.planCenterDocId = _centerDocId;
        State.planList        = (_centerData.planList || []).sort().reverse();

        // ✅ CHANGE (2026-09-04): ยึดวันที่จริงเป็นหลักแทนรอกดปุ่ม publish — ดู comment เดียวกันใน startSupervisor
        const _nowYM = (() => { const d=new Date(); return `${d.getFullYear()}_${String(d.getMonth()+1).padStart(2,'0')}`; })();
        const _useYM = State.planList.includes(_nowYM) ? _nowYM : (State.planList[0] || _nowYM);

        LoadBar.setProgress(20, `📅 Plan ${_useYM}...`);
        App.loadCalendarConfig(_centerDocId, _useYM);

        // ดึง plan metadata + route stores + sales พร้อมกัน
        const _planRef  = _centerRef.collection('plans').doc(_useYM);
        const _routeRef = _planRef.collection('routes').doc(State.myRoute);

        const [_planResult, _routeResult, _salesResult] = await Promise.allSettled([
            App._getWithTimeout(_planRef,  8000),
            App._getWithTimeout(_routeRef, 10000),
            colSales.get(),
        ]);

        // process plan config
        try {
            const pd = _planResult.status === 'fulfilled' ? _planResult.value : null;
            State.calendarConfig = pd?.exists ? (pd.data().calendarConfig || null) : null;
            State.activePlanYM   = _useYM;
        } catch(e) { console.warn('[App] เกิด error ระหว่าง init (ไม่กระทบการทำงานหลัก):', e); }

        // process stores
        try {
            const rd = _routeResult.status === 'fulfilled' ? _routeResult.value : null;
            State.allStores = RpnCompat.clean(_useYM, State.myRoute, rd?.exists ? rd.data().stores : []);
            State.activeRouteRpn = { [State.myRoute]: rd?.exists ? RpnCompat.calOf(rd.data(), State.allStores) : null };
            // ✅ FIX (2026-09-05): ต้องเก็บ calendarOverride ของสายตัวเองไว้ด้วย ไม่งั้นปฏิทิน
            // ของเดือนที่ใช้งานอยู่ตอนนี้ (active month) จะไม่เห็น override เฉพาะสาย — ตกไปใช้
            // ค่า default ของศูนย์เสมอ (routeOverrides ถูกใช้จริงใน CalendarCtrl.render())
            State.activeRouteOverrides = { [State.myRoute]: rd?.exists ? (rd.data().calendarOverride || null) : null };
            // ✅ FIX (2026-09-05): seed State.planCache ตรงนี้เลย (sync, ก่อน checkReady()/Processor.run())
            // เดิม planCache ของเดือน active ถูกเซ็ตครั้งแรกใน onSnapshot ด้านล่างเท่านั้น ซึ่งเป็น
            // async — ถ้า snapshot แรกยังมาไม่ถึงตอน Processor.setupRoute() เรียก getTodayDayLabel()
            // (ซึ่งเรียก CalendarCtrl._resolveActiveCfg() ที่อ่านจาก planCache) จะหา override ไม่เจอ
            // เลยตกไปใช้ค่าศูนย์แทนชั่วคราว ทำให้ "Day วันนี้" ที่โชว์ตอนเปิดแอปผิดได้ (race condition)
            if (State.activePlanYM) {
                State.planCache[State.activePlanYM] = {
                    stores: State.allStores, calendarConfig: State.calendarConfig, ym: State.activePlanYM, _ok: true,
                    confirmedBy: rd?.exists ? (rd.data().confirmedBy || null) : null,
                    confirmedAt: rd?.exists ? (rd.data().confirmedAt || null) : null,
                    routeOverrides: State.activeRouteOverrides,
                    routeRpn: State.activeRouteRpn,
                };
            }
        } catch(e) { State.allStores = []; State.activeRouteOverrides = {}; State.activeRouteRpn = {}; }
        isMainLoaded = true; checkReady();

        // process sales
        try {
            if (_salesResult.status === 'fulfilled') {
                let merged = {};
                _salesResult.value.forEach(doc => Object.assign(merged, doc.data()));
                State.sales = merged;
            }
        } catch(e) { State.sales = {}; }
        isSalesLoaded = true; checkReady();

        // ✅ onSnapshot เฉพาะ route ตัวเอง จาก plans/{ym}/routes/{myRoute}
        const _liveRouteRef = _centerRef.collection('plans').doc(_useYM).collection('routes').doc(State.myRoute);
        App._unsubRoute = _liveRouteRef.onSnapshot(rd => {
            if (!rd.exists) return;
            State.allStores = RpnCompat.clean(_useYM, State.myRoute, rd.data().stores);
            State.activeRouteRpn = { [State.myRoute]: RpnCompat.calOf(rd.data(), State.allStores) };
            // ✅ FIX (2026-09-05): sync override สดๆ ด้วย (เผื่อแอดมินแก้ระหว่างที่เซลเปิดแอปอยู่)
            State.activeRouteOverrides = { [State.myRoute]: rd.data().calendarOverride || null };
            if (State.activePlanYM) {
                // ✅ FIX: ต้องเก็บ confirmedBy/confirmedAt ไว้ด้วย ไม่งั้น banner "ยืนยันรับสายวิ่ง"
                // จะเด้งกลับเป็น "ยังไม่ยืนยัน" ทุกครั้งที่ onSnapshot ทำงาน (เช่น ตอนเซลกดยืนยันเอง)
                // ✅ FIX (2026-09-05): เพิ่ม routeOverrides ที่ขาดไป — เดิมไม่มี field นี้เลยทำให้
                // CalendarCtrl.render() หา override เฉพาะสายของเดือนปัจจุบันไม่เจอ ตกไปใช้ calendarConfig
                // ของศูนย์แทนเสมอ (ดูปัญหาที่ผู้ใช้แจ้ง 2026-09-05: ตั้งค่าเฉพาะสายแล้วแต่เซลไม่เห็นผล)
                State.planCache[State.activePlanYM] = {
                    stores: State.allStores, calendarConfig: State.calendarConfig, ym: State.activePlanYM, _ok: true,
                    confirmedBy: rd.data().confirmedBy || null, confirmedAt: rd.data().confirmedAt || null,
                    routeOverrides: State.activeRouteOverrides,
                    routeRpn: State.activeRouteRpn,
                };
            }
            if (State.isLoaded) {
                Processor.run();
                const popup = document.getElementById('calendar-popup');
                if (popup?.style.display !== 'none') CalendarCtrl.render();
                if (typeof RouteConfirm !== 'undefined') RouteConfirm.renderBanner();
            }
        });

        // sales โหลดแล้วใน Promise.allSettled ด้านบน
    },
};

// ─── RpnCompat — อ่านแผนที่ทำจาก RPN V0 (โปรแกรมวางแผนของบริษัท, rpn/) ──────────
// ✅ NEW (2026-10-08): ตั้งแต่ใช้ RPN V0 เป็นตัววางแผน ข้อมูลในเอกสารสายมีของใหม่ 3 อย่างที่แอปเซลต้องรู้
//   1) สายเทียม "รอจัดสาย" (กองร้านใหม่ที่ยังไม่มีเจ้าของ) อยู่ใน routeList — ไม่ใช่สายวิ่งจริง ซ่อนเสมอ
//   2) ร้าน s.inactive = true คือร้านที่ "ออกจากแผน" (พักไว้ ไม่ลบ) — ไม่แสดง แต่ตอนแอปเซลเขียน stores
//      กลับ (ลากสลับลำดับ) ต้องใส่คืนให้ครบ ไม่งั้นร้านที่พักไว้หายจาก Firestore → ใช้ clean()/restore() คู่กันเสมอ
//   3) rpnCal = วันที่เข้าเยี่ยมจริงของแต่ละ Day ที่ RPN คำนวณไว้ (rpn/rpn-online.js) — ตรงกับไฟล์ DMS
//      (รอบสั้นวิ่งซ้ำ +14 วัน, F1/F2 รายตลาด, ช่องที่แยก ✂️ ที่เลข Day เกินความยาวรอบ ฯลฯ) ใช้แทนการ
//      คำนวณปฏิทินเองเมื่อ sig ตรงกับร้านที่โหลดมา — ถ้าไม่ตรง (มีใครแก้วันโดยไม่ผ่าน RPN) ถอยไปใช้
//      CalendarCtrl แบบเดิม · hash()/sig() ต้องตรงกับ rpn/rpn-online.js ทุกตัวอักษร
const RpnCompat = {
    UNASSIGNED: 'รอจัดสาย',
    _hidden: {},    // `${ym}|${route}` → ร้าน inactive ของสายนั้น (ไม่แสดง แต่ต้องเขียนกลับครบ)

    hash: (str) => { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return (h >>> 0).toString(36); },
    sig: (stores) => RpnCompat.hash((stores || []).filter(s => s && !s.inactive)
        .map(s => String(s.id) + ':' + (s.days || []).slice().sort().join(','))
        .sort().join('|')),

    cleanRouteList: (list) => (list || []).filter(r => r && r !== RpnCompat.UNASSIGNED),

    clean: (ym, route, stores) => {
        const all = stores || [];
        const hidden = all.filter(s => s && s.inactive);
        RpnCompat._hidden[ym + '|' + route] = hidden;
        return hidden.length ? all.filter(s => s && !s.inactive) : all;
    },
    restore: (ym, route, stores) => {
        const hidden = RpnCompat._hidden[ym + '|' + route] || [];
        if (!hidden.length) return stores;
        const ids = new Set(stores.map(s => s.id));
        return stores.concat(hidden.filter(s => !ids.has(s.id)));
    },

    /** rpnCal ของเอกสารสาย ถ้ายังตรงกับร้านที่โหลดมา (visible = หลัง clean()) — ไม่งั้น null */
    calOf: (data, visible) => {
        const c = data && data.rpnCal;
        if (!c || c.v !== 1 || !c.days) return null;
        if (c.sig !== RpnCompat.sig(visible)) return null;
        // ✅ FIX (2026-10-15): rpnCal เคยถูกเขียนแบบ merge ลึก → Day ที่ไม่มีร้านแล้วค้างอยู่พร้อมวันที่เก่า
        // (402C02 พ.ย.: D5 "อู่ทอง สวนแตง" ค้างที่ 21 พ.ย. ซึ่งเป็นวันหยุด) → ใช้เฉพาะ Day ที่ร้านในสายยังมีอยู่จริง
        const live = new Set((visible || []).flatMap(s => s.days || []));
        const days = {};
        Object.keys(c.days).forEach(k => { if (live.has(k)) days[k] = c.days[k]; });
        return Object.assign({}, c, { days });
    },

    _iso: (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
    _num: (label) => parseInt(String(label || '').replace(/\D/g, ''), 10) || 0,

    /** Day ที่วิ่งวันที่นี้ (ถ้ามีหลายตลาดชนกัน เอาเลข Day น้อยสุด) */
    labelOn: (rpn, year, month, dateNum) => {
        const key = RpnCompat._iso(year, month, dateNum);
        const hit = Object.keys(rpn.days).filter(k => (rpn.days[k].d || []).includes(key));
        return hit.sort((a, b) => RpnCompat._num(a) - RpnCompat._num(b))[0] || null;
    },
    /** วันที่ (เลขวันในเดือน) ทั้งหมดที่ Day นี้วิ่งในเดือนนั้น */
    datesOf: (rpn, dayLabel, year, month) => {
        const pre = RpnCompat._iso(year, month, 1).slice(0, 8);
        return ((rpn.days[dayLabel] || {}).d || []).filter(s => s.startsWith(pre))
            .map(s => parseInt(s.slice(8), 10)).sort((a, b) => a - b);
    },
    marketOf: (rpn, dayLabel) => (rpn && rpn.days && rpn.days[dayLabel] && rpn.days[dayLabel].m) || '',

    // ✅ NEW (2026-10-09): ลายนิ้วมือปฏิทิน — ต้องตรงกับ cfgSig ใน rpn/rpn-online.js ทุกตัวอักษร
    // rpnCal ใช้ได้ก็ต่อเมื่อคำนวณจากปฏิทินเดียวกับที่สายนี้ตั้งอยู่ตอนนี้ (ตั้งปฏิทินใหม่แล้ว RPN ยังไม่ได้คำนวณ
    // วันที่ใหม่ = ใช้ตัวคำนวณปฏิทินของแอปนี้แทน) · rpnCal รุ่นเก่าที่ไม่มี cfg ใช้ไม่ได้ (บอกไม่ได้ว่าตรงไหม)
    _CFG_KEYS: ['mode', 'cycleDays', 'anchorType', 'startDay', 'startDayNum', 'anchorWeekday', 'anchorDate',
        'anchorDayNum', 'holidays', 'weeklyHolidays', 'holidayMode', 'mapping', 'weekdayMap', 'workDays'],   // workDays: RPN V1.0.4 — ต้องตรงกับ rpn-online.js
    cfgSig: (c) => {
        c = c || {};
        // workDays (ตัวท้ายสุด) นับเฉพาะเมื่อมีค่า — ปฏิทินที่ไม่มีวันทำงานพิเศษได้ลายนิ้วมือเท่าเดิม (rpnCal เดิมยังใช้ได้)
        const keys = (c.workDays || []).length ? RpnCompat._CFG_KEYS : RpnCompat._CFG_KEYS.filter(k => k !== 'workDays');
        return RpnCompat.hash(JSON.stringify(keys.map(k => {
            let v = c[k];
            if (k === 'holidayMode' && !v) v = 'shift';
            if (Array.isArray(v)) v = v.map(Number).sort((a, b) => a - b);
            else if (v && typeof v === 'object') v = Object.keys(v).sort().map(x => [x, v[x]]);
            return v === undefined ? null : v;
        })));
    },
    /** rpn ใช้ได้กับปฏิทินปัจจุบันของสาย (base = override ของสาย › ปฏิทินของเดือน) ไหม */
    fresh: (rpn, base) => !!(rpn && rpn.cfg && rpn.cfg === RpnCompat.cfgSig(base)),

    /** rpnCal ของสายที่กำลังดูในเดือนนั้น (เลือกสายแบบเดียวกับ CalendarCtrl._resolveActiveCfg) */
    active: (year, month) => {
        const ym = `${year}_${String(month + 1).padStart(2, '0')}`;
        const route = (App.isSupervisor() && SupervisorUI._selectedRoute) ? SupervisorUI._selectedRoute : State.myRoute;
        const plan = State.planCache[ym];
        const rpn = plan?.routeRpn?.[route] || null;
        const base = plan?.routeOverrides?.[route] || (plan !== undefined ? plan?.calendarConfig : State.calendarConfig);
        return RpnCompat.fresh(rpn, base) ? rpn : null;
    },
    /** ร้านของสายที่กำลังดู — Supervisor ใช้รายการต่อสายจากเอกสารสายจริง (salesCode ของร้านที่ RPN ย้ายสาย
     *  ยังเป็นรหัสเดิมจนกว่าจะส่งออก DMS จึงกรองด้วย salesCode ไม่ได้แล้ว) */
    storesOfRoute: (plan, route, fallback) => {
        if (plan?.routeStores?.[route]) return plan.routeStores[route];
        if (State.allRoutes?.[route] && (!plan || plan.ym === State.activePlanYM)) return State.allRoutes[route];
        return (fallback || []).filter(s => s.salesCode === route);
    },
};

// ─── Calendar/market helpers ──────────────────────────────────────────────

function trimMarketName(raw) {
    if (!raw) return '';
    return raw.replace(/^[A-Z0-9]+\s+D\d+\s+/i, '').trim();
}

// ✅ BUGFIX: DateUtil ถูกประกาศไว้ใน dashboard.js เท่านั้น ซึ่งไม่ถูกโหลดในหน้า Sales เลย
// (sales.html โหลดแค่ sales-app.js, store-history.js, sales-dashboard.js, pwa-register.js)
// ทำให้ typeof DateUtil !== 'undefined' เป็น false เสมอในหน้านี้ — เพิ่ม fallback formatter เบาๆ
// ไว้ในไฟล์นี้เลย แทนที่จะพึ่งพา dashboard.js ข้ามหน้า
function ymToThaiShortLocal(ym) {
    if (!ym) return '';
    const [y, m] = ym.split('_');
    if (!y || !m) return ym;
    try {
        return new Date(+y, +m - 1, 1).toLocaleDateString('th-TH', { year: 'numeric', month: 'short' });
    } catch(e) { return ym; }
}

// ✅ NEW: สายที่มีร้าน F2 เยอะมากบางสายมีบางวันที่ "ไม่มีร้านไหนถือเป็นวันแรกเลย" (มีแต่ร้านที่มา
// วันนั้นเป็นรอบสอง) — วันแบบนี้ไม่มีร้านไหนเก็บชื่อตลาดที่ถูกต้องของมันไว้ถาวรได้เลย (ร้าน F2 มีช่อง
// marketName ค่าเดียว ผูกกับวันแรกไปแล้ว) จึง generate ชื่อสดจากตำบล/อำเภอ/จังหวัดของร้านที่ไปวันนั้น
// จริงแทน (สูตรเดียวกับ FileManager._dayMarketNameMap / _autoFillMarketNames ฝั่งแอดมิน) ไม่บันทึกกลับ
function generateDayMarketName(stores, day) {
    const group = stores.filter(s => s.days?.includes(day));
    if (!group.length) return null;
    const stripPrefix = (v) => String(v || '').replace(/^(ตำบล|ต\.|อำเภอ|อ\.|จังหวัด|จ\.)\s*/, '').trim();
    const rankByFreq = (field) => {
        const counts = {}, order = [];
        group.forEach(s => {
            const v = stripPrefix(s[field]);
            if (!v) return;
            if (!(v in counts)) { counts[v] = 0; order.push(v); }
            counts[v]++;
        });
        return order.sort((a, b) => counts[b] - counts[a]);
    };
    const dayDigits = String(day).replace(/[^0-9]/g, '');
    if (!dayDigits) return null;
    const tambons  = rankByFreq('subDistrict').slice(0, 2);
    const amphoe   = rankByFreq('district')[0]  || '';
    const province = rankByFreq('province')[0]  || '';
    const dToken   = 'D' + dayDigits.padStart(2, '0');
    const salesCode = group[0].salesCode || '';
    return [salesCode, dToken, ...tambons, amphoe, province].filter(Boolean).join(' ');
}

function getDayMarketList(day, forMonth, forYear) {
    if (forMonth !== undefined && forYear !== undefined) {
        const loadedYM = State.activePlanYM || (() => {
            const d = new Date();
            return `${d.getFullYear()}_${String(d.getMonth()+1).padStart(2,'0')}`;
        })();
        const [ly, lm] = loadedYM.split('_').map(Number);
        if (forYear !== ly || forMonth !== lm - 1) return [];
    }
    // ✅ RPN V0: ชื่อตลาดรายวันจาก RPN (ของเดือนที่โหลดอยู่) มาก่อน
    {
        const [_ay, _am] = (State.activePlanYM || '').split('_').map(Number);
        const _rm = (_ay && _am) ? RpnCompat.marketOf(RpnCompat.active(_ay, _am - 1), day) : '';
        if (_rm) return [trimMarketName(_rm)];
    }
    // ✅ FIX-SUP: Supervisor ที่เลือกสายแล้ว → เฉพาะร้านในสายนั้น ไม่ปนสายอื่น (เหมือน CalendarCtrl.render)
    // ✅ RPN V0: State.allStores ของ Supervisor ที่เลือกสายแล้ว = ร้านของสายนั้นอยู่แล้ว (SupervisorUI.selectRoute)
    // เดิมกรองซ้ำด้วย salesCode ซึ่งพลาดร้านที่ RPN ย้ายสาย (salesCode ยังเป็นรหัสเดิม)
    const _sourceStores = (App.isSupervisor() && SupervisorUI._selectedRoute)
        ? RpnCompat.storesOfRoute(null, SupervisorUI._selectedRoute, State.allStores)
        : State.allStores;
    // ✅ FIX-F2: ร้าน F2 (ไปมากกว่า 1 วัน) มีช่อง marketName ได้ค่าเดียว ผูกกับวันแรก (days[0])
    // เท่านั้น — ถ้าเช็คด้วย .includes(day) ตรงๆ ร้าน F2 จะเอาชื่อของวันแรกไปปนกับวันที่สองด้วย
    // ทั้งที่ชื่อนั้นไม่ใช่ของวันที่สอง จึงต้องนับเฉพาะร้านที่วันนี้เป็น "วันแรก" ของมันเท่านั้น
    const names = new Set();
    _sourceStores.forEach(s => {
        if (s.days?.[0] === day && s.marketName?.trim())
            names.add(trimMarketName(s.marketName));
    });
    // ✅ FIX-F2: สายที่มีร้าน F2 เยอะมากบางวันอาจไม่มีร้านไหนถือเป็นวันแรกเลย — generate ชื่อสดแทน
    if (names.size === 0) {
        const gen = generateDayMarketName(_sourceStores, day);
        if (gen) names.add(trimMarketName(gen));
    }
    return Array.from(names).filter(Boolean).sort();
}

function getDayMarkets(day) { return getDayMarketList(day).join(' · '); }

// ─── Processor ───────────────────────────────────────────────────────────
const Processor = {
    run: () => { Processor.stores(); Processor.setupRoute(); },

    stores: () => {
        const hist = (typeof StoreHistory !== 'undefined') ? StoreHistory._storeMap : {};
        const mode = UI._sortMode || 'seq';

        // ✅ Supervisor/ASM: ร้านค้า tab แสดงทุกสายในศูนย์เสมอ
        // ไม่เกี่ยวกับสายที่เลือกใน tab คิวงาน (แยกอิสระ)
        const isSupAllRoutes = App.isSupervisor();
        let list = isSupAllRoutes
            ? Object.values(State.allRoutes || {}).flat()
            : [...State.allStores];

        // กรองซ้ำ (ร้านที่อยู่หลายสาย)
        if (isSupAllRoutes) {
            const seen = new Set();
            list = list.filter(s => seen.has(s.id) ? false : seen.add(s.id));
        }

        if (mode === 'seq') {
            list.sort((a, b) => (a.seqs?.[State.currentDay] || 9999) - (b.seqs?.[State.currentDay] || 9999));
        } else if (mode === 'name') {
            list.sort((a, b) => a.name.localeCompare(b.name, 'th'));
        } else if (mode === 'sales') {
            list.sort((a, b) => ((hist[b.id]?.net || 0) - (hist[a.id]?.net || 0)));
        } else if (mode === 'active') {
            list.sort((a, b) => ((State.sales[a.id]?.vpo > 0) ? 0 : 1) - ((State.sales[b.id]?.vpo > 0) ? 0 : 1));
        }

        const html = list.map(s => {
            const h       = hist[s.id];
            const mktTag  = s.marketName
                ? `<span style="font-size:10px;color:#3b82f6;font-weight:600;">${s.marketName}</span> ` : '';
            const histTag = h
                ? `<div style="margin-top:3px;font-size:10px;color:#059669;font-weight:700;">💰 ${_fmtB(h.net)} · ${h.skuCount} SKU · ${h.invCount} บิล</div>` : '';
            // Supervisor ดูรวม → แสดง route badge
            const routeTag = isSupAllRoutes && s.salesCode
                ? `<span style="font-size:10px;background:#dbeafe;color:#1e40af;font-weight:700;padding:1px 7px;border-radius:6px;margin-left:4px;">${s.salesCode}</span>` : '';
            return `<div onclick="UI.openModal('${s.id}')"
                data-search="${s.id.toLowerCase()} ${s.name.toLowerCase()} ${(s.marketName||'').toLowerCase()} ${(s.salesCode||'').toLowerCase()}"
                style="background:#fff;border-radius:14px;border:1px solid #e5e7eb;padding:11px 14px;cursor:pointer;">
                <div style="display:flex;align-items:center;justify-content:space-between;">
                    <div style="font-weight:800;font-size:13px;color:#111827;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${s.name}</div>
                    ${routeTag}
                </div>
                <div style="font-size:10px;color:#9ca3af;font-family:monospace;margin-top:1px;">${mktTag}${s.id}</div>
                ${histTag}
            </div>`;
        }).join('');

        const emptyMsg = isSupAllRoutes
            ? 'ไม่พบข้อมูลร้านในศูนย์นี้'
            : 'ไม่พบข้อมูลร้านในสายนี้';
        document.getElementById('all-store-list').innerHTML = html
            || `<p style="text-align:center;color:#9ca3af;margin-top:24px;font-size:13px;">${emptyMsg}</p>`;
    },

    setupRoute: () => {
        const ds   = new Set();
        State.allStores.forEach(s => s.days.forEach(d => ds.add(d)));
        const sorted = Array.from(ds).sort((a, b) => parseInt(a.replace('Day ','')) - parseInt(b.replace('Day ','')));
        const el   = document.getElementById('day-select');
        el.innerHTML = sorted.map(d => `<option value="${d}">Day ${d.replace('Day ','')}</option>`).join('');

        // ✅ ข้อ 6: ถ้ายังไม่มี currentDay → หาวันที่ตรงกับวันนี้ก่อน
        if (!State.currentDay) {
            // CalendarCtrl คำนวณวันปัจจุบันอยู่แล้ว — ดึง dayLabel จากนั้น
            const todayLabel = (typeof CalendarCtrl !== 'undefined')
                ? CalendarCtrl.getTodayDayLabel?.()
                : null;
            // ถ้าหา dayLabel ได้และอยู่ใน sorted → ใช้ มิฉะนั้น Day แรกที่มี
            State.currentDay = (todayLabel && sorted.includes(todayLabel))
                ? todayLabel
                : sorted[0];
            State.mapNeedsFit = true;
        }
        el.value = State.currentDay;
        // ✅ ข้อ 5: อัปเดต label display แทน dropdown
        // ✅ BUGFIX: เดิม _mktNow ถูกประกาศเป็น const อยู่ข้างในบล็อก if (_labelEl...) ด้านล่าง
        // แล้วมีโค้ดอีกจุดอ้างถึงตัวแปร "_stM" ที่ไม่เคยถูกประกาศไว้เลยในทั้งไฟล์ (typo/ของค้างจาก refactor)
        // ผลคือ Processor.setupRoute() throw ReferenceError ทุกครั้งที่รัน (ตั้งแต่ตอนเปิดแอปครั้งแรก)
        // ทำให้ Processor.routeList() ท้ายฟังก์ชันไม่ถูกเรียกเลย — สายวิ่ง/วันที่ไม่ขึ้นเลย
        // node --check จับไม่ได้เพราะเป็น runtime error ไม่ใช่ syntax error — ต้องรันจริงในเบราว์เซอร์ถึงเจอ
        Processor.syncDayLabel();
        // ✅ FIX (2026-09-14): ตัด #stores-title lookup ออก — id นี้ไม่มีอยู่จริงใน sales.html
        // (ซากจาก UI เก่าก่อนเปลี่ยนมาใช้ #day-label-display ข้างบนแทน)
        Processor.routeList();
    },

    // หัวหน้าคิวงาน "Day N · ชื่อตลาด" — ✅ FIX (2026-10-09): รวมไว้ที่เดียว เดิมเขียนซ้ำ 2 ที่ (setupRoute +
    // day-select change) แต่ CalendarCtrl.navigateToDay (กดวันในปฏิทิน → ดูคิวงาน) ไม่ได้อัปเดตเลย
    // หัวจึงค้างวัน/ตลาดเดิมทั้งที่รายการร้านเปลี่ยนเป็นวันใหม่แล้ว · market = ตลาดที่เลือกจาก day sheet (ถ้ามี)
    syncDayLabel: (market) => {
        const el = document.getElementById('day-label-display');
        if (!el || !State.currentDay) return;
        const mk = market || getDayMarkets(State.currentDay).split(' · ')[0];
        const dn = State.currentDay.replace('Day ', '');
        el.textContent = mk ? `Day ${dn} · ${mk}` : `Day ${dn}`;
    },

    routeList: () => {
        // ✅ FIX-F2: ร้าน F2 ที่วันนี้เป็นวันที่สองของมัน ช่อง marketName ผูกกับวันแรกเท่านั้น
        // (ไม่ใช่ชื่อของวันนี้) ถ้าเทียบ trimMarketName(s.marketName) === _filterMarket ตรงๆ ร้าน
        // แบบนี้จะหลุดจากรายการทั้งที่ต้องไปวันนี้จริง — วันไหนมีตลาดเดียว (กรณีส่วนใหญ่หลัง regen)
        // ไม่ต้องกรองชื่อเลย ก็ครบทุกร้านของวันนั้นอยู่แล้ว กรองชื่อเฉพาะวันที่มีมากกว่า 1 ตลาดจริงๆ
        const _todayMkts = getDayMarketList(State.currentDay);
        let list = State.allStores
            .filter(s => {
                if (!s.days.includes(State.currentDay)) return false;
                if (State._filterMarket && _todayMkts.length > 1) return trimMarketName(s.marketName) === State._filterMarket;
                return true;
            })
            .sort((a, b) => (a.seqs?.[State.currentDay] || 999) - (b.seqs?.[State.currentDay] || 999));

        // ✅ ข้อ 5 (โหมดที่ 4): ปรับ list ตาม exception วันหยุด ถ้าวันนี้ตรงกับวันที่มีการแบ่งร้านไว้
        list = CalendarCtrl.applyExceptions(list, State.currentDay);

        const html = list.map((s, i) => {
            const seq     = s.seqs?.[State.currentDay] || i + 1;
            const navLink = `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}&travelmode=driving`;

            // ✅ Campaign icons — แสดงข้าง KPI button (เฉพาะ Campaign "สินค้ากระจาย" ตามสาย)
            const campIcons = (State.campaignIcons?.[s.id] || [])
                .map(c => `<img src="${c.iconUrl}" title="${c.name}"
                    style="width:22px;height:22px;border-radius:6px;object-fit:cover;border:1.5px solid #e5e7eb;box-shadow:0 1px 3px rgba(0,0,0,0.1);"
                    onerror="this.style.display='none'">`).join('');

            // ✅ NEW (2026-08-31): ร้านที่มีคำขอย้ายวัน "รออนุมัติ" ค้างอยู่ — ปุ่มเปลี่ยนเป็น ⏳ กดไม่ได้ กันส่งซ้ำ
            // ปุ่มนี้ (class="move-req-btn") ซ่อนไว้เป็นปกติ — CSS จะโชว์เฉพาะตอนอยู่ในโหมด "แก้ไขลำดับ"
            // (ดู .store-item.edit-mode-on .move-req-btn ใน sales.html)
            const _movePending = (typeof MoveRequest !== 'undefined') && MoveRequest._pendingSet.has(String(s.id));
            const moveBtn = _movePending
                ? `<button title="รออนุมัติคำขอย้ายวัน" disabled class="move-req-btn bg-gray-100 text-gray-400 px-2 py-1.5 rounded-lg font-bold text-[10px] border border-gray-200 cursor-default">⏳</button>`
                : `<button onclick="MoveRequest.openPicker('${s.id}','${State.currentDay}')" title="ขอย้ายวัน" class="move-req-btn bg-purple-50 hover:bg-purple-100 text-purple-600 px-2 py-1.5 rounded-lg font-bold text-[10px] border border-purple-100 transition active:scale-95">🔁</button>`;

            return `
            <div data-id="${s.id}" class="store-item bg-white p-2.5 rounded-xl border shadow-sm flex items-center gap-1.5 relative mb-2.5">
                <div class="drag-handle text-gray-300 cursor-grab active:cursor-grabbing leading-none">≡</div>
                <div data-seq class="w-7 h-7 rounded-full bg-blue-600 text-white flex items-center justify-center font-black text-xs shrink-0 shadow-sm">${seq}</div>
                <div class="flex-1 font-bold text-sm text-gray-800 leading-tight cursor-pointer truncate" onclick="UI.openModal('${s.id}')">${s.name}</div>
                <div class="flex items-center gap-1.5 shrink-0">
                    ${campIcons}
                    <button onclick="UI.openModal('${s.id}')" class="kpi-btn bg-blue-50 hover:bg-blue-100 text-blue-600 px-2 py-1.5 rounded-lg font-bold text-[10px] border border-blue-100 transition active:scale-95">📊 KPI</button>
                    <a href="${navLink}" target="_blank" class="gps-btn bg-emerald-50 hover:bg-emerald-100 text-emerald-600 px-2 py-1.5 rounded-lg font-bold text-[10px] text-center border border-emerald-100 transition active:scale-95">🚗</a>
                    ${moveBtn}
                </div>
            </div>`;
        }).join('');

        const c = document.getElementById('route-store-list');
        c.innerHTML = html || '<p class="text-center text-gray-400 mt-5">ไม่มีคิวงาน</p>';

        const _markets = getDayMarkets(State.currentDay);
        const _dayNum  = State.currentDay ? State.currentDay.replace('Day ', '') : '';
        const _mkt     = _markets ? ' · ' + _markets.split(' · ')[0] : '';
        document.getElementById('route-title').innerText =
            `Day ${_dayNum}${_mkt} (${list.length} ร้าน)` + (CalendarCtrl._lastExceptionApplied ? ' ⚠️ ปรับเนื่องจากวันหยุด' : '');
        RouteNav.syncButton(list.length);

        if (sortableList) sortableList.destroy();
        sortableList = Sortable.create(c, {
            handle:              '.drag-handle',
            animation:           150,
            forceFallback:       false,  // ✅ ข้อ 2: ปิด forceFallback — ใช้ native drag แทน ป้องกันวางผิดตำแหน่ง
            fallbackTolerance:   3,
            delay:               80,
            delayOnTouchOnly:    true,
            touchStartThreshold: 4,
            scroll:              true,
            scrollSensitivity:   80,
            scrollSpeed:         15,
            ghostClass:          'sortable-ghost',  // ✅ ข้อ 2: แสดง placeholder ตำแหน่งที่จะวาง
            chosenClass:         'sortable-chosen',
            dragClass:           'sortable-drag',
            onStart: () => { window._sortableDragging = true; },
            onMove: () => true,  // ✅ ข้อ 2: allow drop ทุกตำแหน่ง
            onEnd: () => {
                window._sortableDragging = false;
                // ✅ ข้อ 3: อัปเดตตัวเลขทันทีหลัง drop ทั้งใน list และ map
                Processor._updateSeqBadgesOnly();
                MapCtrl.drawMap();
            },
            disabled: true,
        });
        window._sortableInstance = sortableList;
        setTimeout(() => {
            document.querySelectorAll('.drag-handle').forEach(h => {
                h.style.opacity      = '0';
                h.style.pointerEvents = 'none';
            });
        }, 100);

        MapCtrl.drawMap();
    },

    _updateSeqBadgesOnly: () => {
        document.querySelectorAll('#route-store-list > .store-item').forEach((item, index) => {
            const badge = item.querySelector('[data-seq]');
            if (badge) badge.textContent = index + 1;
            const id     = item.getAttribute('data-id');
            const target = State.allStores.find(s => s.id === id);
            if (target) { if (!target.seqs) target.seqs = {}; target.seqs[State.currentDay] = index + 1; }
        });
    },

    _updateSeqBadges: () => {
        Processor._updateSeqBadgesOnly();
        MapCtrl.drawMap();
    },

    handleDrag: () => {
        if (App.isSupervisor()) { SupervisorUI.handleDrag(); return; }

        // ✅ UX-FIX-4: ป้องกันเขียนไปที่ path ผิดถ้า plan ยังโหลดไม่เสร็จ
        if (!State.activePlanYM) {
            showSalesToast('⚠️ ระบบยังโหลดไม่เสร็จ กรุณารอสักครู่', true);
            return;
        }

        const items   = document.querySelectorAll('#route-store-list > .store-item');
        const updated = [...State.allStores];
        items.forEach((item, index) => {
            const id     = item.getAttribute('data-id');
            const target = updated.find(s => s.id === id);
            if (target) { if (!target.seqs) target.seqs = {}; target.seqs[State.currentDay] = index + 1; }
        });

        const _centerMatch = State.myRoute.match(/^(\d+)/);
        const _centerDocId = _centerMatch ? (_centerMatch[1] + '_main') : 'v1_main';

        // ✅ เขียนไปยัง path ที่ถูกต้องตาม planMode (draft หรือ active)
        // ✅ ระบบใหม่: บันทึกไปที่ plans/{ym}/routes/{myRoute}
        const _writeRef = db.collection('appData').doc(_centerDocId)
            .collection('plans').doc(State.activePlanYM)
            .collection('routes').doc(State.myRoute);
        // ✅ BUGFIX (2026-08-29): เดิม .set({stores}) ไม่มี merge:true — Firestore แทนที่เอกสาร
        // ทั้งก้อน ทำให้ calendarOverride ของสายนี้หายไปเงียบๆ ทุกครั้งที่ลากสลับลำดับร้าน
        // ✅ NEW: สลับลำดับร้าน = แก้ไขสายนี้ — รีเซ็ตสถานะ "ยืนยันรับสายวิ่ง" ด้วย (ต้องยืนยันใหม่)
        // ✅ RPN V0: ใส่ร้าน "ออกจากแผน" ที่ซ่อนไว้คืนก่อนเขียน — ไม่งั้นหายจาก Firestore (ดู RpnCompat)
        _writeRef.set({
            stores: RpnCompat.restore(State.activePlanYM, State.myRoute, updated),
            confirmedBy: firebase.firestore.FieldValue.delete(),
            confirmedAt: firebase.firestore.FieldValue.delete(),
        }, { merge: true })
            .catch(e => showSalesToast('❌ บันทึกลำดับไม่สำเร็จ: ' + e.message, true));
    },
};

// ═════════════════════════════════════════════════════════════════════════
// ✅ NEW (2026-08-31): writeAuditLog — บันทึกประวัติการยืนยันรับสายวิ่ง/ขอย้ายวัน
// ลง auditLogs/{centerId}/logs (collection เดียวกับที่หน้า Audit Log ของแอดมินใช้อยู่แล้ว)
// เขียนแบบ fire-and-forget ไม่ await/บล็อก UI และไม่ทำให้ action หลัก fail ถ้าเขียนไม่สำเร็จ
// ═════════════════════════════════════════════════════════════════════════
function writeAuditLog(actionKey, extra = {}) {
    try {
        const session   = Auth.getSession();
        const validRoles = ['admin', 'supervisor', 'sales', 'route_supervisor', 'asm'];
        const role      = validRoles.includes(session?.role) ? session.role : (validRoles.includes(State.viewMode) ? State.viewMode : 'sales');
        const centerId  = State.centerId || (State.myRoute || '').match(/^(\d+)/)?.[1] || 'v1';
        db.collection('auditLogs').doc(centerId).collection('logs').add({
            actionKey,
            username: session?.displayName || session?.username || State.myRoute || 'unknown',
            role,
            ts: firebase.firestore.FieldValue.serverTimestamp(),
            ...extra,
        }).catch(e => console.warn('[AuditLog] เขียนไม่สำเร็จ (ไม่กระทบการทำงานหลัก):', e));
    } catch(e) { console.warn('[AuditLog] เขียนไม่สำเร็จ:', e); }
}

// ═════════════════════════════════════════════════════════════════════════
// ✅ NEW (2026-08-29): RouteConfirm — เซลยืนยันว่าจะใช้สายวิ่งเดือนนี้
// แอดมินเช็คสถานะได้จากฝั่ง admin (RouteConfirmAdmin ใน index.html) ถ้าแอดมินแก้ไข
// ร้าน/ปฏิทินของสายนี้ทีหลัง สถานะจะถูกรีเซ็ตกลับเป็น "รอยืนยันใหม่" อัตโนมัติ
// (ดู comment "รีเซ็ตสถานะยืนยันรับสายวิ่ง" ทุกจุดที่เขียน stores/calendarOverride)
// ═════════════════════════════════════════════════════════════════════════
const RouteConfirm = {
    _activeRoute: () => (App.isSupervisor() && typeof SupervisorUI !== 'undefined') ? SupervisorUI._selectedRoute : State.myRoute,

    // ✅ NEW (2026-08-31): เฉพาะ role "sales" ตัวจริงเท่านั้นที่กดยืนยันได้
    // Supervisor/ASM ดูสถานะได้อย่างเดียว ตามที่ตกลงกันไว้ตอนแรก ("แค่เซลล์ยืนยันกลับเฉยๆ")
    _canConfirm: () => Auth.getSession()?.role === 'sales',

    getStatus: (ym) => {
        const route = RouteConfirm._activeRoute();
        const cache = State.planCache[ym];
        if (!route || !cache) return { confirmedBy: null, confirmedAt: null };
        if (cache.confirmations) return cache.confirmations[route] || { confirmedBy: null, confirmedAt: null };
        return { confirmedBy: cache.confirmedBy || null, confirmedAt: cache.confirmedAt || null };
    },

    confirm: async () => {
        // 🔒 กันไว้อีกชั้น เผื่อถูกเรียกตรงๆ (ปุ่มถูกซ่อนสำหรับ Supervisor/ASM อยู่แล้วใน renderBanner)
        if (!RouteConfirm._canConfirm()) {
            return showSalesToast('⚠️ เฉพาะเซลเจ้าของสายเท่านั้นที่ยืนยันได้', true);
        }
        const route = RouteConfirm._activeRoute();
        const ym    = State.activePlanYM;
        if (!route || !ym) return;
        const session = Auth.getSession();
        const name    = session?.displayName || session?.username || route;
        try {
            const centerMatch = route.match(/^(\d+)/);
            const centerDocId = centerMatch ? (centerMatch[1] + '_main') : (State.planCenterDocId || 'v1_main');
            await db.collection('appData').doc(centerDocId)
                .collection('plans').doc(ym).collection('routes').doc(route)
                .set({ confirmedBy: name, confirmedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });
            // ✅ อัปเดต cache local ทันที ไม่ต้องรอโหลดใหม่จาก server
            const cache = State.planCache[ym];
            const fakeTs = { toDate: () => new Date() };
            if (cache) {
                if (cache.confirmations) cache.confirmations[route] = { confirmedBy: name, confirmedAt: fakeTs };
                else { cache.confirmedBy = name; cache.confirmedAt = fakeTs; }
            }
            showSalesToast('✅ ยืนยันรับสายวิ่งเรียบร้อย');
            RouteConfirm.renderBanner();
            if (typeof NotifCtrl !== 'undefined') NotifCtrl.refresh();
            if (typeof writeAuditLog === 'function') writeAuditLog('route_confirm', { route, ym });
        } catch(e) {
            showSalesToast('❌ ยืนยันไม่สำเร็จ: ' + e.message, true);
        }
    },

    // แสดง banner ในแท็บ "คิวงาน" — เรียกทุกครั้งที่เข้าแท็บนี้ หรือสลับเดือน/สาย
    renderBanner: () => {
        const host  = document.getElementById('route-confirm-banner');
        if (!host) return;
        const ym    = State.activePlanYM;
        const route = RouteConfirm._activeRoute();
        if (!ym || !route) { host.style.display = 'none'; return; }
        const { confirmedBy, confirmedAt } = RouteConfirm.getStatus(ym);
        // ✅ NEW (2026-08-31): ยืนยันแล้ว → ไม่ต้องโชว์แถบเขียวเลย (ซ่อนทั้งหมด ไม่ใช่แค่เปลี่ยนสี)
        if (confirmedBy) { host.style.display = 'none'; return; }
        host.style.display = 'flex';
        if (RouteConfirm._canConfirm()) {
            host.style.background = '#fffbeb'; host.style.borderColor = '#fde68a';
            host.innerHTML = `<span style="font-size:12px;font-weight:800;color:#92400e;flex:1;">⏳ ยังไม่ยืนยันรับสายวิ่งเดือนนี้</span>
                <button onclick="RouteConfirm.confirm()" style="font-size:11px;font-weight:800;padding:5px 12px;border-radius:8px;border:none;background:#f59e0b;color:#fff;cursor:pointer;">ยืนยันเลย</button>`;
        } else {
            // Supervisor/ASM: เห็นสถานะอย่างเดียว กดยืนยันแทนเซลไม่ได้
            host.style.background = '#fffbeb'; host.style.borderColor = '#fde68a';
            host.innerHTML = `<span style="font-size:12px;font-weight:800;color:#92400e;">⏳ ยังไม่ยืนยันรับสายวิ่งเดือนนี้ (รอเซลยืนยัน)</span>`;
        }
    },

    // นับจำนวนเดือน (เดือนปัจจุบันขึ้นไป) ที่ยังไม่ยืนยัน — ใช้ทำ badge จุดแดง
    computeBadgeCount: () => {
        const route = RouteConfirm._activeRoute();
        if (!route) return 0;
        const d = new Date();
        const nowYM = `${d.getFullYear()}_${String(d.getMonth() + 1).padStart(2, '0')}`;
        let count = 0;
        (State.planList || []).forEach(ym => {
            if (ym < nowYM) return; // ข้ามเดือนที่ผ่านไปแล้ว ไม่ต้องยืนยันย้อนหลัง
            const cache = State.planCache[ym];
            if (!cache) return; // ยังไม่โหลด — badge จะอัปเดตอีกทีตอนโหลดครบ (preload ทำงานอยู่แล้ว)
            const status = cache.confirmations ? (cache.confirmations[route] || {}) : cache;
            if (!status.confirmedBy) count++;
        });
        return count;
    },
};

// ═════════════════════════════════════════════════════════════════════════
// ✅ NEW (2026-08-29): MoveRequest — เซลขอย้ายร้านจาก Day เดิม → Day ใหม่
// "ภายในสายเดียวกันเท่านั้น" คำขอรออนุมัติจากแอดมินก่อนจะมีผลจริง (ไม่แก้ stores ตรงๆ)
// เก็บที่ appData/{centerId}_main/moveRequests/{autoId} — ดู MoveRequestAdmin ใน index.html
// ═════════════════════════════════════════════════════════════════════════
const MoveRequest = {
    _col: (centerDocId) => db.collection('appData').doc(centerDocId).collection('moveRequests'),

    // ✅ NEW (2026-08-31): เก็บ storeId ที่มีคำขอ "รออนุมัติ" ค้างอยู่ของสายที่กำลังดู
    // กันกดส่งคำขอซ้ำร้านเดิม — รีเฟรชตอนเข้าแท็บคิวงาน / หลัง submit / cancel / realtime update
    _pendingSet: new Set(),
    _unsubLive: null,

    _centerDocId: () => {
        const route = RouteConfirm._activeRoute() || State.myRoute;
        const m = (route || '').match(/^(\d+)/);
        return m ? (m[1] + '_main') : (State.planCenterDocId || 'v1_main');
    },

    // โหลดรายชื่อร้านที่มีคำขอ "pending" ค้างอยู่ของสายปัจจุบัน — ใช้ปิดปุ่ม 🔁 ไม่ให้กดซ้ำ
    refreshPendingSet: async () => {
        const route = RouteConfirm._activeRoute() || State.myRoute;
        if (!route) { MoveRequest._pendingSet = new Set(); return; }
        try {
            const snap = await MoveRequest._col(MoveRequest._centerDocId())
                .where('route', '==', route).where('status', '==', 'pending').get();
            MoveRequest._pendingSet = new Set(snap.docs.map(d => String(d.data().storeId)));
        } catch(e) { console.warn('MoveRequest.refreshPendingSet:', e); }
        if (typeof Processor !== 'undefined' && State.isLoaded) Processor.routeList();
    },

    // เปิด sheet เลือก Day ปลายทาง สำหรับร้าน storeId ที่ตอนนี้อยู่ Day = fromDay
    openPicker: (storeId, fromDay) => {
        // ✅ NEW: กันส่งคำขอซ้ำร้านเดิมที่ยังรออนุมัติอยู่
        if (MoveRequest._pendingSet.has(String(storeId))) {
            return showSalesToast('⏳ ร้านนี้มีคำขอย้ายวันค้างอยู่แล้ว รอแอดมินอนุมัติ/ปฏิเสธก่อน', true);
        }
        const route  = RouteConfirm._activeRoute() || State.myRoute;
        const stores = (App.isSupervisor() && SupervisorUI._selectedRoute) ? (State.allRoutes[route] || []) : State.allStores;
        const store  = stores.find(s => String(s.id) === String(storeId));
        if (!store) return showSalesToast('⚠️ ไม่พบร้านนี้', true);
        // ✅ (2026-10-09): ไม่ให้เลือก Day ที่ร้านนี้อยู่แล้ว (F2/F4) — ย้ายไปทับจะเหลือรอบเดียว และทำให้คำขอคู่
        // (ดู _askOther) อนุมัติก่อน-หลังแล้วได้ผลต่างกัน
        const own = new Set(store.days || []);
        const days = Array.from(new Set(stores.flatMap(s => s.days || []))).filter(d => d && d !== fromDay && !own.has(d));
        if (!days.length) return showSalesToast('⚠️ ไม่มี Day อื่นให้ย้ายไปในสายนี้', true);

        // ✅ NEW (2026-10-09): แต่ละ Day แสดงวันที่จริง + ชื่อตลาด + จำนวนร้าน และเรียงตามวันที่ในเดือนที่ใช้งานอยู่
        // (เดิมเรียงแบบตัวอักษร: Day 1, Day 10, Day 11 … และไม่บอกว่าเป็นตลาดอะไร วันไหน)
        const [ay, am1] = String(State.activePlanYM || '').split('_').map(Number);
        const y = ay || new Date().getFullYear(), m = am1 ? am1 - 1 : new Date().getMonth();
        const dim = new Date(y, m + 1, 0).getDate();
        const cfg = CalendarCtrl._resolveActiveCfg(y, m);
        const datesOf = (label) => {
            let a = CalendarCtrl.getDatesFromDayInMonth(label, y, m);
            if (!a.length) { a = []; for (let d = 1; d <= dim; d++) if (CalendarCtrl.getDayLabelForCfg(d, cfg, stores, y, m) === label) a.push(d); }
            return a;
        };
        const MON = new Date(y, m, 1).toLocaleDateString('th-TH', { month: 'short' });
        const WD = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
        const num = (l) => parseInt(String(l).replace(/\D/g, ''), 10) || 0;
        const info = days.map(l => {
            const dts = datesOf(l);
            return { l, dts, first: dts.length ? Math.min(...dts) : 99, mk: getDayMarketList(l)[0] || '', n: stores.filter(s => (s.days || []).includes(l)).length };
        }).sort((a, b) => a.first - b.first || num(a.l) - num(b.l));
        const fromDts = datesOf(fromDay);
        const fromTxt = fromDts.length ? `${fromDts.join(', ')} ${MON} (${fromDay})` : fromDay;
        // เก็บไว้ให้ submit แนบชื่อตลาด + วันที่ไปกับคำขอ (การ์ดคำขอฝั่งแอดมินแสดง)
        MoveRequest._pick = { from: { mk: getDayMarketList(fromDay)[0] || '', dates: fromDts.join(',') } };
        // ข้อมูลทุก Day ของสาย (รวม Day อื่นของร้านนี้เอง) — ใช้ทั้งขั้นเลือกวันแรก และขั้นถาม "ตลาดอื่นของร้านเดียวกัน"
        const allInfo = Array.from(new Set(stores.flatMap(s => s.days || []))).filter(Boolean).map(l => {
            const dts = datesOf(l);
            return { l, dts, first: dts.length ? Math.min(...dts) : 99, mk: getDayMarketList(l)[0] || '', n: stores.filter(s => (s.days || []).includes(l)).length };
        }).sort((a, b) => a.first - b.first || num(a.l) - num(b.l));
        allInfo.forEach(x => { MoveRequest._pick[x.l] = { mk: x.mk, dates: x.dts.join(',') }; });
        MoveRequest._flow = { storeId: String(storeId), store, fromDay, allInfo, y, m, MON, WD, num, moves: [], queue: [] };

        MoveRequest._sheet(`
            <div style="font-size:15px;font-weight:900;color:#111827;margin-bottom:2px;">🔁 ขอย้ายวัน — ${store.name}</div>
            <div style="font-size:12px;color:#6b7280;margin-bottom:14px;">ตอนนี้อยู่ ${fromTxt} · เลือกวันปลายทาง (ต้องรอแอดมินอนุมัติก่อน มีผลจริง)</div>
            <div style="display:flex;flex-direction:column;gap:8px;">
                ${info.map(x => MoveRequest._dayBtn(x, `MoveRequest.choose('${fromDay}','${x.l}')`)).join('')}
            </div>`);
    },

    _sheet: (inner) => {
        let sheet = document.getElementById('move-request-sheet');
        if (!sheet) {
            sheet = document.createElement('div');
            sheet.id = 'move-request-sheet';
            sheet.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;align-items:flex-end;justify-content:center;';
            document.body.appendChild(sheet);
        }
        sheet.innerHTML = `
        <div style="position:absolute;inset:0;background:rgba(0,0,0,0.5);" onclick="MoveRequest.closePicker()"></div>
        <div style="position:relative;background:#fff;border-radius:20px 20px 0 0;width:100%;max-width:480px;max-height:70vh;overflow-y:auto;padding:16px 16px 28px;">
            <div style="display:flex;justify-content:center;padding:0 0 10px;"><div style="width:40px;height:4px;border-radius:2px;background:#e5e7eb;"></div></div>
            ${inner}
        </div>`;
    },

    _dayBtn: (x, onclick, tag) => {
        const { y, m, MON, WD } = MoveRequest._flow;
        const dateMain = x.dts.length ? `${WD[new Date(y, m, x.dts[0]).getDay()]} ${x.dts[0]} ${MON}` : 'ไม่มีวันวิ่งเดือนนี้';
        const more = x.dts.length > 1 ? `<div style="font-size:10px;font-weight:800;color:#6366f1;">+ ${x.dts.slice(1).join(', ')} ${MON}</div>` : '';
        return `<button onclick="${onclick}"
        style="width:100%;padding:10px 14px;border-radius:14px;border:1.5px solid ${tag ? '#a5b4fc' : '#e5e7eb'};background:${tag ? '#eef2ff' : '#f9fafb'};text-align:left;cursor:pointer;display:flex;align-items:center;gap:12px;">
            <div style="width:74px;flex-shrink:0;line-height:1.25;">
                <div style="font-size:13px;font-weight:900;color:#111827;">${dateMain}</div>${more}
                <div style="font-size:10px;font-weight:800;color:#9ca3af;">${x.l}</div>
            </div>
            <div style="flex:1;min-width:0;">
                ${tag ? `<div style="font-size:10px;font-weight:900;color:#4f46e5;">${tag}</div>` : ''}
                <div style="font-size:13px;font-weight:800;color:#1d4ed8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${x.mk || '(ไม่มีชื่อตลาด)'}</div>
                <div style="font-size:11px;color:#6b7280;">${x.n} ร้าน</div>
            </div></button>`;
    },

    // ✅ NEW (2026-10-09): เลือกวันปลายทางแล้ว — ถ้าร้านนี้อยู่ตลาดอื่นด้วย (F2/F4: ร้านเดียวกันคนละชื่อตลาด)
    // ถามเซลทีละตลาดว่าจะย้ายด้วยไหม ก่อนส่งคำขอ · ย้ายด้วย = ส่งคำขอแยกใบต่อตลาด ผูกด้วย groupId
    choose: (fromDay, toDay) => {
        const f = MoveRequest._flow;
        if (!f) return;
        f.moves = [{ fromDay, toDay }];
        f.queue = (f.store.days || []).filter(d => d && d !== fromDay);
        MoveRequest._askOther();
    },

    _askOther: () => {
        const f = MoveRequest._flow;
        if (!f.queue.length) return MoveRequest.submit(f.storeId, f.moves);
        const other = f.queue[0];
        const o = f.allInfo.find(x => x.l === other) || { l: other, dts: [], mk: '' };
        const first = f.moves[0];
        const fromI = f.allInfo.find(x => x.l === first.fromDay), toI = f.allInfo.find(x => x.l === first.toDay);
        const when = (x) => x && x.dts.length ? `${x.dts.join(', ')} ${f.MON}` : '';
        MoveRequest._sheet(`
            <div style="font-size:15px;font-weight:900;color:#111827;margin-bottom:6px;">🔗 ร้านนี้มีรอบเยี่ยมวันอื่นด้วย</div>
            <div style="font-size:12px;color:#374151;margin-bottom:10px;line-height:1.5;">
                กำลังขอย้าย <b>${f.store.name}</b><br>
                จาก <b>${(fromI && fromI.mk) || first.fromDay}</b> ${when(fromI)} → <b>${(toI && toI.mk) || first.toDay}</b> ${when(toI)}
            </div>
            <div style="padding:10px 12px;border-radius:14px;background:#fff7ed;border:1.5px solid #fed7aa;margin-bottom:12px;">
                <div style="font-size:11px;font-weight:800;color:#9a3412;">ร้านเดียวกันยังอยู่ที่</div>
                <div style="font-size:13px;font-weight:900;color:#111827;">${o.mk || '(ไม่มีชื่อตลาด)'}</div>
                <div style="font-size:11px;color:#6b7280;">${when(o) ? when(o) + ' · ' : ''}${other}</div>
            </div>
            <div style="font-size:13px;font-weight:900;color:#111827;margin-bottom:8px;">ต้องการย้ายรอบนี้ด้วยไหม?</div>
            <div style="display:flex;gap:8px;">
                <button onclick="MoveRequest._skipOther()" style="flex:1;padding:11px;border-radius:12px;border:1.5px solid #e5e7eb;background:#fff;font-weight:800;font-size:13px;color:#374151;cursor:pointer;">ไม่ย้าย คงไว้ที่เดิม</button>
                <button onclick="MoveRequest._pickOther()" style="flex:1;padding:11px;border-radius:12px;border:none;background:#4f46e5;font-weight:800;font-size:13px;color:#fff;cursor:pointer;">ย้ายด้วย → เลือกวัน</button>
            </div>`);
    },

    _skipOther: () => { MoveRequest._flow.queue.shift(); MoveRequest._askOther(); },

    _pickOther: () => {
        const f = MoveRequest._flow;
        const other = f.queue[0];
        // ห้ามเลือก Day ที่ร้านอยู่อยู่แล้ว หรือที่เลือกเป็นปลายทางไปแล้ว (กันรอบหายตอนแอดมินอนุมัติทีละใบ)
        const taken = new Set([...(f.store.days || []), ...f.moves.map(x => x.toDay)]);
        const list = f.allInfo.filter(x => !taken.has(x.l));
        if (!list.length) { showSalesToast('⚠️ ไม่มีวันว่างให้ย้ายตลาดนี้', true); return MoveRequest._skipOther(); }
        // แนะนำ: ห่างจากวันเดิมเท่ากับที่ย้ายตลาดแรก (คงระยะห่างระหว่าง 2 รอบของร้านไว้)
        const maxN = Math.max(...f.allInfo.map(x => f.num(x.l)));
        const shift = f.num(f.moves[0].toDay) - f.num(f.moves[0].fromDay);
        let sN = (f.num(other) + shift - 1) % maxN; if (sN < 0) sN += maxN; sN += 1;
        const sug = list.find(x => f.num(x.l) === sN);
        const rest = list.filter(x => x !== sug);
        MoveRequest._sheet(`
            <div style="font-size:15px;font-weight:900;color:#111827;margin-bottom:2px;">🔁 ย้ายอีกตลาด — ${f.store.name}</div>
            <div style="font-size:12px;color:#6b7280;margin-bottom:14px;">จาก ${(f.allInfo.find(x => x.l === other) || {}).mk || other} (${other}) · เลือกวันปลายทาง</div>
            <div style="display:flex;flex-direction:column;gap:8px;">
                ${sug ? MoveRequest._dayBtn(sug, `MoveRequest._addOther('${sug.l}')`, '⭐ แนะนำ — ห่างจากรอบแรกเท่าเดิม') : ''}
                ${rest.map(x => MoveRequest._dayBtn(x, `MoveRequest._addOther('${x.l}')`)).join('')}
            </div>
            <button onclick="MoveRequest._askOther()" style="margin-top:12px;width:100%;padding:10px;border-radius:12px;border:1.5px solid #e5e7eb;background:#fff;font-weight:800;font-size:12px;color:#6b7280;cursor:pointer;">← กลับ</button>`);
    },

    _addOther: (toDay) => {
        const f = MoveRequest._flow;
        f.moves.push({ fromDay: f.queue.shift(), toDay });
        MoveRequest._askOther();
    },

    closePicker: () => { document.getElementById('move-request-sheet')?.remove(); },

    // moves: [{fromDay,toDay}, ...] — ใบแรกคือตลาดที่เซลกดขอ ใบถัดไปคือตลาดอื่นของร้านเดียวกันที่ตอบ "ย้ายด้วย"
    // (เรียกแบบเดิม submit(storeId, fromDay, toDay) ก็ยังได้)
    submit: async (storeId, moves, toDayArg) => {
        if (!Array.isArray(moves)) moves = [{ fromDay: moves, toDay: toDayArg }];
        MoveRequest.closePicker();
        // 🔒 กันไว้อีกชั้น เผื่อ pendingSet ยังไม่ทันอัปเดตตอนกดปุ่มก่อนหน้า
        if (MoveRequest._pendingSet.has(String(storeId))) {
            return showSalesToast('⏳ ร้านนี้มีคำขอย้ายวันค้างอยู่แล้ว', true);
        }
        const route  = RouteConfirm._activeRoute() || State.myRoute;
        const ym     = State.activePlanYM;
        const stores = (App.isSupervisor() && SupervisorUI._selectedRoute) ? (State.allRoutes[route] || []) : State.allStores;
        const store  = stores.find(s => String(s.id) === String(storeId));
        const session = Auth.getSession();
        const name    = session?.displayName || session?.username || route;
        try {
            const pk = MoveRequest._pick || {};
            const col = MoveRequest._col(MoveRequest._centerDocId());
            const groupId = moves.length > 1 ? col.doc().id : null;
            const batch = db.batch();
            const refs = moves.map(({ fromDay, toDay }) => {
                const ref = col.doc();
                batch.set(ref, {
                    ym, route, storeId, storeCode: store?.code || store?.id || '', storeName: store?.name || String(storeId),
                    fromDay, toDay,
                    // ✅ NEW (2026-10-09): ชื่อตลาด + วันที่ (เลขวันในเดือน คั่น ,) ให้การ์ดคำขอฝั่งแอดมินอ่านง่าย
                    fromMarket: pk[fromDay]?.mk || (fromDay === moves[0].fromDay ? pk.from?.mk : '') || '',
                    fromDates: pk[fromDay]?.dates || (fromDay === moves[0].fromDay ? pk.from?.dates : '') || '',
                    toMarket: pk[toDay]?.mk || '', toDates: pk[toDay]?.dates || '',
                    // ✅ NEW (2026-10-09): ร้านเดียวกันย้ายหลายตลาดพร้อมกัน — การ์ดแอดมินแสดงว่าเป็นชุดเดียวกัน
                    ...(groupId ? { groupId, groupSize: moves.length } : {}),
                    requestedBy: name, requestedAt: firebase.firestore.FieldValue.serverTimestamp(),
                    status: 'pending',
                });
                return ref;
            });
            await batch.commit();
            MoveRequest._pendingSet.add(String(storeId)); // ✅ อัปเดต local ทันที ไม่ต้องรอ query ใหม่
            if (typeof Processor !== 'undefined' && State.isLoaded) Processor.routeList();
            showSalesToast(`📨 ส่งคำขอย้าย "${store?.name || storeId}" ${moves.map(x => '→ ' + x.toDay).join(', ')} แล้ว รออนุมัติจากแอดมิน`);
            if (typeof NotifCtrl !== 'undefined') NotifCtrl.refresh();
            if (typeof writeAuditLog === 'function') moves.forEach(({ fromDay, toDay }, i) => {
                writeAuditLog('move_request_create', { route, ym, storeId: String(storeId), storeName: store?.name || '', fromDay, toDay, reqId: refs[i].id });
            });
        } catch(e) {
            showSalesToast('❌ ส่งคำขอไม่สำเร็จ: ' + e.message, true);
        }
    },

    // ✅ NEW (2026-08-31): ยกเลิกคำขอของตัวเองที่ยังเป็น "pending" อยู่ (ยังไม่ผ่านแอดมิน)
    cancel: async (reqId, storeId) => {
        try {
            await MoveRequest._col(MoveRequest._centerDocId()).doc(reqId).delete();
            MoveRequest._pendingSet.delete(String(storeId));
            if (typeof Processor !== 'undefined' && State.isLoaded) Processor.routeList();
            showSalesToast('🗑️ ยกเลิกคำขอย้ายวันแล้ว');
            if (typeof NotifCtrl !== 'undefined') { NotifCtrl.openPanel(); NotifCtrl.refresh(); }
            if (typeof writeAuditLog === 'function') writeAuditLog('move_request_cancel', { reqId, storeId: String(storeId) });
        } catch(e) {
            showSalesToast('❌ ยกเลิกไม่สำเร็จ: ' + e.message, true);
        }
    },

    // นับคำขอของสายตัวเองที่ status เปลี่ยนแล้ว (approved/rejected) แต่ยังไม่เคยเปิดดู
    checkUpdates: async () => {
        const route = RouteConfirm._activeRoute() || State.myRoute;
        if (!route) return 0;
        try {
            const snap = await MoveRequest._col(MoveRequest._centerDocId())
                .where('route', '==', route).orderBy('requestedAt', 'desc').limit(15).get();
            const seenKey = `moveReq_seen_${route}`;
            const seen = new Set(JSON.parse(localStorage.getItem(seenKey) || '[]'));
            return snap.docs.filter(d => d.data().status !== 'pending' && !seen.has(d.id)).length;
        } catch(e) { console.warn('MoveRequest.checkUpdates:', e); return 0; }
    },

    // ✅ NEW (2026-08-31): ฟัง moveRequests ของสายปัจจุบันแบบ realtime
    // ให้ badge/pendingSet อัปเดตทันทีที่แอดมิน approve/reject โดยไม่ต้องสลับหน้าจอ
    startLiveListener: () => {
        if (MoveRequest._unsubLive) { MoveRequest._unsubLive(); MoveRequest._unsubLive = null; }
        const route = RouteConfirm._activeRoute() || State.myRoute;
        if (!route) return;
        try {
            MoveRequest._unsubLive = MoveRequest._col(MoveRequest._centerDocId())
                .where('route', '==', route)
                .onSnapshot(snap => {
                    MoveRequest._pendingSet = new Set(
                        snap.docs.filter(d => d.data().status === 'pending').map(d => String(d.data().storeId))
                    );
                    if (typeof Processor !== 'undefined' && State.isLoaded) Processor.routeList();
                    if (typeof NotifCtrl !== 'undefined') NotifCtrl.refresh();
                    // ✅ คำขอจัดลำดับตลาด — ปฏิทินโหมดรออนุมัติ / โหลดแผนใหม่เมื่ออนุมัติแล้ว (ดู ReorderReq._ingest)
                    if (typeof ReorderReq !== 'undefined') ReorderReq._ingest(route, snap.docs);
                }, e => console.warn('MoveRequest live listener:', e));
        } catch(e) { console.warn('MoveRequest.startLiveListener:', e); }
    },
};

// ═════════════════════════════════════════════════════════════════════════
// ✅ NEW (2026-10-08): ReorderReq — เซล / ซุป / ASM "ขอจัดลำดับตลาด" ของเดือนถัดไป
// ลากตลาดไปช่อง Day อื่นได้อิสระ (ลาก D5 ไปช่อง 2 → D2..D4 เลื่อนลงเอง) หรือ "ล้างทั้งหมด" แล้ววางเองทีละช่อง
// ตั้งแต่ D1 · ส่งเป็นคำขอใน moveRequests (type 'reorder') → แอดมินอนุมัติในเมนู "คำขอย้ายวัน" ซึ่งสั่ง RPN
// ทำให้ (RPNBridge.applyReorder ใน rpn/rpn-online.js) — แผน วันที่ในแอปนี้ และไฟล์ DMS จึงตรงกันเสมอ
// โหมดของสาย (ตามที่ตกลงกันไว้):
//   half      — มีร้าน F2 และทุกคู่ห่างครึ่งรอบพอดี (รอบ 24 → D3+D15) → จัดได้ครึ่งแรก ครึ่งหลังเลื่อนตาม
//   free      — ไม่มีร้านอยู่หลายช่อง (รวมรอบ 12 วันที่ F2 เป็นของตลาด วิ่งซ้ำ +14 วันเอง) → จัดได้ทุกช่อง
//   irregular — มีร้านหลายช่องแต่ไม่ห่างครึ่งรอบ (เช่น 402C01 รอบ 23) → จัดได้ทุกช่อง แต่เตือนคู่ที่ระยะห่างเปลี่ยน
// คำขอต้องผ่าน firestore.rules เดิม (ฟิลด์ storeId/storeName/fromDay/toDay) จึงใส่ค่าที่อ่านรู้เรื่องไว้แทน
// ═════════════════════════════════════════════════════════════════════════
const ReorderReq = {
    S: null,
    _num: (d) => parseInt(String(d || '').replace(/\D/g, ''), 10) || 0,
    _esc: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    _ym: () => `${CalendarCtrl._year}_${String(CalendarCtrl._month + 1).padStart(2, '0')}`,
    _nowYM: () => { const d = new Date(); return `${d.getFullYear()}_${String(d.getMonth() + 1).padStart(2, '0')}`; },
    _route: () => App.isSupervisor() ? (SupervisorUI._selectedRoute || '') : State.myRoute,
    _col: () => MoveRequest._col(MoveRequest._centerDocId()),
    _monthLabel: (ym) => { const [y, m] = ym.split('_').map(Number); return new Date(y, m - 1, 1).toLocaleDateString('th-TH', { year: 'numeric', month: 'long' }); },

    /** ร้านของสายในเดือนนั้น (หลัง RpnCompat.clean — ไม่มีร้านออกจากแผน) · null = ยังโหลดเดือนนั้นไม่เสร็จ */
    _stores: (ym, route) => {
        const plan = State.planCache[ym];
        if (!plan?._ok) return null;
        return App.isSupervisor() ? RpnCompat.storesOfRoute(plan, route, plan.stores || []) : (plan.stores || []);
    },

    /** ความยาวรอบ + โหมด + ร้านที่ Day ผิดรูป */
    _analyze: (stores, cfg) => {
        const num = ReorderReq._num;
        const isCycle = cfg && (cfg.mode === 'cycle' || cfg._baseMode === 'cycle');
        const maxDay = Math.max(0, ...stores.flatMap(s => (s.days || []).map(num)));
        const N = isCycle ? (parseInt(cfg.cycleDays, 10) || 24) : Math.min(31, Math.max(maxDay, 1));
        const bad = [];
        stores.forEach(s => (s.days || []).forEach(d => { if (!/^Day \d+$/.test(d)) bad.push(`${s.name || s.id} (${d})`); }));
        const inSlots = (s) => (s.days || []).filter(d => num(d) >= 1 && num(d) <= N);
        const multi = stores.filter(s => inSlots(s).length >= 2);
        const halfK = N / 2;
        const half = N % 2 === 0 && multi.length > 0 && multi.every(s => {
            const ds = inSlots(s).map(num).sort((a, b) => a - b);
            return ds.length === 2 && ds[1] - ds[0] === halfK;
        });
        const mode = half ? 'half' : (multi.length ? 'irregular' : 'free');
        return { N, M: half ? halfK : N, halfK, mode, multi, bad };
    },

    /** ชื่อตลาดของช่อง Day ในเดือนนั้น — ชื่อจาก RPN ก่อน แล้วชื่อที่ร้านเก็บไว้ แล้วค่อย generate */
    _market: (label) => {
        const S = ReorderReq.S;
        const rm = RpnCompat.marketOf(S.rpn, label);
        if (rm) return trimMarketName(rm);
        const cnt = {};
        S.stores.forEach(s => { if (s.days?.[0] === label && s.marketName) { const k = trimMarketName(s.marketName); cnt[k] = (cnt[k] || 0) + 1; } });
        const top = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0];
        if (top) return top[0];
        const gen = generateDayMarketName(S.stores, label);
        return gen ? trimMarketName(gen) : '';
    },
    _count: (label) => ReorderReq.S.stores.filter(s => (s.days || []).includes(label)).length,
    _dates: (label) => {
        const S = ReorderReq.S;
        let a = CalendarCtrl.getDatesFromDayInMonth(label, S.y, S.m);
        if (!a.length) { const d = CalendarCtrl.getDateFromDay(label); a = d ? [d] : []; }
        return a;
    },

    // ── คำขอที่รออนุมัติ → ปฏิทินแสดงตามที่ขอ (โหมดรออนุมัติ สีส้ม) ─────────────────────────────
    // ✅ NEW (2026-10-08): เดิมส่งคำขอแล้วปฏิทินยังเป็นแผนเดิมจนแอดมินอนุมัติ เซลไม่เห็นว่าแก้อะไรไป
    // _pending[route][ym] = คำขอ type 'reorder' ที่ status 'pending' · อัปเดตจาก (1) MoveRequest.startLiveListener
    // (สายของเซลเอง แบบ realtime) (2) loadPending ตอนเปิดปฏิทิน/เลือกสาย (ซุป/ASM) (3) ตอนส่ง/ยกเลิกเอง
    // พอคำขอถูกอนุมัติ แผนจริงของเดือนนั้นเปลี่ยนแล้ว → ล้าง planCache ของเดือนนั้นให้โหลดใหม่
    _pending: {},
    _loadedRoute: {},
    _showReq: true,
    _ingest: (route, docs) => {
        const prev = ReorderReq._pending[route] || {};
        const now = {};
        docs.forEach(d => {
            const r = { id: d.id, ...(typeof d.data === 'function' ? d.data() : d) };
            if (r.type !== 'reorder') return;
            if (r.status === 'pending') now[r.ym] = r;
            else if (r.status === 'approved' && prev[r.ym] && prev[r.ym].id === r.id) {
                delete State.planCache[r.ym];                         // แผนจริงเปลี่ยนแล้ว — โหลดใหม่
                if (State.activePlanYM === r.ym) App.switchToPlan?.(r.ym);
            }
        });
        ReorderReq._pending[route] = now;
        ReorderReq._loadedRoute[route] = true;
        const popup = document.getElementById('calendar-popup');
        if (popup && popup.style.display !== 'none') { CalendarCtrl.render(); CalendarCtrl._bgLoadMonth?.(); }
    },
    loadPending: async (route, force) => {
        if (!route || (!force && ReorderReq._loadedRoute[route])) return;
        ReorderReq._loadedRoute[route] = true;
        try {
            const snap = await ReorderReq._col().where('route', '==', route).get();
            ReorderReq._ingest(route, snap.docs);
        } catch (e) { console.warn('ReorderReq.loadPending:', e); ReorderReq._loadedRoute[route] = false; }
    },
    pendingFor: (route, ym) => (ReorderReq._pending[route] || {})[ym] || null,
    /** { req, inv: {'Day ใหม่': 'Day เดิม'} } ถ้าปฏิทินเดือนนี้ต้องแสดงตามคำขอ · null = แสดงแผนจริง */
    previewFor: (ym) => {
        const req = ReorderReq.pendingFor(ReorderReq._route(), ym);
        if (!req || !req.map || !ReorderReq._showReq) return null;
        const inv = {};
        Object.entries(req.map).forEach(([o, n]) => { inv[n] = o; });
        return { req, inv };
    },
    togglePreview: () => { ReorderReq._showReq = !ReorderReq._showReq; CalendarCtrl.render(); },

    renderBar: () => {
        const el = document.getElementById('calendar-reorder-bar');
        if (!el) return;
        const ym = ReorderReq._ym();
        if (!State.planList.includes(ym)) { el.innerHTML = ''; return; }
        const route = ReorderReq._route();
        if (route && !ReorderReq._loadedRoute[route]) ReorderReq.loadPending(route);
        const pend = route ? ReorderReq.pendingFor(route, ym) : null;
        if (pend && ym > ReorderReq._nowYM()) {
            const n = (pend.summary || []).length;
            const show = ReorderReq._showReq;
            const sb = 'padding:6px 10px;border-radius:9px;font-size:11.5px;font-weight:800;cursor:pointer;';
            el.innerHTML = `<div style="padding:9px 11px;border-radius:12px;background:#fff7ed;border:1.5px solid #f59e0b;">
                <div style="font-size:12.5px;font-weight:900;color:#9a3412;">⏳ ขอจัดลำดับตลาดแล้ว ${n} ตลาด — รอแอดมินอนุมัติ</div>
                <div style="font-size:11px;color:#b45309;margin-top:2px;">${show ? 'ปฏิทินนี้แสดง<b>ตามที่ขอ</b> (ช่องสีส้ม = ตลาดที่ย้าย) · ยังไม่ใช่แผนจริง' : 'ตอนนี้แสดง<b>แผนเดิม</b> (แผนจริงที่ใช้อยู่)'}</div>
                <div style="display:flex;gap:6px;margin-top:7px;flex-wrap:wrap;">
                    <button onclick="ReorderReq.togglePreview()" style="${sb}border:1px solid #fdba74;background:#fff;color:#9a3412;">${show ? '👁 ดูแผนเดิม' : '⇅ ดูตามที่ขอ'}</button>
                    <button onclick="ReorderReq.open()" style="${sb}border:none;background:#f59e0b;color:#fff;">✏️ แก้คำขอ</button>
                    <button onclick="ReorderReq.cancelFromBar()" style="${sb}border:1px solid #fecaca;background:#fef2f2;color:#dc2626;">ยกเลิกคำขอ</button>
                </div></div>`;
            return;
        }
        const btn = (txt, on) => `<button ${on ? 'onclick="ReorderReq.open()"' : 'disabled'}
            style="width:100%;padding:9px 12px;border-radius:12px;border:1.5px solid ${on ? '#c7d2fe' : '#e5e7eb'};background:${on ? '#eef2ff' : '#f9fafb'};
                   color:${on ? '#3730a3' : '#9ca3af'};font-size:12.5px;font-weight:800;cursor:${on ? 'pointer' : 'default'};">${txt}</button>`;
        if (ym <= ReorderReq._nowYM()) { el.innerHTML = btn('⇅ จัดลำดับตลาดได้ตั้งแต่เดือนหน้า — เลื่อนไปเดือนถัดไป ›', false); return; }
        if (!ReorderReq._route()) { el.innerHTML = btn('⇅ เลือกสายก่อน แล้วค่อยขอจัดลำดับตลาด', false); return; }
        el.innerHTML = btn(`⇅ ขอจัดลำดับตลาด · ${ReorderReq._monthLabel(ym)}`, true);
    },

    open: async () => {
        const ym = ReorderReq._ym(), route = ReorderReq._route();
        if (ym <= ReorderReq._nowYM()) return showSalesToast('⚠️ เดือนปัจจุบันแก้ลำดับตลาดไม่ได้', true);
        if (!route) return showSalesToast('⚠️ เลือกสายก่อน', true);
        let stores = ReorderReq._stores(ym, route);
        if (!stores) {
            showSalesToast('⏳ กำลังโหลดแผนเดือนนี้...');
            await (App.isSupervisor() ? App.loadPlanDataForSup : App.loadPlanData)(ym);
            stores = ReorderReq._stores(ym, route);
        }
        if (!stores || !stores.length) return showSalesToast('⚠️ ไม่พบร้านของสายนี้ในแผนเดือนนี้', true);
        const y = CalendarCtrl._year, m = CalendarCtrl._month;
        const cfg = CalendarCtrl._resolveActiveCfg(y, m);
        const a = ReorderReq._analyze(stores, cfg);
        const base = Array.from({ length: a.M }, (_, i) => 'Day ' + (i + 1));
        const cached = ReorderReq.pendingFor(route, ym);
        ReorderReq.S = {
            ym, route, y, m, stores, rpn: RpnCompat.active(y, m), basisSig: RpnCompat.sig(stores),
            ...a, base, order: base.slice(), pending: cached, drag: -1,
        };
        // ✅ FIX (2026-10-09): เรียงช่องตาม "วันที่จริง" ในเดือน ไม่ใช่เลข Day — รอบที่ไม่ได้เริ่ม D1 ต้นเดือน
        // (เช่น 402C02 พ.ย.: 2 พ.ย. = D16, 20 พ.ย. = D9) เรียงตามเลข Day แล้ววันที่กระโดดไปมา เซลงง
        // ช่องที่ไม่มีวันวิ่งในเดือนนี้ไปท้ายสุด · ลากแล้วตลาดอื่น "เลื่อนตามลำดับวันที่"
        const firstDate = (l) => { const d = ReorderReq._dates(l); return d.length ? Math.min(...d) : 99; };
        base.sort((p, q) => firstDate(p) - firstDate(q) || ReorderReq._num(p) - ReorderReq._num(q));
        // มีคำขอค้างอยู่ → เริ่มจากลำดับที่ขอไว้ (แก้คำขอ) — สร้างจาก map (เดิม→ใหม่) ไม่ผูกกับลำดับแถว
        const startFrom = (p) => {
            if (!p || !p.map) return base.slice();
            const inv = {};
            Object.entries(p.map).forEach(([o, n]) => { inv[n] = o; });
            const order = base.map(l => inv[l] || l);
            return (new Set(order).size === order.length && order.every(l => base.includes(l))) ? order : base.slice();
        };
        ReorderReq.S.order = startFrom(cached);
        ReorderReq._render();
        await ReorderReq.loadPending(route, true);
        const p = ReorderReq.pendingFor(route, ym);
        const S = ReorderReq.S;
        if (S && S.ym === ym && (p?.id !== S.pending?.id)) {
            const untouched = S.order.join() === startFrom(S.pending).join();
            S.pending = p;
            if (untouched) S.order = startFrom(p);
            ReorderReq._render();
        }
    },

    cancelFromBar: async () => {
        const route = ReorderReq._route(), ym = ReorderReq._ym();
        const p = ReorderReq.pendingFor(route, ym);
        if (!p) return;
        if (!confirm('ยกเลิกคำขอจัดลำดับตลาดเดือนนี้? ปฏิทินจะกลับเป็นแผนเดิม')) return;
        try {
            await ReorderReq._col().doc(p.id).delete();
            delete (ReorderReq._pending[route] || {})[ym];
            CalendarCtrl.render();
            showSalesToast('🗑️ ยกเลิกคำขอจัดลำดับแล้ว');
            if (typeof writeAuditLog === 'function') writeAuditLog('reorder_request_cancel', { route, ym, reqId: p.id });
            if (typeof NotifCtrl !== 'undefined') NotifCtrl.refresh();
        } catch (e) { showSalesToast('❌ ยกเลิกไม่สำเร็จ: ' + e.message, true); }
    },

    close: () => {
        try { ReorderReq._sortable?.destroy(); } catch (e) {}
        ReorderReq._sortable = null;
        document.getElementById('reorder-req-sheet')?.remove();
        ReorderReq.S = null;
    },

    /** old → new ทั้งหมด (รวมครึ่งหลังของโหมด half) */
    _map: () => {
        const S = ReorderReq.S, map = {};
        S.order.forEach((old, i) => {
            if (!old || old === S.base[i]) return;
            map[old] = S.base[i];
            if (S.mode === 'half') map['Day ' + (ReorderReq._num(old) + S.halfK)] = 'Day ' + (ReorderReq._num(S.base[i]) + S.halfK);
        });
        return map;
    },
    _warnings: (map) => {
        const S = ReorderReq.S, num = ReorderReq._num, out = [];
        if (S.mode === 'irregular') {
            const hit = [];
            S.multi.forEach(s => {
                const old = (s.days || []).filter(d => num(d) <= S.N);
                const nw = old.map(d => map[d] || d);
                const g0 = old.map(num).sort((a, b) => a - b), g1 = nw.map(num).sort((a, b) => a - b);
                if (g0[1] - g0[0] !== g1[1] - g1[0]) hit.push(`${s.name || s.id}: ${g0.map(n => 'D' + n).join('+')} → ${g1.map(n => 'D' + n).join('+')}`);
            });
            if (hit.length) out.push(`ร้านที่อยู่ 2 ช่อง ${hit.length} ร้าน ระยะห่างจะเปลี่ยน เช่น ${hit.slice(0, 3).join(' · ')}`);
        }
        return out;
    },

    _render: () => {
        const S = ReorderReq.S;
        if (!S) return;
        const e = ReorderReq._esc, num = ReorderReq._num;
        let sheet = document.getElementById('reorder-req-sheet');
        if (!sheet) {
            sheet = document.createElement('div');
            sheet.id = 'reorder-req-sheet';
            sheet.style.cssText = 'position:fixed;inset:0;z-index:100000;display:flex;align-items:flex-end;justify-content:center;';
            document.body.appendChild(sheet);
        }
        if (S.bad.length) {
            sheet.innerHTML = `<div style="position:absolute;inset:0;background:rgba(0,0,0,0.5);" onclick="ReorderReq.close()"></div>
            <div style="position:relative;background:#fff;border-radius:20px 20px 0 0;width:100%;max-width:520px;padding:18px 16px 28px;">
                <div style="font-size:15px;font-weight:900;color:#111827;">⇅ จัดลำดับตลาด · ${e(S.route)}</div>
                <div style="margin-top:10px;padding:12px;border-radius:12px;background:#fef2f2;border:1px solid #fecaca;font-size:12.5px;color:#991b1b;line-height:1.6;">
                    แผนสายนี้มีร้านที่ช่อง Day ผิดรูป ${S.bad.length} รายการ เช่น ${e(S.bad.slice(0, 3).join(', '))}<br>ต้องให้แอดมินแก้ในหน้าวางแผนก่อน ถึงจะขอจัดลำดับได้</div>
                <button onclick="ReorderReq.close()" style="margin-top:14px;width:100%;padding:11px;border-radius:12px;border:none;background:#f3f4f6;font-weight:800;">ปิด</button>
            </div>`;
            return;
        }
        const map = ReorderReq._map();
        const changed = S.order.map((old, i) => (old && old !== S.base[i]) ? i : -1).filter(i => i >= 0);
        const empties = S.order.filter(o => !o).length;
        const pool = S.base.filter(l => !S.order.includes(l));
        const firstEmpty = S.order.indexOf(null);
        const warnings = ReorderReq._warnings(map);
        const modeTxt = S.mode === 'half'
            ? `สายนี้มีร้าน F2 (คู่ห่าง ${S.halfK} วัน) — จัดได้ D1–D${S.M} แล้ว D${S.M + 1}–D${S.N} เลื่อนตามให้เอง`
            : S.mode === 'irregular' ? `จัดได้ทุกช่อง D1–D${S.N} · มีร้านอยู่ 2 ช่องที่ไม่ห่างครึ่งรอบ ระบบจะแสดงคู่ที่ระยะห่างเปลี่ยน`
            : `จัดได้ทุกช่อง D1–D${S.N}`;

        // ช่องเรียงตามวันที่ (ดู open) — แต่ละแถว = วันที่จริง (ตัวหลัก) + เลข Day ของช่องนั้น (ตัวเล็ก)
        const MON = new Date(S.y, S.m, 1).toLocaleDateString('th-TH', { month: 'short' });
        const WD = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
        const dateBox = (pos, active) => {
            const dts = ReorderReq._dates(pos);
            const main = dts.length ? `${WD[new Date(S.y, S.m, dts[0]).getDay()]} ${dts[0]} ${MON}` : 'ไม่มีวันวิ่ง';
            const more = dts.length > 1 ? `<div style="font-size:9.5px;font-weight:800;color:#6366f1;">+ ${dts.slice(1).join(', ')} ${MON}</div>` : '';
            return `<div style="width:66px;flex-shrink:0;text-align:left;line-height:1.25;">
                <div style="font-size:12.5px;font-weight:900;color:${active ? '#111827' : '#9ca3af'};">${main}</div>${more}
                <div style="font-size:9.5px;font-weight:800;color:#9ca3af;">ช่อง D${num(pos)}</div></div>`;
        };
        const rows = S.order.map((old, i) => {
            const pos = S.base[i];
            if (!old) {
                return `<div class="rr-row" data-i="${i}" style="display:flex;align-items:center;gap:8px;padding:9px 10px;margin-bottom:5px;border-radius:12px;
                        border:1.5px dashed ${i === firstEmpty ? '#6366f1' : '#d1d5db'};background:${i === firstEmpty ? '#eef2ff' : '#fafafa'};">
                    ${dateBox(pos, i === firstEmpty)}
                    <span style="flex:1;font-size:11.5px;color:${i === firstEmpty ? '#4338ca' : '#9ca3af'};font-weight:700;">${i === firstEmpty ? '← แตะตลาดด้านล่างเพื่อวางวันนี้' : 'ว่าง'}</span></div>`;
            }
            const moved = old !== pos;
            const mk = ReorderReq._market(old);
            return `<div class="rr-row" data-i="${i}" style="display:flex;align-items:center;gap:8px;padding:9px 10px;margin-bottom:5px;border-radius:12px;
                    border:1.5px solid ${moved ? '#fcd34d' : '#e5e7eb'};background:${moved ? '#fffbeb' : '#fff'};">
                <span class="rr-handle" style="color:#9ca3af;font-size:15px;cursor:grab;touch-action:none;padding:0 2px;">⣿</span>
                ${dateBox(pos, true)}
                <div style="flex:1;min-width:0;">
                    <div style="font-size:12.5px;font-weight:800;color:#111827;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${e(mk || '(ไม่มีชื่อตลาด)')}</div>
                    <div style="font-size:10.5px;color:#6b7280;">${ReorderReq._count(old)} ร้าน${moved ? ` · <b style="color:#b45309;">มาจาก D${num(old)}</b>` : ''}</div>
                </div>
                <div style="display:flex;flex-direction:column;gap:2px;">
                    <button onclick="ReorderReq.move(${i},-1)" style="border:none;background:#f3f4f6;border-radius:6px;font-size:10px;padding:2px 7px;">▲</button>
                    <button onclick="ReorderReq.move(${i},1)" style="border:none;background:#f3f4f6;border-radius:6px;font-size:10px;padding:2px 7px;">▼</button>
                </div>
                <button onclick="ReorderReq.unplace(${i})" title="เอาออกไปกองรอวาง" style="border:none;background:none;color:#9ca3af;font-size:15px;padding:0 2px;">✕</button>
            </div>`;
        }).join('');

        const poolHtml = pool.length ? `
            <div style="margin:10px 0 4px;font-size:12px;font-weight:900;color:#4338ca;">ตลาดที่ยังไม่ได้วาง ${pool.length} ตลาด — แตะเพื่อวางวันถัดไป (${(() => { const d = ReorderReq._dates(S.base[firstEmpty]); return d.length ? d[0] + ' ' + MON : 'D' + num(S.base[firstEmpty]); })()})</div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;">
                ${pool.map(l => `<button onclick="ReorderReq.place('${l}')"
                    style="padding:6px 10px;border-radius:10px;border:1.5px solid #c7d2fe;background:#eef2ff;font-size:11.5px;font-weight:800;color:#3730a3;text-align:left;">
                    D${num(l)} · ${e(ReorderReq._market(l) || '(ไม่มีชื่อ)')} <span style="font-weight:600;color:#6366f1;">${ReorderReq._count(l)}</span></button>`).join('')}
            </div>` : '';

        const pendingHtml = S.pending ? `
            <div style="margin-bottom:10px;padding:10px 12px;border-radius:12px;background:#fffbeb;border:1px solid #fde68a;font-size:12px;color:#92400e;">
                ⏳ มีคำขอจัดลำดับของเดือนนี้รออนุมัติอยู่ (${(S.pending.summary || []).length} ตลาด) — ส่งใหม่จะแทนคำขอเดิม
                <button onclick="ReorderReq.cancelPending()" style="margin-left:6px;font-size:11px;font-weight:800;padding:2px 9px;border-radius:7px;border:1px solid #fecaca;background:#fef2f2;color:#dc2626;">ยกเลิกคำขอเดิม</button>
            </div>` : '';

        const canSend = !empties && changed.length > 0;
        sheet.innerHTML = `
        <div style="position:absolute;inset:0;background:rgba(0,0,0,0.5);" onclick="ReorderReq.close()"></div>
        <div style="position:relative;background:#fff;border-radius:20px 20px 0 0;width:100%;max-width:520px;max-height:92dvh;display:flex;flex-direction:column;">
            <div style="padding:14px 16px 8px;flex-shrink:0;">
                <div style="display:flex;justify-content:center;padding:0 0 8px;"><div style="width:40px;height:4px;border-radius:2px;background:#e5e7eb;"></div></div>
                <div style="font-size:15px;font-weight:900;color:#111827;">⇅ ขอจัดลำดับตลาด · ${e(S.route)}</div>
                <div style="font-size:11.5px;color:#6b7280;margin-top:2px;">${e(ReorderReq._monthLabel(S.ym))} · ${e(modeTxt)}</div>
                <div style="font-size:11px;color:#9ca3af;margin-top:2px;">ลาก ⣿ หรือกด ▲▼ เพื่อย้ายตลาด ตลาดอื่นเลื่อนตามเอง · ต้องรอแอดมินอนุมัติก่อนมีผล</div>
                <div style="display:flex;gap:8px;margin-top:10px;">
                    <button onclick="ReorderReq.reset()" style="flex:1;padding:8px;border-radius:10px;border:1px solid #e5e7eb;background:#f9fafb;font-size:12px;font-weight:800;color:#374151;">↺ คืนค่าเดิม</button>
                    <button onclick="ReorderReq.clearAll()" style="flex:1;padding:8px;border-radius:10px;border:1px solid #fecaca;background:#fef2f2;font-size:12px;font-weight:800;color:#b91c1c;">🧹 ล้างทั้งหมด แล้ววางเอง</button>
                </div>
            </div>
            <div style="flex:1;overflow-y:auto;padding:4px 16px 10px;">
                ${pendingHtml}
                <div id="rr-list">${rows}</div>
                ${poolHtml}
                ${warnings.length ? `<div style="margin-top:10px;padding:10px 12px;border-radius:12px;background:#fffbeb;border:1px solid #fde68a;font-size:11.5px;color:#92400e;">${warnings.map(w => '⚠️ ' + e(w)).join('<br>')}</div>` : ''}
            </div>
            <div style="padding:10px 16px 22px;border-top:1px solid #f3f4f6;flex-shrink:0;display:flex;gap:8px;">
                <button onclick="ReorderReq.close()" style="flex:1;padding:12px;border-radius:12px;border:none;background:#f3f4f6;font-size:13px;font-weight:800;color:#374151;">ปิด</button>
                <button onclick="ReorderReq.submit()" ${canSend ? '' : 'disabled'}
                    style="flex:2;padding:12px;border-radius:12px;border:none;background:${canSend ? '#4f46e5' : '#e5e7eb'};color:${canSend ? '#fff' : '#9ca3af'};font-size:13px;font-weight:900;">
                    ${empties ? `วางให้ครบก่อน (เหลือ ${empties} ช่อง)` : changed.length ? `📨 ส่งคำขอ (ย้าย ${changed.length} ตลาด)` : 'ยังไม่ได้ย้ายตลาด'}</button>
            </div>
        </div>`;

        try { ReorderReq._sortable?.destroy(); } catch (err) {}
        ReorderReq._sortable = null;
        const list = document.getElementById('rr-list');
        if (list && typeof Sortable !== 'undefined') {
            ReorderReq._sortable = Sortable.create(list, {
                handle: '.rr-handle', animation: 150, delay: 0,
                onEnd: (ev) => {
                    if (ev.oldIndex === ev.newIndex) return;
                    const it = S.order.splice(ev.oldIndex, 1)[0];
                    S.order.splice(ev.newIndex, 0, it);
                    ReorderReq._render();
                },
            });
        }
    },

    move: (i, dir) => {
        const S = ReorderReq.S, j = i + dir;
        if (!S || j < 0 || j >= S.order.length) return;
        const t = S.order[i]; S.order[i] = S.order[j]; S.order[j] = t;
        ReorderReq._render();
    },
    unplace: (i) => { if (ReorderReq.S) { ReorderReq.S.order[i] = null; ReorderReq._render(); } },
    place: (label) => {
        const S = ReorderReq.S;
        if (!S) return;
        const i = S.order.indexOf(null);
        if (i < 0) return;
        S.order[i] = label;
        ReorderReq._render();
    },
    reset: () => { const S = ReorderReq.S; if (S) { S.order = S.base.slice(); ReorderReq._render(); } },
    clearAll: () => { const S = ReorderReq.S; if (S) { S.order = S.base.map(() => null); ReorderReq._render(); } },

    cancelPending: async () => {
        const S = ReorderReq.S;
        if (!S?.pending) return;
        try {
            await ReorderReq._col().doc(S.pending.id).delete();
            delete (ReorderReq._pending[S.route] || {})[S.ym];
            S.pending = null;
            S.order = S.base.slice();
            ReorderReq._render();
            CalendarCtrl.render();
            showSalesToast('🗑️ ยกเลิกคำขอจัดลำดับเดิมแล้ว');
            if (typeof NotifCtrl !== 'undefined') NotifCtrl.refresh();
        } catch (e) { showSalesToast('❌ ยกเลิกไม่สำเร็จ: ' + e.message, true); }
    },

    submit: async () => {
        const S = ReorderReq.S;
        if (!S || S.order.includes(null)) return;
        const map = ReorderReq._map();
        if (!Object.keys(map).length) return showSalesToast('ยังไม่ได้ย้ายตลาด', true);
        const summary = S.order.map((old, i) => (old && old !== S.base[i])
            ? { from: ReorderReq._num(old), to: ReorderReq._num(S.base[i]), market: ReorderReq._market(old), n: ReorderReq._count(old),
                fromDates: ReorderReq._dates(old).join(','), toDates: ReorderReq._dates(S.base[i]).join(',') } : null).filter(Boolean)
            .sort((p, q) => (parseInt(p.toDates, 10) || 99) - (parseInt(q.toDates, 10) || 99));
        const session = Auth.getSession();
        const name = session?.displayName || session?.username || S.route;
        const label = ReorderReq._monthLabel(S.ym);
        try {
            // คำขอเดิมของสายนี้ + เดือนนี้ที่ยังรออยู่ → ลบทิ้ง (ส่งใหม่ = แทนของเดิม)
            const snap = await ReorderReq._col().where('route', '==', S.route).where('status', '==', 'pending').get();
            await Promise.all(snap.docs.filter(d => d.data().type === 'reorder' && d.data().ym === S.ym).map(d => d.ref.delete()));
            const doc = {
                ym: S.ym, route: S.route,
                storeId: '__reorder__', storeName: `⇅ จัดลำดับตลาด ${label}`,
                fromDay: 'ลำดับเดิม', toDay: `ลำดับใหม่ (${summary.length} ตลาด)`,
                requestedBy: name, requestedAt: firebase.firestore.FieldValue.serverTimestamp(), status: 'pending',
                type: 'reorder', map, order: S.order, mode: S.mode, cycleDays: S.N, basisSig: S.basisSig,
                summary, warnings: ReorderReq._warnings(map), requestedByRole: session?.role || '',
            };
            const ref = await ReorderReq._col().add(doc);
            // ปฏิทินเดือนนี้แสดงตามที่ขอทันที (ไม่ต้องรอ listener)
            (ReorderReq._pending[S.route] = ReorderReq._pending[S.route] || {})[S.ym] = { ...doc, id: ref.id };
            ReorderReq._showReq = true;
            showSalesToast(`📨 ส่งคำขอจัดลำดับตลาด ${label} แล้ว — ปฏิทินแสดงตามที่ขอ (สีส้ม) รอแอดมินอนุมัติ`);
            if (typeof writeAuditLog === 'function') writeAuditLog('reorder_request_create', { route: S.route, ym: S.ym, moved: summary.length, reqId: ref.id });
            if (typeof NotifCtrl !== 'undefined') NotifCtrl.refresh();
            ReorderReq.close();
            CalendarCtrl.render();
        } catch (e) {
            showSalesToast('❌ ส่งคำขอไม่สำเร็จ: ' + e.message, true);
        }
    },
};

// ═════════════════════════════════════════════════════════════════════════
// ✅ NEW (2026-08-29): NotifCtrl — รวมการแจ้งเตือนทั้ง 2 เรื่องไว้จุดเดียว
// เปิดจากไอคอนแฮมเบอร์เกอร์มุมขวาบน (มีจุดแดงเตือนถ้ามีอะไรค้าง)
// ═════════════════════════════════════════════════════════════════════════
const NotifCtrl = {
    refresh: async () => {
        const dot = document.getElementById('header-notif-dot');
        if (!dot) return;
        try {
            const pendingConfirm = RouteConfirm.computeBadgeCount();
            const moveUpdates    = await MoveRequest.checkUpdates();
            dot.style.display = (pendingConfirm > 0 || moveUpdates > 0) ? 'block' : 'none';
        } catch(e) { console.warn('NotifCtrl.refresh:', e); }
    },

    openPanel: async () => {
        if (typeof Drawer !== 'undefined') Drawer.close();
        const route = RouteConfirm._activeRoute() || State.myRoute;
        let sheet = document.getElementById('notif-sheet');
        if (!sheet) {
            sheet = document.createElement('div');
            sheet.id = 'notif-sheet';
            sheet.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;align-items:flex-end;justify-content:center;';
            document.body.appendChild(sheet);
        }
        sheet.innerHTML = `<div style="position:absolute;inset:0;background:rgba(0,0,0,0.5);" onclick="NotifCtrl.close()"></div>
        <div style="position:relative;background:#fff;border-radius:20px 20px 0 0;width:100%;max-width:480px;max-height:75vh;overflow-y:auto;padding:16px 16px 28px;">
            <div style="display:flex;justify-content:center;padding:0 0 10px;"><div style="width:40px;height:4px;border-radius:2px;background:#e5e7eb;"></div></div>
            <div style="font-size:16px;font-weight:900;color:#111827;margin-bottom:12px;">🔔 การแจ้งเตือน</div>
            <div id="notif-confirm-section" style="margin-bottom:16px;"><div style="font-size:12px;color:#9ca3af;">⏳ กำลังโหลด...</div></div>
            <div style="font-size:12px;font-weight:800;color:#6b7280;text-transform:uppercase;margin-bottom:8px;">คำขอย้ายวันของฉัน</div>
            <div id="notif-moves-section"><div style="font-size:12px;color:#9ca3af;">⏳ กำลังโหลด...</div></div>
        </div>`;

        // ─── ส่วนยืนยันรับสายวิ่ง ───
        const confirmHost = document.getElementById('notif-confirm-section');
        const d = new Date(); const nowYM = `${d.getFullYear()}_${String(d.getMonth() + 1).padStart(2, '0')}`;
        const pendingYms = (State.planList || []).filter(ym => {
            if (ym < nowYM) return false;
            const cache = State.planCache[ym];
            if (!cache) return false;
            const status = cache.confirmations ? (cache.confirmations[route] || {}) : cache;
            return !status.confirmedBy;
        });
        // ✅ NEW: Supervisor/ASM เห็นสถานะได้อย่างเดียว ปุ่ม "ยืนยัน" ให้เฉพาะ role sales จริงเท่านั้น
        const _canConfirm = (typeof RouteConfirm !== 'undefined') ? RouteConfirm._canConfirm() : true;
        confirmHost.innerHTML = pendingYms.length
            ? pendingYms.map(ym => {
                const [y, m] = ym.split('_');
                const label = new Date(+y, +m - 1, 1).toLocaleDateString('th-TH', { year: 'numeric', month: 'long' });
                return `<div style="display:flex;justify-content:space-between;align-items:center;padding:10px 12px;background:#fffbeb;border:1px solid #fde68a;border-radius:12px;margin-bottom:8px;">
                    <span style="font-size:13px;font-weight:700;color:#92400e;">⏳ ยืนยันรับสายวิ่งเดือน ${label}</span>
                    ${_canConfirm
                        ? `<button onclick="NotifCtrl.confirmFor('${ym}')" style="font-size:11px;font-weight:800;padding:5px 12px;border-radius:8px;border:none;background:#f59e0b;color:#fff;cursor:pointer;">ยืนยัน</button>`
                        : ''}
                </div>`;
              }).join('')
            : `<div style="font-size:12px;color:#9ca3af;">✅ ไม่มีสายวิ่งที่ต้องยืนยันเพิ่ม</div>`;

        // ─── ส่วนคำขอย้ายวัน ───
        const movesHost = document.getElementById('notif-moves-section');
        try {
            const snap = await MoveRequest._col(MoveRequest._centerDocId())
                .where('route', '==', route).orderBy('requestedAt', 'desc').limit(15).get();
            const rows = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            movesHost.innerHTML = rows.length ? rows.map(r => {
                const icon       = r.status === 'approved' ? '✅' : r.status === 'rejected' ? '🚫' : '⏳';
                const statusText = r.status === 'approved' ? 'อนุมัติแล้ว' : r.status === 'rejected' ? 'ถูกปฏิเสธ' : 'รออนุมัติ';
                // ✅ NEW: คำขอที่ยังรออนุมัติ ยกเลิกเองได้
                const cancelBtn  = r.status === 'pending'
                    ? `<button onclick="MoveRequest.cancel('${r.id}','${r.storeId}')" style="font-size:10px;font-weight:800;padding:3px 10px;border-radius:7px;border:1px solid #fecaca;background:#fef2f2;color:#dc2626;cursor:pointer;margin-top:6px;">ยกเลิกคำขอ</button>`
                    : '';
                return `<div style="padding:10px 12px;background:#f9fafb;border:1px solid #eee;border-radius:12px;margin-bottom:8px;">
                    <div style="font-size:13px;font-weight:700;color:#111827;">${icon} ${r.storeName || r.storeId} — ${r.fromDay} → ${r.toDay}</div>
                    <div style="font-size:11px;color:#6b7280;margin-top:2px;">${statusText}${r.note ? ' · ' + r.note : ''}</div>
                    ${cancelBtn}
                </div>`;
            }).join('') : `<div style="font-size:12px;color:#9ca3af;">— ยังไม่เคยขอย้ายวัน —</div>`;

            // mark seen — ครั้งต่อไปจะไม่ขึ้นจุดแดงซ้ำสำหรับรายการเดิม
            const seenKey = `moveReq_seen_${route}`;
            const seen = new Set(rows.filter(r => r.status !== 'pending').map(r => r.id));
            localStorage.setItem(seenKey, JSON.stringify([...seen]));
        } catch(e) {
            movesHost.innerHTML = `<div style="font-size:12px;color:#dc2626;">⚠️ โหลดไม่สำเร็จ: ${e.message}</div>`;
        }

        NotifCtrl.refresh();
    },

    confirmFor: async (ym) => {
        const prevYm = State.activePlanYM;
        if (ym !== prevYm) await App.switchToPlan(ym);
        await RouteConfirm.confirm();
        if (ym !== prevYm) await App.switchToPlan(prevYm);
        NotifCtrl.openPanel();
    },

    close: () => { document.getElementById('notif-sheet')?.remove(); },
};

// ─── GPS ─────────────────────────────────────────────────────────────────
const GPS = {
    watchId: null, marker: null, circle: null,
    autoFollow: false, _mapListenerAttached: false, _isSelfMoving: false,

    start: async () => {
        if (!navigator.geolocation) return showSalesToast('⚠️ Browser ไม่รองรับ GPS', true);
        GPS.watchId   = navigator.geolocation.watchPosition(GPS._onSuccess, GPS._onError, { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 });
        GPS.autoFollow = true;
        GPS._updateBtn('on');
        showSalesToast('📍 เปิด GPS แล้ว');
        GPS._attachMapListener();
    },

    stop: () => {
        if (GPS.watchId !== null) { navigator.geolocation.clearWatch(GPS.watchId); GPS.watchId = null; }
        GPS.marker?.remove(); GPS.marker = null;
        GPS.circle?.remove(); GPS.circle = null;
        GPS.autoFollow = false;
        GPS._updateBtn('off');
        showSalesToast('GPS ปิดแล้ว');
    },

    toggle: () => {
        if (GPS.watchId === null) {
            GPS.start();
        } else if (!GPS.autoFollow) {
            GPS.autoFollow = true;
            GPS._updateBtn('on');
            if (GPS.marker) {
                GPS._isSelfMoving = true;
                map.setView(GPS.marker.getLatLng(), map.getZoom() < 14 ? 15 : map.getZoom());
                GPS._isSelfMoving = false;
            }
            showSalesToast('📍 กลับมาติดตามตำแหน่งแล้ว');
        } else {
            GPS.stop();
        }
    },

    _onSuccess: (pos) => {
        const { latitude: lat, longitude: lng, accuracy } = pos.coords;
        if (!map) return;
        const latlng = L.latLng(lat, lng);
        const icon   = L.divIcon({
            html: `<div style="width:18px;height:18px;border-radius:50%;background:#3b82f6;border:3px solid #fff;box-shadow:0 0 0 3px rgba(59,130,246,0.4),0 2px 8px rgba(0,0,0,0.3);"></div>`,
            iconSize: [18,18], iconAnchor: [9,9], className: '',
        });
        if (!GPS.marker) {
            GPS.marker = L.marker(latlng, { icon, zIndexOffset: 9999 }).addTo(map)
                .bindPopup(`<b>📍 ตำแหน่งของฉัน</b><br><small>แม่นยำ ~${Math.round(accuracy)}m</small>`);
        } else {
            GPS.marker.setLatLng(latlng);
            GPS.marker.getPopup().setContent(`<b>📍 ตำแหน่งของฉัน</b><br><small>แม่นยำ ~${Math.round(accuracy)}m</small>`);
        }
        if (!GPS.circle) {
            GPS.circle = L.circle(latlng, { radius: accuracy, color: '#3b82f6', fillOpacity: 0.08, weight: 1 }).addTo(map);
        } else { GPS.circle.setLatLng(latlng); GPS.circle.setRadius(accuracy); }
        if (GPS.autoFollow) {
            GPS._isSelfMoving = true;
            map.setView(latlng, map.getZoom() < 14 ? 15 : map.getZoom());
            GPS._isSelfMoving = false;
        }
    },

    _onError: (err) => {
        const msgs = { 1: 'ไม่ได้รับอนุญาตใช้ GPS', 2: 'หาตำแหน่งไม่ได้', 3: 'GPS หมดเวลา' };
        showSalesToast('⚠️ ' + (msgs[err.code] || 'GPS error'), true);
        GPS._updateBtn('off');
    },

    _updateBtn: (state) => {
        const btn = document.getElementById('gps-btn');
        if (!btn) return;
        if (state === 'on')     { btn.innerHTML = '📍 GPS เปิดอยู่';    btn.style.background = '#2563eb'; }
        else if (state === 'paused') { btn.innerHTML = '📍 กลับมาติดตาม'; btn.style.background = '#d97706'; }
        else                         { btn.innerHTML = '📍 ดูตำแหน่งฉัน'; btn.style.background = '#374151'; }
    },

    _attachMapListener: () => {
        if (!map || GPS._mapListenerAttached) return;
        GPS._mapListenerAttached = true;
        map.on('dragstart', () => {
            if (!GPS._isSelfMoving && GPS.autoFollow) {
                GPS.autoFollow = false;
                GPS._updateBtn('paused');
                showSalesToast('📍 หยุดติดตาม — กดปุ่ม GPS เพื่อกลับมา');
            }
        });
    },
};

// ─── CalendarCtrl ─────────────────────────────────────────────────────────
// ==========================================
// 📌 TaskCtrl — "งานที่ต้องส่ง" ที่ Admin ตั้งไว้ (อ่านอย่างเดียวฝั่ง Sales)
// ==========================================
const TaskCtrl = {
    _tasks: null,   // cache: array ของ task ที่ active ทั้งหมดในศูนย์นี้
    _loading: null, // promise กันโหลดซ้ำซ้อนถ้าเรียกพร้อมกันหลายจุด

    // โหลดครั้งเดียวตอนเปิดปฏิทิน แล้ว cache ไว้ใช้ทั้ง grid + day sheet
    loadAll: async () => {
        if (TaskCtrl._tasks) return TaskCtrl._tasks;
        if (TaskCtrl._loading) return TaskCtrl._loading;

        TaskCtrl._loading = (async () => {
            try {
                if (!State.centerId) { TaskCtrl._tasks = []; return TaskCtrl._tasks; }
                const snap = await db.collection('appData').doc(State.centerId + '_main')
                    .collection('tasks').where('active', '==', true).get();
                TaskCtrl._tasks = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            } catch (e) {
                console.warn('TaskCtrl.loadAll:', e.message);
                TaskCtrl._tasks = [];
            }
            return TaskCtrl._tasks;
        })();
        return TaskCtrl._loading;
    },

    // ─── หา route ที่ "กำลังดูอยู่" สำหรับเช็คว่างานแบบเจาะจงสายตรงไหม ─────
    // คืน null ถ้าเป็น supervisor มุมมองรวมทุกสาย (ยังไม่เลือกสาย) — งาน scope 'routes' จะไม่ match ในกรณีนี้
    _activeRouteCode: () => {
        if (App.isSupervisor() && SupervisorUI._selectedRoute) return SupervisorUI._selectedRoute;
        if (App.isSupervisor()) return null;
        return State.myRoute || null;
    },

    // คืน array ของงานที่ตรงกับวันที่ (Date object) + สายที่กำลังดูอยู่
    getForDate: (dateObj) => {
        if (!TaskCtrl._tasks || !TaskCtrl._tasks.length) return [];
        const routeCode = TaskCtrl._activeRouteCode();
        const dayOfMonth = dateObj.getDate();
        const isoDate = `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}-${String(dayOfMonth).padStart(2, '0')}`;

        return TaskCtrl._tasks.filter(t => {
            const dateMatch = t.dateType === 'monthly' ? t.dayOfMonth === dayOfMonth : t.date === isoDate;
            if (!dateMatch) return false;
            if (t.scope === 'routes') {
                if (!routeCode) return false; // มุมมองรวมทุกสาย — งานเจาะจงสายไม่ชัดเจนว่านับสายไหน เลยไม่โชว์
                return (t.routes || []).map(r => r.toUpperCase()).includes(routeCode.toUpperCase());
            }
            return true; // scope 'center' — ทุกสายเห็นเหมือนกัน
        });
    },
};

const CalendarCtrl = {
    _year: null, _month: null,

    init: () => {
        const now = new Date();
        CalendarCtrl._year  = now.getFullYear();
        CalendarCtrl._month = now.getMonth();
        CalendarCtrl.render();
    },

    // ✅ FIX (2026-09-05): จุดกลางเดียวสำหรับ resolve calendarConfig ที่ "ใช้งานจริง" ของสาย
    // ที่กำลังดูอยู่ — ใช้ override เฉพาะสาย (ถ้ามี) แทนค่า default ของศูนย์เสมอ ทุกฟังก์ชันที่ต้อง
    // รู้โหมดปฏิทินของสายต้องเรียกผ่านตัวนี้ ห้ามอ่าน State.calendarConfig ตรงๆ อีก — เดิมมีจุดที่
    // ลืมทำแบบนี้กระจายอยู่หลายจุด (getTodayDayLabel, getDateFromDay, getDatesFromDayInMonth,
    // applyExceptions, render) ทำให้สายที่มี override เห็นค่าปฏิทินของศูนย์แทนของตัวเองแบบเงียบๆ
    _resolveActiveCfg: (year, month) => {
        const ym    = `${year}_${String(month + 1).padStart(2, '0')}`;
        const plan  = State.planCache[ym];
        const route = (App.isSupervisor() && SupervisorUI._selectedRoute) ? SupervisorUI._selectedRoute : State.myRoute;
        const override = plan?.routeOverrides?.[route];
        const base = override || (plan !== undefined ? plan?.calendarConfig : State.calendarConfig);
        // ✅ RPN V0 (2026-10-08): สายที่มีวันที่จริงจาก RPN (rpnCal) → ใช้ชุดนั้นเป็นหลัก ห่อเป็นโหมด 'rpn'
        // คงค่าเดิม (holidays ฯลฯ) ไว้ให้ส่วนแสดงผล และเก็บ _base ไว้เผื่อวันที่ไม่มีตลาดไหนวิ่ง (ดู getDayLabelForCfg)
        const rpn = plan?.routeRpn?.[route];
        if (RpnCompat.fresh(rpn, base)) return Object.assign({}, base || {}, { mode: 'rpn', _rpn: rpn, _base: base || null, _baseMode: base?.mode || null });
        return base;
    },

    // ✅ ข้อ 6: คืน dayLabel ของวันนี้ตาม calendarConfig (ของสายตัวเอง ถ้ามี override)
    getTodayDayLabel: () => {
        const now   = new Date();
        const cfg   = CalendarCtrl._resolveActiveCfg(now.getFullYear(), now.getMonth());
        const day   = now.getDate();
        const y     = now.getFullYear();
        const m     = now.getMonth();
        return CalendarCtrl.getDayLabelForCfg(day, cfg, State.allStores, y, m) || null;
    },

    // ✅ หา "วันเริ่มนับ" ของโหมด cycle ในเดือนนั้นๆ — รองรับทั้งแบบเดิม (เลขวันที่ตายตัว)
    // และแบบใหม่ (อิงวันในสัปดาห์ เช่น "จันทร์แรกของเดือน") ที่ไม่เลื่อนตามวันที่แล้ว ไม่มีปัญหา
    // ตอน copy plan ข้ามเดือนอีกต่อไป เพราะคำนวณสดใหม่ทุกเดือนจากวันในสัปดาห์ ไม่ใช่เลขวันที่ค้าง
    _resolveCycleStartDate: (cfg, year, month) => {
        if (cfg.anchorType === 'weekday-once') {
            const daysInMonth = new Date(year, month + 1, 0).getDate();
            for (let d = 1; d <= daysInMonth; d++) {
                if (new Date(year, month, d).getDay() === cfg.anchorWeekday) return d;
            }
            return null; // ไม่ควรเกิด — ทุกเดือนมีทุกวันในสัปดาห์อย่างน้อย 1 ครั้ง
        }
        return parseInt(cfg.startDay || 1);
    },

    // ✅ วันหยุดของโหมด cycle — รวมทั้ง "วันหยุดเฉพาะกิจ" (เลขวันที่ เช่น วันหยุดนักขัตฤกษ์)
    // และ "วันหยุดประจำสัปดาห์" (เช่น อาทิตย์หยุดทุกสัปดาห์ — ไม่ต้องมาร์คซ้ำทุกเดือน)
    // คืน true = วันนี้ "ไม่นับเข้ารอบเลย" (ตลาดหลังจากนั้นเลื่อนมาแทนที่) — คือพฤติกรรมของ
    // วันหยุดประจำสัปดาห์เสมอ ส่วนวันหยุดเฉพาะกิจจะนับแบบนี้ก็ต่อเมื่อ holidayMode = 'shift' (ค่า
    // default) เท่านั้น ถ้าเป็น 'skip' (ตรึงตลาด) วันหยุดเฉพาะกิจจะยังนับเข้ารอบตามปกติ (ดู
    // _isCyclePinnedHoliday ด้านล่าง — ใช้คู่กันเพื่อให้ตลาดวันอื่นไม่ขยับ มีแค่วันนั้นวันเดียวที่ไม่วิ่ง)
    _isCycleHoliday: (cfg, year, month, d) => {
        // ✅ RPN V1.0.4 (2026-11-16): "วันทำงานพิเศษ" (workDays = เลขวันที่ของเดือนนี้) ยกเว้นวันหยุดประจำสัปดาห์
        // เช่น หยุดอาทิตย์ แต่อาทิตย์ 27 ทำงาน — ตรงกับ wkOff ใน rpn/runs.js
        if ((cfg.weeklyHolidays || []).includes(new Date(year, month, d).getDay())
            && !(cfg.anchorType !== 'weekday-rolling' && (cfg.workDays || []).map(Number).includes(d))) return true;
        if ((cfg.holidays || []).includes(d)) return (cfg.holidayMode || 'shift') !== 'skip';
        return false;
    },

    // ✅ "ตรึงตลาด" (holidayMode = 'skip'): วันหยุดเฉพาะกิจยังนับเป็น 1 สล็อตในรอบตามปกติ (ตลาดวันอื่น
    // ไม่ขยับ) แต่วันนั้นวันเดียวไม่มีรอบวิ่งจริง — ต่างจาก "เลื่อนตลาด" (shift) ที่วันหยุดไม่นับเข้ารอบเลย
    // ทำให้ตลาดหลังจากนั้นทั้งแถวเลื่อนมาแทนที่ (พฤติกรรมเดิมของระบบ ก่อนมีโหมดนี้)
    _isCyclePinnedHoliday: (cfg, year, month, d) => {
        return (cfg.holidayMode === 'skip') && (cfg.holidays || []).includes(d);
    },

    // ✅ REDESIGN: "วันในสัปดาห์ (วนซ้ำ)" — เปลี่ยนจากรีเซ็ตกลับ Day 1 ทุกต้นเดือน (ของเดิม)
    // เป็นนับต่อเนื่องไหลข้ามเดือนไม่มีจุดรีเซ็ตเลย ยึดจาก "จุดอ้างอิง" คงที่ 1 จุด
    // (เช่น "1 ต.ค. 2569 = D04") แล้วนับวันทำงานสะสมจากจุดนั้น mod ด้วยจำนวนวัน Cycle
    // หมายเหตุสำคัญ: โหมดนี้ข้าม "วันหยุดประจำสัปดาห์" (weeklyHolidays) เท่านั้น — ไม่รองรับ
    // "วันหยุดเฉพาะกิจ" (holidays รายเดือน) เพราะการนับข้ามหลายเดือนจะต้องรู้วันหยุดเฉพาะกิจ
    // ของทุกเดือนระหว่างทางด้วย ซึ่งเกินขอบเขตของ config ปัจจุบันที่เก็บแยกรายเดือน
    _computeRollingDayLabel: (cfg, targetDate) => {
        if (!cfg.anchorDate) return null;
        const anchor = new Date(cfg.anchorDate + 'T00:00:00');
        const wk = cfg.weeklyHolidays || [];
        const isWkHol = (d) => wk.includes(d.getDay());
        if (isWkHol(targetDate)) return null;

        let offset = 0;
        const cur = new Date(anchor);
        if (targetDate.getTime() >= anchor.getTime()) {
            while (cur.getTime() < targetDate.getTime()) {
                cur.setDate(cur.getDate() + 1);
                if (!isWkHol(cur)) offset++;
            }
        } else {
            while (cur.getTime() > targetDate.getTime()) {
                cur.setDate(cur.getDate() - 1);
                if (!isWkHol(cur)) offset--;
            }
        }
        const cycleDays = parseInt(cfg.cycleDays || 24);
        const startNum  = parseInt(cfg.anchorDayNum || 1);
        const n = (((startNum - 1 + offset) % cycleDays) + cycleDays) % cycleDays + 1;
        return 'Day ' + n;
    },

    getDayLabelForCfg: (dateNum, cfg, stores, year, month) => {
        // ✅ BUGFIX: เดิมเช็ค cfg.mapping ก่อนเช็ค cfg.mode เสมอ — ทำให้ mapping เก่าที่ค้างอยู่
        // ใน Firestore (จากตอนเคยตั้งโหมด "fixed" มาก่อน) มาบังทุกโหมดที่สลับมาทีหลัง
        // (Firestore set({...}, {merge:true}) ไม่ลบ field ย่อยที่ไม่ได้ส่งไปใหม่)
        // แก้โดยเช็ค cfg.mode ก่อนเสมอ ใช้ cfg.mapping แบบ legacy เฉพาะตอนไม่มี mode ระบุมาเลย
        //
        // ✅ FIX: เดิม return label เฉพาะตอนที่มีร้านผูกกับวันนั้นจริง ("stores.some(...)")
        // ทำให้วันที่ไม่มีร้าน/ตลาดเลย (dayLabel = null) กดเข้าไปดู day sheet ไม่ได้เลย
        // ที่ถูกต้องคือ "Day N" ควรมีอยู่เสมอตามโครงสร้างปฏิทิน ไม่ขึ้นกับว่าวันนั้นมีร้านหรือไม่
        // (การมีร้านหรือไม่ ใช้ตัดสินแค่ "hasRoute" / จุดสีน้ำเงินเท่านั้น ไม่ควรใช้ตัดสินว่าคลิกได้ไหม)
        // ✅ RPN V0: วันที่จริงจาก RPN (ดู _resolveActiveCfg / RpnCompat) — วันที่ไม่มีตลาดไหนวิ่งเลย ใช้ปฏิทินเดิม
        // คำนวณ Day ให้กดดูได้ตามเดิม แต่เฉพาะ Day ที่ RPN ไม่ได้วางไว้ที่วันอื่น (กัน Day เดียวโผล่ 2 ที่)
        if (cfg && cfg.mode === 'rpn') {
            const hit = RpnCompat.labelOn(cfg._rpn, year, month, dateNum);
            if (hit) return hit;
            const fb = cfg._base ? CalendarCtrl.getDayLabelForCfg(dateNum, cfg._base, stores, year, month) : null;
            return (fb && !cfg._rpn.days[fb]) ? fb : null;
        }
        if (!cfg || (!cfg.mode && (!cfg.mapping || Object.keys(cfg.mapping).length === 0))) {
            return `Day ${dateNum}`;
        }
        if (!cfg.mode && cfg.mapping) {
            // legacy config เก่าสุดที่ไม่มี field mode เลย (ก่อนระบบ mode ถูกสร้าง)
            return cfg.mapping[String(dateNum)] || null;
        }
        if (cfg.mode === 'date') {
            return `Day ${dateNum}`;
        }
        if (cfg.mode === 'fixed') return cfg.mapping ? (cfg.mapping[String(dateNum)] || null) : null;
        // ✅ โหมดที่ 4: ตามวันในสัปดาห์ — Day N = วันในสัปดาห์ที่กำหนดไว้ ขยายทุกสัปดาห์อัตโนมัติ
        if (cfg.mode === 'weekday') {
            const wmap = cfg.weekdayMap || {};
            const wd   = new Date(year, month, dateNum).getDay(); // 0=อาทิตย์..6=เสาร์
            const entry = Object.entries(wmap).find(([, w]) => w === wd);
            return entry ? entry[0] : null;
        }
        if (cfg.mode === 'cycle') {
            // ✅ "วันในสัปดาห์ (วนซ้ำ)" ใช้การนับต่อเนื่องแบบใหม่ทั้งหมด แยกออกจาก logic เดิมข้างล่าง
            if (cfg.anchorType === 'weekday-rolling') {
                return CalendarCtrl._computeRollingDayLabel(cfg, new Date(year, month, dateNum));
            }
            const startDate = CalendarCtrl._resolveCycleStartDate(cfg, year, month);
            if (startDate === null || dateNum < startDate) return null;
            const cycleDays   = parseInt(cfg.cycleDays || 24);
            const startDayNum = parseInt(cfg.startDayNum || 1);
            // ✅ BUGFIX (2026-08-29): wraparound — ดู comment เดียวกันใน FileManager._resolveCalendarDate
            // (file-manager.js) เดิมเช็ค "dayNum > cycleDays" เป็นเพดานตายตัว ทำให้ช่วงท้ายเดือน
            // ที่ควรวนกลับไปใช้ D01, D02, ... หายไป แก้เป็นนับ count แล้ว wrap ด้วย modulo
            let count = 0;
            for (let d2 = startDate; d2 <= dateNum; d2++) {
                if (CalendarCtrl._isCycleHoliday(cfg, year, month, d2)) continue;
                count++;
                if (d2 === dateNum) {
                    // ✅ "วันในสัปดาห์ (จบเมื่อครบรอบ)" และโหมดอิงวันที่แบบเดิม: จบรอบแล้วไม่มี Day ต่อ
                    if (count > cycleDays) return null;
                    // ✅ "ตรึงตลาด" (holidayMode='skip'): วันนี้นับเข้ารอบแล้ว (ตลาดอื่นไม่ขยับ)
                    // แต่ตัวมันเองไม่มีรอบวิ่งจริง — คืน null แทน label
                    if (CalendarCtrl._isCyclePinnedHoliday(cfg, year, month, d2)) return null;
                    const dayNum = ((startDayNum - 1 + (count - 1)) % cycleDays) + 1;
                    return 'Day ' + dayNum;
                }
            }
        }
        return null;
    },

    getDateFromDay: (dayLabel) => {
        // ✅ FIX (2026-09-05): เดิมอ่าน State.calendarConfig (ศูนย์) ตรงๆ ไม่เช็ค override เฉพาะสาย
        const cfg = CalendarCtrl._resolveActiveCfg(CalendarCtrl._year, CalendarCtrl._month);
        const targetNum = parseInt(String(dayLabel || '').replace('Day ', ''));

        // ✅ RPN V0: วันแรกที่ Day นี้วิ่งจริงในเดือนที่เปิดดู (ไม่มีใน RPN = ถอยไปปฏิทินเดิม เหมือน getDayLabelForCfg)
        if (cfg && cfg.mode === 'rpn') {
            if (cfg._rpn.days[dayLabel]) return RpnCompat.datesOf(cfg._rpn, dayLabel, CalendarCtrl._year, CalendarCtrl._month)[0] || null;
            if (!cfg._base) return null;
            const _y = CalendarCtrl._year, _m = CalendarCtrl._month, _dim = new Date(_y, _m + 1, 0).getDate();
            for (let d = 1; d <= _dim; d++) {
                if (CalendarCtrl.getDayLabelForCfg(d, cfg, State.allStores, _y, _m) === dayLabel) return d;
            }
            return null;
        }

        // ✅ FIX: เดิมฟังก์ชันนี้ไม่มี branch สำหรับโหมด date/default/legacy เลย (คืน null เสมอ
        // ทั้งที่เป็นกรณีที่ง่ายที่สุด — Day N ตรงกับวันที่ N ของเดือนตรงๆ) ทำให้ผู้เรียกต้อง
        // เขียน logic เดาเองแยกต่างหาก (แล้วดันไปใช้แบบเดาผิดกับโหมดอื่นด้วย) แก้ให้ mirror
        // การไล่เงื่อนไขแบบเดียวกับ getDayLabelForCfg() เป๊ะ เพื่อให้ไป-กลับ (label↔date) สอดคล้องกันเสมอ
        if (!cfg || (!cfg.mode && (!cfg.mapping || Object.keys(cfg.mapping).length === 0))) {
            return isNaN(targetNum) ? null : targetNum;
        }
        if (!cfg.mode && cfg.mapping) {
            // legacy config เก่าสุดที่ไม่มี field mode เลย (ก่อนระบบ mode ถูกสร้าง) — lookup แบบเดียวกับ fixed
            const entry = Object.entries(cfg.mapping).find(([, v]) => v === dayLabel);
            return entry ? parseInt(entry[0]) : null;
        }
        if (cfg.mode === 'date') {
            return isNaN(targetNum) ? null : targetNum;
        }
        if (cfg.mode === 'fixed') {
            if (!cfg.mapping) return null;
            const entry = Object.entries(cfg.mapping).find(([, v]) => v === dayLabel);
            return entry ? parseInt(entry[0]) : null;
        }
        if (cfg.mode === 'cycle') {
            // ✅ REDESIGN: "วันในสัปดาห์ (วนซ้ำ)" ใช้การนับต่อเนื่องแบบใหม่ — สแกนหาในเดือนที่ระบุ
            // คืนวันแรกที่ตรงกัน (1 Day อาจตรงกับหลายวันที่ในเดือนเดียวกันได้ถ้า cycleDays สั้นกว่า
            // จำนวนวันทำงานในเดือน — ใช้ getDatesFromDayInMonth() ถ้าต้องการทุกวันที่ตรง)
            if (cfg.anchorType === 'weekday-rolling') {
                const daysInMonth = new Date(CalendarCtrl._year, CalendarCtrl._month + 1, 0).getDate();
                for (let d = 1; d <= daysInMonth; d++) {
                    const lbl = CalendarCtrl._computeRollingDayLabel(cfg, new Date(CalendarCtrl._year, CalendarCtrl._month, d));
                    if (lbl === dayLabel) return d;
                }
                return null;
            }
            const startDate   = CalendarCtrl._resolveCycleStartDate(cfg, CalendarCtrl._year, CalendarCtrl._month);
            if (startDate === null) return null;
            const cycleDays   = parseInt(cfg.cycleDays || 24);
            const startDayNum = parseInt(cfg.startDayNum || 1);
            const daysInMonth = new Date(CalendarCtrl._year, CalendarCtrl._month + 1, 0).getDate();
            // ✅ BUGFIX (2026-08-29): wraparound — เหมือน getDayLabelForCfg ข้างบน (ต้องตรงกันเป๊ะ
            // เพื่อให้ label↔date ไป-กลับสอดคล้องกัน)
            let count = 0;
            for (let d = startDate; d <= daysInMonth; d++) {
                if (CalendarCtrl._isCycleHoliday(cfg, CalendarCtrl._year, CalendarCtrl._month, d)) continue;
                count++;
                if (count > cycleDays) return null; // "จบเมื่อครบรอบ" — เกินรอบแล้วไม่มีวันไหนตรงอีก
                // ✅ "ตรึงตลาด": วันนี้กินสล็อตในรอบไปแล้ว (count เพิ่มแล้วด้านบน) แต่ตัวมันเองไม่มี
                // รอบวิ่งจริง (getDayLabelForCfg คืน null ให้วันนี้) จึงไม่ใช่คำตอบของการค้นย้อนกลับ
                if (CalendarCtrl._isCyclePinnedHoliday(cfg, CalendarCtrl._year, CalendarCtrl._month, d)) continue;
                const dayNum = ((startDayNum - 1 + (count - 1)) % cycleDays) + 1;
                if (dayNum === targetNum) return d;
            }
            return null;
        }
        // ⚠️ โหมด weekday: 1 Day ตรงกับหลายวันที่ต่อเดือน (ทุกสัปดาห์) — ไม่มีคำตอบเดียวที่ถูกต้อง
        // เตือนแบบเห็นชัดใน console แทนที่จะคืน null แบบเงียบๆ ถ้ามีจุดไหนเรียกใช้ฟังก์ชันนี้กับโหมดนี้
        // ให้ใช้ CalendarCtrl.getDatesFromDayInMonth() แทน ซึ่งคืนค่าเป็น array ของทุกวันที่ตรงในเดือนนั้น
        if (cfg.mode === 'weekday') {
            console.warn('CalendarCtrl.getDateFromDay: โหมด weekday ไม่รองรับ (1 Day = หลายวันที่ต่อเดือน) — ใช้ getDatesFromDayInMonth() แทน');
            return null;
        }
        return null;
    },

    // ✅ คืน array ของ "วันที่" ทั้งหมดในเดือนที่ตรงกับ Day label — ใช้กับกรณีที่ 1 Day label
    // ตรงกับหลายวันที่ในเดือนเดียวกันได้: โหมด weekday (ขยายทุกสัปดาห์) และโหมด cycle แบบ
    // weekday-rolling (วนกลับ Day 1 เมื่อครบรอบ)
    getDatesFromDayInMonth: (dayLabel, year, month) => {
        // ✅ FIX (2026-09-05): เดิมอ่าน State.calendarConfig (ศูนย์) ตรงๆ ไม่เช็ค override เฉพาะสาย
        const cfg = CalendarCtrl._resolveActiveCfg(year, month);
        if (!cfg) return [];

        // ✅ RPN V0: Day หนึ่งวิ่งได้หลายวันในเดือน (รอบสั้น +14 วัน / F2) — RPN บอกมาครบแล้ว
        if (cfg.mode === 'rpn') {
            if (cfg._rpn.days[dayLabel]) return RpnCompat.datesOf(cfg._rpn, dayLabel, year, month);
            const dim = new Date(year, month + 1, 0).getDate(), out = [];
            for (let d = 1; d <= dim; d++) {
                if (CalendarCtrl.getDayLabelForCfg(d, cfg, State.allStores, year, month) === dayLabel) out.push(d);
            }
            return out;
        }

        if (cfg.mode === 'weekday') {
            const wmap = cfg.weekdayMap || {};
            const targetWd = wmap[dayLabel];
            if (targetWd === undefined) return [];
            const daysInMonth = new Date(year, month + 1, 0).getDate();
            const dates = [];
            for (let d = 1; d <= daysInMonth; d++) {
                if (new Date(year, month, d).getDay() === targetWd) dates.push(d);
            }
            return dates;
        }

        if (cfg.mode === 'cycle' && cfg.anchorType === 'weekday-rolling') {
            const targetNum = parseInt(String(dayLabel || '').replace('Day ', ''));
            if (isNaN(targetNum)) return [];
            const daysInMonth = new Date(year, month + 1, 0).getDate();
            const dates = [];
            for (let d = 1; d <= daysInMonth; d++) {
                const lbl = CalendarCtrl._computeRollingDayLabel(cfg, new Date(year, month, d));
                if (lbl === dayLabel) dates.push(d);
            }
            return dates;
        }

        return [];
    },

    // ✅ ข้อ 5 (โหมดที่ 4): เช็ค exception วันหยุดของ "วันนี้" (calendar date จริง) แล้วปรับ list ร้านให้ตรง
    // — วันหยุดเอง: เอาร้านที่ถูกแบ่งออกไปทั้งหมดออกจาก queue
    // — วันที่รับร้านเพิ่ม (prevDate/nextDate): เพิ่มร้านกลุ่มที่ถูกโยกมาเข้า queue
    applyExceptions: (baseList, dayLabel) => {
        const now = new Date();
        // ✅ FIX (2026-09-05): เดิมอ่าน State.calendarConfig (ศูนย์) ตรงๆ ไม่เช็ค override เฉพาะสาย
        // — สายที่มี override เป็นของตัวเองจะไม่เห็น exceptions ของศูนย์เลย (override แทนที่ทั้งก้อน)
        const cfg = CalendarCtrl._resolveActiveCfg(now.getFullYear(), now.getMonth());
        CalendarCtrl._lastExceptionApplied = false;
        if (!cfg || !cfg.exceptions) return baseList;

        const todayStr = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
        const route = State.myRoute;
        let list = [...baseList];

        Object.entries(cfg.exceptions).forEach(([dateStr, ex]) => {
            const split = ex.splits?.[route];
            if (!split) return; // สายนี้ไม่ได้รับผลกระทบจาก exception นี้

            // วันนี้คือวันหยุดเอง → ตัดร้านที่ถูกแบ่งออกทั้งหมดออกจาก queue ของ Day เดิม
            if (dateStr === todayStr && dayLabel === ex.originalDay) {
                const removeIds = new Set([...(split.prevStores || []), ...(split.nextStores || [])]);
                list = list.filter(s => !removeIds.has(s.id));
                CalendarCtrl._lastExceptionApplied = true;
            }
            // วันนี้คือวันก่อนหน้าที่รับร้านเพิ่ม → เติมร้านกลุ่ม prevStores เข้า queue
            if (ex.prevDate === todayStr && dayLabel === ex.prevDay) {
                const addIds = new Set(split.prevStores || []);
                const toAdd  = State.allStores.filter(s => addIds.has(s.id) && !list.some(x => x.id === s.id));
                list = list.concat(toAdd);
                if (toAdd.length) CalendarCtrl._lastExceptionApplied = true;
            }
            // วันนี้คือวันถัดไปที่รับร้านเพิ่ม → เติมร้านกลุ่ม nextStores เข้า queue
            if (ex.nextDate === todayStr && dayLabel === ex.nextDay) {
                const addIds = new Set(split.nextStores || []);
                const toAdd  = State.allStores.filter(s => addIds.has(s.id) && !list.some(x => x.id === s.id));
                list = list.concat(toAdd);
                if (toAdd.length) CalendarCtrl._lastExceptionApplied = true;
            }
        });

        return list;
    },

    render: () => {
        const container = document.getElementById('calendar-grid');
        if (!container) return;

        const year  = CalendarCtrl._year;
        const month = CalendarCtrl._month;
        const now   = new Date();
        const daysInMonth = new Date(year, month + 1, 0).getDate();
        const firstDow    = new Date(year, month, 1).getDay();

        const monthLabel = new Date(year, month, 1).toLocaleDateString('th-TH', { year: 'numeric', month: 'long' });
        const headerEl   = document.getElementById('calendar-month-label');
        if (headerEl) headerEl.textContent = monthLabel;

        const _renderYM    = `${year}_${String(month+1).padStart(2,'0')}`;
        const _renderPlan  = State.planCache[_renderYM];
        // ✅ ใช้ค่า override เฉพาะสายที่กำลังดูอยู่ (ถ้ามี) แทนค่า default ของศูนย์ — resolve ผ่าน
        // จุดกลางเดียว (_resolveActiveCfg) เพื่อไม่ให้ตรรกะเพี้ยนไปคนละจุดแบบที่เคยเกิดบั๊กมาแล้ว
        const _renderCfg    = CalendarCtrl._resolveActiveCfg(year, month);
        // ✅ FIX-SUP: planCache[ym].stores เป็นร้านรวมทุกสายในศูนย์เสมอ (ดู loadPlanDataForSup /
        // ขั้นตอน seed ตอน login) — ถ้า Supervisor เลือกดูสายใดสายหนึ่งอยู่ ต้องกรองเหลือแค่สายนั้น
        // ไม่งั้นชื่อตลาด/จุดสีในปฏิทินจะปนกับสายอื่นในศูนย์เดียวกัน (เทียบ salesCode ตรงตัว
        // เพราะ field นี้คงที่ไม่ขึ้นกับเดือน ต่างจาก State.allRoutes ที่มีแค่เดือน active)
        const _renderStoresAll = _renderPlan?.stores || State.allStores;
        // ✅ RPN V0: ใช้รายการร้านต่อสายจากเอกสารสายจริง (ร้านที่ RPN ย้ายสายยังมี salesCode เดิม)
        const _renderStores = (App.isSupervisor() && SupervisorUI._selectedRoute)
            ? RpnCompat.storesOfRoute(_renderPlan, SupervisorUI._selectedRoute, _renderStoresAll)
            : _renderStoresAll;

        const modeEl = document.getElementById('calendar-mode-badge');
        if (modeEl) {
            // ✅ UX-FIX-3: Sales ไม่ต้องเห็น warning ที่ทำอะไรไม่ได้
            const _isSalesRole = Auth.getSession()?.role === 'sales';
            // ✅ FIX (2026-09-05): ป้ายบอกโหมดต้องอ่านจาก _renderCfg (override เฉพาะสายถ้ามี)
            // ไม่ใช่ cfg (calendarConfig ของศูนย์ตรงๆ) เดิมป้ายนี้ไม่เคยดู override เลย ทำให้เซล/
            // supervisor เห็นป้ายโหมดของศูนย์ (เช่น "Cycle D1-24") ทั้งที่สายตัวเองถูกตั้งเป็นโหมดอื่น
            if (!_renderCfg) {
                if (_isSalesRole) {
                    // Sales เห็นข้อความที่ไม่ทำให้งง และไม่ให้ความรู้สึกว่ามี error
                    modeEl.textContent = '📅 ปฏิทินวิ่งงาน';
                    modeEl.style.background = '#f0f9ff'; modeEl.style.color = '#0369a1';
                } else {
                    modeEl.textContent = '⚠️ ยังไม่ได้ตั้งค่าปฏิทิน';
                    modeEl.style.background = '#fef3c7'; modeEl.style.color = '#92400e';
                }
            } else if (_renderCfg.mode === 'cycle' || _renderCfg._baseMode === 'cycle') {
                modeEl.textContent = '🔄 Cycle D1-' + (_renderCfg.cycleDays || 24);
                modeEl.style.background = '#ede9fe'; modeEl.style.color = '#5b21b6';
            } else {
                modeEl.textContent = '📌 กำหนดวันที่เอง';
                modeEl.style.background = '#dbeafe'; modeEl.style.color = '#1e40af';
            }
        }

        // ✅ NEW (2026-10-08): คำขอจัดลำดับตลาดที่รออนุมัติของสาย + เดือนที่กำลังดู (ดู ReorderReq.previewFor)
        const _pend = (typeof ReorderReq !== 'undefined') ? ReorderReq.previewFor(_renderYM) : null;
        container.style.outline      = _pend ? '2px solid #f59e0b' : '';
        container.style.outlineOffset = _pend ? '4px' : '';
        container.style.borderRadius = _pend ? '12px' : '';

        const DOW  = ['อา','จ','อ','พ','พฤ','ศ','ส'];
        let html   = DOW.map(d => `<div style="text-align:center;font-size:10px;font-weight:800;color:#9ca3af;padding:4px 0;">${d}</div>`).join('');
        for (let i = 0; i < firstDow; i++) html += `<div></div>`;

        for (let d = 1; d <= daysInMonth; d++) {
            // ✅ NEW (2026-10-08): เดือนนี้มีคำขอจัดลำดับตลาดรออนุมัติ → วาดตามที่ขอ (ช่องวันเดิม แต่ตลาดที่จะย้ายมา)
            const slotLabel  = CalendarCtrl.getDayLabelForCfg(d, _renderCfg, _renderStores, year, month);
            const dayLabel   = (_pend && slotLabel && _pend.inv[slotLabel]) ? _pend.inv[slotLabel] : slotLabel;
            const movedHere  = !!(_pend && dayLabel && dayLabel !== slotLabel);
            const isToday    = (d === now.getDate() && month === now.getMonth() && year === now.getFullYear());
            const dow        = new Date(year, month, d).getDay();
            const isWeekend  = dow === 0 || dow === 6;
            const isHoliday  = _renderCfg?.holidays?.includes(d);

            let bgColor = '#fff', textColor = '#111827', borderColor = '#f3f4f6';
            if (isToday)         { bgColor = '#2563eb'; textColor = '#fff';    borderColor = '#2563eb'; }
            else if (isHoliday)  { bgColor = '#fef2f2'; textColor = '#dc2626'; borderColor = '#fecaca'; }
            else if (isWeekend)  { bgColor = '#f9fafb'; textColor = '#6b7280'; }
            if (_pend && !isToday) {
                if (movedHere) { bgColor = '#fff7ed'; borderColor = '#f59e0b'; }
                else if (!isHoliday) borderColor = '#fed7aa';
            } else if (movedHere) borderColor = '#f59e0b';

            const _cellYM       = _renderYM;
            const _hasPlan      = State.planList.some(p => p === _cellYM);
            let hasRoute = false, hasPlanNotLoaded = false;
            if (dayLabel) {
                if (_renderPlan) {
                    hasRoute = _renderStores.some(s => s.days?.includes(dayLabel));
                } else if (_hasPlan) {
                    hasPlanNotLoaded = true;
                }
            }

            const mktsInCell = (dayLabel && _renderPlan) ? (() => {
                // ✅ RPN V0: ชื่อตลาดรายวันจาก RPN (ตัวเดียวกับที่ส่งออก DMS) มาก่อน
                const _rm = _renderCfg?.mode === 'rpn' ? RpnCompat.marketOf(_renderCfg._rpn, dayLabel) : '';
                if (_rm) return [trimMarketName(_rm)];
                // ✅ FIX-F2: เหมือน getDayMarketList — นับเฉพาะร้านที่วันนี้เป็นวันแรก (days[0])
                // ของมัน กันร้าน F2 เอาชื่อตลาดวันแรกไปโผล่ปนในวันที่สอง
                const names = new Set();
                _renderStores.forEach(s => {
                    if (s.days?.[0] === dayLabel && s.marketName)
                        names.add(trimMarketName(s.marketName));
                });
                if (names.size === 0) {
                    const gen = generateDayMarketName(_renderStores, dayLabel);
                    if (gen) names.add(trimMarketName(gen));
                }
                return Array.from(names).filter(Boolean).sort();
            })() : [];
            const mktLabel = mktsInCell[0] || '';
            const mktMore  = mktsInCell.length > 1 ? '+' + (mktsInCell.length - 1) : '';
            const dayNum      = dayLabel ? parseInt(dayLabel.replace('Day ','')) : null;
            const isSameAsDate = true; // ไม่แสดงเลข Day badge
            // ✅ FIX: ส่ง year/month/d ที่คลิกจริงไปด้วยเสมอ แทนการให้ showDaySheet เดาวันที่คืนจาก dayLabel เอง
            // (จำเป็นมากในโหมด weekday ที่ 1 dayLabel ตรงกับหลายวันที่ในเดือนเดียวกัน)
            const clickHandler = dayLabel ? `CalendarCtrl.goToDay('${dayLabel}', ${year}, ${month}, ${d}${movedHere ? `, '${slotLabel}'` : ''})` : '';
            const movedLine    = movedHere ? `<div style="font-size:8.5px;font-weight:900;line-height:1.2;padding:0 4px;border-radius:4px;background:${isToday?'rgba(255,255,255,0.25)':'#f59e0b'};color:#fff;flex-shrink:0;">⇅ จาก D${parseInt(dayLabel.replace(/\D/g,''), 10)}</div>` : '';

            // 📌 งานที่ต้องส่ง — เช็คตามวันที่ปฏิทินจริง ไม่ขึ้นกับว่าสายวิ่งวันนั้นหรือไม่
            const tasksForDay = TaskCtrl.getForDate(new Date(year, month, d));
            const taskLabel   = tasksForDay.length > 1 ? `มีงาน ${tasksForDay.length} อย่าง` : (tasksForDay[0]?.title || '');
            const taskLine    = taskLabel ? `<div style="font-size:8.5px;font-weight:800;line-height:1.3;padding:1px 3px;width:100%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;border-radius:4px;background:${isToday?'rgba(255,255,255,0.22)':'#fffbeb'};color:${isToday?'#fff':'#b45309'};flex-shrink:0;">📌 ${taskLabel}</div>` : '';

            html += `
            <div onclick="${clickHandler}" ${isToday ? 'id="cal-today-cell"' : ''}
                style="border-radius:10px;border:1px solid ${borderColor};background:${bgColor};
                       padding:4px 3px;text-align:center;cursor:${dayLabel ? 'pointer' : 'default'};
                       height:80px;overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:flex-start;
                       gap:2px;transition:background 0.1s;-webkit-tap-highlight-color:rgba(0,0,0,0.08);">
                <div style="font-size:13px;font-weight:${isToday?'900':'700'};color:${textColor};line-height:1.3;flex-shrink:0;">${d}</div>
                ${movedLine}
                ${dayLabel ? `
                ${!isSameAsDate ? `<div style="font-size:9px;font-weight:800;padding:1px 5px;border-radius:5px;background:${isToday?'rgba(255,255,255,0.25)':'#ede9fe'};color:${isToday?'#fff':'#5b21b6'};white-space:nowrap;flex-shrink:0;">${dayLabel.replace('Day ','')}</div>` : ''}
                ${hasRoute ? `<div style="width:5px;height:5px;border-radius:50%;background:${isToday?'#fff':'#2563eb'};flex-shrink:0;"></div>` : hasPlanNotLoaded ? `<div style="width:5px;height:5px;border-radius:50%;background:#d1d5db;flex-shrink:0;"></div>` : ''}
                ${mktLabel ? `<div style="font-size:9px;color:${isToday?'rgba(255,255,255,0.92)':'#1d4ed8'};font-weight:700;line-height:1.3;padding:0 2px;width:100%;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;word-break:normal;overflow-wrap:break-word;flex-shrink:0;">${mktLabel}${mktMore?`<span style="font-size:8px;color:${isToday?'rgba(255,255,255,0.65)':'#93c5fd'}"> ${mktMore}</span>`:''}</div>` : ''}
                ` : (isHoliday ? `<div style="font-size:9px;color:#dc2626;font-weight:700;flex-shrink:0;">หยุด</div>` : '')}
                ${taskLine}
            </div>`;
        }
        container.innerHTML = html;
        if (typeof ReorderReq !== 'undefined') ReorderReq.renderBar();
    },

    goToDay: async (dayLabel, year, month, day, slotLabel) => {
        await CalendarCtrl.showDaySheet(dayLabel, year, month, day);
        // ✅ NEW (2026-10-08): ช่องนี้แสดงตามคำขอจัดลำดับที่รออนุมัติ — บอกให้รู้ว่ายังไม่ใช่แผนจริง
        if (slotLabel) {
            const body = document.getElementById('cal-day-sheet-body');
            const note = `<div style="margin:6px 20px 10px;padding:9px 12px;border-radius:12px;background:#fff7ed;border:1px solid #fdba74;font-size:12px;font-weight:700;color:#9a3412;">
                ⏳ ตามคำขอจัดลำดับ (รออนุมัติ) — ตลาดนี้ย้ายมาจาก D${parseInt(dayLabel.replace(/\D/g, ''), 10)} มาแทน D${parseInt(slotLabel.replace(/\D/g, ''), 10)} · ยังไม่ใช่แผนจริงจนกว่าแอดมินอนุมัติ</div>`;
            if (body) { const ref = body.children[1]; if (ref) ref.insertAdjacentHTML('beforebegin', note); else body.insertAdjacentHTML('beforeend', note); }
        }
    },

    navigateToDay: async (dayLabel, market) => {
        CalendarCtrl.closePopup();
        CalendarCtrl.closeDaySheet();
        const _calYM = `${CalendarCtrl._year}_${String(CalendarCtrl._month+1).padStart(2,'0')}`;
        if (_calYM !== (State.activePlanYM || '')) {
            const _pk = State.planList.find(p => p === _calYM);
            if (_pk) {
                // ✅ UX-FIX-8: await ให้เสร็จก่อน render — ป้องกัน race condition แสดงร้านผิดเดือน
                showSalesToast('⏳ กำลังโหลดข้อมูลเดือนนี้...');
                await App.switchToPlan(_pk);
            }
        }
        State.currentDay       = dayLabel;
        State._filterMarket    = market || '';
        const el = document.getElementById('day-select');
        if (el) el.value = dayLabel;
        Processor.syncDayLabel(market);
        State.mapNeedsFit = true;
        Processor.routeList();
        UI.switchTab('route');
        const mkts = getDayMarketList(dayLabel, CalendarCtrl._month, CalendarCtrl._year);
        showSalesToast('📅 ' + (market || (mkts[0] || dayLabel)));
    },

    showDaySheet: async (dayLabel, clickYear, clickMonth, clickDay) => {
        const _calYM = `${CalendarCtrl._year}_${String(CalendarCtrl._month+1).padStart(2,'0')}`;
        if (_calYM !== (State.activePlanYM || '')) {
            const _pk = State.planList.find(p => p === _calYM);
            if (_pk) await App.switchToPlan(_pk);
        }
        await TaskCtrl.loadAll(); // เบามาก แคชไว้แล้วส่วนใหญ่ — เผื่อกรณีเปิด day sheet เร็วกว่าโหลดเสร็จ
        const _sy = CalendarCtrl._year, _sm = CalendarCtrl._month;

        // ✅ FIX-SUP: Supervisor ที่เลือกสายแล้ว → ใช้เฉพาะร้านในสายนั้น
        // ไม่ใช้ State.allStores ซึ่งรวมทุกสาย
        const _activeStores = (App.isSupervisor() && SupervisorUI._selectedRoute)
            ? (State.allRoutes[SupervisorUI._selectedRoute] || State.allStores)
            : State.allStores;

        // ✅ FIX-F2: นับเฉพาะร้านที่วันนี้เป็นวันแรก (days[0]) ของมัน — เหมือน getDayMarketList
        const mkts       = (() => {
            // ✅ RPN V0: ชื่อตลาดรายวันจาก RPN มาก่อน
            const _rm = RpnCompat.marketOf(RpnCompat.active(_sy, _sm), dayLabel);
            if (_rm) return [trimMarketName(_rm)];
            const names = new Set();
            _activeStores.forEach(s => {
                if (s.days?.[0] === dayLabel && s.marketName)
                    names.add(trimMarketName(s.marketName));
            });
            if (names.size === 0) {
                const gen = generateDayMarketName(_activeStores, dayLabel);
                if (gen) names.add(trimMarketName(gen));
            }
            return Array.from(names).filter(Boolean).sort();
        })();
        const storeCount = _activeStores.filter(s => s.days?.includes(dayLabel)).length;

        // ✅ FIX: ใช้วันที่ที่คลิกจริงถ้ามีส่งมา (แม่นยำทุกโหมดปฏิทิน รวมถึง weekday ที่ 1 dayLabel
        // ตรงกับหลายวันที่ในเดือนเดียวกัน) — ก่อนหน้านี้เดาวันที่จากตัวเลขใน dayLabel ตรงๆ ซึ่งผิด
        // ทันทีที่ไม่ใช่โหมด date/default (ดู CalendarCtrl.getDateFromDay)
        // เผื่อกรณีถูกเรียกโดยไม่มี context วันที่ (ไม่ควรเกิดจาก UI ปกติ) ให้ fallback ไปที่ getDateFromDay()
        let sheetDate;
        if (Number.isInteger(clickDay)) {
            sheetDate = new Date(clickYear, clickMonth, clickDay);
        } else {
            const _resolvedDay = CalendarCtrl.getDateFromDay(dayLabel);
            if (_resolvedDay) {
                sheetDate = new Date(_sy, _sm, _resolvedDay);
            } else {
                console.warn('CalendarCtrl.showDaySheet: ไม่ทราบวันที่แน่ชัดของ', dayLabel, '(โหมด weekday ต้องส่ง clickDay มาด้วยเสมอ) — ใช้วันที่ 1 ของเดือนแทนชั่วคราว');
                sheetDate = new Date(_sy, _sm, 1);
            }
        }
        const dateStr    = sheetDate.toLocaleDateString('th-TH', {weekday:'long',day:'numeric',month:'long'});
        const dayTasks   = TaskCtrl.getForDate(sheetDate);
        const taskSection = dayTasks.length ? `
        <div style="margin:0 20px 14px;background:#fffbeb;border:1px solid #fde68a;border-radius:14px;padding:12px 14px;">
            <div style="font-size:12px;font-weight:900;color:#92400e;margin-bottom:6px;">📌 งานที่ต้องส่งวันนี้</div>
            <div style="display:flex;flex-direction:column;gap:6px;">
                ${dayTasks.map(t => `
                <div>
                    <div style="font-size:13px;font-weight:800;color:#78350f;line-height:1.3;">• ${t.title}</div>
                    ${t.desc ? `<div style="font-size:11px;color:#92400e;margin-left:12px;margin-top:1px;line-height:1.3;">${t.desc}</div>` : ''}
                </div>`).join('')}
            </div>
        </div>` : '';

        let sheet = document.getElementById('cal-day-sheet');
        if (!sheet) {
            sheet = document.createElement('div');
            sheet.id = 'cal-day-sheet';
            sheet.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;align-items:flex-end;justify-content:center;';
            sheet.innerHTML = '<div id="cal-day-sheet-bg" style="position:absolute;inset:0;background:rgba(0,0,0,0.5);" onclick="CalendarCtrl.closeDaySheet()"></div><div id="cal-day-sheet-body" style="position:relative;background:#fff;border-radius:20px 20px 0 0;width:100%;max-width:480px;max-height:70vh;overflow-y:auto;transform:translateY(100%);transition:transform 0.3s cubic-bezier(0.4,0,0.2,1);padding:0 0 32px;"></div>';
            document.body.appendChild(sheet);
        }
        const body = document.getElementById('cal-day-sheet-body');
        body.innerHTML = `<div style="display:flex;justify-content:center;padding:10px 0 6px;"><div style="width:40px;height:4px;border-radius:2px;background:#e5e7eb;"></div></div>
        <div style="padding:4px 20px 14px;"><div style="font-size:11px;color:#6b7280;font-weight:600;">${dateStr}</div><div style="font-size:18px;font-weight:900;color:#111827;margin-top:2px;">${storeCount} ร้านค้า</div></div>
        <div style="height:1px;background:#f3f4f6;margin:0 20px 12px;"></div>
        ${taskSection}
        <div style="padding:0 16px;">
            <button onclick="CalendarCtrl.navigateToDay('${dayLabel}','')" style="width:100%;padding:13px;border-radius:14px;border:none;background:#2563eb;color:#fff;font-size:15px;font-weight:800;cursor:pointer;margin-bottom:12px;">📋 ดูคิวงานทั้งหมด ${storeCount} ร้าน</button>
            ${mkts.length > 0 ? `<div style="font-size:11px;font-weight:800;color:#6b7280;margin-bottom:8px;padding:0 4px;">เลือกตลาด</div><div style="display:flex;flex-direction:column;gap:8px;">${mkts.map(mkt => {
                // ✅ FIX-F2: ถ้าวันนี้มีตลาดเดียว นับร้านทั้งหมดของวันนี้ตรงๆ (รวมร้าน F2 ที่มาวันนี้
                // เป็นวันที่สอง ซึ่ง marketName ในช่องตัวเองยังผูกกับวันแรกอยู่ เทียบชื่อไม่ตรง) —
                // เทียบชื่อแบบเดิมเฉพาะตอนวันนี้มีมากกว่า 1 ตลาดจริงๆ เท่านั้น
                const cnt = (mkts.length === 1)
                    ? storeCount
                    : _activeStores.filter(s => s.days?.includes(dayLabel) && trimMarketName(s.marketName) === mkt).length;
                return `<button onclick="CalendarCtrl.navigateToDay('${dayLabel}','${mkt.replace(/'/g,"\\'")}')\" style="width:100%;padding:12px 16px;border-radius:14px;border:1.5px solid #e5e7eb;background:#f9fafb;display:flex;justify-content:space-between;align-items:center;cursor:pointer;font-family:inherit;"><span style="font-size:14px;font-weight:700;color:#111827;">🏪 ${mkt}</span><span style="font-size:12px;font-weight:800;color:#6b7280;background:#e5e7eb;padding:3px 12px;border-radius:20px;">${cnt} ร้าน</span></button>`;
            }).join('')}</div>` : '<div style="text-align:center;color:#9ca3af;font-size:13px;padding:16px 0;">ไม่มีข้อมูลตลาด</div>'}
            <div style="display:flex;align-items:baseline;justify-content:space-between;margin:18px 4px 10px;">
                <div style="font-size:13px;font-weight:900;color:#111827;">📈 ยอดขายรายเดือน</div>
                <div style="font-size:10px;color:#9ca3af;font-weight:700;">ร้านค้าชุดเดียวกับวันนี้ · ${storeCount} ร้าน</div>
            </div>
            <div id="cal-month-summary">
                <div style="text-align:center;color:#9ca3af;font-size:12px;padding:20px 0;">⏳ กำลังโหลด...</div>
            </div>
        </div>`;
        requestAnimationFrame(() => { body.style.transform = 'translateY(0)'; });

        // ✅ โหลดสรุปยอดขายรายเดือนแบบ async แยกจากส่วนอื่น — ไม่บล็อกการเปิด sheet
        // ขอบเขต: เฉพาะ "ชุดร้านค้าของวันนี้" เท่านั้น (ไม่ใช่ทั้งสาย/ทั้งเดือน)
        const dayStoreIds = new Set(
            _activeStores.filter(s => s.days?.includes(dayLabel)).map(s => String(s.id).trim())
        );
        CalendarCtrl._renderMonthSummary(dayStoreIds);
    },

    // ─── สี badge/แถบ ASO ตามเปอร์เซ็นต์ความครอบคลุม ──────────────────────
    _asoColors: (pct) => {
        if (pct >= 80) return { text: '#059669', bg: '#d1fae5', bar: '#10b981' };
        if (pct >= 50) return { text: '#d97706', bg: '#fef3c7', bar: '#f59e0b' };
        return { text: '#dc2626', bg: '#fee2e2', bar: '#ef4444' };
    },

    // ─── สรุปยอดขายรายเดือนของ "ชุดร้านค้าวันนี้" (ต่อจากส่วนเลือกตลาด) ────────
    _renderMonthSummary: async (dayStoreIds) => {
        const routeCode = (App.isSupervisor() && SupervisorUI._selectedRoute)
            ? SupervisorUI._selectedRoute
            : State.myRoute;

        const container = () => document.getElementById('cal-month-summary');
        const showMsg = (icon, text) => {
            if (container()) container().innerHTML = `<div style="text-align:center;color:#9ca3af;font-size:12px;padding:20px 0;">${icon} ${text}</div>`;
        };

        if (App.isSupervisor() && !SupervisorUI._selectedRoute) {
            showMsg('🚚', 'เลือกสายก่อนเพื่อดูสรุปยอดขาย');
            return;
        }
        if (!routeCode || !dayStoreIds.size || typeof SalesDashboard === 'undefined') {
            showMsg('—', 'ไม่พบข้อมูลสาย');
            return;
        }

        try {
            await SalesDashboard._waitForYmKeyMap();
            const months = Object.keys(SalesDashboard._ymKeyMap || {}).sort().reverse().slice(0, 3);
            if (!container()) return; // ผู้ใช้ปิด sheet ไปแล้วระหว่างรอ

            if (!months.length) { showMsg('📭', 'ไม่มีข้อมูลยอดขาย'); return; }

            const results = await Promise.all(
                months.map(ym => SalesDashboard.calcRouteMonthSummary(routeCode, ym, dayStoreIds))
            );
            if (!container()) return;

            const fmtB = n => Math.round(n).toLocaleString('th-TH');
            const cards = months.map((ym, i) => {
                const r = results[i];
                if (!r) return ''; // เดือนที่ไม่มียอด — ซ่อนการ์ดทิ้ง
                const [y, m] = ym.split('_');
                const label = new Date(+y, +m - 1, 1).toLocaleDateString('th-TH', { year: 'numeric', month: 'long' });
                const c = CalendarCtrl._asoColors(r.asoPct);
                return `
                <div style="background:#fff;border:1px solid #eef0f3;border-radius:16px;padding:14px 16px;margin-bottom:10px;box-shadow:0 1px 2px rgba(17,24,39,0.04);">
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
                        <span style="font-size:13px;font-weight:900;color:#111827;">${label}</span>
                        <span style="font-size:11px;font-weight:800;padding:3px 10px;border-radius:20px;background:${c.bg};color:${c.text};">ASO ${r.asoPct}%</span>
                    </div>
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                        <div style="background:#f9fafb;border-radius:10px;padding:9px 11px;">
                            <div style="font-size:9px;color:#9ca3af;font-weight:800;margin-bottom:3px;">💰 ยอดขาย</div>
                            <div style="font-size:15px;font-weight:900;color:#111827;">${fmtB(r.vol)}</div>
                        </div>
                        <div style="background:#f9fafb;border-radius:10px;padding:9px 11px;">
                            <div style="font-size:9px;color:#9ca3af;font-weight:800;margin-bottom:3px;">📊 VPO</div>
                            <div style="font-size:15px;font-weight:900;color:#111827;">${fmtB(r.vpo)}</div>
                        </div>
                        <div style="background:#f9fafb;border-radius:10px;padding:9px 11px;">
                            <div style="font-size:9px;color:#9ca3af;font-weight:800;margin-bottom:3px;">🏪 ASO</div>
                            <div style="font-size:15px;font-weight:900;color:#111827;">${r.aso}<span style="font-size:11px;font-weight:700;color:#9ca3af;">/${r.totalStores}</span></div>
                            <div style="background:#e5e7eb;border-radius:99px;height:4px;margin-top:6px;overflow:hidden;"><div style="background:${c.bar};height:4px;width:${r.asoPct}%;border-radius:99px;"></div></div>
                        </div>
                        <div style="background:#f9fafb;border-radius:10px;padding:9px 11px;">
                            <div style="font-size:9px;color:#9ca3af;font-weight:800;margin-bottom:3px;">📦 SKU</div>
                            <div style="font-size:15px;font-weight:900;color:#111827;">${r.sku}</div>
                        </div>
                    </div>
                </div>`;
            }).join('');

            container().innerHTML = cards || '<div style="text-align:center;color:#9ca3af;font-size:12px;padding:20px 0;">📭 ไม่มีข้อมูลยอดขาย</div>';
        } catch (e) {
            console.warn('CalendarCtrl._renderMonthSummary:', e);
            showMsg('⚠️', 'โหลดข้อมูลไม่สำเร็จ');
        }
    },

    closeDaySheet: () => {
        const body = document.getElementById('cal-day-sheet-body');
        if (body) body.style.transform = 'translateY(100%)';
        setTimeout(() => { document.getElementById('cal-day-sheet')?.remove(); }, 320);
    },

    prevMonth: () => {
        CalendarCtrl._month--;
        if (CalendarCtrl._month < 0) { CalendarCtrl._month = 11; CalendarCtrl._year--; }
        CalendarCtrl.render();
        CalendarCtrl._bgLoadMonth();
    },

    nextMonth: () => {
        CalendarCtrl._month++;
        if (CalendarCtrl._month > 11) { CalendarCtrl._month = 0; CalendarCtrl._year++; }
        CalendarCtrl.render();
        CalendarCtrl._bgLoadMonth();
    },

    // โหลด planCache เดือนปัจจุบัน background ถ้ายังไม่มี
    _bgLoadMonth: () => {
        const ym = `${CalendarCtrl._year}_${String(CalendarCtrl._month+1).padStart(2,'0')}`;
        if (State.planCache[ym]?._ok) return;
        if (!State.planList.includes(ym)) return;
        const _loader = App.isSupervisor() ? App.loadPlanDataForSup : App.loadPlanData;
        _loader(ym).then(() => CalendarCtrl.render()).catch((e) => console.warn('[App] โหลดปฏิทินเดือน', ym, 'ไม่สำเร็จ:', e));
    },

    openPopup: () => {
        const popup = document.getElementById('calendar-popup');
        const sheet = document.getElementById('calendar-popup-sheet');
        if (!popup || !sheet) return;
        const now = new Date();
        CalendarCtrl._year  = now.getFullYear();
        CalendarCtrl._month = now.getMonth();
        // seed cache ด้วยข้อมูลปัจจุบัน
        const _curYM = State.activePlanYM || '';
        if (_curYM && State.allStores.length > 0 && !State.planCache[_curYM]?._ok) {
            // ✅ FIX (2026-09-05): ใส่ routeOverrides ที่เก็บไว้ตอนโหลดแอปด้วย (เช่นเดียวกับ 2 จุดข้างบน)
            State.planCache[_curYM] = { stores: State.allStores, calendarConfig: State.calendarConfig, ym: _curYM, _ok: true, routeOverrides: State.activeRouteOverrides || {}, routeRpn: State.activeRouteRpn || {} };
        }
        CalendarCtrl.render();
        popup.style.display = 'block';
        requestAnimationFrame(() => {
            sheet.style.transform = 'translateY(0)';
            setTimeout(() => {
                document.getElementById('cal-today-cell')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }, 350);
        });
        // โหลดเดือนอื่น background (non-blocking)
        if (State.planList?.length > 0) {
            const _loader = App.isSupervisor() ? App.loadPlanDataForSup : App.loadPlanData;
            Promise.all(State.planList.map(ym => _loader(ym).catch((e) => console.warn('[App] preload เดือน', ym, 'ไม่สำเร็จ:', e))))
                .then(() => CalendarCtrl.render());
        }
        // โหลด "งานที่ต้องส่ง" background — โหลดครั้งเดียว cache ไว้ แล้ว re-render กริดให้ขึ้นบรรทัด 📌
        TaskCtrl.loadAll().then(() => CalendarCtrl.render());
    },

    closePopup: (e) => {
        const sheet = document.getElementById('calendar-popup-sheet');
        const popup = document.getElementById('calendar-popup');
        if (e && sheet?.contains(e.target)) return;
        if (sheet) sheet.style.transform = 'translateY(100%)';
        setTimeout(() => { if (popup) popup.style.display = 'none'; }, 300);
    },
};

// ─── MapCtrl ──────────────────────────────────────────────────────────────
const MapCtrl = {
    initAndDraw: () => {
        const mapEl = document.getElementById('map');
        const fitBtn = document.getElementById('btn-fit-map');
        if (fitBtn) fitBtn.classList.remove('hidden');
        if (!map && mapEl) {
            map = L.map('map', { zoomControl: false, rotate: true, rotateControl: false }).setView([14.4745, 100.1222], 10);
            MapCtrl._initRotateUI();
            L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png').addTo(map);
        }
        setTimeout(() => { if (map) { map.invalidateSize(); MapCtrl.drawMap(); MapCtrl.addGpsButton(); } }, 300);
    },

    drawMap: () => {
        if (!map) return;
        if (markerClusterGroup) map.removeLayer(markerClusterGroup);
        mapMarkers = [];

        markerClusterGroup = L.layerGroup();
        const list = State.allStores
            .filter(s => s.days.includes(State.currentDay))
            .sort((a, b) => (a.seqs?.[State.currentDay] || 999) - (b.seqs?.[State.currentDay] || 999));

        list.forEach((s, i) => {
            const seq  = s.seqs?.[State.currentDay] || i + 1;
            const icon = L.divIcon({
                html: `<div style="position:relative;display:inline-block;">
                    <svg viewBox="0 0 24 24" width="30" height="40" style="filter:drop-shadow(0px 2px 3px rgba(0,0,0,0.3));overflow:visible;">
                        <path d="M12 0C7 0 3 4 3 9c0 7 9 15 9 15s9-8 9-15c0-5-4-9-9-9z" fill="#2563eb" stroke="#fff" stroke-width="2"/>
                        <circle cx="12" cy="9" r="7" fill="#fff"/>
                        <text x="12" y="13" font-size="10" font-weight="900" fill="#000" text-anchor="middle">${seq}</text>
                    </svg>
                    <div style="position:absolute;bottom:42px;left:50%;transform:translateX(-50%);white-space:nowrap;font-size:10px;font-weight:700;color:#111827;text-shadow:0 0 3px #fff,0 0 3px #fff,0 0 3px #fff,0 0 4px #fff;pointer-events:none;line-height:1.2;max-width:80px;text-align:center;overflow:hidden;text-overflow:ellipsis;">${s.name}</div>
                </div>`,
                className: '', iconSize: [30,40], iconAnchor: [15,40], popupAnchor: [0,-40],
            });
            const m = L.marker([s.lat, s.lng], { icon })
                .bindPopup(
                    `<div class="text-center pb-1"><b class="text-xs">${s.name}</b><br><button onclick="UI.openModal('${s.id}')" class="bg-gray-100 text-gray-700 px-3 py-1 rounded border mt-1 text-[10px] font-bold shadow-sm">ดูข้อมูล</button></div>`,
                    { closeButton: false }
                );
            markerClusterGroup.addLayer(m);
            mapMarkers.push(m);
        });

        map.addLayer(markerClusterGroup);
        if (State.mapNeedsFit) { MapCtrl.fitBounds(); State.mapNeedsFit = false; }
    },

    fitBounds:      () => { if (mapMarkers.length && map) map.fitBounds(new L.featureGroup(mapMarkers).getBounds(), { padding: [30,30] }); },

    _currentBearing: 0,

    _initRotateUI: () => {
        if (document.getElementById('rotate-ui')) return;
        const mapEl = document.getElementById('map');
        if (!mapEl) return;
        mapEl.style.position = 'relative';
        const ui = document.createElement('div');
        ui.id = 'rotate-ui';
        ui.style.cssText = 'position:absolute;top:10px;right:10px;z-index:999;display:flex;flex-direction:column;align-items:center;gap:6px;';
        ui.innerHTML = `
            <div id="compass-ring" onclick="MapCtrl.resetBearing()"
                style="width:44px;height:44px;border-radius:50%;background:rgba(31,41,55,0.92);border:2px solid rgba(255,255,255,0.15);display:flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,0.4);">
                <svg id="compass-svg" width="28" height="28" viewBox="0 0 28 28">
                    <polygon points="14,3 17,14 14,12 11,14" fill="#ef4444"/>
                    <polygon points="14,25 17,14 14,16 11,14" fill="#e5e7eb"/>
                    <circle cx="14" cy="14" r="2" fill="white"/>
                </svg>
            </div>
            <button onclick="MapCtrl.rotateDelta(-45)" style="width:36px;height:36px;border-radius:50%;background:rgba(31,41,55,0.92);border:2px solid rgba(255,255,255,0.1);color:#fff;font-size:16px;cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(0,0,0,0.3);">↺</button>
            <button onclick="MapCtrl.rotateDelta(45)"  style="width:36px;height:36px;border-radius:50%;background:rgba(31,41,55,0.92);border:2px solid rgba(255,255,255,0.1);color:#fff;font-size:16px;cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(0,0,0,0.3);">↻</button>`;
        mapEl.appendChild(ui);
        MapCtrl._initPinchRotate();
    },

    _initPinchRotate: () => {
        const mapEl = document.getElementById('map');
        if (!mapEl) return;
        let t1 = null, t2 = null, startAngle = 0, startBearing = 0;
        const getAngle = (a, b) => Math.atan2(b.clientY - a.clientY, b.clientX - a.clientX) * 180 / Math.PI;
        mapEl.addEventListener('touchstart', e => {
            if (e.touches.length === 2) {
                t1 = e.touches[0]; t2 = e.touches[1];
                startAngle   = getAngle(t1, t2);
                startBearing = MapCtrl._currentBearing;
                e.preventDefault();
            }
        }, { passive: false });
        mapEl.addEventListener('touchmove', e => {
            if (e.touches.length === 2 && t1 && t2) {
                const cur   = getAngle(e.touches[0], e.touches[1]);
                const delta = cur - startAngle;
                MapCtrl.setBearing(startBearing + delta);
            }
        }, { passive: false });
        mapEl.addEventListener('touchend', () => { t1 = null; t2 = null; });
    },

    setBearing: (deg) => {
        MapCtrl._currentBearing = ((deg % 360) + 360) % 360;
        if (map?.setBearing) map.setBearing(MapCtrl._currentBearing);
        const svg = document.getElementById('compass-svg');
        if (svg) svg.style.transform = `rotate(${MapCtrl._currentBearing}deg)`;
    },

    rotateDelta:  (deg) => MapCtrl.setBearing(MapCtrl._currentBearing + deg),
    resetBearing: ()    => MapCtrl.setBearing(0),

    addGpsButton: () => {
        const existing = document.getElementById('gps-btn');
        if (existing) return;
        const mapEl = document.getElementById('map');
        if (!mapEl) return;
        const btn = document.createElement('button');
        btn.id    = 'gps-btn';
        btn.style.cssText = 'position:absolute;bottom:80px;right:10px;z-index:999;background:#374151;color:#fff;border:none;border-radius:12px;padding:10px 14px;font-size:12px;font-weight:700;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,0.3);font-family:inherit;';
        btn.innerHTML     = '📍 ดูตำแหน่งฉัน';
        btn.onclick       = GPS.toggle;
        mapEl.appendChild(btn);
    },
};

// ✅ FIX (2026-09-14): ตัด Resizer ออก — หา #resize-handle ซึ่งไม่มีอยู่จริงใน sales.html เลย
// (ตัว resizer จริงที่ใช้งานอยู่คือ #resizer/#resizer-pill ผูกกับ initResizer() ที่ฝังใน sales.html เอง)
// Resizer.init() เดิมจึงเป็น no-op เงียบๆ ทุกครั้งที่โหลดหน้า ไม่มีผลอะไรเลย

// ─── SupervisorUI ─────────────────────────────────────────────────────────
const SupervisorUI = {
    _selectedRoute: null,

    init: () => {
        SupervisorUI.renderRouteGrid();
        SupervisorUI.renderStoreList();
        if (typeof SalesDashboard !== 'undefined') SalesDashboard.initSupervisor?.();
    },

    // render all-store-list ตามสายที่เลือก (ถ้าไม่เลือก = ทุกสาย)
    renderStoreList: () => {
        const el = document.getElementById('all-store-list');
        if (!el) return;

        const selected = SupervisorUI._selectedRoute;
        // ยังไม่เลือกสาย → ไม่แสดงร้าน (tab route จะแสดง grid แทน)
        if (!selected) {
            el.innerHTML = '<p style="text-align:center;color:#9ca3af;padding:32px 16px;font-size:13px;">กรุณาเลือกสายวิ่งก่อนครับ</p>';
            return;
        }
        const stores = State.allRoutes[selected] || [];

        // header บอกว่ากำลังดูสายไหน
        const header = selected ? `
            <div style="display:flex;align-items:center;gap:8px;padding:8px 14px;background:#f8fafc;border-radius:12px;margin-bottom:10px;cursor:pointer;"
                onclick="SupervisorUI.clearRoute()">
                <span style="color:#9ca3af;font-size:12px;font-weight:700;">← กลับ · เลือกสายใหม่</span>
                <span style="background:${/C\d/.test(selected)?'#ede9fe':'#dbeafe'};color:${/C\d/.test(selected)?'#7c3aed':'#2563eb'};font-size:11px;font-weight:900;padding:2px 10px;border-radius:8px;">${selected}</span>
                <span style="font-size:11px;color:#6b7280;font-weight:700;">${stores.length} ร้าน</span>
            </div>` : '';

        const html = stores.map(s => {
            const routeId = Object.keys(State.allRoutes).find(r =>
                (State.allRoutes[r] || []).some(x => x.id === s.id)
            ) || '';
            const routeBadge = !selected && routeId ? `
                <span style="font-size:9px;font-weight:900;padding:1px 6px;border-radius:6px;background:${/C\d/.test(routeId)?'#ede9fe':'#dbeafe'};color:${/C\d/.test(routeId)?'#7c3aed':'#2563eb'};">${routeId}</span>` : '';
            return `<div onclick="UI.openModal('${s.id}')"
                data-search="${s.id.toLowerCase()} ${s.name.toLowerCase()} ${(s.marketName||'').toLowerCase()} ${routeId.toLowerCase()}"
                style="background:#fff;border-radius:14px;border:1px solid #e5e7eb;padding:11px 14px;display:flex;justify-content:space-between;align-items:center;cursor:pointer;margin-bottom:6px;">
                <div style="flex:1;min-width:0;margin-right:8px;">
                    <div style="font-weight:800;font-size:13px;color:#111827;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${s.name}</div>
                    <div style="font-size:10px;color:#9ca3af;font-family:monospace;margin-top:2px;">${s.id} ${routeBadge}</div>
                </div>
            </div>`;
        }).join('');

        el.innerHTML = header + (html || '<p style="text-align:center;color:#9ca3af;padding:24px;font-size:13px;">ไม่พบร้านค้า</p>');
    },

    renderRouteGrid: () => {
        const container = document.getElementById('route-store-list');
        if (!container) return;
        SupervisorUI._showDayBar(false);

        const routes = [...State.routeList].sort((a,b) => a.localeCompare(b,'th',{numeric:true}));
        if (!routes.length) {
            container.innerHTML = '<p style="text-align:center;color:#9ca3af;padding:24px;font-size:13px;">ไม่พบสายวิ่ง</p>';
            return;
        }

        const cRoutes     = routes.filter(r => /C\d/.test(r));
        const vRoutes     = routes.filter(r => /V\d/.test(r));
        const otherRoutes = routes.filter(r => !/[CV]\d/.test(r));

        const renderGroup = (title, color, bg, list) => {
            if (!list.length) return '';
            const cards = list.map(r => {
                const stores = State.allRoutes[r] || [];
                const icon   = /C\d/.test(r) ? '💳' : /V\d/.test(r) ? '🚐' : '📦';
                const active = SupervisorUI._selectedRoute === r;
                return `
                <div onclick="SupervisorUI.selectRoute('${r}')"
                    style="background:${active ? color : '#fff'};border:2px solid ${active ? color : '#e5e7eb'};
                           border-radius:16px;padding:14px 12px;cursor:pointer;
                           box-shadow:${active ? '0 4px 12px '+color+'44' : '0 1px 4px rgba(0,0,0,0.06)'};
                           transition:all 0.15s;text-align:center;">
                    <div style="font-size:18px;margin-bottom:4px;">${icon}</div>
                    <div style="font-size:11px;font-weight:900;color:${active ? '#fff' : color};">${r}</div>
                    <div style="font-size:18px;font-weight:900;color:${active ? '#fff' : '#111827'};line-height:1.2;margin-top:2px;">${stores.length}</div>
                    <div style="font-size:9px;color:${active ? 'rgba(255,255,255,0.8)' : '#9ca3af'};margin-top:1px;">ร้าน</div>
                </div>`;
            }).join('');
            return `
            <div style="margin-bottom:16px;">
                <div style="font-size:11px;font-weight:800;color:${color};margin-bottom:8px;padding:0 2px;">${title}</div>
                <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;">${cards}</div>
            </div>`;
        };

        const backBtn = SupervisorUI._selectedRoute ? `
        <div onclick="SupervisorUI.clearRoute()"
            style="display:flex;align-items:center;gap:8px;padding:9px 14px;background:#f1f5f9;border-radius:12px;cursor:pointer;margin-bottom:12px;font-weight:700;font-size:12px;color:#374151;">
            ← กลับ · เลือกสายใหม่
        </div>` : '';

        container.innerHTML = backBtn
            + `<div style="font-size:11px;color:#9ca3af;font-weight:600;text-align:center;padding:6px 0 12px;">
                แตะสายวิ่งเพื่อดูรายละเอียดและแผนที่
               </div>`
            + renderGroup('💳 Credit (C)', '#7c3aed', '#ede9fe', cRoutes)
            + renderGroup('🚐 Van (V)',    '#2563eb', '#dbeafe', vRoutes)
            + renderGroup('📦 อื่นๆ',      '#374151', '#f3f4f6', otherRoutes);
    },

    selectRoute: (routeId) => {
        SupervisorUI._selectedRoute = routeId;
        State.allStores   = State.allRoutes[routeId] || [];
        State.myRoute     = routeId;
        State.currentDay  = '';
        State.mapNeedsFit = true;
        Processor.setupRoute();
        SupervisorUI._showDayBar(true);
        SupervisorUI._injectBackBtn(routeId);
        // ✅ แค่ switch ไป tab คิวงาน + render แผนที่
        // ร้านค้า tab แยกอิสระ ไม่เกี่ยวกันเลย
        UI.switchTab('route');
    },

    _injectBackBtn: (routeId) => {
        document.getElementById('sup-back-btn')?.remove();
        const splitContainer = document.getElementById('split-container');
        if (!splitContainer) return;
        const btn    = document.createElement('div');
        btn.id       = 'sup-back-btn';
        btn.onclick  = SupervisorUI.clearRoute;
        btn.style.cssText = 'display:flex;align-items:center;gap:8px;padding:8px 14px;background:#f8fafc;border-bottom:1px solid #e5e7eb;cursor:pointer;font-weight:700;font-size:12px;color:#374151;flex-shrink:0;z-index:30;';
        const isC        = /C\d/.test(routeId);
        const badgeColor = isC ? '#7c3aed' : '#2563eb';
        const badgeBg    = isC ? '#ede9fe' : '#dbeafe';
        btn.innerHTML = `<span style="font-size:14px;">←</span><span style="color:#9ca3af;">กลับ · เลือกสายใหม่</span><span style="background:${badgeBg};color:${badgeColor};font-size:10px;font-weight:900;padding:2px 10px;border-radius:8px;">${routeId}</span>`;
        splitContainer.parentElement.insertBefore(btn, splitContainer);
    },

    clearRoute: () => {
        SupervisorUI._selectedRoute = null;
        State.allStores  = [];
        State.myRoute    = Auth.getSession()?.username || '';
        State.currentDay = '';
        SupervisorUI._showDayBar(false);
        SupervisorUI.renderStoreList(); // reset กลับเป็นทุกสาย
        document.getElementById('sup-back-btn')?.remove();
        const c = document.getElementById('route-store-list');
        if (c) c.innerHTML = '';
        mapMarkers.forEach(m => { try { m.remove(); } catch(e){} });
        mapMarkers = [];
        UI.switchTab('route');
    },

    _showDayBar: (show) => {
        const dayBar = document.getElementById('day-select')?.closest('div[style*="border-bottom"]');
        if (dayBar) dayBar.style.display = show ? 'flex' : 'none';
        const editBtn = document.getElementById('edit-order-btn');
        if (editBtn) editBtn.style.display = show ? 'block' : 'none';
        if (!show) RouteNav.syncButton(0);
        const confBtn = document.getElementById('confirm-order-btn');
        if (confBtn) confBtn.style.display = 'none';
    },

    handleDrag: () => {
        const routeId = SupervisorUI._selectedRoute;
        if (!routeId) return;

        // ✅ UX-FIX-4: ป้องกัน path plans/undefined/routes/...
        if (!State.activePlanYM) {
            showSalesToast('⚠️ ระบบยังโหลดไม่เสร็จ กรุณารอสักครู่', true);
            return;
        }
        const items   = document.querySelectorAll('#route-store-list > .store-item');
        const updated = [...State.allStores];
        items.forEach((item, index) => {
            const id     = item.getAttribute('data-id');
            const target = updated.find(s => s.id === id);
            if (target) { if (!target.seqs) target.seqs = {}; target.seqs[State.currentDay] = index + 1; }
        });
        State.allRoutes[routeId] = updated;

        const centerMatch = routeId.match(/^(\d+)/);
        const centerDocId = centerMatch ? (centerMatch[1] + '_main') : 'v1_main';

        let _writeRef;
        // ✅ ระบบใหม่: บันทึกไปที่ plans/{ym}/routes/{routeId}
        _writeRef = db.collection('appData').doc(centerDocId)
            .collection('plans').doc(State.activePlanYM)
            .collection('routes').doc(routeId);
        // ✅ BUGFIX (2026-08-29): merge:true — ดู comment เดียวกันด้านบน (จุดลากสลับลำดับของ
        // สายตัวเอง) จุดนี้คือ Supervisor/ASM ดูสายลูกทีมแล้วลากสลับลำดับแทน มีปัญหาเดียวกัน
        // ✅ NEW: รีเซ็ตสถานะ "ยืนยันรับสายวิ่ง" ของสายที่ถูกแก้ไขด้วย
        // ✅ RPN V0: ใส่ร้าน "ออกจากแผน" ที่ซ่อนไว้คืนก่อนเขียน (ดู RpnCompat)
        _writeRef.set({
            stores: RpnCompat.restore(State.activePlanYM, routeId, updated),
            confirmedBy: firebase.firestore.FieldValue.delete(),
            confirmedAt: firebase.firestore.FieldValue.delete(),
        }, { merge: true })
            .then(() => showSalesToast('✅ บันทึกลำดับเรียบร้อย'))
            .catch(e  => showSalesToast('❌ บันทึกไม่สำเร็จ: ' + e.message, true));
    },
};

// ==========================================
// 🎉 ActivityCtrl — กิจกรรมส่งเสริมการขาย (Campaign โหมด "ระบุร้านเอง")
// แสดงเฉพาะ Campaign ที่ scopeMode === 'custom' — มีรายชื่อร้านเข้าร่วมเจาะจง
// ==========================================
const ActivityCtrl = {
    _campaigns: [],
    _loaded: false,
    _activeCampaign: null,

    init: async () => {
        if (ActivityCtrl._loaded) { ActivityCtrl._renderList(); return; }
        try {
            const session   = Auth.getSession();
            const centerId  = State.centerId || session?.centerId || '';
            const centerDoc = centerId ? (centerId + '_main') : (session?.centerDoc || '');
            if (!centerId && !centerDoc) return;

            let snap = await db.collection('skuDistribution')
                .where('centerId', '==', centerDoc).get();
            if (snap.empty && centerId) {
                snap = await db.collection('skuDistribution')
                    .where('centerId', '==', centerId).get();
            }

            // ✅ ล็อคตามร้านที่ sale/supervisor มองเห็น — State.allStores คือ:
            //   - Sales: เฉพาะร้านในสายตัวเอง
            //   - Supervisor/ASM: ร้านทุกสายทั้งศูนย์ (ดู startSupervisor())
            // กัน sale เห็นร้านของสายอื่นที่ตัวเองไม่ได้ดูแล
            const myStoreCodes = new Set((State.allStores || []).map(s => String(s.id)));

            // ✅ เอาเฉพาะกิจกรรมที่ระบุรายชื่อร้าน (scopeMode === 'custom')
            // และมีอย่างน้อย 1 ร้านที่อยู่ในสายของ sale คนนี้ — ไม่งั้นโชว์กิจกรรมที่ไม่เกี่ยวข้องเลย
            ActivityCtrl._campaigns = snap.docs
                .map(d => ({ id: d.id, ...d.data() }))
                .filter(c => c.scopeMode === 'custom')
                .map(c => ({
                    ...c,
                    // เก็บเฉพาะร้านที่อยู่ในสายของ sale คนนี้ไว้ใช้แสดงผล
                    _myParticipants: (c.participantStores || []).filter(code => myStoreCodes.has(code)),
                }))
                .filter(c => c._myParticipants.length > 0)
                .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));

            ActivityCtrl._loaded = true;
        } catch (e) {
            console.warn('ActivityCtrl.init:', e);
        }
        ActivityCtrl._renderList();
    },

    // ✅ FIX: label ต้องบอกความจริงตาม role — Sales เห็นแค่สายตัวเอง, Supervisor/ASM เห็นทั้งศูนย์
    _scopeLabel: () => App.isSupervisor() ? '(ทั้งศูนย์)' : '(เฉพาะสายคุณ)',

    _renderList: () => {
        const el = document.getElementById('activity-list');
        if (!el) return;
        const isSup = App.isSupervisor();

        if (!ActivityCtrl._campaigns.length) {
            // ✅ FIX: ข้อความเดิม "สายของคุณ" ใช้ไม่ได้กับ Supervisor (ดูแลหลายสาย ไม่ใช่สายเดียว)
            const emptyMsg = isSup
                ? 'ยังไม่มีกิจกรรมที่เกี่ยวข้องกับศูนย์นี้'
                : 'ยังไม่มีกิจกรรมที่เกี่ยวข้องกับสายของคุณ';
            el.innerHTML = `<div style="text-align:center;padding:40px 20px;">
                <div style="font-size:32px;margin-bottom:8px;">📭</div>
                <div style="font-size:12px;color:#9ca3af;font-weight:600;">${emptyMsg}</div>
            </div>`;
            return;
        }
        const scopeLabel = ActivityCtrl._scopeLabel();
        // ✅ FIX: เพิ่มคำอธิบายกันเข้าใจผิดว่าหน้านี้ = แคมเปญทุกแบบ — จริงๆ เห็นเฉพาะ
        // แคมเปญโหมด "ระบุร้านเอง" เท่านั้น (โหมด "ตามสายวิ่ง" ไปโชว์เป็น icon หน้าคิวงานแทน)
        const hintBanner = isSup
            ? `<div style="background:#eef2ff;border:1px solid #c7d2fe;border-radius:10px;padding:8px 12px;margin-bottom:10px;font-size:11px;color:#4338ca;">
                ℹ️ หน้านี้แสดงเฉพาะแคมเปญโหมด "ระบุร้านเอง" ทั้งศูนย์ — แคมเปญโหมด "ตามสายวิ่ง" ดูที่ icon หน้าคิวงานของแต่ละสายแทน
               </div>`
            : '';
        el.innerHTML = hintBanner + ActivityCtrl._campaigns.map(c => {
            const startLbl = ymToThaiShortLocal(c.startYM) || c.startYM;
            const endLbl   = ymToThaiShortLocal(c.endYM)   || c.endYM;
            const count = (c._myParticipants || []).length; // ✅ นับเฉพาะร้านที่มองเห็นได้ตาม role
            const iconHtml = c.iconUrl
                ? `<img src="${c.iconUrl}" style="width:36px;height:36px;border-radius:9px;object-fit:cover;flex-shrink:0;" onerror="this.style.display='none'">`
                : `<span style="font-size:26px;flex-shrink:0;">🎉</span>`;
            return `
            <div onclick="ActivityCtrl.openCampaign('${c.id}')"
                class="bg-white p-3 rounded-xl border shadow-sm mb-2.5 flex items-center gap-3 cursor-pointer active:scale-[0.98] transition">
                ${iconHtml}
                <div class="flex-1 min-w-0">
                    <div class="font-bold text-sm text-gray-800 truncate">${c.name}</div>
                    <div style="font-size:11px;color:#9ca3af;margin-top:1px;">📅 ${typeof CampaignRule !== 'undefined' ? CampaignRule.periodLabel(c) : startLbl + ' → ' + endLbl}</div>
                    <div style="font-size:11px;color:#4f46e5;font-weight:700;margin-top:2px;">📋 ${count} ร้าน ${scopeLabel}</div>
                </div>
                <span style="color:#d1d5db;font-size:18px;">›</span>
            </div>`;
        }).join('');
    },

    openCampaign: async (id) => {
        const c = ActivityCtrl._campaigns.find(x => x.id === id);
        if (!c) return;
        ActivityCtrl._activeCampaign = c;

        document.getElementById('activity-list-view').classList.add('hidden');
        document.getElementById('activity-detail-view').classList.remove('hidden');

        const startLbl = ymToThaiShortLocal(c.startYM) || c.startYM;
        const endLbl   = ymToThaiShortLocal(c.endYM)   || c.endYM;
        const stores   = c._myParticipants || []; // ✅ เฉพาะร้านที่มองเห็นได้ตาม role
        document.getElementById('activity-detail-header').innerHTML = `
            <div style="font-size:15px;font-weight:900;color:#111827;">${c.name}</div>
            <div style="font-size:11px;color:#9ca3af;margin-top:2px;">📅 ${typeof CampaignRule !== 'undefined' ? CampaignRule.periodLabel(c) : startLbl + ' → ' + endLbl} &nbsp;|&nbsp; 📋 ${stores.length} ร้าน ${ActivityCtrl._scopeLabel()}</div>`;

        const meta = c.participantMeta || {};
        const list = stores
            .map(code => ({ code, name: meta[code] || '' }))
            .sort((a, b) => (a.name || a.code).localeCompare(b.name || b.code, 'th'));

        // เรนเดอร์ก่อนพร้อม "กำลังเช็คยอด" — แล้วค่อย fill เครื่องหมายทีหลัง
        ActivityCtrl._renderStoreList(list, null);

        // ✅ เช็คยอดขายภายในระยะเวลากิจกรรม — ร้านไหนมียอดสินค้าโฟกัสแล้วขึ้นเครื่องหมาย ✓
        try {
            const boughtSet = await ActivityCtrl._checkPurchases(c);
            ActivityCtrl._renderStoreList(list, boughtSet);
        } catch (e) {
            console.warn('ActivityCtrl._checkPurchases:', e);
            ActivityCtrl._renderStoreList(list, new Set()); // เช็คไม่สำเร็จ — เคลียร์ loading state
        }
    },

    // ─── เช็คว่าร้านไหนมียอดขายสินค้าโฟกัสภายในระยะเวลากิจกรรมบ้าง ──────────
    _checkPurchases: async (c) => {
        const getMonthRange = (startYM, endYM) => {
            const months = [];
            let [y, m] = startYM.split('_').map(Number);
            const [ey, em] = endYM.split('_').map(Number);
            while (y < ey || (y === ey && m <= em)) {
                months.push(`${y}_${String(m).padStart(2,'0')}`);
                m++; if (m > 12) { m = 1; y++; }
            }
            return months;
        };

        const kws = (c.groups || []).flatMap(g => (g.keywords || []).map(k => k.toLowerCase()));
        if (!kws.length) return new Set();

        const months = getMonthRange(c.startYM, c.endYM);

        // ✅ PERF: โหลดทุกเดือนพร้อมกัน แทนทีละเดือน
        const monthResults = await Promise.all(months.map(async ym => {
            try {
                if (typeof SalesDashboard !== 'undefined' && SalesDashboard._loadChunks) {
                    return await SalesDashboard._loadChunks(ym);
                }
                const cs = await db.collection('sellout').doc(ym).collection('chunks').get();
                let rows = [];
                cs.forEach(d => rows = rows.concat(d.data().rows || []));
                return rows;
            } catch (e) { return []; /* เดือนนี้ไม่มีข้อมูล ข้ามไป */ }
        }));
        const allRows = monthResults.flat();

        const participantSet = new Set(c._myParticipants || []);
        const mine = allRows.filter(r => participantSet.has(String(r.custCode || '').trim()));
        // ช่วงวันที่ + ขวดขั้นต่ำ (CampaignRule ใน bottle-dist.js) — ถึงเกณฑ์กลุ่มใดกลุ่มหนึ่งก็นับ
        return new Set(
            (typeof CampaignRule !== 'undefined'
                ? CampaignRule.filterAny(c, mine)
                : mine.filter(r => kws.some(k =>
                    (r.prodCode || '').toLowerCase().includes(k) ||
                    (r.prodName || '').toLowerCase().includes(k))))
                .map(r => String(r.custCode || '').trim())
        );
    },

    // ─── Render รายชื่อร้าน — boughtSet เป็น null = กำลังเช็คยอดอยู่ ───────
    _renderStoreList: (list, boughtSet) => {
        const listEl = document.getElementById('activity-store-list');
        if (!listEl) return;
        listEl.innerHTML = list.length
            ? list.map(s => {
                const badge = boughtSet === null
                    ? '<span style="font-size:10px;color:#9ca3af;">⏳ เช็คยอด...</span>'
                    : boughtSet.has(s.code)
                        ? '<span style="font-size:11px;font-weight:800;color:#10b981;display:flex;align-items:center;gap:3px;">✅ มียอดแล้ว</span>'
                        : '<span style="font-size:11px;font-weight:700;color:#d1d5db;">— ยังไม่มียอด</span>';
                return `
                <div class="bg-white p-2.5 rounded-xl border shadow-sm mb-2 flex items-center gap-2.5">
                    <span style="font-size:16px;flex-shrink:0;">🏪</span>
                    <div class="flex-1 min-w-0">
                        <div class="font-bold text-xs text-gray-800 truncate">${s.name || '(ไม่พบชื่อร้านในระบบ)'}</div>
                        <div style="font-size:10px;color:#9ca3af;font-family:monospace;">${s.code}</div>
                    </div>
                    <div class="flex-shrink-0">${badge}</div>
                </div>`;
            }).join('')
            : '<p style="text-align:center;color:#9ca3af;font-size:12px;padding:24px 0;">ไม่มีร้านเข้าร่วม</p>';
    },

    backToList: () => {
        document.getElementById('activity-detail-view').classList.add('hidden');
        document.getElementById('activity-list-view').classList.remove('hidden');
    },
};

// ─── Event listeners ──────────────────────────────────────────────────────
document.getElementById('day-select').addEventListener('change', (e) => {
    State.currentDay  = e.target.value;
    State._filterMarket = '';
    // ✅ FIX (2026-09-14): ตัด #stores-title lookup ออก — id นี้ไม่มีอยู่จริงใน sales.html (ดู comment เดียวกันด้านบน)
    Processor.syncDayLabel();
    State.mapNeedsFit = true;
    Processor.routeList();
});

window.addEventListener('resize', () => { if (map) map.invalidateSize(); });
document.addEventListener('DOMContentLoaded', () => { App.checkAuth(); });
