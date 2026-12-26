/* ==========================================================================
   NEW HORIZONS FOUNDATION (NHF) — V3.0 FULL-MOTION ANIMATION ENGINE
   Location: animations.js
   Powers:
     • Live Tiranga Scroll-Progress Laser Bar
     • Interactive Lerped Cursor Spotlight Aura
     • Hero Tiranga Particle Constellation Canvas (Saffron / White / Chakra / Emerald)
     • Kinetic Rotating Hero Impact Phrase
     • Live Ease-Out KPI Stat Count-Ups (including async Bootstrap Member Count)
     • 3D Perspective Mouse-Tilt Cards + Dynamic Specular Highlight
     • Magnetic Buttons + Tiranga Micro-Ripple Click Feedback
     • MutationObserver Stagger Choreography for Dynamic API Cards
   ========================================================================== */

(function () {
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isFinePointer = window.matchMedia('(pointer: fine)').matches;

    document.addEventListener('DOMContentLoaded', () => {
        initTirangaScrollProgress();
        initHeroRotator();
        initStatCountUps();

        if (prefersReducedMotion) return;

        initCursorAura();
        initHeroParticles();
        initMagneticButtons();
        initClickRipples();
        init3DCardTilt(document);
        initDynamicCardChoreography();
    });

    // ----------------------------------------------------------------------
    // 1. TOP TIRANGA SCROLL-PROGRESS LASER BAR
    // ----------------------------------------------------------------------
    function initTirangaScrollProgress() {
        const bar = document.getElementById('tiranga-scroll-progress');
        if (!bar) return;

        let ticking = false;
        const updateBar = () => {
            const scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
            const docHeight = document.documentElement.scrollHeight - document.documentElement.clientHeight;
            const pct = docHeight > 0 ? Math.min(100, Math.max(0, (scrollTop / docHeight) * 100)) : 0;
            bar.style.width = `${pct.toFixed(2)}%`;
            ticking = false;
        };

        window.addEventListener('scroll', () => {
            if (!ticking) {
                window.requestAnimationFrame(updateBar);
                ticking = true;
            }
        }, { passive: true });
        window.addEventListener('resize', updateBar, { passive: true });
        updateBar();
    }

    // ----------------------------------------------------------------------
    // 2. INTERACTIVE LERPED CURSOR SPOTLIGHT AURA (DESKTOP FINE POINTER)
    // ----------------------------------------------------------------------
    function initCursorAura() {
        const aura = document.getElementById('cursor-aura');
        if (!aura || !isFinePointer) return;

        let targetX = window.innerWidth / 2;
        let targetY = window.innerHeight / 2;
        let currentX = targetX;
        let currentY = targetY;
        let visible = false;
        let rafId = null;

        const animate = () => {
            currentX += (targetX - currentX) * 0.14;
            currentY += (targetY - currentY) * 0.14;
            aura.style.left = `${currentX}px`;
            aura.style.top = `${currentY}px`;
            if (visible) {
                rafId = window.requestAnimationFrame(animate);
            } else {
                rafId = null;
            }
        };

        document.addEventListener('mousemove', (e) => {
            targetX = e.clientX;
            targetY = e.clientY;
            if (!visible) {
                visible = true;
                aura.style.opacity = '1';
                if (!rafId) rafId = window.requestAnimationFrame(animate);
            }
        }, { passive: true });

        document.addEventListener('mouseleave', () => {
            visible = false;
            aura.style.opacity = '0';
        });
    }

    // ----------------------------------------------------------------------
    // 3. HERO TIRANGA PARTICLE CONSTELLATION CANVAS
    // ----------------------------------------------------------------------
    function initHeroParticles() {
        const canvas = document.getElementById('hero-particles-canvas');
        const heroSection = document.getElementById('home');
        if (!canvas || !heroSection) return;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const PALETTE = [
            { r: 255, g: 122, b: 0 },   // Modern Saffron
            { r: 255, g: 169, b: 77 },  // Bright Saffron
            { r: 255, g: 255, b: 255 }, // Luminous White
            { r: 56,  g: 189, b: 248 }, // Ashoka Chakra Sky Blue
            { r: 16,  g: 185, b: 129 }  // India Emerald Green
        ];

        let width = 0;
        let height = 0;
        let dpr = Math.min(window.devicePixelRatio || 1, 2);
        let particles = [];
        let mouse = { x: -9999, y: -9999, active: false };
        let heroVisible = true;
        let animFrameId = null;

        function resizeCanvas() {
            const rect = heroSection.getBoundingClientRect();
            width = Math.max(320, Math.round(rect.width));
            height = Math.max(320, Math.round(rect.height));
            dpr = Math.min(window.devicePixelRatio || 1, 2);
            canvas.width = Math.round(width * dpr);
            canvas.height = Math.round(height * dpr);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            seedParticles();
        }

        function seedParticles() {
            const count = width < 640 ? 28 : width < 1024 ? 46 : 68;
            particles = Array.from({ length: count }, (_, idx) => {
                const color = PALETTE[idx % PALETTE.length];
                return {
                    x: Math.random() * width,
                    y: Math.random() * height,
                    vx: (Math.random() - 0.5) * 0.48,
                    vy: (Math.random() - 0.5) * 0.48 - 0.08,
                    radius: Math.random() * 2.2 + 1.1,
                    alpha: Math.random() * 0.45 + 0.35,
                    pulseOffset: Math.random() * Math.PI * 2,
                    color
                };
            });
        }

        function drawFrame(now) {
            if (!heroVisible || document.hidden) {
                animFrameId = null;
                return;
            }

            ctx.clearRect(0, 0, width, height);
            const t = now * 0.002;
            const linkDist = width < 640 ? 95 : 135;

            for (let i = 0; i < particles.length; i++) {
                const p = particles[i];

                // Gentle mouse repulsion on desktop
                if (mouse.active) {
                    const dx = p.x - mouse.x;
                    const dy = p.y - mouse.y;
                    const distSq = dx * dx + dy * dy;
                    if (distSq < 15000 && distSq > 1) {
                        const dist = Math.sqrt(distSq);
                        const push = ((122 - dist) / 122) * 0.55;
                        p.x += (dx / dist) * push;
                        p.y += (dy / dist) * push;
                    }
                }

                p.x += p.vx;
                p.y += p.vy;

                if (p.x < -12) p.x = width + 12;
                if (p.x > width + 12) p.x = -12;
                if (p.y < -12) p.y = height + 12;
                if (p.y > height + 12) p.y = -12;

                // Connect nearby particles with subtle Tiranga filaments
                for (let j = i + 1; j < particles.length; j++) {
                    const q = particles[j];
                    const dx = p.x - q.x;
                    const dy = p.y - q.y;
                    const dist = Math.hypot(dx, dy);
                    if (dist < linkDist) {
                        const lineAlpha = (1 - dist / linkDist) * 0.22;
                        ctx.beginPath();
                        ctx.moveTo(p.x, p.y);
                        ctx.lineTo(q.x, q.y);
                        ctx.strokeStyle = `rgba(${p.color.r}, ${p.color.g}, ${p.color.b}, ${lineAlpha.toFixed(3)})`;
                        ctx.lineWidth = 0.85;
                        ctx.stroke();
                    }
                }

                // Draw glowing particle core
                const twinkle = p.alpha + Math.sin(t + p.pulseOffset) * 0.2;
                const a = Math.max(0.15, Math.min(0.95, twinkle));
                ctx.beginPath();
                ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
                ctx.fillStyle = `rgba(${p.color.r}, ${p.color.g}, ${p.color.b}, ${a.toFixed(3)})`;
                ctx.shadowBlur = 10;
                ctx.shadowColor = `rgba(${p.color.r}, ${p.color.g}, ${p.color.b}, 0.8)`;
                ctx.fill();
            }

            ctx.shadowBlur = 0;
            animFrameId = window.requestAnimationFrame(drawFrame);
        }

        function startLoop() {
            if (!animFrameId && heroVisible && !document.hidden) {
                animFrameId = window.requestAnimationFrame(drawFrame);
            }
        }

        if (isFinePointer) {
            heroSection.addEventListener('mousemove', (e) => {
                const rect = heroSection.getBoundingClientRect();
                mouse.x = e.clientX - rect.left;
                mouse.y = e.clientY - rect.top;
                mouse.active = true;
            }, { passive: true });
            heroSection.addEventListener('mouseleave', () => {
                mouse.active = false;
            });
        }

        if ('IntersectionObserver' in window) {
            const heroObs = new IntersectionObserver((entries) => {
                heroVisible = entries[0]?.isIntersecting ?? true;
                if (heroVisible) startLoop();
            }, { threshold: 0.05 });
            heroObs.observe(heroSection);
        }

        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) startLoop();
        });

        let resizeTimer = null;
        window.addEventListener('resize', () => {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(resizeCanvas, 180);
        });

        resizeCanvas();
        startLoop();
    }

    // ----------------------------------------------------------------------
    // 4. KINETIC ROTATING HERO IMPACT PHRASE
    // ----------------------------------------------------------------------
    function initHeroRotator() {
        const el = document.getElementById('hero-rotator-word');
        if (!el) return;

        const phrases = [
            'Community Empowerment',
            'Food & Hunger Relief',
            'Life-Saving Blood Camps',
            'Student Education Support',
            'Compassionate Animal Care',
            'Grassroots Social Welfare'
        ];

        if (prefersReducedMotion) {
            el.textContent = phrases[0];
            return;
        }

        let idx = 0;
        setInterval(() => {
            if (document.hidden) return;
            el.style.opacity = '0';
            el.style.transform = 'translateY(8px)';
            setTimeout(() => {
                idx = (idx + 1) % phrases.length;
                el.textContent = phrases[idx];
                el.style.opacity = '1';
                el.style.transform = 'translateY(0)';
            }, 280);
        }, 3200);
    }

    // ----------------------------------------------------------------------
    // 5. EASE-OUT KPI COUNT-UP ENGINE (STATIC + ASYNC ACTIVE MEMBERS)
    // ----------------------------------------------------------------------
    function animateCounter(el, target, suffix = '') {
        if (!el || isNaN(target)) return;
        if (prefersReducedMotion || target <= 0) {
            el.textContent = `${target}${suffix}`;
            return;
        }

        const duration = target > 500 ? 1300 : 950;
        const startVal = target > 1900 ? target - 25 : 0;
        const startTime = performance.now();

        const step = (now) => {
            const progress = Math.min(1, (now - startTime) / duration);
            const eased = 1 - Math.pow(1 - progress, 3);
            const val = Math.round(startVal + (target - startVal) * eased);
            el.textContent = `${val}${suffix}`;
            if (progress < 1) {
                window.requestAnimationFrame(step);
            } else {
                el.textContent = `${target}${suffix}`;
            }
        };
        window.requestAnimationFrame(step);
    }

    function initStatCountUps() {
        const counters = document.querySelectorAll('[data-count-target]');
        if (counters.length > 0 && 'IntersectionObserver' in window) {
            const obs = new IntersectionObserver((entries, o) => {
                entries.forEach((entry) => {
                    if (entry.isIntersecting) {
                        const el = entry.target;
                        const target = parseInt(el.dataset.countTarget || '0', 10);
                        const suffix = el.dataset.countSuffix || '';
                        animateCounter(el, target, suffix);
                        o.unobserve(el);
                    }
                });
            }, { threshold: 0.35 });
            counters.forEach((el) => obs.observe(el));
        }

        // Observe async live Verified Members counter populated by public.js
        const liveMembersEl = document.getElementById('stat-active-members');
        if (liveMembersEl && !prefersReducedMotion) {
            const mo = new MutationObserver(() => {
                const raw = (liveMembersEl.textContent || '').trim();
                const match = raw.match(/^(\d+)(\+?)$/);
                if (match && !liveMembersEl.dataset.counted) {
                    liveMembersEl.dataset.counted = '1';
                    mo.disconnect();
                    animateCounter(liveMembersEl, parseInt(match[1], 10), match[2] || '+');
                }
            });
            mo.observe(liveMembersEl, { childList: true, characterData: true, subtree: true });
        }
    }

    // ----------------------------------------------------------------------
    // 6. 3D PERSPECTIVE MOUSE-TILT CARDS (DESKTOP FINE POINTER)
    // ----------------------------------------------------------------------
    function bindTiltCard(card) {
        if (!card || !isFinePointer || card.dataset.tiltBound === '1') return;
        card.dataset.tiltBound = '1';

        const maxTilt = card.classList.contains('impact-stat-card') ? 7 : 5.5;

        card.addEventListener('mousemove', (e) => {
            const rect = card.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            const px = (e.clientX - rect.left) / rect.width;
            const py = (e.clientY - rect.top) / rect.height;
            const rotY = (px - 0.5) * (maxTilt * 2);
            const rotX = (0.5 - py) * (maxTilt * 2);

            card.style.transform = `perspective(950px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) translateY(-6px)`;
        });

        card.addEventListener('mouseleave', () => {
            card.style.transform = '';
        });
    }

    function init3DCardTilt(scope) {
        if (!isFinePointer) return;
        scope.querySelectorAll('[data-tilt], .team-card, .member-directory-card, .subevent-folder').forEach(bindTiltCard);
    }

    // ----------------------------------------------------------------------
    // 7. MAGNETIC BUTTONS (SUBTLE SPRING PULL ON HOVER)
    // ----------------------------------------------------------------------
    function initMagneticButtons() {
        if (!isFinePointer) return;
        document.querySelectorAll('[data-magnetic]').forEach((btn) => {
            if (btn.dataset.magBound === '1') return;
            btn.dataset.magBound = '1';

            btn.addEventListener('mousemove', (e) => {
                const rect = btn.getBoundingClientRect();
                const offsetX = ((e.clientX - rect.left) / rect.width - 0.5) * 12;
                const offsetY = ((e.clientY - rect.top) / rect.height - 0.5) * 9;
                btn.style.transform = `translate(${offsetX.toFixed(1)}px, ${offsetY.toFixed(1)}px) scale(1.03)`;
            });

            btn.addEventListener('mouseleave', () => {
                btn.style.transform = '';
            });
        });
    }

    // ----------------------------------------------------------------------
    // 8. TIRANGA MICRO-RIPPLE FEEDBACK ON BUTTON CLICKS
    // ----------------------------------------------------------------------
    function initClickRipples() {
        const styleEl = document.createElement('style');
        styleEl.textContent = `
            .nhf-ripple {
                position: absolute;
                border-radius: 50%;
                pointer-events: none;
                transform: scale(0);
                background: radial-gradient(circle, rgba(255,255,255,0.65) 0%, rgba(255,122,0,0.4) 55%, rgba(16,185,129,0.2) 100%);
                animation: nhfRippleExpand 0.6s cubic-bezier(0.22, 1, 0.36, 1) forwards;
            }
            @keyframes nhfRippleExpand {
                to { transform: scale(3.2); opacity: 0; }
            }
            @keyframes nhfDynamicCardIn {
                from { opacity: 0; transform: translateY(22px) scale(0.96); }
                to   { opacity: 1; transform: translateY(0) scale(1); }
            }
            .nhf-card-enter {
                animation: nhfDynamicCardIn 0.55s cubic-bezier(0.22, 1, 0.36, 1) both;
            }
        `;
        document.head.appendChild(styleEl);

        document.addEventListener('click', (e) => {
            const btn = e.target.closest('.btn, .btn-primary, .btn-gold, .btn-outline, .hero-btn, .ann-tab-btn, .btn-view-member-details');
            if (!btn) return;
            const rect = btn.getBoundingClientRect();
            const size = Math.max(rect.width, rect.height) * 0.7;
            const ripple = document.createElement('span');
            ripple.className = 'nhf-ripple';
            ripple.style.width = `${size}px`;
            ripple.style.height = `${size}px`;
            ripple.style.left = `${e.clientX - rect.left - size / 2}px`;
            ripple.style.top = `${e.clientY - rect.top - size / 2}px`;

            if (getComputedStyle(btn).position === 'static') {
                btn.style.position = 'relative';
            }
            btn.appendChild(ripple);
            setTimeout(() => ripple.remove(), 650);
        });
    }

    // ----------------------------------------------------------------------
    // 9. DYNAMIC API CARD STAGGER CHOREOGRAPHY (TEAM, MEMBERS, NOTICES, REPORTS)
    // ----------------------------------------------------------------------
    function initDynamicCardChoreography() {
        const dynamicContainers = [
            'public-team-container',
            'modal-team-directory-container',
            'member-directory-container',
            'modal-member-directory-container',
            'subevent-track',
            'page-notices-container',
            'page-events-container',
            'page-orders-container',
            'page-tenders-container',
            'public-annual-reports-container'
        ];

        const observer = new MutationObserver((mutations) => {
            mutations.forEach((m) => {
                if (m.addedNodes.length === 0) return;
                let staggerIdx = 0;
                m.addedNodes.forEach((node) => {
                    if (node.nodeType !== 1) return;
                    if (
                        node.classList.contains('team-card') ||
                        node.classList.contains('member-directory-card') ||
                        node.classList.contains('subevent-folder') ||
                        node.classList.contains('modern-announcement-card')
                    ) {
                        node.classList.add('nhf-card-enter');
                        node.style.animationDelay = `${Math.min(staggerIdx, 8) * 65}ms`;
                        bindTiltCard(node);
                        staggerIdx++;
                    }
                });
            });
        });

        dynamicContainers.forEach((id) => {
            const el = document.getElementById(id);
            if (el) observer.observe(el, { childList: true });
        });
    }
})();