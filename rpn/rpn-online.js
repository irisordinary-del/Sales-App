/* =============================================================================
 *  rpn-online.js — ต่อ RPN V0 เข้ากับระบบออนไลน์ (ส่วนที่โหลดท้ายสุด)
 * =============================================================================
 *  แทนหน้าที่ของ local-extras.js / center.js ที่ tools/sync-rpn.mjs ตัดออก
 *    1) LocalExtras.distCode — dms-export.js ใช้หา Distributor Code ของสาย (ยกตรรกะเดิมมาทั้งชุด)
 *       LocalExtras.backup — route-builder.js เรียกสำรองก่อนเขียนทับทั้งศูนย์ ออนไลน์ไม่มีไฟล์สำรอง → ไม่ทำอะไร
 *    2) นำเข้าไฟล์ RoutePlan ที่ Distributor Code ไม่ตรงกับศูนย์ที่เปิดอยู่ → ถามก่อนเสมอ
 *       (โหมด local สลับศูนย์ให้เอง แต่ออนไลน์คือการเขียนทับข้อมูลจริงของอีกศูนย์ ห้ามเงียบ)
 *    3) เปิดอยู่ในแท็บของหน้า admin (?embed=1) → ซ่อนเมนูซ้ายของ RPN เพราะหน้า admin มีเมนูของตัวเองแล้ว
 *    4) จดว่า RPN เขียน Firestore ไปแล้ว (RPNBridge.dirty) — หน้า admin ใช้ตัดสินว่าต้องโหลดข้อมูลใหม่
 *       ตอนสลับไปแท็บอื่น (Dashboard / ภาพรวมทุกสาย / แบ่งเซลล์ อ่าน State ของหน้า admin เอง)
 * ========================================================================== */
(function () {
    'use strict';
    const UNASSIGNED = 'รอจัดสาย';
    const toast = (msg, err) => {
        if (typeof UI !== 'undefined' && UI.showSaveToast) return err ? UI.showErrorToast(msg) : UI.showSaveToast(msg);
        console.log(msg);
    };

    // ── 0) เลขเวอร์ชันของไฟล์ฝั่งเรา (2026-11-16, RPN V1.0.4) ────────────────────
    // app-checks.js ของ RPN (V1.0.3+) ตรวจทุก <script src> ว่ามี __RPV ตรงกับเวอร์ชันโปรแกรม ไม่ตรง = ขึ้นแดง
    // "ไฟล์โปรแกรมไม่ครบ อย่าเพิ่งแก้แผน" · ไฟล์ของเรา (auth/plan-lock/rpn-online*) ไม่ใช่ไฟล์ของ RPN จึงประทับเลขเดียวกันให้
    // (checkFiles ทำงานหลังโหลด 2.5 วิ — ไฟล์นี้โหลดท้ายสุดแบบ synchronous จึงทันเสมอ)
    try {
        const V = (window.AppChecks && AppChecks.VER) || '';
        if (V) {
            const st = window.__RPV = window.__RPV || {};
            ['auth.js', 'plan-lock.js', 'rpn-online-pre.js', 'rpn-online.js'].forEach(f => { if (!st[f]) st[f] = V; });
        }
    } catch (e) {}

    // ── 1) LocalExtras (เท่าที่โมดูลอื่นเรียกใช้) ─────────────────────────────
    const distCode = (route) => {
        const rd = (typeof State !== 'undefined' && State.db && State.db.routeDist) || {};
        if (route) return rd[route] || String(route).slice(0, 3);
        const vals = [...new Set(Object.values(rd).filter(Boolean))].sort();
        if (vals.length) return vals.join(' / ');
        const r = Object.keys((State.db && State.db.routes) || {}).find(x => x !== UNASSIGNED);
        return r ? r.slice(0, 3) : '';
    };
    window.LocalExtras = {
        distCode,
        backup: async () => {},
        uploadSellout: () => toast('อัปโหลดยอดขายได้ที่หน้า Dashboard ของระบบ'),
    };

    // ── 2) กันนำเข้าไฟล์ผิดศูนย์ ──────────────────────────────────────────
    const majority = (routeDist) => {
        const n = {};
        Object.values(routeDist || {}).forEach(v => { const s = String(v || '').trim(); if (s) n[s] = (n[s] || 0) + 1; });
        return Object.keys(n).sort((a, b) => n[b] - n[a])[0] || '';
    };
    const wireImport = () => {
        if (typeof SysImport === 'undefined' || !SysImport.run || SysImport._onlineWired) return;
        SysImport._onlineWired = true;
        const orig = SysImport.run.bind(SysImport);
        SysImport.run = async function () {
            const d = SysImport._data;
            const code = majority(d && d.routeDist);
            const cur = window.CENTER_ID || '';
            if (code && cur && code !== cur) {
                const ok = await new Promise(r => {
                    const msg = `ไฟล์นี้เป็นของศูนย์ ${code}\nแต่ตอนนี้เปิดศูนย์ ${cur} อยู่\n\n` +
                        `กด "ยืนยัน" = นำเข้าทับข้อมูลของศูนย์ ${cur} (ข้อมูลจริงที่เซลใช้อยู่)\n` +
                        `ถ้าจะนำเข้าศูนย์ ${code} ให้กด "ยกเลิก" แล้วเลือกศูนย์ ${code} จากหน้าเลือกศูนย์ก่อน`;
                    if (typeof UI !== 'undefined' && UI.showConfirm) UI.showConfirm(msg, () => r(true), () => r(false));
                    else r(confirm(msg));
                });
                if (!ok) return;
            }
            return orig.apply(this, arguments);
        };
    };

    // ✅ NEW (2026-12-16) RPN V1.1.0 "🔄 Sync Cust Master" (Month.applySync) ไม่ผ่าน SysImport.run จึงไม่โดนตัวกันข้างบน —
    // ไฟล์ Master ไม่มี Distributor Code → ดูเลขศูนย์จาก 3 ตัวแรกของ Salesman Code เทียบกับสายในแผน
    // + ร้านในแผนแทบไม่มีในไฟล์เลย = น่าจะผิดไฟล์
    const syncWarning = (d) => {
        const pre = (c) => (/^(\d{3})[A-Z]/i.exec(String(c || '').trim()) || [])[1] || '';
        const routes = (State.db && State.db.routes) || {};
        const mine = new Set(Object.keys(routes).filter(r => r !== UNASSIGNED).map(pre).filter(Boolean));
        if (!mine.size && /^\d{3}$/.test(window.CENTER_ID || '')) mine.add(window.CENTER_ID);
        if (!mine.size || !d || !d.master) return '';
        const here = [...mine].sort().join(' / ');
        const n = {}; let known = 0, other = 0;
        d.master.forEach(g => { const c = pre(g.sales); if (!c) return; known++; n[c] = (n[c] || 0) + 1; if (!mine.has(c)) other++; });
        const top = Object.keys(n).sort((a, b) => n[b] - n[a])[0] || '';
        const out = [];
        if (known && other > known / 2) out.push(`ไฟล์นี้ดูเป็นของศูนย์ ${top}\nแต่ตอนนี้เปิดแผนของศูนย์ ${here} อยู่`);
        const addN = (d.on && d.on.add) ? d.add.filter(g => { const c = pre(g.sales); return c && !mine.has(c); }).length : 0;
        if (addN) out.push(`มีร้านของศูนย์อื่น ${addN.toLocaleString()} ร้าน ที่จะถูกใส่กองรอจัดสายของศูนย์ ${here}`);
        const eN = (d.on && d.on.e && d.e && d.e.routes) ? Object.keys(d.e.routes).filter(r => pre(r) && !mine.has(pre(r))).length : 0;
        if (eN) out.push(`มีสาย E ของศูนย์อื่น ${eN} สาย`);
        const ids = new Set();
        Object.keys(routes).forEach(r => { if (r !== UNASSIGNED) (routes[r] || []).forEach(x => { if (x && !x.inactive) ids.add(String(x.id)); }); });
        let hit = 0; ids.forEach(id => { if (d.master.has(id)) hit++; });
        if (ids.size >= 20 && hit < ids.size * 0.2) out.push(`ร้านในแผน ${ids.size.toLocaleString()} ร้าน เจอในไฟล์แค่ ${hit.toLocaleString()} ร้าน`);
        return out.join('\n\n');
    };
    const wireSync = () => {
        if (!window.Month || typeof Month.applySync !== 'function' || Month.applySync._onlineWired) return;
        const orig = Month.applySync;
        Month.applySync = async function () {
            const d = Month._sync;
            const why = syncWarning(d);
            if (why) {
                const ok = await new Promise(r => UI.showConfirm(`⚠️ ตรวจไฟล์ก่อน Sync\n\n${why}\n\n` +
                    'กด "ยืนยัน" = Sync เข้าแผนจริงที่เปิดอยู่ · ถ้าเลือกไฟล์ผิดให้กด "ยกเลิก"', () => r(true), () => r(false)));
                if (!ok || Month._sync !== d) return;
            }
            return orig.apply(this, arguments);
        };
        Month.applySync._onlineWired = true;
    };

    // ── 3) โหมดฝังในหน้า admin ────────────────────────────────────────────
    if (window.RPN_EMBED) {
        const css = document.createElement('style');
        css.textContent = '#sidebar,#sidebar-overlay,#global-hamburger{display:none!important}';
        document.head.appendChild(css);
    }

    // ── 4) จดการเขียน Firestore ───────────────────────────────────────────
    const bridge = window.RPNBridge = {
        dirty: false,
        go: (page) => { if (typeof Nav !== 'undefined') Nav.go(page); },
        reload: () => location.reload(),
    };
    const mark = () => {
        bridge.dirty = true;
        try { if (window.parent !== window) window.parent.postMessage({ type: 'rpn-write' }, location.origin); } catch (e) {}
    };

    // ── 5) rpnCal — วันที่เข้าเยี่ยมจริงของแต่ละ Day ส่งให้แอปเซล ──────────────
    // วันที่ของ RPN คำนวณซับซ้อน (F1/F2 รายตลาด · รอบสั้นวิ่งซ้ำ +14 วัน · ช่องที่แยก ✂️ · End date ·
    // วันหยุด) — แทนที่จะเขียนสูตรซ้ำในแอปเซล (แล้วเพี้ยนทุกครั้งที่ RPN เปลี่ยน) ให้ RPN คำนวณด้วย
    // Runs.datesOf ตัวเดียวกับที่ใช้ส่งออก DMS แล้วเก็บผลไว้ในเอกสารสาย:
    //   plans/{ym}/routes/{สาย}.rpnCal = { v, ym, sig, days: { 'Day 3': { d: ['2026-10-03', ...], m: 'ชื่อตลาด' } } }
    //   plans/{ym}.rpnCalIndex = { สาย: hash }   (ไว้รู้ว่าสายไหนต้องเขียนใหม่ ไม่ต้องอ่านทุกเอกสารสาย)
    // แอปเซลใช้ rpnCal เฉพาะเมื่อ sig ตรงกับร้านที่โหลดมา (ถ้ามีใครแก้วันของร้านโดยไม่ผ่าน RPN = ไม่ตรง
    // → แอปเซลถอยไปใช้ตัวคำนวณปฏิทินของตัวเองเหมือนเดิม) — hash/sig ต้องตรงกับ RpnCompat ใน sales-app.js
    const hash = (str) => { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
    const sigOf = (stores) => hash((stores || []).filter(s => s && !s.inactive)
        .map(s => String(s.id) + ':' + (s.days || []).slice().sort().join(','))
        .sort().join('|'));
    // ✅ NEW (2026-10-09): ลายนิ้วมือของปฏิทินที่ใช้คำนวณ (override ของสาย › ของเดือน) — แอปเซลเทียบกับปฏิทิน
    // ปัจจุบันของสายก่อนใช้ rpnCal · เคยค้าง: ตั้งปฏิทิน 402C02 พ.ย. ตอน RPN เปิดเดือนอื่นอยู่ (reconcile คำนวณ
    // ใหม่แค่เดือนที่เปิด) แอปเซลจึงยังใช้วันที่ชุดเก่าเพราะร้านไม่เปลี่ยน sig เลยตรง — ต้องตรงกับ RpnCompat.cfgSig
    const CFG_KEYS = ['mode', 'cycleDays', 'anchorType', 'startDay', 'startDayNum', 'anchorWeekday', 'anchorDate',
        'anchorDayNum', 'holidays', 'weeklyHolidays', 'holidayMode', 'mapping', 'weekdayMap',
        'workDays'];   // ✅ (2026-11-16) RPN V1.0.4 "วันทำงานพิเศษ" — แก้แค่ช่องนี้วันที่ก็เปลี่ยน · ต้องตรงกับ RpnCompat._CFG_KEYS (sales-app.js)
    const cfgSig = (c) => {
        c = c || {};
        // workDays (ตัวท้ายสุด) นับเฉพาะเมื่อมีค่า — ปฏิทินที่ไม่มีวันทำงานพิเศษได้ลายนิ้วมือเท่าเดิม (rpnCal เดิมยังใช้ได้)
        const keys = (c.workDays || []).length ? CFG_KEYS : CFG_KEYS.filter(k => k !== 'workDays');
        return hash(JSON.stringify(keys.map(k => {
            let v = c[k];
            if (k === 'holidayMode' && !v) v = 'shift';
            if (Array.isArray(v)) v = v.map(Number).sort((a, b) => a - b);
            else if (v && typeof v === 'object') v = Object.keys(v).sort().map(x => [x, v[x]]);
            return v === undefined ? null : v;
        })));
    };
    const cfgOfRoute = (rt) => ((State.db.routeCal || {})[rt]) || State.db.calendarConfig || null;
    const ROUTE_RE = /^appData\/([^/]+)\/plans\/(\d{4}_\d{2})\/routes\/([^/]+)$/;
    const PLAN_RE  = /^appData\/([^/]+)\/plans\/(\d{4}_\d{2})$/;
    const curYM = () => (typeof App !== 'undefined' && App._currentPlanYM) || '';
    const calReady = () => typeof Runs !== 'undefined' && Runs.datesOf && typeof State !== 'undefined' && State.db && State.db.routes;

    /** rpnCal ของสาย — คำนวณจาก State (ข้อมูลที่ RPN ถืออยู่) · null ถ้าคำนวณไม่ได้ */
    const calPayload = (rt) => {
        const list = State.db.routes[rt];
        if (!Array.isArray(list) || rt === UNASSIGNED) return null;
        try { Runs._memoClear && Runs._memoClear(); } catch (e) {}
        const days = {};
        const set = new Set();
        list.forEach(s => { if (s && !s.inactive) (s.days || []).forEach(d => set.add(d)); });
        for (const d of set) {
            const ds = (Runs.datesOf(rt, d) || []).map(x => Runs._iso(x)).filter(Boolean);
            const m = (typeof RoadMaster !== 'undefined' && RoadMaster.marketName) ? (RoadMaster.marketName(rt, d, list) || '') : '';
            days[d] = { d: ds, m };
        }
        return { v: 1, ym: curYM(), sig: sigOf(list), cfg: cfgSig(cfgOfRoute(rt)), days, at: new Date().toISOString() };
    };
    const calHash = (cal) => cal ? hash(cal.sig + '|' + (cal.cfg || '') + JSON.stringify(cal.days)) : '';

    const cal = { written: {}, index: {}, indexYM: '', done: {}, need: false, busy: false, loading: 0, gen: 0 };

    // ✅ FIX (2026-10-08): App._loadPlan ของ RPN ล้าง State.db.routes แล้วโหลดเดือนใหม่ "ก่อน" ค่อยตั้ง
    // App._currentPlanYM — ช่วงนั้น curYM() ยังเป็นเดือนเก่าแต่ข้อมูลเป็นของเดือนใหม่ (และยังโหลดไม่ครบ)
    // เคยทำให้ reconcile เขียน rpnCal ว่างลงเดือนที่เพิ่งออกจากมา (402 พ.ย. 11 สาย — แอปเซลไม่ใช้เพราะ sig
    // ไม่ตรง) → ระหว่างโหลดห้ามคำนวณ rpnCal เลย และงานที่ค้างข้ามรอบโหลดให้ทิ้ง (เทียบ gen)
    const wrapLoad = () => {
        if (typeof App === 'undefined' || typeof App._loadPlan !== 'function') return setTimeout(wrapLoad, 300);
        if (App._loadPlan._rpnWrapped) return;
        const orig = App._loadPlan;
        // ✅ (2026-12-07) เปิดหน้าวางแผนที่ "เดือนปัจจุบัน" — RPN เปิดตาม centerDoc.currentPlanYM ซึ่งไม่มีใครอัปเดตแล้ว
        // (402 ค้างที่ 2026_09 → เปิดมาเป็น ก.ย. ทุกครั้ง) เฉพาะการโหลดครั้งแรกที่มาจากค่าเริ่มต้นนั้นเท่านั้น
        // กติกาเดียวกับแอปเซล: เดือนนี้ถ้ามีแผน ไม่งั้นแผนล่าสุดที่ไม่เกินเดือนนี้ ไม่งั้นแผนแรกที่มี
        // ไม่ได้เขียน currentPlanYM กลับ — แค่เลือกเดือนที่เปิดดู
        let firstLoad = true;
        const pickOpenYM = (fallback) => {
            const list = ((State.db && State.db.planList) || []).slice().sort();
            if (!list.length) return fallback;
            const now = new Date();
            const today = `${now.getFullYear()}_${String(now.getMonth() + 1).padStart(2, '0')}`;
            if (list.includes(today)) return today;
            const past = list.filter(ym => ym <= today);
            return past.length ? past[past.length - 1] : list[0];
        };
        App._loadPlan = async function (ym, ...rest) {
            if (firstLoad) {
                firstLoad = false;
                const want = pickOpenYM(ym);
                if (want && want !== ym && ym === (State.db && State.db.currentPlanYM)) {
                    App._currentPlanYM = want;
                    ym = want;
                }
            }
            try { bridge.flushSaves && bridge.flushSaves(); } catch (e) {}   // §11: ส่งงานบันทึกที่รออยู่ของเดือนเดิมก่อนล้าง State
            cal.loading++; cal.gen++;
            try { return await orig.call(this, ym, ...rest); }
            finally { cal.loading--; cal.gen++; cal.done = {}; }
        };
        App._loadPlan._rpnWrapped = true;
    };
    wrapLoad();
    const failed = (rt) => !!((State.db._failedRoutes && State.db._failedRoutes[rt]) || (bridge.notLoaded && bridge.notLoaded().includes(rt)));   // §12

    const fs = firebase.firestore;
    const DocProto = fs.DocumentReference && fs.DocumentReference.prototype;
    const origSet = DocProto && DocProto.set;

    // ✅ FIX (2026-10-16): rpnCal ของสายถูกลบ/ไม่ได้แนบ → ต้องลบ entry ใน rpnCalIndex ของเดือนนั้นด้วย
    // ไม่งั้น reconcile เห็น index ตรงกับที่คำนวณได้แล้วข้ามไปตลอด เอกสารสายจึงไม่มี rpnCal ค้างถาวร
    // (เจอ TEST_DAYOFF ธ.ค. 402V05: index มี hash แต่เอกสารไม่มี rpnCal — แอปเซลถอยไปใช้ CalendarCtrl)
    const dropIndex = (ref, m) => {
        if (m[2] === cal.indexYM) { if (cal.index) delete cal.index[m[3]]; delete cal.written[m[3]]; cal.done[m[3]] = false; }
        try {
            const planRef = ref.parent && ref.parent.parent;
            if (planRef && origSet) origSet.call(planRef, { rpnCalIndex: { [m[3]]: fs.FieldValue.delete() } }, { merge: true }).catch(() => {});
        } catch (e) {}
    };
    const noCal = (ref, m, data, opts) => {
        dropIndex(ref, m);
        return (opts && (opts.merge || opts.mergeFields)) ? Object.assign({}, data, { rpnCal: fs.FieldValue.delete() }) : data;
    };
    // บันทึกสาย (เดือนที่เปิดอยู่) → แนบ rpnCal ไปในคำสั่งเขียนเดียวกัน
    const injectCal = (ref, data, opts) => {
        const m = ROUTE_RE.exec(ref.path || '');
        if (!m || !data || !Array.isArray(data.stores) || m[3] === UNASSIGNED || !calReady()) return data;
        if (m[2] !== curYM() || cal.loading) return noCal(ref, m, data, opts);   // เดือนอื่น / กำลังสลับเดือน — คำนวณไม่ได้ ล้างของเดิมกันค้าง
        let c = null;
        try { if (sigOf(data.stores) === sigOf(State.db.routes[m[3]])) c = calPayload(m[3]); } catch (e) { console.warn('[rpnCal]', e); }
        if (c) {
            cal.written[m[3]] = calHash(c);
            // ✅ FIX (2026-10-15): บันทึกสายของ RPN เป็น merge:true → rpnCal ถูกผสมลึก Day ที่ไม่มีร้านแล้วค้างพร้อมวันที่เก่า
            // (402C02 พ.ย. D5) → ใส่คำสั่งลบ Day ที่ไม่อยู่ในชุดใหม่ไปด้วย (เฉพาะคำสั่งที่เป็น merge)
            if (opts && opts.merge) {
                const days = Object.assign({}, c.days);
                for (let i = 1; i <= 62; i++) { const k = 'Day ' + i; if (!(k in days)) days[k] = fs.FieldValue.delete(); }
                return Object.assign({}, data, { rpnCal: Object.assign({}, c, { days }) });
            }
            return Object.assign({}, data, { rpnCal: c });
        }
        // ข้อมูลที่เขียนไม่ใช่ชุดใน State — คำนวณไม่ได้ ล้างของเดิมทิ้งกันแอปเซลใช้วันที่ค้าง
        return noCal(ref, m, data, opts);
    };
    // เขียนปฏิทิน (ของเดือน หรือ override รายสาย) → วันที่ของทุกสายในเดือนนั้นอาจเปลี่ยน
    const touchesCalendar = (ref, data) => {
        if (!data) return false;
        const path = ref.path || '';
        if (PLAN_RE.test(path)) return 'calendarConfig' in data;
        const m = ROUTE_RE.exec(path);
        return !!(m && 'calendarOverride' in data && !Array.isArray(data.stores));
    };

    // ✅ FIX (2026-10-16): ด่านสุดท้ายกันบันทึก "ร้านของสายอื่น" ทับสายนี้ (บัค 402V12 พ.ย. ถูกทับด้วยร้าน 402V01 — ดู §10)
    // ร้านที่จะเขียนลงสาย X เกือบทั้งหมด (≥ 90% ทั้งสองฝั่ง) เป็นชุดเดียวกับที่สาย Y อื่นถืออยู่ในหน่วยความจำ = ผิดแน่
    // (ย้ายร้านข้ามสาย / สร้างสายใหม่จากร้านสายอื่น ร้านจะออกจากสายต้นทางไปแล้ว ชุดจึงไม่ซ้ำกัน)
    const aliasGuard = (ref, data) => {
        try {
            const m = ROUTE_RE.exec((ref && ref.path) || '');
            if (!m || !data || !Array.isArray(data.stores) || m[3] === UNASSIGNED) return '';
            if (typeof State === 'undefined' || !State.db || !State.db.routes || m[2] !== curYM()) return '';
            const act = data.stores.filter(s => s && !s.inactive);
            const ids = new Set(act.map(s => String(s.id)));
            if (ids.size < 5) return '';
            // เจ้าของจริงของชุดร้าน = Salesman Code ที่มากสุด — ตอนสองสายชี้อาร์เรย์เดียวกัน (saveOpen เขียนทั้งคู่)
            // ต้องปล่อยสายเจ้าของผ่าน ไม่งั้นงานที่แก้ในสายนั้นหายไปด้วย
            const tally = {};
            act.forEach(s => { const c = s.salesCode || s.route; if (c) tally[c] = (tally[c] || 0) + 1; });
            const owner = (Object.entries(tally).sort((a, b) => b[1] - a[1])[0] || [])[0];
            if (owner === m[3]) return '';
            // ✅ FIX (2026-11-15): เดิมเทียบเฉพาะสายเจ้าของ (owner) — หลุดกรณีชุดร้านมาจาก "รอจัดสาย" ที่ salesCode ปนกันหลายสาย
            // (406V05 พ.ย. ถูกทับด้วยกองรอจัดสาย 11 ร้าน · owner คำนวณได้ 406V04 จึงไม่เคยเทียบกับกองรอจัดสาย)
            // → เทียบกับทุกสายอื่นในหน่วยความจำ รวมรอจัดสาย
            for (const [rt, list] of Object.entries(State.db.routes)) {
                if (rt === m[3] || !Array.isArray(list)) continue;
                const other = list.filter(s => s && !s.inactive).map(s => String(s.id));
                if (other.length < 5) continue;
                const both = other.filter(id => ids.has(id)).length;
                if (both >= 0.9 * ids.size && both >= 0.9 * other.length) {
                    console.error(`[rpn-online] กันบันทึก: ร้านที่จะเขียนลง ${m[3]} เป็นชุดเดียวกับสาย ${rt} (${both} ร้าน)`);
                    reloadRoute(m[2], m[3]);
                    try { UI.showErrorToast(`⛔ ไม่บันทึก ${m[3]} — ร้านที่จะบันทึกเป็นของสาย ${rt} (หน้าจอสลับสายไม่ตรงกัน) โหลดสาย ${m[3]} จาก server ใหม่แล้ว`); } catch (e) {}
                    return `ไม่บันทึก ${m[3]}: ร้านเป็นชุดเดียวกับสาย ${rt}`;
                }
            }
        } catch (e) { console.warn('[aliasGuard]', e); }
        return '';
    };
    // App.saveDB ของ RPN ทำ State.db.routes[สายที่แก้] = State.stores ก่อนเขียน → หน่วยความจำของสายนั้นเสียไปแล้ว ต้องโหลดคืนจาก server
    const reloadRoute = (ym, rt) => {
        App.planRoutesCol(ym).doc(rt).get({ source: 'server' }).then(d => {
            if (curYM() !== ym) return;
            State.db.routes[rt] = d.exists ? (d.data().stores || []) : [];
            try { if (typeof MultiRoute !== 'undefined' && MultiRoute.rebuild) MultiRoute.rebuild(); } catch (e) {}
            try { Runs._memoClear && Runs._memoClear(); UI.render(); } catch (e) {}
        }).catch(e => console.warn('[aliasGuard] reload', e));
    };

    // ✅ FIX (2026-10-16): RPN ใส่ค่า undefined ในร้าน (เช่น removed.js: wasPlan.fqs / wasPlan.runOf ของร้านที่ไม่มีค่านั้น)
    // local-firebase.js ของ RPN ยอม แต่ Firestore จริงปฏิเสธทั้งคำสั่ง ("Unsupported field value: undefined")
    // → ปุ่ม "เอาออกจากแผน" บันทึกไม่ได้เงียบ ๆ (เจอ 402 พ.ย. 109 ร้าน) · ตัด key ที่เป็น undefined ออกก่อนเขียน stores
    const stripUndef = (v) => {
        if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) { if (v[i] === undefined) v[i] = null; else stripUndef(v[i]); } }
        else if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
            Object.keys(v).forEach(k => { if (v[k] === undefined) delete v[k]; else stripUndef(v[k]); });
        }
        return v;
    };
    // ✅ NEW (2026-10-17, ผู้ใช้ขอ): ร้านที่จัดลงวันแล้วแต่ยังไม่มีชื่อตลาด (ร้านเปิดใหม่จากกองรอจัดสาย / ซิงก์ Master)
    // → ใช้ชื่อตลาดของวันนั้น (ชื่อที่ร้านอื่นในวันเดียวกันของสายนี้ใช้มากที่สุด) ทำทุกครั้งที่บันทึกเอกสารสาย
    // ไม่แตะร้านที่มีชื่อตลาดอยู่แล้ว · วันที่ยังไม่มีร้านไหนมีชื่อ = ปล่อยว่างไว้
    const fillMarket = (stores) => {
        const tally = {};
        stores.forEach(s => {
            if (!s || s.inactive || !s.marketName) return;
            (s.days || []).forEach(d => { const t = tally[d] || (tally[d] = {}); t[s.marketName] = (t[s.marketName] || 0) + 1; });
        });
        const top = (d) => { const t = tally[d]; return t ? Object.entries(t).sort((a, b) => b[1] - a[1])[0][0] : ''; };
        let n = 0;
        stores.forEach(s => {
            if (!s || s.inactive || s.marketName || !(s.days || []).length) return;
            const name = s.days.map(top).find(Boolean);
            if (name) { s.marketName = name; n++; }
        });
        return n;
    };

    // ✅ FIX (2026-10-16): Geo Tree (geo-tree.js) เก็บ cust[รหัสร้าน] = [[Node, วันเริ่ม, วันจบ], ...] = array ซ้อน array
    // local-firebase.js ยอม แต่ Firestore จริงไม่รองรับ (และเดิม firestore.rules ไม่มีกฎของ meta/ เลย) → นำเข้า Geo Tree
    // ออนไลน์ไม่สำเร็จ ส่งออก DMS ถูกบล็อกเมื่อมีร้านอยู่สายที่ไม่ตรง Salesman Code
    // → ตอนเขียน แปลงแต่ละรายการเป็นข้อความ "Node\tวันเริ่ม\tวันจบ" · ตอนอ่านแปลงกลับ (geo-tree.js เห็นรูปเดิม)
    const GEO_RE = /^appData\/[^/]+\/meta\/geoTree$/;
    const geoEncode = (data) => {
        if (!data || !data.cust || typeof data.cust !== 'object' || data._enc) return data;
        const cust = {};
        Object.keys(data.cust).forEach(c => {
            const v = data.cust[c];
            cust[c] = Array.isArray(v) ? v.map(x => Array.isArray(x) ? x.map(y => y == null ? '' : String(y)).join('\t') : String(x)) : v;
        });
        return Object.assign({}, data, { cust, _enc: 'tsv1' });
    };
    const geoDecode = (data) => {
        if (!data || data._enc !== 'tsv1' || !data.cust) return data;
        const cust = {};
        Object.keys(data.cust).forEach(c => {
            const v = data.cust[c];
            cust[c] = Array.isArray(v) ? v.map(x => typeof x === 'string' ? x.split('\t') : x) : v;
        });
        const out = Object.assign({}, data, { cust });
        delete out._enc;
        return out;
    };
    if (DocProto && typeof DocProto.get === 'function' && !DocProto.get._rpnGeo) {
        const origGet = DocProto.get;
        DocProto.get = function () {
            const p = origGet.apply(this, arguments);
            if (!GEO_RE.test(this.path || '')) return p;
            return Promise.resolve(p).then(snap => (snap && snap.exists) ? {
                exists: true, id: snap.id, ref: snap.ref, metadata: snap.metadata,
                data: () => geoDecode(snap.data()), get: (f) => geoDecode(snap.data())[f],
            } : snap);
        };
        DocProto.get._rpnGeo = true;
    }

    if (DocProto) {
        ['set', 'update', 'delete'].forEach(n => {
            const orig = DocProto[n];
            if (typeof orig !== 'function' || orig._rpnWrapped) return;
            DocProto[n] = function (data, opts) {
                if (n !== 'delete') { const why = aliasGuard(this, data); if (why) return Promise.reject(new Error(why)); }
                if (n === 'set' && GEO_RE.test(this.path || '')) data = geoEncode(data);
                if (n === 'set' && data && Array.isArray(data.stores)) {
                    const rm = ROUTE_RE.exec(this.path || '');
                    if (rm && rm[3] !== UNASSIGNED) { try { fillMarket(data.stores); } catch (e) { console.warn('[fillMarket]', e); } }
                }
                mark();
                // ตัด undefined ทุกคำสั่งเขียนใต้ appData/ (เดิมเฉพาะ stores ของเอกสารสาย) — เอกสารแผน/ศูนย์ก็โดนปฏิเสธทั้งคำสั่งได้เหมือนกัน
                if (n !== 'delete' && data && typeof data === 'object' && /^appData\//.test(this.path || '')) stripUndef(data);
                if (n === 'set') data = injectCal(this, data, opts);
                const p = (n === 'delete') ? orig.call(this) : orig.call(this, data, opts);
                if (n !== 'delete' && touchesCalendar(this, data)) {
                    Promise.resolve(p).then(() => { cal.need = true; cal.done = {}; }).catch(() => {});
                } else if (n === 'set' && ROUTE_RE.test(this.path || '')) cal.need = true;
                return p;
            };
            DocProto[n]._rpnWrapped = true;
        });
    }
    [[fs.CollectionReference && fs.CollectionReference.prototype, ['add']],
     [fs.WriteBatch && fs.WriteBatch.prototype, ['commit']]].forEach(([proto, names]) => {
        if (!proto) return;
        names.forEach(n => {
            const orig = proto[n];
            if (typeof orig !== 'function' || orig._rpnWrapped) return;
            proto[n] = function () { mark(); return orig.apply(this, arguments); };
            proto[n]._rpnWrapped = true;
        });
    });

    // reconcile: สายที่โหลดแล้วในเดือนที่เปิดอยู่ ถ้า rpnCal ที่คำนวณได้ไม่ตรงกับ index → เขียนใหม่ (เฉพาะสายนั้น)
    const reconcile = async () => {
        if (cal.busy || !calReady() || !origSet) return;
        const ym = curYM();
        if (!ym) return;
        if (window.PlanLock && PlanLock.isLocked(ym)) return;                          // เดือนที่ล็อก (../plan-lock.js) — ไม่เขียน
        const loader = document.getElementById('loader');
        if (loader && loader.style.display && loader.style.display !== 'none') return;   // กำลังโหลด/ประมวลผล — รอก่อน
        if (cal.loading) return;                                                        // กำลังสลับ/โหลดเดือน (ดู wrapLoad)
        const routes = Object.keys(State.db.routes).filter(r => r !== UNASSIGNED && Array.isArray(State.db.routes[r]) && !failed(r));
        if (cal.indexYM !== ym) { cal.indexYM = ym; cal.index = null; cal.done = {}; cal.written = {}; }
        const todo = routes.filter(r => cal.need || !cal.done[r]);
        if (!todo.length) return;
        cal.busy = true;
        const gen0 = cal.gen;
        const still = () => cal.gen === gen0 && !cal.loading && curYM() === ym;          // ข้อมูลยังเป็นของเดือนนี้ชุดเดิมอยู่ไหม
        try {
            const planRef = App.planRef(ym);
            if (!cal.index) {
                const snap = await planRef.get();
                const idx = Object.assign({}, (snap.exists && snap.data().rpnCalIndex) || {});
                // ✅ FIX (2026-10-16): index ที่ค้างจากก่อนมี dropIndex — สายที่เอกสารไม่มี rpnCal (หรือไม่มี cfg = รุ่นก่อน 2026-10-09)
                // ให้ถือว่ายังไม่ได้เขียน (อ่านเอกสารสายครั้งเดียวต่อการเปิดเดือน ไม่เขียนถ้าไม่จำเป็น)
                await Promise.all(routes.filter(r => idx[r]).map(async (r) => {
                    try {
                        const d = await App.planRoutesCol(ym).doc(r).get();
                        const rc = d.exists && d.data().rpnCal;
                        if (!rc || !rc.cfg || !rc.days) delete idx[r];
                    } catch (e) {}
                }));
                if (!still()) return;
                cal.index = idx;
            }
            cal.need = false;
            let changed = false;
            for (const rt of todo) {
                if (!still()) return;
                const c = calPayload(rt);
                cal.done[rt] = true;
                if (!c) continue;
                const h = calHash(c);
                if (cal.index[rt] === h) continue;
                if (cal.written[rt] !== h) {
                    // ✅ FIX (2026-10-09): เทียบกับเอกสารสายบน server ก่อนเขียนเสมอ — เคยเขียน rpnCal ของ 402V08 พ.ย.
                    // จากข้อมูลเดือน ก.ย. ที่ยังค้างใน State ระหว่างสลับเดือน (ตัวกันช่วงโหลดใน wrapLoad ไม่พอ เพราะ
                    // โมดูลอื่นของ RPN ยังแตะ State.db.routes ได้) — ไม่ตรง = ข้ามไว้ รอบหน้าค่อยลองใหม่
                    let srv = null;
                    try { srv = await App.planRoutesCol(ym).doc(rt).get({ source: 'server' }); } catch (e) { srv = null; }
                    if (!srv || !srv.exists || sigOf(srv.data().stores) !== c.sig || !still()) { cal.done[rt] = false; continue; }
                    // ✅ FIX (2026-10-15): mergeFields = แทนที่ rpnCal ทั้งก้อน (merge:true เดิมผสมลึก Day ที่หายไปแล้วจึงค้าง)
                    await origSet.call(App.planRoutesCol(ym).doc(rt), { rpnCal: c }, { mergeFields: ['rpnCal'] });
                }
                cal.written[rt] = h;
                cal.index[rt] = h;
                changed = true;
            }
            if (changed && still()) await origSet.call(planRef, { rpnCalIndex: cal.index }, { merge: true });
        } catch (e) {
            console.warn('[rpnCal] reconcile', e);
        } finally {
            cal.busy = false;
        }
    };
    bridge.reconcileCal = reconcile;

    // ── 6) แถบบอกว่าเดือนที่เปิดอยู่ถูกล็อก (../plan-lock.js) — แก้บนจอได้แต่บันทึกไม่ได้ จึงต้องบอกให้เห็นตลอด ──
    const lockBanner = () => {
        const ym = curYM();
        const on = !!(ym && window.PlanLock && PlanLock.isLocked(ym));
        let el = document.getElementById('rpn-lock-banner');
        if (!on) { if (el) el.remove(); return; }
        if (!el) {
            el = document.createElement('div');
            el.id = 'rpn-lock-banner';
            el.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:9998;background:#991b1b;color:#fff;' +
                'padding:6px 16px;border-radius:999px;font-size:12px;font-weight:800;box-shadow:0 4px 14px rgba(0,0,0,.25);pointer-events:none;';
            document.body.appendChild(el);
        }
        el.textContent = `🔒 แผนเดือน ${PlanLock.label(ym)} ล็อกอยู่ — ดูได้อย่างเดียว การแก้ไขจะไม่ถูกบันทึก`;
    };

    // ── 7) อนุมัติคำขอ "จัดลำดับตลาด" จากแอปเซล (moveRequests type 'reorder') ──────────────
    // หน้า admin (MoveRequestAdmin ใน ../index.html) เรียก RPNBridge.applyReorder(req) — ทำใน RPN เพื่อให้
    // rpnCal (วันที่ของแอปเซล) คำนวณใหม่ด้วย Runs ทันทีตอนบันทึก (injectCal) และตรงกับไฟล์ DMS ที่ส่งออกจาก RPN
    // ไม่ใช้ Reorder.apply ของ RPN ตรง ๆ เพราะ (1) หาครึ่งรอบจากความยาวรอบของศูนย์ ไม่ใช่ของสาย และ
    // (2) ไม่ย้าย fqs/fqRun/vd ตามตลาด — ตรรกะที่เหลือยึดตาม reorder.js: ร้าน + ลำดับคิว + ข้อมูลรายตลาด
    // ไปทั้งกลุ่ม · CY อยู่กับช่องวัน (กติกา AS&D) · req.map = { 'Day เดิม': 'Day ใหม่' } (sales-app.js คำนวณ
    // รวมครึ่งหลังของสาย F2 มาแล้ว) ต้องเป็นการสับตำแหน่งในชุดเดิม (ทุกช่องปลายทางมีเจ้าของเดียว)
    const dn = (d) => parseInt(String(d || '').replace(/\D/g, ''), 10) || 0;
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    bridge.ready = () => {
        try {
            const loader = document.getElementById('loader');
            return !!(curYM() && calReady() && !cal.loading && (!loader || !loader.style.display || loader.style.display === 'none'));
        } catch (e) { return false; }
    };
    /** "402V01 D04 บ้านไร่" → เลขวันในชื่อเปลี่ยนตาม map (คงจำนวนหลักเดิม) — ไม่มีเลขวันในชื่อ = ไม่แตะ
     *  ✅ FIX (2026-10-09): แก้เฉพาะเมื่อเลขในชื่อ "ตรงกับช่องเดิมของร้านนั้น" — สายที่ชื่อเหลื่อมอยู่แล้ว
     *  (402V09 พ.ย.: ช่อง D20 ชื่อ "D21 หนองตากยา") เคยโดนแก้ผิดทั้งที่ร้านไม่ได้ย้าย */
    const renameDay = (name, map, oldDays) => String(name || '').replace(/D(\d{1,2})(?!\d)/, (all, n) => {
        const k = 'Day ' + parseInt(n, 10);
        if (!(oldDays || []).includes(k)) return all;
        const to = map[k];
        if (!to) return all;
        const v = String(dn(to));
        return 'D' + (n.length >= 2 ? v.padStart(2, '0') : v);
    });
    bridge.applyReorder = async (req) => {
        const route = req && req.route, ym = req && req.ym, map = (req && req.map) || {};
        if (!route || !ym) return { ok: false, msg: 'คำขอไม่ครบ (ไม่มีสายหรือเดือน)' };
        if (window.PlanLock && PlanLock.isLocked(ym)) return { ok: false, msg: PlanLock.message(ym) };
        const from = Object.keys(map), to = from.map(k => map[k]);
        if (!from.length) return { ok: false, msg: 'คำขอนี้ไม่ได้ย้ายตลาดไหนเลย' };
        if (new Set(to).size !== to.length || to.some(t => !from.includes(t))) return { ok: false, msg: 'ลำดับในคำขอไม่สมบูรณ์ (ช่องปลายทางซ้ำหรือหาย)' };

        if (curYM() !== ym) {
            if (!(State.db.planList || []).includes(ym)) return { ok: false, msg: 'ไม่มีแผนเดือน ' + ym + ' ในศูนย์นี้' };
            await App.switchPlan(ym);
        }
        for (let i = 0; i < 80 && !(Array.isArray(State.db.routes[route]) && bridge.ready()); i++) await sleep(250);
        const arr = State.db.routes[route];
        if (!Array.isArray(arr)) return { ok: false, msg: 'ไม่พบสาย ' + route + ' ในแผนเดือนนี้' };
        // ✅ FIX (2026-10-09): ห้ามสลับบนข้อมูลในหน่วยความจำ — หลังสลับเดือน RPN อาจถือข้อมูลจากแคช IndexedDB
        // ของเบราว์เซอร์ (เก่ากว่า server) อยู่หลายวินาที เคยทำให้ 402V09 พ.ย. ถูกสลับบนข้อมูลเก่าแล้วบันทึกทับ
        // ของใหม่บน server → อ่านเอกสารสายจาก server ตรง ๆ ก่อนเสมอ แล้วใช้ชุดนั้นแทนของในหน่วยความจำ
        let fresh;
        try { fresh = await App.planRoutesCol(ym).doc(route).get({ source: 'server' }); }
        catch (e) { return { ok: false, msg: 'อ่านแผนล่าสุดจาก server ไม่ได้ (' + (e.code || e.message) + ') — ตรวจอินเทอร์เน็ตแล้วลองใหม่' }; }
        if (!fresh.exists) return { ok: false, msg: 'ไม่พบสาย ' + route + ' บน server' };
        const serverStores = fresh.data().stores || [];
        if (sigOf(serverStores) !== sigOf(arr) || serverStores.length !== arr.length) {
            arr.length = 0;
            serverStores.forEach(s => arr.push(s));                     // แทนที่ในอาร์เรย์เดิม (State.stores อาจชี้อาร์เรย์นี้อยู่)
        }
        if (req.basisSig && req.basisSig !== sigOf(arr) && !req.force) return { ok: false, stale: true, msg: 'แผนสายนี้ถูกแก้หลังจากส่งคำขอ' };

        try { if (window.EditHistory) EditHistory.mark('จัดลำดับตลาดตามคำขอ ' + route); } catch (e) {}
        const cyBySlot = {};
        arr.forEach(s => (s.days || []).forEach(d => {
            const c = (s.cys && s.cys[d]) || ((s.days || []).length === 1 ? s.cy : '');
            if (c && !cyBySlot[d]) cyBySlot[d] = c;
        }));
        const remapKeys = (o) => {
            if (!o || typeof o !== 'object') return o;
            const n = {};
            Object.keys(o).forEach(k => { n[map[k] || k] = o[k]; });
            return n;
        };
        arr.forEach(s => {
            if (s.runOf) Object.values(s.runOf).forEach(r => { if (r && r.src && map[r.src]) r.src = map[r.src]; });
            // ร้าน "ออกจากแผน" จำวันเดิมไว้ใน wasPlan (removed.js ใช้ตอนดึงกลับ) — ต้องย้ายตามตลาดด้วย
            if (s.wasPlan && Array.isArray(s.wasPlan.days)) {
                s.wasPlan.days = s.wasPlan.days.map(d => map[d] || d);
                if (s.wasPlan.seqs) s.wasPlan.seqs = remapKeys(s.wasPlan.seqs);
            }
            const old = s.days || [];
            if (!old.length) return;
            s.days = old.map(d => map[d] || d).sort((a, b) => dn(a) - dn(b));
            ['seqs', 'fqs', 'fqRun', 'vd'].forEach(k => { if (s[k]) s[k] = remapKeys(s[k]); });
            const nc = {};
            s.days.forEach(t => { if (cyBySlot[t]) nc[t] = cyBySlot[t]; });
            if (s.cys || Object.keys(nc).length) { s.cys = nc; s.cy = nc[s.days[0]] || ''; }
            if (s.marketName) s.marketName = renameDay(s.marketName, map, old);
        });
        let ptsChanged = false;
        const pts = State.db.cyPoints && State.db.cyPoints[route];
        if (pts && from.some(k => pts[k])) { State.db.cyPoints[route] = remapKeys(pts); ptsChanged = true; }

        rl.allow.add(App.planRoutesCol(ym).doc(route).path);           // เซลขอเอง — อนุมัติได้แม้สายยืนยันแล้ว (§14) และล้างการยืนยันให้เซลยืนยันใหม่
        await App.planRoutesCol(ym).doc(route).set({
            stores: arr,
            confirmedBy: firebase.firestore.FieldValue.delete(),
            confirmedAt: firebase.firestore.FieldValue.delete(),
        }, { merge: true });
        if (ptsChanged) await App.dbRef.set({ cyPoints: State.db.cyPoints }, { merge: true });
        try { Runs.bump && Runs.bump(); } catch (e) {}
        try { if (typeof MultiRoute !== 'undefined' && MultiRoute.rebuild) MultiRoute.rebuild(); } catch (e) {}
        try { UI.render(); } catch (e) {}
        return { ok: true, moved: from.length };
    };

    // ── 7b) เซลหยุด 1 วัน → แบ่งร้านของวันนั้นไปวันทำงานก่อนหน้า/ถัดไปของสายเดียวกัน (เพิ่ม 2026-10-13) ────
    // หน้า admin (DayOffUI ใน ../index.html) เรียก dayOffPreview → ให้ผู้ใช้ปรับกลุ่มบนแผนที่ → applyDayOff
    // ย้ายใน "แผนจริง" (days/seqs ของร้าน) ไม่ใช่ข้อยกเว้นแบบ HolidayException เดิมของ RPN (ใช้ได้แค่โหมด weekday
    // ทั้งศูนย์ และไม่ไปถึงไฟล์ DMS) → วันที่ของแอปเซล (rpnCal) และ DMS ตรงกันเสมอ
    // วันที่ของแต่ละ Day มาจาก Runs.datesOf ตัวเดียวกับ DMS · ข้อมูลสายอ่านจาก server ก่อนเสมอ (เหมือน applyReorder)
    const openRoute = async (route, ym) => {
        if (curYM() !== ym) {
            if (!(State.db.planList || []).includes(ym)) return { ok: false, msg: 'ไม่มีแผนเดือน ' + ym + ' ในศูนย์นี้' };
            await App.switchPlan(ym);
        }
        for (let i = 0; i < 80 && !(Array.isArray(State.db.routes[route]) && bridge.ready()); i++) await sleep(250);
        const arr = State.db.routes[route];
        if (!Array.isArray(arr)) return { ok: false, msg: 'ไม่พบสาย ' + route + ' ในแผนเดือนนี้' };
        let fresh;
        try { fresh = await App.planRoutesCol(ym).doc(route).get({ source: 'server' }); }
        catch (e) { return { ok: false, msg: 'อ่านแผนล่าสุดจาก server ไม่ได้ (' + (e.code || e.message) + ')' }; }
        if (!fresh.exists) return { ok: false, msg: 'ไม่พบสาย ' + route + ' บน server' };
        const serverStores = fresh.data().stores || [];
        if (sigOf(serverStores) !== sigOf(arr) || serverStores.length !== arr.length) {
            arr.length = 0;
            serverStores.forEach(s => arr.push(s));
        }
        // ✅ FIX (2026-10-13): ปฏิทินที่ Runs ใช้ต้องเป็นของ server ด้วย — State.db.routeCal (override รายสาย) และ
        // State.db.calendarConfig ในหน่วยความจำของ RPN ค้างได้ (เจอจริง: 402V05 พ.ย. ในเครื่องผู้ใช้คิดว่า 14 พ.ย. = D13
        // ตามปฏิทินศูนย์ ทั้งที่สายตั้งปฏิทินเฉพาะไว้ = D16) → วันที่เซลหยุดชี้ผิดตลาด ย้ายร้านผิดชุด
        try {
            const ov = fresh.data().calendarOverride || null;
            if (!State.db.routeCal) State.db.routeCal = {};
            if (ov) State.db.routeCal[route] = ov; else delete State.db.routeCal[route];
            const ps = await App.planRef(ym).get({ source: 'server' });
            if (ps.exists && ps.data().calendarConfig) State.db.calendarConfig = ps.data().calendarConfig;
        } catch (e) { return { ok: false, msg: 'อ่านปฏิทินล่าสุดจาก server ไม่ได้ (' + (e.code || e.message) + ')' }; }
        try { Runs._memoClear && Runs._memoClear(); Runs.bump && Runs.bump(); } catch (e) {}
        try { if (window.DayDate && DayDate._clear) DayDate._clear(); } catch (e) {}
        return { ok: true, arr, cal: fresh.data().calendarOverride ? 'route' : 'plan' };
    };
    /** { 'YYYY-MM-DD': ['Day 3', ...] } ของสายนี้ในเดือนที่เปิดอยู่ */
    const dateDays = (route, arr) => {
        const set = new Set();
        arr.forEach(s => { if (s && !s.inactive) (s.days || []).forEach(d => set.add(d)); });
        const out = {};
        set.forEach(d => (Runs.datesOf(route, d) || []).map(x => Runs._iso(x)).filter(Boolean)
            .forEach(iso => { (out[iso] = out[iso] || []).push(d); }));
        return out;
    };
    bridge.dayOffPreview = async ({ route, ym, date }) => {
        if (!route || !ym || !date) return { ok: false, msg: 'ข้อมูลไม่ครบ (สาย / เดือน / วันที่)' };
        if (window.PlanLock && PlanLock.isLocked(ym)) return { ok: false, msg: PlanLock.message(ym) };
        { const m = await routeLockMsg(ym, route); if (m) return { ok: false, msg: m }; }
        const o = await openRoute(route, ym);
        if (!o.ok) return o;
        const arr = o.arr;
        const map = dateDays(route, arr);
        const here = (map[date] || []).sort((a, b) => dn(a) - dn(b));
        if (!here.length) return { ok: false, msg: `วันที่ ${date} สาย ${route} ไม่มีตลาดวิ่งอยู่แล้ว (วันหยุดหรือไม่มีแผน)` };
        if (here.length > 1) return { ok: false, msg: `วันที่ ${date} มีหลายตลาดวิ่งพร้อมกัน (${here.join(', ')}) — แบ่งอัตโนมัติไม่ได้ ให้ย้ายใน RPN เอง` };
        const day = here[0];
        // ด่านกันอีกชั้น: ถ้าบน server มี rpnCal ที่ยังตรงกับร้าน + ปฏิทินปัจจุบัน (= ที่แอปเซลใช้อยู่) ต้องบอกวันเดียวกัน
        try {
            const sv = (await App.planRoutesCol(ym).doc(route).get({ source: 'server' })).data() || {};
            const rc = sv.rpnCal;
            if (rc && rc.days && rc.sig === sigOf(arr) && rc.cfg && rc.cfg === cfgSig(cfgOfRoute(route))) {
                const sales = Object.keys(rc.days).filter(k => (rc.days[k].d || []).includes(date));
                if (sales.length && !sales.includes(day))
                    return { ok: false, msg: `วันที่ ${date} คำนวณได้ ${day} แต่ปฏิทินเซลบอก ${sales.join(', ')} — ไม่ตรงกัน หยุดไว้ก่อน (ปิดแล้วเปิดหน้า admin ใหม่แล้วลองอีกครั้ง)` };
            }
        } catch (e) { /* อ่านไม่ได้ = ข้ามด่านนี้ ข้อมูลหลักอ่านจาก server แล้ว */ }
        const all = Object.keys(map).filter(k => k.slice(0, 7) === date.slice(0, 7)).sort();
        const others = all.filter(k => k !== date && !map[k].includes(day));
        const before = others.filter(k => k < date), after = others.filter(k => k > date);
        const pick = (k) => k ? { date: k, day: map[k].slice().sort((a, b) => dn(a) - dn(b))[0], also: map[k].length > 1 ? map[k] : null } : null;
        const prev = pick(before[before.length - 1]), next = pick(after[0]);
        if (!prev && !next) return { ok: false, msg: 'ไม่มีวันทำงานอื่นในเดือนนี้ให้ย้ายไป' };
        const dayDates = all.filter(k => map[k].includes(day));
        const seqOf = (s) => (s.seqs && s.seqs[day]) || 9999;
        const stores = arr.filter(s => s && !s.inactive && (s.days || []).includes(day)).sort((a, b) => seqOf(a) - seqOf(b))
            .map(s => ({ id: s.id, name: s.name || '', lat: s.lat, lng: s.lng, seq: seqOf(s), days: (s.days || []).slice() }));
        // จุดกลางของร้านในวันก่อนหน้า/ถัดไป — หน้า admin ใช้แบ่งร้านตามระยะทางเป็นค่าเริ่มต้น
        const centroid = (d) => {
            if (!d) return null;
            const pts = arr.filter(s => s && !s.inactive && (s.days || []).includes(d) && isFinite(s.lat) && isFinite(s.lng) && s.lat && s.lng);
            if (!pts.length) return null;
            return { lat: pts.reduce((a, s) => a + +s.lat, 0) / pts.length, lng: pts.reduce((a, s) => a + +s.lng, 0) / pts.length };
        };
        if (prev) prev.center = centroid(prev.day);
        if (next) next.center = centroid(next.day);
        // ร้านเดิมของวันก่อนหน้า/ถัดไป — แผนที่ฝั่ง admin วาดเป็นจุดจาง ๆ ให้เห็นว่าตลาดของวันนั้นอยู่ตรงไหน
        const ptsOf = (d) => !d ? [] : arr.filter(s => s && !s.inactive && (s.days || []).includes(d) && !(s.days || []).includes(day)
            && isFinite(s.lat) && isFinite(s.lng) && s.lat && s.lng).map(s => ({ name: s.name || '', lat: +s.lat, lng: +s.lng }));
        if (prev) prev.stores = ptsOf(prev.day);
        if (next) next.stores = ptsOf(next.day);
        return {
            ok: true, route, ym, date, day, dayDates, prev, next, stores, calSource: o.cal,
            market: (RoadMaster.marketName && RoadMaster.marketName(route, day, arr)) || '',
            prevMarket: prev && RoadMaster.marketName ? (RoadMaster.marketName(route, prev.day, arr) || '') : '',
            nextMarket: next && RoadMaster.marketName ? (RoadMaster.marketName(route, next.day, arr) || '') : '',
            basisSig: sigOf(arr),
        };
    };
    /** moves = { storeId: 'Day ปลายทาง' } — ร้านที่ไม่อยู่ใน moves คงอยู่ที่ day เดิม */
    bridge.applyDayOff = async ({ route, ym, day, date, moves, basisSig, label }) => {
        if (!route || !ym || !day || !moves) return { ok: false, msg: 'ข้อมูลไม่ครบ' };
        if (window.PlanLock && PlanLock.isLocked(ym)) return { ok: false, msg: PlanLock.message(ym) };
        { const m = await routeLockMsg(ym, route); if (m) return { ok: false, msg: m }; }
        const o = await openRoute(route, ym);
        if (!o.ok) return o;
        const arr = o.arr;
        if (basisSig && basisSig !== sigOf(arr)) return { ok: false, stale: true, msg: 'แผนสายนี้ถูกแก้ระหว่างที่ตรวจสอบ — กด "ตรวจสอบ" ใหม่' };
        try { if (window.EditHistory) EditHistory.mark(label || ('เซลหยุด แบ่งร้าน ' + route + ' ' + day)); } catch (e) {}
        const PER_DAY = ['cys', 'fqs', 'fqRun', 'vd', 'runOf'];
        const moving = new Set(Object.keys(moves).map(String));
        const peerOf = (t) => arr.find(p => p && !p.inactive && !moving.has(String(p.id)) && (p.days || [])[0] === t)
            || arr.find(p => p && !p.inactive && !moving.has(String(p.id)) && (p.days || []).includes(t));
        const nextSeq = {};
        const seqStart = (t) => {
            if (!(t in nextSeq)) nextSeq[t] = arr.reduce((m, p) => Math.max(m, (p.days || []).includes(t) && p.seqs && p.seqs[t] ? p.seqs[t] : 0), 0);
            return ++nextSeq[t];
        };
        const seqOf = (s) => (s.seqs && s.seqs[day]) || 9999;
        let moved = 0; const skipped = [];
        const log = [];      // จำค่าเดิมไว้คืนทีหลัง (restoreDayOff / ตอนคัดลอกแผนไปเดือนใหม่)
        arr.filter(s => s && moving.has(String(s.id)) && (s.days || []).includes(day)).sort((a, b) => seqOf(a) - seqOf(b)).forEach(s => {
            const t = moves[s.id] || moves[String(s.id)];
            if (!t || t === day) return;
            if ((s.days || []).includes(t)) { skipped.push(s.name || s.id); return; }   // อยู่วันปลายทางอยู่แล้ว (F2) — ไม่ย้าย
            const pd = {};
            PER_DAY.forEach(k => { if (s[k] && typeof s[k] === 'object' && s[k][day] !== undefined) pd[k] = s[k][day]; });
            log.push({ id: s.id, to: t, seq: (s.seqs && s.seqs[day]) || null, mk: s.marketName || '', pd });
            const peer = peerOf(t);
            s.days = s.days.filter(d => d !== day).concat(t).sort((a, b) => dn(a) - dn(b));
            if (!s.seqs) s.seqs = {};
            delete s.seqs[day];
            s.seqs[t] = seqStart(t);
            PER_DAY.forEach(k => {
                if (!s[k] || typeof s[k] !== 'object') return;
                delete s[k][day];
                if (peer && peer[k] && peer[k][t] !== undefined) s[k][t] = JSON.parse(JSON.stringify(peer[k][t]));
            });
            if (s.cys && typeof s.cys === 'object') s.cy = s.cys[s.days[0]] || s.cy || '';
            if (s.days.length === 1 && peer && peer.marketName) s.marketName = peer.marketName;
            moved++;
        });
        if (!moved) return { ok: false, msg: 'ไม่มีร้านที่ย้ายได้' + (skipped.length ? ` (${skipped.length} ร้านอยู่วันปลายทางอยู่แล้ว)` : '') };
        let by = '';
        // Auth (../auth.js) ประกาศเป็น const ระดับบนสุด — ไม่อยู่บน window
        try { const ss = (typeof Auth !== 'undefined' && Auth.getSession) ? Auth.getSession() : null; by = (ss && (ss.displayName || ss.username)) || ''; } catch (e) {}
        // plans/{ym}/routes/{สาย}.dayOffs = [{ rid, date, day, at, by, moves:[{ id, to, seq, mk, pd }] }]
        const rec = JSON.parse(JSON.stringify({ rid: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), date: date || '', day, at: new Date().toISOString(), by, moves: log }));
        await App.planRoutesCol(ym).doc(route).set({
            stores: arr,
            dayOffs: firebase.firestore.FieldValue.arrayUnion(rec),
            confirmedBy: firebase.firestore.FieldValue.delete(),
            confirmedAt: firebase.firestore.FieldValue.delete(),
        }, { merge: true });
        afterSave();
        return { ok: true, moved, skipped, rid: rec.rid };
    };
    const afterSave = () => {
        try { Runs.bump && Runs.bump(); } catch (e) {}
        try { if (typeof MultiRoute !== 'undefined' && MultiRoute.rebuild) MultiRoute.rebuild(); } catch (e) {}
        try { UI.render(); } catch (e) {}
    };

    /** คืนร้านของรายการเซลหยุด rec กลับวันเดิม (แก้ arr ในที่) — ร้านที่ถูกแก้ต่อหลังแบ่ง (ไม่อยู่วันปลายทางแล้ว
     *  หรือกลับไปอยู่วันเดิมเองแล้ว / ออกจากแผน / หายจากสาย) ข้ามไว้ ไม่เดา */
    const restoreRec = (arr, rec) => {
        const PER_DAY = ['cys', 'fqs', 'fqRun', 'vd', 'runOf'];
        let restored = 0; const skipped = [];
        (rec.moves || []).forEach(m => {
            const s = arr.find(x => x && String(x.id) === String(m.id));
            if (!s || s.inactive || !(s.days || []).includes(m.to) || (s.days || []).includes(rec.day)) { skipped.push((s && s.name) || m.id); return; }
            s.days = s.days.filter(d => d !== m.to).concat(rec.day).sort((a, b) => dn(a) - dn(b));
            if (!s.seqs) s.seqs = {};
            delete s.seqs[m.to];
            if (m.seq != null) s.seqs[rec.day] = m.seq;
            PER_DAY.forEach(k => {
                if (s[k] && typeof s[k] === 'object') delete s[k][m.to];
                if (m.pd && m.pd[k] !== undefined) { if (!s[k] || typeof s[k] !== 'object') s[k] = {}; s[k][rec.day] = m.pd[k]; }
            });
            if (s.cys && typeof s.cys === 'object') s.cy = s.cys[s.days[0]] || s.cy || '';
            if (m.mk && s.days.length === 1) s.marketName = m.mk;
            restored++;
        });
        return { restored, skipped };
    };
    /** คืนรายการเซลหยุด rid ของสายนี้ในเดือนนั้น แล้วลบรายการออกจาก dayOffs */
    bridge.restoreDayOff = async ({ route, ym, rid }) => {
        if (!route || !ym || !rid) return { ok: false, msg: 'ข้อมูลไม่ครบ' };
        if (window.PlanLock && PlanLock.isLocked(ym)) return { ok: false, msg: PlanLock.message(ym) };
        { const m = await routeLockMsg(ym, route); if (m) return { ok: false, msg: m }; }
        const o = await openRoute(route, ym);
        if (!o.ok) return o;
        const doc = (await App.planRoutesCol(ym).doc(route).get({ source: 'server' })).data() || {};
        const list = Array.isArray(doc.dayOffs) ? doc.dayOffs : [];
        const rec = list.find(r => r && r.rid === rid);
        if (!rec) return { ok: false, msg: 'ไม่พบรายการนี้ (อาจถูกคืนไปแล้ว)' };
        try { if (window.EditHistory) EditHistory.mark('คืนร้านเซลหยุด ' + route + ' ' + rec.date); } catch (e) {}
        const r = restoreRec(o.arr, rec);
        await App.planRoutesCol(ym).doc(route).set({
            stores: o.arr,
            dayOffs: list.filter(x => x && x.rid !== rid),
            confirmedBy: firebase.firestore.FieldValue.delete(),
            confirmedAt: firebase.firestore.FieldValue.delete(),
        }, { merge: true });
        afterSave();
        return { ok: true, restored: r.restored, skipped: r.skipped };
    };

    // ✅ NEW (2026-12-16) กันสร้างเดือนทับแผนจริง (RPN V1.0.6+)
    // App._planShellInfo ของ RPN อ่านรายชื่อสายไม่สำเร็จ = นับได้ 0 สาย = ถือเป็น "เปลือก" → createPlan คัดลอกเดือนอื่นทับแผนจริงทั้งเดือน
    // (ออฟไลน์ไม่เกิด แต่ออนไลน์เน็ตสะดุดครั้งเดียวก็เกิดได้) → อ่านจาก server เท่านั้น อ่านไม่ได้ = โยน error ให้หยุด
    // และถ้าเดือนนั้นเป็นแผนจริง ไม่เรียก createPlan เลย แค่เปิดให้ดู — month.js ครอบ createPlan แล้วล้าง CY ของเดือนที่เปิดอยู่
    // โดยไม่เช็คว่าเพิ่งสร้างจริงไหม (เลข CY ของแผนจริงหายหมด)
    const fromServer = (ref) => Promise.race([
        ref.get({ source: 'server' }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('อ่านข้อมูลจาก server ไม่สำเร็จ (เน็ตช้าหรือหลุด)')), 20000)),
    ]);
    const shellInfo = async (ym) => {
        const [snap, rs] = await Promise.all([fromServer(App.planRef(ym)), fromServer(App.planRoutesCol(ym))]);
        const overrides = {}; let storeRoutes = 0;
        rs.docs.forEach(d => {
            const v = d.data() || {};
            if ((v.stores || []).length) storeRoutes++;
            if (v.calendarOverride && typeof v.calendarOverride === 'object') overrides[d.id] = v.calendarOverride;
        });
        return { exists: snap.exists, isShell: storeRoutes === 0, storeRoutes,
                 calendarConfig: (snap.exists && snap.data().calendarConfig) || null, overrides };
    };
    /** 'none' = ยังไม่มีเดือนนี้ · 'shell' = มีแต่ปฏิทิน · 'real' = มีร้านแล้ว · อ่าน server ไม่ได้ = throw */
    const planState = async (ym) => { const i = await shellInfo(ym); return !i.isShell ? 'real' : i.exists ? 'shell' : 'none'; };
    let copyWired = false;
    const wireCreateGuard = () => {
        // ต้องอยู่ชั้นนอกสุด (นอกตัวครอบของ month.js และ wireCopy) — รอให้ครอบครบก่อน
        if (!copyWired) return false;
        if (typeof App === 'undefined' || typeof PlanUI === 'undefined' || !App.createPlan || !App.createPlan._monthWrapped) return false;
        if (App.createPlan._guarded) return true;
        if (App._planShellInfo) App._planShellInfo = shellInfo;
        const orig = App.createPlan;
        const stop = (e) => {
            console.warn('[createGuard]', e);
            try { UI.hideLoader(); UI.showErrorToast('⛔ ยังไม่สร้างเดือน — ตรวจไม่ได้ว่าเดือนนั้นมีแผนอยู่แล้วหรือไม่ เช็คเน็ตแล้วลองใหม่'); } catch (x) {}
        };
        const fn = async function (ym) {
            if (!ym) return;
            let st;
            try { st = await planState(ym); } catch (e) { return stop(e); }
            if (st === 'real') {
                try {
                    const c = await fromServer(App.dbRef);
                    const list = ((c.exists && c.data().planList) || []).slice();
                    if (!list.includes(ym)) {                                     // แผนจริงที่หลุดจากรายการเดือน (RPN V1.0.5) — นำกลับมา
                        const planList = [...list, ym].sort().reverse();
                        await App.dbRef.set({ planList }, { merge: true });
                        State.db.planList = planList;
                    }
                    PlanUI.refresh();
                    await App.switchPlan(ym);
                    UI.showErrorToast(`⚠️ Plan ${App.ymToLabel(ym)} มีอยู่แล้ว — เปิดให้ดู ไม่ได้สร้างทับ`);
                } catch (e) { stop(e); }
                return;
            }
            return orig.apply(this, arguments);
        };
        fn._guarded = fn._monthWrapped = fn._dayOffWrapped = true;
        App.createPlan = fn;
        ['openCreatePlan', 'doCreatePlan'].forEach(n => {                         // ทั้งคู่อ่านหา "แผนจริงล่าสุด" ก่อน — อ่านไม่ได้ต้องบอกผู้ใช้
            const o = PlanUI[n];
            if (typeof o === 'function') PlanUI[n] = async function () { try { return await o.apply(this, arguments); } catch (e) { stop(e); } };
        });
        return true;
    };

    // คัดลอกแผนไปเดือนใหม่ (App.createPlan ของ RPN คัดลอก stores ทั้งก้อน) → การแบ่งร้านเพราะเซลหยุดของเดือนต้นทาง
    // จะติดไปทั้งเดือนใหม่ (วันนั้นว่าง ร้านค้างอยู่วันข้างเคียง) → ถามแล้วคืนร้านกลับวันเดิมในเดือนใหม่ให้
    // (รายการ dayOffs ไม่ถูกคัดลอกไป — createPlan เขียนแค่ stores; เดือนต้นทางไม่ถูกแตะ)
    const wireCopy = () => {
        if (typeof App === 'undefined' || typeof App.createPlan !== 'function') return false;
        if (App.createPlan._dayOffWrapped) return true;
        const orig = App.createPlan;
        const fn = async function (ym, srcOverride) {
            // ✅ (2026-12-16) RPN V1.0.6: เดือน "เปลือก" (ตั้งปฏิทินล่วงหน้า ยังไม่มีร้าน) สร้างต่อได้ — นับเป็นเดือนใหม่ ต้องถามคืนร้านด้วย
            let existed = true, src = srcOverride || App._currentPlanYM;
            try {
                existed = (await planState(ym)) === 'real';
                if (src === ym && App._latestRealPlan) src = await App._latestRealPlan(ym);   // เดียวกับที่ createPlan เลือกต้นทาง
            } catch (e) {}
            const recs = [];
            if (!existed && src) {
                try {
                    const snap = await App.planRoutesCol(src).get();
                    snap.forEach(d => (d.data().dayOffs || []).forEach(rec => { if (rec && rec.moves && rec.moves.length) recs.push({ route: d.id, rec }); }));
                } catch (e) { console.warn('[dayOff] อ่านรายการเซลหยุดของเดือนต้นทางไม่ได้', e); }
            }
            const r = await orig.apply(this, arguments);
            if (existed || !recs.length || mst.using === ym) return r;   // §13 ตั้งจาก Master คืนร้านให้แล้ว
            // สร้างสำเร็จจริงไหม (เดือนเปลือกมีเอกสารอยู่ก่อนแล้ว จึงดู copiedFrom ไม่ใช่แค่ว่ามีเอกสาร)
            try {
                const made = await App.planRef(ym).get({ source: 'server' });
                if (!made.exists || made.data().copiedFrom !== src) return r;
            } catch (e) { return r; }
            const lines = recs.map(x => `• ${x.route} ${x.rec.date} (${x.rec.day} · ${x.rec.moves.length} ร้าน)`).join('\n');
            if (!confirm(`แผนต้นทาง (${src}) มีการแบ่งร้านเพราะเซลหยุด ${recs.length} รายการ:\n${lines}\n\n` +
                `คืนร้านกลับวันเดิมในแผนใหม่ (${ym}) เลยไหม?\nแนะนำ "ตกลง" — เซลหยุดเป็นเรื่องของเดือนนั้นเท่านั้น (แผนเดือนต้นทางไม่เปลี่ยน)`)) return r;
            let restored = 0; const skipped = [];
            const byRoute = {};
            recs.forEach(x => { (byRoute[x.route] = byRoute[x.route] || []).push(x.rec); });
            for (const route of Object.keys(byRoute)) {
                const o = await openRoute(route, ym);
                if (!o.ok) { skipped.push(route + ': ' + o.msg); continue; }
                byRoute[route].sort((a, b) => String(b.at).localeCompare(String(a.at))).forEach(rec => {   // ล่าสุดก่อน (ย้อนลำดับที่ทำ)
                    const res = restoreRec(o.arr, rec);
                    restored += res.restored;
                    res.skipped.forEach(n => skipped.push(route + ': ' + n));
                });
                await App.planRoutesCol(ym).doc(route).set({ stores: o.arr }, { merge: true });
            }
            afterSave();
            try { UI.showSaveToast(`↩️ คืนร้านเซลหยุดในแผนใหม่แล้ว ${restored} ร้าน` + (skipped.length ? ` · ข้าม ${skipped.length}` : '')); } catch (e) {}
            if (skipped.length) console.warn('[dayOff] ข้ามตอนคืนร้านในแผนใหม่:', skipped);
            return r;
        };
        fn._dayOffWrapped = true;
        fn._monthWrapped = orig._monthWrapped;                                    // month.js ครอบไปก่อนแล้ว — บอกไว้กันครอบซ้ำ (ล้าง CY สองรอบ)
        App.createPlan = fn;
        copyWired = true;
        return true;
    };

    // ── 8) ชื่อตลาด "สูตรเดิม" ของระบบเรา (FileManager._autoFillMarketNames ใน ../file-manager.js) ─────
    //   {สาย} D{NN} {2 ตำบลที่มีร้านมากสุด} {อำเภอที่มากสุด} {จังหวัดที่มากสุด} — ตัดคำนำหน้า ต./ตำบล ฯลฯ ก่อน
    //   อำเภอซ้ำกับตำบลก็ใส่ซ้ำ (ตั้งใจ ตามสูตรเดิม) · ใช้รหัสสายแทน salesCode ของร้าน (ร้านที่ RPN ย้ายสาย
    //   ยังมี salesCode เดิมจนกว่าจะส่งออก DMS)
    // เพิ่มเป็นตัวเลือกใน 2 ที่ของ market-suggest.js (ไม่แก้ไฟล์ของ RPN): ป้าย 💡 ในหน้าต่างรายวัน และ
    // ตาราง "ทั้งสาย" (ตัวเลือก "สูตรเดิม" ทุกแถว + ปุ่มเลือกสูตรเดิมทุกวันในครั้งเดียว) — ผู้ใช้เลือกเอง
    const legacyName = (route, day) => {
        const list = ((State.db.routes || {})[route] || []).filter(s => !s.inactive && (s.days || []).includes(day));
        if (!list.length) return '';
        const strip = (v) => String(v || '').replace(/^(ตำบล|ต\.|อำเภอ|อ\.|จังหวัด|จ\.)\s*/, '').trim();
        const rank = (f) => {
            const c = {}, order = [];
            list.forEach(s => { const v = strip(s[f]); if (!v) return; if (!(v in c)) { c[v] = 0; order.push(v); } c[v]++; });
            return order.sort((a, b) => c[b] - c[a]);
        };
        const digits = String(day).replace(/[^0-9]/g, '');
        const parts = [route, digits ? 'D' + digits.padStart(2, '0') : '', ...rank('subDistrict').slice(0, 2),
            rank('district')[0] || '', rank('province')[0] || ''].filter(Boolean);
        // ✅ (2026-11-16) RPN V1.0.4: ชื่อ Cycle ใน DMS (สาย + D + เลข 2 หลัก + ชื่อตลาด) ไม่เกิน 50 ตัวอักษร
        // ช่องชื่อตลาดของ RPN ล็อกไว้ที่ RoadMaster.nameMax(สาย) → ตัดคำท้ายออกทีละคำจนพอดี (ไม่ตัดกลางคำ)
        let max = 0;
        try { max = (RoadMaster && RoadMaster.nameMax) ? RoadMaster.nameMax(route) : 0; } catch (e) {}
        while (max && parts.length > 1 && parts.join(' ').length > max) parts.pop();
        const out = parts.join(' ');
        return max && out.length > max ? out.slice(0, max) : out;
    };
    const escH = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const LEGACY = '__legacy__';
    const wireNaming = () => {
        if (typeof RoadMaster === 'undefined' || !RoadMaster.dayPanelHTML || !RoadMaster._mkWrapped
            || typeof MarketSuggest === 'undefined') return false;
        if (RoadMaster._legacyWrapped) return true;
        RoadMaster._legacyWrapped = true;
        // ป้ายในหน้าต่างรายวัน
        const origPanel = RoadMaster.dayPanelHTML;
        RoadMaster.dayPanelHTML = function (day) {
            const html = origPanel.apply(this, arguments);
            const route = State.localActiveRoute;
            const at = '<span class="text-gray-400 shrink-0">💡 แนะนำ</span>';
            if (!html || !route || !html.includes(at)) return html;
            const name = legacyName(route, day);
            if (!name) return html;
            const chip = `<button onclick="MarketSuggest.use('${escH(day)}', this.dataset.t)" data-t="${escH(name)}"
                title="สูตรเดิมของระบบ: สาย D วัน + 2 ตำบลที่มีร้านมากสุด + อำเภอ + จังหวัด — กดเพื่อใช้ชื่อนี้"
                class="px-1.5 py-0.5 rounded-md border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-[10.5px] text-indigo-900 font-bold">
                ${escH(name)} <span class="font-normal text-indigo-500">สูตรเดิม</span></button>`;
            return html.replace(at, at + chip);
        };
        // ตาราง "ทั้งสาย"
        const origBulk = MarketSuggest.bulk;
        MarketSuggest.bulk = async function () {
            const r = await origBulk.apply(this, arguments);
            const route = State.localActiveRoute;
            const days = (typeof RoadMaster !== 'undefined') ? RoadMaster.daysOf(route) : [];
            days.forEach((day, i) => {
                const sel = document.getElementById('mkb-s' + i);
                const name = legacyName(route, day);
                if (!sel || !name) return;
                sel.insertAdjacentHTML('beforeend', `<option value="${LEGACY}" data-t="${escH(name)}">${escH(name)} (สูตรเดิม)</option>`);
            });
            const bar = document.querySelector('#mk-bulk button[onclick="MarketSuggest.bulkAll(true)"]');
            if (bar) bar.insertAdjacentHTML('beforebegin', `<button onclick="MarketSuggest.bulkLegacyAll()"
                title="เลือกชื่อแบบสูตรเดิมให้ทุกวัน แล้วติ๊กไว้ — กด 'ใช้ชื่อที่ติ๊ก' เพื่อบันทึก"
                class="px-2 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-[11px] font-bold text-indigo-700">📛 สูตรเดิมทุกวัน</button>`);
            return r;
        };
        MarketSuggest.bulkLegacyAll = () => {
            document.querySelectorAll('#mk-bulk select[id^="mkb-s"]').forEach(sel => {
                if (!sel.querySelector(`option[value="${LEGACY}"]`)) return;
                sel.value = LEGACY;
                const c = document.getElementById('mkb-c' + sel.id.slice(5));
                if (c) c.checked = true;
            });
        };
        // ใช้ชื่อที่ติ๊ก — แถวที่เลือก "สูตรเดิม" บันทึกเอง แล้วเอาติ๊กออกก่อนส่งให้ของเดิมทำแถวที่เหลือ
        const origApply = MarketSuggest.bulkApply;
        MarketSuggest.bulkApply = function () {
            const route = State.localActiveRoute;
            const days = (typeof RoadMaster !== 'undefined') ? RoadMaster.daysOf(route) : [];
            let n = 0;
            days.forEach((day, i) => {
                const sel = document.getElementById('mkb-s' + i), c = document.getElementById('mkb-c' + i);
                if (!sel || !c || !c.checked || sel.value !== LEGACY) return;
                const t = sel.selectedOptions[0] && sel.selectedOptions[0].dataset.t;
                if (t) { if (!n) { try { if (window.EditHistory) EditHistory.mark('ตั้งชื่อตลาดสูตรเดิม'); } catch (e) {} } RoadMaster.setMarketName(route, day, t); n++; }
                c.checked = false;
            });
            const rest = document.querySelectorAll('#mk-bulk input[id^="mkb-c"]:checked').length;
            if (rest) return origApply.apply(this, arguments);
            MarketSuggest.closeBulk();
            try { RoadMaster.render(); } catch (e) {}
            try { UI.render(); } catch (e) {}
            try { if (n && UI.showSaveToast) UI.showSaveToast(`✏️ ตั้งชื่อตลาดสูตรเดิม ${n} วัน`); } catch (e) {}
        };
        return true;
    };
    bridge.legacyName = legacyName;

    // ── 9) หน้าตั้งค่าปฏิทิน (CalendarAdmin + CalUI ของ cal-ui.js) — แก้ 2 จุดที่ทำให้ "ตั้งแล้วเปิดใหม่ไม่ตรง" ──
    // (2026-10-10, 402C02 พ.ย.) ① ติ๊กสายในโหมด "เลือกเฉพาะสาย" ไม่โหลดปฏิทินของสายนั้น (มีแต่ปุ่ม "แก้ไข" ที่โหลด)
    // ฟอร์มยังเป็นค่าของศูนย์ → เห็นเหมือนค่าที่ตั้งไว้หาย และถ้ากดบันทึกก็เขียนค่าศูนย์ทับของสาย
    // ② เลื่อนเดือนด้วยลูกศร ป้าย "✓ ตั้งค่าแล้ว" ยังเป็นของเดือนที่เปิด modal (loadOverrides ของ cal-ui โหลดตอน open เท่านั้น)
    // ✅ (2026-11-16) ส่วนกลางแก้ทั้ง 2 ข้อแล้วใน V1.0.1 (HQ ข1 · ข2 — cal-ui.js tick เรียก _loadConfig เอง, shiftMonth โหลด override เอง)
    // → RPN ≥ 1.0.1 ไม่ครอบซ้ำ (ครอบซ้ำ = โหลดฟอร์มสองรอบพร้อมกัน) · เก็บโค้ดไว้เผื่อย้อนกลับไปใช้เวอร์ชันเก่า
    const hqFixedCal = () => { const v = (window.AppChecks && AppChecks.VER) || ''; return !!v && v.localeCompare('1.0.1', undefined, { numeric: true }) >= 0; };
    const wireCal = () => {
        if (typeof CalendarAdmin === 'undefined' || !window.CalUI || !CalendarAdmin._calUiWired) return false;
        if (hqFixedCal()) return true;
        if (CalendarAdmin._rpnOnlineWired) return true;
        CalendarAdmin._rpnOnlineWired = true;
        const S = CalUI._state;
        const reloadOverrides = async () => {
            const ym = CalendarAdmin._ym;
            if (!ym) return;
            const names = (State.db.routeList || []).filter(r => r && r !== UNASSIGNED);
            const out = {};
            await Promise.all(names.map(async (n) => {
                try { const d = await App.planRoutesCol(ym).doc(n).get(); if (d.exists && d.data().calendarOverride) out[n] = true; } catch (e) {}
            }));
            if (CalendarAdmin._ym !== ym) return;                      // เลื่อนเดือนต่อไปแล้ว
            S.overrides = out;
            CalUI.refresh();
        };
        const origShift = CalendarAdmin.shiftMonth;
        CalendarAdmin.shiftMonth = async function () {
            const r = await origShift.apply(this, arguments);
            await reloadOverrides();
            return r;
        };
        // สายตัวแทน (ตัวแรกที่ติ๊ก) เปลี่ยน → โหลดปฏิทินของสายนั้น (ไม่มี override = ค่าศูนย์เป็นจุดเริ่ม เหมือนปุ่ม "แก้ไข")
        ['tick', 'tickAll'].forEach((name) => {
            const o = CalUI[name];
            if (typeof o !== 'function') return;
            CalUI[name] = function () {
                const before = CalendarAdmin._targetRoute;
                const r = o.apply(this, arguments);
                if (CalendarAdmin._targetRoute !== before) {
                    Promise.resolve(CalendarAdmin._loadConfig()).then(() => CalUI.refresh()).catch(e => console.warn('[CalUI]', e));
                }
                return r;
            };
        });
        return true;
    };

    // ── 10) กัน "บันทึกร้านของสายอื่นทับสายที่กำลังแก้" (บัคของ RPN — 402V12 พ.ย. ถูกทับด้วยร้าน 402V01, 2026-10-16) ──
    // ต้นเหตุ: multi-route.js — เมื่อตัวกรองเหลือสายเดียว MultiRoute.rebuild() ตั้ง State.stores = ร้านของสายในตัวกรอง
    // (open[0]) แต่ไม่เปลี่ยน State.localActiveRoute · App.saveDB (admin-data.js) ทำ State.db.routes[localActiveRoute] = State.stores
    // แล้วเขียนลงเอกสารของ localActiveRoute → เช่น เปิด V01+V12 เลือกแก้ V12 แล้วติ๊ก V12 ออก → แก้อะไรก็ตาม → V12 = ร้าน V01
    // ① ตัวกรองเหลือสายเดียว → ตั้งสายที่กำลังแก้เป็นสายนั้น (หน้าจอกับสายที่แก้ตรงกันเสมอ)
    // ② App.saveDB ตอนสองค่านี้ไม่ตรงกัน → บันทึกลงสายที่แสดงอยู่ (ร้านที่แก้อยู่ในอาร์เรย์ของสายนั้น) แทนการทับสายอื่น
    // ③ ด่านสุดท้ายที่ตัวเขียน Firestore (aliasGuard ใน §5)
    const shownRoute = () => {
        try {
            if (typeof MultiRoute === 'undefined' || MultiRoute.multi) return '';
            const o = MultiRoute.open || [];
            return o.length === 1 ? o[0] : '';
        } catch (e) { return ''; }
    };
    const wireActive = () => {
        if (typeof MultiRoute === 'undefined' || typeof App === 'undefined' || !App.saveDB || !App.switchRoute) return false;
        if (MultiRoute._rpnActiveWired) return true;
        MultiRoute._rpnActiveWired = true;
        const syncActive = () => {
            const r = shownRoute();
            if (r && r !== State.localActiveRoute && Array.isArray(State.db.routes[r])) {
                console.warn(`[rpn-online] ตัวกรองเหลือ ${r} แต่สายที่กำลังแก้เป็น ${State.localActiveRoute} → สลับสายที่แก้เป็น ${r}`);
                App.switchRoute(r);
            }
        };
        ['setOpen', 'toggleRoute', 'openOne', 'openAll', 'openSuggested'].forEach(n => {
            const o = MultiRoute[n];
            if (typeof o !== 'function') return;
            MultiRoute[n] = function () { const r = o.apply(this, arguments); try { syncActive(); } catch (e) {} return r; };
        });
        const origSave = App.saveDB;
        App.saveDB = function () {
            const r = shownRoute(), act = State.localActiveRoute;
            if (r && act && r !== act && State.stores === State.db.routes[r]) {
                console.warn(`[rpn-online] saveDB: หน้าจอแสดง ${r} แต่สายที่แก้เป็น ${act} → บันทึกลง ${r}`);
                State.localActiveRoute = r;
                try { localStorage.setItem(`last_route_${App._currentPlanYM}`, r); } catch (e) {}
            }
            return origSave.apply(this, arguments);
        };
        return true;
    };

    // ── 11) ความเร็วตอนจัดแผน (2026-11-18, ผู้ใช้ขอ — "จัดแพลน map ช้า ยิ่งทำหลายร้านยิ่งช้า") ──────────────
    // วัดบน RPN V1.0.4 (402, ~650 ร้าน): ทุกคลิก RPN วาดจอใหม่ทั้งหมด (~0.35 วิ) + App.saveDB อัปโหลดร้านทั้งสาย (~250 KB)
    // ทันที — แม้แค่ติ๊กเลือกร้าน · changeDay / assignSelected วาด 2 รอบ + บันทึก 2 รอบต่อคลิก (seq-tools/multi-day ครอบซ้ำ)
    // ① รวมการบันทึก: คำสั่งเขียนแบบที่ saveDB ใช้ (set merge ของเอกสารสาย {stores, confirmed*} / เอกสารแผน {routeList,
    //    cycleDays, updatedAt}) ไม่ส่งทันที — รอหยุดแก้ SAVE_WAIT (ไม่เกิน SAVE_MAX นับจากครั้งแรก) แล้วส่งครั้งเดียวต่อเอกสาร
    //    · ร้านไม่เปลี่ยนนอกจาก selected (ติ๊กเลือก) = ไม่ส่ง (และไม่ล้าง "ยืนยันรับสาย" ของเซล)
    //    · ส่งที่ค้างทันทีก่อน: คำสั่งเขียนอื่นทุกชนิด (update/delete/batch/add/transaction/set แบบอื่น) · อ่าน (get) · สลับเดือน
    //      (_loadPlan) · สลับสาย · ซ่อน/ปิดหน้า · หน้า admin ออกจากแท็บวางแผน (RpnHost.leave → RPNBridge.flushSaves)
    //    · ตัวเขียนชั้นใน (§5 aliasGuard/fillMarket/injectCal + plan-lock) ทำงานตอนส่งจริงตามเดิม
    // ② รวมการวาดจอ: ระหว่าง StoreMgr.changeDay / assignSelected (เส้นทางที่วาด 2 รอบ) เก็บคำสั่งวาด/บันทึกไว้ แล้ววาด 1 รอบ
    //    + บันทึก 1 รอบตอนจบฟังก์ชัน (ยังเป็น synchronous — ไม่มีโค้ดไหนเห็นจอเก่าหลังฟังก์ชันจบ)
    const SAVE_WAIT = 1200, SAVE_MAX = 5000;
    const sv = { pend: new Map(), fly: new Map(), last: new Map(), tmr: 0, first: 0 };
    const ROUTE_KEYS = ['stores', 'confirmedBy', 'confirmedAt'], PLAN_KEYS = ['routeList', 'cycleDays', 'updatedAt'];
    const deferrable = (path, data, opts) => {
        if (!opts || opts.merge !== true || !data || typeof data !== 'object') return false;
        const ks = Object.keys(data);
        const m = ROUTE_RE.exec(path) || PLAN_RE.exec(path);
        if (!m || (window.PlanLock && PlanLock.isLocked && PlanLock.isLocked(m[2]))) return false;   // เดือนล็อก — ให้ปฏิเสธทันทีตามเดิม
        if (ROUTE_RE.test(path)) return Array.isArray(data.stores) && ks.every(k => ROUTE_KEYS.includes(k));
        return ks.length > 0 && ks.every(k => PLAN_KEYS.includes(k));
    };
    const keyOf = (path, data) => {
        try {
            return ROUTE_RE.test(path) ? JSON.stringify(data.stores, (k, v) => k === 'selected' ? undefined : v)
                : JSON.stringify([data.routeList, data.cycleDays]);
        } catch (e) { return null; }
    };
    const saveBadge = () => {
        let el = document.getElementById('rpn-save-pending');
        const n = sv.pend.size + sv.fly.size;
        if (!n) { if (el) el.remove(); return; }
        if (!el) {
            el = document.createElement('div');
            el.id = 'rpn-save-pending';
            el.style.cssText = 'position:fixed;bottom:10px;left:10px;z-index:9998;background:#334155;color:#fff;padding:4px 12px;' +
                'border-radius:999px;font-size:11px;font-weight:700;opacity:.85;pointer-events:none;';
            document.body.appendChild(el);
        }
        el.textContent = sv.pend.size ? '⏳ รอบันทึก…' : '☁️ กำลังบันทึก…';
    };
    let innerSet = null;

    // ── 14) ล็อกสายที่เซลยืนยันรับสายวิ่งแล้ว (2026-12-17, ผู้ใช้ขอ) ─────────────────────────────────────────
    // ล็อก = เอกสารสายมี confirmedBy (สถานะอยู่ใน ../plan-lock.js) · ปลดล็อก = ลบการยืนยัน เซลต้องยืนยันใหม่
    // · กันที่ "ชุดการเขียน" ไม่ใช่ทีละเอกสาร: ย้ายร้านจากสายที่ไม่ล็อกไปสายที่ล็อกเขียน 2 สาย ถ้าผ่านฝั่งเดียวร้านหาย
    //   → มีสายที่ล็อกถูกแก้แผน = ไม่ส่งทั้งชุดที่รออยู่ แล้วดึงสายเหล่านั้นกลับจาก server
    // · ยังเขียนได้ถ้า "แผน" ไม่เปลี่ยน (เลข CY / Salesman Code ตอนส่งออก DMS, ข้อมูลร้านจาก Cust Master, rpnCal, ติ๊กเลือก)
    //   และไม่ล้างการยืนยันของเซล
    // · งานที่เขียนทีละสายเป็นลูป (นำเข้า / ล้างปฏิทินเฉพาะสาย / ลบแผน / ลบ-เปลี่ยนชื่อสาย) ตรวจก่อนเริ่ม (wireRouteLock)
    const rl = { base: new Map(), allow: new Set(), stop: '', tmr: 0, toast: 0, reverting: false };
    const PL = window.PlanLock;
    const CONF = ['confirmedBy', 'confirmedAt'];
    const sortObj = (o) => Object.keys(o || {}).sort().map(k => k + ':' + (o[k] && typeof o[k] === 'object' ? JSON.stringify(o[k]) : String(o[k]))).join();
    /** ลายนิ้วมือของ "แผน" — เฉพาะสิ่งที่เซลยืนยันไป */
    const planFp = (stores) => hash((stores || []).filter(s => s && !s.inactive)
        .map(s => [s.id, (s.days || []).join(), sortObj(Object.fromEntries((s.days || []).map(d => [d, (s.seqs || {})[d]]))), s.marketName || '', sortObj(s.runOf)].join('|')).sort().join(';'));
    const baseFp = (path) => {
        const b = rl.base.get(path);
        if (!b) return null;
        if (b.snap) { b.fp = planFp((b.snap.data() || {}).stores); b.snap = null; }
        return b.fp;
    };
    const lockOf = (path) => { const m = ROUTE_RE.exec(path || ''); return (PL && PL.routeInfo && m && PL.routeInfo(m[2], m[3], m[1])) ? { ym: m[2], rt: m[3] } : null; };
    const routeLockMsg = async (ym, rts) => {
        if (!PL || !PL.refreshRoutes) return '';
        await within(PL.refreshRoutes(ym), 6000);
        const bad = [].concat(rts).filter(r => PL.routeInfo(ym, r));
        return bad.length ? PL.routeMessage(bad) : '';
    };
    const tellLocked = (why) => {
        console.warn('[routeLock]', why);
        if (Date.now() - rl.toast < 2500) return;
        rl.toast = Date.now();
        setTimeout(() => { try { UI.showErrorToast(why); } catch (e) {} }, 150);              // ให้ขึ้นหลัง "บันทึกไม่สำเร็จ" ของ RPN
    };
    const without = (data) => { const d = Object.assign({}, data); CONF.forEach(k => delete d[k]); return d; };
    /** ดึงสายที่ถูกปฏิเสธกลับจาก server · โครงสร้างเปลี่ยน (สายใหม่ / รอบวัน / หลายสาย) = โหลดทั้งเดือน */
    const revert = async (ym, routes, whole) => {
        if (rl.reverting || curYM() !== ym) return;
        rl.reverting = true;
        try {
            const got = {};
            if (!whole && routes.length <= 4) {
                for (const r of routes) {
                    const d = await App.planRoutesCol(ym).doc(r).get({ source: 'server' });
                    if (!d.exists) { whole = true; break; }
                    got[r] = d.data().stores || [];
                }
            } else whole = true;
            if (curYM() !== ym) return;
            if (whole) { await App._loadPlan(ym, true); return; }
            Object.keys(got).forEach(r => {
                State.db.routes[r] = got[r];
                cal.done[r] = false;
                if (State.localActiveRoute === r && !(typeof MultiRoute !== 'undefined' && MultiRoute.multi)) State.stores = got[r];
            });
            repaint();
        } catch (e) {
            console.warn('[routeLock] revert', e);
            try { await App._loadPlan(ym, true); } catch (e2) {}
        } finally { rl.reverting = false; }
    };
    /** ตรวจชุดที่รอบันทึก → '' = ผ่าน · ข้อความ = ถูกปฏิเสธทั้งชุดแล้ว (extra = สายที่กำลังจะเขียน/ลบด้วยคำสั่งอื่น) */
    const gate = (dry, extra) => {
        const bad = [];
        sv.pend.forEach((p, path) => {
            const L = lockOf(path);
            if (!L || rl.allow.has(path)) return;
            if (planFp(p.data.stores) === baseFp(path)) { if (!dry) p.data = without(p.data); }
            else bad.push(L);
        });
        if (extra) bad.push(extra);
        if (!bad.length) return '';
        const ym = bad[0].ym, why = PL.routeMessage([...new Set(bad.map(b => b.rt))]) + ' · การแก้ครั้งล่าสุดถูกยกเลิก';
        if (dry) return why;
        const routes = new Set(extra ? [extra.rt] : []);
        let whole = !!extra;
        [...sv.pend.keys()].forEach(path => {
            const m = ROUTE_RE.exec(path) || PLAN_RE.exec(path);
            if (!m || m[2] !== ym) return;
            const p = sv.pend.get(path);
            sv.pend.delete(path); sv.last.delete(path);
            if (m[3]) routes.add(m[3]);
            p.waiters.forEach(w => w.rej(new Error(why)));
        });
        saveBadge();
        rl.stop = ym;                                                                        // คำสั่งที่เหลือในจังหวะเดียวกัน (ลบสาย / routeList) ต้องไม่ผ่านด้วย
        setTimeout(() => { rl.stop = ''; revert(ym, [...routes], whole); }, 0);
        tellLocked(why);
        return why;
    };
    /** หลังแก้แต่ละครั้ง: ตรวจทันที ไม่รอรอบบันทึก — ถ้าจะปฏิเสธ ถามสถานะสดก่อน (อาจเพิ่งปลดล็อกจากเครื่องอื่น) */
    const gateSoon = (ym) => {
        if (!PL || !PL.refreshRoutes) return;
        if (PL.routesAge(ym) > 20000) PL.refreshRoutes(ym);
        if (rl.tmr) return;
        rl.tmr = setTimeout(async () => {
            rl.tmr = 0;
            if (!gate(true)) return;
            if (PL.routesAge(ym) > 3000) await within(PL.refreshRoutes(ym), 900);
            gate();
        }, 0);
    };
    /** คำสั่งเขียนแบบอื่นที่ไม่ผ่านคิว → '' = ผ่าน · คืน { why } หรือ { data } */
    const lockDirect = (path, data, n) => {
        const pm = ROUTE_RE.exec(path) || PLAN_RE.exec(path);
        if (!PL || !PL.routeInfo || !pm) return {};
        if (rl.stop === pm[2]) return { why: PL.routeMessage(PL.lockedRoutes(pm[2], pm[1])) };
        const L = lockOf(path);
        if (!pm[3]) {
            // ปฏิทินของศูนย์ → วันวิ่งของสายที่ยืนยันแล้ว (ที่ใช้ค่าของศูนย์) เลื่อนตาม
            const hit = data && data.calendarConfig ? PL.lockedRoutes(pm[2], pm[1]).filter(r => !(PL.routeInfo(pm[2], r, pm[1]) || {}).ov) : [];
            if (!hit.length) return {};
            const why = PL.routeMessage(hit) + ' (ใช้ปฏิทินของศูนย์)';
            tellLocked(why);
            return { why };
        }
        if (!L || rl.allow.has(path)) return {};
        if (n !== 'delete' && data) {
            const ks = Object.keys(data);
            if (ks.every(k => k === 'rpnCal')) return {};
            if (ks.every(k => CONF.includes(k))) return {};                                  // ปลดล็อก
            if (ks.every(k => k === 'stores' || k === 'rpnCal' || CONF.includes(k)) && planFp(data.stores) === baseFp(path)) return { data: without(data) };
        }
        return { why: gate(false, L) };
    };
    /** จำแผนบน server ล่าสุดของสาย + สถานะยืนยันที่ติดมากับเอกสาร */
    const noteSnap = (path, snap) => {
        const m = ROUTE_RE.exec(path);
        if (!m || !snap || !snap.exists || (snap.metadata && snap.metadata.fromCache)) return;
        rl.base.set(path, { snap });
        if (!PL || !PL.noteRoute) return;
        const at = snap.get('confirmedAt');
        PL.noteRoute(m[2], m[3], { by: snap.get('confirmedBy') || '', at: at && at.toDate ? at.toDate().toISOString() : '', ov: !!snap.get('calendarOverride') }, m[1]);
    };
    const noteSaved = (path, data, fp) => {
        const m = ROUTE_RE.exec(path);
        if (!m) return;
        if (fp !== null) rl.base.set(path, { fp });
        if (PL && PL.noteRoute) {
            const i = {};
            if (data && 'confirmedBy' in data) { i.by = ''; i.at = ''; }
            if (data && 'calendarOverride' in data) i.ov = !!(data.calendarOverride && data.calendarOverride.mode);
            if (Object.keys(i).length) PL.noteRoute(m[2], m[3], i, m[1]);
        }
    };
    const isAdmin = () => { try { return Auth.getSession().role === 'admin'; } catch (e) { return false; } };
    bridge.unlockRoutes = async (list) => {
        const ym = curYM();
        if (!isAdmin()) return UI.showErrorToast('⚠️ admin เท่านั้นที่ปลดล็อกสายได้');
        const todo = (list || []).filter(r => PL.routeInfo(ym, r));
        if (!todo.length) return;
        if (!confirm(`ปลดล็อก ${todo.join(', ')} (${PL.label(ym)})?\n\nการยืนยันของเซลจะถูกล้าง — แก้แผนเสร็จแล้วเซลต้องกดยืนยันใหม่`)) return;
        try {
            for (const r of todo) await PL.unlockRoute(ym, r);
            try {
                const ss = Auth.getSession() || {};
                firebase.firestore().collection('auditLogs').doc(window.CENTER_ID || String(window.CENTER_DOC || '').replace(/_main$/, '')).collection('logs')
                    .add({ actionKey: 'ROUTE_UNLOCK', username: ss.displayName || ss.username || 'admin', role: 'admin', ts: firebase.firestore.FieldValue.serverTimestamp(), ym, routes: todo.join(', ') }).catch(() => {});
            } catch (e) {}
            UI.showSaveToast(`🔓 ปลดล็อก ${todo.join(', ')} แล้ว`);
        } catch (e) { UI.showErrorToast('❌ ปลดล็อกไม่สำเร็จ: ' + (e && e.message)); }
        routeBanner();
    };
    const routeBanner = () => {
        let el = document.getElementById('rpn-routelock');
        const ym = curYM();
        if (ym && PL && PL.refreshRoutes && document.visibilityState === 'visible' && PL.routesAge(ym) > 180000) PL.refreshRoutes(ym);
        let open = [];
        try { open = (typeof MultiRoute !== 'undefined' && MultiRoute.open && MultiRoute.open.length) ? MultiRoute.open : [State.localActiveRoute]; } catch (e) {}
        const list = (ym && PL && PL.routeInfo && !PL.isLocked(ym)) ? open.filter(r => r && PL.routeInfo(ym, r)).slice().sort() : [];
        if (!list.length) { if (el) el.remove(); return; }
        const key = ym + list.join() + isAdmin();
        if (el && el.dataset.k === key) return;
        if (!el) {
            el = document.createElement('div');
            el.id = 'rpn-routelock';
            el.style.cssText = 'position:fixed;bottom:64px;left:50%;transform:translateX(-50%);z-index:9997;background:#92400e;color:#fff;max-width:92vw;' +
                'padding:5px 8px 5px 14px;border-radius:14px;font-size:12px;font-weight:700;box-shadow:0 4px 14px rgba(0,0,0,.25);display:flex;gap:10px;align-items:center;';
            el.innerHTML = '<span></span><button style="background:#fff;color:#92400e;border-radius:8px;padding:3px 10px;font-weight:800;white-space:nowrap;">🔓 ปลดล็อก</button>';
            document.body.appendChild(el);
        }
        el.dataset.k = key;
        el.querySelector('span').textContent = list.length === 1 ? `🔒 ${list[0]} เซลยืนยันแล้ว (${PL.routeInfo(ym, list[0]).by}) — ล็อกอยู่ แก้ไม่ได้`
            : `🔒 ล็อก ${list.length} สายที่เซลยืนยันแล้ว: ${list.join(', ')}`;
        const b = el.querySelector('button');
        b.style.display = isAdmin() && list.length === 1 ? '' : 'none';                       // หลายสาย — ให้เปิดทีละสายก่อน กันปลดยกชุดโดยไม่ตั้งใจ
        b.onclick = () => bridge.unlockRoutes(list);
    };
    /** งานที่ไม่ได้เขียนพร้อมกันในจังหวะเดียว — ตรวจก่อนเริ่ม */
    const wireRouteLock = () => {
        if (!PL || !PL.refreshRoutes) return;
        const all = () => PL.lockedRoutes(curYM());
        const pre = (obj, name, pick, fail) => {
            if (!obj || typeof obj[name] !== 'function' || obj[name]._rpnLock) return;
            const o = obj[name];
            obj[name] = async function () {
                const [ym, routes] = pick.apply(null, arguments);
                await within(PL.refreshRoutes(ym), 6000);
                const hit = routes().filter(r => PL.routeInfo(ym, r));
                if (hit.length) { const why = PL.routeMessage(hit); if (fail) throw new Error(why); return tellLocked(why); }
                return o.apply(this, arguments);
            };
            Object.assign(obj[name], o, { _rpnLock: true });
        };
        if (typeof App !== 'undefined') {
            pre(App, 'deletePlan', (ym) => [ym, () => PL.lockedRoutes(ym)]);
            pre(App, 'deleteRoute', () => [curYM(), () => [State.localActiveRoute]]);
            pre(App, 'renameRoute', () => [curYM(), () => [State.localActiveRoute]]);
        }
        if (typeof SysImport !== 'undefined')
            pre(SysImport, '_writeMonth', (ym, routes, a, b, c, opt) => [ym, () => [...((opt && opt.overwrite) ? Object.keys(routes || {}) : []), ...((opt && opt.remove) || [])]], true);
        if (typeof CalUI !== 'undefined')
            pre(CalUI, 'clearAllOverrides', () => { const ym = (typeof CalendarAdmin !== 'undefined' && CalendarAdmin._ym) || curYM(); return [ym, () => PL.lockedRoutes(ym).filter(r => PL.routeInfo(ym, r).ov)]; });
        if (typeof CalendarAdmin !== 'undefined' && typeof CalUI !== 'undefined')
            pre(CalendarAdmin, 'save', () => {
                const ym = CalendarAdmin._ym || curYM(), t = CalUI.targets ? CalUI.targets() : [];
                return [ym, () => t.length ? t : CalendarAdmin._targetRoute ? [CalendarAdmin._targetRoute] : PL.lockedRoutes(ym).filter(r => !PL.routeInfo(ym, r).ov)];
            });
        // นำเข้า Excel ทุกสาย: ไม่รู้ว่าโดนสายไหนจนอ่านไฟล์ — มีสายล็อกอยู่ = ไม่ให้เริ่ม
        if (typeof FileManager !== 'undefined' && FileManager.bulkImport && !FileManager.bulkImport._rpnLock) {
            const o = FileManager.bulkImport;
            FileManager.bulkImport = function (ev) {
                if (all().length) { try { ev.target.value = ''; } catch (e) {} return tellLocked(PL.routeMessage(all())); }
                return o.apply(this, arguments);
            };
            Object.assign(FileManager.bulkImport, o, { _rpnLock: true });
        }
        if (typeof MultiRoute !== 'undefined' && MultiRoute.panel && !MultiRoute.panel._rpnLock) {
            const o = MultiRoute.panel;
            MultiRoute.panel = function () {
                const r = o.apply(this, arguments);
                try {
                    document.querySelectorAll('#multi-route-panel button[onclick*="pickRoute("]').forEach(b => {
                        const c = b.parentElement.lastElementChild, i = PL.routeInfo(curYM(), b.textContent.trim());
                        if (i && c && !c.textContent.startsWith('🔒')) { c.textContent = '🔒 ' + c.textContent; c.title = 'เซลยืนยันรับสายวิ่งแล้ว (' + i.by + ') — ล็อกอยู่'; }
                    });
                } catch (e) {}
                return r;
            };
            Object.assign(MultiRoute.panel, o, { _rpnLock: true });
        }
    };

    const flushOne = (path) => {
        const p = sv.pend.get(path);
        if (!p) return;
        sv.pend.delete(path);
        rl.allow.delete(path);
        let pr;
        const k = keyOf(path, p.data);
        if (k !== null && sv.last.get(path) === k) pr = Promise.resolve();          // ไม่มีอะไรเปลี่ยน (นอกจากติ๊กเลือก) — ไม่ส่ง
        else {
            try { pr = Promise.resolve(innerSet.call(p.ref, p.data, p.opts)); } catch (e) { pr = Promise.reject(e); }
            const k2 = keyOf(path, p.data);                                          // หลัง fillMarket/stripUndef แก้ร้านในที่
            const fp2 = ROUTE_RE.test(path) ? planFp(p.data.stores) : null;
            pr = pr.then(r => { if (k2 !== null) sv.last.set(path, k2); noteSaved(path, p.data, fp2); return r; }, e => { sv.last.delete(path); throw e; });
            const f = pr.catch(() => {}).then(() => { if (sv.fly.get(path) === f) sv.fly.delete(path); saveBadge(); });
            sv.fly.set(path, f);
        }
        p.waiters.forEach(w => pr.then(w.res, w.rej));
    };
    const flushSaves = () => {
        clearTimeout(sv.tmr); sv.tmr = 0; sv.first = 0;
        if (sv.pend.size) gate();                                                     // §14 สายที่เซลยืนยันแล้ว
        if (!sv.pend.size) return Promise.all([...sv.fly.values()]);
        [...sv.pend.keys()].forEach(flushOne);                                        // ลำดับเดิม: เอกสารสายก่อน แล้วเอกสารแผน
        saveBadge();
        return Promise.all([...sv.fly.values()]);
    };
    bridge.flushSaves = flushSaves;
    bridge.pendingSaves = () => sv.pend.size + sv.fly.size;
    const within = (p, ms) => Promise.race([p, new Promise(r => setTimeout(r, ms))]);
    if (DocProto && DocProto.set && !DocProto.set._rpnDefer) {
        innerSet = DocProto.set;
        DocProto.set = function (data, opts) {
            const path = this.path || '';
            const m14 = ROUTE_RE.exec(path) || PLAN_RE.exec(path);
            if (!deferrable(path, data, opts)) {
                const L = lockDirect(path, data, 'set');
                if (L.why) return Promise.reject(new Error(L.why));
                flushSaves(); sv.last.delete(path);
                if (rl.stop && m14 && rl.stop === m14[2]) return Promise.reject(new Error(PL.routeMessage(PL.lockedRoutes(m14[2], m14[1]))));
                rl.allow.delete(path);
                const d = L.data || data, fp = m14 && m14[3] && Array.isArray(d.stores) ? planFp(d.stores) : null;
                const pr = innerSet.call(this, d, opts);
                if (m14 && m14[3]) Promise.resolve(pr).then(() => noteSaved(path, d, fp), () => {});
                return pr;
            }
            if (rl.stop && rl.stop === m14[2]) return Promise.reject(new Error(PL.routeMessage(PL.lockedRoutes(m14[2], m14[1]))));
            mark();
            const ref = this;
            gateSoon(m14[2]);
            return new Promise((res, rej) => {
                const prev = sv.pend.get(path);
                if (prev) { prev.data = Object.assign({}, prev.data, data); prev.ref = ref; prev.waiters.push({ res, rej }); }
                else sv.pend.set(path, { ref, data: Object.assign({}, data), opts, waiters: [{ res, rej }] });
                if (!sv.first) sv.first = Date.now();
                clearTimeout(sv.tmr);
                sv.tmr = setTimeout(flushSaves, Math.max(0, Math.min(SAVE_WAIT, sv.first + SAVE_MAX - Date.now())));
                saveBadge();
            });
        };
        DocProto.set._rpnDefer = true;
        ['update', 'delete'].forEach(n => {
            const o = DocProto[n];
            if (typeof o !== 'function') return;
            DocProto[n] = function (data) {
                const path = this.path || '', m = ROUTE_RE.exec(path);
                const L = lockDirect(path, data, n);
                if (L.why) return Promise.reject(new Error(L.why));
                flushSaves(); sv.last.delete(path);
                if (rl.stop && m && rl.stop === m[2]) return Promise.reject(new Error(PL.routeMessage(PL.lockedRoutes(m[2], m[1]))));
                const pr = (n === 'update' && L.data) ? o.call(this, L.data) : o.apply(this, arguments);
                if (m && n === 'delete') { rl.base.delete(path); if (PL && PL.noteRoute) Promise.resolve(pr).then(() => PL.noteRoute(m[2], m[3], { by: '', at: '' }, m[1]), () => {}); }
                return pr;
            };
        });
        const og = DocProto.get;
        DocProto.get = function () {
            const path = this.path || '', args = arguments, self = this;
            flushSaves();
            const f = sv.fly.get(path);
            const p = f ? within(f, 8000).then(() => og.apply(self, args)) : og.apply(self, args);
            if (!ROUTE_RE.test(path)) return p;
            return Promise.resolve(p).then(snap => { if (!sv.pend.has(path) && !sv.fly.has(path)) noteSnap(path, snap); return snap; });   // อ่านเอกสารที่เพิ่งส่ง — รอให้ server รับก่อน
        };
        const Q = fs.Query && fs.Query.prototype;
        if (Q && Q.get) {
            const oq = Q.get;
            Q.get = function () {
                const args = arguments, self = this;
                flushSaves();
                return sv.fly.size ? within(Promise.all([...sv.fly.values()]), 8000).then(() => oq.apply(self, args)) : oq.apply(self, args);
            };
        }
        [[fs.WriteBatch && fs.WriteBatch.prototype, 'commit'], [fs.CollectionReference && fs.CollectionReference.prototype, 'add'],
         [fs.Firestore && fs.Firestore.prototype, 'runTransaction']].forEach(([proto, n]) => {
            if (!proto || typeof proto[n] !== 'function') return;
            const o = proto[n];
            proto[n] = function () { flushSaves(); sv.last.clear(); return o.apply(this, arguments); };
        });
        window.addEventListener('pagehide', flushSaves);
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSaves(); });
        window.addEventListener('beforeunload', (e) => {
            if (!sv.pend.size && !sv.fly.size) return;                               // ไม่มี persistence แล้ว (rpn-online-pre.js) — กำลังส่งอยู่ก็ต้องรอ
            flushSaves();
            e.preventDefault(); e.returnValue = '';                                  // ให้เวลาส่งให้เสร็จ (มักไม่ถึงตรงนี้ — รอแค่ ~1 วิ)
        });
    }
    // ② รวมการวาดจอ/บันทึกภายในฟังก์ชันเดียว
    const batchOne = (obj, name) => {
        const f = obj && obj[name];
        if (typeof f !== 'function' || f._rpnBatch) return !!(f && f._rpnBatch);
        const w = function () {
            if (UI.render._rpnHold) return f.apply(this, arguments);                 // ซ้อนกันอยู่แล้ว — ชั้นนอกสุดจัดการ
            const R = UI.render, S = App.saveDB;
            let r = 0, s = 0;
            UI.render = function () { r++; }; UI.render._rpnHold = true;
            App.saveDB = function () { s++; };
            try { return f.apply(this, arguments); }
            finally {
                UI.render = R; App.saveDB = S;
                if (s) { try { App.saveDB(); } catch (e) { console.warn('[rpn-online] saveDB', e); } }
                if (r) UI.render();
            }
        };
        w._rpnBatch = true;
        obj[name] = w;
        return true;
    };
    const wireBatch = () => {
        if (typeof StoreMgr === 'undefined' || typeof UI === 'undefined' || typeof App === 'undefined') return false;
        return ['changeDay', 'assignSelected'].map(n => batchOne(StoreMgr, n)).every(Boolean);
    };
    const wireSwitchFlush = () => {
        if (typeof App === 'undefined' || typeof App.switchRoute !== 'function') return false;
        if (App.switchRoute._rpnFlush) return true;
        const o = App.switchRoute;
        App.switchRoute = function () { flushSaves(); return o.apply(this, arguments); };
        App.switchRoute._rpnFlush = true;
        return true;
    };

    // ── 12) กัน "สายที่โหลดไม่สำเร็จ" ถูกมองว่าว่าง 0 ร้านแล้วบันทึกทับของจริง (2026-12-17, 402 ม.ค. V01–V03 โชว์ 0) ──
    // RPN หลายจุดเปลี่ยน "อ่านไม่สำเร็จ" เป็น [] (admin-data.js _loadAllRoutes สายแรก · multi-route.js apply/_loadAll)
    // และแผงเลือกสายโชว์ 0 ทั้งที่ยังไม่มีข้อมูล → ย้ายร้านเข้าสายนั้นแล้วบันทึก = ร้านทั้งสายบน server ถูกทับ
    // ① จำผลการอ่านเอกสารสายจริงทุกครั้ง (pending / failed / ok) ของเดือนที่กำลังโหลด
    // ② ห้ามบันทึกร้านของสายที่ยังไม่เคยอ่านสำเร็จ · ถ้ามีคนย้ายร้านเข้าสายแบบนั้นไปแล้ว ห้ามบันทึกทุกสาย (กันร้านหายจากสายต้นทาง)
    // ③ ลองโหลดใหม่เอง + แถบแดงบอก · แผงเลือกสายขึ้น "โหลดไม่ได้" แทน 0 · Sync / ส่งออก DMS รอจนโหลดครบ
    const ld = { ym: '', st: {}, at: {}, busy: false, next: 0, wait: 5000, reloading: false };
    const notOk = () => Object.keys(ld.st).filter(r => ld.st[r] !== 'ok');
    const failedList = () => notOk().filter(r => ld.st[r] === 'failed' && Date.now() - (ld.at[r] || 0) > 4000);
    const memOf = (r) => ((State.db && State.db.routes) || {})[r];
    const repaint = () => {
        try { Runs._memoClear && Runs._memoClear(); Runs.bump && Runs.bump(); } catch (e) {}
        try { if (typeof MultiRoute !== 'undefined' && MultiRoute.rebuild) MultiRoute.rebuild(); } catch (e) {}
        try { UI.render(); } catch (e) {}
        try { if (typeof MultiRoute !== 'undefined' && MultiRoute.panel) MultiRoute.panel(); } catch (e) {}
    };
    const markLoaded = (ym, rt, snap) => {
        ld.st[rt] = 'ok'; delete ld.at[rt];
        // ผู้เรียกเดิมอาจเลิกรอไปแล้ว (timeout) หรือใส่ [] ไว้ตอนพลาด → เติมร้านจริงให้ถ้าหน่วยความจำยังว่าง
        setTimeout(() => {
            if (ld.ym !== ym || ld.st[rt] !== 'ok') return;
            if (State.db._failedRoutes) delete State.db._failedRoutes[rt];
            const stores = (snap.data() || {}).stores || [], mem = memOf(rt);
            if (Array.isArray(mem) && (mem.length || !stores.length)) return;
            State.db.routes[rt] = stores;
            if (State.localActiveRoute === rt && !(typeof MultiRoute !== 'undefined' && MultiRoute.multi)) State.stores = stores;
            cal.done[rt] = false;
            repaint();
        }, 0);
    };
    if (DocProto && typeof DocProto.get === 'function' && !DocProto.get._rpnLoad) {
        const og = DocProto.get;
        DocProto.get = function () {
            const p = og.apply(this, arguments);
            const m = ROUTE_RE.exec(this.path || '');
            if (!m || m[1] !== window.CENTER_DOC || m[2] !== ld.ym || !ld.st[m[3]] || ld.st[m[3]] === 'ok') return p;
            const st = ld.st, fail = () => { if (ld.st === st && st[m[3]] !== 'ok') { if (st[m[3]] !== 'failed') ld.at[m[3]] = Date.now(); st[m[3]] = 'failed'; } };
            return Promise.resolve(p).then(snap => {
                if (ld.st !== st || st[m[3]] === 'ok') return snap;
                if (!snap.exists && snap.metadata && snap.metadata.fromCache) fail();        // ออฟไลน์ + ไม่มีในแคช ≠ ไม่มีร้าน
                else markLoaded(m[2], m[3], snap);
                return snap;
            }, e => { fail(); throw e; });
        };
        DocProto.get._rpnLoad = true;
    }
    /** คืนเหตุผลที่ห้ามบันทึก ('' = ผ่าน) */
    const loadGuard = (path, data) => {
        const m = ROUTE_RE.exec(path || '');
        if (!m || m[1] !== window.CENTER_DOC || m[2] !== ld.ym || !data || !Array.isArray(data.stores)) return '';
        const bad = notOk();
        if (!bad.length) return '';
        const mem = memOf(m[3]);
        // เขียนชุดที่ไม่ใช่ของในหน่วยความจำ (นำเข้าจากไฟล์ระบบทั้งเดือน) — ไม่เกี่ยวกับการโหลด ปล่อยผ่าน
        if (data.stores !== mem && sigOf(data.stores) !== sigOf(mem)) return '';
        const dirty = bad.filter(r => Array.isArray(memOf(r)) && memOf(r).length);
        if (dirty.length) {
            if (!ld.reloading) {
                ld.reloading = true;
                setTimeout(() => Promise.resolve(App._loadPlan(m[2], true)).catch(() => {}).then(() => { ld.reloading = false; }), 50);
            }
            return `สาย ${dirty.join(', ')} ยังโหลดไม่สำเร็จ แต่มีการย้ายร้านเข้าไป — ไม่บันทึก และโหลดแผนจาก server ใหม่ (การแก้ครั้งล่าสุดต้องทำใหม่)`;
        }
        if (!bad.includes(m[3])) return '';
        ld.next = 0;
        return `สาย ${m[3]} ยังโหลดไม่สำเร็จ — ไม่บันทึก กันร้านบน server ถูกทับ รอโหลดครบแล้วแก้อีกครั้ง`;
    };
    let loadToast = 0;
    const tellBlocked = (why) => {
        console.error('[loadGuard]', why);
        if (Date.now() - loadToast < 3000) return;
        loadToast = Date.now();
        setTimeout(() => { try { UI.showErrorToast('⛔ ' + why); } catch (e) {} }, 150);      // ให้ขึ้นหลัง "บันทึกไม่สำเร็จ" ของ RPN
    };
    if (DocProto) ['set', 'update'].forEach(n => {
        const o = DocProto[n];
        if (typeof o !== 'function') return;
        DocProto[n] = function (data, opts) {
            const path = this.path || '', why = loadGuard(path, data);
            if (why) { tellBlocked(why); return Promise.reject(new Error(why)); }
            // บันทึกระหว่างโหลดยังไม่ครบ: RPN สร้าง routeList จากสายที่อยู่ในหน่วยความจำ → เติมสายที่ยังไม่มา ไม่งั้นหลุดจากแผน
            const pm = PLAN_RE.exec(path);
            if (pm && pm[1] === window.CENTER_DOC && pm[2] === ld.ym && data && Array.isArray(data.routeList)) {
                const miss = notOk().filter(r => !(r in ((State.db && State.db.routes) || {})) && !data.routeList.includes(r));
                if (miss.length) {
                    data = Object.assign({}, data, { routeList: data.routeList.concat(miss).sort((a, b) => a.localeCompare(b, 'th', { numeric: true })) });
                    return opts === undefined ? o.call(this, data) : o.call(this, data, opts);
                }
            }
            return o.apply(this, arguments);
        };
        Object.assign(DocProto[n], o);
    });
    const BatchP = fs.WriteBatch && fs.WriteBatch.prototype;
    if (BatchP) ['set', 'update'].forEach(n => {
        const o = BatchP[n];
        if (typeof o !== 'function') return;
        BatchP[n] = function (ref, data) {
            const why = loadGuard(ref && ref.path, data);
            if (why) { tellBlocked(why); throw new Error(why); }
            return o.apply(this, arguments);
        };
    });
    const retryLoad = async (manual) => {
        if (ld.busy || !ld.ym || cal.loading) return;
        const list = manual ? notOk() : failedList();
        if (!list.length) { ld.wait = 5000; return; }
        if (!manual && Date.now() < ld.next) return;
        ld.busy = true;
        const ym = ld.ym;
        try {
            for (const r of list) {
                if (ld.ym !== ym) break;
                try { await Promise.race([App.planRoutesCol(ym).doc(r).get(), sleep(20000)]); } catch (e) {}
            }
        } finally {
            ld.busy = false;
            ld.next = Date.now() + ld.wait;
            ld.wait = Math.min(60000, ld.wait * 2);
            loadBanner();
        }
    };
    bridge.retryLoad = () => retryLoad(true);
    bridge.notLoaded = notOk;
    const loadBanner = () => {
        const list = failedList();
        let el = document.getElementById('rpn-load-banner');
        if (!list.length) { if (el) el.remove(); return; }
        const text = `⛔ โหลดไม่สำเร็จ ${list.length} สาย: ${list.join(', ')} — ร้านไม่ได้หาย แค่ยังโหลดไม่ได้ · สายเหล่านี้ยังบันทึกไม่ได้ ระบบกำลังลองใหม่ให้`;
        if (!el) {
            el = document.createElement('div');
            el.id = 'rpn-load-banner';
            el.style.cssText = 'position:fixed;top:44px;left:50%;transform:translateX(-50%);z-index:9998;background:#991b1b;color:#fff;max-width:92vw;' +
                'padding:8px 14px;border-radius:14px;font-size:12px;font-weight:700;line-height:1.5;box-shadow:0 4px 14px rgba(0,0,0,.25);display:flex;gap:10px;align-items:center;';
            el.innerHTML = '<span></span><button style="background:#fff;color:#991b1b;border-radius:8px;padding:4px 10px;font-weight:800;white-space:nowrap;">🔄 โหลดใหม่</button>';
            el.querySelector('button').onclick = () => { ld.wait = 5000; retryLoad(true); };
            document.body.appendChild(el);
        }
        const sp = el.querySelector('span');
        if (sp.textContent !== text) sp.textContent = text;
    };
    const wireLoad = () => {
        if (typeof App === 'undefined' || typeof App._loadAllRoutes !== 'function') return false;
        if (App._loadAllRoutes._rpnLoad) return true;
        const o = App._loadAllRoutes;
        App._loadAllRoutes = function (ym, routeList) {
            ld.ym = ym; ld.st = {}; ld.at = {}; ld.wait = 5000; ld.next = 0;
            (routeList || []).forEach(r => { ld.st[r] = 'pending'; });
            State.db._failedRoutes = {};                                                  // RPN ไม่ล้างตอนสลับเดือน — ป้ายพลาดของเดือนก่อนค้าง
            return o.apply(this, arguments);
        };
        App._loadAllRoutes._rpnLoad = true;
        return true;
    };
    wireLoad();
    const wireLoadUi = () => {
        if (typeof MultiRoute !== 'undefined' && MultiRoute.panel && !MultiRoute.panel._rpnLoad) {
            const o = MultiRoute.panel;
            MultiRoute.panel = function () {
                const r = o.apply(this, arguments);
                try {
                    const bad = ld.ym ? notOk() : [];
                    if (bad.length) document.querySelectorAll('#multi-route-panel button[onclick*="pickRoute("]').forEach(b => {
                        const rt = b.textContent.trim(), c = b.parentElement.lastElementChild;
                        if (!bad.includes(rt) || !c) return;
                        const f = ld.st[rt] === 'failed';
                        c.textContent = f ? 'โหลดไม่ได้' : 'กำลังโหลด';
                        if (f) c.style.cssText = 'color:#dc2626;font-weight:800;font-size:10px;white-space:nowrap;';
                    });
                } catch (e) {}
                return r;
            };
            MultiRoute.panel._rpnLoad = true;
        }
        // แถบของเราลองใหม่เอง + มีปุ่ม — ไม่ต้องขึ้นกล่องของ RPN ซ้อน
        if (typeof UI !== 'undefined' && UI._showRetryFailedToast) UI._showRetryFailedToast = () => {};
        const needAll = (obj, name, what) => {
            if (!obj || typeof obj[name] !== 'function' || obj[name]._rpnLoad) return;
            const o = obj[name];
            obj[name] = function () {
                const bad = ld.ym ? notOk() : [];
                if (bad.length) { ld.next = 0; retryLoad(); UI.showErrorToast(`⏳ ยังโหลดไม่ครบ (${bad.join(', ')}) — ${what}ไม่ได้จนกว่าจะโหลดครบ`); return; }
                return o.apply(this, arguments);
            };
            Object.assign(obj[name], o, { _rpnLoad: true });
        };
        if (typeof DmsExport !== 'undefined') { needAll(DmsExport, 'open', 'ส่งออก DMS '); needAll(DmsExport, 'run', 'ส่งออก DMS '); }
        if (window.Month) ['openSync', 'pick', 'applySync'].forEach(n => needAll(Month, n, 'Sync '));
    };

    // ── 13) แผน Master (2026-12-17, ผู้ใช้ขอ) — "ภาพถ่ายแผนที่ดีที่สุด" ไว้ตั้งเดือนใหม่ ────────────────────────
    // เก็บ: ปุ่ม "⭐ Master" ข้าง "+ เพิ่มเดือน" → อ่านเดือนที่เปิดอยู่จาก server → คืนร้านที่แบ่งเพราะเซลหยุด (dayOffs)
    //   และรวมครั้งที่แยกเฉพาะเดือน (runOf) → ไม่เก็บปฏิทิน / วันหยุด / การยืนยัน / CY / rpnCal
    // ใช้: หน้าต่าง "เพิ่มเดือน" เลือกต้นทาง Master → RPN คัดลอกเดือนล่าสุดตามปกติ (ปฏิทิน ร้านใหม่ ร้านพัก) แล้วเราวาง
    //   วัน/ลำดับ/ตลาดของ Master ทับบน server ก่อนเปิดเดือนใหม่ (ก่อน stripCY ของ month.js)
    // ที่เก็บ: appData/{ศูนย์}_main/history/9999_12 = { versions: [...] } + routes/{id}__{สาย} (ใช้กฎของ history เดิม
    //   ทุกครั้งที่เก็บ = รุ่นใหม่ ไม่ทับของเดิม · เขียนรายการรุ่นเป็นคำสั่งสุดท้าย เก็บไม่ครบ = ไม่มีรุ่นนั้นให้เลือก)
    const MASTER_YM = '9999_12';
    const mst = { using: '', list: null, pv: null, busy: false };
    const copy = (v) => JSON.parse(JSON.stringify(v));
    const mEsc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const DAY_KEYS = ['fqs', 'fqRun', 'vd', 'cys'];
    const mRef = () => App.dbRef.collection('history').doc(MASTER_YM);
    const calcOf = (cfg) => { const c = cfg || {}; return { mode: c.mode || 'cycle', cycleDays: c.mode && c.mode !== 'cycle' ? 0 : (parseInt(c.cycleDays, 10) || 24) }; };
    const sameCalc = (a, b) => !!a && !!b && a.mode === b.mode && a.cycleDays === b.cycleDays;

    /** อ่านทั้งเดือนจาก server — สายไหนอ่านไม่ได้/ไม่มีเอกสาร = throw (ห้ามถือว่าว่าง) */
    const readMonth = async (ym) => {
        await flushSaves();
        const p = await fromServer(App.planRef(ym));
        if (!p.exists) throw new Error('ไม่พบแผนเดือน ' + ym);
        const plan = p.data() || {}, routes = {};
        await Promise.all((plan.routeList || []).map(async r => {
            const d = await fromServer(App.planRoutesCol(ym).doc(r));
            if (!d.exists) { if (r === UNASSIGNED) { routes[r] = { stores: [] }; return; } throw new Error('ไม่พบข้อมูลสาย ' + r); }
            routes[r] = d.data() || {};
        }));
        return { ym, plan, routes };
    };
    /** คืนร้านเซลหยุดของสายนี้ (ล่าสุดก่อน) แก้ stores ในที่ */
    const undoDayOffs = (stores, recs) => {
        let n = 0; const skipped = [];
        (recs || []).slice().sort((a, b) => String(b.at).localeCompare(String(a.at))).forEach(rec => {
            const r = restoreRec(stores, rec); n += r.restored; skipped.push(...r.skipped);
        });
        return { n, skipped };
    };
    /** ครั้งที่แยกเฉพาะเดือน (runs.js) รวมกลับ — แบบเดียวกับ Runs.resetAll (fold = แผนถาวร เก็บไว้ ล้างแค่วันที่) */
    const dropRuns = (stores) => {
        stores.forEach(s => {
            delete s.fqRun;
            if (!s.runOf) return;
            Object.keys(s.runOf).forEach(k => {
                const r = s.runOf[k];
                if (r && r.fold) { delete r.date; return; }
                s.days = (s.days || []).filter(d => d !== k);
                ['seqs', 'cys', 'fqs', 'vd'].forEach(f => { if (s[f] && typeof s[f] === 'object') delete s[f][k]; });
                delete s.runOf[k];
                s.freq = s.days.length > 1 ? 2 : 1;
            });
            if (!Object.keys(s.runOf).length) delete s.runOf;
        });
    };
    /** เดือน → ชุดร้านของ Master (ไม่แก้ของที่ส่งเข้ามา) */
    const toMaster = (month) => {
        const out = { routes: {}, calc: {}, restored: 0, skipped: [], stores: 0, noDay: 0 };
        Object.keys(month.routes).filter(r => r !== UNASSIGNED).forEach(r => {
            const doc = month.routes[r], list = copy(doc.stores || []);
            const u = undoDayOffs(list, doc.dayOffs);
            out.restored += u.n; u.skipped.forEach(n => out.skipped.push(r + ': ' + n));
            dropRuns(list);
            list.forEach(s => {
                s.cy = ''; s.cys = {}; s.selected = false;
                if (!s.inactive) { out.stores++; if (!(s.days || []).length) out.noDay++; }
            });
            out.routes[r] = list;
            out.calc[r] = calcOf(doc.calendarOverride || month.plan.calendarConfig);
        });
        return out;
    };

    /** วาง Master ทับเดือนล่าสุด · back = Set รหัสร้านที่ให้ย้ายกลับสายตาม Master · calc = วิธีนับวันของเดือนใหม่รายสาย
     *  → { routes: {สาย: stores}, st: สถิติ } · ไม่แก้ของที่ส่งเข้ามา */
    const mergeMaster = (masterRoutes, masterCalc, latest, calc, back) => {
        const st = { same: 0, day: [], seq: 0, fresh: [], moved: [], gone: 0, off: 0, badCal: [], remap: [] };
        const out = {}, M = {}, where = {};
        Object.keys(latest.routes).forEach(r => {
            const list = copy(latest.routes[r].stores || []);
            undoDayOffs(list, latest.routes[r].dayOffs);
            out[r] = list;
            list.forEach(s => { where[String(s.id)] = r; });
        });
        const usable = (r) => r !== UNASSIGNED && out[r] && masterRoutes[r] && (sameCalc(masterCalc[r], calc[r]) || (st.badCal.includes(r) || st.badCal.push(r), false));
        Object.keys(masterRoutes).forEach(r => {
            const ok = usable(r);
            masterRoutes[r].forEach(s => {
                if (s.inactive || !(s.days || []).length) return;
                const id = String(s.id);
                if (!where[id]) { st.gone++; return; }
                if (ok) M[id] = { r, s };
            });
        });
        const KEEP = ['freq', 'marketName', 'f2custom', 'fqs', 'vd', 'runOf'];
        const lay = (s, m) => {
            s.days = m.days.slice(); s.seqs = Object.assign({}, m.seqs);      // ไม่ล้าง cy/cys — stripCY (month.js) ต้องเห็นเลขสูงสุดก่อนล้างเอง ไม่งั้น CY เดือนใหม่ซ้ำ
            KEEP.forEach(k => { if (m[k] !== undefined && m[k] !== '') s[k] = copy(m[k]); else if (k !== 'marketName' && k !== 'freq') delete s[k]; });
            delete s.fqRun;
        };
        // ร้านที่สายเปลี่ยนหลังเก็บ Master — ค่าเริ่มต้นใช้สายล่าสุด · ผู้ใช้เลือกให้กลับได้
        Object.keys(out).forEach(r => out[r].slice().forEach(s => {
            const id = String(s.id), m = M[id];
            if (!m || s.inactive || m.r === r) return;
            const yes = !!(back && back.has(id));
            st.moved.push({ id, name: s.name || '', from: m.r, to: r, days: m.s.days.join(', '), now: (s.days || []).join(', '), back: yes });
            if (yes) { out[r] = out[r].filter(x => x !== s); s.route = m.r; s._mv = 1; out[m.r].push(s); }
        }));
        Object.keys(out).filter(r => r !== UNASSIGNED && masterRoutes[r] && !st.badCal.includes(r)).forEach(r => {
            const list = out[r], act = list.filter(s => !s.inactive);
            const isM = (s) => { const m = M[String(s.id)]; return m && m.r === r ? m.s : null; };
            // ตลาดที่ถูกสลับ/เปลี่ยนชื่อหลังเก็บ Master: ร้านใหม่ต้องตามตลาดไป ไม่ใช่ยึดเลขวัน → ให้ร้านเดิมโหวต
            const vd = {}, vn = {}, add = (o, a, b) => { const t = o[a] || (o[a] = {}); t[b] = (t[b] || 0) + 1; };
            act.forEach(s => {
                const m = isM(s); if (!m || s._mv) return;
                const a = s.days || [], b = m.days;
                a.forEach((d, i) => { if (b.includes(d)) add(vd, d, d); else if (a.length === b.length) add(vd, d, b[i]); });
                if (s.marketName && m.marketName) add(vn, s.marketName, m.marketName);
            });
            const top = (o, k) => { if (!o[k]) return k; const e = Object.entries(o[k]).sort((x, y) => y[1] - x[1]), n = e.reduce((a, x) => a + x[1], 0); return e[0][1] * 2 > n ? e[0][0] : k; };
            const mixed = new Set();
            act.forEach(s => {
                const m = isM(s);
                if (m) {
                    if (!s._mv) {
                        const a = (s.days || []).slice().sort().join(), b = m.days.slice().sort().join();
                        if (a !== b) st.day.push({ r, name: s.name || s.id, from: (s.days || []).join(', ') || '-', to: m.days.join(', ') });
                        else if (a.split(',').some(d => ((s.seqs || {})[d] || 0) !== ((m.seqs || {})[d] || 0))) st.seq++;
                        else st.same++;
                    }
                    lay(s, m); return;
                }
                const old = (s.days || []).slice(), nd = old.map(d => top(vd, d));
                if (old.length && new Set(nd).size === old.length && nd.some((d, i) => d !== old[i])) {
                    ['seqs'].concat(DAY_KEYS).forEach(k => {
                        if (!s[k] || typeof s[k] !== 'object') return;
                        const o = {}; Object.keys(s[k]).forEach(d => { const i = old.indexOf(d); o[i < 0 ? d : nd[i]] = s[k][d]; }); s[k] = o;
                    });
                    s.days = nd.slice().sort((a, b) => dn(a) - dn(b));
                    st.remap.push({ r, name: s.name || s.id, from: old.join(', '), to: s.days.join(', ') });
                }
                if (s.marketName) s.marketName = top(vn, s.marketName);
                (s.days || []).forEach(d => mixed.add(d));
                st.fresh.push({ r, name: s.name || s.id, day: (s.days || []).join(', ') || 'ยังไม่จัดวัน' });
            });
            // วันที่มีร้านนอก Master ปนอยู่ → เรียงเลขคิวใหม่ไม่ให้ซ้ำ (เลขเท่ากัน: ร้านของ Master มาก่อน)
            mixed.forEach(d => act.filter(s => (s.days || []).includes(d))
                .map((s, i) => ({ s, i, q: Number((s.seqs || {})[d]) || 1e6, n: isM(s) ? 0 : 1 }))
                .sort((a, b) => a.q - b.q || a.n - b.n || a.i - b.i)
                .forEach((x, i) => { if (!x.s.seqs) x.s.seqs = {}; x.s.seqs[d] = i + 1; }));
        });
        Object.keys(out).forEach(r => out[r].forEach(s => { delete s._mv; if (s.inactive && M[String(s.id)]) st.off++; }));
        return { routes: out, st };
    };
    bridge._master = { toMaster, mergeMaster };                                      // ให้ทดสอบได้

    const masterList = async () => {
        const d = await fromServer(mRef());
        return ((d.exists && d.data().versions) || []).slice().sort((a, b) => String(b.at).localeCompare(String(a.at)));
    };
    const readMaster = async (v) => {
        const routes = {};
        await Promise.all(v.routes.map(async r => {
            const d = await fromServer(mRef().collection('routes').doc(v.id + '__' + r));
            if (!d.exists || sigOf(d.data().stores) !== v.sigs[r]) throw new Error('Master สาย ' + r + ' ไม่ครบ');
            routes[r] = d.data().stores;
        }));
        return routes;
    };
    const when = (at) => { const d = new Date(at); return isNaN(d) ? '' : d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' }) + ' ' + d.toTimeString().slice(0, 5); };
    const vLabel = (v) => `⭐ Master จาก ${App.ymToLabel(v.srcYM)} (เก็บ ${when(v.at)})`;

    /** เก็บเดือนที่เปิดอยู่เป็น Master รุ่นใหม่ */
    const saveMaster = async () => {
        if (mst.busy) return;
        const ym = curYM();
        if (!ym) return;
        mst.busy = true;
        try {
            UI.showLoader('กำลังตรวจแผน ' + App.ymToLabel(ym) + '...', '');
            const m = toMaster(await readMonth(ym));
            const names = Object.keys(m.routes).filter(r => m.routes[r].length);
            UI.hideLoader();
            if (!m.stores) return UI.showErrorToast('⛔ เดือนนี้ยังไม่มีร้าน เก็บเป็น Master ไม่ได้');
            const big = names.filter(r => m.routes[r].length > 2000);
            if (big.length) return UI.showErrorToast('⛔ สาย ' + big.join(', ') + ' มีเกิน 2,000 ร้าน เก็บไม่ได้');
            if (!confirm(`⭐ เก็บแผน ${App.ymToLabel(ym)} เป็น Master?\n\n${names.length} สาย · ${m.stores.toLocaleString()} ร้าน\n` +
                (m.restored ? `• คืนร้านที่แบ่งเพราะเซลหยุดกลับวันเดิมใน Master ${m.restored} ร้าน\n` : '') +
                (m.skipped.length ? `• ⚠️ คืนไม่ได้ ${m.skipped.length} ร้าน (ถูกแก้ต่อหลังแบ่ง) — เก็บตามวันปัจจุบัน\n` : '') +
                (m.noDay ? `• ⚠️ ยังไม่จัดวัน ${m.noDay} ร้าน — ตอนตั้งเดือนใหม่จะใช้วันจากเดือนล่าสุดแทน\n` : '') +
                `\nไม่เก็บ: วันหยุด/ปฏิทิน การยืนยันของเซล เลข CY\nแผน ${App.ymToLabel(ym)} ไม่เปลี่ยน และ Master รุ่นเก่ายังอยู่`)) return;
            UI.showLoader('กำลังเก็บ Master...', '');
            const at = new Date(), id = at.toISOString().replace(/\D/g, '').slice(0, 14), sigs = {}, calc = {};
            let by = '';
            try { const ss = Auth.getSession(); by = (ss && (ss.displayName || ss.username)) || ''; } catch (e) {}
            await Promise.all(names.map(async r => {
                sigs[r] = sigOf(m.routes[r]); calc[r] = m.calc[r];
                const ref = mRef().collection('routes').doc(id + '__' + r);
                await ref.set({ stores: m.routes[r], master: { id, route: r, srcYM: ym } });
                const back = await fromServer(ref);
                if (!back.exists || back.data().stores.length !== m.routes[r].length || sigOf(back.data().stores) !== sigs[r]) throw new Error('ตรวจทานสาย ' + r + ' ไม่ตรง');
            }));
            await mRef().set({ master: true, versions: firebase.firestore.FieldValue.arrayUnion({ id, srcYM: ym, at: at.toISOString(), by, routes: names, stores: m.stores, sigs, calc }) }, { merge: true });
            UI.showSaveToast(`⭐ เก็บ Master จาก ${App.ymToLabel(ym)} แล้ว — ${names.length} สาย ${m.stores.toLocaleString()} ร้าน`);
        } catch (e) {
            console.error('[master] save', e);
            UI.showErrorToast('❌ เก็บ Master ไม่สำเร็จ: ' + (e.message || e) + ' — Master เดิมและแผนไม่เปลี่ยน');
        } finally { mst.busy = false; UI.hideLoader(); }
    };
    bridge.saveMaster = saveMaster;

    /** อ่าน Master + เดือนล่าสุด แล้วคำนวณว่าเดือนใหม่จะได้อะไร */
    const loadPreview = async (v, ym) => {
        const src = await App._latestRealPlan(ym);
        if (!src) throw new Error('ไม่พบแผนเดือนล่าสุด');
        const [routes, latest, shell] = await Promise.all([readMaster(v), readMonth(src), shellInfo(ym)]);
        const calc = {};
        Object.keys(latest.routes).forEach(r => {                                     // ปฏิทินที่เดือนใหม่จะได้ (ตาม createPlan ของ RPN)
            const ov = latest.routes[r].calendarOverride;
            calc[r] = calcOf(shell.overrides[r] || (ov && ov.source !== 'import' ? ov : null) || shell.calendarConfig || latest.plan.calendarConfig);
        });
        return { v, ym, src, routes, latest, calc };
    };
    const monthSig = (m) => hash(Object.keys(m.routes).sort().map(r => r + ':' + hash(JSON.stringify((m.routes[r].stores || []).map(s => [s.id, s.days, s.seqs, s.marketName, !!s.inactive])))).join('|'));
    const createFromMaster = async (pv, back) => {
        const now = await readMonth(pv.src);
        if (monthSig(now) !== monthSig(pv.latest)) { UI.showErrorToast(`⚠️ แผน ${App.ymToLabel(pv.src)} เพิ่งถูกแก้ — ดูตัวเลขใหม่แล้วกดสร้างอีกครั้ง`); return false; }
        const res = mergeMaster(pv.routes, pv.v.calc, pv.latest, pv.calc, back);
        const origSwitch = App.switchPlan;
        let applied = false, err = null;
        mst.using = pv.ym;
        // createPlan เขียนครบแล้วเรียก switchPlan(เดือนใหม่) เป็นขั้นสุดท้าย → วาง Master บน server ตรงนี้ ก่อนโหลดขึ้นจอ
        App.switchPlan = async function (ym) {
            if (ym === pv.ym && !applied) {
                applied = true;
                try {
                    const made = await fromServer(App.planRef(ym));
                    if (!made.exists || made.data().copiedFrom !== pv.src) throw new Error('เดือนใหม่ไม่ได้คัดลอกจาก ' + pv.src);
                    const jobs = Object.keys(res.routes).map(async r => {
                        const ref = App.planRoutesCol(ym).doc(r);
                        await ref.set({ stores: res.routes[r] }, { merge: true });
                        const d = await fromServer(ref);
                        if (!d.exists || d.data().stores.length !== res.routes[r].length || sigOf(d.data().stores) !== sigOf(res.routes[r])) throw new Error('ตรวจทานสาย ' + r + ' ไม่ตรง');
                    });
                    flushSaves();
                    const bad = (await Promise.allSettled(jobs)).find(x => x.status === 'rejected');
                    if (bad) throw bad.reason;
                    await App.planRef(ym).set({ fromMaster: { id: pv.v.id, srcYM: pv.v.srcYM, at: new Date().toISOString() } }, { merge: true });
                } catch (e) { err = e; console.error('[master] apply', e); }
            }
            return origSwitch.apply(this, arguments);
        };
        try { await App.createPlan(pv.ym, pv.src); }
        finally { App.switchPlan = origSwitch; mst.using = ''; }
        if (err) alert(`⛔ สร้างเดือน ${App.ymToLabel(pv.ym)} แล้ว แต่ใส่ Master ไม่ครบ: ${err.message || err}\n\nอย่าเพิ่งใช้เดือนนี้ — กด "ลบเดือน" แล้วสร้างใหม่`);
        else if (applied) UI.showSaveToast(`⭐ ตั้ง ${App.ymToLabel(pv.ym)} จาก Master แล้ว — ตั้งวันหยุดของเดือนใหม่ต่อได้เลย`);
        return applied && !err;
    };

    // หน้าจอ
    const lines = (arr, f) => arr.slice(0, 200).map(f).join('') + (arr.length > 200 ? `<div>… อีก ${arr.length - 200} ร้าน</div>` : '');
    const fold = (title, arr, f) => arr.length ? `<details class="border border-gray-200 rounded-lg px-3 py-1.5"><summary class="cursor-pointer font-bold">${title} ${arr.length.toLocaleString()} ร้าน</summary><div class="max-h-40 overflow-auto mt-1 space-y-0.5">${lines(arr, f)}</div></details>` : '';
    const D = (v) => mEsc(String(v).replace(/Day /g, 'D'));
    const renderPreview = () => {
        const box = document.getElementById('rpn-master-pv'), pv = mst.pv;
        if (!box || !pv) return;
        const { st } = mergeMaster(pv.routes, pv.v.calc, pv.latest, pv.calc, pv.back);
        box.innerHTML = `<div class="text-xs text-gray-700 space-y-1.5">
            <div>เทียบกับ ${mEsc(App.ymToLabel(pv.src))} (เดือนล่าสุด)</div>
            <div>✅ เหมือนกันอยู่แล้ว <b>${st.same.toLocaleString()}</b> ร้าน${st.seq ? ` · ลำดับต่าง <b>${st.seq.toLocaleString()}</b> ร้าน (ใช้ของ Master)` : ''}</div>
            ${fold('📅 วันต่างกัน ใช้วันของ Master', st.day, x => `<div>${mEsc(x.r)} ${mEsc(x.name)}: ${D(x.from)} → <b>${D(x.to)}</b></div>`)}
            ${fold('🆕 ไม่มีใน Master ใช้ตามเดือนล่าสุด', st.fresh, x => `<div>${mEsc(x.r)} ${mEsc(x.name)}: ${D(x.day)}</div>`)}
            ${fold('↪️ ร้านใหม่ที่ขยับวันตามตลาด', st.remap, x => `<div>${mEsc(x.r)} ${mEsc(x.name)}: ${D(x.from)} → <b>${D(x.to)}</b></div>`)}
            ${st.gone + st.off ? `<div>🚫 ปิด/พักไปแล้ว ไม่ดึงกลับ <b>${st.gone + st.off}</b> ร้าน</div>` : ''}
            ${st.badCal.length ? `<div class="bg-red-50 border border-red-200 text-red-700 rounded-lg px-3 py-1.5">⚠️ ${mEsc(st.badCal.join(', '))} นับรอบวันไม่เหมือนตอนเก็บ Master — สายนี้ใช้แผนเดือนล่าสุดแทน</div>` : ''}
            ${st.moved.length ? `<div class="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2"><b>🔀 ย้ายสายหลังเก็บ Master ${st.moved.length} ร้าน</b> — ติ๊กเฉพาะร้านที่จะให้กลับสายเดิม
                <div class="max-h-40 overflow-auto mt-1 space-y-0.5">${st.moved.map(x => `<label class="flex gap-1.5"><input type="checkbox" data-mv="${mEsc(x.id)}" ${x.back ? 'checked' : ''}><span>${mEsc(x.name)}: ตอนนี้ ${mEsc(x.to)} ${D(x.now) || '(ยังไม่จัดวัน)'} · Master ${mEsc(x.from)} ${D(x.days)}</span></label>`).join('')}</div></div>` : ''}
        </div>`;
        box.querySelectorAll('input[data-mv]').forEach(i => { i.onchange = () => { if (i.checked) pv.back.add(i.dataset.mv); else pv.back.delete(i.dataset.mv); }; });
    };
    let pvTok = 0;
    const refreshPreview = async () => {
        const sel = document.getElementById('rpn-master-src'), box = document.getElementById('rpn-master-pv');
        if (!sel || !box) return;
        const tok = ++pvTok, v = (mst.list || []).find(x => x.id === sel.value), ym = (document.getElementById('plan-month-select') || {}).value;
        mst.pv = null; box.innerHTML = '';
        const hint = document.querySelector('#create-plan-modal .bg-emerald-50');
        if (hint) hint.style.display = v ? 'none' : '';
        if (!v || !ym) return;
        box.innerHTML = '<div class="text-xs text-gray-500">⏳ กำลังเทียบ Master กับเดือนล่าสุด…</div>';
        try {
            const pv = await loadPreview(v, ym);
            if (tok !== pvTok) return;
            pv.back = new Set(); mst.pv = pv; renderPreview();
        } catch (e) {
            if (tok !== pvTok) return;
            console.warn('[master] preview', e);
            box.innerHTML = `<div class="text-xs text-red-600">⛔ เทียบไม่ได้: ${mEsc(e.message || e)} — เลือก Master อีกครั้ง หรือใช้เดือนล่าสุด</div>`;
        }
    };
    const wireMaster = () => {
        if (typeof PlanUI === 'undefined' || typeof App === 'undefined' || !PlanUI.openCreatePlan || !App.createPlan || !App.createPlan._guarded) return false;
        if (PlanUI._masterWired) return true;
        const addBtn = document.querySelector('button[onclick="PlanUI.openCreatePlan()"]');
        const monthSel = document.getElementById('plan-month-select');
        if (!addBtn || !monthSel) return false;
        PlanUI._masterWired = true;
        const b = document.createElement('button');
        b.id = 'rpn-master-btn'; b.textContent = '⭐ เก็บเป็น Master'; b.title = 'เก็บแผนเดือนที่เปิดอยู่ไว้เป็นต้นแบบ สำหรับตั้งเดือนใหม่';
        b.className = 'bg-amber-500 hover:bg-amber-400 text-white px-2.5 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap';
        b.onclick = saveMaster;
        addBtn.after(b);
        const wrap = document.createElement('div');
        wrap.innerHTML = `<label class="block text-xs font-bold text-gray-500 uppercase mb-1.5">ตั้งต้นจาก</label>
            <select id="rpn-master-src" class="w-full bg-gray-50 border border-gray-200 rounded-xl px-4 py-2.5 text-sm font-bold outline-none focus:ring-2 focus:ring-indigo-300"></select>
            <div id="rpn-master-pv" class="mt-2" style="max-height:45vh;overflow:auto"></div>`;
        monthSel.parentElement.after(wrap);
        monthSel.addEventListener('change', refreshPreview);
        const sel = wrap.querySelector('select');
        sel.onchange = refreshPreview;
        const oOpen = PlanUI.openCreatePlan, oDo = PlanUI.doCreatePlan;
        PlanUI.openCreatePlan = async function () {
            sel.innerHTML = '<option value="">📅 เดือนล่าสุด</option>'; mst.list = []; refreshPreview();
            const r = await oOpen.apply(this, arguments);
            try {
                mst.list = await masterList();
                sel.innerHTML = '<option value="">📅 เดือนล่าสุด</option>' + mst.list.map(v => `<option value="${mEsc(v.id)}">${mEsc(vLabel(v))}</option>`).join('');
            } catch (e) { console.warn('[master] list', e); sel.innerHTML += '<option value="" disabled>⚠️ อ่านรายการ Master ไม่ได้</option>'; }
            return r;
        };
        PlanUI.doCreatePlan = async function () {
            if (!sel.value) return oDo.apply(this, arguments);
            const pv = mst.pv;
            if (!pv || pv.v.id !== sel.value || pv.ym !== monthSel.value) return UI.showErrorToast('⏳ รอเทียบ Master ให้เสร็จก่อน');
            if (mst.busy) return;
            mst.busy = true;
            try {
                UI.showLoader('กำลังตั้งเดือนจาก Master...', '');
                if ((await planState(pv.ym)) === 'real') return UI.showErrorToast(`⚠️ Plan ${App.ymToLabel(pv.ym)} มีอยู่แล้ว — ไม่ได้สร้างทับ`);
                pvTok++;
                const t = document.getElementById('create-plan-modal');
                t && t.classList.add('hidden');
                if (!(await createFromMaster(pv, pv.back)) && !(State.db.planList || []).includes(pv.ym)) { t && t.classList.remove('hidden'); refreshPreview(); }
            } catch (e) {
                console.error('[master] create', e);
                UI.showErrorToast('❌ ตั้งเดือนจาก Master ไม่สำเร็จ: ' + (e.message || e));
            } finally { mst.busy = false; UI.hideLoader(); }
        };
        return true;
    };

    document.addEventListener('DOMContentLoaded', () => {
        // §11 ครอบชั้นนอกสุด — multi-day.js / seq-tools.js / multi-route.js ครอบหลัง DOMContentLoaded + 2.5 วิ
        // · ตรวจซ้ำเป็นระยะ ถ้ามีโมดูลครอบทับทีหลังก็ครอบชั้นนอกอีกรอบ (ซ้อนกันได้ ชั้นนอกสุดคุม)
        [4000, 8000, 15000, 30000].forEach(t => setTimeout(() => { try { wireBatch(); wireSwitchFlush(); } catch (e) {} }, t));
        // multi-route.js ครอบ App.saveDB / switchRoute หลัง DOMContentLoaded + setTimeout — รอให้ครอบเสร็จก่อน แล้วค่อยครอบชั้นนอก
        const tryActive = (k) => {
            const ready = typeof App !== 'undefined' && App.switchRoute && (String(App.switchRoute).includes('open.push') || k >= 20);
            if (!(ready && wireActive()) && k < 40) setTimeout(() => tryActive(k + 1), 500);
        };
        setTimeout(() => tryActive(0), 1500);
        const tryCopy = (k) => { if (!wireCopy() && k < 40) setTimeout(() => tryCopy(k + 1), 500); };
        setTimeout(() => tryCopy(0), 1500);
        const tryCal = (k) => { if (!wireCal() && k < 40) setTimeout(() => tryCal(k + 1), 500); };
        setTimeout(() => tryCal(0), 1500);
        [0, 400, 1600, 3000].forEach(t => setTimeout(() => { wireImport(); wireSync(); }, t));
        const tryGuard = (k) => { if (!wireCreateGuard() && k < 40) setTimeout(() => tryGuard(k + 1), 500); };
        setTimeout(() => tryGuard(0), 1500);
        setInterval(reconcile, 4000);
        setInterval(lockBanner, 1000);
        setInterval(() => { try { routeBanner(); } catch (e) {} }, 1000);
        [500, 3500, 8000, 15000].forEach(t => setTimeout(() => { try { wireRouteLock(); } catch (e) { console.warn('[routeLock]', e); } }, t));
        [0, 1500, 3500, 8000].forEach(t => setTimeout(() => { try { wireLoad(); wireLoadUi(); } catch (e) { console.warn('[loadGuard]', e); } }, t));
        setInterval(() => { try { loadBanner(); retryLoad(); } catch (e) {} }, 2000);
        const tryMaster = (k) => { if (!wireMaster() && k < 60) setTimeout(() => tryMaster(k + 1), 500); };
        setTimeout(() => tryMaster(0), 1500);
        const tryNaming = (k) => { if (!wireNaming() && k < 40) setTimeout(() => tryNaming(k + 1), 500); };
        setTimeout(() => tryNaming(0), 1500);
    });
})();
