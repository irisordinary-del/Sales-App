// ==========================================
// 🎯 SKU Distribution Tracking System
// Admin กำหนด Target Groups + ระยะเวลา
// วัด Coverage % รายสาย (ร้าน + SKU)
// ==========================================

const SkuDist = {

    // ─── Firestore path ──────────────────────────────────────────────────
    _col: () => cloudDB.collection('skuDistribution'),
    // 'YYYY_MM' → วันแรก / วันสุดท้ายของเดือน ('YYYY-MM-DD') สำหรับช่องวันที่
    _ymFirst: (ym) => /^\d{4}_\d{2}$/.test(ym || '') ? `${ym.replace('_', '-')}-01` : '',
    _ymLast:  (ym) => {
        if (!/^\d{4}_\d{2}$/.test(ym || '')) return '';
        const [y, m] = ym.split('_').map(Number);
        return `${ym.replace('_', '-')}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
    },
    _centerDoc: () => window.CENTER_DOC || 'v1_main',

    // ─── State ───────────────────────────────────────────────────────────
    _campaigns: [],      // [ { id, name, startYM, endYM, defaultTarget, routeTargets:{}, groups: [...] } ]
    _activeCampaign: null,
    _result: null,       // คำนวณแล้ว { routeCode: { totalStores, groups:{}, routeTarget } }
    _allProdOptions: [], // prodCode+prodName จาก sellout (สำหรับ autocomplete)
    _previewRows: [],    // rows ที่ match keyword ล่าสุด (preview)
    _routeTargets: {},   // { routeCode: value } — ตั้งในระหว่าง edit modal
    _targetUnit: 'pct', // 'pct' | 'count' — หน่วยที่ใช้ตั้ง target

    // ─── Init ─────────────────────────────────────────────────────────────
    init: async () => {
        SkuDist._renderShell();
        await SkuDist._loadCampaigns();
        SkuDist._renderCampaignList();
        SkuDist._loadProdOptions();
        SkuDist._startCampaignListener(); // auto-refresh
    },

    // ─── โหลด Campaigns จาก Firestore ────────────────────────────────────
    _loadCampaigns: async () => {
        try {
            const snap = await SkuDist._col()
                .where('centerId', '==', SkuDist._centerDoc())
                .get();
            SkuDist._campaigns = snap.docs
                .map(d => ({ id: d.id, ...d.data() }))
                .sort((a, b) => {
                    const ta = a.createdAt?.seconds || 0;
                    const tb = b.createdAt?.seconds || 0;
                    return tb - ta;
                });
        } catch (e) {
            console.warn('SkuDist._loadCampaigns:', e);
            SkuDist._campaigns = [];
        }
    },

    // ─── onSnapshot: auto-refresh เมื่อ Campaign เปลี่ยนแปลง ────────────
    _unsubCampaigns: null,
    _startCampaignListener: () => {
        if (SkuDist._unsubCampaigns) return;
        SkuDist._unsubCampaigns = SkuDist._col()
            .where('centerId', '==', SkuDist._centerDoc())
            .onSnapshot(snap => {
                SkuDist._campaigns = snap.docs
                    .map(d => ({ id: d.id, ...d.data() }))
                    .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
                const pg = document.getElementById('page-skudist');
                if (pg && !pg.classList.contains('hidden')) {
                    SkuDist._renderCampaignList();
                }
            }, e => console.warn('SkuDist onSnapshot:', e));
    },

    // ─── โหลด prodCode/prodName options ─────────────────────────────────
    // ลำดับ: 1) sellout (ทุกเดือนตั้งแต่เริ่มมีข้อมูล รวม SKU)  2) v1_raw_chunks (fallback)
    _loadProdOptions: async (force = false) => {
        if (!force && SkuDist._allProdOptions.length > 0) return;
        const seen = new Map();

        const extractFromRows = (rows) => {
            rows.forEach(r => {
                const code = String(r.prodCode || r['SO Product Code'] || '').trim();
                const name = String(r.prodName || r['SO Product Name'] || '').trim();
                if (code && !seen.has(code)) seen.set(code, name);
            });
        };

        // ── แหล่งที่ 1: sellout chunks (normalized rows มี prodCode/prodName) ──
        try {
            const listSnap = await cloudDB.collection('sellout').get();
            const cid = (window.CENTER_ID || '').toUpperCase();

            // ✅ FIX: รองรับ 2 format เหมือน dashboard.js _loadMonthList —
            // "402_2026_06" (ใหม่ มี centerId prefix) และ "2026_06" (เก่า)
            // ของเดิม regex เช็คแค่ /^\d{4}_\d{2}$/ ทำให้ doc แบบใหม่หลุดหมด
            const ymMap = {};
            listSnap.docs.forEach(d => {
                const id = d.id;
                if (cid && id.startsWith(cid + '_')) {
                    const ym = id.slice(cid.length + 1);
                    if (/^20\d{2}_(0[1-9]|1[0-2])$/.test(ym)) ymMap[ym] = id;
                } else if (/^20\d{2}_(0[1-9]|1[0-2])$/.test(id)) {
                    if (!ymMap[id]) ymMap[id] = id;
                }
            });

            const months = Object.keys(ymMap).sort().reverse();

            // ✅ สแกนทุกเดือนตั้งแต่เริ่มมีข้อมูล ไม่จำกัด 3 เดือนล่าสุด — กัน SKU เก่าตกหล่นจาก autocomplete
            const loadMonths = months;
            await Promise.all(loadMonths.map(async ym => {
                try {
                    const chunks = await cloudDB.collection('sellout').doc(ymMap[ym])
                        .collection('chunks').get();
                    chunks.docs.forEach(doc => extractFromRows(doc.data().rows || []));
                } catch(e) { /* ข้ามถ้า chunk ใดโหลดไม่ได้ */ }
            }));
        } catch (e) {
            console.warn('SkuDist._loadProdOptions (sellout):', e);
        }

        // ── แหล่งที่ 2: v1_raw_chunks (fallback ถ้า sellout ว่าง) ──
        if (seen.size === 0) {
            try {
                const rawSnap = await cloudDB.collection('v1_raw_chunks').get();
                rawSnap.forEach(doc => extractFromRows(doc.data().rows || []));
            } catch (e) {
                console.warn('SkuDist._loadProdOptions (v1_raw_chunks):', e);
            }
        }

        // ── แหล่งที่ 3: v1_sales_chunks (มี skuCount แต่ไม่มีรายสินค้า — ข้ามถ้ายังว่าง) ──

        SkuDist._allProdOptions = [...seen.entries()]
            .map(([code, name]) => ({ code, name }))
            .sort((a, b) => a.code.localeCompare(b.code));

        console.log(`SkuDist: โหลด ${SkuDist._allProdOptions.length} SKU options`);
    },

    // ─── Shell UI ─────────────────────────────────────────────────────────
    _renderShell: () => {
        const container = document.getElementById('page-skudist');
        if (!container) return;
        container.innerHTML = `
        <div class="page-header-bar px-4">
            <div class="flex items-center gap-3">
                <button onclick="SidebarCtrl.toggle()" class="page-hamburger-btn">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
                        <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
                    </svg>
                </button>
                <button onclick="location.href='center-select.html'" title="กลับไปหน้าเลือกศูนย์"
                    class="text-base font-black text-indigo-400 hover:opacity-75 transition">Route<span class="text-white">Plan</span></button>
            </div>
            <span class="text-xs text-gray-400 font-bold flex items-center gap-1.5">${AdminIcons.target('w-3.5 h-3.5')}ติดตามการกระจายสินค้า</span>
        </div>

        <div class="flex-1 overflow-y-auto bg-slate-50 p-4 space-y-4">

            <!-- Campaign list -->
            <div class="db-panel overflow-hidden">
                <div class="db-panel-head">
                    <span class="text-sm font-black text-gray-800">📋 Campaign ทั้งหมด</span>
                    <button onclick="SkuDist.openCreateCampaign()"
                        class="bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold transition shadow-sm">
                        + สร้าง Campaign
                    </button>
                </div>
                <div id="skudist-campaign-list" class="p-4">
                    <p class="text-center text-gray-400 text-xs py-6">กำลังโหลด...</p>
                </div>
            </div>

            <!-- Result panel -->
            <div id="skudist-result-panel" class="hidden">
                <!-- Result header -->
                <div class="db-panel overflow-hidden mb-4">
                    <div class="db-panel-head">
                        <span id="skudist-result-title" class="text-sm font-black text-gray-800">📊 ผลการกระจาย</span>
                        <div class="flex gap-2">
                            <select id="skudist-group-filter" onchange="SkuDist._renderResult()"
                                class="bg-gray-50 border border-gray-200 rounded-lg px-2 py-1 text-xs font-bold outline-none">
                                <option value="ALL">ทุกกลุ่ม SKU</option>
                            </select>
                            <button onclick="SkuDist._exportResult()"
                                class="bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold transition">
                                📥 Export
                            </button>
                        </div>
                    </div>
                    <div class="p-4" id="skudist-result-body">
                        <p class="text-center text-gray-400 text-xs py-6">เลือก Campaign แล้วกด "คำนวณ"</p>
                    </div>
                </div>
            </div>

        </div>

        <!-- Create/Edit Campaign Modal -->
        <div id="skudist-campaign-modal" class="hidden fixed inset-0 bg-black/60 backdrop-blur-sm z-[9999] flex items-center justify-center p-4">
            <div class="bg-white rounded-3xl shadow-2xl w-full max-w-2xl flex flex-col overflow-hidden" style="max-height:92dvh;">
                <div class="px-5 py-4 border-b flex justify-between items-center bg-gray-50 flex-shrink-0">
                    <h2 id="skudist-modal-title" class="text-base font-black text-gray-900">สร้าง Campaign</h2>
                    <button onclick="SkuDist.closeModal()" class="w-8 h-8 rounded-full border border-gray-200 text-gray-400 hover:bg-gray-100 font-bold transition text-sm">✕</button>
                </div>
                <div class="flex-1 overflow-y-auto p-5 space-y-5">

                    <!-- Campaign info -->
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div class="sm:col-span-2">
                            <label class="block text-xs font-bold text-gray-500 uppercase mb-1.5">ชื่อ Campaign *</label>
                            <input id="skudist-c-name" type="text" placeholder="เช่น Campaign กระจายน้ำดื่ม Q2/2568"
                                class="w-full bg-gray-50 border border-gray-200 rounded-xl px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-indigo-300 font-medium">
                        </div>
                        <div>
                            <label class="block text-xs font-bold text-gray-500 uppercase mb-1.5">วันเริ่ม (KPI Date)</label>
                            <input id="skudist-c-start" type="date"
                                class="w-full bg-gray-50 border border-gray-200 rounded-xl px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-indigo-300 font-mono">
                        </div>
                        <div>
                            <label class="block text-xs font-bold text-gray-500 uppercase mb-1.5">วันสิ้นสุด (KPI Date)</label>
                            <input id="skudist-c-end" type="date"
                                class="w-full bg-gray-50 border border-gray-200 rounded-xl px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-indigo-300 font-mono">
                        </div>
                        <div class="sm:col-span-2">
                            <label class="block text-xs font-bold text-gray-500 uppercase mb-1.5">🖼️ รูปสินค้า <span class="text-gray-400 font-normal normal-case">(แสดงข้าง KPI ในแอป Sales)</span></label>
                            <div class="flex gap-3 items-center">
                                <div id="skudist-icon-preview"
                                    style="width:56px;height:56px;border-radius:12px;border:2px dashed #e5e7eb;background:#f9fafb;overflow:hidden;flex-shrink:0;display:flex;align-items:center;justify-content:center;cursor:pointer;"
                                    onclick="document.getElementById('skudist-icon-file').click()">
                                    <span style="font-size:22px;">🖼️</span>
                                </div>
                                <div class="flex-1">
                                    <input type="file" id="skudist-icon-file" accept="image/*" style="display:none"
                                        onchange="SkuDist._processIcon(this)">
                                    <input id="skudist-c-icon" type="hidden" value="">
                                    <button onclick="document.getElementById('skudist-icon-file').click()"
                                        class="w-full bg-gray-50 hover:bg-gray-100 border border-dashed border-gray-300 rounded-xl px-4 py-2 text-sm font-bold text-gray-500 transition text-left flex items-center gap-2">
                                        <span>📁</span> เลือกรูปจากเครื่อง
                                    </button>
                                    <div id="skudist-icon-status" class="text-xs text-gray-400 mt-1.5">รองรับ JPG, PNG — ระบบจะย่อรูปอัตโนมัติ ไม่ต้องใช้ Storage</div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- ขอบเขตร้าน: ตามสาย vs ระบุร้านเอง -->
                    <div class="border-t border-gray-100 pt-4">
                        <p class="text-sm font-black text-gray-800 mb-1">📍 ขอบเขตร้าน</p>
                        <p class="text-xs text-gray-400 mb-3">"ตามสายวิ่ง" ใช้วัด % coverage ทั้งสาย · "ระบุร้านเอง" ใช้ตอนมีลิสต์ร้านที่เข้าร่วมกิจกรรมเจาะจง เช่น ค่าเช่า Headboard</p>
                        <div class="flex gap-1.5 mb-3 p-1 bg-gray-100 rounded-xl w-fit">
                            <button id="skudist-scope-route" onclick="SkuDist._setScopeMode('route')"
                                class="px-3 py-1.5 rounded-lg text-xs font-bold transition bg-white text-indigo-700 shadow-sm">🛣️ ตามสายวิ่ง</button>
                            <button id="skudist-scope-custom" onclick="SkuDist._setScopeMode('custom')"
                                class="px-3 py-1.5 rounded-lg text-xs font-bold transition text-gray-500">📋 ระบุร้านเอง</button>
                        </div>

                        <!-- Custom store list upload -->
                        <div id="skudist-custom-scope-box" class="hidden bg-gray-50 border border-gray-200 rounded-xl p-3">
                            <div class="flex items-center gap-2 mb-2">
                                <input type="file" id="skudist-store-file" accept=".xlsx,.xls,.csv" class="hidden" onchange="SkuDist._handleStoreListUpload(this)">
                                <button onclick="document.getElementById('skudist-store-file').click()"
                                    class="bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-2 rounded-lg text-xs font-bold transition flex items-center gap-1.5">
                                    📁 อัปโหลดรายชื่อร้าน (Excel)
                                </button>
                                <span id="skudist-store-count" class="text-xs font-bold text-gray-500"></span>
                            </div>
                            <p class="text-[11px] text-gray-400 mb-2">ไฟล์ต้องมีคอลัมน์ <b>custCode</b> หรือ <b>รหัส</b> (ชื่อร้านจะดึงจากระบบให้อัตโนมัติถ้าเจอ)</p>
                            <div id="skudist-store-preview" class="max-h-32 overflow-y-auto text-xs"></div>
                        </div>
                    </div>

                    <!-- Target Coverage ต่อสาย -->
                    <div id="skudist-route-target-section" class="border-t border-gray-100 pt-4">
                        <p class="text-sm font-black text-gray-800 mb-1">🎯 Target Coverage ต่อสาย</p>
                        <p class="text-xs text-gray-400 mb-3">ตั้ง target store coverage ที่ต้องการ — เลือกว่าจะตั้งเป็น % หรือจำนวนร้าน</p>

                        <!-- Toggle unit -->
                        <div class="flex gap-1.5 mb-3 p-1 bg-gray-100 rounded-xl w-fit">
                            <button id="skudist-unit-pct" onclick="SkuDist._setTargetUnit('pct')"
                                class="px-3 py-1 rounded-lg text-xs font-bold transition bg-white text-indigo-700 shadow-sm">% Coverage</button>
                            <button id="skudist-unit-count" onclick="SkuDist._setTargetUnit('count')"
                                class="px-3 py-1 rounded-lg text-xs font-bold transition text-gray-500">จำนวนร้าน</button>
                        </div>

                        <div class="flex items-center gap-2 mb-2">
                            <div class="flex-1">
                                <label class="block text-xs font-bold text-gray-500 uppercase mb-1">Default target (ทุกสาย)</label>
                                <div class="flex items-center gap-1.5">
                                    <input id="skudist-c-default-target" type="number" min="0" placeholder="80"
                                        class="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-sm font-bold outline-none focus:ring-2 focus:ring-indigo-200">
                                    <span id="skudist-unit-label" class="text-sm text-gray-400 font-bold w-10">%</span>
                                </div>
                            </div>
                        </div>

                        <!-- Target รายสาย (expand) -->
                        <details class="mt-1" ontoggle="if(this.open) SkuDist._renderRouteTargets()">
                            <summary class="text-xs text-indigo-600 font-bold cursor-pointer hover:underline select-none">ตั้ง target แยกรายสาย...</summary>
                            <div id="skudist-route-targets" class="mt-3 space-y-2 max-h-52 overflow-y-auto pr-1"></div>
                        </details>
                    </div>

                    <!-- SKU Groups -->
                    <div class="border-t border-gray-100 pt-4">
                        <div class="flex items-center justify-between mb-3">
                            <p class="text-sm font-black text-gray-800">กลุ่ม SKU Target</p>
                            <button onclick="SkuDist.addGroup()"
                                class="bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold transition">
                                + เพิ่มกลุ่ม
                            </button>
                        </div>
                        <p class="text-xs text-gray-400 mb-3">แต่ละกลุ่มคือ "SKU target 1 ตัว" — ร้านที่ซื้อสินค้าใด ๆ ในกลุ่มจะนับว่า "กระจายแล้ว"</p>
                        <div id="skudist-groups-container" class="space-y-3"></div>
                    </div>

                </div>
                <div class="px-5 py-4 border-t flex gap-3 flex-shrink-0 bg-gray-50">
                    <button onclick="SkuDist.closeModal()" class="flex-1 border border-gray-200 rounded-xl py-2.5 text-sm font-bold text-gray-600 hover:bg-gray-50 transition">ยกเลิก</button>
                    <button onclick="SkuDist.saveCampaign()" class="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl py-2.5 text-sm font-bold transition shadow-sm">💾 บันทึก Campaign</button>
                </div>
            </div>
        </div>

        <!-- Preview Match Modal -->
        <div id="skudist-preview-modal" class="hidden fixed inset-0 bg-black/60 backdrop-blur-sm z-[10000] flex items-center justify-center p-4">
            <div class="bg-white rounded-3xl shadow-2xl w-full max-w-lg flex flex-col overflow-hidden" style="max-height:80dvh;">
                <div class="px-5 py-4 border-b flex justify-between items-center bg-gray-50 flex-shrink-0">
                    <h2 class="text-sm font-black text-gray-900">🔍 Preview สินค้าที่ match</h2>
                    <button onclick="SkuDist.closePreviewModal()" class="w-8 h-8 rounded-full border border-gray-200 text-gray-400 hover:bg-gray-100 font-bold transition text-sm">✕</button>
                </div>
                <div class="flex-1 overflow-y-auto p-4" id="skudist-preview-body">
                </div>
            </div>
        </div>
        `;
    },

    // ─── Campaign List ────────────────────────────────────────────────────
    _renderCampaignList: () => {
        const el = document.getElementById('skudist-campaign-list');
        if (!el) return;
        if (!SkuDist._campaigns.length) {
            el.innerHTML = '<p class="text-center text-gray-400 text-xs py-6">ยังไม่มี Campaign — กด "+ สร้าง Campaign" ได้เลยครับ</p>';
            return;
        }
        el.innerHTML = SkuDist._campaigns.map(c => {
            const startLbl = DateUtil ? DateUtil.ymToThaiShort(c.startYM) : c.startYM;
            const endLbl   = DateUtil ? DateUtil.ymToThaiShort(c.endYM)   : c.endYM;
            const groups   = (c.groups || []).length;
            const isActive = SkuDist._activeCampaign?.id === c.id;
            const scopeBadge = c.scopeMode === 'custom'
                ? `<span class="bg-indigo-100 text-indigo-700 px-1.5 py-0.5 rounded font-bold">📋 ${(c.participantStores||[]).length} ร้าน (ระบุเอง)</span>`
                : `<span class="bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded font-bold">🛣️ ตามสาย</span>`;
            return `
            <div class="flex items-center gap-3 p-3 rounded-xl border ${isActive ? 'border-indigo-300 bg-indigo-50' : 'border-gray-100 bg-gray-50'} mb-2">
                <div class="flex-1 min-w-0">
                    <p class="font-bold text-sm text-gray-800 truncate">${c.name}</p>
                    <p class="text-xs text-gray-400 mt-0.5">📅 ${CampaignRule.periodLabel(c)} &nbsp;|&nbsp; 🎯 ${groups} กลุ่ม SKU${CampaignRule.hasMin(c) ? ` &nbsp;|&nbsp; 🍶 ขั้นต่ำ ${(c.groups||[]).map(g => Number(g.minQty) > 0 ? g.minQty + ' ขวด' : '—').join(' / ')}` : ''} &nbsp;|&nbsp; ${scopeBadge}</p>
                </div>
                <div class="flex gap-1.5 flex-shrink-0">
                    <button onclick="SkuDist.calc('${c.id}')"
                        class="bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold transition">
                        📊 คำนวณ
                    </button>
                    <button onclick="SkuDist.openEdit('${c.id}')"
                        class="bg-gray-100 hover:bg-gray-200 text-gray-600 px-2.5 py-1.5 rounded-lg text-xs font-bold transition">
                        ✏️
                    </button>
                    <button onclick="SkuDist.deleteCampaign('${c.id}')"
                        class="bg-red-50 hover:bg-red-100 text-red-500 px-2.5 py-1.5 rounded-lg text-xs font-bold transition">
                        🗑️
                    </button>
                </div>
            </div>`;
        }).join('');
    },

    // ─── Create / Edit Modal ──────────────────────────────────────────────
    _editingId: null,
    _groups: [],   // [ { id, name, keywords: [] } ]
    _scopeMode: 'route',      // 'route' | 'custom'
    _customStores: [],        // [ { custCode, name } ] — ใช้ตอน scopeMode === 'custom'

    _setScopeMode: (mode) => {
        SkuDist._scopeMode = mode;
        const routeBtn  = document.getElementById('skudist-scope-route');
        const customBtn = document.getElementById('skudist-scope-custom');
        const customBox = document.getElementById('skudist-custom-scope-box');
        const targetSec = document.getElementById('skudist-route-target-section');
        if (routeBtn && customBtn) {
            const activeCls   = 'px-3 py-1.5 rounded-lg text-xs font-bold transition bg-white text-indigo-700 shadow-sm';
            const inactiveCls = 'px-3 py-1.5 rounded-lg text-xs font-bold transition text-gray-500';
            routeBtn.className  = mode === 'route'  ? activeCls : inactiveCls;
            customBtn.className = mode === 'custom' ? activeCls : inactiveCls;
        }
        if (customBox) customBox.classList.toggle('hidden', mode !== 'custom');
        // โหมด "ระบุร้านเอง" ไม่มี "สาย" ให้อ้างอิง จึงซ่อน target coverage ต่อสาย
        if (targetSec) targetSec.classList.toggle('hidden', mode === 'custom');
        SkuDist._renderStorePreview();
    },

    // ─── อัปโหลด Excel รายชื่อร้านที่เข้าร่วม (custom scope) ──────────────
    _handleStoreListUpload: (input) => {
        const file = input.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (e) => {
            try {
                const wb  = XLSX.read(e.target.result, { type: 'array' });
                const ws  = wb.Sheets[wb.SheetNames[0]];
                const raw = XLSX.utils.sheet_to_json(ws, { defval: '' });
                if (!raw.length) { UI.showErrorToast('⚠️ ไฟล์ว่างเปล่า'); return; }

                // หา column ที่เป็น custCode — รองรับหลายชื่อ header
                const headers = Object.keys(raw[0]);
                const codeCol = headers.find(h =>
                    ['custcode', 'customer code', 'รหัส', 'รหัสร้าน', 'รหัสลูกค้า'].includes(h.trim().toLowerCase())
                ) || headers.find(h => h.trim().toLowerCase().includes('code'));

                if (!codeCol) {
                    UI.showErrorToast('⚠️ ไม่พบคอลัมน์ custCode/รหัส ในไฟล์');
                    return;
                }

                // ✅ สร้าง map ชื่อร้านจากข้อมูลในระบบ (State.db.routes) เพื่อ auto-fill ชื่อ
                const nameMap = {};
                if (typeof State !== 'undefined' && State.db?.routes) {
                    Object.values(State.db.routes).forEach(stores => {
                        (stores || []).forEach(s => { nameMap[String(s.id)] = s.name || ''; });
                    });
                }

                const seen = new Set();
                const list = [];
                raw.forEach(r => {
                    const code = String(r[codeCol] || '').trim();
                    if (!code || seen.has(code)) return;
                    seen.add(code);
                    list.push({ custCode: code, name: nameMap[code] || '' });
                });

                if (!list.length) { UI.showErrorToast('⚠️ ไม่พบรหัสร้านในไฟล์'); return; }

                SkuDist._customStores = list;
                SkuDist._renderStorePreview();
                const notFound = list.filter(s => !s.name).length;
                UI.showSaveToast(`✅ โหลดรายชื่อร้าน ${list.length} ร้าน` + (notFound ? ` (⚠️ ${notFound} ร้านหาชื่อไม่เจอในระบบ)` : ''));
            } catch (err) {
                UI.showErrorToast('❌ อ่านไฟล์ไม่สำเร็จ: ' + err.message);
            }
        };
        reader.readAsArrayBuffer(file);
        input.value = '';
    },

    _renderStorePreview: () => {
        const countEl = document.getElementById('skudist-store-count');
        const listEl  = document.getElementById('skudist-store-preview');
        if (!countEl || !listEl) return;
        const list = SkuDist._customStores || [];
        countEl.textContent = list.length ? `เลือกไว้ ${list.length} ร้าน` : 'ยังไม่ได้อัปโหลด';
        listEl.innerHTML = list.length
            ? list.map(s => `
                <div class="flex items-center justify-between py-1 border-b border-gray-100">
                    <span><span class="font-mono text-indigo-600">${s.custCode}</span> ${s.name ? '— ' + s.name : '<span class=\"text-amber-500\">(หาชื่อไม่เจอ)</span>'}</span>
                    <button onclick="SkuDist._removeCustomStore('${s.custCode}')" class="text-gray-300 hover:text-red-500 font-black">×</button>
                </div>`).join('')
            : '';
    },

    _removeCustomStore: (custCode) => {
        SkuDist._customStores = (SkuDist._customStores || []).filter(s => s.custCode !== custCode);
        SkuDist._renderStorePreview();
    },

    openCreateCampaign: () => {
        SkuDist._editingId = null;
        SkuDist._groups = [];
        SkuDist._routeTargets = {};
        SkuDist._targetUnit = 'pct';
        SkuDist._scopeMode = 'route';
        SkuDist._customStores = [];
        document.getElementById('skudist-modal-title').textContent = 'สร้าง Campaign';
        document.getElementById('skudist-c-name').value = '';
        document.getElementById('skudist-c-default-target').value = '80';
        SkuDist._setTargetUnit('pct');
        SkuDist._setScopeMode('route');
        const ym = DateUtil ? DateUtil.currentYM() : '';
        document.getElementById('skudist-c-start').value = SkuDist._ymFirst(ym);
        document.getElementById('skudist-c-end').value   = SkuDist._ymLast(ym);
        SkuDist._renderGroups();
        document.getElementById('skudist-campaign-modal').classList.remove('hidden');
    },

    openEdit: (id) => {
        const c = SkuDist._campaigns.find(x => x.id === id);
        if (!c) return;
        SkuDist._editingId = id;
        SkuDist._groups       = JSON.parse(JSON.stringify(c.groups || []));
        SkuDist._routeTargets = JSON.parse(JSON.stringify(c.routeTargets || {}));
        SkuDist._scopeMode    = c.scopeMode || 'route';
        SkuDist._customStores = (c.participantStores || []).map(code =>
            ({ custCode: code, name: (c.participantMeta || {})[code] || '' }));
        document.getElementById('skudist-modal-title').textContent = 'แก้ไข Campaign';
        document.getElementById('skudist-c-name').value  = c.name || '';
        // Campaign เก่าเก็บแค่เดือน → แสดงเป็นวันที่ 1 ถึงวันสุดท้ายของเดือน (ผลเท่าเดิม)
        document.getElementById('skudist-c-start').value = c.startDate || SkuDist._ymFirst(c.startYM);
        document.getElementById('skudist-c-end').value   = c.endDate   || SkuDist._ymLast(c.endYM);
        document.getElementById('skudist-c-default-target').value = c.defaultTarget ?? 80;
        SkuDist._setScopeMode(SkuDist._scopeMode);
        // ✅ โหลด iconUrl เดิม
        const iconEl    = document.getElementById('skudist-c-icon');
        const previewEl = document.getElementById('skudist-icon-preview');
        const statusEl  = document.getElementById('skudist-icon-status');
        if (iconEl) iconEl.value = c.iconUrl || '';
        if (previewEl) {
            previewEl.innerHTML = c.iconUrl
                ? `<img src="${c.iconUrl}" style="width:100%;height:100%;object-fit:cover;" onerror="this.parentElement.innerHTML='<span style=font-size:20px;color:#d1d5db>🖼️</span>'">`
                : '<span style="font-size:20px;color:#d1d5db;">🖼️</span>';
        }
        if (statusEl) statusEl.innerHTML = c.iconUrl
            ? '<span style="color:#10b981">✅ มีรูปอยู่แล้ว — เลือกใหม่เพื่อเปลี่ยน</span>'
            : 'รองรับ JPG, PNG, WebP — แนะนำขนาด 100×100px';
        SkuDist._targetUnit = c.targetUnit || 'pct';
        SkuDist._setTargetUnit(SkuDist._targetUnit);
        SkuDist._renderGroups();
        document.getElementById('skudist-campaign-modal').classList.remove('hidden');
    },

    // ✅ preview icon URL แบบ real-time
    _previewIcon: (src) => {
        const el = document.getElementById('skudist-icon-preview');
        if (!el) return;
        if (src) {
            el.innerHTML = `<img src="${src}" style="width:100%;height:100%;object-fit:cover;border-radius:10px;"
                onerror="this.parentElement.innerHTML='<span style=font-size:22px>❌</span>'">`;
        } else {
            el.innerHTML = '<span style="font-size:22px;">🖼️</span>';
        }
    },

    // ✅ resize รูปเป็น 64×64px แล้วแปลงเป็น Base64 เก็บใน Firestore
    // ไม่ต้องใช้ Firebase Storage เลย
    _processIcon: (input) => {
        const file = input.files?.[0];
        if (!file) return;
        const statusEl = document.getElementById('skudist-icon-status');
        const hiddenEl = document.getElementById('skudist-c-icon');
        if (file.size > 5 * 1024 * 1024) {
            if (statusEl) statusEl.innerHTML = '<span style="color:#ef4444">❌ รูปใหญ่เกิน 5MB</span>';
            return;
        }
        if (statusEl) statusEl.innerHTML = '⏳ กำลังประมวลผล...';
        const reader = new FileReader();
        reader.onload = (e) => {
            const img = new Image();
            img.onload = () => {
                const SIZE = 64;
                const canvas = document.createElement('canvas');
                canvas.width = SIZE; canvas.height = SIZE;
                const ctx = canvas.getContext('2d');
                const side = Math.min(img.width, img.height);
                const sx = (img.width - side) / 2;
                const sy = (img.height - side) / 2;
                ctx.drawImage(img, sx, sy, side, side, 0, 0, SIZE, SIZE);
                const base64 = canvas.toDataURL('image/jpeg', 0.85);
                const sizeKB = Math.round(base64.length * 0.75 / 1024);
                if (hiddenEl) hiddenEl.value = base64;
                SkuDist._previewIcon(base64);
                if (statusEl) statusEl.innerHTML =
                    `<span style="color:#10b981">✅ พร้อมแล้ว — ${SIZE}×${SIZE}px (~${sizeKB}KB)</span>`;
            };
            img.onerror = () => {
                if (statusEl) statusEl.innerHTML = '<span style="color:#ef4444">❌ โหลดรูปไม่สำเร็จ</span>';
            };
            img.src = e.target.result;
        };
        reader.readAsDataURL(file);
        input.value = '';
    },

    // render input target รายสาย
    _renderRouteTargets: () => {
        const el = document.getElementById('skudist-route-targets');
        if (!el) return;
        const routes = typeof State !== 'undefined' && State.db?.routeList?.length
            ? State.db.routeList.sort((a,b) => a.localeCompare(b,'th',{numeric:true}))
            : [];
        if (!routes.length) {
            el.innerHTML = '<p class="text-xs text-gray-400">ไม่พบสายวิ่งในระบบ</p>';
            return;
        }
        const defVal = document.getElementById('skudist-c-default-target')?.value || 80;
        const unit    = SkuDist._targetUnit || 'pct';
        const unitLbl = unit === 'pct' ? '%' : 'ร้าน';
        const maxVal  = unit === 'pct' ? 100 : 99999;
        el.innerHTML = routes.map(r => {
            const stores = (typeof State !== 'undefined' ? (State.db.routes?.[r] || []).length : 0);
            const val    = SkuDist._routeTargets[r] ?? '';
            const ph     = unit === 'pct'
                ? `${defVal}% (default)`
                : `${Math.round((defVal/100) * stores)} ร้าน (default)`;
            return `
            <div class="flex items-center gap-2">
                <span class="text-xs font-bold text-indigo-700 min-w-[70px]">${r}</span>
                <span class="text-[10px] text-gray-400 min-w-[40px]">${stores} ร้าน</span>
                <input type="number" min="0" max="${maxVal}"
                    value="${val}"
                    placeholder="${ph}"
                    oninput="SkuDist._setRouteTarget('${r}', this.value)"
                    class="w-32 bg-gray-50 border border-gray-200 rounded-lg px-2 py-1 text-xs font-bold outline-none focus:ring-2 focus:ring-indigo-200">
                <span class="text-xs text-gray-400">${unitLbl}</span>
            </div>`;
        }).join('');
    },

    _setTargetUnit: (unit) => {
        SkuDist._targetUnit = unit;
        const isPct = unit === 'pct';
        document.getElementById('skudist-unit-pct')?.classList.toggle('bg-white', isPct);
        document.getElementById('skudist-unit-pct')?.classList.toggle('text-indigo-700', isPct);
        document.getElementById('skudist-unit-pct')?.classList.toggle('shadow-sm', isPct);
        document.getElementById('skudist-unit-pct')?.classList.toggle('text-gray-500', !isPct);
        document.getElementById('skudist-unit-count')?.classList.toggle('bg-white', !isPct);
        document.getElementById('skudist-unit-count')?.classList.toggle('text-indigo-700', !isPct);
        document.getElementById('skudist-unit-count')?.classList.toggle('shadow-sm', !isPct);
        document.getElementById('skudist-unit-count')?.classList.toggle('text-gray-500', isPct);
        const lbl = document.getElementById('skudist-unit-label');
        if (lbl) lbl.textContent = isPct ? '%' : 'ร้าน';
        // re-render route targets ถ้าเปิดอยู่
        const detail = document.querySelector('#skudist-campaign-modal details');
        if (detail?.open) SkuDist._renderRouteTargets();
    },

    _setRouteTarget: (route, val) => {
        const n = parseFloat(val);
        const maxVal = SkuDist._targetUnit === 'pct' ? 100 : 99999;
        if (!isNaN(n) && n >= 0 && n <= maxVal) SkuDist._routeTargets[route] = n;
        else delete SkuDist._routeTargets[route];
    },

    closeModal: () => {
        document.getElementById('skudist-campaign-modal').classList.add('hidden');
    },

    addGroup: () => {
        const gId = 'g_' + Date.now();
        SkuDist._groups.push({ id: gId, name: '', keywords: [] });
        SkuDist._renderGroups();
    },

    removeGroup: (gId) => {
        SkuDist._groups = SkuDist._groups.filter(g => g.id !== gId);
        SkuDist._renderGroups();
    },

    _renderGroups: () => {
        const el = document.getElementById('skudist-groups-container');
        if (!el) return;
        if (!SkuDist._groups.length) {
            el.innerHTML = '<p class="text-xs text-gray-400 text-center py-3">ยังไม่มีกลุ่ม — กด "+ เพิ่มกลุ่ม"</p>';
            return;
        }
        el.innerHTML = SkuDist._groups.map((g, gi) => `
            <div class="border border-gray-200 rounded-2xl p-4 bg-white" id="group-card-${g.id}">
                <div class="flex items-center gap-2 mb-3">
                    <span class="bg-indigo-100 text-indigo-700 text-xs font-black px-2 py-0.5 rounded-full">SKU Target ${gi+1}</span>
                    <input type="text" value="${g.name}" placeholder="ชื่อกลุ่ม เช่น น้ำดื่ม"
                        onchange="SkuDist._updateGroupName('${g.id}', this.value)"
                        class="flex-1 bg-gray-50 border border-gray-200 rounded-lg px-3 py-1.5 text-sm font-bold outline-none focus:ring-2 focus:ring-indigo-200">
                    <button onclick="SkuDist.removeGroup('${g.id}')" class="text-red-400 hover:text-red-600 font-bold text-lg leading-none px-1">✕</button>
                </div>

                <!-- Keywords / prodCode ที่เลือก -->
                <div class="mb-2">
                    <p class="text-xs font-bold text-gray-500 mb-1.5">สินค้าที่นับรวม (keyword จาก prodCode หรือ prodName)</p>
                    <div id="group-tags-${g.id}" class="flex flex-wrap gap-1.5 mb-2 min-h-[28px]">
                        ${(g.keywords || []).map(kw => `
                            <span class="bg-indigo-100 text-indigo-800 text-xs font-bold px-2.5 py-1 rounded-full flex items-center gap-1">
                                ${kw}
                                <button onclick="SkuDist._removeKeyword('${g.id}','${kw}')" class="text-indigo-400 hover:text-red-500 font-black text-sm leading-none">×</button>
                            </span>`).join('')}
                    </div>

                    <!-- Search input + autocomplete -->
                    <div class="relative">
                        <input type="text" id="kw-inp-${g.id}" placeholder="พิมพ์ prodCode หรือชื่อสินค้า..."
                            oninput="SkuDist._onKwInput('${g.id}', this.value)"
                            onkeydown="SkuDist._onKwKeydown(event, '${g.id}')"
                            class="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-indigo-200">
                        <div id="kw-dropdown-${g.id}" class="hidden absolute left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-xl shadow-xl z-50 max-h-48 overflow-y-auto"></div>
                    </div>

                    <!-- Preview match button -->
                    <button onclick="SkuDist.previewMatch('${g.id}')"
                        class="mt-2 text-xs text-indigo-600 font-bold hover:underline">
                        🔍 Preview สินค้าที่ match ทั้งหมด
                    </button>
                </div>

                <!-- ขวดขั้นต่ำต่อร้าน (CampaignRule ใน bottle-dist.js) -->
                <div class="border-t border-gray-100 pt-3 mt-3">
                    <div class="flex items-center gap-2 flex-wrap">
                        <span class="text-xs font-bold text-gray-500">ขวดขั้นต่ำต่อร้าน</span>
                        <input type="number" min="0" value="${Number(g.minQty) > 0 ? g.minQty : ''}" placeholder="—"
                            onchange="SkuDist._setGroupMin('${g.id}', this.value)"
                            class="w-20 bg-gray-50 border border-gray-200 rounded-lg px-2 py-1 text-sm font-bold text-right outline-none focus:ring-2 focus:ring-indigo-200">
                        <span class="text-xs text-gray-400">ขวด — เว้นว่าง = ซื้อชิ้นเดียวก็นับ</span>
                    </div>
                    ${Number(g.minQty) > 0 ? SkuDist._unitMapHTML(g) : ''}
                </div>
            </div>
        `).join('');
    },

    _setGroupMin: (gId, val) => {
        const g = SkuDist._groups.find(x => x.id === gId);
        if (!g) return;
        const n = Number(val);
        if (val === '' || !(n > 0)) delete g.minQty; else g.minQty = n;
        SkuDist._renderGroups();
    },
    _setGroupUnit: (gId, code, val) => {
        const g = SkuDist._groups.find(x => x.id === gId);
        if (!g) return;
        g.unitMap = g.unitMap || {};
        const n = Number(val);
        if (!(n > 0) || n === 1) delete g.unitMap[code]; else g.unitMap[code] = n;
    },
    // รายการสินค้าที่ match keyword ของกลุ่ม พร้อมช่อง "ขวดต่อ 1 EA" (ไม่ใส่ = 1)
    _unitMapHTML: (g) => {
        const kws = (g.keywords || []).map(k => k.toLowerCase());
        const prods = (SkuDist._allProdOptions || []).filter(p =>
            kws.some(k => p.code.toLowerCase().includes(k) || p.name.toLowerCase().includes(k)));
        const unit = g.unitMap || {};
        // keyword ที่เป็นรหัสสินค้าล้วน / รหัสที่ตั้งขวดไว้แล้ว — แสดงด้วยแม้ยังไม่มีในข้อมูล Sellout
        const known = new Set(prods.map(p => p.code));
        [...(g.keywords || []).filter(k => /^\d{6,}$/.test(String(k).trim())), ...Object.keys(unit)].forEach(code => {
            code = String(code).trim();
            if (!known.has(code)) { known.add(code); prods.push({ code, name: '(ยังไม่พบใน Sellout)' }); }
        });
        const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
        return `
            <p class="text-[11px] text-gray-400 mt-2 mb-1">ร้านต้องซื้อ <b>SKU ใด SKU หนึ่ง</b> ในกลุ่มรวมถึง ${g.minQty} ขวด (ไม่เอาขวดต่าง SKU มารวมกัน) · ขวด = จำนวน EA × ขวดต่อ 1 EA</p>
            ${prods.length ? `<div class="space-y-1 max-h-48 overflow-y-auto pr-1">${prods.map(p => `
                <div class="flex items-center gap-2 bg-gray-50 rounded-lg px-2 py-1">
                    <span class="text-[11px] font-mono text-gray-500 w-20 shrink-0">${esc(p.code)}</span>
                    <span class="text-xs text-gray-700 flex-1 min-w-0 truncate" title="${esc(p.name)}">${esc(p.name)}</span>
                    <input type="number" min="1" value="${unit[p.code] || 1}"
                        onchange="SkuDist._setGroupUnit('${g.id}', '${esc(p.code)}', this.value)"
                        class="w-14 bg-white border border-gray-200 rounded px-2 py-0.5 text-xs font-bold text-right">
                    <span class="text-[11px] text-gray-400 whitespace-nowrap">ขวด/EA</span>
                </div>`).join('')}</div>`
            : '<p class="text-[11px] text-amber-600">ยังไม่พบสินค้าที่ match keyword ในข้อมูล Sellout — ทุกสินค้าจะนับ 1 EA = 1 ขวด</p>'}`;
    },

    _updateGroupName: (gId, val) => {
        const g = SkuDist._groups.find(x => x.id === gId);
        if (g) g.name = val;
    },

    _refreshProdOptions: async (gId, currentVal) => {
        const dropdown = document.getElementById(`kw-dropdown-${gId}`);
        if (dropdown) dropdown.innerHTML = `<div class="px-3 py-2.5 text-xs text-gray-400 flex items-center gap-2">
            <span style="display:inline-block;width:12px;height:12px;border:2px solid #e5e7eb;border-top-color:#6366f1;border-radius:50%;animation:spin 0.7s linear infinite;"></span>
            กำลังสแกนหา SKU ใหม่...
        </div>`;
        await SkuDist._loadProdOptions(true);
        SkuDist._onKwInput(gId, currentVal);
    },

    _removeKeyword: (gId, kw) => {
        const g = SkuDist._groups.find(x => x.id === gId);
        if (!g) return;
        g.keywords = g.keywords.filter(k => k !== kw);
        SkuDist._renderGroups();
    },

    _onKwInput: async (gId, val) => {
        const dropdown = document.getElementById(`kw-dropdown-${gId}`);
        if (!dropdown) return;
        const q = val.trim().toLowerCase();
        if (!q || q.length < 1) { dropdown.classList.add('hidden'); return; }

        // แสดง loading ถ้ายังไม่มีข้อมูล
        if (SkuDist._allProdOptions.length === 0) {
            dropdown.innerHTML = `<div class="px-3 py-2.5 text-xs text-gray-400 flex items-center gap-2">
                <span style="display:inline-block;width:12px;height:12px;border:2px solid #e5e7eb;border-top-color:#6366f1;border-radius:50%;animation:spin 0.7s linear infinite;"></span>
                กำลังโหลดรายการสินค้า...
            </div>
            <style>@keyframes spin{to{transform:rotate(360deg)}}</style>`;
            dropdown.classList.remove('hidden');
            await SkuDist._loadProdOptions();
        }

        const matches = SkuDist._allProdOptions
            .filter(p => p.code.toLowerCase().includes(q) || p.name.toLowerCase().includes(q))
            .slice(0, 20);

        // ✅ FIX (2026-09-15): เดิม "\'" ในสตริง JS คือแค่ตัวอักษร ' เฉยๆ (backslash ไม่มีผลอะไร
        // ก่อนหน้า apostrophe ในสตริง JS ปกติ) เท่ากับไม่ได้ escape อะไรเลย — ถ้าชื่อ/รหัสสินค้ามี
        // apostrophe จริง onclick="...('...')" จะถูกตัดตอนกลางคัน ปุ่มกดไม่ได้ (JS parse error เฉพาะ
        // แถวนั้น) ต้องใช้ "\\'" (backslash จริง 1 ตัว ตามด้วย ') ถึงจะ escape ได้ถูกต้อง
        const qEsc = val.trim().replace(/'/g, "\\'");

        if (!matches.length) {
            dropdown.innerHTML = `<div class="px-3 py-2.5 text-xs text-gray-500">
                ไม่พบสินค้าที่ match
                ${SkuDist._allProdOptions.length === 0
                    ? '<span class="text-amber-600"> — ยังไม่มีข้อมูล sellout ในระบบ</span>'
                    : ''}
                <br><button onclick="SkuDist._addKeywordRaw('${gId}','${qEsc}')" class="text-indigo-600 font-bold hover:underline mt-1 inline-block">+ เพิ่ม "${qEsc}" เป็น keyword ตรงๆ</button>
                &nbsp;·&nbsp;
                <button onclick="SkuDist._refreshProdOptions('${gId}', '${qEsc}')" class="text-gray-400 font-bold hover:underline mt-1 inline-block">🔄 รีเฟรช SKU ล่าสุด</button>
            </div>`;
            dropdown.classList.remove('hidden');
            return;
        }

        dropdown.innerHTML = matches.map(p => {
            // ✅ FIX (2026-09-15): ดู comment เดียวกันที่ qEsc ข้างบน — "\'" ไม่ escape อะไรเลย
            const codeEsc = p.code.replace(/'/g, "\\'");
            return `
            <div class="px-3 py-2 hover:bg-indigo-50 cursor-pointer flex items-center gap-2 border-b border-gray-50"
                onclick="SkuDist._addKeyword('${gId}','${codeEsc}')">
                <span class="font-mono text-xs text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded">${p.code}</span>
                <span class="text-xs text-gray-700 truncate">${p.name}</span>
            </div>`;
        }).join('') + `
            <div class="px-3 py-2 text-xs text-gray-400 border-t border-gray-100">
                หรือ <button onclick="SkuDist._addKeywordRaw('${gId}','${qEsc}')" class="text-indigo-600 font-bold hover:underline">+ เพิ่ม "${qEsc}" เป็น keyword</button> (match แบบ contains)
            </div>`;
        dropdown.classList.remove('hidden');
    },

    _onKwKeydown: (e, gId) => {
        if (e.key === 'Enter') {
            const inp = document.getElementById(`kw-inp-${gId}`);
            if (inp && inp.value.trim()) SkuDist._addKeywordRaw(gId, inp.value.trim());
        }
        if (e.key === 'Escape') {
            const dd = document.getElementById(`kw-dropdown-${gId}`);
            if (dd) dd.classList.add('hidden');
        }
    },

    _addKeyword: (gId, kw) => {
        const g = SkuDist._groups.find(x => x.id === gId);
        if (!g) return;
        if (!g.keywords.includes(kw)) g.keywords.push(kw);
        const inp = document.getElementById(`kw-inp-${gId}`);
        if (inp) inp.value = '';
        const dd = document.getElementById(`kw-dropdown-${gId}`);
        if (dd) dd.classList.add('hidden');
        SkuDist._renderGroups();
    },

    _addKeywordRaw: (gId, kw) => {
        SkuDist._addKeyword(gId, kw);
    },

    // ─── Preview สินค้าที่ match ──────────────────────────────────────────
    previewMatch: async (gId) => {
        const g = SkuDist._groups.find(x => x.id === gId);
        if (!g) return;
        if (!g.keywords.length) return UI.showErrorToast('⚠️ ยังไม่ได้เพิ่ม keyword ครับ');

        await SkuDist._loadProdOptions();
        const kws = g.keywords.map(k => k.toLowerCase());
        const matched = SkuDist._allProdOptions.filter(p =>
            kws.some(k => p.code.toLowerCase().includes(k) || p.name.toLowerCase().includes(k))
        );

        const body = document.getElementById('skudist-preview-body');
        if (body) {
            if (!matched.length) {
                body.innerHTML = '<p class="text-center text-gray-400 text-xs py-6">ไม่พบสินค้าที่ match keyword เหล่านี้ในข้อมูล sellout</p>';
            } else {
                body.innerHTML = `
                    <p class="text-xs text-gray-500 mb-3">พบ <span class="font-black text-indigo-700">${matched.length}</span> สินค้าที่ match keyword: ${g.keywords.map(k=>`<span class="bg-indigo-100 text-indigo-700 px-1.5 py-0.5 rounded text-xs font-bold">${k}</span>`).join(' ')}</p>
                    <div class="space-y-1.5">
                        ${matched.map(p => `
                            <div class="flex items-center gap-2 p-2 bg-gray-50 rounded-lg">
                                <span class="font-mono text-xs text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded flex-shrink-0">${p.code}</span>
                                <span class="text-xs text-gray-700">${p.name}</span>
                            </div>`).join('')}
                    </div>`;
            }
        }
        document.getElementById('skudist-preview-modal').classList.remove('hidden');
    },

    closePreviewModal: () => {
        document.getElementById('skudist-preview-modal').classList.add('hidden');
    },

    // ─── Save Campaign ────────────────────────────────────────────────────
    saveCampaign: async () => {
        const name    = document.getElementById('skudist-c-name').value.trim();
        const startDate = document.getElementById('skudist-c-start').value.trim();
        const endDate   = document.getElementById('skudist-c-end').value.trim();
        const iconUrl = (document.getElementById('skudist-c-icon')?.value || '').trim();

        if (!name) return UI.showErrorToast('⚠️ กรุณาใส่ชื่อ Campaign');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return UI.showErrorToast('⚠️ กรุณาเลือกวันเริ่ม');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate))   return UI.showErrorToast('⚠️ กรุณาเลือกวันสิ้นสุด');
        if (startDate > endDate) return UI.showErrorToast('⚠️ วันเริ่มต้องไม่เกินวันสิ้นสุด');
        // startYM/endYM เก็บคู่ไว้เสมอ — ทุกจุดที่โหลดข้อมูลรายเดือนยังใช้ 2 ค่านี้
        const startYM = startDate.slice(0, 7).replace('-', '_');
        const endYM   = endDate.slice(0, 7).replace('-', '_');
        const badMin = SkuDist._groups.find(g => g.minQty != null && g.minQty !== '' && !(Number(g.minQty) >= 0));
        if (badMin) return UI.showErrorToast('⚠️ ขวดขั้นต่ำต้องเป็นตัวเลข');
        if (!SkuDist._groups.length) return UI.showErrorToast('⚠️ กรุณาเพิ่มอย่างน้อย 1 กลุ่ม SKU');

        const emptyGroup = SkuDist._groups.find(g => !g.name || !g.keywords.length);
        if (emptyGroup) return UI.showErrorToast('⚠️ กลุ่ม SKU ต้องมีชื่อและอย่างน้อย 1 keyword');

        if (SkuDist._scopeMode === 'custom' && !(SkuDist._customStores || []).length) {
            return UI.showErrorToast('⚠️ โหมด "ระบุร้านเอง" ต้องอัปโหลดรายชื่อร้านที่เข้าร่วมก่อน');
        }

        UI.showLoader('กำลังบันทึก Campaign...', '');
        try {
            const defaultTarget = parseFloat(document.getElementById('skudist-c-default-target')?.value) || 80;
            const participantMeta = {};
            (SkuDist._customStores || []).forEach(s => { participantMeta[s.custCode] = s.name || ''; });
            const data = {
                name, startYM, endYM, startDate, endDate,
                iconUrl:       iconUrl || '',  // ✅ บันทึก URL รูปสินค้า
                centerId:      SkuDist._centerDoc(),
                groups:        SkuDist._groups,
                defaultTarget,
                targetUnit:    SkuDist._targetUnit || 'pct',
                routeTargets:  SkuDist._routeTargets,
                scopeMode:         SkuDist._scopeMode || 'route',
                participantStores: SkuDist._scopeMode === 'custom'
                    ? (SkuDist._customStores || []).map(s => s.custCode) : [],
                participantMeta:   SkuDist._scopeMode === 'custom' ? participantMeta : {},
                updatedAt:     firebase.firestore.FieldValue.serverTimestamp(),
            };

            if (SkuDist._editingId) {
                await SkuDist._col().doc(SkuDist._editingId).set(data);
            } else {
                data.createdAt = firebase.firestore.FieldValue.serverTimestamp();
                await SkuDist._col().add(data);
            }

            await SkuDist._loadCampaigns();
            SkuDist._renderCampaignList();
            SkuDist.closeModal();
            UI.hideLoader();
            UI.showSaveToast('✅ บันทึก Campaign เรียบร้อย');
        } catch (e) {
            UI.hideLoader();
            UI.showErrorToast('❌ บันทึกไม่สำเร็จ: ' + ErrorMsg.translate(e));
        }
    },

    // ─── Delete Campaign ─────────────────────────────────────────────────
    deleteCampaign: (id) => {
        UI.showConfirm('ลบ Campaign นี้?', async () => {
            try {
                await SkuDist._col().doc(id).delete();
                SkuDist._campaigns = SkuDist._campaigns.filter(c => c.id !== id);
                if (SkuDist._activeCampaign?.id === id) {
                    SkuDist._activeCampaign = null;
                    document.getElementById('skudist-result-panel').classList.add('hidden');
                }
                SkuDist._renderCampaignList();
                UI.showSaveToast('🗑️ ลบ Campaign เรียบร้อย');
            } catch (e) {
                UI.showErrorToast('❌ ลบไม่สำเร็จ: ' + ErrorMsg.translate(e));
            }
        });
    },

    // ─── Calculate ───────────────────────────────────────────────────────
    calc: async (id) => {
        const campaign = SkuDist._campaigns.find(c => c.id === id);
        if (!campaign) return;

        SkuDist._activeCampaign = campaign;
        UI.showLoader('กำลังคำนวณ...', `โหลดข้อมูล ${campaign.startYM} → ${campaign.endYM}`);

        try {
            // โหลดทุกเดือนใน range
            const months = SkuDist._getYMRange(campaign.startYM, campaign.endYM);
            const cid = (window.CENTER_ID || '').toUpperCase();
            // ✅ PERF: โหลดทุกเดือนพร้อมกัน แทนทีละเดือน
            const monthResults = await Promise.all(months.map(async ym => {
                // ✅ FIX: รองรับ 2 format ของ sellout doc — "{centerId}_{YYYY_MM}" (ใหม่) และ "{YYYY_MM}" (เก่า)
                // ของเดิม query ด้วย ym ตรงๆ ทำให้เดือนที่เขียนแบบใหม่ (มี centerId prefix) หาไม่เจอเลย
                const candidates = cid ? [`${cid}_${ym}`, ym] : [ym];
                for (const docId of candidates) {
                    try {
                        const chunks = await cloudDB.collection('sellout').doc(docId)
                            .collection('chunks').get();
                        if (!chunks.empty) {
                            const sorted = chunks.docs.sort((a,b) => (a.data().index||0) - (b.data().index||0));
                            let rows = [];
                            sorted.forEach(doc => { rows = rows.concat(doc.data().rows || []); });
                            return rows; // เจอแล้ว ไม่ต้องลอง candidate ถัดไป
                        }
                    } catch (e) { /* ลอง candidate ถัดไป */ }
                }
                return [];
            }));
            let allRows = monthResults.flat();

            // ═══════════════════════════════════════════════════════════
            // 📋 โหมด "ระบุร้านเอง" — ขอบเขตร้านมาจาก participantStores
            // ไม่ใช้ route เลย เพราะร้านอาจอยู่คนละสายกัน (เช่น Campaign ค่าเช่า Headboard)
            // ═══════════════════════════════════════════════════════════
            if (campaign.scopeMode === 'custom') {
                const participants = campaign.participantStores || [];
                const storeMeta    = campaign.participantMeta || {}; // { custCode: name }
                const storeSet     = new Set(participants);
                const groups       = campaign.groups || [];
                const rowsInScope  = allRows.filter(r => storeSet.has(String(r.custCode || '').trim()));

                const storeResult = {};
                participants.forEach(cust => {
                    const custRows = rowsInScope.filter(r => String(r.custCode || '').trim() === cust);
                    const groupResult = {};
                    let totalVol = 0;
                    const totalInvSet = new Set();
                    groups.forEach(g => {
                        // ช่วงวันที่ + ขวดขั้นต่ำ (CampaignRule ใน bottle-dist.js)
                        const matchedRows = CampaignRule.filter(campaign, g, custRows);
                        const vol = matchedRows.reduce((s, r) => s + (r.net || r.gross || 0), 0);
                        const qty = matchedRows.reduce((s, r) => s + (r.qtyEA || 0), 0);
                        const invSet = new Set(matchedRows.map(r => r.invNum).filter(Boolean));
                        invSet.forEach(inv => totalInvSet.add(inv));
                        totalVol += vol;
                        groupResult[g.id] = {
                            groupName: g.name,
                            bought:    matchedRows.length > 0,
                            vol, qty,
                            invCount:  invSet.size,
                        };
                    });
                    storeResult[cust] = {
                        name:          storeMeta[cust] || cust,
                        groups:        groupResult,
                        totalVol,
                        totalInvCount: totalInvSet.size,
                    };
                });

                SkuDist._result = { __custom: true, stores: storeResult, groups };
                SkuDist._renderGroupFilter(groups);
                SkuDist._renderResult();
                document.getElementById('skudist-result-panel').classList.remove('hidden');
                document.getElementById('skudist-result-title').textContent =
                    `📊 ${campaign.name}  (${CampaignRule.periodLabel(campaign)})`;
                UI.hideLoader();
                setTimeout(() => {
                    document.getElementById('skudist-result-panel')?.scrollIntoView({ behavior: 'smooth' });
                }, 300);
                return;
            }

            // ── สร้าง index: custCode → route จาก State (ยึดร้านค้าเป็นหลัก ไม่ใช่ sCode) ──
            const custToRoute = {};  // { "4010000257": "402V01" }
            const routes = typeof State !== 'undefined' && State.db?.routeList?.length
                ? State.db.routeList
                : [];

            routes.forEach(route => {
                (State.db.routes?.[route] || []).forEach(s => {
                    custToRoute[String(s.id)] = route;
                });
            });

            // tag แต่ละ row ด้วย route จาก custCode (ไม่ใช้ sCode)
            allRows.forEach(r => {
                r._route = custToRoute[String(r.custCode || '')] || null;
            });

            // กรองเฉพาะ row ที่ร้านอยู่ในศูนย์นี้
            const centerRows = allRows.filter(r => r._route !== null);

            const groups = campaign.groups || [];
            const targetUnit    = campaign.targetUnit || 'pct';
            const defaultTarget = campaign.defaultTarget ?? 80;
            const rawTargets    = campaign.routeTargets  || {};

            // แปลง routeTargets ให้เป็น % เสมอ (ถ้าตั้งเป็นจำนวนร้าน → หารด้วย totalStores)
            // ทำ lazily ตอนคำนวณแต่ละสาย

            // หา target SKU ต่อ group (คำนวณครั้งเดียว ไม่ต้องวนซ้ำ)
            const groupTargetSkus = {};
            groups.forEach(g => {
                const kws = (g.keywords || []).map(k => k.toLowerCase());
                groupTargetSkus[g.id] = new Set(
                    SkuDist._allProdOptions
                        .filter(p => kws.some(k =>
                            p.code.toLowerCase().includes(k) || p.name.toLowerCase().includes(k)))
                        .map(p => p.code)
                );
            });

            const result = {};
            routes.forEach(route => {
                // ร้านทั้งหมดในสาย (จาก State — นับแม้ไม่มียอด)
                const allStoresInRoute = (State.db.routes?.[route] || []).map(s => String(s.id));
                const totalStores      = allStoresInRoute.length;
                const storeSet         = new Set(allStoresInRoute);

                // rows ของสายนี้ (กรองจาก _route ที่ tag ไว้ + ตัดร้านที่ไม่อยู่ใน State ออก)
                const routeRows = centerRows.filter(r =>
                    r._route === route && storeSet.has(String(r.custCode || ''))
                );

                // target coverage สำหรับสายนี้ — แปลงเป็น % เสมอ
                const rawTarget   = rawTargets[route] ?? null;
                const routeTarget = rawTarget !== null
                    ? (targetUnit === 'count'
                        ? (totalStores > 0 ? Math.round(rawTarget / totalStores * 100) : 0)
                        : rawTarget)
                    : (targetUnit === 'count'
                        ? (totalStores > 0 ? Math.round(defaultTarget / totalStores * 100) : 0)
                        : defaultTarget);
                // เก็บ raw target สำหรับแสดงผล
                const routeTargetRaw = rawTarget ?? defaultTarget;

                const groupResult = {};
                groups.forEach(g => {
                    // rows ที่ match กลุ่มนี้ — ในช่วงวันที่ และเฉพาะร้านที่ถึงขวดขั้นต่ำ (CampaignRule)
                    const matchedRows = CampaignRule.filter(campaign, g, routeRows);

                    // ร้านที่ซื้ออย่างน้อย 1 SKU ในกลุ่ม (unique custCode)
                    const storesBought       = new Set(matchedRows.map(r => String(r.custCode)));
                    const storeCoverageCount = storesBought.size;
                    const storeCoveragePct   = totalStores > 0
                        ? Math.round(storeCoverageCount / totalStores * 100) : 0;

                    // ร้านที่ยังไม่ซื้อ
                    const storesNotBought = allStoresInRoute.filter(id => !storesBought.has(id));

                    // SKU coverage
                    const skusSold    = new Set(matchedRows.map(r => r.prodCode).filter(Boolean));
                    const targetSkus  = groupTargetSkus[g.id];
                    const skuCoveragePct = targetSkus.size > 0
                        ? Math.round(skusSold.size / targetSkus.size * 100)
                        : (skusSold.size > 0 ? 100 : 0);

                    // vs target
                    const vsTarget = storeCoveragePct - routeTarget;

                    // คำนวณ target จำนวนร้านสำหรับแสดงผล
                    const targetCount = targetUnit === 'count'
                        ? routeTargetRaw
                        : Math.round(routeTarget / 100 * totalStores);

                    groupResult[g.id] = {
                        groupName:           g.name,
                        storeCoverageCount,
                        storeCoveragePct,
                        storesNotBought,
                        skusSoldCount:       skusSold.size,
                        targetSkuCount:      targetSkus.size,
                        skuCoveragePct,
                        totalStores,
                        routeTarget,         // % เสมอ
                        routeTargetRaw,      // ค่าดิบที่ตั้งไว้ (% หรือจำนวน)
                        targetCount,         // จำนวนร้านที่เป็น target
                        vsTarget,
                        // ความคืบหน้าแบบเดียวกับการ์ดเซล/Sup/Dashboard (bottle-dist.js CampaignRule.progress)
                        P: CampaignRule.progress(campaign, route, storeCoverageCount, totalStores),
                        vol: matchedRows.reduce((s, r) => s + (r.net || r.gross || 0), 0),
                    };
                });

                result[route] = { totalStores, routeTarget, groups: groupResult };
            });

            SkuDist._result = result;
            SkuDist._renderGroupFilter(groups);
            SkuDist._renderResult();
            document.getElementById('skudist-result-panel').classList.remove('hidden');
            document.getElementById('skudist-result-title').textContent = `📊 ${campaign.name}  (${CampaignRule.periodLabel(campaign)})`;
            UI.hideLoader();

            // scroll ลงไปที่ result
            setTimeout(() => {
                document.getElementById('skudist-result-panel')?.scrollIntoView({ behavior: 'smooth' });
            }, 300);

        } catch (e) {
            UI.hideLoader();
            UI.showErrorToast('❌ คำนวณไม่สำเร็จ: ' + ErrorMsg.translate(e));
            console.error('SkuDist.calc:', e);
        }
    },

    // สร้าง list ของ YYYY_MM ในช่วง startYM → endYM
    _getYMRange: (startYM, endYM) => {
        const months = [];
        let [y, m] = startYM.split('_').map(Number);
        const [ey, em] = endYM.split('_').map(Number);
        while (y < ey || (y === ey && m <= em)) {
            months.push(`${y}_${String(m).padStart(2,'0')}`);
            m++;
            if (m > 12) { m = 1; y++; }
        }
        return months;
    },

    _renderGroupFilter: (groups) => {
        const sel = document.getElementById('skudist-group-filter');
        if (!sel) return;
        sel.innerHTML = '<option value="ALL">ทุกกลุ่ม SKU</option>' +
            groups.map(g => `<option value="${g.id}">${g.name}</option>`).join('');
    },

    // ─── Render Result Table ─────────────────────────────────────────────
    _renderResult: () => {
        const body = document.getElementById('skudist-result-body');
        if (!body || !SkuDist._result || !SkuDist._activeCampaign) return;

        // 📋 โหมด "ระบุร้านเอง" — เรนเดอร์ตารางรายร้านแทนตารางรายสาย
        if (SkuDist._result.__custom) return SkuDist._renderCustomResult();

        const filterGId = document.getElementById('skudist-group-filter')?.value || 'ALL';
        const groups = (SkuDist._activeCampaign.groups || [])
            .filter(g => filterGId === 'ALL' || g.id === filterGId);
        const routes = Object.keys(SkuDist._result).sort((a,b) => a.localeCompare(b,'th',{numeric:true}));

        if (!routes.length) {
            body.innerHTML = '<p class="text-center text-gray-400 text-xs py-6">ไม่พบข้อมูลในช่วงเวลานี้</p>';
            return;
        }

        // ── Summary cards — แสดงยอดรวมจริงทั้งศูนย์ ──
        const targetUnit = SkuDist._activeCampaign.targetUnit || 'pct';
        const summaryHtml = groups.map(g => {
            const vals = routes.map(r => SkuDist._result[r]?.groups?.[g.id]);
            // ยอดรวมทั้งศูนย์ — กติกาเดียวกับการ์ด Dashboard/เซล/Sup (CampaignRule.progressSum)
            const S = CampaignRule.progressSum(SkuDist._activeCampaign,
                routes.map(r => ({ route: r, bought: SkuDist._result[r]?.groups?.[g.id]?.storeCoverageCount || 0, total: SkuDist._result[r]?.totalStores || 0 })));
            const aboveTarget    = S.reached;
            // SKU coverage รวม
            const avgSku   = vals.reduce((s,v) => s+(v?.skuCoveragePct||0),0) / (vals.length||1);

            return `
            <div class="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm">
                <p class="text-xs font-bold text-gray-500 mb-3">🎯 ${g.name}</p>
                <!-- ยอดรวมจริง -->
                <div class="flex items-end gap-1.5 mb-1">
                    <span class="text-3xl font-black leading-none" style="color:${S.color}">${S.pct === null ? '—' : S.pct + '%'}</span>
                    <span class="text-sm font-bold mb-0.5" style="color:${S.gapColor}">${S.gapText}</span>
                </div>
                <div class="mb-2">${CampaignRule.bar(S)}</div>
                <p class="text-xs text-gray-500 mb-3">
                    <span class="font-black text-gray-800">${S.bought.toLocaleString()}</span>${S.mode === 'none' ? ' ร้าน' : ` / ${S.tgtCount.toLocaleString()} ร้าน (target)`}
                    ${S.mode === 'pct' ? `<span class="text-gray-400">· target ${S.tgtPct}% ของ ${S.total.toLocaleString()} ร้าน</span>` : ''}
                    ${S.noTgtBought ? `<br><span class="text-gray-400">+ สายที่ไม่มีเป้า ${S.noTgtBought.toLocaleString()} ร้าน (ไม่นับรวม)</span>` : ''}
                </p>
                <!-- SKU coverage -->
                <div class="flex items-center gap-2 pt-2 border-t border-gray-100">
                    <span class="text-xs text-gray-400">SKU coverage</span>
                    <span class="text-sm font-black ${SkuDist._coverageColor(avgSku)}">${Math.round(avgSku)}%</span>
                </div>
                <!-- สายถึง/ไม่ถึง target -->
                <div class="flex gap-3 text-xs mt-2">
                    <span class="text-emerald-600 font-bold">✓ ${aboveTarget} สายถึง target</span>
                    <span class="text-red-500 font-bold">✗ ${S.routesWithTgt - aboveTarget} สายไม่ถึง</span>
                </div>
            </div>`;
        }).join('');

        // ── Table ──
        const thead = `
        <tr class="bg-gray-50">
            <th class="px-3 py-2 text-left text-xs font-bold text-gray-500 sticky left-0 bg-gray-50">สาย</th>
            <th class="px-3 py-2 text-center text-xs font-bold text-gray-500">ร้าน</th>
            ${groups.map(g => `
                <th class="px-3 py-2 text-center text-xs font-bold text-indigo-700 bg-indigo-50" colspan="3">${g.name}</th>
            `).join('')}
        </tr>
        <tr class="bg-gray-50 border-b border-gray-200">
            <th class="px-3 py-1 sticky left-0 bg-gray-50"></th>
            <th class="px-3 py-1"></th>
            ${groups.map(() => `
                <th class="px-2 py-1 text-center text-[10px] font-bold text-gray-400">store coverage<br><span class="font-normal">(ร้าน / target)</span></th>
                <th class="px-2 py-1 text-center text-[10px] font-bold text-gray-400">vs target</th>
                <th class="px-2 py-1 text-center text-[10px] font-bold text-gray-400">SKU coverage</th>
            `).join('')}
        </tr>`;

        const tbody = routes.map(route => {
            const rd = SkuDist._result[route];
            const rowCells = groups.map(g => {
                const gd       = rd.groups?.[g.id] || {};
                const kp       = gd.skuCoveragePct   || 0;
                // ความคืบหน้าแบบเดียวกับการ์ดเซล/Sup/Dashboard
                const P        = gd.P || CampaignRule.progress(SkuDist._activeCampaign, route, gd.storeCoverageCount || 0, rd.totalStores);
                return `
                <td class="px-2 py-2.5 text-center">
                    <div class="flex flex-col items-center gap-0.5">
                        <span class="text-sm font-black" style="color:${P.color}">${P.pct === null ? '—' : P.pct + '%'}</span>
                        <span class="text-[10px] text-gray-800 font-bold">${gd.storeCoverageCount||0}<span class="text-gray-400 font-normal">${P.mode === 'none' ? ' ร้าน' : '/' + P.tgtCount + ' ร้าน'}</span></span>
                        <div style="width:64px;">${CampaignRule.bar(P, 4)}</div>
                    </div>
                </td>
                <td class="px-2 py-2.5 text-center">
                    <span class="text-sm font-black" style="color:${P.gapColor}">${P.mode === 'pct' ? P.gapText.replace(' vs target', '') : P.gapText}</span>
                    <p class="text-[10px] text-gray-400">${P.mode === 'pct' ? `tgt ${P.tgtPct}%` : P.mode === 'count' ? `${gd.storeCoveragePct || 0}% ของร้านทั้งสาย` : ''}</p>
                </td>
                <td class="px-2 py-2.5 text-center">
                    <div class="flex flex-col items-center gap-0.5">
                        <span class="text-sm font-black ${SkuDist._coverageColor(kp)}">${kp}%</span>
                        <span class="text-[10px] text-gray-400">${gd.skusSoldCount||0}/${gd.targetSkuCount||0} SKU</span>
                        ${SkuDist._miniBar(kp)}
                    </div>
                </td>`;
            }).join('');

            const anyBelowTarget = groups.some(g => rd.groups?.[g.id]?.P?.gapColor === '#ef4444');
            return `
            <tr class="border-b border-gray-100 hover:bg-gray-50 transition ${anyBelowTarget ? 'bg-red-50/20' : ''}">
                <td class="px-3 py-2.5 font-bold text-xs text-indigo-700 sticky left-0 bg-white">${route}</td>
                <td class="px-2 py-2.5 text-center text-xs text-gray-500">${rd.totalStores}</td>
                ${rowCells}
            </tr>`;
        }).join('');

        body.innerHTML = `
            <div class="grid grid-cols-1 sm:grid-cols-${Math.min(groups.length+1, 4)} gap-3 mb-4">
                ${summaryHtml}
            </div>
            <div class="overflow-x-auto rounded-xl border border-gray-100">
                <table class="w-full text-sm">
                    <thead>${thead}</thead>
                    <tbody>${tbody}</tbody>
                </table>
            </div>`;
    },

    // ─── Render Result — โหมด "ระบุร้านเอง" (ตารางรายร้าน) ─────────────────
    _renderCustomResult: () => {
        const body = document.getElementById('skudist-result-body');
        if (!body) return;
        const filterGId = document.getElementById('skudist-group-filter')?.value || 'ALL';
        const groups = (SkuDist._result.groups || [])
            .filter(g => filterGId === 'ALL' || g.id === filterGId);
        const stores = Object.entries(SkuDist._result.stores || {})
            .map(([custCode, s]) => ({ custCode, ...s }))
            .sort((a, b) => b.totalVol - a.totalVol); // ยอดมากไปน้อย

        if (!stores.length) {
            body.innerHTML = '<p class="text-center text-gray-400 text-xs py-6">ยังไม่มีร้านเข้าร่วม — แก้ไข Campaign แล้วอัปโหลดรายชื่อร้าน</p>';
            return;
        }

        // ── Summary cards ──
        const totalStores  = stores.length;
        const boughtAny    = stores.filter(s => Object.values(s.groups).some(g => g.bought)).length;
        const grandTotal   = stores.reduce((s, x) => s + x.totalVol, 0);
        const summaryHtml = `
            <div class="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm">
                <p class="text-xs font-bold text-gray-500 mb-2">📋 ร้านเข้าร่วม</p>
                <p class="text-3xl font-black text-gray-900">${totalStores}</p>
                <p class="text-xs text-gray-400 mt-1">ร้าน</p>
            </div>
            <div class="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm">
                <p class="text-xs font-bold text-gray-500 mb-2">✅ ร้านที่ซื้อสินค้าโฟกัส</p>
                <p class="text-3xl font-black ${SkuDist._coverageColor(totalStores ? boughtAny/totalStores*100 : 0)}">${boughtAny}<span class="text-base text-gray-400">/${totalStores}</span></p>
                <p class="text-xs text-gray-400 mt-1">${totalStores ? Math.round(boughtAny/totalStores*100) : 0}%</p>
            </div>
            <div class="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm">
                <p class="text-xs font-bold text-gray-500 mb-2">💰 ยอดขายรวม (สินค้าโฟกัส)</p>
                <p class="text-2xl font-black text-emerald-600">฿${Math.round(grandTotal).toLocaleString()}</p>
            </div>`;

        // ── Table ──
        const thead = `
        <tr class="bg-gray-50">
            <th class="px-3 py-2 text-left text-xs font-bold text-gray-500 sticky left-0 bg-gray-50">ร้าน</th>
            ${groups.map(g => `
                <th class="px-3 py-2 text-center text-xs font-bold text-indigo-700 bg-indigo-50" colspan="3">${g.name}</th>
            `).join('')}
            <th class="px-3 py-2 text-center text-xs font-bold text-gray-700 bg-gray-100">รวมทุกกลุ่ม</th>
        </tr>
        <tr class="bg-gray-50 border-b border-gray-200">
            <th class="px-3 py-1 sticky left-0 bg-gray-50"></th>
            ${groups.map(() => `
                <th class="px-2 py-1 text-center text-[10px] font-bold text-gray-400">ซื้อหรือยัง</th>
                <th class="px-2 py-1 text-center text-[10px] font-bold text-gray-400">ยอดขาย (฿)</th>
                <th class="px-2 py-1 text-center text-[10px] font-bold text-gray-400">บิล</th>
            `).join('')}
            <th class="px-2 py-1 text-center text-[10px] font-bold text-gray-400">ยอดขาย (฿)</th>
        </tr>`;

        const tbody = stores.map(s => {
            const rowCells = groups.map(g => {
                const gd = s.groups[g.id] || {};
                return `
                <td class="px-2 py-2.5 text-center">
                    ${gd.bought
                        ? '<span class="text-emerald-600 font-black">✓ ซื้อแล้ว</span>'
                        : '<span class="text-red-400 font-bold">✗ ยังไม่ซื้อ</span>'}
                </td>
                <td class="px-2 py-2.5 text-center text-xs font-bold text-gray-800">฿${Math.round(gd.vol||0).toLocaleString()}</td>
                <td class="px-2 py-2.5 text-center text-xs text-gray-500">${gd.invCount||0}</td>`;
            }).join('');
            const anyBought = Object.values(s.groups).some(g => g.bought);
            return `
            <tr class="border-b border-gray-100 hover:bg-gray-50 transition ${!anyBought ? 'bg-red-50/20' : ''}">
                <td class="px-3 py-2.5 sticky left-0 bg-white">
                    <div class="font-bold text-xs text-gray-800">${s.name}</div>
                    <div class="text-[10px] text-gray-400 font-mono">${s.custCode}</div>
                </td>
                ${rowCells}
                <td class="px-3 py-2.5 text-center text-sm font-black text-emerald-600">฿${Math.round(s.totalVol).toLocaleString()}</td>
            </tr>`;
        }).join('');

        body.innerHTML = `
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
                ${summaryHtml}
            </div>
            <div class="overflow-x-auto rounded-xl border border-gray-100">
                <table class="w-full text-sm">
                    <thead>${thead}</thead>
                    <tbody>${tbody}</tbody>
                </table>
            </div>`;
    },

    _coverageColor: (pct) => {
        if (pct >= 80) return 'text-emerald-600';
        if (pct >= 50) return 'text-amber-500';
        return 'text-red-500';
    },

    _miniBar: (pct, target = null) => {
        const color = pct >= 80 ? '#10b981' : pct >= 50 ? '#f59e0b' : '#ef4444';
        const tgtMarker = target !== null
            ? `<div style="position:absolute;left:${Math.min(target,100)}%;top:-2px;width:2px;height:8px;background:#6366f1;border-radius:1px;" title="target ${target}%"></div>`
            : '';
        return `<div style="position:relative;width:64px;height:4px;background:#e5e7eb;border-radius:99px;overflow:visible;">
            <div style="width:${Math.min(pct,100)}%;height:4px;background:${color};border-radius:99px;"></div>
            ${tgtMarker}
        </div>`;
    },

    // ─── Export ────────────────────────────────────────────────────────────
    _exportResult: () => {
        if (!SkuDist._result || !SkuDist._activeCampaign) return UI.showErrorToast('ยังไม่มีผลคำนวณ');
        const campaign = SkuDist._activeCampaign;
        const groups   = campaign.groups || [];

        // 📋 โหมด "ระบุร้านเอง" — export ตารางรายร้าน
        if (SkuDist._result.__custom) {
            const stores = Object.entries(SkuDist._result.stores || {})
                .map(([custCode, s]) => ({ custCode, ...s }))
                .sort((a, b) => b.totalVol - a.totalVol);
            const rows = stores.map(s => {
                const row = { 'รหัสร้าน': s.custCode, 'ชื่อร้าน': s.name };
                groups.forEach(g => {
                    const gd = s.groups[g.id] || {};
                    row[`${g.name} — ซื้อหรือยัง`]   = gd.bought ? 'ซื้อแล้ว' : 'ยังไม่ซื้อ';
                    row[`${g.name} — ยอดขาย (Net)`]  = Math.round(gd.vol || 0);
                    row[`${g.name} — จำนวนบิล`]      = gd.invCount || 0;
                });
                row['ยอดขายรวมทุกกลุ่ม (Net)'] = Math.round(s.totalVol);
                return row;
            });
            const ws = XLSX.utils.json_to_sheet(rows);
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'ยอดขายรายร้าน');
            const now = new Date();
            XLSX.writeFile(wb, `Promo_${campaign.name.replace(/\s+/g,'_')}_${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}${String(now.getDate()).padStart(2,'0')}.xlsx`);
            UI.showSaveToast('📥 Export เรียบร้อยครับ');
            return;
        }

        const routes   = Object.keys(SkuDist._result).sort((a,b) => a.localeCompare(b,'th',{numeric:true}));

        const rows = [];
        routes.forEach(route => {
            const rd = SkuDist._result[route];
            const row = { 'สาย': route, 'ร้านทั้งหมด': rd.totalStores };
            groups.forEach(g => {
                const gd  = rd.groups?.[g.id] || {};
                const tgt = gd.routeTarget ?? rd.routeTarget ?? 80;
                const vs  = (gd.storeCoveragePct || 0) - tgt;
                row[`${g.name} — store coverage (%)`]       = gd.storeCoveragePct  || 0;
                row[`${g.name} — target (%)`]               = tgt;
                row[`${g.name} — vs target (%)`]            = Math.round(vs * 10) / 10;
                const P = gd.P || CampaignRule.progress(campaign, route, gd.storeCoverageCount || 0, rd.totalStores);
                row[`${g.name} — เป้า (ร้าน)`]              = P.tgtCount;
                row[`${g.name} — % ของเป้า`]                = P.mode === 'count' ? P.pct : '';
                row[`${g.name} — ร้านที่กระจาย (ร้าน)`]     = gd.storeCoverageCount || 0;
                row[`${g.name} — ร้านที่ยังไม่กระจาย`]       = (gd.storesNotBought || []).join(', ');
                row[`${g.name} — SKU coverage (%)`]         = gd.skuCoveragePct    || 0;
                row[`${g.name} — SKU ที่ขาย`]               = gd.skusSoldCount     || 0;
                row[`${g.name} — SKU เป้าหมาย`]             = gd.targetSkuCount    || 0;
                row[`${g.name} — ยอดขาย (Net)`]             = Math.round(gd.vol    || 0);
            });
            rows.push(row);
        });

        const ws = XLSX.utils.json_to_sheet(rows);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'SKU Distribution');
        const now = new Date();
        XLSX.writeFile(wb, `SKUDist_${campaign.name.replace(/\s+/g,'_')}_${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}${String(now.getDate()).padStart(2,'0')}.xlsx`);
        UI.showSaveToast('📥 Export เรียบร้อยครับ');
    },
};
