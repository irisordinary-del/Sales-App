// ==========================================
// 📊 Dashboard — Sellout Analytics
// v1.0 | Firebase Firestore | Role-Aware
// ==========================================

// ✅ DateUtil fallback — ถ้า app-config.js โหลดช้า
if (typeof DateUtil === 'undefined') {
    window.DateUtil = {
        ymToThai: (ym) => {
            if (!ym) return '';
            const [y, m] = ym.split('_');
            return new Date(+y, +m-1, 1).toLocaleDateString('th-TH', { year:'numeric', month:'long' });
        },
        ymToThaiShort: (ym) => {
            if (!ym) return '';
            const [y, m] = ym.split('_');
            return new Date(+y, +m-1, 1).toLocaleDateString('th-TH', { year:'numeric', month:'short' });
        },
        currentYM: () => {
            const d = new Date();
            return `${d.getFullYear()}_${String(d.getMonth()+1).padStart(2,'0')}`;
        },
    };
}

const Dashboard = {

    // ─── State ───────────────────────────────────────────────────────────
    _session: null,
    _currentYM: '',          // 'YYYY_MM'
    _rowCache: {},            // { 'CID_YYYY_MM': rows[] } cache สำหรับ campaign
    _amountMode: 'gross',     // 'gross' | 'net'
    _drillRoute: null,        // null = ศูนย์ทั้งหมด
    _drillShopType: null,     // null = ทุกประเภทร้าน
    _drillCategory: null,
    _drillBrand: null,
    _rows: [],                // flat filtered rows (current month)
    _allMonths: [],           // list of loaded YM keys
    _targets: {},             // { routeCode: amount }
    _CHUNK_SIZE: 500,


    // ─── SKU Whitelist — prodCode ที่นับใน SKU เฉลี่ย/ร้าน ────────────────
    _skuWhitelist: null,   // null = ใช้ทุก SKU, Set = กรองเฉพาะที่เลือก

    // โหลด whitelist จาก Firestore
    _loadSkuWhitelist: async () => {
        try {
            const centerId = window.CENTER_DOC || 'v1_main';
            const doc = await cloudDB.collection('appData').doc(centerId).get();
            const list = doc.exists ? (doc.data().skuWhitelist || null) : null;
            Dashboard._skuWhitelist = list ? new Set(list) : null;
        } catch(e) {
            Dashboard._skuWhitelist = null;
        }
    },

    // save whitelist ลง Firestore
    _saveSkuWhitelist: async (codes) => {
        const centerId = window.CENTER_DOC || 'v1_main';
        await cloudDB.collection('appData').doc(centerId).set(
            { skuWhitelist: codes },
            { merge: true }
        );
        Dashboard._skuWhitelist = codes.length ? new Set(codes) : null;
    },

    // Categories ที่ต้องแยกออก ไม่รวมยอดหลัก
    // ── ยกเว้น brand ที่ไม่นับในยอดหลัก ──────────────────────────────────
    EXCLUDED_BRANDS: new Set(['อื่นๆ', 'กระเช้าของขวัญ']),

    // ─── Icon set (inline SVG, no external deps) — calmer replacement for emoji in the dashboard chrome ───
    _ICONS: {
        chart:    (c='') => `<svg class="${c}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="20" x2="12" y2="10"/><line x1="18" y1="20" x2="18" y2="4"/><line x1="6" y1="20" x2="6" y2="16"/></svg>`,
        calendar: (c='') => `<svg class="${c}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`,
        upload:   (c='') => `<svg class="${c}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>`,
        target:   (c='') => `<svg class="${c}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/></svg>`,
        store:    (c='') => `<svg class="${c}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9.5 4 4h16l1 5.5"/><path d="M4 9.5V19a1 1 0 0 0 1 1h5v-6h4v6h5a1 1 0 0 0 1-1V9.5"/><line x1="3" y1="9.5" x2="21" y2="9.5"/></svg>`,
        box:      (c='') => `<svg class="${c}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8 12 3 3 8l9 5 9-5Z"/><path d="M3 8v8l9 5 9-5V8"/><line x1="12" y1="13" x2="12" y2="21"/></svg>`,
        compare:  (c='') => `<svg class="${c}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="M16 21l4-4-4-4"/><path d="M20 17H4"/></svg>`,
        list:     (c='') => `<svg class="${c}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>`,
        tag:      (c='') => `<svg class="${c}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41 11 3.83A2 2 0 0 0 9.59 3.24L4 3a1 1 0 0 0-1 1l.24 5.59a2 2 0 0 0 .59 1.41l9.58 9.58a2 2 0 0 0 2.83 0l4.35-4.35a2 2 0 0 0 0-2.83Z"/><circle cx="7.5" cy="7.5" r="1" fill="currentColor" stroke="none"/></svg>`,
        coin:     (c='') => `<svg class="${c}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.3 15c.3 1 1.3 1.7 2.7 1.7 1.7 0 2.8-.8 2.8-2s-1.1-1.7-2.8-2-2.8-.8-2.8-2 1.1-2 2.8-2c1.4 0 2.4.7 2.7 1.7"/><line x1="12" y1="6.3" x2="12" y2="7.7"/><line x1="12" y1="16.3" x2="12" y2="17.7"/></svg>`,
    },

    // ยอดขาย / SKU เฉลี่ยต่อร้าน แยก V-route และ C-route
    // outlet = custCode ที่มียอดในเดือน
    _calcOutletMetrics: (rows, useMainOnly = true) => {
        const filtered = useMainOnly
            ? rows.filter(r => !Dashboard.EXCLUDED_BRANDS.has(r.brandDesc))
            : rows;
        const wl = Dashboard._skuWhitelist; // null = ไม่กรอง
        const byOutlet = {}, byOutletV = {}, byOutletC = {};
        filtered.forEach(r => {
            const key = String(r.custCode || '').trim() || String(r.custName || '').trim();
            if (!key) return;
            const sku   = String(r.prodCode || '').trim();
            const amt   = Dashboard._amt(r);
            const sCode = String(r.sCode || '').toUpperCase();
            const rType = /C\d/.test(sCode) ? 'C' : /V\d/.test(sCode) ? 'V' : null;
            // กรอง SKU ตาม whitelist (ถ้ามี)
            const skuValid = sku && (!wl || wl.has(sku));
            [
                [byOutlet, true],
                [byOutletV, rType === 'V'],
                [byOutletC, rType === 'C'],
            ].forEach(([map, use]) => {
                if (!use) return;
                if (!map[key]) map[key] = { skus: new Set(), vol: 0 };
                if (skuValid) map[key].skus.add(sku);
                map[key].vol += amt;
            });
        });
        const calc = (map) => {
            const list = Object.values(map);
            const n = list.length;
            if (!n) return { outletCount: 0, avgSku: 0, avgVol: 0 };
            // สูตรใหม่: SKU ที่ขายได้ทั้งหมด ÷ ร้านที่มียอด (ตรงกับ report บ.)
            const totalSkus = list.reduce((s, o) => s + o.skus.size, 0);
            return {
                outletCount: n,
                avgSku: totalSkus / n,
                avgVol: list.reduce((s, o) => s + o.vol, 0) / n,
            };
        };
        return { ...calc(byOutlet), v: calc(byOutletV), c: calc(byOutletC) };
    },

    _fmtSku: (n) => (n || 0).toLocaleString('th-TH', { minimumFractionDigits: 1, maximumFractionDigits: 1 }),

    // ─── Init ─────────────────────────────────────────────────────────────
    init: () => {
        Dashboard._session = Auth.getSession();
        if (!Dashboard._session) return;

        const now = new Date();
        Dashboard._currentYM = `${now.getFullYear()}_${String(now.getMonth() + 1).padStart(2, '0')}`;

        Dashboard._renderShell();
        // โหลด whitelist + campaign async
        Dashboard._loadSkuWhitelist();
        setTimeout(() => Dashboard._renderCampaignSection(), 1500);
        if (typeof BottleDist !== 'undefined') setTimeout(() => BottleDist.mountAdmin(), 1500);
        Dashboard._loadMonthList();
    },

    // ─── UI Shell ─────────────────────────────────────────────────────────
    _renderShell: () => {
        const container = document.getElementById('page-dashboard');
        if (!container) return;

        const isAdmin = Dashboard._session.role === 'admin' || Dashboard._session.role === 'supervisor';

        container.innerHTML = `
        <!-- Header: ชื่อระบบ + ศูนย์ -->
        <div class="h-12 bg-gray-900 text-white flex items-center justify-between px-3 md:px-4 shadow-md shrink-0 border-b border-slate-800 z-10">
            <div class="flex items-center gap-3">
                <button type="button" onclick="SidebarCtrl.toggle()" class="w-8 h-8 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-300 hover:text-white flex items-center justify-center transition shrink-0" title="เมนู">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
                        <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
                    </svg>
                </button>
                <button onclick="location.href='center-select.html'" title="กลับไปหน้าเลือกศูนย์"
                    class="text-base font-black text-indigo-400 tracking-wide hover:opacity-75 transition">Route<span class="text-white">Plan</span></button>
                <span id="header-center-label-db" class="text-xs text-gray-400 font-bold hidden sm:block"></span>
            </div>
            <span class="text-xs text-gray-500 font-bold flex items-center gap-1.5">${Dashboard._ICONS.chart('w-3.5 h-3.5')}Dashboard</span>
        </div>

        <!-- Toolbar -->
        <div class="bg-white border-b border-gray-200 px-3 md:px-4 py-2.5 flex flex-wrap items-center gap-2.5 shrink-0 shadow-sm z-[9]">
            <!-- Page context -->
            <div class="flex items-center gap-1.5 text-slate-500 text-xs font-extrabold pr-1 shrink-0">
                ${Dashboard._ICONS.chart('w-4 h-4')}
                <span class="hidden sm:inline">สรุปยอดขาย</span>
            </div>

            <!-- Month selector -->
            <select id="db-month-select" onchange="Dashboard._onMonthChange(this.value)"
                class="bg-gray-50 border border-gray-200 text-gray-800 text-sm font-bold rounded-lg px-3 py-1.5 outline-none focus:ring-2 focus:ring-indigo-300">
                <option value="">-- เลือกเดือน --</option>
            </select>

            <!-- ✅ Toggle: รายเดือน / รวมทุกเดือน -->
            <div id="db-view-toggle" class="db-pill-group">
                <button class="db-pill-btn active" data-mode="month"
                    onclick="Dashboard.setViewMode('month')">${Dashboard._ICONS.calendar('w-3.5 h-3.5')}<span>รายเดือน</span></button>
                <button class="db-pill-btn" data-mode="all"
                    onclick="Dashboard.setViewMode('all')">${Dashboard._ICONS.chart('w-3.5 h-3.5')}<span>รวมทุกเดือน</span></button>
            </div>

            <!-- Amount mode toggle -->
            <div class="db-pill-group">
                <button id="db-btn-gross" onclick="Dashboard._setAmountMode('gross')"
                    class="db-pill-btn active">Gross</button>
                <button id="db-btn-net" onclick="Dashboard._setAmountMode('net')"
                    class="db-pill-btn">Net</button>
            </div>

            <!-- Upload (secondary action, admin/supervisor only) -->
            ${isAdmin ? `
            <label class="db-upload-btn">
                ${Dashboard._ICONS.upload('w-3.5 h-3.5')}
                <span>อัปโหลด Sellout</span>
                <input type="file" id="db-file-input" accept=".xlsx,.xls" class="hidden" onchange="Dashboard._onFileUpload(event)">
            </label>
            ` : ''}

            <div class="flex-1"></div>

            <!-- Breadcrumb / Reset -->
            <div id="db-breadcrumb" class="text-xs text-gray-400 font-medium hidden sm:flex items-center gap-1"></div>
            <button id="db-reset-btn" onclick="Dashboard._resetDrill()" class="hidden text-xs bg-gray-100 hover:bg-gray-200 text-gray-700 border border-gray-200 px-3 py-1.5 rounded-lg font-bold transition">
                ↩ รีเซ็ต
            </button>
        </div>

        <!-- Upload progress bar -->
        <div id="db-upload-bar" class="hidden bg-indigo-900 text-white text-xs font-bold px-5 py-2 flex items-center gap-3 shrink-0">
            <div class="flex-1 bg-indigo-950 rounded-full h-2 overflow-hidden">
                <div id="db-upload-progress" class="bg-emerald-400 h-2 rounded-full transition-all" style="width:0%"></div>
            </div>
            <span id="db-upload-label">กำลังอัปโหลด...</span>
        </div>

        <!-- Main content area -->
        <div class="flex-1 overflow-y-auto bg-slate-50 p-4 space-y-4" id="db-content">

            <!-- KPI Cards row -->
            <div id="db-kpi-row" class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3"></div>

            <!-- Active Campaign Coverage (โหลดจาก SkuDist) -->
            <div id="db-campaign-section" class="hidden"></div>

            <!-- ร้านกระจายแบบนับขวด (bottle-dist.js) — เช่น ซุปไก่ 39 มล. P.3x4 + P.12 -->
            <div id="db-bottledist-section" class="space-y-3"></div>

            <!-- Middle row: By-Route table + ShopType -->
            <div class="grid grid-cols-1 lg:grid-cols-10 gap-4">
                <!-- Route table -->
                <div class="lg:col-span-7 bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden" id="db-route-panel">
                    <div class="flex items-center justify-between px-4 py-3 border-b border-gray-100 bg-gray-50">
                        <span class="db-panel-title"><span class="db-kpi-icon">${Dashboard._ICONS.list('w-3.5 h-3.5')}</span>รายสาย</span>
                        ${isAdmin ? `<button onclick="Dashboard._openTargetModal()" class="db-action-btn">${Dashboard._ICONS.target('w-3.5 h-3.5')}<span>ตั้ง Target</span></button>` : ''}
                    </div>
                    <div class="overflow-x-auto">
                        <table class="w-full text-sm" id="db-route-table">
                            <thead class="bg-gray-50">
                                <tr>
                                    <th class="px-3 py-2 text-left text-xs font-bold text-gray-500">สาย</th>
                                    <th class="px-3 py-2 text-right text-xs font-bold text-gray-500">ยอด</th>
                                    <th class="px-3 py-2 text-right text-xs font-bold text-gray-500">Target</th>
                                    <th class="px-3 py-2 text-right text-xs font-bold text-gray-500">%</th>
                                    <th class="px-3 py-2 text-right text-xs font-bold text-gray-500">SKU/ร้าน</th>
                                    <th class="px-3 py-2 text-right text-xs font-bold text-gray-500">ยอด/ร้าน V</th>
                                    <th class="px-3 py-2 text-right text-xs font-bold text-gray-500">ยอด/ร้าน C</th>
                                    <th class="px-3 py-2 text-center text-xs font-bold text-gray-500">ดู</th>
                                </tr>
                            </thead>
                            <tbody id="db-route-tbody">
                                <tr><td colspan="8" class="text-center py-8 text-gray-400 text-sm">เลือกเดือนก่อนครับ</td></tr>
                            </tbody>
                        </table>
                    </div>
                </div>

                <!-- ShopType bars -->
                <div class="lg:col-span-3 bg-white rounded-2xl shadow-sm border border-gray-100" id="db-shoptype-panel">
                    <div class="px-4 py-3 border-b border-gray-100 bg-gray-50 flex items-center justify-between">
                        <span class="db-panel-title"><span class="db-kpi-icon">${Dashboard._ICONS.store('w-3.5 h-3.5')}</span>ประเภทร้าน</span>
                        <span class="text-xs text-gray-400" id="db-shoptype-hint">กดเพื่อกรอง</span>
                    </div>
                    <div class="p-4 space-y-2.5" id="db-shoptype-body">
                        <p class="text-center text-gray-400 text-xs py-4">ยังไม่มีข้อมูล</p>
                    </div>
                </div>
            </div>
            <!-- ✅ FIX (2026-09-15): container นี้ไม่เคยถูกสร้างมาก่อนเลยตั้งแต่ _renderCategories()
                 เริ่ม inject เนื้อหาลงมา (เช็ค git blame แล้ว — พังตั้งแต่ commit แรกที่เพิ่มโค้ดนี้ ไม่ใช่
                 ผลจากรีดีไซน์ทีหลัง) ทำให้สรุป Confirm/รอ Confirm ของสาย C และปุ่ม "ดูรายละเอียด →"
                 ที่เปิด _showPendingInvoices() ไม่เคยแสดงผลเลยแม้แต่ครั้งเดียว -->
            <div id="db-credit-delivery" class="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden p-4" style="display:none;"></div>
            <div class="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
                <div class="flex items-center justify-between px-4 py-3 border-b border-gray-100 bg-gray-50">
                    <span class="db-panel-title"><span class="db-kpi-icon">${Dashboard._ICONS.tag('w-3.5 h-3.5')}</span>Brand Breakdown</span>
                    <span class="text-xs text-gray-400">แยกตาม Brand</span>
                </div>
                <div class="p-4" id="db-category-body">
                    <p class="text-center text-gray-400 text-xs py-4">ยังไม่มีข้อมูล</p>
                </div>
            </div>



            <!-- Brand drill-down (shows when drillCategory is set) -->
            <div id="db-brand-panel" class="hidden bg-white rounded-2xl shadow-sm border border-indigo-100 overflow-hidden">
                <div class="px-4 py-3 border-b border-indigo-100 bg-indigo-50 flex items-center justify-between">
                    <span class="text-sm font-black text-indigo-700" id="db-brand-title">Brand</span>
                    <button onclick="Dashboard._drillCategory=null;Dashboard._drillBrand=null;Dashboard._render();" class="text-xs text-indigo-500 hover:text-indigo-800 font-bold">✕ ปิด</button>
                </div>
                <div class="p-4" id="db-brand-body"></div>
            </div>

            <!-- Product drill-down (shows when drillBrand is set) -->
            <div id="db-product-panel" class="hidden bg-white rounded-2xl shadow-sm border border-purple-100 overflow-hidden">
                <div class="px-4 py-3 border-b border-purple-100 bg-purple-50 flex items-center justify-between">
                    <span class="text-sm font-black text-purple-700" id="db-product-title">Product</span>
                    <button onclick="Dashboard._drillBrand=null;Dashboard._render();" class="text-xs text-purple-500 hover:text-purple-800 font-bold">✕ ปิด</button>
                </div>
                <div class="p-4 overflow-x-auto" id="db-product-body"></div>
            </div>

        </div>

        <!-- Target Modal -->
        <div id="db-target-modal" class="hidden fixed inset-0 bg-black/50 backdrop-blur-sm z-[9999] flex items-center justify-center p-4">
            <div class="bg-white rounded-3xl shadow-2xl w-full max-w-lg max-h-[80vh] flex flex-col">
                <div class="p-4 border-b flex justify-between items-center bg-gray-50 rounded-t-3xl">
                    <h2 class="font-black text-gray-800">🎯 ตั้ง Target รายสาย</h2>
                    <button onclick="Dashboard._closeTargetModal()" class="w-8 h-8 rounded-full border border-gray-200 text-gray-400 hover:bg-gray-100 font-bold">✕</button>
                </div>
                <div class="flex-1 overflow-y-auto p-4 space-y-2" id="db-target-list"></div>
                <div class="p-4 border-t flex gap-3">
                    <button onclick="Dashboard._closeTargetModal()" class="flex-1 border border-gray-200 rounded-xl py-2.5 text-sm font-bold text-gray-600 hover:bg-gray-50">ยกเลิก</button>
                    <button onclick="Dashboard._saveTargets()" class="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl py-2.5 text-sm font-bold">บันทึก Target</button>
                </div>
            </div>
        </div>
        `;
    },

    // ─── Load month list from Firestore ──────────────────────────────────
    // skipAutoSelect: true = แค่รีเฟรช options ในดรอปดาวน์ ไม่ต้อง auto-jump ไปเดือนล่าสุด
    // (ใช้ตอนอัปโหลดไฟล์เสร็จ ที่ต้องการคงอยู่ที่เดือนที่เพิ่งอัปโหลด ไม่ใช่เดือนล่าสุดของระบบ)
    _loadMonthList: async (skipAutoSelect = false) => {
        try {
            const snap = await cloudDB.collection('sellout').get();
            const cid  = (window.CENTER_ID || '').toUpperCase();

            // ✅ FIX: รองรับ 2 format — "402_2026_06" (ใหม่) และ "2026_06" (เก่า)
            // สร้าง map: YYYY_MM → docId ที่ใช้โหลดจริง (prefer centerId prefix)
            const ymMap = {}; // { '2026_06': '402_2026_06' } หรือ { '2026_06': '2026_06' }
            snap.docs.forEach(d => {
                const id = d.id;
                // format ใหม่: {centerId}_{YYYY_MM}
                if (cid && id.startsWith(cid + '_')) {
                    const ym = id.slice(cid.length + 1);
                    if (/^20\d{2}_(0[1-9]|1[0-2])$/.test(ym)) {
                        ymMap[ym] = id; // prefer centerId version
                    }
                }
                // format เก่า: {YYYY_MM} — ใช้ถ้าไม่มี centerId version
                else if (/^20\d{2}_(0[1-9]|1[0-2])$/.test(id)) {
                    if (!ymMap[id]) ymMap[id] = id;
                }
            });

            const months = Object.keys(ymMap).sort().reverse();
            Dashboard._allMonths = months;
            Dashboard._ymKeyMap  = ymMap; // เก็บไว้ให้ _loadMonth ใช้

            const sel = document.getElementById('db-month-select');
            if (!sel) return;
            sel.innerHTML = `<option value="">-- เลือกเดือน --</option>` +
                months.map(ym => {
                    const [y, m] = ym.split('_');
                    const label = new Date(+y, +m - 1, 1).toLocaleDateString('th-TH', { year: 'numeric', month: 'long' });
                    return `<option value="${ym}">${label}</option>`;
                }).join('');

            // Auto-select latest month
            if (months.length > 0 && !skipAutoSelect) {
                sel.value = months[0];
                Dashboard._onMonthChange(months[0]);
            }
        } catch (e) {
            console.error('Dashboard._loadMonthList:', e);
        }
    },

    _onMonthChange: async (ym) => {
        if (!ym) return;
        Dashboard._viewMode = 'month';
        Dashboard._updateViewToggleUI();
        const sel = document.getElementById('db-month-select');
        if (sel) sel.disabled = false;

        Dashboard._currentYM = ym;
        Dashboard._drillRoute = Dashboard._session.role === 'sales' ? Dashboard._session.username : null;
        Dashboard._drillCategory = null;
        Dashboard._drillBrand = null;
        await Dashboard._loadMonth(ym);
        await Dashboard._loadTargets(ym);
        Dashboard._render();
    },

    // ✅ FEATURE (2026-07-12): Toggle รายเดือน / รวมทุกเดือน — ใช้การ์ด KPI เดิม
    // _render() ทำงานล้วนจาก Dashboard._rows / Dashboard._targets อยู่แล้ว
    // แค่เปลี่ยนวิธีเติมค่า 2 ตัวนี้ก่อนเรียก _render() ก็พอ เหมือน SalesDashboard/SupervisorDashboard
    _viewMode: 'month', // 'month' | 'all'

    setViewMode: async (mode) => {
        if (mode === Dashboard._viewMode) return;
        Dashboard._viewMode = mode;
        Dashboard._updateViewToggleUI();
        const sel = document.getElementById('db-month-select');

        if (mode === 'all') {
            if (sel) sel.disabled = true;
            await Dashboard._loadAllMonths();
        } else {
            if (sel) sel.disabled = false;
            const ym = (Dashboard._currentYM && Dashboard._currentYM !== '__all__')
                ? Dashboard._currentYM
                : (Dashboard._allMonths || [])[0];
            if (ym) await Dashboard._onMonthChange(ym);
        }
    },

    _updateViewToggleUI: () => {
        document.querySelectorAll('#db-view-toggle .db-pill-btn').forEach(b => {
            b.classList.toggle('active', b.dataset.mode === Dashboard._viewMode);
        });
    },

    _loadAllMonths: async () => {
        Dashboard._currentYM = '__all__';
        Dashboard._drillRoute = Dashboard._session.role === 'sales' ? Dashboard._session.username : null;
        Dashboard._drillCategory = null;
        Dashboard._drillBrand = null;

        const months = Dashboard._allMonths || [];
        if (!months.length) {
            Dashboard._rows = [];
            Dashboard._targets = {};
            Dashboard._render();
            return;
        }

        Dashboard._showUploadBar('กำลังโหลดข้อมูลรวมทุกเดือน...', 10);
        try {
            const perMonthRows = await Promise.all(months.map(async (ym) => {
                const key = (Dashboard._ymKeyMap && Dashboard._ymKeyMap[ym]) || ym;
                try {
                    const chunks = await cloudDB.collection('sellout').doc(key).collection('chunks').get();
                    let rows = [];
                    chunks.docs
                        .sort((a,b) => (a.data().index||0)-(b.data().index||0))
                        .forEach(doc => { if (doc.data().rows) rows = rows.concat(doc.data().rows); });
                    return rows;
                } catch (e) {
                    console.warn('Dashboard._loadAllMonths: เดือน', ym, 'โหลดพลาด:', e);
                    return [];
                }
            }));
            Dashboard._rows = perMonthRows.flat();

            // รวม target ทุกสายของทุกเดือน
            // ✅ FIX: ใช้ centerId prefix เดียวกับ _loadTargets กันอ่านข้อมูลข้ามศูนย์ผิด
            const cid2 = (window.CENTER_ID || '').toUpperCase();
            const targetDocs = await Promise.all(
                months.map(async (ym) => {
                    const key = cid2 ? `${cid2}_${ym}` : ym;
                    let d = await cloudDB.collection('targets').doc(key).get().catch(() => null);
                    if ((!d || !d.exists) && cid2) d = await cloudDB.collection('targets').doc(ym).get().catch(() => null);
                    return d;
                })
            );
            const mergedTargets = {};
            targetDocs.forEach(doc => {
                if (!doc || !doc.exists) return;
                const routes = doc.data().routes || {};
                Object.entries(routes).forEach(([route, val]) => {
                    mergedTargets[route] = (mergedTargets[route] || 0) + (val || 0);
                });
            });
            Dashboard._targets = mergedTargets;

            Dashboard._hideUploadBar();
            Dashboard._render();
        } catch (e) {
            Dashboard._hideUploadBar();
            console.error('Dashboard._loadAllMonths:', e);
            Dashboard._toast('❌ โหลดข้อมูลรวมทุกเดือนไม่สำเร็จ: ' + ErrorMsg.translate(e), true);
        }
    },

    // ─── Load month data from chunked Firestore ───────────────────────────
    _loadMonth: async (ym) => {
        try {
            Dashboard._showUploadBar('กำลังโหลดข้อมูล...', 10);
            // ✅ FIX: ใช้ key จาก _ymKeyMap — รองรับทั้ง "402_2026_06" และ "2026_06"
            const key = (Dashboard._ymKeyMap && Dashboard._ymKeyMap[ym]) || ym;
            const metaDoc = await cloudDB.collection('sellout').doc(key).get();
            if (!metaDoc.exists) { Dashboard._rows = []; Dashboard._hideUploadBar(); return; }

            const chunks = await cloudDB.collection('sellout').doc(key).collection('chunks').get();
            const sortedDocs = chunks.docs.sort((a,b) => (a.data().index||0) - (b.data().index||0));
            let rows = [];
            sortedDocs.forEach(doc => { if (doc.data().rows) rows = rows.concat(doc.data().rows); });
            Dashboard._rows = rows;
            Dashboard._hideUploadBar();
        } catch (e) {
            Dashboard._hideUploadBar();
            console.error('Dashboard._loadMonth:', e);
        }
    },

    // ─── File Upload ──────────────────────────────────────────────────────
    _onFileUpload: async (evt) => {
        const file = evt.target.files[0];
        if (!file) return;
        evt.target.value = '';

        Dashboard._showUploadBar('กำลังอ่านไฟล์...', 5);

        try {
            const buf = await file.arrayBuffer();
            const wb  = XLSX.read(buf, { type: 'array', cellDates: true });
            // ✅ FIX (2026-11-21): เลือกชีตที่เป็นข้อมูลดิบจริง (หัวตารางมี Customer Code + Invoice Status)
            // ไม่ใช่ชีตแรกเสมอ — ไฟล์ที่ทำ Pivot/สรุปไว้ข้างหน้า (เช่น "(52)" มี Sheet1 = Pivot) เดิมจะอ่าน Pivot แทน
            const isDataSheet = (name) => {
                const hdr = (XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, range: 0, defval: '' })[0] || [])
                    .map(h => String(h).trim());
                return hdr.includes('Customer Code') && hdr.includes('Invoice  Status');
            };
            const sheetName = wb.SheetNames.find(isDataSheet) || wb.SheetNames[0];
            const ws  = wb.Sheets[sheetName];
            const raw = XLSX.utils.sheet_to_json(ws, { defval: '' });

            Dashboard._showUploadBar('กำลังแปลงข้อมูล...', 20);

            const rows = Dashboard._normalizeRows(raw);
            if (rows.length === 0) { Dashboard._hideUploadBar(); Dashboard._toast('⚠️ ไม่พบข้อมูลในไฟล์', true); return; }

            // ✅ NEW: ตรวจจับเดือนจากข้อมูลจริง ("KPI Date") ในไฟล์ก่อนเสมอ — แม่นกว่าชื่อไฟล์
            // เพราะบางครั้งชื่อไฟล์ตั้งผิดเดือน (เช่น ชื่อไฟล์บอกเดือน 6 แต่ยอดขายจริงข้างในเป็น
            // เดือน 4) ชื่อไฟล์ใช้เป็นแค่ตัวสำรองถ้าหาจากข้อมูลไม่เจอเท่านั้น
            const ymFromData     = Dashboard._detectYMFromRows(rows);
            const ymFromFilename = Dashboard._detectYM(file.name);
            let ym = ymFromData || ymFromFilename;

            Dashboard._hideUploadBar();

            if (!ym) {
                // ใช้ UI input แทน prompt/alert
                const input = await new Promise(resolve => {
                    const overlay = document.createElement('div');
                    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.55);z-index:9999;display:flex;align-items:center;justify-content:center;';
                    const box = document.createElement('div');
                    box.style.cssText = 'background:#fff;border-radius:16px;padding:24px;max-width:320px;width:90%;font-family:Prompt,sans-serif;';
                    box.innerHTML = '<p style="font-size:13px;font-weight:700;color:#111827;margin-bottom:12px;">ระบุเดือน (เช่น 2026_04)</p>' +
                        '<input id="_ym-inp" type="text" placeholder="YYYY_MM" style="width:100%;box-sizing:border-box;padding:9px 12px;border:1px solid #d1d5db;border-radius:10px;font-size:14px;font-family:inherit;outline:none;margin-bottom:14px;">' +
                        '<div style="display:flex;gap:8px;justify-content:flex-end;">' +
                        '<button id="_ym-cancel" style="padding:7px 16px;border-radius:8px;border:1px solid #d1d5db;background:#fff;color:#6b7280;cursor:pointer;font-size:13px;font-weight:600;">ยกเลิก</button>' +
                        '<button id="_ym-ok" style="padding:7px 16px;border-radius:8px;border:none;background:#4f46e5;color:#fff;cursor:pointer;font-size:13px;font-weight:700;">ตกลง</button></div>';
                    overlay.appendChild(box);
                    document.body.appendChild(overlay);
                    const inp = box.querySelector('#_ym-inp');
                    inp.focus();
                    const close = (val) => { document.body.removeChild(overlay); resolve(val); };
                    box.querySelector('#_ym-cancel').onclick = () => close(null);
                    box.querySelector('#_ym-ok').onclick = () => close(inp.value.trim());
                    inp.addEventListener('keydown', e => { if (e.key === 'Enter') close(inp.value.trim()); if (e.key === 'Escape') close(null); });
                });
                if (!input || !/^\d{4}_\d{2}$/.test(input)) {
                    if (input) Dashboard._toast('⚠️ รูปแบบไม่ถูกต้อง ใช้ YYYY_MM', true);
                    return;
                }
                ym = input;
            }

            const fmtLabel = (v) => {
                const [y, m] = v.split('_');
                return new Date(+y, +m - 1, 1).toLocaleDateString('th-TH', { year: 'numeric', month: 'long' });
            };

            // ✅ NEW: เช็คว่าเดือนนี้มีข้อมูลอยู่แล้วกี่แถว — ถ้าไฟล์ใหม่มี "น้อยกว่า" ของเดิม
            // เตือนก่อนเสมอ เพราะการอัปโหลดจะลบของเดิมทั้งเดือนแล้วแทนที่ด้วยไฟล์ใหม่ ถ้าไฟล์ใหม่
            // เป็นแค่บางส่วน (เช่น ครึ่งเดือน) จะทำให้ข้อมูลที่เคยมีอยู่ครบแล้วหายไปโดยไม่รู้ตัว
            const cid = (window.CENTER_ID || '').toUpperCase();
            const key = cid ? `${cid}_${ym}` : ym;
            const existingMeta  = await cloudDB.collection('sellout').doc(key).get();
            const existingCount = existingMeta.exists ? (existingMeta.data().totalRows || 0) : 0;
            const isFewerThanBefore = existingCount > 0 && rows.length < existingCount;

            let msg;
            if (ymFromData) {
                msg = `ตรวจพบจากข้อมูลจริงในไฟล์ว่าเป็นยอดเดือน ${fmtLabel(ymFromData)}`;
                if (ymFromFilename && ymFromFilename !== ymFromData) {
                    msg += `\n\n⚠️ ชื่อไฟล์บ่งบอกเดือน ${fmtLabel(ymFromFilename)} แต่ข้อมูลจริงในไฟล์เป็นเดือน ${fmtLabel(ymFromData)} — ระบบจะใช้ตามข้อมูลจริง ไม่ใช่ชื่อไฟล์`;
                }
            } else {
                msg = `อัปโหลดข้อมูล Sellout เดือน ${fmtLabel(ym)} ?`;
                msg += `\n(ไม่พบวันที่ในข้อมูล ใช้${ymFromFilename ? 'ชื่อไฟล์' : 'เดือนที่ระบุ'}แทน)`;
            }
            if (isFewerThanBefore) {
                msg += `\n\n🛑 เดือนนี้มีข้อมูลอยู่แล้ว ${existingCount.toLocaleString()} แถว แต่ไฟล์ที่จะอัปโหลดมีแค่ ${rows.length.toLocaleString()} แถว (น้อยกว่าเดิม) — ถ้ากดยืนยัน ข้อมูลเดิมทั้งหมดของเดือนนี้จะถูกลบแล้วแทนที่ด้วยไฟล์นี้ที่มีน้อยกว่า อาจทำให้ข้อมูลบางส่วนหายไปถ้าไฟล์นี้ไม่ใช่ข้อมูลเต็มเดือน\n\nยืนยันจะอัปโหลดทับต่อไหม?`;
            } else {
                msg += `\n\nยืนยันอัปโหลด? (ข้อมูลเดิมของเดือนนี้จะถูกแทนที่)`;
            }
            const confirm = await new Promise(r => { if (window.confirm(msg)) r(true); else r(false); });
            if (!confirm) return;

            Dashboard._showUploadBar(`บันทึก ${rows.length} แถว...`, 40);

            await Dashboard._saveToFirestore(ym, rows);

            // ✅ FIX: เดิม _loadMonthList() ไม่ได้ await การ auto-select เดือนล่าสุดของมันเอง
            // (ยิง Dashboard._onMonthChange(months[0]) แบบไม่ await ในตัว) พอมาชนกับโค้ดด้านล่างที่
            // set ค่า ym (เดือนที่เพิ่งอัปโหลด) เอง กลายเป็น race — ถ้าอัปโหลดเดือนที่ไม่ใช่เดือนล่าสุด
            // (เช่น ย้อนไปแก้ข้อมูลเดือนเก่า) หน้าจอจะโชว์ dropdown เป็นเดือนที่เพิ่งอัปโหลด แต่ตัวเลข
            // KPI ที่จริงเป็นของเดือนล่าสุดที่ระบบ auto-select ไปแทน (คนละเดือนกับที่ dropdown โชว์)
            // แก้โดยสั่ง _loadMonthList ไม่ให้ auto-select เอง แล้วเรียก _onMonthChange(ym) ตรงๆ แทน
            await Dashboard._loadMonthList(true);
            const sel = document.getElementById('db-month-select');
            if (sel) sel.value = ym;
            await Dashboard._onMonthChange(ym);
            Dashboard._hideUploadBar();
            if (typeof BottleDist !== 'undefined') { BottleDist.invalidate(ym); BottleDist.mountAdmin(); }

        } catch (e) {
            Dashboard._hideUploadBar();
            Dashboard._toast('❌ อัปโหลดไม่สำเร็จ: ' + e.message, true);
            console.error(e);
        }
    },

    _detectYM: (filename) => {
        // Try patterns: April2026, 2026-04, 2026_04, Apr2026, etc.
        const thMonths = { jan:'01',feb:'02',mar:'03',apr:'04',may:'05',jun:'06',jul:'07',aug:'08',sep:'09',oct:'10',nov:'11',dec:'12' };
        const engPattern = filename.match(/([A-Za-z]+)(\d{4})/);
        if (engPattern) {
            const mon = thMonths[engPattern[1].toLowerCase().slice(0,3)];
            if (mon) return `${engPattern[2]}_${mon}`;
        }
        const numPattern = filename.match(/(\d{4})[-_](\d{2})/);
        if (numPattern) return `${numPattern[1]}_${numPattern[2]}`;
        return null;
    },

    // ✅ NEW: ตรวจจับเดือนจากข้อมูลจริงในคอลัมน์ "KPI Date" ของไฟล์ — แม่นกว่าชื่อไฟล์เสมอ เพราะ
    // ชื่อไฟล์อาจตั้งผิดเดือนได้ (เช่น ชื่อไฟล์บอกเดือน 6 แต่ยอดขายจริงในไฟล์เป็นเดือน 4) หาเดือน
    // ที่มีจำนวนแถวมากที่สุดในไฟล์ (โหมด) ไม่ใช่แค่ดูแถวแรก เผื่อไฟล์มีข้อมูลก้ำกึ่งข้ามเดือนปนอยู่บ้าง
    _detectYMFromRows: (rows) => {
        const counts = {};
        rows.forEach(r => {
            // ✅ FIX (2026-11-21): ไฟล์บริษัทเก็บ KPI Date เป็นข้อความ "DD/MM/YYYY" — เดิมรับแค่ "YYYY-MM-..."
            // เลยตรวจเดือนจากข้อมูลไม่เคยได้ ต้องพิมพ์ YYYY_MM เองทุกครั้ง
            const s = String(r.kpiDate || '');
            let ym = null, m = s.match(/^(\d{4})-(\d{2})/);
            if (m) ym = `${m[1]}_${m[2]}`;
            else if ((m = s.match(/^\d{1,2}\/(\d{1,2})\/(\d{4})/))) ym = `${m[2]}_${m[1].padStart(2, '0')}`;
            if (!ym) return;
            counts[ym] = (counts[ym] || 0) + 1;
        });
        const entries = Object.entries(counts);
        if (!entries.length) return null;
        entries.sort((a, b) => b[1] - a[1]);
        return entries[0][0];
    },

    _normalizeRows: (raw) => {
        return raw
            .filter(r => r['Invoice  Status'] === 'Invoiced' || r['Invoice  Status'] === 'Credit Note')
            .map(r => ({
                // ─ Salesman ─
                sCode:          String(r['Salesman Code'] || '').trim().toUpperCase(),
                // ─ Customer ─
                custCode:       String(r['Customer Code'] || '').trim(),
                custName:       String(r['Customer Name'] || '').trim(),
                shopType:       String(r['Shop Type Desc'] || '').trim(),
                // ─ SO ─
                soStatus:       String(r['SO Status'] || '').trim(),
                soNet:          parseFloat(r['SO NET Amount']) || 0,
                soNum:          String(r['SO Number'] || '').trim(),
                // ─ Product ─
                prodCode:       String(r['SO Product Code'] || '').trim(),
                prodName:       String(r['SO Product Name'] || '').trim(),
                brandDesc:      String(r['Brand Description'] || '').trim(),
                carToEA:        parseFloat(r['CAR to EA']) || 0,
                // ─ Invoice ─
                invNum:         String(r['Invoice Number'] || '').trim(),
                invStatus:      String(r['Invoice  Status'] || '').trim(),
                gross:          parseFloat(r['Invoice  Gross Amount']) || 0,
                net:            parseFloat(r['Invoice Net Amount']) || 0,
                // ─ Delivery ─
                deliveryStatus: String(r['Delivery Status'] || '').trim(),
                qtyEA:          parseFloat(r['Delivery Total  QTY EA']) || 0,
                // ─ KPI / Bonus ─
                kpiDate:        r['KPI Date'] ? String(r['KPI Date']).slice(0, 10) : '',
                brandBonus:     parseFloat(r['Brand Bonus']) || 0,
                bbPoint:        parseFloat(r['BB Point']) || 0,
            }));
    },

    _saveToFirestore: async (ym, rows) => {
        // ✅ ใช้ centerId prefix เพื่อแยกข้อมูลต่างศูนย์ เช่น "402_2026_06"
        const cid     = (window.CENTER_ID || '').toUpperCase();
        const key     = cid ? `${cid}_${ym}` : ym;
        const metaRef = cloudDB.collection('sellout').doc(key);

        // ── Step 1: ลบ chunks เก่า + เขียน metadata ─────────────────────
        Dashboard._showUploadBar('เตรียมลบข้อมูลเดิม...', 5);
        const old = await metaRef.collection('chunks').get();
        if (old.size > 0) {
            // ลบ batch 400 ต่อครั้ง (Firestore limit 500)
            const DEL_BATCH = 400;
            for (let i = 0; i < old.docs.length; i += DEL_BATCH) {
                const b = cloudDB.batch();
                old.docs.slice(i, i + DEL_BATCH).forEach(d => b.delete(d.ref));
                await b.commit();
            }
        }
        await metaRef.set({
            totalRows: rows.length,
            centerId:  window.CENTER_ID || '',
            updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
            version: 1
        });

        // ── Step 2: เขียน chunks parallel 3 พร้อมกัน ───────────────────
        const CS    = Dashboard._CHUNK_SIZE;
        const total = Math.ceil(rows.length / CS);
        const PARA  = 3; // parallel writes ต่อรอบ

        // helper: เขียน 1 chunk พร้อม retry ถ้า resource-exhausted
        const writeChunk = async (i, retries = 3) => {
            const ref = metaRef.collection('chunks').doc(`chunk_${String(i).padStart(4,'0')}`);
            for (let attempt = 0; attempt < retries; attempt++) {
                try {
                    await ref.set({ index: i, rows: rows.slice(i * CS, (i+1) * CS) });
                    return;
                } catch(e) {
                    if (attempt < retries - 1 && (e.code === 'resource-exhausted' || e.message?.includes('exhausted'))) {
                        // หน่วง exponential backoff
                        await new Promise(r => setTimeout(r, 800 * Math.pow(2, attempt)));
                    } else {
                        throw e;
                    }
                }
            }
        };

        for (let i = 0; i < total; i += PARA) {
            const batch = [];
            for (let j = i; j < Math.min(i + PARA, total); j++) batch.push(writeChunk(j));
            await Promise.all(batch);
            const pct = 15 + Math.round(((i + PARA) / total) * 80);
            Dashboard._showUploadBar(`บันทึก ${Math.min(i + PARA, total)}/${total} chunks`, Math.min(pct, 95));
        }
    },

        // ─── Targets ──────────────────────────────────────────────────────────
    _loadTargets: async (ym) => {
        try {
            // ✅ FIX (2026-07-13): เดิม key = ym เฉยๆ ไม่มี centerId เลย — targets/2026_07
            // เป็นเอกสารเดียวใช้ร่วมกันทุกศูนย์ ทำให้ศูนย์ไหนบันทึกทีหลัง .set() แบบไม่มี
            // merge ไปทับ routes ของศูนย์อื่นทิ้งหมดทั้งเดือน ตอนนี้แยกด้วย centerId prefix
            // เหมือน sellout (เช่น "402_2026_07") กันชนกันข้ามศูนย์
            const cid = (window.CENTER_ID || '').toUpperCase();
            const key = cid ? `${cid}_${ym}` : ym;
            let doc = await cloudDB.collection('targets').doc(key).get();
            if (!doc.exists && cid) {
                // fallback อ่านของเก่าที่เคยเขียนแบบไม่มี prefix (ข้อมูลเก่าก่อนแก้บั๊กนี้)
                doc = await cloudDB.collection('targets').doc(ym).get();
            }
            Dashboard._targets = doc.exists ? (doc.data().routes || {}) : {};
        } catch (e) { Dashboard._targets = {}; }
    },

    _openTargetModal: () => {
        // ✅ FIX: กันเปิด modal ตั้ง Target ตอนอยู่โหมด "รวมทุกเดือน" — Target ผูกกับเดือนเดียวเสมอ
        if (!Dashboard._currentYM || Dashboard._currentYM === '__all__') {
            Dashboard._toast('⚠️ กรุณาสลับไปโหมด "รายเดือน" แล้วเลือกเดือนที่ต้องการก่อนตั้ง Target', true);
            return;
        }
        const routes = Dashboard._getRoutes();
        const list = document.getElementById('db-target-list');
        if (!list) return;
        list.innerHTML = routes.map(r => `
            <div class="flex items-center gap-3 bg-gray-50 rounded-xl px-3 py-2">
                <span class="text-sm font-bold text-gray-700 w-24 shrink-0">${r}</span>
                <input type="number" id="target-${r}" value="${Dashboard._targets[r] || ''}" placeholder="0"
                    class="flex-1 bg-white border border-gray-200 rounded-lg px-3 py-1.5 text-sm outline-none focus:ring-2 focus:ring-emerald-300 font-bold text-right">
                <span class="text-xs text-gray-400">บาท</span>
            </div>
        `).join('');
        document.getElementById('db-target-modal').classList.remove('hidden');
    },

    _closeTargetModal: () => document.getElementById('db-target-modal').classList.add('hidden'),

    _saveTargets: async () => {
        // ✅ FIX: Target ผูกกับเดือนใดเดือนหนึ่งเสมอ — กันบันทึกไปที่ '__all__' ตอนอยู่โหมดรวมทุกเดือน
        if (!Dashboard._currentYM || Dashboard._currentYM === '__all__') {
            Dashboard._toast('⚠️ กรุณาสลับไปโหมด "รายเดือน" แล้วเลือกเดือนที่ต้องการก่อนตั้ง Target', true);
            return;
        }
        const routes = Dashboard._getRoutes();
        const targets = {};
        routes.forEach(r => {
            const val = parseFloat(document.getElementById(`target-${r}`)?.value || 0);
            if (val > 0) targets[r] = val;
        });
        try {
            // ✅ FIX: ใช้ centerId prefix เดียวกับตอนอ่าน กันเขียนทับข้าม pattern เก่า/ใหม่กัน
            const cid = (window.CENTER_ID || '').toUpperCase();
            const key = cid ? `${cid}_${Dashboard._currentYM}` : Dashboard._currentYM;
            await cloudDB.collection('targets').doc(key).set({ routes: targets, centerId: cid, updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
            Dashboard._targets = targets;
            Dashboard._closeTargetModal();
            Dashboard._render();
        } catch (e) { Dashboard._toast('❌ บันทึกไม่สำเร็จ: ' + ErrorMsg.translate(e), true); }
    },

    // ─── Drill & Filter ───────────────────────────────────────────────────
    _getFilteredRows: () => {
        let rows = Dashboard._rows;
        const role = Dashboard._session.role;

        // ✅ FIX: รองรับทั้ง Admin (State.db.routeList) และ Supervisor (State.routeList)
        if (role !== 'sales' && typeof State !== 'undefined') {
            const routeList = (State.db?.routeList?.length > 0)
                ? State.db.routeList
                : (State.routeList?.length > 0 ? State.routeList : null);

            // ✅ ข้าม filter ถ้า routeList มีแค่ route default ปลอม หรือว่าง
            const isFakeList = !routeList ||
                (routeList.length === 1 && routeList[0] === 'สายที่ 1');

            if (routeList && !isFakeList) {
                const centerRoutes = new Set(routeList.map(r => r.toUpperCase()));
                const filtered = rows.filter(r => centerRoutes.has((r.sCode || '').toUpperCase()));
                // ✅ ถ้า filter แล้วว่างเปล่า → ไม่ filter (กัน routeList ไม่ตรงกับ sCode)
                if (filtered.length > 0) rows = filtered;
            }
        }

        // Sales user sees only own rows
        if (role === 'sales') {
            rows = rows.filter(r => r.sCode === Dashboard._session.username.toUpperCase());
        } else if (Dashboard._drillRoute) {
            rows = rows.filter(r => r.sCode === Dashboard._drillRoute);
        }
        // กรองตาม shopType (ถ้าเลือก)
        if (Dashboard._drillShopType) {
            rows = rows.filter(r => r.shopType === Dashboard._drillShopType);
        }
        return rows;
    },

    _getRoutes: () => {
        const role = Dashboard._session.role;
        if (role === 'sales') return [Dashboard._session.username.toUpperCase()];
        // ✅ FIX: รองรับทั้ง Admin และ Supervisor
        if (typeof State !== 'undefined') {
            const routeList = (State.db?.routeList?.length > 0)
                ? State.db.routeList
                : (State.routeList?.length > 0 ? State.routeList : null);
            if (routeList) {
                const centerRoutes = new Set(routeList.map(r => r.toUpperCase()));
                const codes = [...new Set(Dashboard._rows.map(r => r.sCode))]
                    .filter(c => centerRoutes.has((c || '').toUpperCase()))
                    .sort();
                return codes;
            }
        }
        const codes = [...new Set(Dashboard._rows.map(r => r.sCode))].sort();
        return codes;
    },

    _resetDrill: () => {
        Dashboard._drillRoute    = null;
        Dashboard._drillShopType = null;
        Dashboard._drillCategory = null;
        Dashboard._drillBrand    = null;
        Dashboard._render();
    },

    _amt: (r) => Dashboard._amountMode === 'gross' ? r.gross : r.net,

    _setAmountMode: (mode) => {
        Dashboard._amountMode = mode;
        document.getElementById('db-btn-gross').classList.toggle('active', mode === 'gross');
        document.getElementById('db-btn-net').classList.toggle('active', mode === 'net');
        Dashboard._render();
    },

    // ─── Main render ──────────────────────────────────────────────────────
    _render: () => {
        Dashboard._renderBreadcrumb();
        Dashboard._renderKPIs();
        Dashboard._renderRouteTable();
        Dashboard._renderShopTypes();
        Dashboard._renderCategories();
        Dashboard._renderBrands();
        Dashboard._renderProducts();
    },

    _renderBreadcrumb: () => {
        const bc = document.getElementById('db-breadcrumb');
        const rb = document.getElementById('db-reset-btn');
        if (!bc || !rb) return;

        const parts = [];
        if (Dashboard._drillRoute)    parts.push(`🚚 ${Dashboard._drillRoute}`);
        if (Dashboard._drillShopType) parts.push(`🏪 ${Dashboard._drillShopType}`);
        if (Dashboard._drillCategory) parts.push(`🏷️ ${Dashboard._drillCategory}`);
        if (Dashboard._drillBrand)    parts.push(`📦 ${Dashboard._drillBrand}`);

        if (parts.length > 0 && Dashboard._session.role !== 'sales') {
            bc.innerHTML = parts.join('<span class="mx-1 text-gray-600">›</span>');
            rb.classList.remove('hidden');
        } else {
            bc.innerHTML = '';
            rb.classList.add('hidden');
        }
    },

    _renderKPIs: () => {
        const el = document.getElementById('db-kpi-row');
        if (!el) return;

        // KPI หัว = ยอดรวมทั้งหมด ไม่เปลี่ยนตาม filter
        const savedRoute    = Dashboard._drillRoute;
        const savedShopType = Dashboard._drillShopType;
        const savedCat      = Dashboard._drillCategory;
        const savedBrand    = Dashboard._drillBrand;
        Dashboard._drillRoute    = null;
        Dashboard._drillShopType = null;
        Dashboard._drillCategory = null;
        Dashboard._drillBrand    = null;
        const rows = Dashboard._getFilteredRows();
        Dashboard._drillRoute    = savedRoute;
        Dashboard._drillShopType = savedShopType;
        Dashboard._drillCategory = savedCat;
        Dashboard._drillBrand    = savedBrand;

        const mainRows = rows.filter(r => !Dashboard.EXCLUDED_BRANDS.has(r.brandDesc));
        const total = mainRows.reduce((s, r) => s + Dashboard._amt(r), 0);

        const routes = Dashboard._getRoutes();
        const totalTarget = routes.reduce((s, r) => s + (Dashboard._targets[r] || 0), 0);

        // Compute filtered route target
        let targetAmt = totalTarget;
        if (Dashboard._drillRoute) targetAmt = Dashboard._targets[Dashboard._drillRoute] || 0;

        const pct = targetAmt > 0 ? (total / targetAmt * 100) : null;
        const outletM = Dashboard._calcOutletMetrics(rows);
        const invCount  = new Set(mainRows.map(r => r.invNum)).size;

        const modeLabel = Dashboard._amountMode === 'gross' ? 'Gross' : 'Net';

        const fmtFull = (n) => Math.round(n || 0).toLocaleString('th-TH');

        // Revenue progress indicator — semantic color only (green/amber/red), neutral otherwise
        const progressPct   = pct !== null ? Math.max(0, Math.min(100, pct)) : 0;
        const progressColor = pct === null ? 'bg-slate-200' : pct >= 100 ? 'bg-emerald-500' : pct >= 80 ? 'bg-amber-500' : 'bg-red-500';

        const skuIcon = Dashboard._ICONS.box('w-4 h-4');
        const skuSettingsLink = Dashboard._skuWhitelist
            ? `กรอง ${Dashboard._skuWhitelist.size} SKU · <span class="db-kpi-link" onclick="Dashboard.openSkuWhitelistModal()">แก้ไข</span>`
            : `ทุก SKU · <span class="db-kpi-link" onclick="Dashboard.openSkuWhitelistModal()">ตั้งค่า</span>`;

        el.innerHTML = `
            <div class="db-kpi-card">
                <div class="db-kpi-card-head">
                    <span class="db-kpi-icon">${Dashboard._ICONS.coin('w-4 h-4')}</span>
                    <span class="db-kpi-label">ยอด ${modeLabel} (หลัก)</span>
                </div>
                <div class="db-kpi-value">${Dashboard._fmt(total)}</div>
                <div class="flex items-center justify-between text-[11px] text-gray-400">
                    <span>${targetAmt > 0 ? `Target ${Dashboard._fmt(targetAmt)}` : 'ยังไม่ตั้ง Target'}</span>
                    ${pct !== null ? Dashboard._pctBadge(pct) : '<span class="text-gray-300">—</span>'}
                </div>
                <div class="db-progress-track"><div class="db-progress-fill ${progressColor}" style="width:${progressPct}%"></div></div>
            </div>

            <div class="db-kpi-card">
                <div class="db-kpi-card-head">
                    <span class="db-kpi-icon">${Dashboard._ICONS.store('w-4 h-4')}</span>
                    <span class="db-kpi-label">ร้านค้า</span>
                </div>
                <div class="db-kpi-value">${outletM.outletCount.toLocaleString()}</div>
                <div class="db-kpi-sub">ร้านที่มียอดขายเดือนนี้</div>
            </div>

            <div class="db-kpi-card">
                <div class="db-kpi-card-head">
                    <span class="db-kpi-icon">${skuIcon}</span>
                    <span class="db-kpi-label">Productivity</span>
                </div>
                <div class="db-kpi-split">
                    <div>
                        <div class="db-kpi-value db-kpi-value--sm">${Dashboard._fmtSku(outletM.avgSku)}</div>
                        <div class="db-kpi-sub">SKU เฉลี่ย/ร้าน</div>
                    </div>
                    <div>
                        <div class="db-kpi-value db-kpi-value--sm">${invCount.toLocaleString()}</div>
                        <div class="db-kpi-sub">Invoice</div>
                    </div>
                </div>
                <div class="db-kpi-sub">${skuSettingsLink}</div>
            </div>

            <div class="db-kpi-card">
                <div class="db-kpi-card-head">
                    <span class="db-kpi-icon">${Dashboard._ICONS.compare('w-4 h-4')}</span>
                    <span class="db-kpi-label">ยอด/ร้าน ตามสาย</span>
                </div>
                <div class="db-kpi-split">
                    <div>
                        <div class="db-kpi-value db-kpi-value--sm">${outletM.v.avgVol > 0 ? fmtFull(outletM.v.avgVol) : '—'}</div>
                        <div class="db-kpi-sub">สาย V${outletM.v.outletCount > 0 ? ` · ${outletM.v.outletCount} ร้าน` : ''}</div>
                    </div>
                    <div>
                        <div class="db-kpi-value db-kpi-value--sm">${outletM.c.avgVol > 0 ? fmtFull(outletM.c.avgVol) : '—'}</div>
                        <div class="db-kpi-sub">สาย C${outletM.c.outletCount > 0 ? ` · ${outletM.c.outletCount} ร้าน` : ''}</div>
                    </div>
                </div>
            </div>
        `;
    },

    _pctBadge: (pct) => {
        const color = pct >= 100 ? 'text-emerald-600' : pct >= 80 ? 'text-amber-600' : 'text-red-500';
        return `<span class="${color}">${pct.toFixed(1)}%</span>`;
    },

    _renderRouteTable: () => {
        const tbody = document.getElementById('db-route-tbody');
        if (!tbody) return;
        const isAdmin = Dashboard._session.role !== 'sales';
        const routes = Dashboard._getRoutes();
        if (!routes.length || !Dashboard._rows.length) {
            tbody.innerHTML = `<tr><td colspan="7" class="text-center py-8 text-gray-400 text-sm">ยังไม่มีข้อมูล</td></tr>`;
            return;
        }

        const rowData = routes.map(r => {
            const rows = Dashboard._rows.filter(rx => rx.sCode === r && !Dashboard.EXCLUDED_BRANDS.has(rx.brandDesc));
            const amt  = rows.reduce((s,rx) => s + Dashboard._amt(rx), 0);
            const tgt  = Dashboard._targets[r] || 0;
            const pct  = tgt > 0 ? (amt / tgt * 100) : null;
            const om   = Dashboard._calcOutletMetrics(rows);
            return { r, amt, tgt, pct, avgSku: om.avgSku, avgVolV: om.v.avgVol, avgVolC: om.c.avgVol };
        }).sort((a,b) => b.amt - a.amt);

        const maxAmt = Math.max(...rowData.map(d => d.amt), 1);

        const fmtFull = (n) => Math.round(n || 0).toLocaleString('th-TH');
        tbody.innerHTML = rowData.map(({ r, amt, tgt, pct, avgSku, avgVolV, avgVolC }) => {
            const barW = Math.round((amt / maxAmt) * 100);
            const pctStr = pct !== null ? Dashboard._pctBadgeInline(pct) : '<span class="text-gray-300 text-xs">—</span>';
            const isActive = Dashboard._drillRoute === r;
            const rowCls = isAdmin ? 'cursor-pointer hover:bg-indigo-50 transition' : '';
            const activeCls = isActive ? 'bg-indigo-50 font-black' : '';
            return `
            <tr class="${rowCls} ${activeCls}" ${isAdmin ? `onclick="Dashboard._drillToRoute('${r}')"` : ''}>
                <td class="px-3 py-2.5">
                    <div class="font-bold text-gray-800 text-xs">${r}</div>
                    <div class="h-1.5 bg-gray-100 rounded-full mt-1 w-full">
                        <div class="h-1.5 bg-emerald-400 rounded-full" style="width:${barW}%"></div>
                    </div>
                </td>
                <td class="px-3 py-2.5 text-right font-bold text-gray-800 text-xs tabular-nums">${Dashboard._fmt(amt)}</td>
                <td class="px-3 py-2.5 text-right text-xs text-gray-400 tabular-nums">${tgt > 0 ? Dashboard._fmt(tgt) : '—'}</td>
                <td class="px-3 py-2.5 text-right">${pctStr}</td>
                <td class="px-3 py-2.5 text-right text-xs font-bold text-cyan-700 tabular-nums">${Dashboard._fmtSku(avgSku)}</td>
                <td class="px-3 py-2.5 text-right text-xs font-bold text-pink-700 tabular-nums">${avgVolV > 0 ? fmtFull(avgVolV) : '—'}</td>
                <td class="px-3 py-2.5 text-right text-xs font-bold text-orange-600 tabular-nums">${avgVolC > 0 ? fmtFull(avgVolC) : '—'}</td>
                <td class="px-3 py-2.5 text-center">
                    ${isAdmin ? `<button onclick="event.stopPropagation();Dashboard._drillToRoute('${r}')" class="text-[10px] text-indigo-400 hover:text-indigo-700 font-bold">▶</button>` : ''}
                </td>
            </tr>`;
        }).join('');

        // Total row
        const totalAmt = rowData.reduce((s,d) => s + d.amt, 0);
        const totalTgt = rowData.reduce((s,d) => s + d.tgt, 0);
        const totalPct = totalTgt > 0 ? totalAmt/totalTgt*100 : null;
        const filteredRows = Dashboard._getFilteredRows().filter(r => !Dashboard.EXCLUDED_BRANDS.has(r.brandDesc));
        const totalOm = Dashboard._calcOutletMetrics(filteredRows);
        tbody.innerHTML += `
        <tr class="border-t-2 border-gray-200 bg-gray-50 font-black">
            <td class="px-3 py-2.5 text-xs text-gray-600">รวมทั้งหมด</td>
            <td class="px-3 py-2.5 text-right text-xs tabular-nums text-emerald-700">${Dashboard._fmt(totalAmt)}</td>
            <td class="px-3 py-2.5 text-right text-xs tabular-nums text-gray-500">${totalTgt > 0 ? Dashboard._fmt(totalTgt) : '—'}</td>
            <td class="px-3 py-2.5 text-right text-xs">${totalPct !== null ? Dashboard._pctBadgeInline(totalPct) : '—'}</td>
            <td class="px-3 py-2.5 text-right text-xs tabular-nums text-cyan-700">${Dashboard._fmtSku(totalOm.avgSku)}</td>
            <td class="px-3 py-2.5 text-right text-xs tabular-nums text-pink-700">${Math.round(totalOm.v.avgVol||0).toLocaleString('th-TH')}</td>
            <td class="px-3 py-2.5 text-right text-xs tabular-nums text-orange-600">${Math.round(totalOm.c.avgVol||0).toLocaleString('th-TH')}</td>
            <td></td>
        </tr>`;
    },

    _pctBadgeInline: (pct) => {
        const cls = pct >= 100 ? 'text-emerald-600' : pct >= 80 ? 'text-amber-500' : 'text-red-500';
        return `<span class="text-xs font-black ${cls}">${pct.toFixed(1)}%</span>`;
    },

    _drillToRoute: (r) => {
        Dashboard._drillRoute    = Dashboard._drillRoute === r ? null : r;
        Dashboard._drillShopType = null;
        Dashboard._drillCategory = null;
        Dashboard._drillBrand    = null;
        Dashboard._render();
    },

    _renderShopTypes: () => {
        const el = document.getElementById('db-shoptype-body');
        if (!el) return;
        // ใช้ rows ก่อนกรอง shopType (เพื่อแสดง % ของทุกประเภท)
        const baseRows = Dashboard._getFilteredRows();
        // คำนวณโดยไม่กรอง shopType
        const allRows = Dashboard._drillShopType
            ? (() => {
                const saved = Dashboard._drillShopType;
                Dashboard._drillShopType = null;
                const r = Dashboard._getFilteredRows();
                Dashboard._drillShopType = saved;
                return r;
            })()
            : baseRows;

        if (!allRows.length) { el.innerHTML = '<p class="text-center text-gray-400 text-xs py-4">ยังไม่มีข้อมูล</p>'; return; }

        const byType = {};
        allRows.forEach(r => {
            const t = r.shopType || 'Other';
            byType[t] = (byType[t] || 0) + Dashboard._amt(r);
        });
        const sorted = Object.entries(byType).sort((a,b) => b[1]-a[1]);
        const total  = sorted.reduce((s,[,v]) => s + v, 0);
        const max    = sorted[0]?.[1] || 1;

        // อัปเดต hint
        const hint = document.getElementById('db-shoptype-hint');
        if (hint) {
            if (Dashboard._drillShopType) {
                hint.innerHTML = `<button onclick="Dashboard._drillToShopType('${Dashboard._drillShopType.replace(/'/g,"\\'")}');" class="text-xs text-blue-500 hover:text-blue-800 font-bold">✕ ยกเลิก</button>`;
            } else {
                hint.textContent = 'กดเพื่อกรอง';
                hint.className = 'text-xs text-gray-400';
            }
        }

        el.innerHTML = sorted.map(([type, amt]) => {
            const pct     = (amt / total * 100).toFixed(1);
            const barW    = Math.round((amt / max) * 100);
            const isActive = Dashboard._drillShopType === type;
            return `
            <div class="cursor-pointer group transition rounded-lg p-1.5 -mx-1.5 ${isActive ? 'bg-blue-50' : 'hover:bg-gray-50'}"
                 onclick="Dashboard._drillToShopType('${type.replace(/'/g,"\\'")}')">
                <div class="flex items-center justify-between mb-0.5">
                    <span class="text-xs font-bold ${isActive ? 'text-blue-700' : 'text-gray-700'} group-hover:text-blue-700 transition">${type}</span>
                    <span class="text-xs tabular-nums text-gray-500">${pct}%</span>
                </div>
                <div class="h-2 bg-gray-100 rounded-full overflow-hidden">
                    <div class="h-2 rounded-full transition-all ${isActive ? 'bg-blue-500' : 'bg-blue-400'}" style="width:${barW}%"></div>
                </div>
                <div class="text-[10px] ${isActive ? 'text-blue-600 font-bold' : 'text-gray-400'} mt-0.5 tabular-nums">${Dashboard._fmt(amt)}</div>
            </div>`;
        }).join('');
    },

    _drillToShopType: (type) => {
        // toggle — กดซ้ำเพื่อยกเลิก
        Dashboard._drillShopType = Dashboard._drillShopType === type ? null : type;
        Dashboard._drillCategory = null;
        Dashboard._drillBrand    = null;
        Dashboard._render();
    },

    _renderCategories: () => {
        const mainEl    = document.getElementById('db-category-body');
        if (!mainEl) return;

        const rows = Dashboard._getFilteredRows();
        if (!rows.length) {
            if(mainEl) mainEl.innerHTML = '<p class="text-center text-gray-400 text-xs py-4">ยังไม่มีข้อมูล</p>';
            return;
        }

        // ใช้ brandDesc แทน catDesc สำหรับ breakdown หลัก
        const mainRows   = rows.filter(r => !Dashboard.EXCLUDED_BRANDS.has(r.brandDesc));

        // แยก Confirm vs Pending ใน Credit rows
        const creditRows   = mainRows.filter(r => /C\d/.test(String(r.sCode||'')));
        const confirmRows  = creditRows.filter(r => String(r.deliveryStatus||'').toLowerCase() === 'confirm');
        const pendingRows  = creditRows.filter(r => String(r.deliveryStatus||'').toLowerCase() === 'pending');
        const totalConfirm = confirmRows.reduce((s,r) => s + Dashboard._amt(r), 0);
        const totalPending = pendingRows.reduce((s,r) => s + Dashboard._amt(r), 0);
        const pendInvCount = new Set(pendingRows.map(r => r.invNum).filter(Boolean)).size;

        // inject Credit Delivery Status section ถ้ามี credit rows
        const creditStatusEl = document.getElementById('db-credit-delivery');
        if (creditStatusEl && creditRows.length > 0) {
            creditStatusEl.style.display = 'block';
            creditStatusEl.innerHTML = `
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px;">
                <div class="bg-emerald-50 border border-emerald-100 rounded-xl p-3">
                    <div class="text-xs font-bold text-emerald-700 mb-1">✅ Confirm</div>
                    <div class="text-lg font-black text-emerald-800">${Dashboard._fmt(totalConfirm)}</div>
                    <div class="text-xs text-gray-400">${confirmRows.length} รายการ</div>
                </div>
                <div class="bg-amber-50 border border-amber-100 rounded-xl p-3 cursor-pointer hover:bg-amber-100 transition"
                     onclick="Dashboard._showPendingInvoices()">
                    <div class="text-xs font-bold text-amber-700 mb-1">⏳ รอ Confirm</div>
                    <div class="text-lg font-black text-amber-800">${Dashboard._fmt(totalPending)}</div>
                    <div class="text-xs text-gray-400">${pendInvCount} invoice · <span class="text-indigo-500 font-bold">ดูรายละเอียด →</span></div>
                </div>
            </div>`;
        } else if (creditStatusEl) {
            creditStatusEl.style.display = 'none';
        }

        const renderBrandBars = (brandRows, el) => {
            if (!brandRows.length) { el.innerHTML = '<p class="text-center text-gray-400 text-xs py-4">ไม่มียอด</p>'; return; }
            const byBrand = {};
            brandRows.forEach(r => { byBrand[r.brandDesc] = (byBrand[r.brandDesc] || 0) + Dashboard._amt(r); });
            const sorted = Object.entries(byBrand).sort((a,b) => b[1]-a[1]);
            const total  = sorted.reduce((s,[,v]) => s + v, 0);
            const max    = sorted[0]?.[1] || 1;

            el.innerHTML = `<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">` +
                sorted.map(([brand, amt]) => {
                    const pct  = (amt / total * 100).toFixed(1);
                    const barW = Math.round((amt / max) * 100);
                    const isActive = Dashboard._drillCategory === brand;
                    return `
                    <div class="cursor-pointer bg-gray-50 hover:bg-indigo-50 rounded-xl p-3 transition border border-transparent ${isActive ? 'border-indigo-300 bg-indigo-50' : ''}"
                         onclick="Dashboard._drillToCategory('${brand.replace(/'/g,"\\'")}')">
                        <div class="flex items-center justify-between mb-1">
                            <span class="text-xs font-black text-gray-700">${brand}</span>
                            <span class="text-xs text-gray-500">${pct}%</span>
                        </div>
                        <div class="h-2 bg-gray-200 rounded-full mb-1.5">
                            <div class="h-2 rounded-full bg-emerald-400" style="width:${barW}%"></div>
                        </div>
                        <div class="font-black text-sm text-emerald-700 tabular-nums">${Dashboard._fmt(amt)}</div>
                    </div>`;
                }).join('') + `</div>`;
        };

        renderBrandBars(mainRows, mainEl);

    },

    // ─── Pending Invoice Modal ──────────────────────────────────────────────
    _showPendingInvoices: () => {
        const rows = Dashboard._getFilteredRows()
            .filter(r => /C\d/.test(String(r.sCode||'')) && String(r.deliveryStatus||'').toLowerCase() === 'pending');

        // group by invNum
        const byInv = {};
        rows.forEach(r => {
            const inv = r.invNum || r.soNum || '—';
            if (!byInv[inv]) byInv[inv] = { sCode: r.sCode, custName: r.custName, net: 0, items: 0, kpiDate: r.kpiDate };
            byInv[inv].net   += r.net || 0;
            byInv[inv].items++;
        });
        const sorted = Object.entries(byInv).sort((a,b) => b[1].net - a[1].net);

        let modal = document.getElementById('db-pending-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'db-pending-modal';
            modal.style.cssText = 'display:none;position:fixed;inset:0;background:rgba(0,0,0,0.6);backdrop-filter:blur(4px);z-index:9999;align-items:center;justify-content:center;padding:16px;';
            document.body.appendChild(modal);
        }

        const totalPending = sorted.reduce((s,[,d]) => s + d.net, 0);
        modal.innerHTML = `
        <div style="background:#fff;border-radius:24px;width:100%;max-width:560px;max-height:88dvh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 80px rgba(0,0,0,0.3);">
            <div style="padding:18px 20px;border-bottom:1px solid #f1f5f9;display:flex;justify-content:space-between;align-items:center;flex-shrink:0;">
                <div>
                    <div style="font-size:15px;font-weight:900;color:#111827;">⏳ Invoice รอ Confirm</div>
                    <div style="font-size:11px;color:#9ca3af;margin-top:2px;">${sorted.length} invoice · รวม ${Dashboard._fmt(totalPending)}</div>
                </div>
                <button onclick="document.getElementById('db-pending-modal').style.display='none'"
                    style="width:30px;height:30px;border-radius:50%;border:1px solid #e5e7eb;background:#fff;color:#9ca3af;font-size:14px;cursor:pointer;font-weight:700;">✕</button>
            </div>
            <div style="flex:1;overflow-y:auto;padding:12px 20px;">
                ${sorted.length === 0
                    ? '<div style="text-align:center;padding:24px;color:#9ca3af;">ไม่มี invoice รอ Confirm</div>'
                    : sorted.map(([inv, d]) => `
                    <div style="background:#fefce8;border:1px solid #fde68a;border-radius:12px;padding:10px 14px;margin-bottom:8px;">
                        <div style="display:flex;justify-content:space-between;align-items:center;">
                            <div>
                                <div style="font-size:12px;font-weight:900;color:#111827;font-family:monospace;">${inv}</div>
                                <div style="font-size:11px;color:#6b7280;margin-top:2px;">${d.sCode} · ${d.custName || '—'}</div>
                                ${d.kpiDate ? `<div style="font-size:10px;color:#9ca3af;">${d.kpiDate}</div>` : ''}
                            </div>
                            <div style="text-align:right;">
                                <div style="font-size:14px;font-weight:900;color:#b45309;">${Dashboard._fmt(d.net)}</div>
                                <div style="font-size:10px;color:#9ca3af;">${d.items} รายการ</div>
                            </div>
                        </div>
                    </div>`).join('')}
            </div>
        </div>`;
        modal.style.display = 'flex';
    },

    _drillToCategory: (cat) => {
        Dashboard._drillCategory = Dashboard._drillCategory === cat ? null : cat;
        Dashboard._drillBrand = null;
        Dashboard._render();
    },

    _renderBrands: () => {
        const panel = document.getElementById('db-brand-panel');
        const body  = document.getElementById('db-brand-body');
        const title = document.getElementById('db-brand-title');
        if (!panel || !body) return;

        if (!Dashboard._drillCategory) { panel.classList.add('hidden'); return; }
        panel.classList.remove('hidden');
        if (title) title.textContent = `🏷️ SKU — ${Dashboard._drillCategory}`;

        // drill จาก brandDesc → แสดง prodName ย่อย
        const rows = Dashboard._getFilteredRows().filter(r => r.brandDesc === Dashboard._drillCategory);
        const byProd = {};
        rows.forEach(r => {
            const key = r.prodName || r.prodCode || '—';
            byProd[key] = (byProd[key] || 0) + Dashboard._amt(r);
        });
        const sorted = Object.entries(byProd).sort((a,b) => b[1]-a[1]);
        const max = sorted[0]?.[1] || 1;

        body.innerHTML = `<div class="flex flex-wrap gap-2">` + sorted.map(([prod, amt]) => {
            const barW = Math.round((amt / max) * 100);
            const isActive = Dashboard._drillBrand === prod;
            return `
            <div class="cursor-pointer flex-1 min-w-[160px] bg-gray-50 hover:bg-indigo-50 border border-transparent ${isActive ? 'border-indigo-300 bg-indigo-50' : ''} rounded-xl p-3 transition"
                 onclick="Dashboard._drillToBrand('${prod.replace(/'/g,"\\'")}')">
                <div class="flex items-center justify-between mb-1">
                    <span class="text-xs font-black text-gray-700 leading-tight">${prod}</span>
                </div>
                <div class="h-1.5 bg-gray-200 rounded-full mb-1.5">
                    <div class="h-1.5 rounded-full bg-indigo-400" style="width:${barW}%"></div>
                </div>
                <div class="font-black text-sm text-indigo-700 tabular-nums">${Dashboard._fmt(amt)}</div>
            </div>`;
        }).join('') + `</div>`;
    },

    _drillToBrand: (brand) => {
        Dashboard._drillBrand = Dashboard._drillBrand === brand ? null : brand;
        Dashboard._render();
    },

    _renderProducts: () => {
        const panel = document.getElementById('db-product-panel');
        const body  = document.getElementById('db-product-body');
        const title = document.getElementById('db-product-title');
        if (!panel || !body) return;

        if (!Dashboard._drillBrand) { panel.classList.add('hidden'); return; }
        panel.classList.remove('hidden');
        if (title) title.textContent = `📦 ${Dashboard._drillBrand}`;

        const rows = Dashboard._getFilteredRows()
            .filter(r => r.brandDesc === Dashboard._drillCategory && r.prodName === Dashboard._drillBrand);

        const byProd = {};
        rows.forEach(r => {
            if (!byProd[r.prodCode]) byProd[r.prodCode] = { name: r.prodName, amt: 0, qty: 0, inv: new Set() };
            byProd[r.prodCode].amt += Dashboard._amt(r);
            byProd[r.prodCode].qty += r.qtyEA;
            byProd[r.prodCode].inv.add(r.invNum);
        });

        const sorted = Object.entries(byProd).sort((a,b) => b[1].amt - a[1].amt);

        body.innerHTML = `
        <table class="w-full text-xs min-w-[400px]">
            <thead class="bg-gray-50">
                <tr>
                    <th class="px-3 py-2 text-left font-bold text-gray-500">Product</th>
                    <th class="px-3 py-2 text-right font-bold text-gray-500">ยอด</th>
                    <th class="px-3 py-2 text-right font-bold text-gray-500">จำนวน (EA)</th>
                    <th class="px-3 py-2 text-right font-bold text-gray-500">Invoice</th>
                </tr>
            </thead>
            <tbody>
                ${sorted.map(([code, d], i) => `
                <tr class="${i % 2 === 0 ? '' : 'bg-gray-50'}">
                    <td class="px-3 py-2">
                        <div class="font-bold text-gray-800 leading-tight">${d.name}</div>
                        <div class="text-[10px] text-gray-400 font-mono">${code}</div>
                    </td>
                    <td class="px-3 py-2 text-right font-black text-purple-700 tabular-nums">${Dashboard._fmt(d.amt)}</td>
                    <td class="px-3 py-2 text-right text-gray-600 tabular-nums">${d.qty.toLocaleString()}</td>
                    <td class="px-3 py-2 text-right text-gray-500 tabular-nums">${d.inv.size}</td>
                </tr>`).join('')}
                <tr class="border-t-2 border-gray-200 bg-gray-50 font-black">
                    <td class="px-3 py-2 text-gray-600">รวม</td>
                    <td class="px-3 py-2 text-right text-purple-700 tabular-nums">${Dashboard._fmt(sorted.reduce((s,[,d])=>s+d.amt,0))}</td>
                    <td class="px-3 py-2 text-right text-gray-600 tabular-nums">${sorted.reduce((s,[,d])=>s+d.qty,0).toLocaleString()}</td>
                    <td class="px-3 py-2 text-right text-gray-500">${new Set(rows.map(r=>r.invNum)).size}</td>
                </tr>
            </tbody>
        </table>`;
    },

    // ─── Helpers ─────────────────────────────────────────────────────────
    _fmt: (n) => {
        if (n >= 1_000_000) return (n/1_000_000).toFixed(2) + 'M';
        if (n >= 1_000)     return (n/1_000).toFixed(1) + 'K';
        return n.toLocaleString('th-TH', { maximumFractionDigits: 0 });
    },

    _showUploadBar: (label, pct) => {
        const bar = document.getElementById('db-upload-bar');
        const prog = document.getElementById('db-upload-progress');
        const lbl  = document.getElementById('db-upload-label');
        if (bar) bar.classList.remove('hidden');
        if (prog) prog.style.width = pct + '%';
        if (lbl) lbl.textContent = label;
    },

    _hideUploadBar: () => {
        const bar = document.getElementById('db-upload-bar');
        if (bar) bar.classList.add('hidden');
    },

    // ✅ Toast แทน alert() — ไม่ block UI
    _toast: (msg, isError = false) => {
        if (typeof UI !== 'undefined' && UI.showSaveToast) {
            isError ? UI.showErrorToast(msg) : UI.showSaveToast(msg);
            return;
        }
        // fallback: สร้าง toast เองถ้า UI ไม่พร้อม
        let t = document.getElementById('_db-toast');
        if (!t) {
            t = document.createElement('div');
            t.id = '_db-toast';
            t.style.cssText = 'position:fixed;bottom:24px;left:50%;transform:translateX(-50%) translateY(80px);padding:10px 20px;border-radius:10px;font-size:13px;font-weight:700;color:#fff;z-index:99999;transition:transform 0.3s,opacity 0.3s;opacity:0;font-family:Prompt,sans-serif;';
            document.body.appendChild(t);
        }
        t.style.background = isError ? '#dc2626' : '#111827';
        t.textContent = msg;
        t.style.transform = 'translateX(-50%) translateY(0)';
        t.style.opacity = '1';
        clearTimeout(t._tid);
        t._tid = setTimeout(() => { t.style.transform = 'translateX(-50%) translateY(80px)'; t.style.opacity = '0'; }, 3000);
    },

    // ─── Active Campaign Coverage on Dashboard ──────────────────────────
    _renderCampaignSection: async () => {
        const el = document.getElementById('db-campaign-section');
        if (!el) return;

        if (typeof SkuDist === 'undefined' || typeof cloudDB === 'undefined') {
            el.classList.add('hidden'); return;
        }

        try {
            const nowYM = DateUtil ? DateUtil.currentYM() : '';
            const snap  = await cloudDB.collection('skuDistribution')
                .where('centerId', '==', window.CENTER_DOC || '')
                .get();

            // แสดงทุก campaign ที่ยังไม่หมดอายุ (endYM >= ปัจจุบัน)
            const active = snap.docs
                .map(d => ({ id: d.id, ...d.data() }))
                .filter(c => c.endYM >= nowYM && (c.groups || []).length > 0);

            if (!active.length) { el.classList.add('hidden'); return; }

            if (SkuDist._allProdOptions.length === 0) await SkuDist._loadProdOptions();

            // build custCode → route index (คงที่ไม่ขึ้นกับเดือน)
            const custToRoute = {};
            const routes = State?.db?.routeList || [];
            routes.forEach(route => {
                (State.db.routes?.[route] || []).forEach(s => {
                    custToRoute[String(s.id)] = route;
                });
            });

            // helper: range เดือน
            const getRange = (startYM, endYM) => {
                const months = []; let [y, m] = startYM.split('_').map(Number);
                const [ey, em] = endYM.split('_').map(Number);
                while (y < ey || (y === ey && m <= em)) {
                    months.push(`${y}_${String(m).padStart(2,'0')}`);
                    m++; if (m > 12) { m = 1; y++; }
                }
                return months;
            };

            // helper: โหลด rows ของเดือน (cached + in-flight dedup + tag _route)
            const loadMonthRows = async (ym) => {
                const cacheKey = ym;
                if (Dashboard._rowCache[cacheKey]) return Dashboard._rowCache[cacheKey];
                // ✅ PERF: in-flight dedup — กันโหลดเดือนเดียวกันซ้ำซ้อนตอนหลาย campaign ยิงพร้อมกัน
                if (Dashboard._rowCacheInflight?.[cacheKey]) return Dashboard._rowCacheInflight[cacheKey];
                Dashboard._rowCacheInflight = Dashboard._rowCacheInflight || {};
                Dashboard._rowCacheInflight[cacheKey] = (async () => {
                    try {
                        // ✅ FIX: ใช้ key จาก _ymKeyMap
                        const key = (Dashboard._ymKeyMap && Dashboard._ymKeyMap[ym]) || ym;
                        const chunks = await cloudDB.collection('sellout').doc(key).collection('chunks').get();
                        let rows = [];
                        chunks.forEach(doc => rows = rows.concat(doc.data().rows || []));
                        rows.forEach(r => { r._route = custToRoute[String(r.custCode||'')] || null; });
                        Dashboard._rowCache[cacheKey] = rows;
                        return rows;
                    } catch(e) {
                        Dashboard._rowCache[cacheKey] = [];
                        return [];
                    } finally {
                        delete Dashboard._rowCacheInflight[cacheKey];
                    }
                })();
                return Dashboard._rowCacheInflight[cacheKey];
            };

            el.innerHTML = '<p class="text-xs text-gray-400 text-center py-3">⏳ กำลังโหลดข้อมูล campaign...</p>';
            el.classList.remove('hidden');

            const cards = await Promise.all(active.map(async campaign => {
                try {
                    // โหลด rows ทุกเดือนใน campaign range
                    const months = getRange(campaign.startYM, campaign.endYM);
                    // ✅ PERF: โหลดทุกเดือนพร้อมกัน แทนทีละเดือน
                    const monthResults = await Promise.all(months.map(ym => loadMonthRows(ym)));
                    let allRows = monthResults.flat();

                    const targetUnit    = campaign.targetUnit || 'pct';
                    const defaultTarget = campaign.defaultTarget ?? 80;
                    const rawTargets    = campaign.routeTargets || {};
                    const groups        = campaign.groups || [];

                    const groupSummaries = groups.map(g => {
                        // ช่วงวันที่ + ขวดขั้นต่ำ (CampaignRule ใน bottle-dist.js)
                        const gRows = CampaignRule.filter(campaign, g, allRows);
                        const items = routes.map(route => {
                            const allStores = (State.db.routes?.[route] || []).map(s => String(s.id));
                            // นับตาม Salesman Code ของแถวขาย — เหมือนการ์ดเซล/Sup
                            const matched = gRows.filter(r => CampaignRule.routeOf(r) === route);
                            return { route, total: allStores.length, bought: new Set(matched.map(r => String(r.custCode))).size };
                        });
                        // กติกาเดียวกับการ์ดเซล/Sup (CampaignRule.progressSum ใน bottle-dist.js)
                        return { name: g.name, P: CampaignRule.progressSum(campaign, items) };
                    });

                    const startLbl = DateUtil ? DateUtil.ymToThaiShort(campaign.startYM) : campaign.startYM;
                    const endLbl   = DateUtil ? DateUtil.ymToThaiShort(campaign.endYM)   : campaign.endYM;

                    return `
                    <div class="bg-white rounded-2xl shadow-sm border border-pink-100 overflow-hidden">
                        <div class="flex items-center justify-between px-4 py-3 border-b border-pink-100 bg-pink-50/50">
                            <div class="flex items-center gap-2">
                                <span class="text-base">🎯</span>
                                <span class="text-sm font-black text-gray-800">${campaign.name}</span>
                                <span class="text-xs text-gray-400 font-medium">${CampaignRule.periodLabel(campaign)} · ยอดรวมทั้งช่วง</span>
                            </div>
                            <button onclick="Dashboard._openCampaignDetail('${campaign.id}')" class="text-xs text-pink-600 font-bold hover:underline">ดูรายละเอียด →</button>
                        </div>
                        <div class="p-4 grid grid-cols-1 sm:grid-cols-${Math.min(groupSummaries.length, 4)} gap-4">
                            ${groupSummaries.map(gs => `
                            <div>
                                <div class="flex items-center justify-between mb-1.5">
                                    <span class="text-xs font-bold text-gray-600">${gs.name}</span>
                                    <span class="text-xs font-black" style="color:${gs.P.color}">${gs.P.pct === null ? '—' : gs.P.pct + '%'}</span>
                                </div>
                                <div style="margin-bottom:6px;">${CampaignRule.bar(gs.P)}</div>
                                <div class="flex justify-between text-[10px] text-gray-500">
                                    <span class="font-bold text-gray-800">${gs.P.bought.toLocaleString()}${gs.P.mode === 'none' ? '<span class="font-normal text-gray-400"> ร้าน</span>' : `<span class="font-normal text-gray-400">/${gs.P.tgtCount.toLocaleString()} ร้าน (target)</span>`}</span>
                                    <span class="font-bold" style="color:${gs.P.gapColor}">${gs.P.gapText}</span>
                                </div>
                                ${gs.P.noTgtBought ? `<div class="text-[10px] text-gray-400 mt-0.5">+ สายที่ไม่มีเป้า ${gs.P.noTgtBought.toLocaleString()} ร้าน (ไม่นับรวม)</div>` : ''}
                            </div>`).join('')}
                        </div>
                    </div>`;
                } catch(e) {
                    console.warn('Dashboard campaign card error:', e);
                    return '';
                }
            }));

            const html = cards.filter(Boolean).join('');
            if (html) { el.innerHTML = html; el.classList.remove('hidden'); }
            else       { el.classList.add('hidden'); }

        } catch(e) {
            console.warn('Dashboard._renderCampaignSection:', e);
            el.classList.add('hidden');
        }
    },


    // ─── Campaign Detail Modal — รายวัน แยกสาย ───────────────────────────
    _openCampaignDetail: async (campaignId) => {
        // สร้าง overlay
        let overlay = document.getElementById('_camp-detail-overlay');
        if (overlay) overlay.remove();
        overlay = document.createElement('div');
        overlay.id = '_camp-detail-overlay';
        overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.55);z-index:9990;display:flex;align-items:center;justify-content:center;padding:16px;';
        overlay.onclick = e => { if (e.target === overlay) overlay.remove(); };
        document.body.appendChild(overlay);

        // กล่องย่อ/ขยายได้: ลากมุมขวาล่าง (resize) หรือกดปุ่ม ⤢ ขยายเต็มจอ — เนื้อหาเลื่อนในกล่อง
        // (หัวตารางวันที่ + คอลัมน์สาย/รวม ติดอยู่กับที่ตอนเลื่อน, 2026-12-07)
        const box = document.createElement('div');
        box.id = '_camp-detail-box';
        box.style.cssText = 'background:#fff;border-radius:20px;width:min(1100px,96vw);height:min(760px,88vh);min-width:340px;min-height:280px;max-width:100vw;max-height:100vh;resize:both;display:flex;flex-direction:column;box-shadow:0 20px 60px rgba(0,0,0,0.3);font-family:Prompt,sans-serif;overflow:hidden;';
        const btnCss = 'width:30px;height:30px;border-radius:50%;border:1px solid #e5e7eb;background:#fff;font-size:15px;cursor:pointer;color:#6b7280;';
        const ctrlHtml = `<div style="display:flex;gap:6px;flex-shrink:0;">
                <button onclick="Dashboard._toggleCampaignMax()" id="_camp-detail-max" title="ขยายเต็มจอ / ย่อกลับ" style="${btnCss}">⤢</button>
                <button onclick="document.getElementById('_camp-detail-overlay').remove()" title="ปิด" style="${btnCss}">✕</button>
            </div>`;
        box.innerHTML = `<div style="padding:14px 20px;border-bottom:1px solid #f3f4f6;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-shrink:0;">
            <span style="font-size:15px;font-weight:900;color:#111827;">⏳ กำลังโหลด...</span>
            ${ctrlHtml}
        </div><div id="_camp-detail-tabs" style="padding:12px 20px 10px;flex-shrink:0;"></div>
        <div id="_camp-detail-body" style="padding:0 20px 16px;flex:1;min-height:0;overflow:auto;"><div style="text-align:center;padding:40px;color:#9ca3af;font-size:13px;">⏳ กำลังคำนวณ...</div></div>`;
        overlay.appendChild(box);

        try {
            // โหลด campaign
            const snap = await cloudDB.collection('skuDistribution').doc(campaignId).get();
            if (!snap.exists) return;
            const campaign = { id: snap.id, ...snap.data() };
            const groups   = campaign.groups || [];
            const routes   = State?.db?.routeList || [];

            // build custCode → route
            const custToRoute = {};
            routes.forEach(route => {
                (State.db.routes?.[route] || []).forEach(s => { custToRoute[String(s.id)] = route; });
            });

            // โหลด rows ทุกเดือน
            const getRange = (s, e) => {
                const ms = []; let [y, m] = s.split('_').map(Number);
                const [ey, em] = e.split('_').map(Number);
                while (y < ey || (y === ey && m <= em)) {
                    ms.push(`${y}_${String(m).padStart(2,'0')}`); m++; if (m > 12) { m = 1; y++; }
                }
                return ms;
            };
            const months = getRange(campaign.startYM, campaign.endYM);
            // ✅ PERF: โหลดทุกเดือนพร้อมกัน แทนทีละเดือน
            const monthResults = await Promise.all(months.map(async ym => {
                const cached = Dashboard._rowCache[ym];
                if (cached) return Array.isArray(cached) ? cached : (cached.rows || []);
                const key = (Dashboard._ymKeyMap && Dashboard._ymKeyMap[ym]) || ym;
                try {
                    const cs = await cloudDB.collection('sellout').doc(key).collection('chunks').get();
                    const r  = []; cs.forEach(d => r.push(...(d.data().rows || [])));
                    r.forEach(x => { x._route = custToRoute[String(x.custCode||'')] || null; });
                    Dashboard._rowCache[ym] = r;
                    return r;
                } catch(e) { return []; }
            }));
            let allRows = monthResults.flat();

            // แยกข้อมูลรายวัน (kpiDate) per route per group
            const rawTargets    = campaign.routeTargets || {};
            const targetUnit    = campaign.targetUnit || 'pct';
            const defaultTarget = campaign.defaultTarget ?? 80;

            // สร้างตาราง: rows = สาย, cols = วันที่ unique
            // kpiDate เป็น "dd/mm/yyyy" — เรียงตามวันที่จริง (เดิม sort แบบข้อความ + new Date() อ่านเป็นเดือน/วันแบบ US → หัวคอลัมน์เพี้ยน/เป็น "/2026")
            const kIso = d => { try { return BottleDist.parseKpi(d) || ''; } catch(e) { return ''; } };
            const allDates = [...new Set(allRows.filter(r => CampaignRule.inDates(campaign, r)).map(r => r.kpiDate).filter(Boolean))]
                .sort((a, b) => (kIso(a) || a).localeCompare(kIso(b) || b));

            const startLbl = DateUtil ? DateUtil.ymToThaiShort(campaign.startYM) : campaign.startYM;
            const endLbl   = DateUtil ? DateUtil.ymToThaiShort(campaign.endYM)   : campaign.endYM;

            // สร้าง HTML
            const headerEl = box.querySelector('div');
            headerEl.innerHTML = `
                <div style="display:flex;align-items:center;gap:10px;">
                    <span style="font-size:15px;font-weight:900;color:#111827;">🎯 ${campaign.name}</span>
                    <span style="font-size:11px;color:#9ca3af;font-weight:500;">${CampaignRule.periodLabel(campaign)}</span>
                </div>
                ${ctrlHtml}`;

            // ── pre-compute groupData (ใช้ร่วมกันทั้ง group tabs และ Daily tab) ──
            const groupData = groups.map(g => {
                const gRows = CampaignRule.filter(campaign, g, allRows); // ช่วงวันที่ + ขวดขั้นต่ำ
                const byRoute = {};
                routes.forEach(route => {
                    const stores   = (State.db.routes?.[route] || []).map(s => String(s.id));
                    const storeSet = new Set(stores);
                    const rawTgt   = rawTargets[route] ?? null;
                    const tgtPct   = rawTgt !== null
                        ? (targetUnit === 'count' ? (stores.length > 0 ? rawTgt/stores.length*100 : 0) : rawTgt)
                        : defaultTarget;
                    const tgtCount = Math.round(tgtPct / 100 * stores.length);
                    // นับตาม Salesman Code ของแถวขาย — เหมือนการ์ดเซล/Sup (CampaignRule.routeOf)
                    const matched  = gRows.filter(r => CampaignRule.routeOf(r) === route);
                    const byDate = {};
                    allDates.forEach(d => { byDate[d] = new Set(); });
                    // ร้านหนึ่งนับแค่ "วันแรก" ที่ซื้อในช่วงแคมเปญ — ซื้อซ้ำวันหลังไม่นับอีก
                    // (เดิมนับทุกวันที่มีบิล → ผลรวมรายวันเกินยอดร้านรวม เช่น 402V03 9/12 ขึ้น 25 แต่ยอดเพิ่มจริง 18, 2026-12-10)
                    const firstDate = {};
                    matched.forEach(r => {
                        const cust = String(r.custCode);
                        if (!r.kpiDate || !byDate[r.kpiDate]) return;
                        const k = kIso(r.kpiDate) || r.kpiDate;
                        if (!firstDate[cust] || k < firstDate[cust].k) firstDate[cust] = { k, d: r.kpiDate };
                    });
                    Object.entries(firstDate).forEach(([cust, f]) => byDate[f.d].add(cust));
                    const totalBought = new Set(matched.map(r => String(r.custCode))).size;
                    const P = CampaignRule.progress(campaign, route, totalBought, stores.length);
                    byRoute[route] = {
                        byDate, tgtPct,
                        tgtCount:    P.tgtCount || tgtCount, // ใช้ระบายสีช่องรายวัน (≥10% ของเป้า = เขียว)
                        total:       stores.length,
                        totalBought,
                        P,
                    };
                });
                return byRoute;
            });

            // หัวคอลัมน์วันที่: "10/11" + วันในสัปดาห์ (อาทิตย์สีแดง)
            const WD = ['อา','จ','อ','พ','พฤ','ศ','ส'];
            const dateHeadersHtml = allDates.map(d => {
                const iso = kIso(d);
                const dt  = iso ? new Date(iso + 'T00:00:00') : null;
                const lbl = dt ? `${dt.getDate()}/${dt.getMonth()+1}` : String(d).slice(0, 5);
                const wd  = dt ? WD[dt.getDay()] : '';
                const red = dt && dt.getDay() === 0;
                return `<th title="${d}" style="padding:6px 4px;min-width:34px;font-size:10px;font-weight:700;color:${red ? '#ef4444' : '#6b7280'};text-align:center;white-space:nowrap;background:#f9fafb;position:sticky;top:0;z-index:2;box-shadow:0 0 0 2px #fff;">${lbl}<div style="font-size:9px;font-weight:500;">${wd}</div></th>`;
            }).join('');

            // ตาราง สาย × วัน — คอลัมน์ "สาย" + "รวม" ติดซ้าย, หัววันที่ติดบน (เลื่อนในกล่อง _camp-detail-body)
            const stickL = (left, bg, z) => `position:sticky;left:${left}px;background:${bg};z-index:${z};box-shadow:0 0 0 2px #fff;`;
            const buildTable = (rd_all, gName) => {
                const dayTot = {};
                const rowsHtml = routes.map(route => {
                    const rd = rd_all[route];
                    const P  = rd.P; // CampaignRule.progress — กติกาเดียวกับการ์ด
                    const cells = allDates.map(d => {
                        const cnt = rd.byDate[d]?.size || 0;
                        dayTot[d] = (dayTot[d] || 0) + cnt;
                        const bg  = cnt > 0 ? (cnt >= rd.tgtCount*0.1 ? '#d1fae5' : '#fef3c7') : '#f9fafb';
                        const tc  = cnt > 0 ? (cnt >= rd.tgtCount*0.1 ? '#065f46' : '#92400e') : '#d1d5db';
                        return `<td style="text-align:center;padding:5px 4px;font-size:11px;font-weight:700;color:${tc};background:${bg};border-radius:6px;">${cnt||'—'}</td>`;
                    }).join('');
                    return `<tr>
                        <td style="padding:8px 10px;min-width:64px;font-size:12px;font-weight:800;color:#374151;white-space:nowrap;${stickL(0,'#fff',1)}">${route}</td>
                        <td style="padding:8px 6px;min-width:62px;text-align:center;${stickL(86,'#fff',1)}border-right:2px solid #e5e7eb;">
                            <span style="font-size:12px;font-weight:900;color:${P.color};">${P.pct === null ? '—' : P.pct + '%'}</span>
                            <div style="font-size:10px;color:#9ca3af;white-space:nowrap;">${rd.totalBought}${P.mode === 'none' ? ' ร้าน' : '/' + P.tgtCount}</div>
                        </td>
                        ${cells}
                    </tr>`;
                }).join('');
                const allBought = routes.reduce((s, r) => s + (rd_all[r]?.totalBought || 0), 0);
                const totRow = `<tr>
                    <td style="padding:8px 10px;font-size:11px;font-weight:900;color:#111827;white-space:nowrap;${stickL(0,'#eef2ff',1)}">รวมทุกสาย</td>
                    <td style="padding:8px 6px;text-align:center;font-size:11px;font-weight:900;color:#4338ca;${stickL(86,'#eef2ff',1)}border-right:2px solid #e5e7eb;">${allBought.toLocaleString()}</td>
                    ${allDates.map(d => `<td style="text-align:center;padding:5px 4px;font-size:11px;font-weight:900;color:#4338ca;background:#eef2ff;border-radius:6px;">${dayTot[d] || '—'}</td>`).join('')}
                </tr>`;
                return `<table style="border-collapse:separate;border-spacing:2px;min-width:100%;">
                        <thead><tr>
                            <th style="padding:8px 10px;min-width:64px;text-align:left;font-size:11px;font-weight:700;color:#6b7280;top:0;${stickL(0,'#f9fafb',3)}">สาย</th>
                            <th style="padding:8px 6px;min-width:62px;text-align:center;font-size:11px;font-weight:700;color:#6b7280;white-space:nowrap;top:0;${stickL(86,'#f9fafb',3)}">รวม</th>
                            ${dateHeadersHtml}
                        </tr></thead>
                        <tbody>${rowsHtml}${totRow}</tbody>
                    </table>
                    <div style="padding:8px 0 0;font-size:10px;color:#9ca3af;position:sticky;left:0;">
                        💡 ตัวเลข = จำนวนร้านใหม่ที่ซื้อ "${gName}" ครั้งแรกวันนั้น (ซื้อซ้ำวันหลังไม่นับอีก — รวมทุกช่อง = ยอดรวม) · สีเขียว = ดี · สีเหลือง = น้อย · ลากมุมขวาล่างเพื่อย่อ/ขยายกล่อง หรือกด ⤢ ขยายเต็มจอ
                    </div>`;
            };

            // สร้าง tab per group + Daily tab
            const totalTabs = groups.length + 1;
            const dailyIdx  = groups.length;

            const tabsHtml = [
                ...groups.map((g, gi) => `
                <button id="_ctab-${gi}" onclick="Dashboard._switchCampaignTab(${gi}, ${totalTabs})"
                    style="padding:7px 14px;border-radius:20px;border:none;font-size:12px;font-weight:800;cursor:pointer;transition:all 0.15s;
                           background:${gi===0?'#ec4899':'#f3f4f6'};color:${gi===0?'#fff':'#6b7280'};">${g.name}</button>`),
                `<button id="_ctab-${dailyIdx}" onclick="Dashboard._switchCampaignTab(${dailyIdx}, ${totalTabs})"
                    style="padding:7px 14px;border-radius:20px;border:none;font-size:12px;font-weight:800;cursor:pointer;transition:all 0.15s;
                           background:#f3f4f6;color:#6b7280;">📅 Daily</button>`
            ].join('');

            // group tabs — สาย × วัน เฉพาะ group นั้น
            const tabContents = groups.map((g, gi) =>
                `<div id="_ctab-content-${gi}" style="display:${gi===0?'block':'none'};">${buildTable(groupData[gi], g.name)}</div>`).join('');

            // ── Daily tab: group selector + แสดงทีละ group ───────────────
            const dailyGroupBtns = groups.map((g, gi) =>
                `<button id="_daily-g-${gi}" onclick="Dashboard._switchDailyGroup(${gi}, ${groups.length})"
                    style="padding:5px 12px;border-radius:16px;border:none;font-size:11px;font-weight:800;cursor:pointer;transition:all 0.15s;
                           background:${gi===0?'#ec4899':'#f3f4f6'};color:${gi===0?'#fff':'#6b7280'};">${g.name}</button>`
            ).join('');
            const dailyGroupContents = groups.map((g, gi) =>
                `<div id="_daily-content-${gi}" style="display:${gi===0?'block':'none'};">${buildTable(groupData[gi], g.name)}</div>`).join('');
            const dailyTabContent = `<div id="_ctab-content-${dailyIdx}" style="display:none;">
                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;position:sticky;left:0;">${dailyGroupBtns}</div>
                ${dailyGroupContents}
            </div>`;

            document.getElementById('_camp-detail-tabs').innerHTML = `<div style="display:flex;gap:8px;flex-wrap:wrap;">${tabsHtml}</div>`;
            document.getElementById('_camp-detail-body').innerHTML = `${tabContents}${dailyTabContent}`;

        } catch(e) {
            console.warn('_openCampaignDetail:', e);
            document.getElementById('_camp-detail-body').innerHTML = '<div style="text-align:center;padding:40px;color:#ef4444;font-size:13px;">❌ โหลดไม่สำเร็จ</div>';
        }
    },

    _switchCampaignTab: (gi, total) => {
        for (let i = 0; i < total; i++) {
            const tab     = document.getElementById(`_ctab-${i}`);
            const content = document.getElementById(`_ctab-content-${i}`);
            const isDaily = i === total - 1;
            if (tab) {
                tab.style.background = i === gi ? (isDaily ? '#6366f1' : '#ec4899') : '#f3f4f6';
                tab.style.color      = i === gi ? '#fff' : '#6b7280';
            }
            if (content) content.style.display = i === gi ? 'block' : 'none';
        }
    },

    // ⤢ ขยายกล่องรายละเอียดแคมเปญเต็มจอ / ย่อกลับขนาดเดิม
    _toggleCampaignMax: () => {
        const box = document.getElementById('_camp-detail-box');
        const ov  = document.getElementById('_camp-detail-overlay');
        if (!box || !ov) return;
        const isMax = box.dataset.max === '1';
        if (isMax) {
            Object.assign(box.style, { width: box.dataset.w || 'min(1100px,96vw)', height: box.dataset.h || 'min(760px,88vh)', borderRadius: '20px' });
            ov.style.padding = '16px'; box.dataset.max = '0';
        } else {
            box.dataset.w = box.style.width; box.dataset.h = box.style.height;
            Object.assign(box.style, { width: '100vw', height: '100vh', borderRadius: '0' });
            ov.style.padding = '0'; box.dataset.max = '1';
        }
        const b = document.getElementById('_camp-detail-max'); if (b) b.textContent = isMax ? '⤢' : '🗗';
    },

    _switchDailyGroup: (gi, total) => {
        for (let i = 0; i < total; i++) {
            const btn = document.getElementById(`_daily-g-${i}`);
            const cnt = document.getElementById(`_daily-content-${i}`);
            if (btn) { btn.style.background = i === gi ? '#ec4899' : '#f3f4f6'; btn.style.color = i === gi ? '#fff' : '#6b7280'; }
            if (cnt)  cnt.style.display = i === gi ? 'block' : 'none';
        }
    },

    // ─── SKU Whitelist Modal ──────────────────────────────────────────────
    openSkuWhitelistModal: async () => {
        let modal = document.getElementById('sku-whitelist-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'sku-whitelist-modal';
            modal.style.cssText = 'display:none;position:fixed;inset:0;background:rgba(0,0,0,0.6);backdrop-filter:blur(4px);z-index:9999;align-items:center;justify-content:center;padding:16px;';
            modal.innerHTML = `
            <div style="background:#fff;border-radius:24px;width:100%;max-width:560px;max-height:88dvh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 80px rgba(0,0,0,0.3);">
                <div style="padding:18px 20px;border-bottom:1px solid #f1f5f9;display:flex;justify-content:space-between;align-items:center;flex-shrink:0;">
                    <div>
                        <div style="font-size:15px;font-weight:900;color:#111827;">📦 SKU สำหรับคำนวณเฉลี่ย/ร้าน</div>
                        <div style="font-size:11px;color:#9ca3af;margin-top:2px;">ติ๊กเลือก SKU ที่ต้องการนับ — ไม่ติ๊กทั้งหมด = ใช้ทุก SKU</div>
                    </div>
                    <button onclick="Dashboard.closeSkuWhitelistModal()" style="width:30px;height:30px;border-radius:50%;border:1px solid #e5e7eb;background:#fff;color:#9ca3af;font-size:14px;cursor:pointer;font-weight:700;">✕</button>
                </div>
                <div style="padding:12px 20px;border-bottom:1px solid #f1f5f9;flex-shrink:0;display:flex;gap:8px;align-items:center;">
                    <input id="sku-wl-search" type="text" placeholder="🔍 ค้นหา prodCode หรือชื่อสินค้า..."
                        oninput="Dashboard._filterSkuList(this.value)"
                        style="flex:1;background:#f9fafb;border:1px solid #e5e7eb;border-radius:10px;padding:8px 12px;font-size:12px;outline:none;font-family:inherit;">
                    <button onclick="Dashboard._selectAllSku(true)" style="background:#f3f4f6;border:1px solid #e5e7eb;border-radius:8px;padding:6px 10px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;">ทั้งหมด</button>
                    <button onclick="Dashboard._selectAllSku(false)" style="background:#f3f4f6;border:1px solid #e5e7eb;border-radius:8px;padding:6px 10px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;">ล้าง</button>
                    <button onclick="Dashboard._refreshSkuOptions()" title="สแกนหา SKU ใหม่จากข้อมูลล่าสุด" style="background:#eef2ff;color:#4f46e5;border:1px solid #c7d2fe;border-radius:8px;padding:6px 10px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;">🔄 รีเฟรช</button>
                </div>
                <div style="padding:8px 20px;background:#f8fafc;flex-shrink:0;border-bottom:1px solid #f1f5f9;">
                    <span id="sku-wl-count" style="font-size:11px;font-weight:700;color:#6366f1;"></span>
                </div>
                <div id="sku-wl-list" style="flex:1;overflow-y:auto;padding:12px 20px;"></div>
                <div style="padding:14px 20px;border-top:1px solid #f1f5f9;display:flex;gap:10px;flex-shrink:0;">
                    <button onclick="Dashboard.closeSkuWhitelistModal()" style="flex:1;border:1px solid #e5e7eb;border-radius:12px;padding:11px;font-size:13px;font-weight:700;color:#6b7280;background:#fff;cursor:pointer;font-family:inherit;">ยกเลิก</button>
                    <button onclick="Dashboard.saveSkuWhitelist()" style="flex:1;border:none;border-radius:12px;padding:11px;font-size:13px;font-weight:700;color:#fff;background:#6366f1;cursor:pointer;font-family:inherit;">💾 บันทึก</button>
                </div>
            </div>`;
            document.body.appendChild(modal);
        }
        modal.style.display = 'flex';
        const listEl = document.getElementById('sku-wl-list');
        listEl.innerHTML = '<div style="text-align:center;padding:24px;color:#9ca3af;font-size:13px;">⏳ กำลังโหลด...</div>';
        await Dashboard._ensureSkuOptions();
        Dashboard._renderSkuList('');
    },

    _skuOptions: [],

    _ensureSkuOptions: async (force = false) => {
        if (!force && Dashboard._skuOptions.length > 0) return;
        try {
            const snap = await cloudDB.collection('sellout').get();
            const cid  = (window.CENTER_ID || '').toUpperCase();

            // ✅ FIX: รองรับ 2 format เหมือน _loadMonthList — "402_2026_06" (ใหม่) และ "2026_06" (เก่า)
            // ของเดิม regex เช็คแค่ format เก่า ทำให้เดือนที่เขียนแบบใหม่ (มี centerId prefix) หลุดหมด
            const ymMap = {}; // { '2026_06': '402_2026_06' } — เลือกใช้ version ที่มี centerId ก่อนถ้ามี
            snap.docs.forEach(d => {
                const id = d.id;
                if (cid && id.startsWith(cid + '_')) {
                    const ym = id.slice(cid.length + 1);
                    if (/^20\d{2}_(0[1-9]|1[0-2])$/.test(ym)) ymMap[ym] = id;
                } else if (/^20\d{2}_(0[1-9]|1[0-2])$/.test(id)) {
                    if (!ymMap[id]) ymMap[id] = id;
                }
            });

            const months = Object.keys(ymMap).sort().reverse();
            if (!months.length) return;

            const seen = new Map();
            // ✅ FIX: สแกนทุกเดือนที่มี ไม่ใช่แค่เดือนล่าสุด — กัน SKU ใหม่ตกหล่นถ้ายังไม่ถูกเลือกเป็นเดือนที่แสดง
            // ✅ PERF: โหลดทุกเดือนพร้อมกัน แทนทีละเดือน
            await Promise.all(months.map(async ym => {
                try {
                    const chunks = await cloudDB.collection('sellout').doc(ymMap[ym]).collection('chunks').get();
                    chunks.docs.sort((a, b) => (a.data().index || 0) - (b.data().index || 0))
                        .forEach(doc => (doc.data().rows || []).forEach(r => {
                            const code = String(r.prodCode || '').trim();
                            const name = String(r.prodName || '').trim();
                            if (code && !seen.has(code)) seen.set(code, name);
                        }));
                } catch (e) { console.warn('_ensureSkuOptions: ข้ามเดือน', ym, e); }
            }));

            Dashboard._skuOptions = [...seen.entries()]
                .map(([code, name]) => ({ code, name }))
                .sort((a,b) => a.code.localeCompare(b.code));
        } catch(e) { console.warn('_ensureSkuOptions:', e); }
    },

    _renderSkuList: (q) => {
        const listEl  = document.getElementById('sku-wl-list');
        const countEl = document.getElementById('sku-wl-count');
        if (!listEl) return;
        const wl   = Dashboard._skuWhitelist;
        const opts = Dashboard._skuOptions;
        const filtered = q ? opts.filter(p => p.code.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)) : opts;
        if (countEl) countEl.textContent = wl
            ? 'เลือกไว้ ' + wl.size + ' / ' + opts.length + ' SKU'
            : 'ใช้ทุก SKU (' + opts.length + ' รายการ)';
        listEl.innerHTML = filtered.map(p => {
            const checked = !wl || wl.has(p.code);
            return '<label style="display:flex;align-items:center;gap:10px;padding:8px 4px;border-bottom:1px solid #f9fafb;cursor:pointer;">' +
                '<input type="checkbox" value="' + p.code + '" ' + (checked ? 'checked' : '') + ' onchange="Dashboard._onSkuCheck()" style="width:16px;height:16px;accent-color:#6366f1;flex-shrink:0;">' +
                '<span style="font-family:monospace;font-size:11px;color:#6366f1;background:#ede9fe;padding:1px 6px;border-radius:5px;flex-shrink:0;">' + p.code + '</span>' +
                '<span style="font-size:12px;color:#374151;font-weight:600;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + p.name + '">' + p.name + '</span>' +
                '</label>';
        }).join('') || '<div style="text-align:center;padding:20px;color:#9ca3af;font-size:12px;">ไม่พบสินค้า</div>';
    },

    _filterSkuList: (q) => Dashboard._renderSkuList(q.trim().toLowerCase()),

    _refreshSkuOptions: async () => {
        const listEl = document.getElementById('sku-wl-list');
        if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:24px;color:#9ca3af;font-size:13px;">⏳ กำลังสแกนหา SKU ใหม่...</div>';
        await Dashboard._ensureSkuOptions(true);
        Dashboard._renderSkuList('');
    },

    _selectAllSku: (checked) => {
        document.querySelectorAll('#sku-wl-list input[type=checkbox]').forEach(cb => cb.checked = checked);
        Dashboard._onSkuCheck();
    },

    _onSkuCheck: () => {
        const countEl = document.getElementById('sku-wl-count');
        const checked = document.querySelectorAll('#sku-wl-list input[type=checkbox]:checked').length;
        const total   = Dashboard._skuOptions.length;
        if (countEl) countEl.textContent = checked === total
            ? 'ใช้ทุก SKU (' + total + ' รายการ)'
            : 'เลือกไว้ ' + checked + ' / ' + total + ' SKU';
    },

    closeSkuWhitelistModal: () => {
        const modal = document.getElementById('sku-whitelist-modal');
        if (modal) modal.style.display = 'none';
    },

    saveSkuWhitelist: async () => {
        const all     = Dashboard._skuOptions.map(p => p.code);
        const checked = [...document.querySelectorAll('#sku-wl-list input[type=checkbox]:checked')].map(cb => cb.value);
        const codes   = checked.length === all.length ? [] : checked;
        try {
            await Dashboard._saveSkuWhitelist(codes);
            Dashboard.closeSkuWhitelistModal();
            Dashboard._render();
            UI.showSaveToast('✅ บันทึกแล้ว — ' + (codes.length ? codes.length + ' SKU' : 'ใช้ทุก SKU'));
        } catch(e) {
            UI.showErrorToast('❌ บันทึกไม่สำเร็จ: ' + ErrorMsg.translate(e));
        }
    },

};

// ==========================================
// 📈 RouteAnalysis — วิเคราะห์การจัดสายวิ่ง
// หน้า 1: ตาราง สาย × เดือน (ยอดขาย + จำนวนร้านจริงตามแผนของเดือนนั้น)
// หน้า 2: Drill-down Day (1-N) × ทุกสาย ของเดือนที่เลือก
// ==========================================
const RouteAnalysis = {
    _monthsBack:  6,
    _monthCache:  {},   // { ym: {ym, routeList, routeStores, salesByRoute, rowsByRoute, cycleDays} | null }
    _view:        'overview', // 'overview' | 'daymatrix'
    _activeYM:    '',

    init: () => {
        RouteAnalysis._renderShell();
        RouteAnalysis.loadOverview();
    },

    _renderShell: () => {
        const el = document.getElementById('page-routeanalysis');
        if (!el) return;
        el.innerHTML = `
        <div class="h-14 bg-white border-b border-gray-100 flex items-center justify-between px-5 shrink-0 shadow-sm">
            <div>
                <h1 class="text-base font-black text-gray-900 flex items-center gap-2">${AdminIcons.chart('w-4 h-4 text-indigo-600')}วิเคราะห์สายวิ่ง</h1>
                <p class="text-[11px] text-gray-400">ยอดขาย + จำนวนร้านต่อสาย ย้อนหลังหลายเดือน</p>
            </div>
            <div id="ra-controls" class="flex items-center gap-2"></div>
        </div>
        <div class="flex-1 overflow-y-auto p-5" id="ra-body">
            <div class="db-state">⏳ กำลังโหลดข้อมูล...</div>
        </div>`;
        RouteAnalysis._renderControls();
    },

    _renderControls: () => {
        const el = document.getElementById('ra-controls');
        if (!el) return;
        if (RouteAnalysis._view === 'overview') {
            el.innerHTML = `
                <label class="text-xs font-bold text-gray-500">ย้อนหลัง</label>
                <select id="ra-months-back" onchange="RouteAnalysis._onMonthsBackChange(this.value)"
                    class="bg-gray-50 border border-gray-200 rounded-lg px-2 py-1.5 text-xs font-bold outline-none">
                    <option value="3">3 เดือน</option>
                    <option value="6">6 เดือน</option>
                    <option value="12">12 เดือน</option>
                </select>
                <button onclick="RouteAnalysis.loadOverview(true)"
                    class="bg-indigo-50 text-indigo-700 border border-indigo-200 px-3 py-1.5 rounded-lg text-xs font-bold hover:bg-indigo-100 transition">🔄 รีเฟรช</button>`;
            const sel = document.getElementById('ra-months-back');
            if (sel) sel.value = String(RouteAnalysis._monthsBack);
        } else {
            el.innerHTML = `
                <button onclick="RouteAnalysis.backToOverview()"
                    class="bg-gray-100 text-gray-700 border border-gray-200 px-3 py-1.5 rounded-lg text-xs font-bold hover:bg-gray-200 transition">← กลับภาพรวม</button>`;
        }
    },

    _onMonthsBackChange: (v) => {
        RouteAnalysis._monthsBack = parseInt(v) || 6;
        RouteAnalysis.loadOverview();
    },

    // ─── สร้าง list เดือนย้อนหลัง n เดือน (รวมเดือนปัจจุบัน) ────────────────
    _getRecentMonths: (n) => {
        const months = [];
        const d = new Date();
        for (let i = 0; i < n; i++) {
            const dt = new Date(d.getFullYear(), d.getMonth() - i, 1);
            months.push(`${dt.getFullYear()}_${String(dt.getMonth()+1).padStart(2,'0')}`);
        }
        return months.reverse(); // เก่า → ใหม่
    },

    // ─── โหลด sellout เดือนหนึ่ง รองรับ 2 format ─────────────────────────
    _loadSelloutMonth: async (ym) => {
        const cid = (window.CENTER_ID || '').toUpperCase();
        const candidates = cid ? [`${cid}_${ym}`, ym] : [ym];
        for (const docId of candidates) {
            try {
                const chunks = await cloudDB.collection('sellout').doc(docId).collection('chunks').get();
                if (!chunks.empty) {
                    let rows = [];
                    chunks.docs.sort((a,b) => (a.data().index||0) - (b.data().index||0))
                        .forEach(d => { rows = rows.concat(d.data().rows || []); });
                    return rows;
                }
            } catch(e) { /* ลอง candidate ถัดไป */ }
        }
        return [];
    },

    // ─── โหลดข้อมูลของเดือนหนึ่ง (แผน + ยอดขาย) — cache ไว้ ─────────────────
    _loadMonthData: async (ym) => {
        if (Object.prototype.hasOwnProperty.call(RouteAnalysis._monthCache, ym))
            return RouteAnalysis._monthCache[ym];
        try {
            const planSnap = await App.planRef(ym).get();
            if (!planSnap.exists) { RouteAnalysis._monthCache[ym] = null; return null; }
            const meta      = planSnap.data();
            const routeList = meta.routeList || [];
            const cycleDays = meta.cycleDays || 24;

            // โหลด stores ของทุกสาย (ตามแผนจริงของเดือนนี้) พร้อมกัน
            const routeStores = {};
            await Promise.all(routeList.map(async name => {
                try {
                    const rd = await App.planRoutesCol(ym).doc(name).get();
                    routeStores[name] = rd.exists ? (rd.data().stores || []) : [];
                } catch(e) { routeStores[name] = []; }
            }));

            // custCode → route ของเดือนนี้ (ยึดแผนจริงของเดือนนั้น ไม่ใช่ปัจจุบัน)
            const custToRoute = {};
            Object.entries(routeStores).forEach(([route, stores]) => {
                stores.forEach(s => { custToRoute[String(s.id)] = route; });
            });

            // โหลดยอดขายเดือนนี้ + จัดกลุ่มตามสาย
            const rows = await RouteAnalysis._loadSelloutMonth(ym);
            const salesByRoute = {};
            const rowsByRoute  = {};
            routeList.forEach(r => { salesByRoute[r] = 0; rowsByRoute[r] = []; });
            rows.forEach(r => {
                const route = custToRoute[String(r.custCode || '').trim()];
                if (!route || !(route in salesByRoute)) return;
                salesByRoute[route] += (r.net || r.gross || 0);
                rowsByRoute[route].push(r);
            });

            const data = { ym, routeList, routeStores, salesByRoute, rowsByRoute, cycleDays };
            RouteAnalysis._monthCache[ym] = data;
            return data;
        } catch (e) {
            console.warn('RouteAnalysis._loadMonthData:', ym, e);
            RouteAnalysis._monthCache[ym] = null;
            return null;
        }
    },

    // ─── หน้า 1: ภาพรวม สาย × เดือน ─────────────────────────────────────
    loadOverview: async (force = false) => {
        RouteAnalysis._view = 'overview';
        RouteAnalysis._renderControls();
        const body = document.getElementById('ra-body');
        if (body) body.innerHTML = '<div class="db-state">⏳ กำลังโหลดข้อมูล...</div>';

        if (force) RouteAnalysis._monthCache = {}; // ✅ รีเฟรช = ล้าง cache ทั้งหมด

        const months = RouteAnalysis._getRecentMonths(RouteAnalysis._monthsBack);
        // ✅ PERF: โหลดทุกเดือนพร้อมกัน
        const results = await Promise.all(months.map(ym => RouteAnalysis._loadMonthData(ym)));

        const allRoutes = new Set();
        results.forEach(d => { if (d) Object.keys(d.salesByRoute).forEach(r => allRoutes.add(r)); });
        const routes = [...allRoutes].sort((a,b) => a.localeCompare(b,'th',{numeric:true}));

        RouteAnalysis._renderOverviewTable(months, results, routes);
    },

    _renderOverviewTable: (months, results, routes) => {
        const body = document.getElementById('ra-body');
        if (!body) return;

        if (!routes.length) {
            body.innerHTML = '<div class="db-state">📭 ไม่พบข้อมูลแผน/ยอดขายในช่วงที่เลือก</div>';
            return;
        }

        const monthLabels = months.map(ym => {
            const [y, m] = ym.split('_');
            return new Date(+y, +m-1, 1).toLocaleDateString('th-TH', { year: '2-digit', month: 'short' });
        });

        const thead = `
            <tr class="bg-gray-50 border-b border-gray-200">
                <th class="px-3 py-2.5 text-left text-xs font-bold text-gray-500 sticky left-0 bg-gray-50 z-10">สาย</th>
                ${months.map((ym,i) => `<th class="px-3 py-2.5 text-center text-xs font-bold text-gray-600">${monthLabels[i]}</th>`).join('')}
            </tr>`;

        const tbody = routes.map(route => {
            const cells = months.map((ym, i) => {
                const d = results[i];
                if (!d || !(route in d.salesByRoute)) {
                    // ✅ ไม่มีแผนสายของเดือนนี้เลย — กู้คืนไม่ได้ (ไม่ใช่บั๊ก แค่ไม่มีข้อมูลย้อนหลัง)
                    return `<td class="px-3 py-3 text-center text-xs text-gray-300" title="ไม่มีแผนจัดสายของเดือนนี้ในระบบ">—</td>`;
                }
                const sales = d.salesByRoute[route] || 0;
                const storeCount = (d.routeStores[route] || []).length;
                // ✅ FIX: แยกกรณี "มีแผนแต่ 0 ร้าน" (ผิดปกติ ควรเช็ค) ออกจาก "—" (ไม่มีแผนเลย)
                // ด้วยสีเตือน + tooltip ให้แอดมินสังเกตเห็นง่ายว่าจุดนี้น่าจะมีปัญหา ไม่ใช่แค่ไม่มีข้อมูล
                const isEmptyPlan = storeCount === 0;
                return `
                <td onclick="RouteAnalysis.openMonth('${ym}')"
                    class="px-3 py-3 text-center cursor-pointer hover:bg-indigo-50 transition group"
                    ${isEmptyPlan ? 'title="⚠️ มีแผนเดือนนี้ แต่ไม่มีร้านในสาย — น่าจะผิดปกติ ลองเช็คแผนสายเดือนนี้"' : ''}>
                    <div class="text-xs font-black ${isEmptyPlan ? 'text-amber-600' : 'text-gray-800 group-hover:text-indigo-700'}">฿${Math.round(sales).toLocaleString()}</div>
                    <div class="text-[10px] mt-0.5 ${isEmptyPlan ? 'text-amber-500 font-bold' : 'text-gray-400'}">${isEmptyPlan ? '⚠️ 0 ร้านในแผน' : '🏪 ' + storeCount + ' ร้าน'}</div>
                </td>`;
            }).join('');
            return `
            <tr class="border-b border-gray-100 hover:bg-gray-50/50">
                <td class="px-3 py-3 text-xs font-bold text-gray-800 sticky left-0 bg-white">${route}</td>
                ${cells}
            </tr>`;
        }).join('');

        // แถวรวม
        const totalCells = months.map((ym, i) => {
            const d = results[i];
            if (!d) return `<td class="px-3 py-3 text-center text-xs text-gray-300">—</td>`;
            const total = routes.reduce((s, r) => s + (d.salesByRoute[r] || 0), 0);
            const totalStores = routes.reduce((s, r) => s + ((d.routeStores[r] || []).length), 0);
            return `
            <td class="px-3 py-3 text-center bg-gray-50">
                <div class="text-xs font-black text-emerald-700">฿${Math.round(total).toLocaleString()}</div>
                <div class="text-[10px] text-gray-400 mt-0.5">🏪 ${totalStores} ร้าน</div>
            </td>`;
        }).join('');

        body.innerHTML = `
            <p class="text-[11px] text-gray-400 mb-3">💡 คลิกที่ cell เดือนไหนก็ได้ เพื่อดูรายละเอียดแยกตาม Day ของเดือนนั้น</p>
            <div class="db-panel db-table-wrap">
                <table class="w-full text-sm">
                    <thead>${thead}</thead>
                    <tbody>${tbody}</tbody>
                    <tfoot>
                        <tr class="border-t-2 border-gray-200">
                            <td class="px-3 py-3 text-xs font-black text-gray-700 sticky left-0 bg-gray-50">รวมทุกสาย</td>
                            ${totalCells}
                        </tr>
                    </tfoot>
                </table>
            </div>`;
    },

    // ─── หน้า 2: Drill-down Day × ทุกสาย ของเดือนที่เลือก ───────────────
    openMonth: async (ym) => {
        RouteAnalysis._view = 'daymatrix';
        RouteAnalysis._activeYM = ym;
        RouteAnalysis._renderControls();
        const body = document.getElementById('ra-body');
        if (body) body.innerHTML = '<div class="db-state">⏳ กำลังคำนวณ...</div>';

        const data = await RouteAnalysis._loadMonthData(ym);
        if (!data) {
            if (body) body.innerHTML = '<div class="db-state">📭 ไม่พบข้อมูลเดือนนี้</div>';
            return;
        }
        RouteAnalysis._renderDayMatrix(data);
    },

    backToOverview: () => RouteAnalysis.loadOverview(),

    _renderDayMatrix: (data) => {
        const body = document.getElementById('ra-body');
        if (!body) return;

        const { ym, routeList, routeStores, rowsByRoute, cycleDays } = data;
        const routes = [...routeList].sort((a,b) => a.localeCompare(b,'th',{numeric:true}));
        const [y, m] = ym.split('_');
        const monthLabel = new Date(+y, +m-1, 1).toLocaleDateString('th-TH', { year: 'numeric', month: 'long' });

        // ── สร้าง matrix: route -> day -> { totalStores, soldStores, sales } ──
        const matrix = {};
        routes.forEach(route => {
            matrix[route] = {};
            const stores = routeStores[route] || [];
            const rows   = rowsByRoute[route] || [];
            // เตรียม sales ต่อ custCode ของสายนี้
            const salesByCust = {};
            rows.forEach(r => {
                const cc = String(r.custCode || '').trim();
                salesByCust[cc] = (salesByCust[cc] || 0) + (r.net || r.gross || 0);
            });
            for (let d = 1; d <= cycleDays; d++) {
                const label = `Day ${d}`;
                const storesInDay = stores.filter(s => s.days?.includes(label));
                const totalStores = storesInDay.length;
                let sales = 0, soldStores = 0;
                storesInDay.forEach(s => {
                    const v = salesByCust[String(s.id)] || 0;
                    if (v > 0) soldStores++;
                    sales += v;
                });
                matrix[route][label] = { totalStores, soldStores, sales };
            }
        });

        const thead = `
            <tr class="bg-gray-50 border-b border-gray-200">
                <th class="px-3 py-2.5 text-left text-xs font-bold text-gray-500 sticky left-0 bg-gray-50 z-10">Day</th>
                ${routes.map(r => `<th class="px-3 py-2.5 text-center text-xs font-bold text-gray-600">${r}</th>`).join('')}
            </tr>`;

        const rowsHtml = [];
        for (let d = 1; d <= cycleDays; d++) {
            const label = `Day ${d}`;
            const cells = routes.map(route => {
                const c = matrix[route][label];
                if (!c || c.totalStores === 0) return `<td class="px-3 py-2.5 text-center text-xs text-gray-300">—</td>`;
                const pct = c.totalStores > 0 ? Math.round(c.soldStores / c.totalStores * 100) : 0;
                const color = pct >= 70 ? '#059669' : pct >= 40 ? '#d97706' : '#dc2626';
                return `
                <td class="px-3 py-2.5 text-center">
                    <div class="text-xs font-black text-gray-800">฿${Math.round(c.sales).toLocaleString()}</div>
                    <div class="text-[10px] font-bold mt-0.5" style="color:${color};">${c.soldStores}/${c.totalStores} ร้าน</div>
                </td>`;
            }).join('');
            rowsHtml.push(`
            <tr class="border-b border-gray-100 hover:bg-gray-50/50">
                <td class="px-3 py-2.5 text-xs font-bold text-gray-800 sticky left-0 bg-white">${label}</td>
                ${cells}
            </tr>`);
        }

        body.innerHTML = `
            <p class="text-sm font-black text-gray-800 mb-1">📅 ${monthLabel}</p>
            <p class="text-[11px] text-gray-400 mb-3">💰 ยอดขาย = ยอดรวมทั้งเดือนของร้านกลุ่มนั้น &nbsp;|&nbsp; 🏪 ตัวเลข = ร้านที่มียอด / ร้านทั้งหมดใน Day นั้น</p>
            <div class="overflow-x-auto rounded-2xl border border-gray-100 shadow-sm max-h-[70vh] overflow-y-auto">
                <table class="w-full text-sm">
                    <thead class="sticky top-0 z-20">${thead}</thead>
                    <tbody>${rowsHtml.join('')}</tbody>
                </table>
            </div>`;
    },
};

