/* =============================================================================
 *  rpn-online-pre.js — ต่อ RPN V0 เข้ากับระบบออนไลน์ (ส่วนที่ต้องโหลดก่อน app-config.js)
 * =============================================================================
 *  โหลดหลัง ../auth.js และก่อน app-config.js ของ RPN V0 (tools/sync-rpn.mjs ใส่ให้)
 *    1) Auth.guard / logout ของ ../auth.js redirect แบบ relative ('login.html') ซึ่งจากในโฟลเดอร์
 *       rpn/ จะกลายเป็น rpn/login.html (ไม่มีไฟล์) — เปลี่ยนให้ไปหน้าหลักของระบบ และถ้าเปิดอยู่
 *       ในแท็บของหน้า admin (iframe) ให้เปลี่ยนทั้งหน้าต่าง ไม่ใช่แค่ใน iframe
 *    2) app-config.js ของ RPN V0 ถอยไปใช้ศูนย์ล่าสุดใน localStorage หรือ "LOCAL" ถ้าไม่มี ?center=
 *       — ออนไลน์ห้ามเดา (จะเขียนข้อมูลลง LOCAL_main ใน Firestore จริง) → ไม่มี ?center= ให้ไปเลือกศูนย์ก่อน
 *    3) ปิดแคชร่วม (persistence) ของ Firestore เฉพาะหน้านี้ — ให้ต่อ server เอง ไม่ฝากโหลดผ่านหน้า admin
 * ========================================================================== */
(function () {
    'use strict';
    const params = new URLSearchParams(location.search);
    window.RPN_EMBED = params.get('embed') === '1';

    const goTop = (page) => {
        const url = new URL('../' + page, location.href).href;
        try { (window.top || window).location.replace(url); } catch (e) { location.replace(url); }
    };

    // RoutePlanner.html ส่ง ['admin','supervisor','sales'] มา (โหมด local ทุกคนเป็น admin) —
    // ออนไลน์ให้เข้าได้เฉพาะ admin / supervisor เหมือนหน้า admin ของระบบ ไม่ว่าจะส่งอะไรมา
    const ALLOWED = ['admin', 'supervisor'];
    Auth.guard = () => {
        const s = Auth.getSession();
        if (!s) { goTop('login.html'); return null; }
        if (!ALLOWED.includes(s.role)) {
            goTop(['sales', 'route_supervisor', 'asm'].includes(s.role) ? 'sales.html' : 'login.html');
            return null;
        }
        return s;
    };
    Auth.logout = async () => {
        if (typeof AuditLog !== 'undefined') { try { await AuditLog.userLogout(); } catch (e) {} }
        Auth.clearSession();
        goTop('login.html');
    };

    // ✅ FIX (2026-12-17): โหลดแผนช้ามาก / บางสายหมดเวลา (402 ม.ค. V01–V03 โชว์ 0)
    // app-config.js เปิด persistence แบบ synchronizeTabs → ทุกหน้าของเว็บเดียวกันใช้การเชื่อมต่อของ "หน้าหลัก" ร่วมกันหน้าเดียว
    // หน้าวางแผน (iframe) จึงไม่ต่อ server เองเลย ต้องต่อคิวหลัง Dashboard + แผนที่หน้า admin กำลังโหลด (วัดได้ iframe 0 คำขอ / admin 385)
    // → หน้านี้ใช้แคชในหน่วยความจำอย่างเดียว ได้การเชื่อมต่อของตัวเอง และไม่เจอข้อมูลเก่าจาก IndexedDB
    // แลกกับ: ออฟไลน์แล้วปิดหน้า งานที่ยังส่งไม่ถึง server จะหาย → rpn-online.js §11 เตือนก่อนปิดถ้ายังส่งไม่เสร็จ
    try { firebase.firestore.Firestore.prototype.enablePersistence = () => Promise.resolve(); } catch (e) { console.warn("[rpn-online-pre] persistence", e); }

    // ศูนย์: supervisor ใช้ศูนย์ของบัญชีเสมอ (ตรงกับ guard ใน RoutePlanner.html) — คนอื่นต้องมี ?center=
    const s = Auth.getSession();
    const cid = (params.get('center') || '').trim();
    if (s && !cid && !(s.role === 'supervisor' && s.centerId)) {
        goTop('center-select.html');
        throw new Error('RPN online: ไม่ได้ระบุศูนย์ (?center=)');
    }
})();
