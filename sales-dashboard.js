// ==========================================
// 📊 SalesDashboard — ยอดขายสำหรับ Sales
// โหลดข้อมูลจาก Firestore collection:
//   sellout/{YYYY_MM}/chunks/  ← กรองเฉพาะ sCode = username
//   targets/{YYYY_MM}          ← target ของสายตัวเอง
// ==========================================

const SalesDashboard = {

    _mode: 'net',      // 'gross' | 'net'
    _ym: '',             // 'YYYY_MM' ที่เลือกอยู่
    _rows: [],           // rows ของ sales คนนี้
    _target: 0,          // target เดือนนี้
    _username: '',       // Salesman Code (uppercase)
    _myRoute: '',        // route ของ sales เช่น "402V01"

    _campaigns: [],      // active campaigns ของศูนย์นี้
    _rowCache: {},       // { 'YYYY_MM': rows[] } cache ไม่ต้องโหลดซ้ำ
    _ready: false,

    // ✅ FIX (2026-07-11): กัน race condition — ตอนโหลดหน้าแรก มีหลายจุด
    // (App._loadCampaignIcons, StoreHistory, SupervisorDashboard) เรียก _loadChunks()
    // พร้อมกับ _loadMonthList() ที่กำลังตั้งค่า _ymKeyMap อยู่ ถ้า _loadChunks ถูกเรียก
    // ก่อน _ymKeyMap พร้อม จะ query ผิด path (ไม่มี centerId prefix) ได้ 0 แถว
    // แล้ว "แคช 0 แถว" นั้นไว้ตลอด session ทำให้ข้อมูลไม่ขึ้นแม้ข้อมูลจริงมีอยู่ครบ
    _ymKeyMapLoaded: false,
    _waitForYmKeyMap: async () => {
        if (SalesDashboard._ymKeyMapLoaded) return;
        for (let i = 0; i < 50; i++) {           // รอสูงสุด 5 วิ (poll ทุก 100ms)
            if (SalesDashboard._ymKeyMapLoaded) return;
            await new Promise(r => setTimeout(r, 100));
        }
        console.warn('[SalesDashboard] _ymKeyMap ยังไม่พร้อมหลังรอ 5 วิ — ใช้ ym ตรงๆ แทน (อาจ query ผิด path)');
    },

    // ✅ FIX (2026-07-11 v2): บังคับอ่านจากเซิร์ฟเวอร์เสมอสำหรับข้อมูลยอดขาย (สำคัญ/ต้องถูกต้อง)
    // แทนที่จะปล่อยให้ Firestore SDK เลือก cache หรือเซิร์ฟเวอร์เอง — พฤติกรรม cache/persistence
    // ต่างกันไปตามอุปกรณ์/เบราว์เซอร์ (โดยเฉพาะมือถือ) ทำให้บางเครื่องได้ข้อมูลค้าง/ว่างเปล่า
    // ทั้งที่เซิร์ฟเวอร์มีข้อมูลจริงครบ — ถ้าเครื่องออฟไลน์จริง (throw 'unavailable') ค่อย fallback
    // ไปใช้ cache เดิม (.get() เฉยๆ) กันแอปพังตอนไม่มีเน็ตจริงๆ
    _getFresh: async (ref) => {
        try {
            return await ref.get({ source: 'server' });
        } catch (e) {
            if (e.code === 'unavailable') {
                console.warn('[SalesDashboard] ออฟไลน์จริง — ใช้ cache แทน');
                return await ref.get();
            }
            throw e;
        }
    },

    EXCLUDED_BRANDS: new Set(['อื่นๆ', 'กระเช้าของขวัญ']),

    _calcOutletMetrics: (rows) => {
        const filtered = rows.filter(r => !SalesDashboard.EXCLUDED_BRANDS.has(r.brandDesc));
        const byOutlet = {}, byOutletV = {}, byOutletC = {};
        filtered.forEach(r => {
            const key = String(r.custCode || '').trim() || String(r.custName || '').trim();
            if (!key) return;
            const sku   = String(r.prodCode || '').trim();
            const amt   = SalesDashboard._amt(r);
            const sCode = String(r.sCode || '').toUpperCase();
            const rType = /C\d/.test(sCode) ? 'C' : /V\d/.test(sCode) ? 'V' : null;
            [
                [byOutlet, true],
                [byOutletV, rType === 'V'],
                [byOutletC, rType === 'C'],
            ].forEach(([map, use]) => {
                if (!use) return;
                if (!map[key]) map[key] = { skus: new Set(), vol: 0 };
                if (sku) map[key].skus.add(sku);
                map[key].vol += amt;
            });
        });
        const calc = (map) => {
            const list = Object.values(map);
            const n = list.length;
            if (!n) return { outletCount: 0, avgSku: 0, avgVol: 0 };
            return {
                outletCount: n,
                avgSku: list.reduce((s, o) => s + o.skus.size, 0) / n,
                avgVol: list.reduce((s, o) => s + o.vol, 0) / n,
            };
        };
        return { ...calc(byOutlet), v: calc(byOutletV), c: calc(byOutletC) };
    },

    _fmtSku: (n) => (n || 0).toLocaleString('th-TH', { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    _fmtVol: (n) => Math.round(n || 0).toLocaleString('th-TH'),

    // ─── Init: เรียกหลัง App.start() โหลดเสร็จ ──────────────────────────
    init: () => {
        const session = Auth.getSession();
        if (!session || session.role !== 'sales') return;
        SalesDashboard._username = session.username.toUpperCase();

        // ✅ UX-FIX-1: แสดงชื่อจริง + รหัสสาย แทน username อย่างเดียว
        const lbl = document.getElementById('db-route-label');
        if (lbl) {
            const _name = session.displayName || session.username;
            const _code = session.username.toUpperCase();
            lbl.dataset.base = _name !== _code ? `${_name} · ${_code}` : _code;
            lbl.textContent = lbl.dataset.base;
        }

        // ดึง route จาก session หรือ State
        const myRoute = Auth.getSession()?.username?.toUpperCase() || '';
        SalesDashboard._myRoute = myRoute;

        SalesDashboard._ready = true;
        SalesDashboard._initOfflineListener();
        SalesDashboard._ensureKpiCards();
        // ✅ โหลดพร้อมกัน ไม่รอกัน
        Promise.all([
            SalesDashboard._loadMonthList(),
            SalesDashboard._waitAndLoadCampaigns(),
        ]).catch(() => {});
        // ร้านกระจายแบบนับขวด (bottle-dist.js) — รอ _ymKeyMap เองแล้วใช้ cache _loadChunks ร่วมกัน
        if (typeof BottleDist !== 'undefined') BottleDist.mountSales();
    },

    _ensureKpiCards: () => {
        if (document.getElementById('db-kpi-avgsku')) return;
        const invCard = document.getElementById('db-kpi-inv')?.closest('.db-card');
        if (!invCard || !invCard.parentElement) return;
        const parent = invCard.parentElement;
        const mk = (border, label, id, sub, color) => {
            const el = document.createElement('div');
            el.className = 'db-card';
            el.style.borderLeft = '4px solid ' + border;
            el.innerHTML =
                '<div style="font-size:10px;font-weight:700;color:#6b7280;margin-bottom:4px;">' + label + '</div>' +
                '<div class="db-kpi-num" id="' + id + '" style="color:' + color + ';">—</div>' +
                '<div style="font-size:10px;color:#9ca3af;margin-top:2px;">' + sub + '</div>';
            return el;
        };
        const u = SalesDashboard._username;
        const isV = /V\d/i.test(u);
        const isC = /C\d/i.test(u);
        // SKU avg — always show
        parent.insertBefore(mk('#0ea5e9', '📦 SKU เฉลี่ย/ร้าน', 'db-kpi-avgsku', 'SKU รวมเฉลี่ยต่อร้าน', '#0284c7'), invCard);
        // V card only for V routes
        if (isV || (!isV && !isC)) {
            parent.insertBefore(mk('#ec4899', '🚐 ยอด/ร้าน', 'db-kpi-avgvol-v', 'บาท เฉลี่ยต่อร้าน', '#db2777'), invCard);
        }
        // C card only for C routes
        if (isC || (!isV && !isC)) {
            parent.insertBefore(mk('#f97316', '🏪 ยอด/ร้าน', 'db-kpi-avgvol-c', 'บาท เฉลี่ยต่อร้าน', '#ea580c'), invCard);
        }
    },

    // ─── โหลดรายการเดือนที่มีข้อมูล ──────────────────────────────────────
    _loadMonthList: async () => {
        const sel = document.getElementById('db-month-sel');
        const container = sel?.closest('[id]') || document.getElementById('db-dashboard-wrap');
        SalesDashboard._showSkeleton(container);

        // ✅ FIX: ลอง 2 รอบ รอบละ 10 วิ ถ้า timeout/error → แสดง retry banner
        let snap = null;
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                snap = await Promise.race([
                    SalesDashboard._getFresh(db.collection('sellout')),
                    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 10000))
                ]);
                break;
            } catch(e) {
                console.warn(`SalesDashboard._loadMonthList attempt ${attempt+1}:`, e.message);
                if (attempt === 0) await new Promise(r => setTimeout(r, 2000));
            }
        }

        if (!snap) {
            // แสดง retry banner แทนหน้าว่าง
            SalesDashboard._ymKeyMapLoaded = true; // ✅ FIX: ไม่ปล่อยให้ _loadChunks ค้างรอ 5 วิ
            SalesDashboard._showDataWarning('⚠️ โหลดข้อมูลไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้ว',
                () => SalesDashboard._loadMonthList());
            return;
        }

        try {
            const session  = Auth.getSession();
            const centerId = (State.centerId || session?.centerId || '').toUpperCase();

            // ✅ FIX: รองรับทั้ง "2026_06" และ "402_2026_06" (centerId prefix)
            const ymMap = {};
            snap.docs.forEach(d => {
                const id = d.id;
                if (centerId && id.startsWith(centerId + '_')) {
                    const ym = id.slice(centerId.length + 1);
                    if (/^20\d{2}_(0[1-9]|1[0-2])$/.test(ym)) ymMap[ym] = id;
                } else if (/^20\d{2}_(0[1-9]|1[0-2])$/.test(id)) {
                    if (!ymMap[id]) ymMap[id] = id;
                }
            });
            SalesDashboard._ymKeyMap = ymMap;
            SalesDashboard._ymKeyMapLoaded = true; // ✅ FIX: ปลด _loadChunks ที่รออยู่ให้ทำงานต่อด้วย key ที่ถูกต้อง
            const months = Object.keys(ymMap).sort().reverse();

            if (!sel) return;
            sel.innerHTML = '<option value="">-- เดือน --</option>' +
                months.map(ym => {
                    const [y, m] = ym.split('_');
                    const label = new Date(+y, +m - 1, 1)
                        .toLocaleDateString('th-TH', { year: 'numeric', month: 'short' });
                    return `<option value="${ym}">${label}</option>`;
                }).join('');

            if (months.length > 0) {
                await new Promise(r => requestAnimationFrame(r));
                sel.value = months[0];
                if (sel.value !== months[0]) sel.selectedIndex = 1;
                await SalesDashboard.onMonthChange(months[0]);
                months.slice(1).forEach((ym, i) => {
                    setTimeout(() => {
                        SalesDashboard._loadData(ym).catch(() => {});
                        SalesDashboard._loadTarget(ym).catch(() => {});
                    }, (i + 1) * 2000);
                });
            } else {
                SalesDashboard._showEmpty();
            }
        } catch (e) {
            console.warn('SalesDashboard._loadMonthList:', e);
            SalesDashboard._ymKeyMapLoaded = true; // ✅ FIX: กันค้างรอถ้า error กลางทาง
            SalesDashboard._showEmpty();
        }
    },

    // ✅ NEW: skeleton loading cards
    _showSkeleton: (container) => {
        if (!container) return;
        const skeletonStyle = 'background:linear-gradient(90deg,#f0f0f0 25%,#e0e0e0 50%,#f0f0f0 75%);background-size:200% 100%;animation:_sk 1.2s infinite;border-radius:8px;';
        if (!document.getElementById('_sk-style')) {
            const s = document.createElement('style');
            s.id = '_sk-style';
            s.textContent = '@keyframes _sk{0%{background-position:200% 0}100%{background-position:-200% 0}}';
            document.head.appendChild(s);
        }
        const wrap = document.getElementById('db-kpi-wrap') || document.getElementById('dashboard-tab');
        if (!wrap || wrap.dataset.skeletonDone) return;
        wrap.dataset.skeletonDone = '1';
        // เพิ่ม skeleton bars ชั่วคราวถ้ายังไม่มีข้อมูล
        const kpiIds = ['db-kpi-net','db-kpi-target','db-kpi-inv','db-kpi-avgsku'];
        kpiIds.forEach(id => {
            const el = document.getElementById(id);
            if (el && el.textContent === '—') {
                el.innerHTML = `<span style="${skeletonStyle}display:inline-block;width:70px;height:18px;"></span>`;
            }
        });
    },

    // ─── เปลี่ยนเดือน ─────────────────────────────────────────────────────
    onMonthChange: async (ym) => {
        if (!ym) return;
        SalesDashboard._viewMode = 'month';
        SalesDashboard._updateViewToggleUI();
        const sel = document.getElementById('db-month-sel');
        if (sel) sel.disabled = false;

        SalesDashboard._ym = ym;
        SalesDashboard._rows = [];
        SalesDashboard._target = 0;

        // ✅ FIX: แสดง skeleton ระหว่างโหลด ไม่ให้ user เห็นหน้าว่างเปล่า
        SalesDashboard._showSkeleton(document.getElementById('db-dashboard-wrap'));

        await Promise.all([
            SalesDashboard._loadData(ym),
            SalesDashboard._loadTarget(ym)
        ]);
        SalesDashboard._render();
        // ✅ FIX: ลบบรรทัดนี้ออก — _loadData เขียน _rowCache แล้ว การเขียนซ้ำที่นี่
        // จะ overwrite ด้วยค่าที่อาจผิด (ถ้า _rows ถูกแก้โดย concurrent call อื่น)
    },

    // ✅ FEATURE (2026-07-12): Toggle รายเดือน / รวมทุกเดือน — ในการ์ด KPI เดิม
    // ไม่ต้องสร้างหน้าใหม่ เพราะ _render() ทำงานล้วนจาก _rows/_target อยู่แล้ว
    // แค่เปลี่ยนวิธีเติมค่า 2 ตัวนี้ก่อนเรียก _render() ก็พอ
    _viewMode: 'month', // 'month' | 'all'

    setViewMode: async (mode) => {
        if (mode === SalesDashboard._viewMode) return;
        SalesDashboard._viewMode = mode;
        SalesDashboard._updateViewToggleUI();
        const sel = document.getElementById('db-month-sel');

        if (mode === 'all') {
            if (sel) sel.disabled = true;
            await SalesDashboard._loadAllMonths();
        } else {
            if (sel) sel.disabled = false;
            const ym = (SalesDashboard._ym && SalesDashboard._ym !== '__all__')
                ? SalesDashboard._ym
                : Object.keys(SalesDashboard._ymKeyMap || {}).sort().reverse()[0];
            if (ym) await SalesDashboard.onMonthChange(ym);
        }
    },

    _updateViewToggleUI: () => {
        document.querySelectorAll('#db-view-toggle .db-view-btn').forEach(b => {
            const active = b.dataset.mode === SalesDashboard._viewMode;
            b.style.background = active ? '#4f46e5' : 'transparent';
            b.style.color      = active ? '#fff' : '#6b7280';
        });
    },

    _loadAllMonths: async () => {
        SalesDashboard._ym = '__all__';
        SalesDashboard._showSkeleton(document.getElementById('db-dashboard-wrap'));
        await SalesDashboard._waitForYmKeyMap();

        const months = Object.keys(SalesDashboard._ymKeyMap || {}).sort().reverse();
        const lbl = document.getElementById('db-route-label');
        if (lbl) lbl.dataset.suffix = months.length ? ` · รวม ${months.length} เดือน` : '';
        if (lbl && lbl.dataset.base) lbl.textContent = lbl.dataset.base + (lbl.dataset.suffix || '');

        if (!months.length) {
            SalesDashboard._rows = [];
            SalesDashboard._target = 0;
            SalesDashboard._render();
            return;
        }

        const u = SalesDashboard._username;
        try {
            // ยอดขาย: รวมทุกเดือนที่มี (กรองเฉพาะ sCode ของตัวเอง เหมือนโหมดรายเดือน)
            const perMonthRows = await Promise.all(months.map(async (ym) => {
                const allRows = await SalesDashboard._loadChunks(ym);
                return u ? allRows.filter(r => String(r.sCode || '').toUpperCase() === u) : [];
            }));
            SalesDashboard._rows = perMonthRows.flat();

            // Target: รวม target ของทุกเดือนที่ตั้งไว้ (เดือนไหนไม่มี target ก็บวก 0)
            // ✅ FIX (2026-07-13): เดิม targets/{ym} ไม่มี centerId prefix เลย เป็นเอกสารเดียว
            // ใช้ร่วมกันทุกศูนย์ ศูนย์ไหน save ทีหลังจะทับของศูนย์อื่นทิ้งหมด แก้ให้ใช้ centerId
            // prefix เดียวกับที่ Admin เขียนไว้ (dashboard.js) พร้อม fallback อ่านของเก่า
            const cid = (State.centerId || Auth.getSession()?.centerId || '').toUpperCase();
            const targetDocs = await Promise.all(
                months.map(async (ym) => {
                    const key = cid ? `${cid}_${ym}` : ym;
                    let d = await db.collection('targets').doc(key).get().catch(() => null);
                    if ((!d || !d.exists) && cid) d = await db.collection('targets').doc(ym).get().catch(() => null);
                    return d;
                })
            );
            SalesDashboard._target = targetDocs.reduce((sum, doc) => {
                if (!doc || !doc.exists) return sum;
                const routes = doc.data().routes || {};
                return sum + (routes[u] || 0);
            }, 0);

            // ✅ ถ้ามีเดือนไหนโหลดพลาดจริง (ไม่ใช่แค่ไม่มีข้อมูล) ให้ _showEmpty รู้ด้วย
            SalesDashboard._chunkFetchFailed['__all__'] = months.some(ym => SalesDashboard._chunkFetchFailed[ym]);

            SalesDashboard._render();
        } catch (e) {
            console.warn('SalesDashboard._loadAllMonths:', e);
            SalesDashboard._chunkFetchFailed['__all__'] = true;
            SalesDashboard._rows = [];
            SalesDashboard._render();
        }
    },

    // ─── Shared chunk cache + in-flight dedup ────────────────────────────
    // ─── Shared chunk cache ─────────────────────────────────────────────
    // key = 'ym:all', value = rows[] ทั้งหมด
    // ใช้ร่วมกัน: SalesDashboard, SupervisorDashboard, StoreHistory
    _chunkCache: {},
    _chunkInflight: {},

    _loadChunks: async (ym) => {
        const cacheKey = `${ym}:all`;
        if (Object.prototype.hasOwnProperty.call(SalesDashboard._chunkCache, cacheKey))
            return SalesDashboard._chunkCache[cacheKey];
        if (SalesDashboard._chunkInflight[cacheKey])
            return SalesDashboard._chunkInflight[cacheKey];

        SalesDashboard._chunkInflight[cacheKey] = (async () => {
            try {
                // ✅ FIX: รอให้ _ymKeyMap พร้อมก่อนเสมอ กัน race condition ตอน initial load
                // (ป้องกัน query ผิด path แล้วแคชค่า 0 แถวติดไปตลอด session)
                await SalesDashboard._waitForYmKeyMap();

                // ✅ ลอง key จาก _ymKeyMap ก่อน (อาจเป็น 402_2026_06)
                const key  = SalesDashboard._ymKeyMap?.[ym] || ym;
                const snap = await SalesDashboard._getFresh(db.collection('sellout').doc(key).collection('chunks'));

                let rows = [];
                if (!snap.empty) {
                    snap.docs
                        .sort((a,b) => (a.data().index||0)-(b.data().index||0))
                        .forEach(doc => { if (Array.isArray(doc.data().rows)) rows = rows.concat(doc.data().rows); });
                }

                // ✅ ถ้า rows ว่าง และ key ต่างจาก ym → fallback ไป YYYY_MM format เก่า
                if (rows.length === 0 && key !== ym) {
                    const snap2 = await SalesDashboard._getFresh(db.collection('sellout').doc(ym).collection('chunks'));
                    if (!snap2.empty) {
                        let rows2 = [];
                        snap2.docs
                            .sort((a,b) => (a.data().index||0)-(b.data().index||0))
                            .forEach(doc => { if (Array.isArray(doc.data().rows)) rows2 = rows2.concat(doc.data().rows); });
                        if (rows2.length > 0) {
                            console.log(`[SalesDash] ${ym}: fallback YYYY_MM → ${rows2.length} rows`);
                            SalesDashboard._chunkCache[cacheKey] = rows2;
                            return rows2;
                        }
                    }
                }

                SalesDashboard._chunkCache[cacheKey] = rows;
                SalesDashboard._chunkFetchFailed[ym] = false; // ✅ สำเร็จ — ล้างสถานะ error เดือนนี้
                return rows;
            } catch (e) {
                console.warn('SalesDashboard._loadChunks:', ym, e.message);
                // ✅ FIX: แยก "โหลดไม่สำเร็จ" ออกจาก "โหลดสำเร็จแต่ไม่มีข้อมูล"
                // ไม่แคชผลลัพธ์ตอน error (ให้ลองใหม่ครั้งหน้าได้ แทนที่จะค้าง [] ตลอด session)
                SalesDashboard._chunkFetchFailed[ym] = true;
                return [];
            } finally {
                delete SalesDashboard._chunkInflight[cacheKey];
            }
        })();
        return SalesDashboard._chunkInflight[cacheKey];
    },

    // ✅ FIX: เก็บสถานะ "โหลดพลาด" แยกต่างหากจาก "ไม่มีข้อมูลจริง" ต่อเดือน
    // ให้ _showEmpty() เลือกข้อความที่ตรงสถานการณ์จริงแทนที่จะโชว์ "—" เหมือนกันหมด
    _chunkFetchFailed: {},

    // ✅ FIX (bug scan): เดิมนิยามเป็น (fail, total) แต่ที่เรียกจริง 2 จุดส่ง
    // (ข้อความ, callback) ทำให้ banner โชว์ข้อความเพี้ยน "...ไม่ครบ: [object]/() =>{}... chunks"
    // และปุ่มลองใหม่ไม่เคยทำงาน แก้ให้รับ (message, onRetry) ตรงกับที่เรียกจริง
    // และยังรองรับกรณีเรียกด้วยตัวเลข (fail, total) แบบเดิมด้วย เผื่อมีที่อื่นเรียก
    _showDataWarning: (arg1, arg2) => {
        let message, onRetry = null;
        if (typeof arg1 === 'number') {
            message = `⚠️ โหลดข้อมูลไม่ครบ: ${arg1}/${arg2} chunks`;
        } else {
            message = arg1 || '⚠️ โหลดข้อมูลไม่สำเร็จ';
            if (typeof arg2 === 'function') onRetry = arg2;
        }

        // กันซ้อนหลายอัน
        document.getElementById('_sd-data-warning')?.remove();

        const warn = document.createElement('div');
        warn.id = '_sd-data-warning';
        warn.style.cssText = 'position:fixed;top:0;left:0;right:0;background:#f59e0b;color:#fff;padding:8px 16px;font-size:12px;font-weight:700;z-index:99999;text-align:center;display:flex;align-items:center;justify-content:center;gap:12px;';

        const span = document.createElement('span');
        span.textContent = message;
        warn.appendChild(span);

        if (onRetry) {
            const btn = document.createElement('button');
            btn.textContent = '🔄 ลองใหม่';
            btn.style.cssText = 'background:#fff;color:#b45309;border:none;border-radius:6px;padding:3px 12px;font-size:11px;font-weight:800;cursor:pointer;font-family:inherit;';
            btn.onclick = () => { warn.remove(); onRetry(); };
            warn.appendChild(btn);
        }

        document.body.appendChild(warn);
        // ถ้ามีปุ่มลองใหม่ ไม่ต้อง auto-hide (ให้ user กดเอง) ถ้าเป็นแค่แจ้งเตือน ให้หายเองใน 5 วิ
        if (!onRetry) setTimeout(() => warn.remove(), 5000);
    },

    // ─── Online/Offline listener ─────────────────────────────────────────
    _initOfflineListener: () => {
        window.addEventListener('online', () => {
            const banner = document.getElementById('_dash-offline-banner');
            if (banner) banner.remove();
            if (SalesDashboard._ym) SalesDashboard.onMonthChange(SalesDashboard._ym).catch(() => {});
        });
        window.addEventListener('offline', () => {
            if (document.getElementById('_dash-offline-banner')) return;
            const el = document.createElement('div');
            el.id = '_dash-offline-banner';
            el.style.cssText = 'position:fixed;top:0;left:0;right:0;background:#ef4444;color:#fff;padding:8px 16px;font-size:12px;font-weight:700;z-index:99999;text-align:center;';
            el.textContent = '📡 ไม่มีอินเทอร์เน็ต — ข้อมูลอาจไม่ใช่ล่าสุด';
            document.body.appendChild(el);
        });
    },

        _loadData: async (ym) => {
        try {
            if (Object.prototype.hasOwnProperty.call(SalesDashboard._rowCache, ym) &&
                SalesDashboard._rowCache[ym]?._ok) {
                SalesDashboard._rows = SalesDashboard._rowCache[ym].rows;
                return;
            }
            const u = SalesDashboard._username;
            const allRows = await SalesDashboard._loadChunks(ym);
            const filtered = u ? allRows.filter(r => String(r.sCode || '').toUpperCase() === u) : [];
            SalesDashboard._rows = filtered;
            if (allRows.length > 0 || Object.prototype.hasOwnProperty.call(SalesDashboard._chunkCache, `${ym}:all`)) {
                SalesDashboard._rowCache[ym] = { rows: filtered, _ok: true };
            }
        } catch (e) {
            console.warn('SalesDashboard._loadData:', e);
        }
    },

    // ─── โหลด Target ──────────────────────────────────────────────────────
    _loadTarget: async (ym) => {
        try {
            // ✅ FIX: centerId prefix เดียวกับที่ Admin เขียน กันข้อมูลชนกันข้ามศูนย์
            const cid = (State.centerId || Auth.getSession()?.centerId || '').toUpperCase();
            const key = cid ? `${cid}_${ym}` : ym;
            let doc = await db.collection('targets').doc(key).get();
            if (!doc.exists && cid) doc = await db.collection('targets').doc(ym).get();
            if (!doc.exists) { SalesDashboard._target = 0; return; }
            const routes = doc.data().routes || {};
            SalesDashboard._target = routes[SalesDashboard._username] || 0;
        } catch (e) {
            SalesDashboard._target = 0;
        }
    },

    // ✅ FIX (2026-09-14): ตัด setMode stub ออก — ไม่มีปุ่มไหนเรียกเลย (ต่างจาก SupervisorDashboard
    // ที่มี setAmtMode ใช้งานจริง) ล็อคเป็น net เสมออยู่แล้วโดยไม่ต้องมี toggle เปล่าๆ

    _amt: (r) => SalesDashboard._mode === 'gross' ? (r.gross || 0) : (r.net || 0),

    // ─── สรุปยอดขายเดือนเดียวของ "ชุดร้านค้าวันนี้" (สายวิ่งของวันนั้นๆ) ────────
    // routeCode: รหัสสาย (username), ym: 'YYYY_MM'
    // dayStoreIds: Set ของรหัสร้าน (custCode) เฉพาะร้านที่วิ่งในวันนั้น — ตัวส่วนของ ASO
    // คืนค่า null ถ้าเดือนนั้นไม่มียอดขายของชุดร้านนี้เลย (ให้ผู้เรียกซ่อนการ์ดทิ้งได้)
    calcRouteMonthSummary: async (routeCode, ym, dayStoreIds) => {
        const u = String(routeCode || '').toUpperCase();
        const totalStores = dayStoreIds ? dayStoreIds.size : 0;
        if (!u || !totalStores) return null;
        await SalesDashboard._waitForYmKeyMap();
        const allRows = await SalesDashboard._loadChunks(ym);
        const rows = allRows.filter(r => String(r.sCode || '').toUpperCase() === u
            && dayStoreIds.has(String(r.custCode || '').trim())
            && !SalesDashboard.EXCLUDED_BRANDS.has(r.brandDesc));
        if (!rows.length) return null;

        const byOutlet = {};
        rows.forEach(r => {
            const cust = String(r.custCode || '').trim();
            if (!cust) return;
            if (!byOutlet[cust]) byOutlet[cust] = { skus: new Set(), vol: 0 };
            byOutlet[cust].vol += SalesDashboard._amt(r);
            if (r.prodCode) byOutlet[cust].skus.add(String(r.prodCode).trim());
        });
        const outlets = Object.values(byOutlet).filter(o => o.vol > 0);
        const aso     = outlets.length;
        if (aso === 0) return null;

        const vol = outlets.reduce((s, o) => s + o.vol, 0);
        const vpo = Math.round(vol / aso);
        const sku = (outlets.reduce((s, o) => s + o.skus.size, 0) / aso).toFixed(1);
        const asoPct = Math.round((aso / totalStores) * 100);

        return { vol, vpo, aso, totalStores, asoPct, sku };
    },

    // ─── Render ───────────────────────────────────────────────────────────
    _render: () => {
        const rows = SalesDashboard._rows;
        const empty = document.getElementById('db-empty');

        if (!rows.length) {
            SalesDashboard._showEmpty();
            return;
        }
        if (empty) empty.style.display = 'none';

        // แยก Invoiced vs Credit Note
        const invoicedRows = rows.filter(r => r.invStatus === 'Invoiced');
        const cnRows       = rows.filter(r => r.invStatus === 'Credit Note');

        const mainRows    = invoicedRows.filter(r => !SalesDashboard.EXCLUDED_BRANDS.has(r.brandDesc));

        const total    = mainRows.reduce((s, r) => s + SalesDashboard._amt(r), 0);
        const outletM  = SalesDashboard._calcOutletMetrics(invoicedRows);
        const invCount = new Set(mainRows.map(r => r.invNum)).size;
        const target   = SalesDashboard._target;
        const pct      = target > 0 ? (total / target * 100) : null;

        // ─ Credit breakdown (สำหรับ C-route) ─
        const isCredit = /C\d/i.test(SalesDashboard._myRoute);
        if (isCredit) {
            // ใช้ deliveryStatus แยก Confirm vs Pending
            const cConfirm  = invoicedRows.filter(r => String(r.deliveryStatus||'').toLowerCase() === 'confirm');
            const cPending  = invoicedRows.filter(r => String(r.deliveryStatus||'').toLowerCase() === 'pending');
            const cCN       = cnRows;
            const totalConfirm = cConfirm.reduce((s,r) => s + r.net, 0);
            const totalSO      = invoicedRows.reduce((s,r) => s + r.soNet, 0);
            const totalCN      = cCN.reduce((s,r) => s + r.net, 0);
            const pendBills    = new Set(cPending.map(r => r.invNum || r.soNum).filter(Boolean)).size;
            const confBills    = new Set(cConfirm.map(r => r.invNum).filter(Boolean)).size;
            const pendRows     = cPending; // ส่งให้ modal ดูรายละเอียด

            SalesDashboard._renderCreditSection({
                totalConfirm, totalSO, totalCN, pendBills, confBills, pendRows
            });
        }

        // ─ KPI Cards ─
        SalesDashboard._setText('db-kpi-total', SalesDashboard._fmt(total));
        SalesDashboard._setText('db-kpi-total-sub', 'ยอดขาย');
        SalesDashboard._setText('db-kpi-shops', outletM.outletCount.toLocaleString());
        SalesDashboard._setText('db-kpi-avgsku', SalesDashboard._fmtSku(outletM.avgSku));
        SalesDashboard._setText('db-kpi-avgvol-v', outletM.v.outletCount > 0 ? Math.round(outletM.v.avgVol).toLocaleString('th-TH') : '—');
        SalesDashboard._setText('db-kpi-avgvol-c', outletM.c.outletCount > 0 ? Math.round(outletM.c.avgVol).toLocaleString('th-TH') : '—');
        SalesDashboard._setText('db-kpi-inv', invCount.toLocaleString());

        if (pct !== null) {
            const cls = pct >= 100 ? 'pct-good' : pct >= 80 ? 'pct-ok' : 'pct-bad';
            const el = document.getElementById('db-kpi-pct');
            if (el) { el.textContent = pct.toFixed(1) + '%'; el.className = 'db-kpi-num ' + cls; }
        } else {
            SalesDashboard._setText('db-kpi-pct', 'ไม่มี Target');
            const el = document.getElementById('db-kpi-pct');
            if (el) el.style.fontSize = '13px';
        }

        // ─ Target Progress Bar ─
        const barEl = document.getElementById('db-target-bar');
        const pctLbl = document.getElementById('db-target-pct-label');
        if (barEl) {
            const w = pct !== null ? Math.min(pct, 100) : 0;
            barEl.style.width = w + '%';
            barEl.style.background = pct === null ? '#e5e7eb' : pct >= 100 ? '#059669' : pct >= 80 ? '#d97706' : '#dc2626';
        }
        if (pctLbl) {
            pctLbl.textContent = pct !== null ? pct.toFixed(1) + '%' : '—';
            pctLbl.className = pct === null ? '' : pct >= 100 ? 'pct-good' : pct >= 80 ? 'pct-ok' : 'pct-bad';
        }
        SalesDashboard._setText('db-target-sold', 'ยอดขาย: ' + SalesDashboard._fmt(total));
        SalesDashboard._setText('db-target-goal', target > 0 ? 'Target: ' + SalesDashboard._fmt(target) : 'Target: ยังไม่ตั้ง');

        // ─ Category หลัก ─
        SalesDashboard._renderBars('db-cat-body', mainRows, '#2563eb');



    },

    // ─── Credit Section (เฉพาะ C-route) ────────────────────────────────────
    _renderCreditSection: ({ totalConfirm, totalSO, totalCN, pendBills, confBills, pendRows = [] }) => {
        let el = document.getElementById('db-credit-section');
        if (!el) {
            const ref = document.getElementById('db-cat-body')?.closest('.db-card');
            if (!ref) return;
            el = document.createElement('div');
            el.id = 'db-credit-section';
            el.className = 'db-card';
            el.style.borderLeft = '4px solid #7c3aed';
            ref.parentElement.insertBefore(el, ref);
        }
        const totalPending = pendRows.reduce((s,r) => s + (r.net||0), 0);
        el.innerHTML = `
            <div style="font-size:10px;font-weight:700;color:#7c3aed;margin-bottom:8px;">💳 Credit — รายละเอียด</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">
                <div style="background:#f5f3ff;border-radius:10px;padding:10px;border:1px solid #ddd6fe;">
                    <div style="font-size:9px;font-weight:700;color:#7c3aed;margin-bottom:2px;">✅ ยอด Confirm</div>
                    <div style="font-size:18px;font-weight:900;color:#5b21b6;">${SalesDashboard._fmt(totalConfirm)}</div>
                    <div style="font-size:10px;color:#9ca3af;margin-top:2px;">${confBills} บิล</div>
                </div>
                <div style="background:#fffbeb;border-radius:10px;padding:10px;border:1px solid #fde68a;cursor:pointer;"
                     onclick="SalesDashboard._showPendingModal()">
                    <div style="font-size:9px;font-weight:700;color:#b45309;margin-bottom:2px;">⏳ รอ Confirm</div>
                    <div style="font-size:18px;font-weight:900;color:#92400e;">${SalesDashboard._fmt(totalPending)}</div>
                    <div style="font-size:10px;color:#9ca3af;margin-top:2px;">${pendBills} บิล · <span style="color:#6366f1;font-weight:800;">ดูรายการ →</span></div>
                </div>
            </div>
            <div style="background:#f8fafc;border-radius:10px;padding:8px 10px;border:1px solid #e5e7eb;display:flex;justify-content:space-between;align-items:center;${totalCN !== 0 ? ';margin-bottom:8px' : ''};">
                <div style="font-size:9px;font-weight:700;color:#374151;">📋 ยอดเปิดบิล (SO)</div>
                <div style="font-size:14px;font-weight:900;color:#374151;">${SalesDashboard._fmt(totalSO)}</div>
            </div>
            ${totalCN !== 0 ? `
            <div style="background:#fef2f2;border-radius:10px;padding:8px 10px;border:1px solid #fecaca;display:flex;justify-content:space-between;align-items:center;">
                <div style="font-size:9px;font-weight:700;color:#dc2626;">📝 Credit Note (CN)</div>
                <div style="font-size:16px;font-weight:900;color:#dc2626;">${SalesDashboard._fmt(totalCN)}</div>
            </div>` : ''}`;
        SalesDashboard._pendingRows = pendRows;
    },

    _pendingRows: [],

    _showPendingModal: () => {
        const rows = SalesDashboard._pendingRows || [];
        const byInv = {};
        rows.forEach(r => {
            const inv = r.invNum || r.soNum || '—';
            if (!byInv[inv]) byInv[inv] = { custName: r.custName, net: 0, items: 0, kpiDate: r.kpiDate };
            byInv[inv].net += r.net || 0;
            byInv[inv].items++;
        });
        const sorted = Object.entries(byInv).sort((a,b) => b[1].net - a[1].net);
        const totalPend = sorted.reduce((s,[,d]) => s + d.net, 0);
        let modal = document.getElementById('sales-pending-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'sales-pending-modal';
            modal.style.cssText = 'display:none;position:fixed;inset:0;background:rgba(0,0,0,0.6);backdrop-filter:blur(4px);z-index:9999;align-items:center;justify-content:center;padding:16px;';
            document.body.appendChild(modal);
        }
        modal.innerHTML = `
        <div style="background:#fff;border-radius:24px;width:100%;max-width:480px;max-height:88dvh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 80px rgba(0,0,0,0.3);">
            <div style="padding:16px 18px;border-bottom:1px solid #f1f5f9;display:flex;justify-content:space-between;align-items:center;flex-shrink:0;">
                <div>
                    <div style="font-size:14px;font-weight:900;color:#111827;">⏳ Invoice รอ Confirm</div>
                    <div style="font-size:11px;color:#9ca3af;">${sorted.length} invoice · ${SalesDashboard._fmt(totalPend)}</div>
                </div>
                <button onclick="document.getElementById('sales-pending-modal').style.display='none'"
                    style="width:28px;height:28px;border-radius:50%;border:1px solid #e5e7eb;background:#fff;color:#9ca3af;font-size:13px;cursor:pointer;font-weight:700;">✕</button>
            </div>
            <div style="flex:1;overflow-y:auto;padding:10px 16px;">
                ${sorted.length === 0
                    ? '<div style="text-align:center;padding:20px;color:#9ca3af;font-size:12px;">ไม่มี invoice รอ Confirm</div>'
                    : sorted.map(([inv, d]) => `
                    <div style="background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:9px 12px;margin-bottom:7px;display:flex;justify-content:space-between;align-items:center;">
                        <div>
                            <div style="font-size:11px;font-weight:900;color:#111827;font-family:monospace;">${inv}</div>
                            <div style="font-size:10px;color:#6b7280;">${d.custName || '—'}</div>
                            ${d.kpiDate ? `<div style="font-size:10px;color:#9ca3af;">${d.kpiDate}</div>` : ''}
                        </div>
                        <div style="text-align:right;">
                            <div style="font-size:13px;font-weight:900;color:#b45309;">${SalesDashboard._fmt(d.net)}</div>
                            <div style="font-size:10px;color:#9ca3af;">${d.items} รายการ</div>
                        </div>
                    </div>`).join('')}
            </div>
        </div>`;
        modal.style.display = 'flex';
    },

    // ─── Render horizontal bars ──────────────────────────────────────────
    _renderBars: (elId, rows, color, keyFn) => {
        const el = document.getElementById(elId);
        if (!el) return;
        if (!rows.length) { el.innerHTML = '<div style="text-align:center;padding:12px;color:#9ca3af;font-size:12px;">ไม่มียอด</div>'; return; }

        // Group by category or custom key
        const getKey = keyFn || (r => r.brandDesc);
        const byKey = {};
        rows.forEach(r => { byKey[getKey(r)] = (byKey[getKey(r)] || 0) + SalesDashboard._amt(r); });
        const sorted = Object.entries(byKey).sort((a, b) => b[1] - a[1]);
        const total  = sorted.reduce((s, [, v]) => s + v, 0);
        const max    = sorted[0]?.[1] || 1;

        el.innerHTML = sorted.map(([key, amt]) => {
            const pct  = total > 0 ? (amt / total * 100).toFixed(1) : '0.0';
            const barW = Math.round((amt / max) * 100);
            return `
            <div class="db-row">
                <div style="flex:1;min-width:0;">
                    <div style="display:flex;justify-content:space-between;margin-bottom:3px;">
                        <span style="font-weight:700;font-size:12px;color:#374151;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:60%;">${key}</span>
                        <span style="font-size:11px;font-weight:800;color:#6b7280;">${pct}%</span>
                    </div>
                    <div class="db-bar-track">
                        <div class="db-bar-fill" style="width:${barW}%;background:${color};"></div>
                    </div>
                    <div style="font-size:11px;font-weight:800;color:#111827;margin-top:2px;">${SalesDashboard._fmt(amt)}</div>
                </div>
            </div>`;
        }).join('');
    },

    _showEmpty: () => {
        const empty = document.getElementById('db-empty');
        if (empty) empty.style.display = 'block';

        // ✅ FIX: แยกข้อความ "ยังไม่มีข้อมูล" กับ "โหลดไม่สำเร็จ" ไม่ให้ user งงว่าต้องรอ
        // หรือต้องกดลองใหม่ — เดิมทั้ง 2 กรณีโชว์ "—" เหมือนกันหมด แยกไม่ออก
        const failed = SalesDashboard._chunkFetchFailed[SalesDashboard._ym];
        const kpiVal = failed ? '⚠️' : '—';
        ['db-kpi-total','db-kpi-pct','db-kpi-shops','db-kpi-avgsku','db-kpi-avgvol-v','db-kpi-avgvol-c','db-kpi-inv'].forEach(id => SalesDashboard._setText(id, kpiVal));

        ['db-cat-body'].forEach(id => {
            const el = document.getElementById(id);
            if (!el) return;
            el.innerHTML = failed
                ? `<div style="text-align:center;padding:16px 12px;">
                    <div style="font-size:12px;color:#dc2626;font-weight:700;margin-bottom:8px;">⚠️ โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่</div>
                    <button onclick="SalesDashboard.onMonthChange(SalesDashboard._ym)"
                        style="background:#4f46e5;color:#fff;border:none;border-radius:8px;padding:6px 16px;font-size:12px;font-weight:700;cursor:pointer;">🔄 ลองใหม่</button>
                   </div>`
                : '<div style="text-align:center;padding:12px;color:#9ca3af;font-size:12px;">ยังไม่มีข้อมูลเดือนนี้</div>';
        });
        const bar = document.getElementById('db-target-bar');
        if (bar) bar.style.width = '0%';
    },

    _setText: (id, txt) => {
        const el = document.getElementById(id);
        if (el) el.textContent = txt;
    },

    _fmt: (n) => {
        if (!n || isNaN(n)) return '0';
        return Math.round(n).toLocaleString('th-TH');
    },

    // ─── โหลด Active Campaigns ────────────────────────────────────────────
    _waitAndLoadCampaigns: () => {
        // ✅ FIX: เพิ่ม maxTries กันวนซ้ำไม่หยุด + เช็ค role ก่อน (route_sup/asm ไม่มี allStores จน selectRoute)
        let tries = 0;
        const MAX_TRIES = 20; // 10 วินาที
        const check = () => {
            tries++;
            if (tries > MAX_TRIES) {
                console.warn('[SalesDashboard] _waitAndLoadCampaigns: timeout หลัง', MAX_TRIES, 'tries');
                return;
            }
            const stateReady = typeof State !== 'undefined' && State.isLoaded && State.myRoute;
            // route_supervisor/asm: allStores ว่างจน selectRoute → ใช้แค่ stateReady
            const isSup = typeof App !== 'undefined' && App.isSupervisor();
            const ok = isSup ? stateReady : (stateReady && State.allStores?.length > 0);
            if (ok) {
                SalesDashboard._loadCampaigns();
            } else {
                setTimeout(check, 500);
            }
        };
        setTimeout(check, 500);
    },

    _loadCampaigns: async () => {
        try {
            const centerDoc = window.CENTER_DOC || Auth.getSession()?.centerDoc || '';
            if (!centerDoc) return;
            const snap = await db.collection('skuDistribution')
                .where('centerId', '==', centerDoc)
                .get();
            SalesDashboard._campaigns = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            // render campaigns หลังโหลดเสร็จ (ไม่ขึ้นกับเดือนที่เลือก)
            await SalesDashboard._renderCampaigns();
        } catch (e) {
            console.warn('SalesDashboard._loadCampaigns:', e);
            SalesDashboard._campaigns = [];
        }
    },

    // ─── Render Campaign Coverage สำหรับสายตัวเอง ────────────────────────
    _renderCampaigns: async () => {
        const el = document.getElementById('db-campaign-section');
        if (!el) return;

        const route = SalesDashboard._myRoute;
        if (!route) { el.innerHTML = ''; return; }

        // กรองเฉพาะ campaign ที่ยังไม่หมดอายุ (endYM >= เดือนปัจจุบัน)
        const nowYM = (typeof DateUtil !== 'undefined')
            ? DateUtil.currentYM()
            : (() => { const d = new Date(); return `${d.getFullYear()}_${String(d.getMonth()+1).padStart(2,'0')}`; })();

        const active = SalesDashboard._campaigns.filter(c =>
            c.endYM >= nowYM && (c.groups || []).length > 0
        );
        if (!active.length) { el.innerHTML = ''; return; }

        // แสดง loading
        el.innerHTML = `<div class="db-card" style="flex-shrink:0;margin-bottom:12px;border-left:4px solid #ec4899;text-align:center;padding:16px;color:#9ca3af;font-size:12px;">⏳ กำลังโหลดข้อมูล campaign...</div>`;

        // โหลด prodOptions ถ้ายังไม่มี
        let prodOptions = [];
        if (typeof SkuDist !== 'undefined' && SkuDist._allProdOptions.length > 0) {
            prodOptions = SkuDist._allProdOptions;
        } else {
            try {
                // ✅ PERF: ใช้ _loadChunks → share cache กับ dashboard ไม่ fetch Firestore ซ้ำ
                const listSnap = await SalesDashboard._getFresh(db.collection('sellout'));
                const _cid2 = window.CENTER_ID || Auth.getSession()?.centerId || '';
                const _pfx2 = _cid2 ? `${_cid2}_` : '';
                const months = listSnap.docs
                    .map(d => d.id)
                    .filter(id => _pfx2 ? id.startsWith(_pfx2) : /^\d{4}_\d{2}$/.test(id))
                    .map(id => _pfx2 ? id.slice(_pfx2.length) : id)
                    .filter(ym => /^\d{4}_\d{2}$/.test(ym))
                    .sort().reverse();
                if (months.length) {
                    const firstMonthRows = await SalesDashboard._loadChunks(months[0]);
                    const seen = new Map();
                    firstMonthRows.forEach(r => {
                        const code = String(r.prodCode || '').trim();
                        const name = String(r.prodName || '').trim();
                        if (code && !seen.has(code)) seen.set(code, name);
                    });
                    prodOptions = [...seen.entries()].map(([code, name]) => ({ code, name }));
                }
            } catch(e) { /* ไม่กระทบ */ }
        }

        // ร้านในสายตัวเอง
        // Sales app ใช้ State.allStores (ไม่ใช่ State.db.routes)
        const myStores = (typeof State !== 'undefined' && State.allStores?.length > 0)
            ? (typeof State !== 'undefined' ? State.allStores.map(s => String(s.id)) : [])
            : [];
        const myStoreSet  = new Set(myStores);
        const totalStores = myStores.length;

        // helper: โหลด rows ของเดือนนั้น (ใช้ shared cache)
        // นับตาม Salesman Code ของสายตัวเอง — เหมือนหน้า Sup/ASM และไฟล์ Sellout
        // (เดิมกรองด้วยร้านในแผน ทำให้ตัวเลขไม่ตรงกับ Sup/ASM บางสาย)
        const myCode = String(route).toUpperCase();
        const loadMonthRows = async (ym) => {
            const allRows = await SalesDashboard._loadChunks(ym);
            return allRows.filter(r => String(r.sCode || '').toUpperCase() === myCode);
        };

        // render แต่ละ campaign — โหลด months parallel ด้วย Promise.all
        const cardsHtml = await Promise.all(active.map(async campaign => {
            const groups        = campaign.groups || [];
            const targetUnit    = campaign.targetUnit || 'pct';
            const defaultTarget = campaign.defaultTarget ?? 80;
            const rawTargets    = campaign.routeTargets || {};

            // target สำหรับสายนี้
            const rawTgt  = rawTargets[route] ?? null;
            const tgtPct  = rawTgt !== null
                ? (targetUnit === 'count'
                    ? (totalStores > 0 ? Math.round(rawTgt / totalStores * 100) : 0)
                    : rawTgt)
                : defaultTarget;
            // target ตั้งเป็นจำนวนร้าน → ใช้ตัวเลขนั้นตรง ๆ (แปลง % กลับไปมาจะเพี้ยน เช่น 400 → 402)
            const tgtCount = (rawTgt !== null && targetUnit === 'count')
                ? rawTgt
                : Math.round(tgtPct / 100 * totalStores);

            // โหลด rows ทุกเดือนใน campaign range — parallel
            let allRows = await CampaignRule.rangeRows(campaign, loadMonthRows);

            const groupBars = groups.map((g, gi) => {
                const kws = (g.keywords || []).map(k => k.toLowerCase());
                // ช่วงวันที่ + ขวดขั้นต่ำ (CampaignRule ใน bottle-dist.js)
                const matched = CampaignRule.filter(campaign, g, allRows);
                const bought      = new Set(matched.map(r => String(r.custCode)));
                const boughtCount = bought.size;
                const P           = CampaignRule.progress(campaign, route, boughtCount, totalStores);
                // เก็บไว้ให้หน้า "รายตลาด" (แตะการ์ด) — ร้านที่กระจายได้ / ร้านในแผน แยกตามตลาด
                const dKey = `${campaign.id || campaign.name}|${g.id || gi}`;
                // วันที่ซื้อ (KPI Date) ของแต่ละร้าน — โชว์ในหน้ารายตลาด เพราะเลข D เป็นของแผนเดือนที่เปิด
                // ซึ่งอาจไม่ใช่เลข D ตอนที่ร้านซื้อจริง (402V09: ตลาด D08 ธ.ค. = D11 พ.ย. ซื้อ 12 พ.ย.)
                const buyDates = {};
                matched.forEach(r => {
                    const iso = BottleDist.parseKpi(r.kpiDate);
                    if (iso) (buyDates[String(r.custCode)] = buyDates[String(r.custCode)] || new Set()).add(iso);
                });
                SalesDashboard._campDetail[dKey] = {
                    title: `${campaign.name} · ${g.name}`, period: CampaignRule.periodLabel(campaign), route, bought, buyDates,
                };

                // SKU coverage
                const targetSkus = new Set(prodOptions
                    .filter(p => kws.some(k =>
                        p.code.toLowerCase().includes(k) || p.name.toLowerCase().includes(k)))
                    .map(p => p.code));
                const soldSkus  = new Set(matched.map(r => r.prodCode).filter(Boolean));
                const skuPct    = targetSkus.size > 0
                    ? Math.round(soldSkus.size / targetSkus.size * 100)
                    : (soldSkus.size > 0 ? 100 : 0);

                return `
                <div onclick="SalesDashboard.openCampaignMarkets(${JSON.stringify(dKey).replace(/"/g, '&quot;')})" role="button"
                     style="margin-bottom:14px;cursor:pointer;-webkit-tap-highlight-color:rgba(236,72,153,0.15);">
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
                        <span style="font-size:12px;font-weight:700;color:#374151;">${g.name} <span style="font-size:10px;font-weight:700;color:#ec4899;">· ดูรายตลาด ›</span></span>
                        <span style="font-size:14px;font-weight:900;color:${P.color};">${P.pct === null ? '—' : P.pct + '%'}</span>
                    </div>
                    <div style="position:relative;height:10px;background:#e5e7eb;border-radius:99px;overflow:visible;margin-bottom:5px;">
                        <div style="width:${P.bar}%;height:10px;background:${P.color};border-radius:99px;"></div>
                        ${P.mode === 'pct' ? `<div style="position:absolute;left:${Math.min(P.tgtPct,100)}%;top:-3px;width:2px;height:16px;background:#6366f1;border-radius:1px;" title="target ${P.tgtPct}%"></div>` : ''}
                    </div>
                    <div style="display:flex;justify-content:space-between;font-size:10px;">
                        <span style="color:#111827;font-weight:700;">${boughtCount}<span style="color:#9ca3af;font-weight:400;">${P.mode === 'none' ? ' ร้าน' : `/${P.tgtCount} ร้าน (target)`}</span></span>
                        <span style="color:${P.gapColor};font-weight:700;">${P.gapText}</span>
                    </div>
                    <div style="font-size:10px;color:#9ca3af;margin-top:3px;">
                        ร้านทั้งหมดในสาย ${totalStores} ร้าน &nbsp;|&nbsp;
                        SKU coverage: <span style="font-weight:700;color:#6366f1;">${skuPct}% (${soldSkus.size}/${targetSkus.size} SKU)</span>
                    </div>
                </div>`;
            }).join('');

            const startLbl = typeof DateUtil !== 'undefined' ? DateUtil.ymToThaiShort(campaign.startYM) : campaign.startYM;
            const endLbl   = typeof DateUtil !== 'undefined' ? DateUtil.ymToThaiShort(campaign.endYM)   : campaign.endYM;

            return `
            <div class="db-card" style="flex-shrink:0;margin-bottom:12px;border-left:4px solid #ec4899;">
                <div style="margin-bottom:12px;">
                    <div style="font-size:12px;font-weight:900;color:#111827;">🎯 ${campaign.name}</div>
                    <div style="font-size:10px;color:#9ca3af;margin-top:2px;">${CampaignRule.periodLabel(campaign)} &nbsp;·&nbsp; ยอดรวมทั้งช่วง</div>
                </div>
                ${groupBars}
            </div>`;
        }));

        el.innerHTML = cardsHtml.join('');
    },

    // ─── การ์ดแคมเปญ → รายตลาด: ร้านที่กระจายได้ / ร้านในแผน (2026-12-07) ─────────
    // ตลาด = marketName ของร้านในแผนเดือนที่เปิดอยู่ (State.allStores, ไม่รวมรอจัดสาย/ร้านปิด)
    // ร้านที่ซื้อแต่ไม่อยู่ในแผนสาย (ขายตาม Salesman Code) แสดงแยกท้ายรายการ
    _campDetail: {},
    openCampaignMarkets: (key) => {
        const D = SalesDashboard._campDetail[key];
        if (!D) return;
        const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const stores = (typeof State !== 'undefined' && State.allStores) || [];
        const dayNum = s => {
            const m = String(s.marketName || '').match(/\bD(\d{1,2})\b/i) || String((s.days || [])[0] || '').match(/(\d+)/);
            return m ? +m[1] : 999;
        };
        const mName = s => {
            const raw = String(s.marketName || '').trim();
            if (!raw) return 'ไม่มีชื่อตลาด';
            return (typeof trimMarketName === 'function' ? trimMarketName(raw) : raw) || raw;
        };
        const groups = new Map();
        const inPlan = new Set();
        stores.forEach(s => {
            const id = String(s.id); inPlan.add(id);
            const d = dayNum(s), name = mName(s), k = `${d}|${name}`;
            if (!groups.has(k)) groups.set(k, { d, name, list: [] });
            groups.get(k).list.push({ id, name: s.name || id, ok: D.bought.has(id) });
        });
        const rows = [...groups.values()].sort((a, b) => a.d - b.d || a.name.localeCompare(b.name, 'th'));
        const outside = [...D.bought].filter(id => !inPlan.has(id)).length;
        const totOk = rows.reduce((n, g) => n + g.list.filter(x => x.ok).length, 0);
        const totAll = rows.reduce((n, g) => n + g.list.length, 0);
        const tone = p => p >= 80 ? '#10b981' : p >= 50 ? '#f59e0b' : '#ef4444';

        const rowHtml = rows.map((g, i) => {
            const ok = g.list.filter(x => x.ok).length, all = g.list.length;
            const pct = all ? Math.round(ok / all * 100) : 0;
            const notYet = g.list.filter(x => !x.ok);
            // วันที่ร้านในตลาดนี้ซื้อ (นับร้าน) — เรียงวันที่ ไม่เกิน 3 วันที่มีร้านมากสุด
            const dc = {};
            g.list.forEach(x => { if (x.ok) (D.buyDates?.[x.id] || []).forEach(iso => { dc[iso] = (dc[iso] || 0) + 1; }); });
            const topDates = Object.entries(dc).sort((a, b) => b[1] - a[1]).slice(0, 3).sort((a, b) => a[0].localeCompare(b[0]))
                .map(([iso, n]) => `${+iso.slice(8, 10)}/${+iso.slice(5, 7)} (${n})`).join(' · ');
            return `<div style="border-bottom:1px solid #f3f4f6;padding:10px 2px;">
                <div onclick="const n=document.getElementById('_cm-l-${i}');n.style.display=n.style.display==='none'?'block':'none'" style="cursor:pointer;">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                        <span style="font-size:12px;font-weight:800;color:#111827;min-width:0;">
                            ${g.d < 999 ? `<span style="color:#6366f1;">D${String(g.d).padStart(2, '0')}</span> ` : ''}${esc(g.name)}
                        </span>
                        <span style="font-size:12px;font-weight:900;color:${tone(pct)};white-space:nowrap;">${ok}<span style="color:#9ca3af;font-weight:600;">/${all}</span> · ${pct}%</span>
                    </div>
                    <div style="height:6px;background:#e5e7eb;border-radius:99px;margin-top:5px;overflow:hidden;">
                        <div style="width:${pct}%;height:6px;background:${tone(pct)};border-radius:99px;"></div>
                    </div>
                    ${topDates ? `<div style="font-size:10px;color:#6b7280;margin-top:3px;">ซื้อวันที่ ${topDates}</div>` : ''}
                </div>
                <div id="_cm-l-${i}" style="display:none;margin-top:6px;font-size:11px;color:#374151;">
                    ${notYet.length ? `<div style="font-weight:800;color:#ef4444;margin-bottom:2px;">ยังไม่กระจาย ${notYet.length} ร้าน</div>
                        ${notYet.map(x => `<div style="padding:2px 0;">✗ ${esc(x.name)} <span style="color:#9ca3af;">${esc(x.id)}</span></div>`).join('')}`
                        : '<div style="color:#10b981;font-weight:800;">✓ กระจายครบทุกร้าน</div>'}
                </div>
            </div>`;
        }).join('');

        document.getElementById('_camp-mkt-overlay')?.remove();
        const ov = document.createElement('div');
        ov.id = '_camp-mkt-overlay';
        ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9990;display:flex;align-items:flex-end;justify-content:center;';
        ov.onclick = e => { if (e.target === ov) ov.remove(); };
        ov.innerHTML = `<div style="background:#fff;width:100%;max-width:560px;max-height:88vh;border-radius:18px 18px 0 0;display:flex;flex-direction:column;font-family:Prompt,sans-serif;">
            <div style="padding:14px 16px 10px;border-bottom:1px solid #f3f4f6;display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
                <div>
                    <div style="font-size:14px;font-weight:900;color:#111827;">🎯 ${esc(D.title)} — รายตลาด</div>
                    <div style="font-size:10px;color:#9ca3af;margin-top:2px;">${esc(D.route)} · ${esc(D.period)} · กระจายได้ / ร้านในแผน · แตะตลาดเพื่อดูร้านที่ยังไม่กระจาย<br>เลข D / ชื่อตลาด ตามแผนเดือนที่เปิดอยู่ — "ซื้อวันที่" คือวันที่ร้านซื้อจริง (ช่วงแคมเปญอาจเป็นเลข D อื่นของเดือนก่อน)</div>
                </div>
                <button onclick="document.getElementById('_camp-mkt-overlay').remove()" style="width:30px;height:30px;flex-shrink:0;border-radius:50%;border:1px solid #e5e7eb;background:#fff;font-size:15px;color:#6b7280;">✕</button>
            </div>
            <div style="padding:8px 16px;background:#fdf2f8;font-size:12px;font-weight:800;color:#111827;display:flex;justify-content:space-between;">
                <span>รวม ${rows.length} ตลาด</span><span>${totOk}<span style="color:#9ca3af;font-weight:600;">/${totAll}</span> ร้าน</span>
            </div>
            <div style="padding:0 16px 16px;overflow-y:auto;flex:1;">
                ${rows.length ? rowHtml : '<div style="padding:24px;text-align:center;color:#9ca3af;font-size:12px;">ไม่มีร้านในแผนเดือนนี้</div>'}
                ${outside ? `<div style="padding:10px 2px;font-size:11px;color:#6b7280;">+ ร้านที่ซื้อแต่ไม่อยู่ในแผนสายเดือนนี้ ${outside} ร้าน (นับรวมในการ์ดแล้ว)</div>` : ''}
            </div>
        </div>`;
        document.body.appendChild(ov);
    },

};

// ─── Hook เข้า App.start() ── เรียก init หลัง login สำเร็จ ─────────────
// ✅ FIX: เช็ค viewMode และ isLoaded พร้อมกัน — isSupervisor() ใช้ State.viewMode
// ซึ่ง set ใน App.checkAuth() → startSupervisor() ก่อน State.isLoaded = true
document.addEventListener('DOMContentLoaded', () => {
    let _initTries = 0;
    const MAX_INIT = 40; // 20 วินาที
    const _tryInit = () => {
        _initTries++;
        if (_initTries > MAX_INIT) {
            console.warn('[Dashboard] init timeout');
            return;
        }
        if (typeof State === 'undefined' || !State.isLoaded) {
            return setTimeout(_tryInit, 500);
        }
        // ✅ เช็ค viewMode โดยตรง ไม่ใช้ App.isSupervisor() ซึ่งอาจ race กัน
        const role = Auth.getSession()?.role || '';
        const isSup = role === 'route_supervisor' || role === 'asm';
        if (isSup) {
            SupervisorDashboard.init();
        } else if (role === 'sales') {
            SalesDashboard.init();
        }
        // supervisor role → ไม่ init dashboard ใน sales-dashboard.js
    };
    setTimeout(_tryInit, 1000);
});

// ==========================================
// 📊 SupervisorDashboard — Route Supervisor / ASM
// เห็นทุกสาย แยก C (Credit) / V (Van)
// Credit: ยอด Confirm + เปิดบิล + บิลรอ Confirm
// ==========================================
const SupervisorDashboard = {

    _ym: '',
    _allRows: [],       // rows ทุกสายของเดือนที่เลือก
    _targets: {},       // { routeId: target }
    _rowCache: {},      // { ym: rows[] }

    EXCLUDED_BRANDS: new Set(['อื่นๆ', 'กระเช้าของขวัญ']),

    init: () => {
        const _session = Auth.getSession();
        const lbl = document.getElementById('db-route-label');
        if (lbl) {
            const _roleLabel = _session?.role === 'asm' ? 'ASM' : 'Supervisor';
            const _name = _session?.displayName || _session?.username || '';
            lbl.textContent = `${_roleLabel} · ${_name} · ศูนย์ ${_session?.centerId || ''}`;
        }
        SupervisorDashboard._loadMonthList();
        if (typeof BottleDist !== 'undefined') BottleDist.mountSales();
    },

    // ✅ เพิ่ม alias ให้ sales-app.js เรียกได้โดยตรงโดยไม่ต้องรอ DOMContentLoaded poll
    initSupervisor: () => SupervisorDashboard.init(),

    _loadMonthList: async () => {
        const sel = document.getElementById('db-month-sel');
        if (typeof SalesDashboard._showSkeleton === 'function') {
            const container = document.getElementById('db-dashboard-wrap') ||
                              document.getElementById('dashboard-tab');
            SalesDashboard._showSkeleton(container);
        }

        // ✅ FIX: timeout + retry 2 รอบ
        let snap = null;
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                snap = await Promise.race([
                    SalesDashboard._getFresh(db.collection('sellout')),
                    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 10000))
                ]);
                break;
            } catch(e) {
                console.warn(`SupervisorDashboard._loadMonthList attempt ${attempt+1}:`, e.message);
                if (attempt === 0) await new Promise(r => setTimeout(r, 2000));
            }
        }

        if (!snap) {
            SalesDashboard._ymKeyMapLoaded = true; // ✅ FIX: กันค้างรอถ้าโหลดไม่สำเร็จ
            if (typeof SalesDashboard._showDataWarning === 'function') {
                SalesDashboard._showDataWarning('⚠️ โหลดข้อมูลไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้ว',
                    () => SupervisorDashboard._loadMonthList());
            }
            return;
        }

        try {
            const session  = Auth.getSession();
            const centerId = (State.centerId || session?.centerId || '').toUpperCase();

            // ✅ FIX: รองรับทั้ง "2026_06" และ "402_2026_06"
            const ymMap = {};
            snap.docs.forEach(d => {
                const id = d.id;
                if (centerId && id.startsWith(centerId + '_')) {
                    const ym = id.slice(centerId.length + 1);
                    if (/^20\d{2}_(0[1-9]|1[0-2])$/.test(ym)) ymMap[ym] = id;
                } else if (/^20\d{2}_(0[1-9]|1[0-2])$/.test(id)) {
                    if (!ymMap[id]) ymMap[id] = id;
                }
            });
            SalesDashboard._ymKeyMap = ymMap; // share กับ _loadChunks
            SalesDashboard._ymKeyMapLoaded = true; // ✅ FIX: ปลด _loadChunks ที่รออยู่
            const months = Object.keys(ymMap).sort().reverse();

            if (!sel) return;
            sel.innerHTML = '<option value="">-- เดือน --</option>' +
                months.map(ym => {
                    const [y, m] = ym.split('_');
                    const label = new Date(+y, +m - 1, 1).toLocaleDateString('th-TH', { year:'numeric', month:'short' });
                    return `<option value="${ym}">${label}</option>`;
                }).join('');

            if (months.length > 0) {
                await new Promise(r => requestAnimationFrame(r));
                sel.value = months[0];
                if (sel.value !== months[0]) sel.selectedIndex = 1;
                await SupervisorDashboard.onMonthChange(months[0]);
                months.slice(1).forEach((ym, i) => {
                    setTimeout(() => {
                        SalesDashboard._loadChunks(ym).catch(() => {});
                        SupervisorDashboard._loadTargets(ym).catch(() => {});
                    }, (i + 1) * 2500);
                });
            }
        } catch(e) {
            console.warn('SupervisorDashboard._loadMonthList:', e);
            SalesDashboard._ymKeyMapLoaded = true; // ✅ FIX: กันค้างรอถ้า error กลางทาง
        }
    },

    onMonthChange: async (ym) => {
        if (!ym) return;
        SupervisorDashboard._viewMode = 'month';
        SupervisorDashboard._updateViewToggleUI();
        const sel = document.getElementById('db-month-sel');
        if (sel) sel.disabled = false;

        SupervisorDashboard._ym = ym;
        SupervisorDashboard._allRows = [];
        await Promise.all([
            SupervisorDashboard._loadData(ym),
            SupervisorDashboard._loadTargets(ym),
        ]);
        SupervisorDashboard._render();
    },

    // ✅ FEATURE (2026-07-12): Toggle รายเดือน / รวมทุกเดือน (เหมือน SalesDashboard)
    _viewMode: 'month', // 'month' | 'all'

    setViewMode: async (mode) => {
        if (mode === SupervisorDashboard._viewMode) return;
        SupervisorDashboard._viewMode = mode;
        SupervisorDashboard._updateViewToggleUI();
        const sel = document.getElementById('db-month-sel');

        if (mode === 'all') {
            if (sel) sel.disabled = true;
            await SupervisorDashboard._loadAllMonths();
        } else {
            if (sel) sel.disabled = false;
            const ym = (SupervisorDashboard._ym && SupervisorDashboard._ym !== '__all__')
                ? SupervisorDashboard._ym
                : Object.keys(SalesDashboard._ymKeyMap || {}).sort().reverse()[0];
            if (ym) await SupervisorDashboard.onMonthChange(ym);
        }
    },

    _updateViewToggleUI: () => {
        document.querySelectorAll('#db-view-toggle .db-view-btn').forEach(b => {
            const active = b.dataset.mode === SupervisorDashboard._viewMode;
            b.style.background = active ? '#4f46e5' : 'transparent';
            b.style.color      = active ? '#fff' : '#6b7280';
        });
    },

    _loadAllMonths: async () => {
        SupervisorDashboard._ym = '__all__';
        await SalesDashboard._waitForYmKeyMap();
        const months = Object.keys(SalesDashboard._ymKeyMap || {}).sort().reverse();
        const centerId = (typeof State !== 'undefined' ? State.centerId : null) || Auth.getSession()?.centerId || '';

        if (!months.length) {
            SupervisorDashboard._allRows = [];
            SupervisorDashboard._targets = {};
            SupervisorDashboard._render();
            return;
        }

        try {
            const perMonthRows = await Promise.all(months.map(async (ym) => {
                const allRows = await SalesDashboard._loadChunks(ym);
                return centerId ? allRows.filter(r => String(r.sCode||'').startsWith(centerId)) : allRows;
            }));
            SupervisorDashboard._allRows = perMonthRows.flat();

            // Target: รวม target ต่อสายของทุกเดือน (สายไหนไม่มีบางเดือนก็บวกแค่ที่มี)
            // ✅ FIX: centerId prefix เดียวกับที่ Admin เขียน กันข้อมูลชนกันข้ามศูนย์
            const targetDocs = await Promise.all(
                months.map(async (ym) => {
                    const key = centerId ? `${centerId}_${ym}` : ym;
                    let d = await db.collection('targets').doc(key).get().catch(() => null);
                    if ((!d || !d.exists) && centerId) d = await db.collection('targets').doc(ym).get().catch(() => null);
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
            SupervisorDashboard._targets = mergedTargets;

            SupervisorDashboard._render();
        } catch (e) {
            console.warn('SupervisorDashboard._loadAllMonths:', e);
            SupervisorDashboard._allRows = [];
            SupervisorDashboard._render();
        }
    },

    _loadData: async (ym) => {
        const centerId = (typeof State !== 'undefined' ? State.centerId : null) || Auth.getSession()?.centerId || '';
        const cacheKey = ym + '_sup_' + centerId;
        if (Object.prototype.hasOwnProperty.call(SupervisorDashboard._rowCache, cacheKey) &&
            SupervisorDashboard._rowCache[cacheKey]?._ok) {
            SupervisorDashboard._allRows = SupervisorDashboard._rowCache[cacheKey].rows;
            return;
        }
        try {
            const allRows = await SalesDashboard._loadChunks(ym);
            const rows = centerId ? allRows.filter(r => String(r.sCode||'').startsWith(centerId)) : allRows;
            if (allRows.length > 0 || Object.prototype.hasOwnProperty.call(SalesDashboard._chunkCache, `${ym}:all`)) {
                SupervisorDashboard._rowCache[cacheKey] = { rows, _ok: true };
            }
            SupervisorDashboard._allRows = rows;
        } catch(e) {
            console.warn('SupervisorDashboard._loadData:', e);
            SupervisorDashboard._allRows = [];
        }
    },

    _loadTargets: async (ym) => {
        try {
            // ✅ FIX: centerId prefix เดียวกับที่ Admin เขียน กันข้อมูลชนกันข้ามศูนย์
            const cid = (State.centerId || Auth.getSession()?.centerId || '').toUpperCase();
            const key = cid ? `${cid}_${ym}` : ym;
            let doc = await db.collection('targets').doc(key).get();
            if (!doc.exists && cid) doc = await db.collection('targets').doc(ym).get();
            SupervisorDashboard._targets = doc.exists ? (doc.data().routes || {}) : {};
        } catch(e) { SupervisorDashboard._targets = {}; }
    },

    _fmt: (n) => !n ? '0' : Math.round(n).toLocaleString('th-TH'),
    _amtMode: 'net',  // 'gross' | 'net'
    _amt: (r) => SupervisorDashboard._amtMode === 'gross' ? (r.gross||0) : (r.net||0),
    setAmtMode: (mode) => {
        SupervisorDashboard._amtMode = mode;
        ['gross','net'].forEach(m => {
            const btn = document.getElementById('sup-db-btn-' + m);
            if (btn) btn.style.background = m === mode ? '#6366f1' : '#f3f4f6';
            if (btn) btn.style.color = m === mode ? '#fff' : '#374151';
        });
        // ✅ ลบ _sup-campaign-section ก่อน _render() เพื่อกัน campaign ซ้ำ
        const campEl = document.getElementById('_sup-campaign-section');
        if (campEl) campEl.remove();
        SupervisorDashboard._render();
    },

    // ─── Render หลัก ─────────────────────────────────────────────────────
    _render: () => {
        const rows = SupervisorDashboard._allRows;
        const amt  = r => SupervisorDashboard._amt(r);

        // แยก Invoiced vs Credit Note
        const invoicedRows = rows.filter(r => r.invStatus === 'Invoiced');
        const cnRows       = rows.filter(r => r.invStatus === 'Credit Note');
        const mainRows     = invoicedRows.filter(r => !SupervisorDashboard.EXCLUDED_BRANDS.has(r.brandDesc));

        // แยก C / V / L จาก sCode
        const cInvoiced = invoicedRows.filter(r => /C\d/.test(r.sCode));
        const vInvoiced = invoicedRows.filter(r => /V\d/.test(r.sCode));
        const lInvoiced = invoicedRows.filter(r => /L\d/.test(r.sCode));
        const cCN       = cnRows.filter(r => /C\d/.test(r.sCode));

        const totalAll = mainRows.reduce((s,r) => s + amt(r), 0);
        const totalC   = cInvoiced.reduce((s,r) => s + amt(r), 0);
        const totalV   = vInvoiced.reduce((s,r) => s + amt(r), 0);
        const totalL   = lInvoiced.reduce((s,r) => s + amt(r), 0);

        // ─ Credit breakdown ─
        const cConfirm  = cInvoiced.filter(r => String(r.deliveryStatus||'').toLowerCase() === 'confirm');
        const cPending  = cInvoiced.filter(r => String(r.deliveryStatus||'').toLowerCase() === 'pending');
        const totalCConfirm = cConfirm.reduce((s,r) => s + amt(r), 0);
        const totalCPending = cPending.reduce((s,r) => s + amt(r), 0);
        const totalCSO      = cInvoiced.reduce((s,r) => s + (r.soNet||0), 0);
        const totalCCN      = cCN.reduce((s,r) => s + amt(r), 0);
        const confBills     = new Set(cConfirm.map(r => r.invNum).filter(Boolean)).size;
        const pendBills     = new Set(cPending.map(r => r.invNum||r.soNum).filter(Boolean)).size;
        const cnCount       = new Set(cCN.map(r => r.soNum||r.invNum).filter(Boolean)).size;
        const invCountV     = new Set(vInvoiced.map(r => r.invNum).filter(Boolean)).size;
        const invCountAll   = new Set(mainRows.map(r => r.invNum).filter(Boolean)).size;

        // Target รวม
        const targets = SupervisorDashboard._targets;
        const totalTarget = Object.values(targets).reduce((s,v) => s + (v||0), 0);
        const pctAll = totalTarget > 0 ? (totalAll / totalTarget * 100) : null;

        // ─── Render KPI Summary ─────────────────────────────────────────
        const dbEmpty = document.getElementById('db-empty');
        if (dbEmpty) dbEmpty.style.display = 'none';

        const setText = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };

        // ─ Gross/Net toggle inject ─
        let toggleEl = document.getElementById('sup-gross-net-toggle');
        if (!toggleEl) {
            // ✅ FIX (2026-09-15): id เดิม 'db-kpi-row' ไม่มีอยู่จริงใน sales.html (มีแค่ฝั่ง admin
            // dashboard.js) หน้า sales จริงใช้ 'db-kpi-grid' — ทำให้ toggle นี้ไม่เคยถูกสร้างขึ้นมาเลย
            // Supervisor/ASM จึงสลับ Gross/Net ไม่ได้ ค้างที่ net ตลอด
            const kpiRow = document.getElementById('db-kpi-grid');
            if (kpiRow) {
                toggleEl = document.createElement('div');
                toggleEl.id = 'sup-gross-net-toggle';
                toggleEl.style.cssText = 'display:flex;gap:6px;margin-bottom:8px;';
                toggleEl.innerHTML = `
                    <button id="sup-db-btn-gross" onclick="SupervisorDashboard.setAmtMode('gross')"
                        style="padding:5px 14px;border-radius:8px;font-size:12px;font-weight:800;border:none;cursor:pointer;font-family:inherit;transition:all 0.15s;background:#f3f4f6;color:#374151;">Gross</button>
                    <button id="sup-db-btn-net" onclick="SupervisorDashboard.setAmtMode('net')"
                        style="padding:5px 14px;border-radius:8px;font-size:12px;font-weight:800;border:none;cursor:pointer;font-family:inherit;transition:all 0.15s;background:#6366f1;color:#fff;">Net</button>`;
                kpiRow.parentElement.insertBefore(toggleEl, kpiRow);
            }
        }
        // sync toggle state
        ['gross','net'].forEach(m => {
            const btn = document.getElementById('sup-db-btn-' + m);
            if (btn) {
                btn.style.background = m === SupervisorDashboard._amtMode ? '#6366f1' : '#f3f4f6';
                btn.style.color      = m === SupervisorDashboard._amtMode ? '#fff' : '#374151';
            }
        });

        setText('db-kpi-total', SupervisorDashboard._fmt(totalAll));
        setText('db-kpi-total-sub', SupervisorDashboard._amtMode === 'gross' ? 'ยอด Gross รวมทุกสาย' : 'ยอด Net รวมทุกสาย');
        setText('db-kpi-inv', invCountAll.toLocaleString());
        setText('db-kpi-shops', new Set(mainRows.map(r => r.custCode).filter(Boolean)).size.toLocaleString());

        const pctEl = document.getElementById('db-kpi-pct');
        if (pctEl) {
            if (pctAll !== null) {
                pctEl.textContent = pctAll.toFixed(1) + '%';
                pctEl.className = 'db-kpi-num ' + (pctAll >= 100 ? 'pct-good' : pctAll >= 80 ? 'pct-ok' : 'pct-bad');
            } else {
                pctEl.textContent = 'ไม่มี Target';
                pctEl.className = 'db-kpi-num';
                pctEl.style.fontSize = '13px';
            }
        }

        const barEl = document.getElementById('db-target-bar');
        if (barEl) {
            barEl.style.width = (pctAll !== null ? Math.min(pctAll,100) : 0) + '%';
            barEl.style.background = pctAll === null ? '#e5e7eb' : pctAll >= 100 ? '#059669' : pctAll >= 80 ? '#d97706' : '#dc2626';
        }
        setText('db-target-sold', 'รวม: ' + SupervisorDashboard._fmt(totalAll));
        setText('db-target-goal', totalTarget > 0 ? 'Target: ' + SupervisorDashboard._fmt(totalTarget) : 'Target: ยังไม่ตั้ง');
        const pctLbl = document.getElementById('db-target-pct-label');
        if (pctLbl) pctLbl.textContent = pctAll !== null ? pctAll.toFixed(1) + '%' : '—';

        // ─── Section L / C / V ───────────────────────────────────────────
        const dbCatBody = document.getElementById('db-cat-body');
        if (dbCatBody) {
            const fmt = SupervisorDashboard._fmt;
            dbCatBody.innerHTML = `
            <!-- ═══ L-routes (สีส้ม แยกต่างหาก) ═══ -->
            ${lInvoiced.length > 0 ? `
            <div style="margin-bottom:16px;">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                    <span style="font-size:13px;font-weight:900;color:#ea580c;">📦 L-routes</span>
                    <span style="font-size:14px;font-weight:900;color:#ea580c;">${fmt(totalL)}</span>
                </div>
                ${SupervisorDashboard._renderRouteBreakdown(lInvoiced, '#ea580c')}
            </div>
            <div style="height:1px;background:#f3f4f6;margin:12px 0;"></div>` : ''}

            <!-- ═══ CREDIT (C) ═══ -->
            <div style="margin-bottom:16px;">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                    <span style="font-size:13px;font-weight:900;color:#7c3aed;">💳 Credit (C-routes)</span>
                    <span style="font-size:14px;font-weight:900;color:#7c3aed;">${fmt(totalC)}</span>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">
                    <div style="background:#f5f3ff;border-radius:12px;padding:10px 12px;border:1px solid #ddd6fe;">
                        <div style="font-size:9px;font-weight:700;color:#7c3aed;margin-bottom:2px;">✅ ยอด Confirm</div>
                        <div style="font-size:16px;font-weight:900;color:#5b21b6;">${fmt(totalCConfirm)}</div>
                        <div style="font-size:10px;color:#9ca3af;margin-top:2px;">${confBills} บิล</div>
                    </div>
                    <div style="background:#fffbeb;border-radius:12px;padding:10px 12px;border:1px solid #fde68a;cursor:pointer;"
                         onclick="SupervisorDashboard._showPendingModal()">
                        <div style="font-size:9px;font-weight:700;color:#b45309;margin-bottom:2px;">⏳ รอ Confirm</div>
                        <div style="font-size:16px;font-weight:900;color:#92400e;">${fmt(totalCPending)}</div>
                        <div style="font-size:10px;color:#9ca3af;margin-top:2px;">${pendBills} บิล · <span style="color:#6366f1;font-weight:800;">ดูรายการ →</span></div>
                    </div>
                </div>
                <div style="background:#f8fafc;border-radius:10px;padding:7px 10px;border:1px solid #e5e7eb;display:flex;justify-content:space-between;margin-bottom:8px;">
                    <span style="font-size:9px;font-weight:700;color:#374151;">📋 ยอดเปิดบิล (SO)</span>
                    <span style="font-size:13px;font-weight:900;color:#374151;">${fmt(totalCSO)}</span>
                </div>
                ${totalCCN !== 0 ? `
                <div style="background:#fef2f2;border-radius:10px;padding:8px 12px;border:1px solid #fecaca;display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                    <div>
                        <div style="font-size:9px;font-weight:700;color:#dc2626;">📝 Credit Note (CN)</div>
                        <div style="font-size:10px;color:#9ca3af;">${cnCount} CN</div>
                    </div>
                    <div style="font-size:15px;font-weight:900;color:#dc2626;">${fmt(totalCCN)}</div>
                </div>` : ''}
                ${SupervisorDashboard._renderVSummaryBoxes(cInvoiced, confBills, 'purple')}
                ${SupervisorDashboard._renderRouteBreakdown(cInvoiced, '#7c3aed')}
            </div>

            <div style="height:1px;background:#f3f4f6;margin:12px 0;"></div>

            <!-- ═══ VAN (V) ═══ -->
            <div>
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                    <span style="font-size:13px;font-weight:900;color:#2563eb;">🚐 Van (V-routes)</span>
                    <span style="font-size:14px;font-weight:900;color:#2563eb;">${fmt(totalV)}</span>
                </div>
                ${SupervisorDashboard._renderVSummaryBoxes(vInvoiced, invCountV, 'blue')}
                ${SupervisorDashboard._renderRouteBreakdown(vInvoiced, '#2563eb', true)}
            </div>`;
        }

        // ─── Campaign section (ใต้ target bar ใน db-cat-body) ──────────
        // ✅ reset flag + ลบ element เก่าก่อนเสมอ กัน race จาก _render() เรียกซ้ำ
        SupervisorDashboard._supCampRunning = false;
        const _oldCamp = document.getElementById('_sup-campaign-section');
        if (_oldCamp) _oldCamp.remove();
        SupervisorDashboard._renderSupCampaigns();


        // เก็บ pendingRows ไว้ให้ modal
        SupervisorDashboard._pendingRows = cPending;
    },

    _pendingRows: [],

    _showPendingModal: () => {
        const rows = SupervisorDashboard._pendingRows || [];
        const byInv = {};
        rows.forEach(r => {
            const inv = r.invNum || r.soNum || '—';
            if (!byInv[inv]) byInv[inv] = { sCode: r.sCode, custName: r.custName, net: 0, items: 0, kpiDate: r.kpiDate };
            byInv[inv].net += r.net || 0;
            byInv[inv].items++;
        });
        const sorted = Object.entries(byInv).sort((a,b) => b[1].net - a[1].net);
        const totalPend = sorted.reduce((s,[,d]) => s + d.net, 0);
        let modal = document.getElementById('sup-pending-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'sup-pending-modal';
            modal.style.cssText = 'display:none;position:fixed;inset:0;background:rgba(0,0,0,0.6);backdrop-filter:blur(4px);z-index:9999;align-items:center;justify-content:center;padding:16px;';
            document.body.appendChild(modal);
        }
        modal.innerHTML = `
        <div style="background:#fff;border-radius:24px;width:100%;max-width:520px;max-height:88dvh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 80px rgba(0,0,0,0.3);">
            <div style="padding:16px 18px;border-bottom:1px solid #f1f5f9;display:flex;justify-content:space-between;align-items:center;flex-shrink:0;">
                <div>
                    <div style="font-size:14px;font-weight:900;color:#111827;">⏳ Invoice รอ Confirm</div>
                    <div style="font-size:11px;color:#9ca3af;">${sorted.length} invoice · ${SupervisorDashboard._fmt(totalPend)}</div>
                </div>
                <button onclick="document.getElementById('sup-pending-modal').style.display='none'"
                    style="width:28px;height:28px;border-radius:50%;border:1px solid #e5e7eb;background:#fff;color:#9ca3af;font-size:13px;cursor:pointer;font-weight:700;">✕</button>
            </div>
            <div style="flex:1;overflow-y:auto;padding:10px 16px;">
                ${sorted.length === 0
                    ? '<div style="text-align:center;padding:20px;color:#9ca3af;font-size:12px;">ไม่มี invoice รอ Confirm</div>'
                    : sorted.map(([inv, d]) => `
                    <div style="background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:9px 12px;margin-bottom:7px;display:flex;justify-content:space-between;align-items:center;">
                        <div>
                            <div style="font-size:11px;font-weight:900;color:#111827;font-family:monospace;">${inv}</div>
                            <div style="font-size:10px;color:#6b7280;">${d.sCode} · ${d.custName||'—'}</div>
                            ${d.kpiDate ? `<div style="font-size:10px;color:#9ca3af;">${d.kpiDate}</div>` : ''}
                        </div>
                        <div style="text-align:right;">
                            <div style="font-size:13px;font-weight:900;color:#b45309;">${SupervisorDashboard._fmt(d.net)}</div>
                            <div style="font-size:10px;color:#9ca3af;">${d.items} รายการ</div>
                        </div>
                    </div>`).join('')}
            </div>
        </div>`;
        modal.style.display = 'flex';
    },

    // ─── กล่องสรุป ASO / VPO / SKU รวมทุกสาย (ใช้ร่วมกันทั้ง V และ C) ────
    // theme: เปลี่ยนสีกล่องให้ตรงกับ section ที่เรียกใช้ (blue = Van, purple = Credit)
    _SUMMARY_THEMES: {
        blue:   { bg: '#eff6ff', border: '#bfdbfe', label: '#1d4ed8', num: '#1e40af', sub: '#93c5fd' },
        purple: { bg: '#f5f3ff', border: '#ddd6fe', label: '#7c3aed', num: '#5b21b6', sub: '#c4b5fd' },
    },
    _renderVSummaryBoxes: (rows, invCount, themeName = 'blue') => {
        const EXCL = SupervisorDashboard.EXCLUDED_BRANDS;
        const t = SupervisorDashboard._SUMMARY_THEMES[themeName] || SupervisorDashboard._SUMMARY_THEMES.blue;
        const byOutlet = {};
        rows.forEach(r => {
            if (EXCL.has(r.brandDesc)) return;
            const cust = String(r.custCode || '').trim();
            if (!cust) return;
            if (!byOutlet[cust]) byOutlet[cust] = { skus: new Set(), vol: 0 };
            const amt = SupervisorDashboard._amt(r);
            byOutlet[cust].vol += amt;
            if (r.prodCode) byOutlet[cust].skus.add(String(r.prodCode).trim());
        });
        const outlets = Object.values(byOutlet).filter(o => o.vol > 0);
        const aso    = outlets.length;
        const avgSku = aso > 0
            ? (outlets.reduce((s,o) => s + o.skus.size, 0) / aso).toFixed(1)
            : '—';
        const vpo = aso > 0
            ? Math.round(outlets.reduce((s,o) => s + o.vol, 0) / aso).toLocaleString('th-TH')
            : '—';
        return `
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-bottom:12px;">
            <div style="background:${t.bg};border-radius:12px;padding:10px 8px;border:1px solid ${t.border};text-align:center;">
                <div style="font-size:9px;font-weight:700;color:${t.label};margin-bottom:3px;">🏪 ASO</div>
                <div style="font-size:18px;font-weight:900;color:${t.num};">${aso.toLocaleString()}</div>
                <div style="font-size:9px;color:${t.sub};margin-top:1px;">ร้านที่มียอด</div>
            </div>
            <div style="background:${t.bg};border-radius:12px;padding:10px 8px;border:1px solid ${t.border};text-align:center;">
                <div style="font-size:9px;font-weight:700;color:${t.label};margin-bottom:3px;">💰 VPO</div>
                <div style="font-size:18px;font-weight:900;color:${t.num};">${vpo}</div>
                <div style="font-size:9px;color:${t.sub};margin-top:1px;">ยอด/ร้าน</div>
            </div>
            <div style="background:${t.bg};border-radius:12px;padding:10px 8px;border:1px solid ${t.border};text-align:center;">
                <div style="font-size:9px;font-weight:700;color:${t.label};margin-bottom:3px;">📦 SKU</div>
                <div style="font-size:18px;font-weight:900;color:${t.num};">${avgSku}</div>
                <div style="font-size:9px;color:${t.sub};margin-top:1px;">เฉลี่ย/ร้าน</div>
            </div>
        </div>`;
    },

    // ─── Campaign ของ Supervisor (ใต้ target bar) ─────────────────────
    _supCampRunning: false,
    _renderSupCampaigns: async () => {
        if (SupervisorDashboard._supCampRunning) return;
        SupervisorDashboard._supCampRunning = true;
        const wrap = document.getElementById('db-cat-body');
        if (!wrap) { SupervisorDashboard._supCampRunning = false; return; }

        // โหลด campaigns
        // เฉพาะ campaign ของศูนย์นี้ (เดิมโหลดทั้ง collection → Sup 402 เห็น campaign ของ 406 ด้วย)
        let campaigns = SalesDashboard._campaigns || [];
        if (!campaigns.length) {
            try {
                const centerDoc = window.CENTER_DOC || Auth.getSession()?.centerDoc || '';
                if (!centerDoc) { SupervisorDashboard._supCampRunning = false; return; }
                const snap = await db.collection('skuDistribution').where('centerId', '==', centerDoc).get();
                campaigns = snap.docs.map(d => ({ id: d.id, ...d.data() }));
                SalesDashboard._campaigns = campaigns;
            } catch(e) { SupervisorDashboard._supCampRunning = false; return; }
        }

        const nowYM = typeof DateUtil !== 'undefined'
            ? DateUtil.currentYM()
            : (() => { const d = new Date(); return `${d.getFullYear()}_${String(d.getMonth()+1).padStart(2,'0')}`; })();

        const active = campaigns.filter(c =>
            c.startYM <= nowYM && c.endYM >= nowYM && (c.groups || []).length > 0
        );
        if (!active.length) { SupervisorDashboard._supCampRunning = false; return; }

        // แถวของศูนย์นี้ทุกเดือนในช่วง campaign (เหมือนการ์ดของเซล — ไม่ขึ้นกับเดือนที่เลือกใน Dashboard)
        const centerId = (typeof State !== 'undefined' ? State.centerId : null) || Auth.getSession()?.centerId || '';
        const loadCenterMonth = async (ym) => {
            const rows = await SalesDashboard._loadChunks(ym);
            return centerId ? rows.filter(r => String(r.sCode || '').startsWith(centerId)) : rows;
        };

        // ร้านในแผนของแต่ละสาย = ตัวหาร % (ตัวเดียวกับการ์ดของเซล)
        const planRoutes = (typeof State !== 'undefined' && State.allRoutes) ? State.allRoutes : {};
        const planCount = {};
        Object.keys(planRoutes).forEach(rt => {
            if (rt === 'รอจัดสาย') return;
            planCount[String(rt).toUpperCase()] = (planRoutes[rt] || []).length;
        });

        // ─── 1 campaign = 1 กล่อง เหมือน Sales ───────────────────────
        let cardsHtml = '';
        try {
        cardsHtml = (await Promise.all(active.map(async campaign => {
            const allRows = await CampaignRule.rangeRows(campaign, loadCenterMonth);

            // routeList เรียงตามรหัส (สายในแผน + สายที่มียอด)
            const routeSet = new Set(Object.keys(planCount));
            allRows.forEach(r => { if (r.sCode) routeSet.add(String(r.sCode).toUpperCase()); });
            const routeList = [...routeSet].sort((a,b) => a.localeCompare(b, 'th', { numeric: true }));

            // ตัวหาร: ร้านในแผน — ถ้าสายนั้นไม่มีแผน ใช้ร้านที่มียอดแทน
            const outletsWithSales = {};
            allRows.forEach(r => {
                const s = String(r.sCode || '').toUpperCase();
                const c = String(r.custCode || '').trim();
                if (!s || !c) return;
                (outletsWithSales[s] = outletsWithSales[s] || new Set()).add(c);
            });
            const routeOutlets = {};
            routeList.forEach(rt => { routeOutlets[rt] = { size: planCount[rt] || outletsWithSales[rt]?.size || 0 }; });

            const groups        = campaign.groups || [];
            const targetUnit    = campaign.targetUnit || 'pct';
            const defaultTarget = campaign.defaultTarget ?? 80;
            const rawTargets    = campaign.routeTargets || {};
            const iconUrl       = campaign.iconUrl || '';

            const startLbl = typeof DateUtil !== 'undefined' ? DateUtil.ymToThaiShort(campaign.startYM) : campaign.startYM;
            const endLbl   = typeof DateUtil !== 'undefined' ? DateUtil.ymToThaiShort(campaign.endYM)   : campaign.endYM;

            // icon
            const iconHtml = iconUrl
                ? `<img src="${iconUrl}" style="width:36px;height:36px;border-radius:8px;object-fit:cover;flex-shrink:0;" />`
                : '';

            // แต่ละ group = 1 section ภายในกล่อง (แสดงทุก route ใต้ group)
            const groupsHtml = groups.map(g => {
                // match rows per route — ช่วงวันที่ + ขวดขั้นต่ำ (CampaignRule ใน bottle-dist.js)
                const byRoute = {};
                CampaignRule.filter(campaign, g, allRows).forEach(r => {
                    const s = String(r.sCode || '').toUpperCase();
                    const c = String(r.custCode || '').trim();
                    if (!s || !c) return;
                    if (!byRoute[s]) byRoute[s] = new Set();
                    byRoute[s].add(c);
                });

                const routeBars = routeList.map(route => {
                    const totalOutlets = routeOutlets[route]?.size || 0;
                    if (!totalOutlets) return '';

                    const boughtCount = byRoute[route]?.size || 0;
                    const P = CampaignRule.progress(campaign, route, boughtCount, totalOutlets);
                    const gap = P.mode === 'pct' ? P.gapText.replace(' vs target', '') : P.gapText;

                    return `
                    <div style="margin-bottom:8px;">
                        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px;">
                            <span style="font-size:11px;font-weight:800;color:#374151;">${route}</span>
                            <span style="font-size:11px;font-weight:700;color:#374151;">
                                ${P.mode === 'none' ? `${boughtCount} ร้าน` : `${boughtCount}/${P.tgtCount}`}
                                ${P.pct === null ? '' : `<span style="font-size:10px;font-weight:900;color:${P.color};"> ${P.pct}%</span>`}
                                <span style="font-size:9px;font-weight:600;color:${P.gapColor};">${gap}</span>
                            </span>
                        </div>
                        <div style="height:6px;background:#e5e7eb;border-radius:99px;overflow:hidden;">
                            <div style="width:${P.bar}%;height:6px;background:${P.color};border-radius:99px;"></div>
                        </div>
                    </div>`;
                }).join('');

                return `
                <div style="margin-bottom:14px;">
                    <div style="font-size:11px;font-weight:800;color:#ec4899;margin-bottom:8px;
                                padding-bottom:4px;border-bottom:1px solid #fce7f3;">
                        ${g.name}
                    </div>
                    ${routeBars || '<div style="font-size:10px;color:#9ca3af;">ไม่มีข้อมูล</div>'}
                </div>`;
            }).join('');

            return `
            <div style="background:#fff;border-radius:14px;padding:12px;
                        border:1px solid #fce7f3;border-left:4px solid #ec4899;margin-bottom:10px;">
                <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">
                    ${iconHtml}
                    <div>
                        <div style="font-size:12px;font-weight:900;color:#111827;">🎯 ${campaign.name}</div>
                        <div style="font-size:10px;color:#9ca3af;">${CampaignRule.periodLabel(campaign)}</div>
                    </div>
                </div>
                ${groupsHtml}
            </div>`;
        }))).join('');
        } catch (e) {
            console.warn('SupervisorDashboard._renderSupCampaigns:', e);
            SupervisorDashboard._supCampRunning = false;
            return;
        }

        const oldEl = document.getElementById('_sup-campaign-section');
        if (oldEl) oldEl.remove();
        const campDiv = document.createElement('div');
        campDiv.id = '_sup-campaign-section';
        campDiv.innerHTML = `
            <div style="height:1px;background:#f3f4f6;margin:12px 0;"></div>
            <div style="font-size:11px;font-weight:800;color:#9ca3af;margin-bottom:8px;">🎯 Campaign ที่กำลังดำเนินการ</div>
            ${cardsHtml}`;
        const dupEl = document.getElementById('_sup-campaign-section');
        if (dupEl) dupEl.remove();
        wrap.appendChild(campDiv);
        SupervisorDashboard._supCampRunning = false;
    },

        _renderRouteBreakdown: (rows, color, sortByCode = false) => {
        const EXCL = SupervisorDashboard.EXCLUDED_BRANDS;
        const byRoute = {};
        rows.forEach(r => {
            const s = String(r.sCode||'').toUpperCase();
            if (!s) return;
            if (!byRoute[s]) byRoute[s] = {
                amt: 0,
                // byOutlet: custCode → { skus: Set, vol: number }
                byOutlet: {},
            };
            const custCode = String(r.custCode || '').trim();
            if (!custCode) return;
            if (!byRoute[s].byOutlet[custCode]) byRoute[s].byOutlet[custCode] = { skus: new Set(), vol: 0 };
            // ยอด + SKU — กรอง EXCLUDED_BRANDS เหมือน Sales dashboard
            if (!EXCL.has(r.brandDesc)) {
                const amt = SupervisorDashboard._amt(r);
                byRoute[s].amt += amt;
                byRoute[s].byOutlet[custCode].vol += amt;
                if (r.prodCode) byRoute[s].byOutlet[custCode].skus.add(String(r.prodCode).trim());
            }
        });

        const sorted = Object.entries(byRoute).sort((a,b) => sortByCode ? a[0].localeCompare(b[0],'th',{numeric:true}) : b[1].amt - a[1].amt);
        if (!sorted.length) return '<div style="font-size:11px;color:#9ca3af;padding:6px 0;">ไม่มีข้อมูล</div>';

        return sorted.map(([route, d]) => {
            const tgt    = SupervisorDashboard._targets[route] || 0;
            const pct    = tgt > 0 ? (d.amt / tgt * 100) : null;
            // bar: ถ้ามี target ใช้ target เป็น max, ถ้าไม่มีใช้ยอดสูงสุดในกลุ่ม
            const maxAmt = tgt > 0 ? tgt : (sorted[0][1].amt || 1);
            const barW   = Math.min(Math.round((d.amt / maxAmt) * 100), 100);
            const barColor = pct === null ? color
                : pct >= 100 ? '#059669' : pct >= 80 ? '#d97706' : '#dc2626';

            // ASO = ร้านที่มียอด > 0
            const outlets = Object.values(d.byOutlet).filter(o => o.vol > 0);
            const aso = outlets.length;

            // SKU เฉลี่ยต่อร้าน
            const avgSku = aso > 0
                ? (outlets.reduce((s, o) => s + o.skus.size, 0) / aso).toFixed(1)
                : '—';

            // VPO = ยอดรวม ÷ ASO
            const vpo = aso > 0
                ? Math.round(d.amt / aso).toLocaleString('th-TH')
                : '—';

            // แสดง actual / target XX%
            const rightTxt = tgt > 0
                ? `${SupervisorDashboard._fmt(d.amt)} / ${SupervisorDashboard._fmt(tgt)} <span style="font-size:10px;font-weight:800;color:${barColor};">${pct.toFixed(0)}%</span>`
                : `${SupervisorDashboard._fmt(d.amt)}`;

            return `
            <div style="margin-bottom:8px;">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px;">
                    <span style="font-size:11px;font-weight:800;color:#374151;">${route}</span>
                    <span style="font-size:11px;font-weight:700;color:#374151;">${rightTxt}</span>
                </div>
                <div style="height:6px;background:#f3f4f6;border-radius:99px;overflow:hidden;margin-bottom:4px;">
                    <div style="height:6px;background:${barColor};border-radius:99px;width:${barW}%;"></div>
                </div>
                <div style="display:flex;gap:10px;font-size:10px;color:#6b7280;font-weight:600;">
                    <span>🏪 ASO <b style="color:#374151;">${aso}</b></span>
                    <span>📦 SKU <b style="color:#374151;">${avgSku}</b></span>
                    <span>💰 VPO <b style="color:#374151;">${vpo}</b></span>
                </div>
            </div>`;
        }).join('');
    },

    // ✅ FIX (2026-09-14): ตัด _renderRouteTable ออกจริง — โค้ดเดิม comment บอกเองแล้วว่า
    // "UI ถูกเอาออกแล้ว — dead code กัน future refactor" (หา #db-shop-body ที่ไม่มีอยู่จริงใน sales.html)
    // ลบทั้งฟังก์ชันและจุดเรียกด้านบนออก แทนที่จะเก็บ no-op ไว้เฉยๆ
};
