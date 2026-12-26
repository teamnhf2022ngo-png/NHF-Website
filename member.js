/* ==========================================================================
   NEW HORIZONS FOUNDATION (NHF) — V2.0 PUBLIC MEMBER & VERIFICATION MODULE
   Location: member.js
   Handles:
     • Dedicated Zero-Scroll Verification Page (/verify?id=...) + Reset
     • Member Directory with In-Page View Details Modal + Close Button
     • Advanced KYC Application (Compulsory Address, Digits-Only Tel,
       12-Digit Aadhaar Validation, Dual Cropper, <=10KB Image & PDF Resizer)
     • Branded Graphical Acknowledgement Slip PDF & Full Application PDF
   ========================================================================== */

document.addEventListener('DOMContentLoaded', () => {
    // Configure PDF.js worker for client-side PDF auto-compression
    if (typeof pdfjsLib !== 'undefined') {
        pdfjsLib.GlobalWorkerOptions.workerSrc =
            'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    }

    const MAX_FILE_BYTES = 10 * 1024; // 10 KB strict compression target
    const NHF_LOGO_PATH = 'images/New Logo.png';
    const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

    function encodeAvatarSvg(svg) {
        return 'data:image/svg+xml,' + encodeURIComponent(svg).replace(/'/g, '%27');
    }

    const GENDER_AVATARS = {
        male: encodeAvatarSvg(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
            '<rect width="64" height="64" rx="32" fill="#E6F6FA"/>' +
            '<path d="M12 64c2-13 10-19 20-19s18 6 20 19z" fill="#0B2C59"/>' +
            '<path d="M27 45l5 8 5-8z" fill="#FFFFFF"/>' +
            '<path d="M30.5 47h3l1 10-2.5 3-2.5-3z" fill="#0089A7"/>' +
            '<circle cx="32" cy="27" r="11" fill="#1E3A5F"/>' +
            '<path d="M21 25c0-8 5-13 11-13s11 4 11 11c-3-3-7-4-12-4-4 0-7 2-10 6z" fill="#071A36"/>' +
            '</svg>'
        ),
        female: encodeAvatarSvg(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
            '<rect width="64" height="64" rx="32" fill="#FEF6E6"/>' +
            '<path d="M18 39c0-17 4-27 14-27s14 10 14 27c0 4-1 7-3 9H21c-2-2-3-5-3-9z" fill="#071A36"/>' +
            '<path d="M12 64c2-12 9-18 20-18s18 6 20 18z" fill="#0089A7"/>' +
            '<path d="M24 46c3 4 13 4 16 0" fill="none" stroke="#E59819" stroke-width="2.5" stroke-linecap="round"/>' +
            '<circle cx="32" cy="27" r="10.5" fill="#1E3A5F"/>' +
            '<path d="M21.5 25c1-7 6-11 10.5-11 5.5 0 9.5 4 10.5 11-3.5-2.5-6.5-4.5-10.5-6-3.5 2-7 4-10.5 6z" fill="#071A36"/>' +
            '</svg>'
        ),
        neutral: encodeAvatarSvg(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
            '<rect width="64" height="64" rx="32" fill="#EDF3F8"/>' +
            '<circle cx="32" cy="24" r="11" fill="#0B2C59"/>' +
            '<path d="M12 64c2-13 10-20 20-20s18 7 20 20z" fill="#0089A7"/>' +
            '</svg>'
        )
    };

    function getDefaultAvatar(gender) {
        const g = String(gender || '').trim().toLowerCase();
        if (g === 'male' || g === 'm') return GENDER_AVATARS.male;
        if (g === 'female' || g === 'f') return GENDER_AVATARS.female;
        return GENDER_AVATARS.neutral;
    }

    // ----------------------------------------------------------------------
    // SHARED HELPERS
    // ----------------------------------------------------------------------
    function escapeHtml(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatKB(bytes) {
        return (bytes / 1024).toFixed(2) + ' KB';
    }

    function pad2(n) {
        return n < 10 ? '0' + n : '' + n;
    }

    function formatDDMMYYYY(dateInput) {
        if (!dateInput) return '—';
        const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
        if (isNaN(d.getTime())) return '—';
        return `${pad2(d.getDate())}-${pad2(d.getMonth() + 1)}-${d.getFullYear()}`;
    }

    function formatISO(date) {
        return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
    }

    async function getSafeBase64Url(imgUrl) {
        if (!imgUrl || imgUrl.startsWith('data:')) return imgUrl;
        try {
            const res = await fetch(imgUrl, { cache: 'force-cache' });
            const blob = await res.blob();
            return await new Promise((resolve) => {
                const reader = new FileReader();
                reader.onloadend = () => resolve(reader.result);
                reader.readAsDataURL(blob);
            });
        } catch (err) {
            return imgUrl;
        }
    }

    async function convertImagesToBase64(element) {
        const images = element.querySelectorAll('img');
        await Promise.all(
            Array.from(images).map(async (img) => {
                if (img.src && !img.src.startsWith('data:')) {
                    const orig = img.src;
                    const b64 = await getSafeBase64Url(orig);
                    if (b64 !== orig) {
                        img.src = b64;
                        img.removeAttribute('crossorigin');
                    }
                }
            })
        );
        await new Promise((r) => setTimeout(r, 60));
    }

    // ----------------------------------------------------------------------
    // 1. <=10KB AUTO-COMPRESSOR FOR IMAGES & PDFs
    // ----------------------------------------------------------------------
    function canvasToBlob(canvas, quality) {
        return new Promise((resolve) => {
            canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality);
        });
    }

    async function compressCanvasTo10KB(sourceCanvas, maxBytes = MAX_FILE_BYTES, maxInitialDim = 480) {
        const srcW = sourceCanvas.width || 300;
        const srcH = sourceCanvas.height || 300;
        const initRatio = Math.min(1, maxInitialDim / Math.max(srcW, srcH));

        let width = Math.max(60, Math.round(srcW * initRatio));
        let height = Math.max(60, Math.round(srcH * initRatio));

        const workCanvas = document.createElement('canvas');
        const ctx = workCanvas.getContext('2d');
        let bestBlob = null;

        for (let scaleStep = 0; scaleStep < 14; scaleStep++) {
            workCanvas.width = width;
            workCanvas.height = height;
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, width, height);
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(sourceCanvas, 0, 0, width, height);

            let low = 0.08;
            let high = 0.88;
            let passBlob = null;

            for (let qIter = 0; qIter < 6; qIter++) {
                const mid = (low + high) / 2;
                const blob = await canvasToBlob(workCanvas, mid);
                if (!blob) break;
                if (!bestBlob || blob.size < bestBlob.size) bestBlob = blob;
                if (blob.size <= maxBytes) {
                    passBlob = blob;
                    low = mid;
                } else {
                    high = mid;
                }
            }

            if (passBlob && passBlob.size <= maxBytes) return passBlob;

            width = Math.max(48, Math.round(width * 0.8));
            height = Math.max(48, Math.round(height * 0.8));
        }

        workCanvas.width = Math.min(width, 96);
        workCanvas.height = Math.min(height, 96);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, workCanvas.width, workCanvas.height);
        ctx.drawImage(sourceCanvas, 0, 0, workCanvas.width, workCanvas.height);
        const tinyBlob = await canvasToBlob(workCanvas, 0.25);
        return tinyBlob && tinyBlob.size < (bestBlob ? bestBlob.size : Infinity) ? tinyBlob : bestBlob;
    }

    async function compressPdfTo10KB(pdfFile, maxBytes = MAX_FILE_BYTES) {
        if (pdfFile.size <= maxBytes) return pdfFile;
        if (typeof pdfjsLib === 'undefined' || !window.jspdf) {
            throw new Error('PDF compression libraries are still loading. Please try again.');
        }

        const arrayBuffer = await pdfFile.arrayBuffer();
        const pdfDoc = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
        const pageCount = Math.min(pdfDoc.numPages, 3);

        const pageCanvases = [];
        for (let p = 1; p <= pageCount; p++) {
            const page = await pdfDoc.getPage(p);
            const vp = page.getViewport({ scale: 1.0 });
            const c = document.createElement('canvas');
            c.width = vp.width;
            c.height = vp.height;
            const cCtx = c.getContext('2d');
            cCtx.fillStyle = '#ffffff';
            cCtx.fillRect(0, 0, c.width, c.height);
            await page.render({ canvasContext: cCtx, viewport: vp }).promise;
            pageCanvases.push(c);
        }

        const masterW = Math.max(...pageCanvases.map((c) => c.width));
        const masterH = pageCanvases.reduce((sum, c) => sum + c.height, 0);
        const masterCanvas = document.createElement('canvas');
        masterCanvas.width = masterW;
        masterCanvas.height = masterH;
        const mCtx = masterCanvas.getContext('2d');
        mCtx.fillStyle = '#ffffff';
        mCtx.fillRect(0, 0, masterW, masterH);

        let yOffset = 0;
        pageCanvases.forEach((c) => {
            mCtx.drawImage(c, Math.round((masterW - c.width) / 2), yOffset);
            yOffset += c.height;
        });

        const { jsPDF } = window.jspdf;
        const workCanvas = document.createElement('canvas');
        const wCtx = workCanvas.getContext('2d');

        let targetMaxDim = 420;
        const qualities = [0.55, 0.42, 0.30, 0.22, 0.15, 0.10];
        let smallestPdfBlob = null;

        for (let step = 0; step < 10; step++) {
            const ratio = Math.min(1, targetMaxDim / Math.max(masterW, masterH));
            const w = Math.max(70, Math.round(masterW * ratio));
            const h = Math.max(70, Math.round(masterH * ratio));

            workCanvas.width = w;
            workCanvas.height = h;
            wCtx.fillStyle = '#ffffff';
            wCtx.fillRect(0, 0, w, h);
            wCtx.drawImage(masterCanvas, 0, 0, w, h);

            for (const q of qualities) {
                const imgData = workCanvas.toDataURL('image/jpeg', q);
                const outPdf = new jsPDF({
                    orientation: w > h ? 'landscape' : 'portrait',
                    unit: 'px',
                    format: [w, h],
                    compress: true
                });
                outPdf.addImage(imgData, 'JPEG', 0, 0, w, h, undefined, 'FAST');
                const pdfBlob = outPdf.output('blob');

                if (!smallestPdfBlob || pdfBlob.size < smallestPdfBlob.size) smallestPdfBlob = pdfBlob;
                if (pdfBlob.size <= maxBytes) {
                    return new File([pdfBlob], pdfFile.name.replace(/\.pdf$/i, '') + '_compressed.pdf', {
                        type: 'application/pdf'
                    });
                }
            }
            targetMaxDim = Math.max(85, Math.round(targetMaxDim * 0.78));
        }

        return new File([smallestPdfBlob], pdfFile.name.replace(/\.pdf$/i, '') + '_compressed.pdf', {
            type: 'application/pdf'
        });
    }

    // ----------------------------------------------------------------------
    // 2. MNC-GRADE MODERN DATE OF BIRTH CALENDAR (DAY / MONTH / YEAR DRILL-DOWN)
    // ----------------------------------------------------------------------
    function attachDatePicker(input) {
        input.readOnly = true;
        input.classList.add('dd-mm-yyyy-input');
        input.placeholder = 'DD-MM-YYYY';

        const MONTHS_FULL = [
            'January', 'February', 'March', 'April', 'May', 'June',
            'July', 'August', 'September', 'October', 'November', 'December'
        ];
        const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

        const now = new Date();
        const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const MAX_YEAR = todayMidnight.getFullYear();
        const MIN_YEAR = MAX_YEAR - 105;

        let popup = null;
        let backdrop = null;
        let viewMode = 'days'; // 'days' | 'months' | 'years'
        let viewYear = MAX_YEAR - 20;
        let viewMonth = todayMidnight.getMonth();
        let decadeStart = Math.floor(viewYear / 12) * 12;

        function parseIsoLocal(iso) {
            if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
            const [y, m, d] = iso.split('-').map(Number);
            const dt = new Date(y, m - 1, d);
            return isNaN(dt.getTime()) ? null : dt;
        }

        function calcAge(dob) {
            let age = todayMidnight.getFullYear() - dob.getFullYear();
            const mDiff = todayMidnight.getMonth() - dob.getMonth();
            if (mDiff < 0 || (mDiff === 0 && todayMidnight.getDate() < dob.getDate())) age--;
            return Math.max(0, age);
        }

        function formatHumanDate(dob) {
            return `${pad2(dob.getDate())} ${MONTHS_SHORT[dob.getMonth()]} ${dob.getFullYear()}`;
        }

        function positionPopup() {
            if (!popup) return;
            const isMobile = window.innerWidth <= 600;
            popup.classList.toggle('mobile-sheet', isMobile);

            if (isMobile) {
                if (!backdrop) {
                    backdrop = document.createElement('div');
                    backdrop.className = 'mnc-dp-backdrop';
                    backdrop.addEventListener('click', closePopup);
                    document.body.appendChild(backdrop);
                }
                popup.style.top = '';
                popup.style.left = '';
                return;
            }

            if (backdrop) {
                backdrop.remove();
                backdrop = null;
            }

            const rect = input.getBoundingClientRect();
            const popupW = popup.offsetWidth || 336;
            const popupH = popup.offsetHeight || 395;
            const margin = 12;

            let left = window.scrollX + rect.left;
            const maxLeft = window.scrollX + document.documentElement.clientWidth - popupW - margin;
            left = Math.max(window.scrollX + margin, Math.min(left, maxLeft));

            let top = window.scrollY + rect.bottom + 8;
            if (rect.bottom + popupH + margin > window.innerHeight && rect.top - popupH - margin > 0) {
                top = window.scrollY + rect.top - popupH - 8;
            }

            popup.style.position = 'absolute';
            popup.style.top = `${top}px`;
            popup.style.left = `${left}px`;
        }

        function closePopup() {
            if (popup) {
                popup.remove();
                popup = null;
            }
            if (backdrop) {
                backdrop.remove();
                backdrop = null;
            }
            document.removeEventListener('click', outsideClickHandler, true);
            document.removeEventListener('keydown', escHandler);
            window.removeEventListener('resize', positionPopup);
        }

        function outsideClickHandler(e) {
            if (popup && !popup.contains(e.target) && e.target !== input) closePopup();
        }

        function escHandler(e) {
            if (e.key === 'Escape') closePopup();
        }

        function selectDate(chosen) {
            if (chosen > todayMidnight) return;
            input.value = formatDDMMYYYY(chosen);
            input.dataset.isoDate = formatISO(chosen);
            input.dispatchEvent(new Event('change'));
            closePopup();
        }

        function renderCalendar() {
            if (!popup) return;
            const selected = parseIsoLocal(input.dataset.isoDate);
            const heroDateText = selected ? formatHumanDate(selected) : 'Select Date of Birth';
            const ageBadgeHtml = selected
                ? `<span class="mnc-dp-age-pill"><i class="fa-solid fa-cake-candles"></i> ${calcAge(selected)} yrs</span>`
                : `<span class="mnc-dp-age-pill" style="background:rgba(255,122,0,0.16); border-color:rgba(255,122,0,0.4); color:#FFA94D;">Tap Year</span>`;

            let prevDisabled = false;
            let nextDisabled = false;
            if (viewMode === 'days') {
                prevDisabled = viewYear <= MIN_YEAR && viewMonth === 0;
                nextDisabled = viewYear >= MAX_YEAR && viewMonth >= todayMidnight.getMonth();
            } else if (viewMode === 'months') {
                prevDisabled = viewYear <= MIN_YEAR;
                nextDisabled = viewYear >= MAX_YEAR;
            } else {
                prevDisabled = decadeStart <= MIN_YEAR;
                nextDisabled = decadeStart + 11 >= MAX_YEAR;
            }

            let bodyHtml = '';

            if (viewMode === 'days') {
                const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
                const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
                const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate();
                const cells = [];

                // Leading days from previous month
                for (let i = firstWeekday - 1; i >= 0; i--) {
                    const d = new Date(viewYear, viewMonth - 1, prevMonthDays - i);
                    const disabled = d > todayMidnight || d.getFullYear() < MIN_YEAR;
                    cells.push(`<button type="button" class="mnc-dp-day outside" data-iso="${formatISO(d)}" ${disabled ? 'disabled' : ''}>${d.getDate()}</button>`);
                }

                // Current month days
                for (let day = 1; day <= daysInMonth; day++) {
                    const d = new Date(viewYear, viewMonth, day);
                    const iso = formatISO(d);
                    const isSel = selected && formatISO(selected) === iso;
                    const isToday = formatISO(todayMidnight) === iso;
                    const disabled = d > todayMidnight;
                    const cls = ['mnc-dp-day', isSel ? 'selected' : '', isToday ? 'today' : ''].filter(Boolean).join(' ');
                    cells.push(`<button type="button" class="${cls}" data-iso="${iso}" ${disabled ? 'disabled' : ''}>${day}</button>`);
                }

                // Trailing days to keep a balanced 6-row or 5-row grid
                const remainder = cells.length % 7;
                if (remainder !== 0) {
                    const needed = 7 - remainder;
                    for (let nextDay = 1; nextDay <= needed; nextDay++) {
                        const d = new Date(viewYear, viewMonth + 1, nextDay);
                        const disabled = d > todayMidnight;
                        cells.push(`<button type="button" class="mnc-dp-day outside" data-iso="${formatISO(d)}" ${disabled ? 'disabled' : ''}>${nextDay}</button>`);
                    }
                }

                bodyHtml = `
                    <div class="mnc-dp-weekdays">
                        <span>Su</span><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span>
                    </div>
                    <div class="mnc-dp-days-grid">${cells.join('')}</div>`;
            } else if (viewMode === 'months') {
                const tiles = MONTHS_SHORT.map((mName, mIdx) => {
                    const isFuture = viewYear === MAX_YEAR && mIdx > todayMidnight.getMonth();
                    const isActive = selected
                        ? selected.getFullYear() === viewYear && selected.getMonth() === mIdx
                        : viewMonth === mIdx;
                    return `<button type="button" class="mnc-dp-tile ${isActive ? 'active' : ''}" data-month="${mIdx}" ${isFuture ? 'disabled' : ''}>${mName}</button>`;
                }).join('');
                bodyHtml = `<div class="mnc-dp-months-grid">${tiles}</div>`;
            } else {
                const endY = Math.min(MAX_YEAR, decadeStart + 11);
                const startY = Math.max(MIN_YEAR, endY - 11);
                decadeStart = startY;
                const tiles = [];
                for (let y = startY; y <= endY; y++) {
                    const isActive = (selected && selected.getFullYear() === y) || (!selected && viewYear === y);
                    tiles.push(`<button type="button" class="mnc-dp-tile ${isActive ? 'active' : ''}" data-year="${y}">${y}</button>`);
                }
                bodyHtml = `
                    <input type="tel" class="mnc-dp-year-jump" id="mnc-dp-year-jump" maxlength="4" inputmode="numeric" placeholder="Type birth year (e.g. 2002) &amp; press Enter">
                    <div class="mnc-dp-years-grid">${tiles.join('')}</div>`;
            }

            popup.innerHTML = `
                <div class="mnc-dp-hero">
                    <div>
                        <div class="mnc-dp-hero-label">Date of Birth</div>
                        <div class="mnc-dp-hero-date">${heroDateText}</div>
                    </div>
                    ${ageBadgeHtml}
                </div>
                <div class="mnc-dp-nav">
                    <button type="button" class="mnc-dp-nav-btn" data-dir="-1" ${prevDisabled ? 'disabled' : ''} aria-label="Previous">
                        <i class="fa-solid fa-chevron-left"></i>
                    </button>
                    <div class="mnc-dp-mode-group">
                        <button type="button" class="mnc-dp-mode-btn ${viewMode === 'months' ? 'active' : ''}" data-mode="months">
                            ${MONTHS_FULL[viewMonth]} <i class="fa-solid fa-chevron-down"></i>
                        </button>
                        <button type="button" class="mnc-dp-mode-btn ${viewMode === 'years' ? 'active' : ''}" data-mode="years">
                            ${viewMode === 'years' ? `${decadeStart}–${Math.min(MAX_YEAR, decadeStart + 11)}` : viewYear} <i class="fa-solid fa-chevron-down"></i>
                        </button>
                    </div>
                    <button type="button" class="mnc-dp-nav-btn" data-dir="1" ${nextDisabled ? 'disabled' : ''} aria-label="Next">
                        <i class="fa-solid fa-chevron-right"></i>
                    </button>
                </div>
                <div class="mnc-dp-body">${bodyHtml}</div>
                <div class="mnc-dp-footer">
                    <button type="button" class="mnc-dp-footer-btn clear-btn" data-action="clear">
                        <i class="fa-solid fa-eraser"></i> Clear
                    </button>
                    <button type="button" class="mnc-dp-footer-btn close-btn" data-action="close">
                        Done <i class="fa-solid fa-check"></i>
                    </button>
                </div>`;

            // Bind Prev / Next Navigation
            popup.querySelectorAll('.mnc-dp-nav-btn').forEach((btn) => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const dir = parseInt(btn.dataset.dir, 10);
                    if (viewMode === 'days') {
                        viewMonth += dir;
                        if (viewMonth < 0) { viewMonth = 11; viewYear--; }
                        if (viewMonth > 11) { viewMonth = 0; viewYear++; }
                    } else if (viewMode === 'months') {
                        viewYear = Math.max(MIN_YEAR, Math.min(MAX_YEAR, viewYear + dir));
                    } else {
                        decadeStart = Math.max(MIN_YEAR, Math.min(MAX_YEAR - 11, decadeStart + dir * 12));
                    }
                    renderCalendar();
                });
            });

            // Bind Month / Year Mode Toggle Pills
            popup.querySelectorAll('.mnc-dp-mode-btn').forEach((btn) => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const targetMode = btn.dataset.mode;
                    if (targetMode === 'years') {
                        decadeStart = Math.max(MIN_YEAR, Math.min(MAX_YEAR - 11, viewYear - 5));
                    }
                    viewMode = viewMode === targetMode ? 'days' : targetMode;
                    renderCalendar();
                });
            });

            // Bind Day Selection
            popup.querySelectorAll('.mnc-dp-day[data-iso]').forEach((btn) => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const chosen = parseIsoLocal(btn.dataset.iso);
                    if (chosen) selectDate(chosen);
                });
            });

            // Bind Month Tile Selection
            popup.querySelectorAll('.mnc-dp-tile[data-month]').forEach((btn) => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    viewMonth = parseInt(btn.dataset.month, 10);
                    viewMode = 'days';
                    renderCalendar();
                });
            });

            // Bind Year Tile Selection
            popup.querySelectorAll('.mnc-dp-tile[data-year]').forEach((btn) => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    viewYear = parseInt(btn.dataset.year, 10);
                    if (viewYear === MAX_YEAR && viewMonth > todayMidnight.getMonth()) {
                        viewMonth = todayMidnight.getMonth();
                    }
                    viewMode = 'months';
                    renderCalendar();
                });
            });

            // Bind Quick Birth-Year Jump Input
            const jumpInput = popup.querySelector('#mnc-dp-year-jump');
            if (jumpInput) {
                jumpInput.addEventListener('click', (e) => e.stopPropagation());
                jumpInput.addEventListener('input', () => {
                    const digits = jumpInput.value.replace(/\D+/g, '').slice(0, 4);
                    if (jumpInput.value !== digits) jumpInput.value = digits;
                    if (digits.length === 4) {
                        const y = parseInt(digits, 10);
                        if (y >= MIN_YEAR && y <= MAX_YEAR) {
                            viewYear = y;
                            decadeStart = Math.max(MIN_YEAR, Math.min(MAX_YEAR - 11, y - 5));
                            renderCalendar();
                        }
                    }
                });
                jumpInput.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        const y = parseInt(jumpInput.value, 10);
                        if (y >= MIN_YEAR && y <= MAX_YEAR) {
                            viewYear = y;
                            viewMode = 'months';
                            renderCalendar();
                        }
                    }
                });
            }

            // Footer Actions
            popup.querySelector('[data-action="clear"]')?.addEventListener('click', (e) => {
                e.stopPropagation();
                input.value = '';
                input.dataset.isoDate = '';
                input.dispatchEvent(new Event('change'));
                renderCalendar();
            });
            popup.querySelector('[data-action="close"]')?.addEventListener('click', (e) => {
                e.stopPropagation();
                closePopup();
            });

            positionPopup();
        }

        input.addEventListener('click', (e) => {
            e.stopPropagation();
            if (popup) {
                closePopup();
                return;
            }
            const existing = parseIsoLocal(input.dataset.isoDate);
            viewYear = existing ? existing.getFullYear() : MAX_YEAR - 20;
            viewMonth = existing ? existing.getMonth() : todayMidnight.getMonth();
            decadeStart = Math.max(MIN_YEAR, Math.min(MAX_YEAR - 11, viewYear - 5));
            viewMode = 'days';

            popup = document.createElement('div');
            popup.className = 'mnc-dp-popup';
            document.body.appendChild(popup);
            renderCalendar();

            window.addEventListener('resize', positionPopup);
            document.addEventListener('keydown', escHandler);
            setTimeout(() => document.addEventListener('click', outsideClickHandler, true), 0);
        });
    }

    document.querySelectorAll('input[data-datepicker]').forEach(attachDatePicker);

    // Populate Blood Group Dropdowns
    document.querySelectorAll('.blood-group-select').forEach((sel) => {
        sel.innerHTML =
            '<option value="" disabled selected>-- Select --</option>' +
            BLOOD_GROUPS.map((bg) => `<option value="${bg}">${bg}</option>`).join('');
    });

    // ----------------------------------------------------------------------
    // 3. MNC-GRADE VERIFIED MEMBER CREDENTIAL CARD BUILDER
    //    (Shared by Dedicated /verify Page & In-Page Directory View Details)
    // ----------------------------------------------------------------------
    function buildMncVerifiedCardHTML(member) {
        const effStatus = String(member.effective_status || member.status || 'active').toLowerCase();
        const statusClass = effStatus === 'active' ? 'active' : effStatus === 'expired' ? 'expired' : 'revoked';
        const statusIcon =
            effStatus === 'active'
                ? 'fa-solid fa-circle-check'
                : effStatus === 'expired'
                    ? 'fa-solid fa-clock'
                    : 'fa-solid fa-ban';

        const issueStr = member.date_of_joining ? formatDDMMYYYY(member.date_of_joining) : 'N/A';
        const expiryStr = member.date_of_expiry ? formatDDMMYYYY(member.date_of_expiry) : 'Lifetime';
        const roleLabel = member.role && String(member.role).trim() ? member.role : member.category || 'Member';

        return `
            <div class="mnc-verified-card" oncontextmenu="return false;">
                <div class="mnc-vc-topbar"></div>
                <div class="mnc-vc-header">
                    <div class="mnc-vc-brand">
                        <img src="${NHF_LOGO_PATH}" alt="NHF Logo">
                        <div>
                            <div class="mnc-vc-brand-name">New Horizons Foundation</div>
                            <div class="mnc-vc-brand-sub">Official Verified Member</div>
                        </div>
                    </div>
                    <span class="mnc-vc-status ${statusClass}">
                        <i class="${statusIcon}"></i> ${escapeHtml(effStatus.toUpperCase())}
                    </span>
                </div>

                <div class="mnc-vc-profile">
                    <img src="${escapeHtml(member.photo_url || getDefaultAvatar(member.gender))}" class="mnc-vc-photo" alt="${escapeHtml(member.full_name)}" onerror="this.src='${getDefaultAvatar(member.gender)}'">
                    <div>
                        <h3 class="mnc-vc-name">${escapeHtml(member.full_name)}</h3>
                        <span class="mnc-vc-role-pill">${escapeHtml(roleLabel)}</span>
                    </div>
                </div>

                <div class="mnc-vc-details">
                    <div class="mnc-vc-item">
                        <span>Member ID</span>
                        <strong>${escapeHtml(member.member_id)}</strong>
                    </div>
                    <div class="mnc-vc-item">
                        <span>Category</span>
                        <strong>${escapeHtml(member.category || 'Member')}</strong>
                    </div>
                    <div class="mnc-vc-item">
                        <span>Issued On</span>
                        <strong>${escapeHtml(issueStr)}</strong>
                    </div>
                    <div class="mnc-vc-item">
                        <span>Valid Until</span>
                        <strong style="color:${member.date_of_expiry ? (effStatus === 'expired' ? '#dc2626' : '#0B2C59') : '#059669'};">${escapeHtml(expiryStr)}</strong>
                    </div>
                    <div class="mnc-vc-item">
                        <span>Blood Group</span>
                        <strong style="color:#dc2626;">${escapeHtml(member.blood_group || 'N/A')}</strong>
                    </div>
                    <div class="mnc-vc-item">
                        <span>Gender</span>
                        <strong>${escapeHtml(member.gender || 'N/A')}</strong>
                    </div>
                </div>

                <div class="mnc-vc-footer">
                    <span><i class="fa-solid fa-shield-halved"></i> Verified by NHF Registry</span>
                    <span>www.nhf.org.in</span>
                </div>
            </div>
            <p class="verify-note">
                <i class="fa-solid fa-lock"></i> Official verification preview only. Printing &amp; PDF downloads are issued by NHF Administration.
            </p>`;
    }

    // ----------------------------------------------------------------------
    // 4. MEMBER DIRECTORY + IN-PAGE VIEW DETAILS MODAL (NO PAGE JUMP)
    // ----------------------------------------------------------------------
    let allCategories = [];
    let allMembers = [];

    const categoryFilterEl = document.getElementById('directory-category-filter');
    const modalCategoryFilterEl = document.getElementById('modal-directory-category-filter');
    const applicationCategoryEl = document.getElementById('app-requested-category');

    const memberTrack = document.getElementById('member-directory-container');
    const memberLeftBtn = document.getElementById('member-dir-left');
    const memberRightBtn = document.getElementById('member-dir-right');

    const openSeeAllBtn = document.getElementById('open-see-all-modal-btn');
    const closeSeeAllBtn = document.getElementById('close-see-all-btn');
    const seeAllModal = document.getElementById('see-all-members-modal');
    const modalTrack = document.getElementById('modal-member-directory-container');

    const memberDetailOverlay = document.getElementById('member-detail-overlay');
    const memberDetailBody = document.getElementById('member-detail-body');
    const closeMemberDetailBtn = document.getElementById('close-member-detail-btn');
    const closeMemberDetailFooterBtn = document.getElementById('close-member-detail-footer-btn');

    function closeMemberDetailOverlay() {
        memberDetailOverlay?.classList.add('hidden');
    }

    closeMemberDetailBtn?.addEventListener('click', closeMemberDetailOverlay);
    closeMemberDetailFooterBtn?.addEventListener('click', closeMemberDetailOverlay);

    function openInPageMemberDetails(memberId) {
        const member = allMembers.find(
            (m) => String(m.member_id || '').toLowerCase() === String(memberId || '').toLowerCase()
        );
        if (!member || !memberDetailOverlay || !memberDetailBody) return;

        memberDetailBody.innerHTML = buildMncVerifiedCardHTML(member);
        memberDetailOverlay.classList.remove('hidden');
    }

    if (memberLeftBtn && memberRightBtn && memberTrack) {
        const getStep = () => Math.max(220, Math.round(memberTrack.clientWidth * 0.75));
        memberLeftBtn.addEventListener('click', () => memberTrack.scrollBy({ left: -getStep(), behavior: 'smooth' }));
        memberRightBtn.addEventListener('click', () => memberTrack.scrollBy({ left: getStep(), behavior: 'smooth' }));
    }

    openSeeAllBtn?.addEventListener('click', () => {
        seeAllModal?.classList.remove('hidden');
        renderDirectoryCards(modalTrack, getMembersByCategory(modalCategoryFilterEl?.value || 'all'));
    });
    closeSeeAllBtn?.addEventListener('click', () => seeAllModal?.classList.add('hidden'));

    function getMembersByCategory(cat) {
        return cat === 'all' ? allMembers : allMembers.filter((m) => m.category === cat);
    }

    function renderDirectoryCards(container, list) {
        if (!container) return;
        if (!list || list.length === 0) {
            container.innerHTML =
                '<p class="text-muted" style="padding:14px; width:100%; text-align:center;"><i class="fa-solid fa-folder-open"></i> No members found in this category.</p>';
            return;
        }

        container.innerHTML = list
            .map(
                (m) => `
            <div class="member-directory-card">
                <img src="${escapeHtml(m.photo_url || getDefaultAvatar(m.gender))}" alt="${escapeHtml(m.full_name)}" class="member-directory-photo" onerror="this.src='${getDefaultAvatar(m.gender)}'">
                <h4>${escapeHtml(m.full_name)}</h4>
                <span class="member-directory-category">${escapeHtml(m.category)}</span>
                <button type="button" class="btn-view-member-details" data-member-id="${escapeHtml(m.member_id)}">
                    <i class="fa-solid fa-id-card"></i> View Details
                </button>
            </div>`
            )
            .join('');

        // Opens verified details RIGHT INSIDE the Member Directory (stays in same page)
        container.querySelectorAll('.btn-view-member-details').forEach((btn) => {
            btn.addEventListener('click', () => {
                openInPageMemberDetails(btn.dataset.memberId);
            });
        });
    }

    categoryFilterEl?.addEventListener('change', () => {
        renderDirectoryCards(memberTrack, getMembersByCategory(categoryFilterEl.value));
    });
    modalCategoryFilterEl?.addEventListener('change', () => {
        renderDirectoryCards(modalTrack, getMembersByCategory(modalCategoryFilterEl.value));
    });

    function hydrateFromBootstrap(data) {
        if (!data) {
            if (memberTrack) {
                memberTrack.innerHTML = '<p style="color:#dc2626; width:100%; text-align:center;">Unable to load member directory right now.</p>';
            }
            return;
        }
        allCategories = Array.isArray(data.categories) ? data.categories : [];
        allMembers = Array.isArray(data.members) ? data.members : [];

        const catOptionsHTML =
            '<option value="all">All Categories</option>' +
            allCategories.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join('');

        if (categoryFilterEl) categoryFilterEl.innerHTML = catOptionsHTML;
        if (modalCategoryFilterEl) modalCategoryFilterEl.innerHTML = catOptionsHTML;

        if (applicationCategoryEl) {
            applicationCategoryEl.innerHTML =
                '<option value="" disabled selected>-- Select --</option>' +
                allCategories.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join('');
        }

        renderDirectoryCards(memberTrack, allMembers);
    }

    if (window.__NHF_BOOTSTRAP__) {
        hydrateFromBootstrap(window.__NHF_BOOTSTRAP__);
    } else {
        window.addEventListener('nhf:bootstrap-loaded', (e) => hydrateFromBootstrap(e.detail), { once: true });
    }

    // ----------------------------------------------------------------------
    // 5. DEDICATED MEMBER VERIFICATION PAGE (/verify?id=...) + RESET BUTTON
    // ----------------------------------------------------------------------
    const verifyInput = document.getElementById('verify-member-id-input');
    const verifyBtn = document.getElementById('verify-btn');
    const resetVerifyBtn = document.getElementById('reset-verify-btn');
    const verifyResult = document.getElementById('verify-result-container');

    async function doVerify(optionalId = null) {
        const memberId = (optionalId !== null ? String(optionalId) : verifyInput?.value || '').trim();
        if (!memberId) {
            if (verifyResult) {
                verifyResult.innerHTML =
                    '<p class="text-muted" style="padding:10px;">Please enter a valid NHF Member ID (e.g. NHF-2026-0001).</p>';
            }
            return;
        }

        if (verifyInput && optionalId !== null) verifyInput.value = memberId;
        if (verifyResult) {
            verifyResult.innerHTML =
                '<p class="text-muted" style="padding:16px;"><i class="fa-solid fa-spinner fa-spin"></i> Verifying credential...</p>';
        }

        try {
            const resp = await fetch(`/api/public/verify?id=${encodeURIComponent(memberId)}`, { cache: 'no-store' });
            const data = await resp.json();

            if (!resp.ok || !data.found || !data.member) {
                verifyResult.innerHTML = `
                    <div class="verify-not-found">
                        <i class="fa-solid fa-circle-xmark"></i>
                        <p style="margin:0;">No member found with ID <strong>${escapeHtml(memberId)}</strong>. Please check the number and try again.</p>
                    </div>`;
                return;
            }

            verifyResult.innerHTML = buildMncVerifiedCardHTML(data.member);
        } catch (err) {
            console.error('Verify error:', err);
            if (verifyResult) {
                verifyResult.innerHTML =
                    '<div class="verify-not-found"><i class="fa-solid fa-triangle-exclamation"></i><p style="margin:0;">Unable to verify right now. Please try again shortly.</p></div>';
            }
        }
    }

    verifyBtn?.addEventListener('click', () => doVerify());
    verifyInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            doVerify();
        }
    });

    resetVerifyBtn?.addEventListener('click', () => {
        if (verifyInput) {
            verifyInput.value = '';
            verifyInput.focus();
        }
        if (verifyResult) verifyResult.innerHTML = '';
        try {
            if (window.location.search.includes('id=')) {
                window.history.replaceState({}, '', '/verify');
            }
        } catch (e) {}
    });

    // Expose verification helper for Eva AI Chatbot
    window.NHFVerifyMember = (id) => {
        window.NHFPublicNav?.openInnerPage('page-verify', true);
        doVerify(id);
    };

    // AUTO-LAND ON DEDICATED /verify PAGE WITH ZERO SCROLLING FOR QR SCANS
    const urlParams = new URLSearchParams(window.location.search);
    const qrMemberId = urlParams.get('id');
    const isVerifyPath = window.location.pathname.replace(/\/+$/, '') === '/verify';

    if (qrMemberId || isVerifyPath) {
        window.NHFPublicNav?.openInnerPage('page-verify', true);
        if (qrMemberId) {
            doVerify(decodeURIComponent(qrMemberId));
        }
    }

    // ----------------------------------------------------------------------
    // 6. ADVANCED KYC MEMBERSHIP APPLICATION FORM
    // ----------------------------------------------------------------------
    const applicationForm = document.getElementById('application-form');
    const aadhaarInput = document.getElementById('app-aadhaar-number');
    const aadhaarMsg = document.getElementById('aadhaar-validation-msg');
    const epicInput = document.getElementById('app-epic-number');
    const epicMsg = document.getElementById('epic-validation-msg');

    const uploadDocSelect = document.getElementById('app-upload-doc-select');
    const uploadDocWrapper = document.getElementById('app-id-doc-upload-wrapper');
    const uploadDocLabel = document.getElementById('app-id-doc-upload-label');

    const profileFileInput = document.getElementById('app-profile-photo-file');
    const profileFormatHint = document.getElementById('app-profile-format-hint');
    const docFileInput = document.getElementById('app-id-doc-file');
    const docFormatHint = document.getElementById('app-doc-format-hint');

    let profileCroppedBlob = null;
    let idDocCroppedBlob = null;
    let uploadedPdfFile = null;
    let cropperInstance = null;
    let currentCropTarget = null;

    const cropperModal = document.getElementById('cropper-modal');
    const cropperTitle = document.getElementById('cropper-modal-title');
    const cropperImageEl = document.getElementById('cropper-image');
    const cropConfirmBtn = document.getElementById('cropper-confirm-btn');
    const cropCancelBtn = document.getElementById('cropper-cancel-btn');

    function validateAadhaarInput(showEmptyError = false) {
        if (!aadhaarInput || !aadhaarMsg) return false;
        const digitsOnly = aadhaarInput.value.replace(/\D/g, '').slice(0, 12);
        if (aadhaarInput.value !== digitsOnly) aadhaarInput.value = digitsOnly;

        if (digitsOnly.length === 0 && !showEmptyError) {
            aadhaarInput.classList.remove('input-valid', 'input-invalid');
            aadhaarMsg.className = 'kyc-validation-msg';
            aadhaarMsg.innerHTML = '';
            return false;
        }

        if (digitsOnly.length === 12) {
            aadhaarInput.classList.remove('input-invalid');
            aadhaarInput.classList.add('input-valid');
            aadhaarMsg.className = 'kyc-validation-msg kyc-msg-success';
            aadhaarMsg.innerHTML = '<i class="fa-solid fa-circle-check"></i> Valid 12-digit Aadhaar number.';
            return true;
        }

        aadhaarInput.classList.remove('input-valid');
        aadhaarInput.classList.add('input-invalid');
        aadhaarMsg.className = 'kyc-validation-msg kyc-msg-error';
        aadhaarMsg.innerHTML = `<i class="fa-solid fa-circle-exclamation"></i> Please enter a valid 12-digit Aadhaar number (${digitsOnly.length}/12 digits).`;
        return false;
    }

    aadhaarInput?.addEventListener('input', () => validateAadhaarInput(true));
    aadhaarInput?.addEventListener('blur', () => validateAadhaarInput(true));

    epicInput?.addEventListener('input', () => {
        epicInput.value = epicInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
        epicInput.classList.remove('input-invalid');
        if (epicMsg) {
            epicMsg.className = 'kyc-validation-msg';
            epicMsg.innerHTML = '';
        }
    });

    uploadDocSelect?.addEventListener('change', () => {
        const selected = uploadDocSelect.value;
        idDocCroppedBlob = null;
        uploadedPdfFile = null;
        if (docFileInput) docFileInput.value = '';

        if (selected) {
            uploadDocWrapper?.classList.remove('hidden');
            if (docFileInput) docFileInput.required = true;
            const docName = selected === 'AADHAAR' ? 'Aadhaar Card' : 'EPIC (Voter ID)';
            if (uploadDocLabel) uploadDocLabel.textContent = `Upload ${docName} Document (PDF or Image) *`;
            if (docFormatHint) {
                docFormatHint.innerHTML = `Upload your <strong>${docName}</strong> as PDF or Image (auto-resized to &le;10KB). Images open the crop tool automatically.`;
            }
            if (epicInput) epicInput.required = selected === 'EPIC';
        } else {
            uploadDocWrapper?.classList.add('hidden');
            if (docFileInput) docFileInput.required = false;
            if (epicInput) epicInput.required = false;
        }
    });

    function openCropper(file) {
        const reader = new FileReader();
        reader.onload = (e) => {
            cropperImageEl.src = e.target.result;
            cropperModal.classList.remove('hidden');
            if (cropperInstance) cropperInstance.destroy();
            cropperInstance = new Cropper(cropperImageEl, {
                aspectRatio: currentCropTarget === 'profile' ? 1 : NaN,
                viewMode: 1,
                autoCropArea: 1,
                responsive: true,
                restore: true,
                movable: true,
                zoomable: true
            });
        };
        reader.readAsDataURL(file);
    }

    profileFileInput?.addEventListener('change', () => {
        const file = profileFileInput.files[0];
        if (!file) return;
        profileCroppedBlob = null;
        if (file.type.startsWith('image/')) {
            currentCropTarget = 'profile';
            cropperTitle.innerHTML = '<i class="fa-solid fa-crop-simple"></i> Crop Profile Photo';
            if (profileFormatHint) profileFormatHint.textContent = 'Crop your portrait photo to continue (auto-resized to <=10KB).';
            openCropper(file);
        } else {
            alert('Please upload a valid image file for your profile photo.');
            profileFileInput.value = '';
        }
    });

    docFileInput?.addEventListener('change', async () => {
        const file = docFileInput.files[0];
        if (!file) return;
        idDocCroppedBlob = null;
        uploadedPdfFile = null;

        if (file.type === 'application/pdf') {
            const origSize = file.size;
            if (docFormatHint) {
                docFormatHint.innerHTML = `<span style="color:var(--teal-dark); font-weight:700;"><i class="fa-solid fa-spinner fa-spin"></i> Optimizing PDF (${formatKB(origSize)}) to &le;10KB...</span>`;
            }
            try {
                const compressedPdf = await compressPdfTo10KB(file, MAX_FILE_BYTES);
                uploadedPdfFile = compressedPdf;
                if (docFormatHint) {
                    docFormatHint.innerHTML = `
                        <div style="margin-top:8px; background:#ffffff; padding:10px 14px; border-radius:10px; border:1.5px solid #059669; word-break:break-word;">
                            <span style="color:#059669; font-weight:700; display:block;">
                                <i class="fa-solid fa-file-pdf"></i> PDF Ready: ${escapeHtml(file.name)}
                            </span>
                            <span class="file-size-badge">
                                <i class="fa-solid fa-compress"></i>
                                ${origSize > MAX_FILE_BYTES ? `Auto-resized: ${formatKB(origSize)} &rarr; ${formatKB(compressedPdf.size)}` : `Size: ${formatKB(compressedPdf.size)} (Within 10KB)`}
                            </span>
                        </div>`;
                }
            } catch (err) {
                console.error('PDF compression error:', err);
                alert('Could not process this PDF file. Please ensure it is not password-protected.');
                docFileInput.value = '';
                uploadedPdfFile = null;
            }
        } else if (file.type.startsWith('image/')) {
            currentCropTarget = 'document';
            cropperTitle.innerHTML = '<i class="fa-solid fa-crop"></i> Crop ID Document';
            openCropper(file);
        } else {
            alert('Please upload a PDF or an image file.');
            docFileInput.value = '';
        }
    });

    cropConfirmBtn?.addEventListener('click', async () => {
        if (!cropperInstance) return;
        const origHtml = cropConfirmBtn.innerHTML;
        cropConfirmBtn.disabled = true;
        cropConfirmBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Resizing to 10KB...';

        try {
            const croppedCanvas = cropperInstance.getCroppedCanvas();
            const compressedBlob = await compressCanvasTo10KB(
                croppedCanvas,
                MAX_FILE_BYTES,
                currentCropTarget === 'profile' ? 320 : 520
            );
            const objectUrl = URL.createObjectURL(compressedBlob);

            if (currentCropTarget === 'profile') {
                profileCroppedBlob = compressedBlob;
                if (profileFormatHint) {
                    profileFormatHint.innerHTML = `
                        <div style="margin-top:10px; display:flex; align-items:center; flex-wrap:wrap; gap:12px; background:#ffffff; padding:10px; border-radius:10px; border:1.5px solid #059669;">
                            <img src="${objectUrl}" style="width:66px; height:66px; border-radius:50%; object-fit:cover; border:2px solid #0B2C59; flex-shrink:0;">
                            <div style="min-width:0; flex:1 1 160px;">
                                <span style="color:#059669; font-weight:700; display:block;"><i class="fa-solid fa-circle-check"></i> Portrait Ready</span>
                                <span style="font-size:0.8rem; color:#64748b; display:block;">Will appear on your MNC ID Card &amp; slip.</span>
                                <span class="file-size-badge"><i class="fa-solid fa-compress"></i> Size: ${formatKB(compressedBlob.size)} (&le;10KB)</span>
                            </div>
                        </div>`;
                }
            } else {
                idDocCroppedBlob = compressedBlob;
                if (docFormatHint) {
                    docFormatHint.innerHTML = `
                        <div style="margin-top:10px; display:flex; align-items:center; flex-wrap:wrap; gap:12px; background:#ffffff; padding:10px; border-radius:10px; border:1.5px solid #059669;">
                            <img src="${objectUrl}" style="width:86px; height:58px; border-radius:6px; object-fit:cover; border:2px solid #0B2C59; flex-shrink:0;">
                            <div style="min-width:0; flex:1 1 160px;">
                                <span style="color:#059669; font-weight:700; display:block;"><i class="fa-solid fa-circle-check"></i> ID Document Ready</span>
                                <span class="file-size-badge"><i class="fa-solid fa-compress"></i> Size: ${formatKB(compressedBlob.size)} (&le;10KB)</span>
                            </div>
                        </div>`;
                }
            }

            cropperModal.classList.add('hidden');
            cropperInstance.destroy();
            cropperInstance = null;
        } catch (err) {
            alert('Error processing image. Please try another file.');
        } finally {
            cropConfirmBtn.disabled = false;
            cropConfirmBtn.innerHTML = origHtml;
        }
    });

    cropCancelBtn?.addEventListener('click', () => {
        cropperModal.classList.add('hidden');
        if (cropperInstance) {
            cropperInstance.destroy();
            cropperInstance = null;
        }
        if (currentCropTarget === 'profile') {
            if (profileFileInput) profileFileInput.value = '';
            profileCroppedBlob = null;
        } else {
            if (docFileInput) docFileInput.value = '';
            idDocCroppedBlob = null;
        }
    });

    function showFormError(msg) {
        const statusEl = document.getElementById('application-status-msg');
        if (!statusEl) {
            alert(msg);
            return;
        }
        statusEl.innerHTML = `<i class="fa-solid fa-circle-exclamation"></i> ${escapeHtml(msg)}`;
        statusEl.style.display = 'block';
        statusEl.style.backgroundColor = '#fee2e2';
        statusEl.style.color = '#dc2626';
        statusEl.style.border = '1px solid #fca5a5';
        statusEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    applicationForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const submitBtn = document.getElementById('submit-application-btn');
        const statusEl = document.getElementById('application-status-msg');
        if (statusEl) statusEl.style.display = 'none';

        const dobInput = document.getElementById('app-dob');
        if (!dobInput?.dataset.isoDate) {
            showFormError('Please select your Date of Birth using the calendar.');
            return;
        }

        const phoneVal = (document.getElementById('app-phone')?.value || '').replace(/\D+/g, '');
        const altPhoneVal = (document.getElementById('app-alt-phone')?.value || '').replace(/\D+/g, '');
        const addressVal = (document.getElementById('app-address')?.value || '').trim();
        const cityVal = (document.getElementById('app-city')?.value || '').trim();
        const districtVal = (document.getElementById('app-district')?.value || '').trim();
        const stateVal = (document.getElementById('app-state')?.value || '').trim();
        const pincodeVal = (document.getElementById('app-pincode')?.value || '').replace(/\D+/g, '');

        if (phoneVal.length < 10) {
            showFormError('Phone Number must contain at least 10 digits.');
            document.getElementById('app-phone')?.focus();
            return;
        }
        if (altPhoneVal && altPhoneVal.length < 10) {
            showFormError('Alternate Phone must contain at least 10 digits if entered.');
            document.getElementById('app-alt-phone')?.focus();
            return;
        }
        if (addressVal.length < 6 || !cityVal || !districtVal || !stateVal || pincodeVal.length !== 6) {
            showFormError('Complete Communication & Address details (Full Address, City, District, State & 6-digit Pincode) are compulsory.');
            document.getElementById('app-address')?.focus();
            return;
        }

        if (!validateAadhaarInput(true)) {
            showFormError('Please provide a valid 12-digit Aadhaar number before submitting.');
            aadhaarInput?.focus();
            return;
        }

        const aadhaarVal = aadhaarInput.value.trim();
        const epicVal = (epicInput?.value || '').trim().toUpperCase();
        const selectedUploadDoc = uploadDocSelect?.value || '';

        if (!selectedUploadDoc) {
            showFormError('Please select which ID document (Aadhaar or EPIC) you want to upload.');
            return;
        }
        if (selectedUploadDoc === 'EPIC' && !epicVal) {
            showFormError('You selected EPIC (Voter ID) for document upload, so your EPIC number is required.');
            epicInput?.focus();
            return;
        }
        if (!document.getElementById('app-declaration-check')?.checked) {
            showFormError('Please check the Self Declaration box before submitting.');
            return;
        }
        if (!profileCroppedBlob) {
            showFormError('Please upload and crop your Profile Photo before submitting.');
            return;
        }
        if (!uploadedPdfFile && !idDocCroppedBlob) {
            showFormError('Please upload your selected ID document before submitting.');
            return;
        }

        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Verifying &amp; Submitting...';

        try {
            const payload = {
                full_name: document.getElementById('app-full-name').value.trim(),
                father_or_spouse_name: document.getElementById('app-father-spouse')?.value.trim() || null,
                date_of_birth: dobInput.dataset.isoDate,
                gender: document.getElementById('app-gender')?.value || null,
                blood_group: document.getElementById('app-blood-group').value,
                email: document.getElementById('app-email')?.value.trim() || '',
                phone: phoneVal,
                alternate_phone: altPhoneVal || null,
                address_line: addressVal,
                city: cityVal,
                district: districtVal,
                state: stateVal,
                pincode: pincodeVal,
                aadhaar_number: aadhaarVal,
                epic_number: epicVal || null,
                id_document_type: selectedUploadDoc,
                requested_category: applicationCategoryEl?.value || null,
                occupation: document.getElementById('app-occupation')?.value.trim() || null,
                organization_name: document.getElementById('app-organization')?.value.trim() || null,
                esign_full_name: document.getElementById('app-esign-name').value.trim(),
                esign_place: document.getElementById('app-esign-place').value.trim()
            };

            const fd = new FormData();
            fd.append('payload_json', JSON.stringify(payload));
            fd.append('photo', profileCroppedBlob, 'profile.jpg');
            if (uploadedPdfFile) {
                fd.append('id_doc', uploadedPdfFile, uploadedPdfFile.name || 'document.pdf');
            } else {
                fd.append('id_doc', idDocCroppedBlob, 'document.jpg');
            }

            const resp = await fetch('/api/public/kyc/submit', { method: 'POST', body: fd });
            const resData = await resp.json().catch(() => ({}));

            if (!resp.ok) {
                showFormError(resData.detail || 'Could not submit application. Please check your details.');
                return;
            }

            applicationForm.classList.add('hidden');
            generateAcknowledgementSlip(resData.application || payload);
        } catch (err) {
            console.error('KYC submit error:', err);
            showFormError('Network error submitting application. Please try again.');
        } finally {
            submitBtn.disabled = false;
            submitBtn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Submit Application';
        }
    });

    // ----------------------------------------------------------------------
    // 7. GRAPHICAL ACKNOWLEDGEMENT SLIP & FULL APPLICATION PDF
    // ----------------------------------------------------------------------
    function buildFullApplicationPrintHTML(app) {
        const refNo = app.reference_number || app.id || 'PENDING';
        const submitDate = formatDDMMYYYY(app.created_at || new Date());
        const dob = formatDDMMYYYY(app.date_of_birth);

        return `
            <div style="background:#ffffff; padding:28px 32px; font-family:'Plus Jakarta Sans', Arial, sans-serif; color:#0B2C59;">
                <div style="display:flex; align-items:center; border-bottom:3.5px solid #E59819; padding-bottom:14px; margin-bottom:18px;">
                    <img src="${NHF_LOGO_PATH}" style="width:74px; height:74px; object-fit:contain; margin-right:18px;" alt="NHF Logo">
                    <div style="flex:1;">
                        <h1 style="margin:0; font-size:19pt; font-weight:800; color:#0B2C59; text-transform:uppercase;">New Horizons Foundation</h1>
                        <p style="margin:3px 0 0 0; font-size:9.5pt; color:#475569;">Santipur, Nadia, West Bengal, Pin: 741404</p>
                        <p style="margin:2px 0 0 0; font-size:9pt; color:#0089A7; font-weight:700;">www.nhf.org.in &nbsp;|&nbsp; Reg No: IV-190200447/2022 &nbsp;|&nbsp; NITI Aayog ID: WB/2022/0320105</p>
                    </div>
                </div>

                <h2 style="text-align:center; font-size:14pt; font-weight:800; text-decoration:underline; margin:16px 0 20px; text-transform:uppercase; color:#0B2C59;">
                    MEMBERSHIP APPLICATION FORM
                </h2>

                <div style="position:relative; min-height:145px;">
                    <div style="position:absolute; top:0; right:0;">
                        <img src="${escapeHtml(app.photo_url || '')}" crossorigin="anonymous" style="width:118px; height:142px; object-fit:cover; border:2px solid #0B2C59; padding:3px; background:#fff; border-radius:6px;" alt="Applicant Photo">
                    </div>
                    <div style="padding-right:138px;">
                        <div style="font-size:10.5pt; font-weight:800; background:#E6F6FA; padding:6px 10px; border-left:4px solid #0B2C59; margin-bottom:10px; text-transform:uppercase;">Application Info</div>
                        <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px 18px;">
                            <div><span style="font-size:8pt; color:#64748b; font-weight:700; text-transform:uppercase; display:block;">Reference Number</span><strong style="font-size:10.5pt; color:#0089A7;">${escapeHtml(refNo)}</strong></div>
                            <div><span style="font-size:8pt; color:#64748b; font-weight:700; text-transform:uppercase; display:block;">Status</span><strong style="font-size:10.5pt; text-transform:uppercase;">${escapeHtml(app.status || 'PENDING')}</strong></div>
                            <div><span style="font-size:8pt; color:#64748b; font-weight:700; text-transform:uppercase; display:block;">Date Submitted</span><strong style="font-size:10.5pt;">${submitDate}</strong></div>
                            <div><span style="font-size:8pt; color:#64748b; font-weight:700; text-transform:uppercase; display:block;">Requested Category</span><strong style="font-size:10.5pt;">${escapeHtml(app.requested_category || '—')}</strong></div>
                        </div>
                    </div>
                </div>

                <div style="margin-top:18px;">
                    <div style="font-size:10.5pt; font-weight:800; background:#F4F8FB; padding:6px 10px; border-left:4px solid #0089A7; margin-bottom:10px; text-transform:uppercase;">Personal Details</div>
                    <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px 20px;">
                        <div style="grid-column:1 / -1; border-bottom:1px dotted #cbd5e1; padding-bottom:4px;"><span style="font-size:8pt; color:#64748b; font-weight:700; text-transform:uppercase; display:block;">Full Name</span><strong style="font-size:10.5pt;">${escapeHtml(app.full_name)}</strong></div>
                        <div style="grid-column:1 / -1; border-bottom:1px dotted #cbd5e1; padding-bottom:4px;"><span style="font-size:8pt; color:#64748b; font-weight:700; text-transform:uppercase; display:block;">Father's / Spouse's Name</span><strong style="font-size:10.5pt;">${escapeHtml(app.father_or_spouse_name || '—')}</strong></div>
                        <div style="border-bottom:1px dotted #cbd5e1; padding-bottom:4px;"><span style="font-size:8pt; color:#64748b; font-weight:700; text-transform:uppercase; display:block;">Date of Birth</span><strong style="font-size:10.5pt;">${dob}</strong></div>
                        <div style="border-bottom:1px dotted #cbd5e1; padding-bottom:4px;"><span style="font-size:8pt; color:#64748b; font-weight:700; text-transform:uppercase; display:block;">Gender</span><strong style="font-size:10.5pt;">${escapeHtml(app.gender || '—')}</strong></div>
                        <div style="border-bottom:1px dotted #cbd5e1; padding-bottom:4px;"><span style="font-size:8pt; color:#64748b; font-weight:700; text-transform:uppercase; display:block;">Blood Group</span><strong style="font-size:10.5pt;">${escapeHtml(app.blood_group || '—')}</strong></div>
                        <div style="border-bottom:1px dotted #cbd5e1; padding-bottom:4px;"><span style="font-size:8pt; color:#64748b; font-weight:700; text-transform:uppercase; display:block;">Occupation</span><strong style="font-size:10.5pt;">${escapeHtml(app.occupation || '—')}${app.organization_name ? ' (' + escapeHtml(app.organization_name) + ')' : ''}</strong></div>
                    </div>
                </div>

                <div style="margin-top:16px;">
                    <div style="font-size:10.5pt; font-weight:800; background:#F4F8FB; padding:6px 10px; border-left:4px solid #0089A7; margin-bottom:10px; text-transform:uppercase;">Communication &amp; Address Details</div>
                    <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px 20px;">
                        <div style="border-bottom:1px dotted #cbd5e1; padding-bottom:4px;"><span style="font-size:8pt; color:#64748b; font-weight:700; text-transform:uppercase; display:block;">Phone</span><strong style="font-size:10.5pt;">${escapeHtml(app.phone)}</strong></div>
                        <div style="border-bottom:1px dotted #cbd5e1; padding-bottom:4px;"><span style="font-size:8pt; color:#64748b; font-weight:700; text-transform:uppercase; display:block;">Alternate Phone</span><strong style="font-size:10.5pt;">${escapeHtml(app.alternate_phone || '—')}</strong></div>
                        <div style="grid-column:1 / -1; border-bottom:1px dotted #cbd5e1; padding-bottom:4px;"><span style="font-size:8pt; color:#64748b; font-weight:700; text-transform:uppercase; display:block;">Email Address</span><strong style="font-size:10.5pt;">${escapeHtml(app.email || '—')}</strong></div>
                        <div style="grid-column:1 / -1; border-bottom:1px dotted #cbd5e1; padding-bottom:4px;"><span style="font-size:8pt; color:#64748b; font-weight:700; text-transform:uppercase; display:block;">Full Postal Address</span><strong style="font-size:10.5pt;">${escapeHtml(app.address_line || '—')}</strong></div>
                        <div style="border-bottom:1px dotted #cbd5e1; padding-bottom:4px;"><span style="font-size:8pt; color:#64748b; font-weight:700; text-transform:uppercase; display:block;">City</span><strong style="font-size:10.5pt;">${escapeHtml(app.city || '—')}</strong></div>
                        <div style="border-bottom:1px dotted #cbd5e1; padding-bottom:4px;"><span style="font-size:8pt; color:#64748b; font-weight:700; text-transform:uppercase; display:block;">District</span><strong style="font-size:10.5pt;">${escapeHtml(app.district || '—')}</strong></div>
                        <div style="border-bottom:1px dotted #cbd5e1; padding-bottom:4px;"><span style="font-size:8pt; color:#64748b; font-weight:700; text-transform:uppercase; display:block;">State</span><strong style="font-size:10.5pt;">${escapeHtml(app.state || '—')}</strong></div>
                        <div style="border-bottom:1px dotted #cbd5e1; padding-bottom:4px;"><span style="font-size:8pt; color:#64748b; font-weight:700; text-transform:uppercase; display:block;">Pincode</span><strong style="font-size:10.5pt;">${escapeHtml(app.pincode || '—')}</strong></div>
                    </div>
                </div>

                <div style="margin-top:16px;">
                    <div style="font-size:10.5pt; font-weight:800; background:#F4F8FB; padding:6px 10px; border-left:4px solid #E59819; margin-bottom:10px; text-transform:uppercase;">Identity Verification (KYC)</div>
                    <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px 20px;">
                        <div style="border-bottom:1px dotted #cbd5e1; padding-bottom:4px;"><span style="font-size:8pt; color:#64748b; font-weight:700; text-transform:uppercase; display:block;">Aadhaar Number</span><strong style="font-size:10.5pt;">${escapeHtml(app.aadhaar_number || '—')}</strong></div>
                        <div style="border-bottom:1px dotted #cbd5e1; padding-bottom:4px;"><span style="font-size:8pt; color:#64748b; font-weight:700; text-transform:uppercase; display:block;">EPIC (Voter ID)</span><strong style="font-size:10.5pt;">${escapeHtml(app.epic_number || 'Not Provided')}</strong></div>
                        <div style="grid-column:1 / -1; border-bottom:1px dotted #cbd5e1; padding-bottom:4px;"><span style="font-size:8pt; color:#64748b; font-weight:700; text-transform:uppercase; display:block;">Uploaded ID Proof</span><strong style="font-size:10.5pt;">${escapeHtml(app.id_document_type || 'AADHAAR')} (${escapeHtml((app.id_document_file_type || 'file').toUpperCase())})</strong></div>
                    </div>
                </div>

                <div style="margin-top:34px; display:flex; justify-content:space-between; align-items:flex-end;">
                    <div style="text-align:center; width:220px;">
                        <div style="font-size:10.5pt; font-weight:700; color:#334155; margin-bottom:6px;">${submitDate} &nbsp;|&nbsp; ${escapeHtml(app.esign_place || '—')}</div>
                        <div style="border-top:1.5px solid #0B2C59; padding-top:4px; font-weight:700; font-size:9pt;">Date &amp; Place</div>
                    </div>
                    <div style="text-align:center; width:220px;">
                        <div style="font-family:'Brush Script MT', cursive; font-size:18pt; color:#0B2C59; margin-bottom:4px;">${escapeHtml(app.esign_full_name || '—')}</div>
                        <div style="border-top:1.5px solid #0B2C59; padding-top:4px; font-weight:700; font-size:9pt;">E-Signature of Applicant</div>
                    </div>
                </div>
            </div>`;
    }

    function generateAcknowledgementSlip(application) {
        const ackContainer = document.getElementById('acknowledgement-container');
        if (!ackContainer) return;

        const refNo = application.reference_number || application.id || 'PENDING';
        const submittedDate = formatDDMMYYYY(application.created_at || new Date());
        const safeRefFile = String(refNo).replace(/[^a-zA-Z0-9_-]/g, '_');

        ackContainer.classList.remove('hidden');
        ackContainer.innerHTML = `
            <div class="ack-wrapper fade-in-up">
                <div id="ack-slip-capture" class="ack-slip-graphic">
                    <div class="ack-top-banner">
                        <div class="ack-brand-block">
                            <img src="${NHF_LOGO_PATH}" class="ack-org-logo" alt="NHF Logo">
                            <div class="ack-brand-text">
                                <h2>New Horizons Foundation</h2>
                                <p>Santipur, Nadia, West Bengal - 741404 &middot; www.nhf.org.in<br>Reg No: IV-190200447/2022 &middot; NITI Aayog ID: WB/2022/0320105</p>
                            </div>
                        </div>
                        <span class="ack-ribbon-tag"><i class="fa-solid fa-circle-check"></i> Official Receipt</span>
                    </div>

                    <div class="ack-title-strip">
                        <h3><i class="fa-solid fa-file-circle-check"></i> Membership Application Acknowledgement Slip</h3>
                        <span class="ack-status-badge"><i class="fa-solid fa-clock"></i> Pending Review</span>
                    </div>

                    <div class="ack-ref-highlight">
                        <div>
                            <span class="ack-ref-label">Application Reference Number</span>
                            <div class="ack-ref-code">${escapeHtml(refNo)}</div>
                        </div>
                        <img src="${escapeHtml(application.photo_url || '')}" crossorigin="anonymous" class="ack-applicant-photo" alt="${escapeHtml(application.full_name)}" onerror="this.style.display='none'">
                    </div>

                    <div class="ack-details-grid">
                        <div class="ack-field"><span>Applicant Full Name</span><strong>${escapeHtml(application.full_name)}</strong></div>
                        <div class="ack-field"><span>Requested Category</span><strong>${escapeHtml(application.requested_category || '—')}</strong></div>
                        <div class="ack-field"><span>Mobile Number</span><strong>${escapeHtml(application.phone)}</strong></div>
                        <div class="ack-field"><span>Email Address</span><strong>${escapeHtml(application.email || '—')}</strong></div>
                        <div class="ack-field"><span>Aadhaar Number</span><strong>${escapeHtml(application.aadhaar_number || '—')}</strong></div>
                        <div class="ack-field"><span>EPIC (Voter ID)</span><strong>${escapeHtml(application.epic_number || 'Not Provided')}</strong></div>
                        <div class="ack-field"><span>Date of Submission</span><strong>${submittedDate}</strong></div>
                        <div class="ack-field"><span>Uploaded KYC Document</span><strong>${escapeHtml(application.id_document_type || 'AADHAAR')} (${escapeHtml((application.id_document_file_type || 'file').toUpperCase())})</strong></div>
                    </div>

                    <div class="ack-bottom-bar">
                        <div class="ack-footer-instructions">
                            <strong>Important:</strong> Please retain this Acknowledgement Slip and your filled application copy. Quote Reference No. (<strong>${escapeHtml(refNo)}</strong>) for any inquiry. Your Member ID &amp; Official MNC ID Card PDF will be emailed automatically upon approval.
                        </div>
                        <div class="ack-verified-seal">
                            <i class="fa-solid fa-certificate"></i>
                            <span>NHF KYC<br>Received</span>
                        </div>
                    </div>
                </div>

                <div class="ack-action-bar">
                    <button type="button" id="download-ack-btn" class="btn btn-primary">
                        <i class="fa-solid fa-file-pdf"></i> Download Acknowledgement Slip (PDF)
                    </button>
                    <button type="button" id="download-filled-app-btn" class="btn btn-gold">
                        <i class="fa-solid fa-file-lines"></i> Download Filled Application (PDF)
                    </button>
                </div>
            </div>`;

        document.getElementById('download-ack-btn')?.addEventListener('click', async () => {
            if (typeof html2canvas === 'undefined' || !window.jspdf) return;
            const btn = document.getElementById('download-ack-btn');
            const orig = btn.innerHTML;
            btn.disabled = true;
            btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Building PDF...';
            try {
                const slipEl = document.getElementById('ack-slip-capture');
                await convertImagesToBase64(slipEl);
                const canvas = await html2canvas(slipEl, { scale: 2.5, useCORS: true, backgroundColor: '#ffffff' });
                const { jsPDF } = window.jspdf;
                const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
                const pageW = pdf.internal.pageSize.getWidth();
                const margin = 12;
                const imgW = pageW - margin * 2;
                pdf.addImage(canvas.toDataURL('image/jpeg', 0.96), 'JPEG', margin, 14, imgW, (canvas.height * imgW) / canvas.width);
                pdf.save(`NHF_Acknowledgement_${safeRefFile}.pdf`);
            } finally {
                btn.disabled = false;
                btn.innerHTML = orig;
            }
        });

        document.getElementById('download-filled-app-btn')?.addEventListener('click', async () => {
            if (typeof html2canvas === 'undefined' || !window.jspdf) return;
            const btn = document.getElementById('download-filled-app-btn');
            const orig = btn.innerHTML;
            btn.disabled = true;
            btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Building PDF...';
            try {
                const temp = document.createElement('div');
                temp.style.cssText = 'position:absolute; left:-9999px; top:0; width:794px; background:#ffffff;';
                temp.innerHTML = buildFullApplicationPrintHTML(application);
                document.body.appendChild(temp);
                await convertImagesToBase64(temp);
                await new Promise((r) => setTimeout(r, 150));
                const canvas = await html2canvas(temp, { scale: 2, useCORS: true, backgroundColor: '#ffffff' });
                document.body.removeChild(temp);
                const { jsPDF } = window.jspdf;
                const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
                const pdfW = pdf.internal.pageSize.getWidth();
                pdf.addImage(canvas.toDataURL('image/jpeg', 0.95), 'JPEG', 0, 0, pdfW, (canvas.height * pdfW) / canvas.width);
                pdf.save(`NHF_Application_${safeRefFile}.pdf`);
            } finally {
                btn.disabled = false;
                btn.innerHTML = orig;
            }
        });

        ackContainer.scrollIntoView({ behavior: 'smooth' });
    }

    // ----------------------------------------------------------------------
    // 8. CLEAN FORM RESET ON HOME / JOIN US CLICKS
    // ----------------------------------------------------------------------
    function resetApplicationFormState() {
        if (applicationForm) {
            applicationForm.reset();
            applicationForm.classList.remove('hidden');
        }
        document.getElementById('acknowledgement-container')?.classList.add('hidden');
        const statusEl = document.getElementById('application-status-msg');
        if (statusEl) statusEl.style.display = 'none';

        profileCroppedBlob = null;
        idDocCroppedBlob = null;
        uploadedPdfFile = null;

        aadhaarInput?.classList.remove('input-valid', 'input-invalid');
        if (aadhaarMsg) {
            aadhaarMsg.className = 'kyc-validation-msg';
            aadhaarMsg.innerHTML = '';
        }
        if (epicInput) {
            epicInput.classList.remove('input-valid', 'input-invalid');
            epicInput.required = false;
        }
        if (epicMsg) {
            epicMsg.className = 'kyc-validation-msg';
            epicMsg.innerHTML = '';
        }
        uploadDocWrapper?.classList.add('hidden');
        if (docFileInput) {
            docFileInput.required = false;
            docFileInput.value = '';
        }
        if (profileFormatHint) {
            profileFormatHint.textContent = 'Upload a clear portrait photo. You will be prompted to crop it (auto-compressed to <=10KB).';
        }
        if (docFormatHint) {
            docFormatHint.textContent = 'Upload PDF or Image (auto-resized to <=10KB). If you upload an image, the crop tool will open automatically.';
        }
        const dobInput = document.getElementById('app-dob');
        if (dobInput) {
            dobInput.value = '';
            dobInput.dataset.isoDate = '';
        }
    }

    document.querySelectorAll('.nav-home, #back-to-home-btn, .join-us-btn').forEach((el) => {
        el.addEventListener('click', resetApplicationFormState);
    });

    document.getElementById('hero-join-btn')?.addEventListener('click', (e) => {
        e.preventDefault();
        resetApplicationFormState();
        window.NHFPublicNav?.openInnerPage('page-application-form');
    });
});