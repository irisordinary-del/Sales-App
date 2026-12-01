// ==========================================
// 📱 PWA Register — Service Worker + Install prompt
// โหลดในทุกหน้า: login.html, index.html, sales.html, center-select.html
// ==========================================

const PWA = {

    _deferredPrompt: null,   // install prompt event
    _swRegistration: null,

    // ─── Register Service Worker ──────────────────────────────────────────
    init: () => {
        if (!('serviceWorker' in navigator)) {
            console.log('[PWA] Service Worker ไม่รองรับ browser นี้');
            return;
        }

        // ✅ (2026-12-01) อัปเดตแบบแจ้งเตือน — sw.js รุ่นใหม่ "รอ" แทนการเข้าแทนที่เอง
        //   • เช็คตอนโหลดหน้า + ทุก 30 นาที + ตอนกลับมาที่แอป (ห่างจากครั้งก่อน ≥ 5 นาที)
        //     เดิมเช็คแค่ตอนโหลดหน้า เซลที่เปิดแอปค้างทั้งวันจึงติดรุ่นเก่า
        //   • เจอรุ่นใหม่ภายใน 15 วิแรกหลังโหลดหน้า (ยังไม่ได้เริ่มทำงาน) → อัปเดตเลยแบบเดิม
        //     หลังจากนั้น → แถบ "มีอัปเดตใหม่ [รีโหลด]" ให้กดเองตอนสะดวก ไม่รีโหลดกลางงาน
        const hadController = !!navigator.serviceWorker.controller;

        // Register SW
        navigator.serviceWorker.register('/sw.js', { scope: '/' })
            .then(reg => {
                PWA._swRegistration = reg;
                console.log('[PWA] SW registered:', reg.scope);

                // รุ่นใหม่ติดตั้งค้างรอไว้แล้วจากรอบก่อน (updatefound จะไม่ยิงซ้ำ)
                if (reg.waiting && navigator.serviceWorker.controller) PWA._onUpdateReady();

                // มี SW ใหม่กำลังติดตั้ง → รอจนพร้อมแล้วแจ้ง
                reg.addEventListener('updatefound', () => {
                    const newWorker = reg.installing;
                    if (!newWorker) return;
                    newWorker.addEventListener('statechange', () => {
                        if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                            PWA._onUpdateReady();
                        }
                    });
                });

                PWA.checkForUpdate(true);
                setInterval(() => PWA.checkForUpdate(true), PWA.CHECK_EVERY_MS);
                document.addEventListener('visibilitychange', () => {
                    if (document.visibilityState === 'visible') PWA.checkForUpdate(false);
                });
            })
            .catch(e => console.warn('[PWA] SW register failed:', e.message));

        // SW ที่คุมหน้านี้เปลี่ยน
        navigator.serviceWorker.addEventListener('controllerchange', () => {
            if (!hadController) return;            // ติดตั้งครั้งแรก (clients.claim) — หน้านี้เป็นรุ่นล่าสุดอยู่แล้ว
            if (PWA._reloading) return;
            if (PWA._applying) {                   // เรากดอัปเดตเอง → รีโหลดเข้ารุ่นใหม่
                PWA._reloading = true;
                window.location.reload();
                return;
            }
            // อีกแท็บกดอัปเดตไปแล้ว — หน้านี้ยังเป็นโค้ดรุ่นเก่า ให้ผู้ใช้กดรีโหลดเอง
            PWA._showUpdateBanner();
        });

        // ─── Install prompt ─────────────────────────────────────────────
        window.addEventListener('beforeinstallprompt', (e) => {
            e.preventDefault();
            PWA._deferredPrompt = e;
            PWA._showInstallBtn();
        });

        // ─── installed ─────────────────────────────────────────────────
        window.addEventListener('appinstalled', () => {
            PWA._deferredPrompt = null;
            PWA._hideInstallBtn();
            console.log('[PWA] App installed!');
        });
    },

    // ─── Install ─────────────────────────────────────────────────────────
    install: async () => {
        if (!PWA._deferredPrompt) return;
        PWA._deferredPrompt.prompt();
        const { outcome } = await PWA._deferredPrompt.userChoice;
        console.log('[PWA] Install outcome:', outcome);
        PWA._deferredPrompt = null;
        PWA._hideInstallBtn();
    },

    // ─── Update ─────────────────────────────────────────────────────────
    CHECK_EVERY_MS: 30 * 60 * 1000,     // เช็คอัปเดตทุก 30 นาทีระหว่างเปิดค้าง
    MIN_GAP_MS:      5 * 60 * 1000,     // กลับมาที่แอป: เช็คได้ถ้าห่างจากครั้งก่อน ≥ 5 นาที
    AUTO_APPLY_MS:  15 * 1000,          // เจอรุ่นใหม่ภายใน 15 วิหลังโหลดหน้า → อัปเดตเลย (ยังไม่เริ่มทำงาน)
    _loadedAt: Date.now(),
    _lastCheck: 0,
    _applying: false,
    _reloading: false,
    _dismissedAt: 0,

    checkForUpdate: (force) => {
        const reg = PWA._swRegistration;
        if (!reg || !navigator.onLine) return;
        const now = Date.now();
        if (!force && now - PWA._lastCheck < PWA.MIN_GAP_MS) return;
        PWA._lastCheck = now;
        reg.update()
            .then(() => { if (reg.waiting && navigator.serviceWorker.controller) PWA._onUpdateReady(); })
            .catch(() => {});   // เน็ตหลุด ฯลฯ — รอบหน้าค่อยลองใหม่
    },

    // รุ่นใหม่ติดตั้งเสร็จ รอเข้าแทนที่
    _onUpdateReady: () => {
        if (PWA._applying) return;
        if (Date.now() - PWA._loadedAt < PWA.AUTO_APPLY_MS) {
            // กันวนรีโหลด: อัปเดตอัตโนมัติได้ครั้งเดียวต่อ 2 นาที ถ้าเพิ่งทำไปแล้วยังไม่หาย → แสดงแถบแทน
            let last = 0;
            try { last = Number(sessionStorage.getItem('pwa-auto-update-at')) || 0; } catch (e) {}
            if (Date.now() - last > 2 * 60 * 1000) {
                try { sessionStorage.setItem('pwa-auto-update-at', String(Date.now())); } catch (e) {}
                PWA.update();
                return;
            }
        }
        // ปิดแถบไปแล้ว → ไม่เด้งซ้ำจนกว่าจะครบรอบเช็คถัดไป
        if (PWA._dismissedAt && Date.now() - PWA._dismissedAt < PWA.CHECK_EVERY_MS) return;
        PWA._showUpdateBanner();
    },

    update: () => {
        const w = PWA._swRegistration?.waiting;
        if (w) {
            PWA._applying = true;
            w.postMessage({ type: 'SKIP_WAITING' });   // → controllerchange → reload
            // กันค้าง: ถ้า 4 วิแล้วยังไม่ได้รีโหลด (SW ใหม่ activate ไม่ขึ้น) ก็รีโหลดเลย
            setTimeout(() => { if (!PWA._reloading) { PWA._reloading = true; window.location.reload(); } }, 4000);
            return;
        }
        // ไม่มีตัวรอแล้ว (อีกแท็บอัปเดตไปแล้ว) → แค่รีโหลดหน้าก็ได้โค้ดใหม่
        PWA._reloading = true;
        window.location.reload();
    },

    dismissUpdate: () => {
        PWA._dismissedAt = Date.now();
        document.getElementById('pwa-update-banner')?.remove();
    },

    // ─── Show/Hide install button ─────────────────────────────────────────
    _showInstallBtn: () => {
        // ถ้ามี #pwa-install-btn อยู่แล้วให้แสดง
        const btn = document.getElementById('pwa-install-btn');
        if (btn) { btn.classList.remove('hidden'); return; }

        // สร้างปุ่ม floating install
        const el = document.createElement('div');
        el.id = 'pwa-install-btn';
        el.style.cssText = [
            'position:fixed', 'bottom:80px', 'right:16px', 'z-index:9998',
            'background:linear-gradient(135deg,#6366f1,#4f46e5)',
            'color:#fff', 'padding:10px 16px', 'border-radius:14px',
            'font-family:Prompt,sans-serif', 'font-size:12px', 'font-weight:700',
            'cursor:pointer', 'box-shadow:0 4px 20px rgba(99,102,241,0.45)',
            'display:flex', 'align-items:center', 'gap:8px',
            'transition:opacity 0.3s', 'user-select:none',
        ].join(';');
        el.innerHTML = '📱 ติดตั้งแอป';
        el.onclick = PWA.install;
        document.body.appendChild(el);
    },

    _hideInstallBtn: () => {
        const btn = document.getElementById('pwa-install-btn');
        if (btn) btn.remove();
    },

    // ─── Update banner ───────────────────────────────────────────────────
    _showUpdateBanner: () => {
        if (document.getElementById('pwa-update-banner') || !document.body) return;
        const el = document.createElement('div');
        el.id = 'pwa-update-banner';
        el.style.cssText = [
            'position:fixed', 'top:0', 'left:0', 'right:0', 'z-index:99999',
            'background:#1e40af', 'color:#fff',
            'padding:10px 16px',
            'display:flex', 'align-items:center', 'justify-content:space-between',
            'font-family:Prompt,sans-serif', 'font-size:13px', 'font-weight:700',
            'box-shadow:0 2px 12px rgba(0,0,0,0.3)',
        ].join(';');
        el.innerHTML = `
            <span>🔄 มีอัปเดตใหม่ — กดรีโหลดเมื่อสะดวก</span>
            <div style="display:flex;gap:8px;flex-shrink:0;">
                <button onclick="PWA.update()" style="background:#fff;color:#1e40af;border:none;border-radius:8px;padding:5px 14px;font-size:12px;font-weight:800;cursor:pointer;">รีโหลด</button>
                <button onclick="PWA.dismissUpdate()" aria-label="ปิด" style="background:transparent;color:#93c5fd;border:none;font-size:18px;cursor:pointer;padding:0 4px;">✕</button>
            </div>`;
        document.body.prepend(el);
    },

    // ─── Cache utilities (เรียกจาก admin UI) ─────────────────────────────
    clearCache: () => {
        if (navigator.serviceWorker.controller) {
            navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_CACHE' });
        }
        // ล้าง SW cache โดยตรงด้วย (กัน race)
        caches.keys().then(keys => Promise.all(keys.map(k => caches.delete(k))))
            .then(() => console.log('[PWA] Cache cleared'));
    },

    getCacheInfo: () => {
        if (navigator.serviceWorker.controller) {
            navigator.serviceWorker.controller.postMessage({ type: 'GET_CACHE_SIZE' });
        }
        navigator.serviceWorker.addEventListener('message', (e) => {
            if (e.data?.type === 'CACHE_SIZE') {
                console.log('[PWA] Cache info:', e.data);
            }
        }, { once: true });
    },

    // ─── isInstalled helper ───────────────────────────────────────────────
    isInstalled: () => {
        return window.matchMedia('(display-mode: standalone)').matches ||
               window.navigator.standalone === true;
    },
};

// Auto-init
document.addEventListener('DOMContentLoaded', () => PWA.init());
