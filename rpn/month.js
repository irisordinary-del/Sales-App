/* =============================================================================
 *  month.js — ยกยอดแผนข้ามเดือน
 * =============================================================================
 *  3 เรื่องที่ปิดช่องโหว่ของปุ่ม "+ เพิ่มเดือน" เดิม
 *    1) ล้าง CY ของเดือนเก่าที่ copy ติดมา — DMS ออกเลขใหม่ทุกเดือนโดยนับต่อจากเลขสุดท้าย
 *       (ตรวจจากไฟล์จริง 303: ทุกเดือนได้เลขใหม่ 264 ตัว ไม่เคยใช้ซ้ำ)
 *    2) ซิงก์กับ Customer Master ล่าสุด — V1.1.0: ปุ่ม 🔄 Sync Cust Master (ร้านใหม่ / Inactive / พิกัด / ข้อมูล / สาย E)
 *    3) เตือนเมื่อรอบเปลี่ยนความยาว — ร้านที่ค้างอยู่วันที่เกินรอบ และคู่ F2 ที่ต้องขยับ
 * ========================================================================== */
(function () {
    'use strict';

    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const dayNum = (d) => parseInt(String(d || '').replace(/\D/g, ''), 10) || 0;
    const UNASSIGNED = 'รอจัดสาย';
    const norm = h => String(h == null ? '' : h).trim().toLowerCase().replace(/\s+/g, ' ');

    const routeNames = () => Object.keys((State.db && State.db.routes) || {});

    const saveRoute = (rt) => App.planRoutesCol(App._currentPlanYM).doc(rt).set({
        stores: State.db.routes[rt],
        confirmedBy: firebase.firestore.FieldValue.delete(),
        confirmedAt: firebase.firestore.FieldValue.delete(),
    }, { merge: true });

    // ══ 1) ล้าง CY หลังสร้างเดือนใหม่ ═══════════════════════════════════════
    const stripCY = async () => {
        let n = 0, mx = 0;
        const touched = [];
        // V0.5: ครั้งที่แยกออกมาแก้เอง (และครั้งที่เลือกวิ่งของตลาดแบบครั้งเดียว) เป็นของเดือนเก่า — รวมกลับก่อน
        let runsReset = { n: 0, orphan: 0, touched: [] };
        try { if (typeof Runs !== 'undefined' && Runs.resetAll) runsReset = Runs.resetAll(); } catch (e) { console.warn('[Month] Runs.resetAll', e); }
        routeNames().forEach(rt => {
            let hit = false;
            (State.db.routes[rt] || []).forEach(s => {
                const vals = [s.cy, ...Object.values(s.cys || {})];
                vals.forEach(v => { const k = parseInt(String(v || '').replace(/\D/g, ''), 10); if (k > mx) mx = k; });
                if (s.cy || (s.cys && Object.keys(s.cys).length)) { s.cy = ''; s.cys = {}; n++; hit = true; }
            });
            if (hit) touched.push(rt);
        });
        runsReset.touched.forEach(rt => { if (!touched.includes(rt)) touched.push(rt); });
        if (!n) {
            if (touched.length) await Promise.all(touched.map(saveRoute));
            return { n: 0, mx: 0, runs: runsReset };
        }
        // เก็บเลขสูงสุดไว้ที่ศูนย์ เพื่อให้เดือนใหม่นับต่อ ไม่ใช่เริ่มหนึ่ง
        try {
            const cur = await App.dbRef.get();
            const old = (cur.exists && cur.data().maxCycleCode) || 0;
            if (mx > old) await App.dbRef.set({ maxCycleCode: mx }, { merge: true });
            State.db.maxCycleCode = Math.max(mx, old);
        } catch (e) {}
        await Promise.all(touched.map(saveRoute));
        return { n, mx, runs: runsReset };
    };

    // ══ 3) ตรวจผลกระทบเมื่อรอบเปลี่ยนความยาว ═══════════════════════════════
    const cycleCheck = () => {
        const out = { stranded: [], pairs: [], byRoute: {} };
        routeNames().filter(r => r !== UNASSIGNED).forEach(rt => {
            const k = (typeof Freq !== 'undefined' && Freq._cycleOf) ? Freq._cycleOf(rt) : (State.db.cycleDays || 24);
            const list = (State.db.routes[rt] || []).filter(s => !s.inactive);
            const st = [], pr = [];
            list.forEach(s => {
                // V0.9.9: ช่องที่เป็น "รอบ 2 ของตลาดหลัก" (แยกมา / รวมตามปฏิทิน) อยู่เกินรอบได้ ไม่นับว่าค้าง
                const ds = (s.days || []).filter(d => !(typeof Runs !== 'undefined' && Runs.isDetached && Runs.isDetached(rt, d)));
                if (ds.some(d => dayNum(d) > k)) { st.push(s); return; }
                if (ds.length === 2 && typeof Freq !== 'undefined' && Freq.canonical
                    && !Freq.canonical(s) && !s.f2custom) pr.push(s);
            });
            if (st.length || pr.length) out.byRoute[rt] = { k, stranded: st.length, pairs: pr.length };
            out.stranded.push(...st.map(s => ({ rt, s, k })));
            out.pairs.push(...pr.map(s => ({ rt, s, k })));
        });
        return out;
    };

    /** ย้ายร้านที่ค้างวันเกินรอบ ให้วนกลับมาต้นรอบ + จับคู่ F2 ใหม่ */
    const fixCycle = async () => {
        const c = cycleCheck();
        if (!c.stranded.length && !c.pairs.length)
            return UI.showErrorToast('ℹ️ ไม่มีร้านที่ต้องแก้จากการเปลี่ยนความยาวรอบ');
        const msg = `รอบของสายเปลี่ยนความยาว ทำให้มีร้านที่ต้องขยับ\n\n`
            + (c.stranded.length ? `• ${c.stranded.length} ร้านอยู่วันที่เกินรอบ — จะวนกลับมาต้นรอบให้\n` : '')
            + (c.pairs.length ? `• ${c.pairs.length} ร้าน F2 คู่วันไม่ใช่ครึ่งรอบแล้ว — จะจับคู่ใหม่ให้\n` : '')
            + `\nร้านที่คุณกำหนดวันที่สองเองไว้ จะไม่ถูกแตะ`;
        const ok = await new Promise(r => UI.showConfirm(msg, () => r(true), () => r(false)));
        if (!ok) return;

        const touched = new Set();
        UI.showLoader('🔧 กำลังขยับร้านให้เข้ารอบใหม่...', '');
        try {
            c.stranded.forEach(({ rt, s, k }) => {
                s.days = [...new Set((s.days || []).map(d => {
                    const n = dayNum(d);
                    return 'Day ' + (n > k ? (((n - 1) % k) + 1) : n);
                }))].sort((a, b) => dayNum(a) - dayNum(b));
                s.seqs = {}; s.cys = {}; s.cy = '';
                s.freq = s.days.length > 1 ? 2 : 1;
                touched.add(rt);
            });
            c.pairs.forEach(({ rt, s }) => {
                const first = (s.days || []).slice().sort((a, b) => dayNum(a) - dayNum(b))[0];
                const pd = Freq._pairOf(first, rt);
                if (!pd) return;
                s.days = [first, pd].sort((a, b) => dayNum(a) - dayNum(b));
                s.seqs = {}; s.cys = {}; s.cy = '';
                touched.add(rt);
            });
            // ไล่ลำดับคิวใหม่ทุกสายที่โดนแตะ
            if (typeof SeqTool !== 'undefined' && SeqTool.compactAll) {
                const sub = {};
                touched.forEach(rt => { sub[rt] = State.db.routes[rt]; });
                try { SeqTool.compactAll(sub); } catch (e) {}
            }
            await Promise.all([...touched].map(saveRoute));
            UI.hideLoader();
            if (typeof EditHistory !== 'undefined') EditHistory.mark('ขยับร้านเข้ารอบใหม่');
            UI.render();
            UI.showSaveToast(`✅ ขยับแล้ว ${(c.stranded.length + c.pairs.length).toLocaleString()} ร้าน`);
        } catch (e) {
            UI.hideLoader();
            console.error('[Month.fixCycle]', e);
            UI.showErrorToast('❌ ขยับไม่สำเร็จ: ' + (e && e.message));
        }
    };

    // ══ 2) ซิงก์กับ Customer Master ล่าสุด ═════════════════════════════════
    const readMaster = (file) => new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onerror = () => reject(new Error('อ่านไฟล์ไม่สำเร็จ'));
        fr.onload = e => {
            try {
                const wb = XLSX.read(new Uint8Array(e.target.result), { type: 'array', cellDates: true });
                const need = ['customer code', 'master latitude', 'master longitude'];
                for (const sn of wb.SheetNames) {
                    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, defval: '', blankrows: false });
                    let hi = -1;
                    for (let i = 0; i < Math.min(aoa.length, 15); i++) {
                        const set = (aoa[i] || []).map(norm);
                        if (need.every(m => set.includes(m))) { hi = i; break; }
                    }
                    if (hi === -1) continue;
                    const H = aoa[hi].map(norm);
                    const col = (n) => H.indexOf(norm(n));
                    const c = {
                        id: col('Customer Code'), name: col('Customer Name'), status: col('Customer Status'),
                        lat: col('Master Latitude'), lng: col('Master Longitude'), cat: col('Outlet Category'),
                        city: col('City'), dist: col('District'), state: col('State'), sales: col('Salesman Code'),
                        open: col('Open Account Date'), seg: col('Segmentation'), bb: col('Brand Bonus'),
                    };
                    // V0.9.0: วันเปิดบัญชี → 'YYYY-MM-DD' (Date / เลขวัน Excel / ข้อความ)
                    const ymd = (v) => {
                        if (v == null || v === '') return '';
                        let d = null;
                        if (v instanceof Date) d = new Date(v.getTime() + 12 * 3600 * 1000);
                        else if (typeof v === 'number' && v > 20000 && v < 80000) d = new Date(Math.round((v - 25569) * 86400000) + 12 * 3600 * 1000);
                        else { const m = /^(\d{4})[-\/](\d{2})[-\/](\d{2})/.exec(String(v)); if (m) return m[1] + '-' + m[2] + '-' + m[3]; }
                        if (!d || isNaN(d.getTime())) return '';
                        return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
                    };
                    const map = new Map();
                    aoa.slice(hi + 1).forEach(r => {
                        const id = String(r[c.id] == null ? '' : r[c.id]).trim();
                        if (!id) return;
                        map.set(id, {
                            id, name: c.name >= 0 ? String(r[c.name] || '').trim() : '',
                            status: c.status >= 0 ? String(r[c.status] || '').trim() : 'Active',
                            lat: parseFloat(r[c.lat]), lng: parseFloat(r[c.lng]),
                            cat: c.cat >= 0 ? String(r[c.cat] || '').trim() : '',
                            city: c.city >= 0 ? String(r[c.city] || '').trim() : '',
                            dist: c.dist >= 0 ? String(r[c.dist] || '').trim() : '',
                            state: c.state >= 0 ? String(r[c.state] || '').trim() : '',
                            sales: c.sales >= 0 ? String(r[c.sales] || '').trim() : '',
                            open: c.open >= 0 ? ymd(r[c.open]) : '',
                            seg: c.seg >= 0 ? String(r[c.seg] || '').trim() : '',
                            bb: c.bb >= 0 ? String(r[c.bb] || '').trim() : '',
                        });
                    });
                    return resolve(map);
                }
                reject(new Error('ไม่พบชีทที่มีคอลัมน์ Customer Code / Master Latitude / Master Longitude'));
            } catch (err) { reject(err); }
        };
        fr.readAsArrayBuffer(file);
    });

    // ══ V1.1.0 (15 ธ.ค. 2569): 🔄 Sync Cust Master — เอาข้อมูลใหม่จาก Customer Master เข้าแผนเดือนที่เปิดอยู่ ═══
    //   ใช้ไฟล์ Customer Master ไฟล์เดียว (ไม่ต้องใช้ RoutePlan) · ติ๊กเลือกได้ทีละเรื่อง · ไม่แก้อะไรจนกว่าจะกดยืนยัน
    //     ⊕ ร้าน Active นอกแผน → กองรอจัดสาย (เฉพาะ Salesman Code P/V/C/E เหมือนการนำเข้า)
    //     ⊗ ร้านในแผนที่ Master เป็น Inactive → กองออกจากแผน (จำ Day/ลำดับเดิมไว้ ดึงกลับได้)
    //     📍 พิกัดเปลี่ยน → ย้ายหมุด (สาย / Day / ลำดับเดิม) · ระยะของร้านนั้นใช้ค่าประมาณจนกว่าจะสร้างตารางระยะใหม่
    //     ✎ อัปเดต Status / Shop type / วันเปิดบัญชี / Segmentation / Brand Bonus
    //     ⚠️ Salesman Code ไม่ตรงสายในแผน → ดูอย่างเดียว ไม่ย้ายให้ (เดิม V0.x ย้ายเอง)
    //     ➕ (ไม่บังคับ) สาย E จากไฟล์ RoutePlan → เข้าเดือนที่เปิดอยู่เป็นสายใหม่ ใช้ปฏิทินของศูนย์
    //   ไม่แตะ: ปฏิทิน / วันหยุด · Day และลำดับของร้านที่จัดไว้ · จุดเริ่ม–จบ
    let SYNC = null;

    const GEO_TOL_M = 15;                  // พิกัดต่างกันเกินนี้ = ย้ายหมุด
    const distM = (a, b) => {
        const R = 6371000, r = Math.PI / 180;
        const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
        const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
        return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
    };
    const okGeo = (g) => isFinite(g.lat) && isFinite(g.lng) && !(g.lat === 0 && g.lng === 0);
    const rtyOf = (c) => ((typeof SysImport !== 'undefined' && SysImport._rtype) ? SysImport._rtype(c) : 'P');
    const infoOf = (g, s) => ({ status: g.status || '', shopType: g.cat || s.shopType || '', openDate: g.open || s.openDate || '',
                               segment: g.seg || s.segment || '', brandBonus: g.bb || s.brandBonus || '' });

    const analyze = (master) => {
        const R = State.db.routes || {};
        const where = new Map();         // id -> [{rt, s}] (ร้านอยู่ได้หลายสาย เช่น สายปกติ + สาย E)
        routeNames().forEach(rt => (R[rt] || []).forEach(s => {
            if (!s) return;
            const k = String(s.id);
            if (!where.has(k)) where.set(k, []);
            where.get(k).push({ rt, s });
        }));
        const add = [], close = [], geo = [], info = [], mismatch = [];
        master.forEach(g => {
            const at = where.get(g.id);
            const active = !/inactive/i.test(g.status || '');
            if (!at) { if (active && okGeo(g) && rtyOf(g.sales) !== 'X') add.push(g); return; }
            at.forEach(({ rt, s }) => {
                if (!active && !s.inactive && rt !== UNASSIGNED) close.push({ g, rt, s });
                if (okGeo(g) && isFinite(+s.lat) && isFinite(+s.lng)) {
                    const m = distM({ lat: +s.lat, lng: +s.lng }, g);
                    if (m > GEO_TOL_M) geo.push({ g, rt, s, m });
                }
                const nv = infoOf(g, s);
                if (Object.keys(nv).some(k => (s[k] || '') !== (nv[k] || ''))) info.push({ g, rt, s });
            });
            // Salesman Code ใน Master ไม่ตรงสายที่ร้านอยู่ (ดูอย่างเดียว) — ข้ามถ้าร้านอยู่ในสายนั้นด้วยอยู่แล้ว
            const live = at.filter(x => !x.s.inactive && x.rt !== UNASSIGNED);
            if (active && g.sales && live.length && !at.some(x => x.rt === g.sales) && routeNames().includes(g.sales))
                live.forEach(({ rt, s }) => mismatch.push({ g, rt, s }));
        });
        add.sort((a, b) => String(b.open || '').localeCompare(String(a.open || '')));
        geo.sort((a, b) => b.m - a.m);
        return { master, add, close, geo, info, mismatch, e: null,
                 on: { add: add.length > 0, close: close.length > 0, geo: geo.length > 0, info: info.length > 0, e: false } };
    };

    const openSync = () => {
        if (!App._currentPlanYM) return UI.showErrorToast('ℹ️ ยังไม่ได้เปิดแผนเดือนไหน — เลือกเดือนก่อน');
        let el = $('msync-modal');
        if (!el) {
            el = document.createElement('div');
            el.id = 'msync-modal';
            el.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:9998;display:flex;align-items:center;justify-content:center;padding:16px';
            document.body.appendChild(el);
        }
        el.style.display = 'flex';
        paintSync();
    };
    const closeSync = () => { const el = $('msync-modal'); if (el) el.style.display = 'none'; SYNC = null; };

    // ── หน้าต่าง (สไตล์ใส่ในบรรทัด เพราะ tailwind.css ของโปรแกรมตัดคลาสที่ไม่ได้ใช้ทิ้ง) ──
    const st = (o) => Object.entries(o).map(([k, v]) => k.replace(/[A-Z]/g, m => '-' + m.toLowerCase()) + ':' + v).join(';');
    const tagNew = '<span style="display:inline-block;background:#dcfce7;color:#166534;border:1px solid #86efac;border-radius:6px;padding:0 5px;font-size:10px;font-weight:800;margin-right:3px">🆕 ใหม่</span>';
    const tagRA = '<span style="display:inline-block;background:#ffedd5;color:#9a3412;border:1px solid #fdba74;border-radius:6px;padding:0 5px;font-size:10px;font-weight:800;margin-right:3px">🔄 Re-Active</span>';
    const dLab = (s) => (s.days || []).slice().sort((a, b) => dayNum(a) - dayNum(b)).map(d => String(d).replace('Day ', 'D')).join('·');
    const lineOf = {
        add: (g) => (typeof NewStores !== 'undefined' && NewStores.oldOpen && NewStores.oldOpen({ openDate: g.open }) ? tagRA : tagNew)
                    + `${esc(g.id)} ${esc(g.name || '')} · ${esc(g.sales || '-')}${g.open ? ' · เปิดบัญชี ' + esc(g.open) : ''}`,
        close: (x) => `${esc(x.g.id)} ${esc(x.g.name || x.s.name || '')} · ${esc(x.rt)}${dLab(x.s) ? ' ' + dLab(x.s) : ''}`,
        geo: (x) => `${esc(x.g.id)} ${esc(x.g.name || x.s.name || '')} · ${esc(x.rt)}${dLab(x.s) ? ' ' + dLab(x.s) : ''} · ห่างจากเดิม ${x.m >= 1000 ? (x.m / 1000).toFixed(1) + ' กม.' : Math.round(x.m) + ' ม.'}`,
        info: (x) => {
            const nv = infoOf(x.g, x.s);
            const ch = Object.keys(nv).filter(k => (x.s[k] || '') !== (nv[k] || ''))
                .map(k => ({ status: 'Status', shopType: 'Shop type', openDate: 'เปิดบัญชี', segment: 'Segment', brandBonus: 'BB' }[k] + ' ' + esc(x.s[k] || '–') + ' → ' + esc(nv[k] || '–')));
            return `${esc(x.g.id)} ${esc(x.g.name || x.s.name || '')} · ${esc(x.rt)} · ${ch.join(' · ')}`;
        },
        mismatch: (x) => `${esc(x.g.id)} ${esc(x.g.name || x.s.name || '')} · แผน ${esc(x.rt)} → Master ${esc(x.g.sales)}`,
    };
    const list = (k, arr) => {
        if (!arr.length) return '';
        const f = lineOf[k];
        const head = arr.slice(0, 3).map(f).join('<br>');
        if (arr.length <= 3) return `<div style="font-size:11px;color:#6b7280;margin-top:5px;line-height:1.6">${head}</div>`;
        return `<div style="font-size:11px;color:#6b7280;margin-top:5px;line-height:1.6">${head}
          <details style="margin-top:2px"><summary style="cursor:pointer;color:#2563eb;font-weight:700">ดูทั้งหมด ${arr.length.toLocaleString()} รายการ</summary>
          <div style="max-height:180px;overflow:auto;margin-top:4px;border-top:1px dashed #e5e7eb;padding-top:4px">${arr.slice(3, 500).map(f).join('<br>')}${arr.length > 500 ? '<br>…' : ''}</div></details></div>`;
    };
    const sec = (o) => {
        const n = o.n, has = n > 0;
        const bd = has ? o.bd : '#e5e7eb', bg = has ? o.bg : '#f9fafb';
        return `<div style="${st({ border: '1.5px solid ' + bd, background: bg, borderRadius: '14px', padding: '10px 12px', marginBottom: '8px' })}">
          <label style="display:flex;align-items:flex-start;gap:10px;cursor:${o.view || !has ? 'default' : 'pointer'}">
            ${o.view ? '<span style="width:17px;height:17px;margin-top:3px;flex-shrink:0;font-size:13px;text-align:center">👁</span>'
                     : `<input type="checkbox" ${o.on && has ? 'checked' : ''} ${has ? '' : 'disabled'} onchange="Month._tick('${o.k}', this.checked)" style="width:17px;height:17px;margin-top:3px;flex-shrink:0;accent-color:${o.c}">`}
            <div style="flex:1;min-width:0">
              <div style="display:flex;align-items:center;gap:8px">
                <span style="font-weight:800;font-size:14px;color:${has ? '#111827' : '#9ca3af'}">${o.t}</span>
                <span style="margin-left:auto;font-weight:900;font-size:20px;color:${has ? o.c : '#d1d5db'}">${n.toLocaleString()}</span>
                <span style="font-size:11px;color:#6b7280">${o.unit || 'ร้าน'}</span>
              </div>
              <div style="font-size:11.5px;color:#4b5563;margin-top:1px">${o.d}</div>
              ${has ? list(o.k, o.arr) : ''}
            </div>
          </label></div>`;
    };
    // ร้านที่จะมากับสาย E ไม่นับ/ไม่ใส่กองรอจัดสายซ้ำ
    const eIds = (d) => new Set(d.on.e && d.e && d.e.routes ? Object.values(d.e.routes).flatMap(a => a.map(x => String(x.id))) : []);
    const addList = (d) => { const x = eIds(d); return x.size ? d.add.filter(g => !x.has(String(g.id))) : d.add; };
    const pending = (d) => (d.on.add ? addList(d).length : 0) + (d.on.close ? d.close.length : 0) + (d.on.geo ? d.geo.length : 0)
        + (d.on.info ? d.info.length : 0) + (d.on.e && d.e && d.e.routes ? Object.keys(d.e.routes).length : 0);

    const paintSync = () => {
        const el = $('msync-modal');
        if (!el) return;
        const d = SYNC;
        const ymL = App.ymToLabel ? App.ymToLabel(App._currentPlanYM) : App._currentPlanYM;
        const n = d ? pending(d) : 0;
        const eBox = !d ? '' : (() => {
            const e = d.e;
            const nE = e && e.routes ? Object.keys(e.routes).length : 0;
            const body = !e ? `<div style="font-size:11px;color:#6b7280;margin-top:2px">ใช้ตอนนำเข้าครั้งแรกไม่ได้ติ๊ก E · เลือกไฟล์ MST - RoutePlan Detail → สาย E ที่ยังไม่มีในแผนจะเข้าแผน ${esc(ymL)} เป็นสายใหม่ (สายเดิมไม่ถูกแตะ · วันที่วิ่งตามปฏิทินของศูนย์)</div>
                  <label style="display:inline-block;margin-top:6px;font-size:11px;font-weight:700;color:#4338ca;border:1px solid #a5b4fc;background:#fff;border-radius:8px;padding:3px 10px;cursor:pointer">📄 เลือกไฟล์ RoutePlan
                  <input type="file" accept=".xlsx,.xls" style="display:none" onchange="Month._pickE(event)"></label>`
                : e.err ? `<div style="font-size:11.5px;color:#b91c1c;margin-top:2px">${esc(e.err)}</div>
                  <label style="display:inline-block;margin-top:6px;font-size:11px;font-weight:700;color:#4338ca;border:1px solid #a5b4fc;background:#fff;border-radius:8px;padding:3px 10px;cursor:pointer">📄 เลือกไฟล์ใหม่
                  <input type="file" accept=".xlsx,.xls" style="display:none" onchange="Month._pickE(event)"></label>`
                : `<div style="font-size:11px;color:#4b5563;margin-top:2px">ไฟล์ ${esc(e.file)} · เดือน ${esc(e.ymLabel)} · ${nE ? `จะเพิ่ม ${nE} สาย ${Object.values(e.routes).reduce((t, a) => t + a.length, 0).toLocaleString()} ร้าน` : 'ไม่มีสาย E ใหม่'}${e.have.length ? ` · มีในแผนแล้ว ${e.have.length} สาย (ไม่แตะ)` : ''}</div>
                  ${nE ? `<div style="font-size:11px;color:#6b7280;margin-top:4px;line-height:1.6">${Object.entries(e.routes).map(([rt, a]) => `<b>${esc(rt)}</b> ${a.length.toLocaleString()} ร้าน · ${new Set(a.flatMap(x => x.days || [])).size} ตลาด`).join('<br>')}</div>` : ''}
                  ${e.dupAdd ? `<div style="font-size:10.5px;color:#9a3412;margin-top:3px">ร้าน ${e.dupAdd} ร้านในสาย E เหล่านี้จะไม่ถูกใส่กองรอจัดสายซ้ำ</div>` : ''}`;
            return `<div style="border:1.5px dashed ${e && !e.err && nE ? '#818cf8' : '#c7d2fe'};background:#f8faff;border-radius:14px;padding:10px 12px;margin:10px 0 4px">
              <label style="display:flex;align-items:flex-start;gap:10px">
                <input type="checkbox" ${d.on.e ? 'checked' : ''} ${e && !e.err && nE ? '' : 'disabled'} onchange="Month._tick('e', this.checked)" style="width:17px;height:17px;margin-top:3px;flex-shrink:0;accent-color:#4f46e5">
                <div style="flex:1;min-width:0"><div style="font-weight:800;font-size:13.5px;color:#1e1b4b">➕ เพิ่มสาย E (Spare/Gainer) จากไฟล์ RoutePlan <span style="font-weight:400;font-size:11px;color:#6b7280">· ไม่บังคับ</span></div>
                ${body}</div></label></div>`;
        })();
        el.innerHTML = `
          <div style="background:#fff;border-radius:18px;box-shadow:0 25px 50px -12px rgba(0,0,0,.35);width:100%;max-width:640px;padding:18px 20px;max-height:92vh;overflow:auto">
            <div style="display:flex;align-items:center;gap:8px">
              <h3 style="font-weight:900;font-size:17px;color:#111827">🔄 Sync Customer Master</h3>
              <span style="margin-left:auto;background:#eef2ff;color:#4338ca;font-weight:800;font-size:11px;border-radius:8px;padding:3px 9px">เข้าแผน ${esc(ymL)} (ที่เปิดอยู่)</span>
            </div>
            <p style="font-size:11.5px;color:#6b7280;margin:4px 0 12px;line-height:1.5">อัปเดตข้อมูลลูกค้าเข้าแผนเดือนที่เปิดอยู่ ใช้ไฟล์ Customer Master ไฟล์เดียว · ไม่แก้อะไรจนกว่าจะกดยืนยัน</p>
            ${!d ? `
              <label style="display:block;border:2px dashed #cbd5e1;border-radius:14px;padding:22px;text-align:center;cursor:pointer;background:#f8fafc">
                <input type="file" accept=".xlsx,.xls" style="display:none" onchange="Month.pick(event)">
                <div style="font-size:24px">📄</div>
                <div style="font-size:14px;font-weight:800;color:#374151;margin-top:4px">เลือกไฟล์ MST - Customer Master</div>
                <div style="font-size:11px;color:#9ca3af;margin-top:2px">ไฟล์เดียวพอ ไม่ต้องใช้ RoutePlan</div>
              </label>
              <button onclick="Month.closeSync()" style="width:100%;margin-top:12px;background:#f3f4f6;padding:9px;border-radius:12px;font-size:14px;font-weight:700;color:#374151">ปิด</button>` : `
              <div style="display:flex;align-items:center;gap:10px;border:1.5px solid #a7f3d0;background:#ecfdf5;border-radius:12px;padding:8px 12px;margin-bottom:12px">
                <span style="font-size:20px">📄</span>
                <div style="flex:1;min-width:0"><div style="font-weight:800;font-size:13px;color:#065f46;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(d.file || 'Customer Master')}</div>
                <div style="font-size:11px;color:#047857">ในไฟล์ ${d.master.size.toLocaleString()} ร้าน · Active ${d.mA.toLocaleString()} · Inactive ${d.mI.toLocaleString()}</div></div>
                <label style="font-size:11px;font-weight:700;color:#047857;border:1px solid #6ee7b7;background:#fff;border-radius:8px;padding:3px 9px;cursor:pointer">เปลี่ยนไฟล์
                  <input type="file" accept=".xlsx,.xls" style="display:none" onchange="Month.pick(event)"></label>
              </div>
              <div style="font-size:12px;font-weight:800;color:#374151;margin-bottom:6px">สิ่งที่จะเปลี่ยน <span style="font-weight:400;color:#9ca3af">· ติ๊กเฉพาะที่ต้องการ</span></div>
              ${sec({ k: 'add', t: '⊕ ร้าน Active นอกแผน → กองรอจัดสาย', n: addList(d).length, arr: addList(d), on: d.on.add, c: '#059669', bd: '#a7f3d0', bg: '#f0fdf4',
                      d: `ร้านเปิดใหม่ / เปิดกลับ ที่ยังไม่อยู่ในแผน ${esc(ymL)} — RS ลากเข้าสายและวันเอง` })}
              ${sec({ k: 'close', t: '⊗ ร้านในแผนที่ Inactive แล้ว → กองออกจากแผน', n: d.close.length, arr: d.close, on: d.on.close, c: '#dc2626', bd: '#fecaca', bg: '#fef2f2',
                      d: 'พักออกจากแผน ไม่ลบทิ้ง · ดึงกลับได้จากกองออกจากแผน (กลับ Day เดิม)' })}
              ${sec({ k: 'geo', t: '📍 พิกัดเปลี่ยน → ย้ายหมุดตาม Master', n: d.geo.length, arr: d.geo, on: d.on.geo, c: '#2563eb', bd: '#bfdbfe', bg: '#eff6ff',
                      d: `ร้านยังอยู่สาย / Day / ลำดับเดิม — ระยะของร้านที่ย้ายใช้ค่าประมาณจนกว่าจะสร้างตารางระยะถนนใหม่ (นับเมื่อห่างเกิน ${GEO_TOL_M} ม.)` })}
              ${sec({ k: 'info', t: '✎ อัปเดต Status / Shop type / วันเปิดบัญชี', n: d.info.length, arr: d.info, on: d.on.info, c: '#7c3aed', bd: '#ddd6fe', bg: '#f5f3ff',
                      d: 'ข้อมูลประกอบรายงาน Executive และป้าย 🔄 Re-Active — ไม่กระทบการจัดสาย' })}
              ${sec({ k: 'mismatch', view: true, t: '⚠️ Salesman Code ใน Master ไม่ตรงกับสายในแผน', n: d.mismatch.length, arr: d.mismatch, c: '#b45309', bd: '#fde68a', bg: '#fffbeb',
                      d: 'แสดงให้ดูอย่างเดียว — ระบบไม่ย้ายสายให้ (ถ้าจะย้าย ให้ RS ลากเอง แล้วระบบออก Geo Tree ให้ตอน Export)' })}
              ${eBox}
              <div style="display:flex;gap:8px;align-items:flex-start;background:#f0fdfa;border:1.5px solid #99f6e4;border-radius:12px;padding:9px 12px;margin-top:10px">
                <span style="font-size:16px">🛡️</span>
                <div style="font-size:11.5px;color:#115e59;line-height:1.55"><b>ไม่แตะ:</b> วันหยุด / ปฏิทิน · Day และลำดับที่จัดไว้ · จุดเริ่ม–จบ · ร้านในสายอื่น<br>กด Ctrl+Z ย้อนกลับได้ทันทีหลัง Sync (ยกเว้นสาย E ที่เพิ่ม — ลบด้วยปุ่ม 🗑️ ลบสาย) · ควรกด 💾 Save ก่อน</div>
              </div>
              <div style="display:flex;gap:8px;margin-top:14px">
                <button onclick="Month.closeSync()" style="flex:1;background:#f3f4f6;padding:10px;border-radius:12px;font-size:14px;font-weight:700;color:#374151">ยกเลิก</button>
                <button onclick="Month.applySync()" ${n ? '' : 'disabled'} style="flex:2;background:${n ? '#0d9488' : '#cbd5e1'};color:#fff;padding:10px;border-radius:12px;font-size:14px;font-weight:800;cursor:${n ? 'pointer' : 'not-allowed'}">
                  ${n ? `✅ ยืนยัน Sync (${n.toLocaleString()} รายการ)` : 'ไม่มีอะไรต้องเปลี่ยน'}</button>
              </div>`}
          </div>`;
    };

    // ── สาย E จากไฟล์ RoutePlan (ใช้ตัวอ่าน/จับคู่ของหน้านำเข้า แล้วเขียนเข้าเดือนที่เปิดอยู่เอง) ──
    const pickE = async (ev) => {
        const f = ev.target.files && ev.target.files[0];
        ev.target.value = '';
        if (!f || !SYNC) return;
        const d = SYNC;
        const S = (typeof SysImport !== 'undefined') ? SysImport : null;      // const ระดับไฟล์ — ไม่อยู่บน window
        if (!S || !S._buildMonth || !d.fileObj) { d.e = { err: 'ใช้ตัวนำเข้าไม่ได้ในเวอร์ชันนี้' }; return paintSync(); }
        const keep = { files: S._files, data: S._data, routes: S._routes, months: S._months, withOutside: S._withOutside, reuse: S._reuse, last: S._last };
        try {
            S._files = { plan: f, master: d.fileObj, geo: null };
            S._reuse = false; S._last = null;
            await S.analyze();
            const D = S._data;
            if (!D || !D.yms || !D.yms.length) throw new Error('อ่านไฟล์ RoutePlan ไม่สำเร็จ หรือไม่มีข้อมูลแผน');
            const ym = D.yms[D.yms.length - 1];
            const eCodes = Object.keys(D.months[ym].routes).filter(c => rtyOf(c) === 'E');
            if (!eCodes.length) throw new Error(`ไฟล์นี้ (${App.ymToLabel ? App.ymToLabel(ym) : ym}) ไม่มีสาย E`);
            const have = eCodes.filter(c => routeNames().includes(c));
            const want = eCodes.filter(c => !have.includes(c));
            const routes = {};
            if (want.length) {
                D.routeCodes.forEach(c => { S._routes[c] = want.includes(c); });
                S._withOutside = false;
                const built = S._buildMonth(ym);
                want.forEach(c => {
                    const arr = (built.routes[c] || []).map(x => {
                        const y = { ...x, cy: '', cys: {}, selected: false };
                        delete y.vd; delete y.dayOriginal;      // วันที่ / CY ของเดือนในไฟล์ ไม่ใช้กับเดือนนี้
                        return y;
                    });
                    if (arr.length) routes[c] = arr;
                });
            }
            const inE = new Set(Object.values(routes).flatMap(a => a.map(x => String(x.id))));
            const dupAdd = d.add.filter(g => inE.has(String(g.id))).length;
            d.e = { file: f.name, ym, ymLabel: App.ymToLabel ? App.ymToLabel(ym) : ym, routes, have, dupAdd };
            d.on.e = Object.keys(routes).length > 0;
        } catch (e) {
            d.e = { err: '❌ ' + ((e && e.message) || e) };
            d.on.e = false;
        } finally {
            Object.assign(S, { _files: keep.files, _data: keep.data, _routes: keep.routes, _months: keep.months,
                               _withOutside: keep.withOutside, _reuse: keep.reuse, _last: keep.last });
            UI.hideLoader();
        }
        paintSync();
    };

    const applySync = async () => {
        const d = SYNC;
        if (!d || !pending(d)) return;
        UI.showLoader('🔄 กำลัง Sync Customer Master...', '');
        try {
            const R = State.db.routes;
            if (!R[UNASSIGNED]) R[UNASSIGNED] = [];
            const touched = new Set();
            const now = new Date().toISOString();
            const done = { add: 0, close: 0, geo: 0, info: 0, e: 0, eStores: 0 };

            // ➕ สาย E (ก่อน — ร้านในสาย E ไม่ต้องเข้ากองรอจัดสายซ้ำ)
            const inE = new Set();
            if (d.on.e && d.e && d.e.routes) {
                Object.entries(d.e.routes).forEach(([rt, arr]) => {
                    if (Array.isArray(R[rt]) && R[rt].length) return;          // มีอยู่แล้ว ไม่แตะ
                    R[rt] = arr.map(x => ({ ...x }));
                    arr.forEach(x => inE.add(String(x.id)));
                    touched.add(rt); done.e++; done.eStores += arr.length;
                });
            }
            // ⊕ ร้านนอกแผน → รอจัดสาย
            if (d.on.add) {
                const have = new Set(R[UNASSIGNED].map(x => String(x.id)));
                d.add.forEach(g => {
                    if (inE.has(String(g.id)) || have.has(String(g.id))) return;
                    R[UNASSIGNED].push({
                        id: g.id, code: g.id, name: g.name || ('Store_' + g.id),
                        lat: +g.lat, lng: +g.lng, freq: 1, days: [], seqs: {}, selected: false,
                        salesCode: g.sales || '', shopType: g.cat, subDistrict: g.city,
                        district: g.dist, province: g.state, marketName: '', cy: '', cys: {}, dayOriginal: '',
                        status: g.status || '', openDate: g.open || '', segment: g.seg || '', brandBonus: g.bb || '',
                    });
                    touched.add(UNASSIGNED); done.add++;
                });
            }
            // ⊗ Inactive → กองออกจากแผน (แบบเดียวกับปุ่มเอาออกจากแผน: จำ Day/ลำดับไว้ ดึงกลับได้)
            if (d.on.close) {
                const reflow = new Map();
                d.close.forEach(({ rt, s }) => {
                    if (s.inactive) return;
                    const days = [...(s.days || [])];
                    s.wasPlan = { days, seqs: { ...(s.seqs || {}) }, freq: s.freq == null ? 1 : s.freq, at: now };
                    if (s.fqs) s.wasPlan.fqs = { ...s.fqs };
                    if (s.runOf) s.wasPlan.runOf = JSON.parse(JSON.stringify(s.runOf));
                    if (days.length) { if (!reflow.has(rt)) reflow.set(rt, new Set()); days.forEach(x => reflow.get(rt).add(x)); }
                    s.days = []; s.seqs = {}; s.cys = {}; s.cy = '';
                    delete s.fqs; delete s.runOf;
                    s.inactive = true; s.removedAt = now; s.selected = false; s.masterInactive = true;
                    touched.add(rt); done.close++;
                });
                if (typeof SeqTool !== 'undefined' && SeqTool.compact)
                    reflow.forEach((days, rt) => days.forEach(x => { try { SeqTool.compact(x, rt); } catch (e) {} }));
            }
            // 📍 พิกัดใหม่ — geoAt: ตารางระยะถนนที่สร้างก่อนเวลานี้ไม่ใช้กับร้านนี้ (road-dist.js)
            if (d.on.geo) d.geo.forEach(({ g, rt, s }) => { s.lat = +g.lat; s.lng = +g.lng; s.geoAt = now; touched.add(rt); done.geo++; });
            // ✎ Status / Shop type / วันเปิดบัญชี ...
            if (d.on.info) d.info.forEach(({ g, rt, s }) => {
                Object.assign(s, infoOf(g, s));
                s.masterInactive = /inactive/i.test(g.status || '');
                touched.add(rt); done.info++;
            });

            let mA = 0, mI = 0;
            const mAB = { P: 0, V: 0, C: 0, E: 0, X: 0 };
            d.master.forEach(g => { if (/inactive/i.test(g.status || '')) mI++; else { mA++; mAB[rtyOf(g.sales)]++; } });
            if (typeof EditHistory !== 'undefined') EditHistory.mark('Sync Cust Master');
            await Promise.all([...touched].map(saveRoute));
            await App.planRef(App._currentPlanYM).set({
                routeList: Object.keys(R).sort((a, b) => a.localeCompare(b, 'th', { numeric: true })),
                updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
                lastSync: { at: now, file: d.file || '', ...done },
            }, { merge: true });
            // จำนวน Active ใน Master (รายงาน Executive) — เขียนท้ายสุด: เอกสารศูนย์เปลี่ยน = ระบบโหลดแผนใหม่ทั้งเดือน
            //   ถ้าเขียนก่อนบันทึกสาย จะโหลดของเก่ากลับมาทับระหว่างทาง (บั๊กของปุ่มซิงก์รุ่นก่อน)
            if (d.on.info || d.on.add || d.on.close) {
                try { await App.dbRef.set({ masterInfo: { at: now, ym: App._currentPlanYM, mActive: mA, mInactive: mI, mActiveBy: mAB, file: d.file || '', via: 'sync' } }, { merge: true }); } catch (e) {}
            }

            UI.hideLoader();
            closeSync();
            try { State.db.routeList = Object.keys(R).sort((a, b) => a.localeCompare(b, 'th', { numeric: true })); } catch (e) {}
            try {
                if (typeof MultiRoute !== 'undefined' && MultiRoute.setOpen) MultiRoute.setOpen(MultiRoute.open); else UI.render();
            } catch (e) { try { UI.render(); } catch (e2) {} }
            try { if (window.Removed && Removed._paintBasket) Removed._paintBasket(); } catch (e) {}
            try { if (window.NewStores && NewStores.reload) NewStores.reload(); } catch (e) {}
            try { const pg = $('page-overview'); if (pg && !pg.classList.contains('hidden') && window.PlanOverview) PlanOverview.render(); } catch (e) {}
            const parts = [];
            if (done.add) parts.push(`ร้านใหม่ ${done.add}`);
            if (done.close) parts.push(`พัก Inactive ${done.close}`);
            if (done.geo) parts.push(`ย้ายหมุด ${done.geo}`);
            if (done.info) parts.push(`อัปเดตข้อมูล ${done.info}`);
            if (done.e) parts.push(`สาย E ${done.e} สาย (${done.eStores} ร้าน)`);
            UI.showSaveToast(`✅ Sync แล้ว — ${parts.join(' · ') || 'ไม่มีการเปลี่ยนแปลง'} · ย้อนกลับได้ (Ctrl+Z)`);
            return done;
        } catch (e) {
            UI.hideLoader();
            console.error('[Month.sync]', e);
            UI.showErrorToast('❌ Sync ไม่สำเร็จ: ' + (e && e.message));
        }
    };

    window.Month = {
        stripCY, cycleCheck, fixCycle, openSync, closeSync, applySync,
        async pick(ev) {
            const f = ev.target.files && ev.target.files[0];
            ev.target.value = '';
            if (!f) return;
            UI.showLoader('📖 กำลังอ่าน Customer Master...', f.name);
            try {
                const m = await readMaster(f);
                SYNC = analyze(m);
                SYNC.file = f.name; SYNC.fileObj = f;
                SYNC.mA = 0; SYNC.mI = 0;
                m.forEach(g => { if (/inactive/i.test(g.status || '')) SYNC.mI++; else SYNC.mA++; });
                UI.hideLoader();
                paintSync();
            } catch (e) {
                UI.hideLoader();
                UI.showErrorToast('❌ ' + e.message);
            }
        },
        _tick(k, v) { if (SYNC && SYNC.on) { SYNC.on[k] = !!v; paintSync(); } },
        _pickE: pickE,
        _analyze: analyze, _readMaster: readMaster, get _sync() { return SYNC; },
    };

    // ══ ผูกกับปุ่มสร้างเดือนใหม่ ═══════════════════════════════════════════
    const hookCreate = () => {
        if (typeof App === 'undefined' || !App.createPlan || App.createPlan._monthWrapped) return false;
        const orig = App.createPlan;
        const fn = async function (ym, src) {
            const r = await orig.apply(this, arguments);
            // หลัง copy เสร็จ ระบบจะสลับมาที่เดือนใหม่แล้ว — ล้าง CY ที่ติดมาจากเดือนเก่า
            setTimeout(async () => {
                try {
                    if (App._currentPlanYM !== ym) return;
                    const out = await stripCY();
                    if (out.n) {
                        UI.showSaveToast(`ℹ️ ล้าง CY ของเดือนเก่าออก ${out.n.toLocaleString()} ร้าน — `
                            + `ระบบจะออกเลขใหม่ต่อจาก CY${String(out.mx).padStart(10, '0')} ตอนส่งออก`
                            + (out.runs && out.runs.n ? ` · รวมครั้งที่แยกไว้ของเดือนเก่ากลับ ${out.runs.n} ครั้ง` : ''));
                        UI.render();
                    } else if (out.runs && out.runs.n) { UI.render(); }
                } catch (e) { console.error('[Month.stripCY]', e); }
                // V0.6: เปิดหน้าตั้งปฏิทินของเดือนใหม่ให้ทันที — วันหยุดเฉพาะกิจไม่ติดมาจากเดือนเก่า ต้องใส่ใหม่ทุกเดือน
                try {
                    if (App._currentPlanYM === ym && window.CalUI && CalUI.openNewMonth) await CalUI.openNewMonth(ym);
                } catch (e) { console.warn('[Month.openCalendar]', e); }
            }, 1500);
            return r;
        };
        fn._monthWrapped = true;
        App.createPlan = fn;
        return true;
    };

    const boot = () => {
        if (typeof App === 'undefined' || typeof State === 'undefined') return setTimeout(boot, 400);
        [400, 1200, 3000, 8000].forEach(t => setTimeout(hookCreate, t));
    };
    document.addEventListener('DOMContentLoaded', () => setTimeout(boot, 800));
})();
;(window.__RPV=window.__RPV||{})['month.js']='1.1.0';
