/* =============================================================================
 *  plan-lock.js — ล็อกแผนบางเดือนไว้ (อ่านได้ เขียนไม่ได้)
 * =============================================================================
 *  ล็อกได้ 2 ทาง
 *    1) รายศูนย์ (ปกติใช้ทางนี้) — appData/{ศูนย์}_main.lockedMonths = ['YYYY_MM', ...]
 *       admin กดล็อก/ปลดล็อกได้ที่เมนู "🔒 ล็อกแผน" ในหน้า admin (PlanLockUI ใน index.html) —
 *       ทุกหน้าที่เปิดอยู่ (หน้า admin + RPN ใน iframe) ฟังเอกสารศูนย์แบบ realtime มีผลทันทีไม่ต้อง deploy
 *    2) ทุกศูนย์พร้อมกัน — รายการ LOCKED ด้านล่าง (แก้แล้ว push) · 2026-10-08 เคยล็อก 11–12 ระหว่างทดสอบ
 *       RPN V0 แล้วปลดในวันเดียวกัน
 *
 *  ล็อกรายสาย (2026-12-17): สายที่เซลกด "ยืนยันรับสายวิ่ง" แล้ว (confirmedBy ในเอกสารสาย) = ล็อก แก้แผนใน RPN ไม่ได้
 *       ไฟล์นี้เก็บ "สถานะ" ให้เท่านั้น (PlanLock.routeInfo / refreshRoutes / unlockRoute) · ตัวกันการเขียนอยู่ใน
 *       rpn/rpn-online.js §14 เพราะต้องกันทั้งชุด (ย้ายร้านข้ามสายเขียน 2 สาย — ผ่านแค่ฝั่งเดียวร้านหาย)
 *       ปลดล็อก = ลบการยืนยัน → เซลต้องกดยืนยันใหม่หลังแก้เสร็จ
 *
 *  โหลดหลัง Firebase SDK และก่อนสคริปต์อื่นทุกตัว — ใช้ทั้ง index.html (หน้า admin) และ
 *  rpn/RoutePlanner.html (tools/sync-rpn.mjs ใส่ให้) · หน้าเซล (sales.html) ไม่โหลดไฟล์นี้
 *  ดักที่ Firestore SDK ตรง ๆ: set / update / delete ของเอกสารใต้ appData/{ศูนย์}/plans/{เดือนที่ล็อก}
 *  (รวม routes/ ข้างใน) ทั้งแบบเอกสารเดี่ยวและใน batch → ไม่เขียน และขึ้นข้อความบอก
 *  ⚠️ เป็นด่านฝั่งหน้าเว็บ (เหมือนระบบล็อกอินของแอปนี้) — firestore.rules ไม่ได้บังคับ
 *  ⚠️ ช่วงไม่กี่วินาทีแรกหลังเปิดหน้า (ก่อนอ่านเอกสารศูนย์เสร็จ) ยังไม่รู้ว่าเดือนไหนล็อกรายศูนย์
 * ========================================================================== */
(function () {
    'use strict';
    const LOCKED = [];   // ล็อกทุกศูนย์ — ใส่ 'YYYY_MM' แล้ว push · ว่าง = ไม่ล็อก (ใช้ล็อกรายศูนย์ในหน้า admin แทน)

    const RE = /(^|\/)appData\/([^/]+)\/plans\/(\d{4}_\d{2})(\/|$)/;
    const perCenter = {};                       // centerDoc -> Set('YYYY_MM')
    const listeners = [];
    const lockedFor = (centerDoc, ym) => LOCKED.includes(ym) || !!(perCenter[centerDoc] && perCenter[centerDoc].has(ym));
    const lockedOf = (path) => { const m = RE.exec(path || ''); return (m && lockedFor(m[2], m[3])) ? m[3] : null; };
    const TH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
    const label = (ym) => { const [y, m] = String(ym).split('_').map(Number); return (y && m) ? `${TH[m - 1]} ${y + 543}` : ym; };
    const message = (ym) => `🔒 แผนเดือน ${label(ym)} ถูกล็อกอยู่ — ยังบันทึกไม่ได้`;

    let lastToast = 0;
    const notify = (ym) => {
        if (Date.now() - lastToast < 3000) return;
        lastToast = Date.now();
        try {
            if (typeof UI !== 'undefined' && UI.showErrorToast) UI.showErrorToast(message(ym));
            else console.warn(message(ym));
        } catch (e) { console.warn(message(ym)); }
    };
    const error = (ym) => Object.assign(new Error(message(ym)), { code: 'plan-locked' });

    const fs = window.firebase && firebase.firestore;
    if (!fs) { console.warn('[PlanLock] ไม่พบ Firebase — โหลดไฟล์นี้หลัง firebase-firestore-compat.js'); return; }

    const Doc = fs.DocumentReference && fs.DocumentReference.prototype;
    if (Doc) ['set', 'update', 'delete'].forEach(n => {
        const orig = Doc[n];
        if (typeof orig !== 'function') return;
        Doc[n] = function () {
            const ym = lockedOf(this.path);
            if (ym) { notify(ym); return Promise.reject(error(ym)); }
            return orig.apply(this, arguments);
        };
    });
    const Batch = fs.WriteBatch && fs.WriteBatch.prototype;
    if (Batch) ['set', 'update', 'delete'].forEach(n => {
        const orig = Batch[n];
        if (typeof orig !== 'function') return;
        Batch[n] = function (ref) {
            const ym = lockedOf(ref && ref.path);
            if (ym) { notify(ym); throw error(ym); }
            return orig.apply(this, arguments);
        };
    });

    // ✅ FIX (2026-10-09): อ่านจาก server ก่อนเสมอ — Firestore เปิด persistence ไว้ (enablePersistence) และในช่วง
    // ไม่กี่วินาทีแรกหลังเปิดหน้า/สลับเดือน get() แบบไม่ระบุ source คืนข้อมูลเก่าจากแคช IndexedDB ได้ (เจอจริงกับ
    // RPN 402V09 พ.ย. — แก้บนข้อมูลเก่าแล้วบันทึกทับของใหม่บน server) → get() ที่ไม่ระบุ options ลอง server ก่อน
    // ถ้าออฟไลน์/ไม่ได้ค่อยถอยไปแบบเดิม (แคช) · get({source:...}) ที่ระบุมาเองไม่แตะ
    if (Doc && typeof Doc.get === 'function' && !Doc.get._serverFirst) {
        const origGet = Doc.get;
        Doc.get = function (opts) {
            if (opts) return origGet.call(this, opts);
            const self = this;
            return new Promise((resolve, reject) => {
                let done = false;
                const fallback = () => { if (done) return; done = true; origGet.call(self).then(resolve, reject); };
                origGet.call(self, { source: 'server' }).then(v => { if (!done) { done = true; resolve(v); } }, fallback);
                setTimeout(fallback, 8000);                                     // รอ server ไม่เกิน 8 วิ
            });
        };
        Doc.get._serverFirst = true;
    }

    // ฟังรายการล็อกของศูนย์ที่เปิดอยู่ — รอจน app-config.js ตั้ง CENTER_DOC และ initializeApp แล้ว
    // (index.html เปลี่ยน CENTER_DOC ทีหลังสำหรับ supervisor — เช็คซ้ำเป็นระยะ ถ้าเปลี่ยนก็ย้ายไปฟังเอกสารใหม่)
    let watching = '', loaded = false, unsub = null;
    const watch = () => {
        const cd = window.CENTER_DOC;
        if (!cd || !(firebase.apps && firebase.apps.length)) return setTimeout(watch, 300);
        setTimeout(watch, 3000);
        if (watching === cd) return;
        watching = cd;
        if (unsub) { try { unsub(); } catch (e) {} unsub = null; }
        try {
            unsub = firebase.firestore().collection('appData').doc(cd).onSnapshot(snap => {
                const list = (snap.exists && Array.isArray(snap.data().lockedMonths)) ? snap.data().lockedMonths : [];
                perCenter[cd] = new Set(list);
                loaded = true;
                listeners.forEach(f => { try { f(); } catch (e) { console.warn('[PlanLock]', e); } });
            }, e => console.warn('[PlanLock] อ่านรายการล็อกไม่สำเร็จ', e));
        } catch (e) { console.warn('[PlanLock] watch', e); watching = ''; setTimeout(watch, 1000); }
    };
    watch();

    // ── สถานะยืนยันรายสาย ──────────────────────────────────────────────────────────────────
    // อ่านผ่าน REST แบบเลือกเฉพาะฟิลด์ (~4 KB ทั้งเดือน) — SDK ฝั่งเว็บเลือกฟิลด์ไม่ได้ ต้องโหลดร้านทุกสาย (~4 MB)
    const rts = {};                             // 'ศูนย์|เดือน' -> { at, map: { สาย: { by, at, ov } } }
    const rKey = (ym, cd) => (cd || window.CENTER_DOC) + '|' + ym;
    const flying = {};
    const refreshRoutes = (ym, centerDoc) => {
        const k = rKey(ym, centerDoc);
        if (!ym) return Promise.resolve(null);
        if (flying[k]) return flying[k];
        const t0 = Date.now();
        const run = async () => {
            const pid = firebase.app().options.projectId;
            const base = `https://firestore.googleapis.com/v1/projects/${pid}/databases/(default)/documents/appData/` +
                `${encodeURIComponent(centerDoc || window.CENTER_DOC)}/plans/${ym}/routes?pageSize=300` +
                '&mask.fieldPaths=confirmedBy&mask.fieldPaths=confirmedAt&mask.fieldPaths=calendarOverride.mode';
            const map = {};
            let tok = '';
            do {
                const r = await fetch(base + (tok ? '&pageToken=' + encodeURIComponent(tok) : ''), { cache: 'no-store' });
                if (!r.ok) throw new Error('HTTP ' + r.status);
                const j = await r.json();
                (j.documents || []).forEach(d => {
                    const f = d.fields || {}, rt = decodeURIComponent(d.name.split('/').pop());
                    map[rt] = { by: (f.confirmedBy && f.confirmedBy.stringValue) || '', at: (f.confirmedAt && f.confirmedAt.timestampValue) || '', ov: !!f.calendarOverride };
                });
                tok = j.nextPageToken || '';
            } while (tok);
            // สถานะที่เพิ่งรู้จากทางอื่นหลังเริ่มถาม (เช่นเพิ่งปลดล็อก) ใหม่กว่าคำตอบนี้
            const old = rts[k];
            if (old) Object.keys(old.map).forEach(rt => { if ((old.map[rt].t || 0) > t0) map[rt] = old.map[rt]; });
            rts[k] = { at: Date.now(), map };
            return map;
        };
        flying[k] = run().catch(e => { console.warn('[PlanLock] อ่านสถานะยืนยันไม่สำเร็จ', e); return null; })
            .then(v => { delete flying[k]; return v; });
        return flying[k];
    };
    const noteRoute = (ym, rt, info, centerDoc) => {
        const k = rKey(ym, centerDoc);
        if (!rts[k]) rts[k] = { at: 0, map: {} };
        rts[k].map[rt] = Object.assign({}, rts[k].map[rt], info, { t: Date.now() });
    };

    window.PlanLock = {
        refreshRoutes, noteRoute,
        /** อายุของสถานะรายสายที่ถืออยู่ (มิลลิวินาที) */
        routesAge: (ym, centerDoc) => { const r = rts[rKey(ym, centerDoc)]; return r && r.at ? Date.now() - r.at : Infinity; },
        /** { by, at, ov } ของสายที่เซลยืนยันแล้ว (= ล็อก) · null = ไม่ล็อก */
        routeInfo: (ym, rt, centerDoc) => { const r = rts[rKey(ym, centerDoc)], i = r && r.map[rt]; return i && i.by ? i : null; },
        /** รายชื่อสายที่ล็อกเพราะยืนยันแล้ว */
        lockedRoutes: (ym, centerDoc) => { const r = rts[rKey(ym, centerDoc)]; return r ? Object.keys(r.map).filter(x => r.map[x].by).sort() : []; },
        routeMessage: (list) => `🔒 ${[].concat(list).join(', ')} เซลยืนยันรับสายวิ่งแล้ว — แผนล็อกอยู่ ต้องปลดล็อกก่อนแก้`,
        /** ปลดล็อกสาย = ลบการยืนยันของเซล (ต้องยืนยันใหม่) */
        unlockRoute: async (ym, rt, centerDoc) => {
            const FV = firebase.firestore.FieldValue;
            await firebase.firestore().collection('appData').doc(centerDoc || window.CENTER_DOC).collection('plans').doc(ym)
                .collection('routes').doc(rt).update({ confirmedBy: FV.delete(), confirmedAt: FV.delete() });
            noteRoute(ym, rt, { by: '', at: '' }, centerDoc);
        },
        LOCKED: LOCKED.slice(),
        isLocked: (ym, centerDoc) => lockedFor(centerDoc || window.CENTER_DOC, ym),
        /** ล็อกทุกศูนย์จากไฟล์ (ปลดจากหน้าเว็บไม่ได้) */
        isGlobal: (ym) => LOCKED.includes(ym),
        /** เดือนที่ล็อกรายศูนย์ของศูนย์ที่เปิดอยู่ */
        months: (centerDoc) => [...(perCenter[centerDoc || window.CENTER_DOC] || [])].sort(),
        loaded: () => loaded,
        onChange: (fn) => { listeners.push(fn); },
        /** ล็อก/ปลดล็อกรายศูนย์ — เขียน lockedMonths ของเอกสารศูนย์ (ไม่ใช่ใต้ plans/ จึงไม่ติดล็อกเอง) */
        set: (ym, on, centerDoc) => {
            const cd = centerDoc || window.CENTER_DOC;
            const FV = firebase.firestore.FieldValue;
            return firebase.firestore().collection('appData').doc(cd)
                .set({ lockedMonths: on ? FV.arrayUnion(ym) : FV.arrayRemove(ym) }, { merge: true });
        },
        label, message,
    };
})();
