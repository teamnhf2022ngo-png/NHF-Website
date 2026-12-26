/* ==========================================================================
   NEW HORIZONS FOUNDATION (NHF) — V2.0 PUBLIC INTERACTION & ANIMATION ENGINE
   Location: script.js
   Handles: Scroll-Reveal Animations, 6-Panel Curtain Hero, 3-Level Events
   Gallery, Universal Nav, Strict Numeric-Only Tel Guards, Secure Python
   Contact Proxy + Success Animation, & Dedicated /verify SPA Routing.
   ========================================================================== */

document.addEventListener('DOMContentLoaded', () => {
    // ----------------------------------------------------------------------
    // 0. STICKY HEADER ELEVATION & SCROLL-REVEAL ANIMATIONS
    // ----------------------------------------------------------------------
    const siteHeader = document.getElementById('site-header');
    if (siteHeader) {
        const onScrollHeader = () => {
            siteHeader.classList.toggle('scrolled', window.scrollY > 18);
        };
        window.addEventListener('scroll', onScrollHeader, { passive: true });
        onScrollHeader();
    }

    const revealElements = document.querySelectorAll('.reveal');
    if ('IntersectionObserver' in window && revealElements.length > 0) {
        const revealObserver = new IntersectionObserver(
            (entries, obs) => {
                entries.forEach((entry) => {
                    if (entry.isIntersecting) {
                        entry.target.classList.add('in-view');
                        obs.unobserve(entry.target);
                    }
                });
            },
            { threshold: 0.12, rootMargin: '0px 0px -36px 0px' }
        );
        revealElements.forEach((el, idx) => {
            if (el.classList.contains('impact-stat-card')) {
                el.style.transitionDelay = `${(idx % 4) * 90}ms`;
            }
            revealObserver.observe(el);
        });
    } else {
        revealElements.forEach((el) => el.classList.add('in-view'));
    }

    // ----------------------------------------------------------------------
    // 1. STRICT DIGITS-ONLY TEL INPUT GUARD (MOBILE NUMBER PAD, NO STRINGS)
    // ----------------------------------------------------------------------
    function enforceDigitsOnly(input) {
        if (!input) return;
        const maxLen = parseInt(input.getAttribute('maxlength') || '15', 10);

        // Block non-digit keystrokes (allow navigation, copy/paste, backspace, tab)
        input.addEventListener('keydown', (e) => {
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            const allowedKeys = [
                'Backspace', 'Delete', 'Tab', 'Escape', 'Enter',
                'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'
            ];
            if (allowedKeys.includes(e.key)) return;
            if (!/^[0-9]$/.test(e.key)) {
                e.preventDefault();
            }
        });

        // Strip any non-digits on mobile virtual keyboards, autofill, or paste
        const sanitizeValue = () => {
            const cleaned = input.value.replace(/\D+/g, '').slice(0, maxLen);
            if (input.value !== cleaned) {
                input.value = cleaned;
            }
        };
        input.addEventListener('input', sanitizeValue);
        input.addEventListener('paste', () => setTimeout(sanitizeValue, 0));
    }

    document.querySelectorAll('.strict-tel-input').forEach(enforceDigitsOnly);

    // ----------------------------------------------------------------------
    // 2. FULL-SCREEN CINEMATIC MULTI-PANEL CURTAIN HERO BANNER
    // ----------------------------------------------------------------------
    const heroImages = [
        'imageshero/inde.jpg',
        'imageshero/Dog.jpg',
        'imageshero/Clothd.jpg',
        'imageshero/Food1.jpg',
        'imageshero/1.jpg',
        'imageshero/2.jpg',
        'imageshero/3.jpg',
        'imageshero/4.jpg',
        'imageshero/5.jpg',
        'imageshero/6.jpg',
        'imageshero/7.jpg',
        'imageshero/8.jpg',
        'imageshero/9.jpg',
        'imageshero/10.jpg'
    ];

    const heroSection = document.getElementById('home');
    const heroSlidesStage = document.getElementById('hero-slides-stage');
    const heroCurtainLayer = document.getElementById('hero-curtain-layer');
    const heroSlideCounter = document.getElementById('hero-slide-counter');
    const heroDotsContainer = document.getElementById('hero-dots');
    const heroProgressFill = document.getElementById('hero-progress-fill');

    if (heroSection && heroSlidesStage && heroImages.length > 0) {
        const SLIDE_DURATION = 2200;
        const CURTAIN_CLOSE_MS = 500;
        const CURTAIN_OPEN_MS = 560;
        const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

        let currentHeroIndex = 0;
        let heroAutoTimeout = null;
        let isHeroPaused = false;
        let isHeroTransitioning = false;
        let slideTimerStart = 0;
        let remainingSlideTime = SLIDE_DURATION;

        const slideElements = [];
        const dotElements = [];

        heroSection.style.setProperty('--hero-slide-duration', `${SLIDE_DURATION}ms`);

        const formatSlideNum = (n) => String(n).padStart(2, '0');
        const totalFormatted = formatSlideNum(heroImages.length);

        heroSlidesStage.innerHTML = '';
        if (heroDotsContainer) heroDotsContainer.innerHTML = '';

        heroImages.forEach((src, index) => {
            const slide = document.createElement('div');
            slide.className = 'hero-slide' + (index === 0 ? ' active' : '');
            slide.setAttribute('aria-hidden', index === 0 ? 'false' : 'true');

            const img = document.createElement('img');
            img.className = 'hero-slide-img';
            img.src = src;
            img.alt = `New Horizons Foundation Highlight ${index + 1}`;
            img.decoding = 'async';
            if (index === 0) img.fetchPriority = 'high';

            slide.appendChild(img);
            heroSlidesStage.appendChild(slide);
            slideElements.push(slide);

            if (heroDotsContainer) {
                const dot = document.createElement('button');
                dot.type = 'button';
                dot.className = 'hero-dot' + (index === 0 ? ' active' : '');
                dot.setAttribute('role', 'tab');
                dot.setAttribute('aria-label', `Show banner image ${index + 1} of ${heroImages.length}`);
                dot.setAttribute('aria-selected', index === 0 ? 'true' : 'false');
                dot.addEventListener('click', () => goToHeroSlide(index));
                heroDotsContainer.appendChild(dot);
                dotElements.push(dot);
            }
        });

        function resetProgressBar() {
            if (!heroProgressFill) return;
            heroProgressFill.classList.remove('animating');
            heroProgressFill.style.width = '0%';
        }

        function startProgressBar() {
            if (!heroProgressFill) return;
            heroProgressFill.classList.remove('animating');
            heroProgressFill.style.width = '';
            void heroProgressFill.offsetWidth;
            heroProgressFill.classList.add('animating');
        }

        function updateHeroMeta(index) {
            if (heroSlideCounter) {
                heroSlideCounter.textContent = `${formatSlideNum(index + 1)} / ${totalFormatted}`;
            }
            dotElements.forEach((dot, i) => {
                const isActive = i === index;
                dot.classList.toggle('active', isActive);
                dot.setAttribute('aria-selected', isActive ? 'true' : 'false');
            });
        }

        function scheduleNextSlide(delayMs = SLIDE_DURATION) {
            clearTimeout(heroAutoTimeout);
            remainingSlideTime = delayMs;
            slideTimerStart = Date.now();

            heroAutoTimeout = setTimeout(() => {
                const homeViewEl = document.getElementById('home-view');
                if (isHeroPaused || document.hidden || !homeViewEl || homeViewEl.classList.contains('hidden')) {
                    scheduleNextSlide(1000);
                    return;
                }
                goToHeroSlide((currentHeroIndex + 1) % heroImages.length);
            }, delayMs);
        }

        function startHeroCycle() {
            startProgressBar();
            if (!isHeroPaused) {
                scheduleNextSlide(SLIDE_DURATION);
            } else {
                remainingSlideTime = SLIDE_DURATION;
            }
        }

        function swapActiveSlide(nextIndex) {
            const prevSlide = slideElements[currentHeroIndex];
            const nextSlide = slideElements[nextIndex];
            if (prevSlide) {
                prevSlide.classList.remove('active');
                prevSlide.setAttribute('aria-hidden', 'true');
            }
            if (nextSlide) {
                nextSlide.classList.add('active');
                nextSlide.setAttribute('aria-hidden', 'false');
            }
            currentHeroIndex = nextIndex;
            updateHeroMeta(currentHeroIndex);
        }

        function goToHeroSlide(nextIndex) {
            const normalized = (nextIndex + heroImages.length) % heroImages.length;
            if (normalized === currentHeroIndex || isHeroTransitioning) return;

            clearTimeout(heroAutoTimeout);

            if (prefersReducedMotion || !heroCurtainLayer) {
                swapActiveSlide(normalized);
                startHeroCycle();
                return;
            }

            isHeroTransitioning = true;
            resetProgressBar();

            heroCurtainLayer.classList.remove('is-opening');
            void heroCurtainLayer.offsetWidth;
            heroCurtainLayer.classList.add('is-closing');

            setTimeout(() => {
                swapActiveSlide(normalized);
                heroCurtainLayer.classList.remove('is-closing');
                void heroCurtainLayer.offsetWidth;
                heroCurtainLayer.classList.add('is-opening');
                startHeroCycle();

                setTimeout(() => {
                    heroCurtainLayer.classList.remove('is-opening');
                    isHeroTransitioning = false;
                }, CURTAIN_OPEN_MS);
            }, CURTAIN_CLOSE_MS);
        }

        heroSection.addEventListener('mouseenter', () => {
            isHeroPaused = true;
            heroSection.classList.add('is-paused');
            clearTimeout(heroAutoTimeout);
            if (!isHeroTransitioning && slideTimerStart > 0) {
                const elapsed = Date.now() - slideTimerStart;
                remainingSlideTime = Math.max(500, remainingSlideTime - elapsed);
            }
        });

        heroSection.addEventListener('mouseleave', () => {
            isHeroPaused = false;
            heroSection.classList.remove('is-paused');
            if (!isHeroTransitioning) {
                scheduleNextSlide(remainingSlideTime);
            }
        });

        let heroTouchStartX = 0;
        heroSection.addEventListener('touchstart', (e) => {
            heroTouchStartX = e.changedTouches[0].screenX;
        }, { passive: true });

        heroSection.addEventListener('touchend', (e) => {
            const deltaX = e.changedTouches[0].screenX - heroTouchStartX;
            if (Math.abs(deltaX) > 45) {
                goToHeroSlide(deltaX < 0 ? currentHeroIndex + 1 : currentHeroIndex - 1);
            }
        }, { passive: true });

        updateHeroMeta(0);
        startHeroCycle();
    }

    // ----------------------------------------------------------------------
    // 3. ANNOUNCEMENTS SUB-TABS
    // ----------------------------------------------------------------------
    const annTabBtns = document.querySelectorAll('.ann-tab-btn');
    const annTabContents = document.querySelectorAll('.ann-tab-content');

    annTabBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
            annTabBtns.forEach((b) => b.classList.remove('active'));
            annTabContents.forEach((c) => c.classList.add('hidden'));
            btn.classList.add('active');
            const targetId = btn.getAttribute('data-target');
            document.getElementById(targetId)?.classList.remove('hidden');
        });
    });

    // ----------------------------------------------------------------------
    // 4. EVENTS GALLERY DATABASE (ALL EXISTING DATA PRESERVED 100%)
    // ----------------------------------------------------------------------
    const eventsDatabase = [
        { category: 'Food Campaign', year: '2021', title: 'Food Campaign 1', date: '6th June, 2021', images: ['Food Camp at the COVID Time(6th June)/1.jpg','Food Camp at the COVID Time(6th June)/2.jpg','Food Camp at the COVID Time(6th June)/3.jpg','Food Camp at the COVID Time(6th June)/4.jpg','Food Camp at the COVID Time(6th June)/5.jpg','Food Camp at the COVID Time(6th June)/6.jpg','Food Camp at the COVID Time(6th June)/7.jpg','Food Camp at the COVID Time(6th June)/8.jpg','Food Camp at the COVID Time(6th June)/9.jpg','Food Camp at the COVID Time(6th June)/10.jpg','Food Camp at the COVID Time(6th June)/11.jpg','Food Camp at the COVID Time(6th June)/12.jpg'], description: 'Distributed meals to 100 needed people facing food insecurity at Shantipur Railway Station.' },
        { category: 'Food Campaign', year: '2021', title: 'Food Campaign 2', date: '13th June, 2021', images: ['FC(13th June)/1.jpg','FC(13th June)/2.jpg','FC(13th June)/3.jpg','FC(13th June)/4.jpg','FC(13th June)/5.jpg','FC(13th June)/6.jpg','FC(13th June)/7.jpg','FC(13th June)/8.jpg','FC(13th June)/9.jpg','FC(13th June)/10.jpg','FC(13th June)/11.jpg','FC(13th June)/12.jpg','FC(13th June)/13.jpg','FC(13th June)/14.jpg','FC(13th June)/15.jpg','FC(13th June)/16.jpg','FC(13th June)/17.jpg'], description: 'Distributed meals to 100 needed people facing food insecurity at Phulia Railway Station.' },
        { category: 'Food Campaign', year: '2021', title: 'Food Campaign 3', date: '19th June, 2021', images: ['FC(19th June)/1.jpg','FC(19th June)/2.jpg','FC(19th June)/3.jpg','FC(19th June)/4.jpg','FC(19th June)/5.jpg','FC(19th June)/6.jpg','FC(19th June)/7.jpg','FC(19th June)/8.jpg','FC(19th June)/9.jpg','FC(19th June)/10.jpg','FC(19th June)/11.jpg','FC(19th June)/12.jpg','FC(19th June)/13.jpg'], description: 'Distributed meals to 100 needed people facing food insecurity at Ranaghat Railway Station.' },
        { category: 'Food Campaign', year: '2021', title: 'Food Campaign 4', date: '27th June, 2021', images: ['FC(27th June)/1.jpg','FC(27th June)/2.jpg','FC(27th June)/3.jpg','FC(27th June)/4.jpg','FC(27th June)/5.jpg','FC(27th June)/6.jpg','FC(27th June)/7.jpg','FC(27th June)/8.jpg','FC(27th June)/9.jpg','FC(27th June)/10.jpg','FC(27th June)/11.jpg','FC(27th June)/12.jpg','FC(27th June)/13.jpg'], description: 'Distributed meals to 100 needed people facing food insecurity at Bagdia.' },
        { category: 'Food Campaign', year: '2021', title: 'Food Campaign 5', date: '18th July, 2021', images: ['FC(18th Jul)/1.jpg','FC(18th Jul)/2.jpg','FC(18th Jul)/3.jpg','FC(18th Jul)/4.jpg','FC(18th Jul)/5.jpg'], description: 'Distributed meals to 100 needed people facing food insecurity at Santipur.' },
        { category: 'Animal Feeding', year: '2021', title: 'Dog Feeding Drive', date: '7th June, 2021', images: ['Df(7th June)/1.jpg','Df(7th June)/2.jpg','Df(7th June)/3.jpg','Df(7th June)/4.jpg','Df(7th June)/5.jpg','Df(7th June)/6.jpg','Df(7th June)/7.jpg','Df(7th June)/8.jpg','Df(7th June)/9.jpg','Df(7th June)/10.jpg','Df(7th June)/11.jpg','Df(7th June)/12.jpg','Df(7th June)/13.jpg'], description: 'Fed street dogs in the local area.' },
        { category: 'Blood Donation Camp', year: '2021', title: 'Blood Donation Camp 2021', date: '9th November, 2021', images: ['BDC22(9th Nov)/1.jpg','BDC22(9th Nov)/2.jpg','BDC22(9th Nov)/3.jpg','BDC22(9th Nov)/4.jpg','BDC22(9th Nov)/5.jpg','BDC22(9th Nov)/6.jpg','BDC22(9th Nov)/7.jpg','BDC22(9th Nov)/8.jpg','BDC22(9th Nov)/9.jpg','BDC22(9th Nov)/10.jpg','BDC22(9th Nov)/11.jpg','BDC22(9th Nov)/12.jpg','BDC22(9th Nov)/13.jpg','BDC22(9th Nov)/14.jpg','BDC22(9th Nov)/15.jpg','BDC22(9th Nov)/16.jpg','BDC22(9th Nov)/17.jpg','BDC22(9th Nov)/18.jpg','BDC22(9th Nov)/19.jpg','BDC22(9th Nov)/20.jpg','BDC22(9th Nov)/21.jpg','BDC22(9th Nov)/22.jpg'], description: 'Organized a Blood Donation Camp at VVHS Ground(Kazi Barir Math).' },
        { category: 'Blood Donation Camp', year: '2024', title: 'Blood Donation Camp 2024', date: '28th July, 2024', images: ['BDC24(28th Jul)/1.jpg','BDC24(28th Jul)/2.jpg','BDC24(28th Jul)/3.jpg','BDC24(28th Jul)/4.jpg','BDC24(28th Jul)/5.jpg','BDC24(28th Jul)/6.jpg','BDC24(28th Jul)/7.jpg','BDC24(28th Jul)/8.jpg','BDC24(28th Jul)/9.jpg','BDC24(28th Jul)/10.jpg','BDC24(28th Jul)/11.jpg','BDC24(28th Jul)/12.jpg','BDC24(28th Jul)/13.jpg','BDC24(28th Jul)/14.jpg','BDC24(28th Jul)/15.jpg','BDC24(28th Jul)/16.jpg','BDC24(28th Jul)/17.jpg','BDC24(28th Jul)/18.jpg','BDC24(28th Jul)/19.jpg','BDC24(28th Jul)/20.jpg','BDC24(28th Jul)/21.jpg','BDC24(28th Jul)/22.jpg','BDC24(28th Jul)/23.jpg','BDC24(28th Jul)/24.jpg','BDC24(28th Jul)/25.jpg','BDC24(28th Jul)/26.jpg'], description: 'Organized a Blood Donation Camp at Vivekanandanagar Uttar Para, Santipur.' },
        { category: 'Cloth Distribution Camp', year: '2022', title: 'Winter Cloth Drive', date: '18th January, 2022', images: ['ClothsD(18th Jan)/1.jpg','ClothsD(18th Jan)/2.jpg','ClothsD(18th Jan)/3.jpg','ClothsD(18th Jan)/4.jpg','ClothsD(18th Jan)/5.jpg','ClothsD(18th Jan)/6.jpg','ClothsD(18th Jan)/7.jpg','ClothsD(18th Jan)/8.jpg'], description: 'Distributed warm clothes and blankets to those in need.' },
        { category: 'Help Meritorious Students', year: '2023', title: 'Help Meritorious Students', date: '2nd July, 2023', images: ['HMS(2nd Jul)/1.jpg','HMS(2nd Jul)/3.jpg','HMS(2nd Jul)/2.jpg'], description: 'Provide study metarial to a meritorious student at Promodnagar.' }
    ];

    const view1Categories = document.getElementById('view-1-categories');
    const view2SubEvents = document.getElementById('view-2-subevents');
    const view3Details = document.getElementById('view-3-details');
    const categoryFolders = document.querySelectorAll('.category-folder');
    const subeventTrack = document.getElementById('subevent-track');
    const singleEventContainer = document.getElementById('single-event-container');
    const yearFilter = document.getElementById('year-filter');
    const currentCategoryTitle = document.getElementById('current-category-title');
    let activeCategory = '';

    function setupScrollButtons(leftBtnId, rightBtnId, trackId) {
        const leftBtn = document.getElementById(leftBtnId);
        const rightBtn = document.getElementById(rightBtnId);
        const track = document.getElementById(trackId);
        if (!track) return;
        const getStep = () => Math.max(240, Math.round(track.clientWidth * 0.75));
        if (leftBtn) leftBtn.addEventListener('click', () => track.scrollBy({ left: -getStep(), behavior: 'smooth' }));
        if (rightBtn) rightBtn.addEventListener('click', () => track.scrollBy({ left: getStep(), behavior: 'smooth' }));
    }

    setupScrollButtons('cat-left', 'cat-right', 'category-track');
    setupScrollButtons('sub-left', 'sub-right', 'subevent-track');
    setupScrollButtons('team-dir-left', 'team-dir-right', 'public-team-container');

    // Team Complete Modal
    const openTeamModalBtn = document.getElementById('open-team-modal-btn');
    const closeTeamModalBtn = document.getElementById('close-team-modal-btn');
    const teamModal = document.getElementById('see-all-team-modal');
    const modalTeamContainer = document.getElementById('modal-team-directory-container');
    const publicTeamContainer = document.getElementById('public-team-container');

    if (openTeamModalBtn && teamModal) {
        openTeamModalBtn.addEventListener('click', () => {
            teamModal.classList.remove('hidden');
            if (modalTeamContainer && publicTeamContainer) {
                if (modalTeamContainer.innerHTML.trim() === '' || modalTeamContainer.innerHTML.includes('fa-spinner')) {
                    modalTeamContainer.innerHTML = publicTeamContainer.innerHTML;
                }
            }
        });
    }
    if (closeTeamModalBtn && teamModal) {
        closeTeamModalBtn.addEventListener('click', () => teamModal.classList.add('hidden'));
    }

    ['see-all-team-modal', 'see-all-members-modal', 'member-detail-overlay'].forEach((modalId) => {
        const el = document.getElementById(modalId);
        if (el) {
            el.addEventListener('click', (e) => {
                if (e.target === el) el.classList.add('hidden');
            });
        }
    });

    function renderSubEvents(category, selectedYear) {
        if (!subeventTrack) return;
        subeventTrack.innerHTML = '';
        const filtered = eventsDatabase.filter(
            (ev) => ev.category === category && (selectedYear === 'all' || ev.year === selectedYear)
        );
        if (filtered.length === 0) {
            subeventTrack.innerHTML = '<p class="text-muted" style="padding:20px;"><i class="fa-solid fa-magnifying-glass"></i> No events found for this selection.</p>';
            return;
        }
        filtered.forEach((ev) => {
            const folder = document.createElement('div');
            folder.className = 'subevent-folder glass-card';
            folder.innerHTML = `<div class="folder-icon"><i class="fa-solid fa-folder-open"></i></div><h3>${ev.title}</h3><p>${ev.date}</p>`;
            folder.addEventListener('click', () => {
                renderSingleEvent(ev);
                view2SubEvents.classList.add('hidden');
                view3Details.classList.remove('hidden');
            });
            subeventTrack.appendChild(folder);
        });
    }

    function renderSingleEvent(event) {
        if (!singleEventContainer) return;
        singleEventContainer.innerHTML = '';
        let currentIdx = 0;
        const card = document.createElement('div');
        card.className = 'single-event-card';
        card.innerHTML = `
            <div class="slideshow-container">
                <button type="button" class="slide-btn prev-btn" aria-label="Previous photo"><i class="fa-solid fa-chevron-left"></i></button>
                <img src="${event.images[0]}" alt="${event.title}" class="event-img" onerror="this.src='https://via.placeholder.com/800x450?text=Image+Not+Found'">
                <button type="button" class="slide-btn next-btn" aria-label="Next photo"><i class="fa-solid fa-chevron-right"></i></button>
            </div>
            <div class="event-info">
                <div class="ann-meta"><span class="ann-category">${event.date}</span></div>
                <h2 style="color: var(--navy); font-weight:800; margin: 10px 0;">${event.title}</h2>
                <p class="text-muted" style="font-size:1.05rem; line-height:1.7;">${event.description}</p>
            </div>
        `;
        const imgEl = card.querySelector('.event-img');
        const slideshow = card.querySelector('.slideshow-container');
        const prevBtn = card.querySelector('.prev-btn');
        const nextBtn = card.querySelector('.next-btn');

        const showNext = () => {
            currentIdx = (currentIdx + 1) % event.images.length;
            imgEl.src = event.images[currentIdx];
        };
        const showPrev = () => {
            currentIdx = (currentIdx - 1 + event.images.length) % event.images.length;
            imgEl.src = event.images[currentIdx];
        };

        if (event.images.length <= 1) {
            prevBtn.style.display = 'none';
            nextBtn.style.display = 'none';
        } else {
            nextBtn.addEventListener('click', showNext);
            prevBtn.addEventListener('click', showPrev);
            let touchStartX = 0;
            slideshow.addEventListener('touchstart', (e) => { touchStartX = e.changedTouches[0].screenX; }, { passive: true });
            slideshow.addEventListener('touchend', (e) => {
                const dx = e.changedTouches[0].screenX - touchStartX;
                if (Math.abs(dx) > 40) { if (dx < 0) showNext(); else showPrev(); }
            }, { passive: true });
        }
        singleEventContainer.appendChild(card);
    }

    function populateYearFilter(category) {
        if (!yearFilter) return;
        const uniqueYears = [...new Set(eventsDatabase.filter((e) => e.category === category).map((e) => e.year))].sort().reverse();
        yearFilter.innerHTML = '<option value="all">All Years</option>';
        uniqueYears.forEach((y) => { yearFilter.innerHTML += `<option value="${y}">${y}</option>`; });
    }

    categoryFolders.forEach((folder) => {
        folder.addEventListener('click', () => {
            activeCategory = folder.getAttribute('data-category');
            if (currentCategoryTitle) currentCategoryTitle.innerText = activeCategory;
            populateYearFilter(activeCategory);
            renderSubEvents(activeCategory, 'all');
            view1Categories?.classList.add('hidden');
            view2SubEvents?.classList.remove('hidden');
        });
    });

    yearFilter?.addEventListener('change', (e) => renderSubEvents(activeCategory, e.target.value));
    document.getElementById('back-to-categories')?.addEventListener('click', () => {
        view2SubEvents?.classList.add('hidden');
        view1Categories?.classList.remove('hidden');
    });
    document.getElementById('back-to-subevents')?.addEventListener('click', () => {
        view3Details?.classList.add('hidden');
        view2SubEvents?.classList.remove('hidden');
    });

    // ----------------------------------------------------------------------
    // 5. UNIVERSAL NAVIGATION MENU (MOBILE, TABLET & DESKTOP)
    // ----------------------------------------------------------------------
    const MOBILE_NAV_BREAKPOINT = 1119;
    const mobileBtn = document.getElementById('mobile-btn');
    const navLinks = document.getElementById('nav-links');
    const mobileDropdownToggle = document.getElementById('mobile-dropdown-toggle');
    const dropdownContent = document.querySelector('.dropdown-content');

    function isTapDropdownMode() {
        return window.innerWidth <= MOBILE_NAV_BREAKPOINT || window.matchMedia('(hover: none)').matches;
    }

    function closeDropdownMenu() {
        if (!dropdownContent) return;
        dropdownContent.classList.remove('mobile-show');
        const icon = document.querySelector('#mobile-dropdown-toggle i');
        if (icon) icon.classList.replace('fa-chevron-up', 'fa-chevron-down');
    }

    function closeMobileNav() {
        if (navLinks && navLinks.classList.contains('active')) {
            navLinks.classList.remove('active');
            if (mobileBtn) mobileBtn.innerHTML = '<i class="fa-solid fa-bars"></i>';
        }
        closeDropdownMenu();
    }

    if (mobileBtn && navLinks) {
        mobileBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            navLinks.classList.toggle('active');
            mobileBtn.innerHTML = navLinks.classList.contains('active')
                ? '<i class="fa-solid fa-xmark"></i>'
                : '<i class="fa-solid fa-bars"></i>';
            if (!navLinks.classList.contains('active')) closeDropdownMenu();
        });

        document.addEventListener('click', (e) => {
            if (navLinks.classList.contains('active')) {
                const insideNav = navLinks.contains(e.target);
                const onBtn = mobileBtn.contains(e.target);
                const clickedLink = e.target.closest('a');
                const isDropBtn = clickedLink && clickedLink.id === 'mobile-dropdown-toggle';
                if ((!insideNav && !onBtn) || (clickedLink && !isDropBtn)) {
                    closeMobileNav();
                }
            }
        });
    }

    if (mobileDropdownToggle && dropdownContent) {
        const icon = mobileDropdownToggle.querySelector('i');
        mobileDropdownToggle.addEventListener('click', (e) => {
            if (isTapDropdownMode()) {
                e.preventDefault();
                e.stopPropagation();
                const isOpen = dropdownContent.classList.toggle('mobile-show');
                if (icon) {
                    if (isOpen) icon.classList.replace('fa-chevron-down', 'fa-chevron-up');
                    else icon.classList.replace('fa-chevron-up', 'fa-chevron-down');
                }
            }
        });

        document.addEventListener('click', (e) => {
            if (isTapDropdownMode() && dropdownContent.classList.contains('mobile-show')) {
                if (!mobileDropdownToggle.contains(e.target) && !dropdownContent.contains(e.target)) {
                    closeDropdownMenu();
                }
            }
        });
    }

    window.addEventListener('resize', () => {
        if (window.innerWidth > MOBILE_NAV_BREAKPOINT) closeMobileNav();
    });

    // ----------------------------------------------------------------------
    // 6. CONTACT FORM (SECURE PYTHON PROXY + ANIMATED "YOUR MESSAGE SENT!")
    // ----------------------------------------------------------------------
    const contactForm = document.getElementById('contact-form');
    const submitBtn = document.getElementById('submit-btn');
    const contactErrorBanner = document.getElementById('contact-form-error');
    const contactSuccessModal = document.getElementById('contact-success-modal');
    const contactSuccessText = document.getElementById('contact-success-text');
    const closeContactSuccessBtn = document.getElementById('close-contact-success-btn');

    function showContactError(msg) {
        if (!contactErrorBanner) return;
        contactErrorBanner.innerHTML = `<i class="fa-solid fa-circle-exclamation"></i> ${msg}`;
        contactErrorBanner.classList.remove('hidden');
    }
    function hideContactError() {
        contactErrorBanner?.classList.add('hidden');
    }

    function openContactSuccessModal(senderName) {
        if (!contactSuccessModal) return;
        if (contactSuccessText) {
            const clean = (senderName || '').trim();
            if (clean) {
                const span = document.createElement('span');
                span.textContent = clean;
                contactSuccessText.innerHTML = `Thank you, <strong>${span.innerHTML}</strong>! Your message has been delivered to <strong>New Horizons Foundation</strong>. Our team will get back to you shortly.`;
            } else {
                contactSuccessText.innerHTML = `Thank you for reaching out to <strong>New Horizons Foundation</strong>. Our team will get back to you shortly.`;
            }
        }
        contactSuccessModal.classList.remove('hidden');
        void contactSuccessModal.offsetWidth;
        contactSuccessModal.classList.add('active');
    }

    function closeContactSuccessModal() {
        if (!contactSuccessModal || contactSuccessModal.classList.contains('hidden')) return;
        contactSuccessModal.classList.remove('active');
        setTimeout(() => contactSuccessModal.classList.add('hidden'), 280);
    }

    closeContactSuccessBtn?.addEventListener('click', closeContactSuccessModal);
    contactSuccessModal?.addEventListener('click', (e) => {
        if (e.target === contactSuccessModal) closeContactSuccessModal();
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            ['see-all-team-modal', 'see-all-members-modal', 'member-detail-overlay'].forEach((id) => {
                document.getElementById(id)?.classList.add('hidden');
            });
            closeContactSuccessModal();
        }
    });

    if (contactForm) {
        contactForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            hideContactError();

            const nameVal = document.getElementById('name')?.value.trim() || '';
            const mobileVal = document.getElementById('mobile')?.value.replace(/\D+/g, '') || '';
            const emailVal = document.getElementById('email')?.value.trim() || '';
            const messageVal = document.getElementById('message')?.value.trim() || '';

            if (mobileVal.length < 10) {
                showContactError('Please enter a valid 10-digit mobile number.');
                return;
            }

            const origHtml = submitBtn.innerHTML;
            submitBtn.disabled = true;
            submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Sending...';

            try {
                const resp = await fetch('/api/public/contact', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        name: nameVal,
                        mobile: mobileVal,
                        email: emailVal,
                        message: messageVal
                    })
                });
                const data = await resp.json().catch(() => ({}));
                if (resp.ok) {
                    contactForm.reset();
                    openContactSuccessModal(nameVal);
                } else {
                    showContactError(data.detail || 'Could not send message. Please try again.');
                }
            } catch (err) {
                showContactError('Network error. Please check your connection and try again.');
            } finally {
                submitBtn.disabled = false;
                submitBtn.innerHTML = origHtml;
            }
        });
    }

    // ----------------------------------------------------------------------
    // 7. ROUTING: HOME, INNER PAGES, DEDICATED /VERIFY & POPUP RE-TRIGGER
    // ----------------------------------------------------------------------
    const homeView = document.getElementById('home-view');
    const aboutPagesView = document.getElementById('about-pages-view');
    const aboutSubpages = document.querySelectorAll('.about-subpage');
    const aboutLinks = document.querySelectorAll('.about-link');
    const homeNavLinks = document.querySelectorAll('.nav-home');
    const backToHomeBtn = document.getElementById('back-to-home-btn');
    const viewAllAnnouncementsBtn = document.getElementById('view-all-announcements-btn');

    function showHomeView(triggerPopup = false) {
        aboutPagesView?.classList.add('hidden');
        homeView?.classList.remove('hidden');
        closeMobileNav();

        // Clean URL back to / if leaving /verify
        if (window.location.pathname.startsWith('/verify') || window.location.search.includes('id=')) {
            try {
                window.history.replaceState({}, '', '/');
            } catch (e) {}
        }

        if (triggerPopup) {
            window.dispatchEvent(new CustomEvent('nhf:show-popup'));
        }
    }

    function openInnerPage(targetId, instantTop = false) {
        const targetEl = document.getElementById(targetId);
        if (!targetEl) return;

        homeView?.classList.add('hidden');
        aboutPagesView?.classList.remove('hidden');
        aboutSubpages.forEach((p) => p.classList.add('hidden'));
        targetEl.classList.remove('hidden');
        closeMobileNav();

        window.scrollTo({ top: 0, behavior: instantTop ? 'instant' : 'smooth' });
    }

    window.NHFPublicNav = { openInnerPage, showHomeView };

    // Home, Brand Name, Header Logo & Footer Logo trigger Popup Banner every click (Requirement #23)
    homeNavLinks.forEach((link) => {
        if (link.id === 'mobile-dropdown-toggle') return;
        link.addEventListener('click', (e) => {
            const targetHref = link.getAttribute('href');
            const isPopupTrigger = link.classList.contains('home-popup-trigger');

            if (view1Categories && view2SubEvents && view3Details) {
                view1Categories.classList.remove('hidden');
                view2SubEvents.classList.add('hidden');
                view3Details.classList.add('hidden');
            }

            if (targetHref && targetHref.startsWith('#')) {
                e.preventDefault();
                showHomeView(isPopupTrigger);

                if (targetHref === '#home') {
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                } else {
                    const sec = document.querySelector(targetHref);
                    if (sec) {
                        setTimeout(() => sec.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
                    }
                }
            } else {
                showHomeView(isPopupTrigger);
            }
        });
    });

    backToHomeBtn?.addEventListener('click', () => {
        showHomeView(true);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    aboutLinks.forEach((link) => {
        link.addEventListener('click', (e) => {
            e.preventDefault();
            const targetId = link.getAttribute('data-target');
            if (targetId) openInnerPage(targetId, targetId === 'page-verify');
        });
    });

    viewAllAnnouncementsBtn?.addEventListener('click', () => openInnerPage('page-announcements'));
});