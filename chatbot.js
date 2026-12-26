/* ==========================================================================
   NEW HORIZONS FOUNDATION (NHF) — V3.2 EVA AI VIRTUAL ASSISTANT
   Location: chatbot.js
   Chat & Member Lookup: Python FastAPI Proxy (/api/public/chat)
   Neural Female Voice:  Python FastAPI Proxy (/api/public/tts) -> Gemini 3.8 TTS
   iOS Bengali Voice:    Python FastAPI Proxy (/api/public/transcribe)
   Universal Multilingual Support: English, Bengali (বাংলা), Hindi (हिन्दी)
   Zero API Keys Exposed in Browser.
   ========================================================================== */

(function () {
    // 1. LOCAL UI ROUTING INTENTS (INSTANT NAVIGATION TO WEBSITE PAGES)
    const NHF_UI_INTENTS = [
        {
            keywords: [
                'join', 'become a member', 'apply', 'membership', 'join us',
                'application form', 'register as member', 'how to join'
            ],
            answer:
                'You can apply for official membership online! Fill out our KYC application form with your portrait photo, communication address, and government ID. Once approved, your official MNC-grade NHF Member ID Card PDF will be emailed directly to you.',
            action: { label: '📝 Open Membership Application', targetId: 'page-application-form', type: 'page' }
        },
        {
            keywords: ['member directory', 'members list', 'all members', 'member details', 'view members', 'our members'],
            answer:
                'You can browse our verified Member Directory by category and click **View Details** on any member to inspect their verified credential right inside the same page.',
            action: { label: '👥 Browse Member Directory', targetId: 'page-member-directory', type: 'page' }
        },
        {
            keywords: ['verify member', 'verify id', 'check member', 'member status', 'id card verification', 'verification'],
            answer:
                'You can verify any NHF Member ID instantly using our dedicated Verification Portal—or simply type the Member ID (e.g. `NHF-2026-0001`) right here in the chat!',
            action: { label: '🔍 Open Verification Portal', targetId: 'page-verify', type: 'verify' }
        },
        {
            keywords: ['kyc', 'documents needed', 'required documents', 'id proof', 'photo requirements'],
            answer:
                'To complete your Membership KYC, you will need:\n• **Passport Size Photo** (cropped portrait, auto-compressed)\n• **Government ID Proof** (Aadhaar Card or EPIC Voter ID)\n• **Complete Communication & Postal Address**\n• **Date of Birth & Blood Group**\n• **E-Signature Declaration**',
            action: { label: '📋 Start KYC Registration', targetId: 'page-application-form', type: 'page' }
        },
        {
            keywords: [
                'annual report', 'audit report', 'financial report', 'financial statement',
                'transparency', 'disclosures', 'balance sheet', 'income and expenditure'
            ],
            answer:
                'New Horizons Foundation maintains full financial transparency! You can explore our Board-approved **Annual Reports**, grassroots impact scorecards, and **Audited Financial Statements** directly on our website.',
            action: { label: '📊 View Annual Reports & Disclosures', targetId: 'page-annual-reports', type: 'page' }
        }
    ];

    const QUICK_QUESTIONS = [
        '🪪 Become a Member',
        '🔍 Verify Member ID',
        '👥 Member Directory',
        '🏢 About NHF',
        '🩸 Blood Donation Camps',
        '📊 Annual Reports',
        '📜 Official Credentials',
        '📞 Contact & Helpdesk'
    ];

    const VOICE_INPUT_LANGUAGES = [
        { code: 'en-IN', short: 'en', label: 'EN', title: 'Voice Input: English' },
        { code: 'bn-IN', short: 'bn', label: 'বাং', title: 'Voice Input: Bengali (বাংলা)' },
        { code: 'hi-IN', short: 'hi', label: 'हिं', title: 'Voice Input: Hindi (हिन्दी)' }
    ];
    let currentLangIndex = 0;

    // Audio & Voice Playback State (Enabled by default; click speaker icon to mute)
    let voiceOutputEnabled = true;
    let recognition = null;
    let audioCtx = null;
    let activeBufferSource = null;
    let sharedHtmlAudio = null;
    let activeObjectUrl = null;
    let activeTtsAbortController = null;
    let ttsRequestCounter = 0;

    // iOS / Fallback Audio Recorder State
    let iosRecorder = null;
    let iosAudioChunks = [];
    let iosMicStream = null;
    let iosAutoStopTimer = null;

    const DEFAULT_PLACEHOLDER = 'Ask Eva in English, বাংলা, or हिन्दी...';

    function isIosDevice() {
        return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
            (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    }

    function getBestAudioMimeType() {
        const types = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'];
        for (const t of types) {
            if (window.MediaRecorder && MediaRecorder.isTypeSupported(t)) return t;
        }
        return '';
    }

    // 2. DOM INITIALIZATION
    document.addEventListener('DOMContentLoaded', () => {
        injectChatbotMarkup();
        bindChatbotEvents();
        setupViewportAdaptation();
        setupSpeechRecognition();
        updateVoiceToggleIcon('idle');
    });

    function injectChatbotMarkup() {
        const wrapper = document.createElement('div');
        wrapper.className = 'chatbot-widget-container';
        wrapper.innerHTML = `
            <div id="chatbot-welcome-pill" class="chatbot-welcome-pill">
                <i class="fa-solid fa-wand-magic-sparkles"></i>
                <span>Hi there! Need help? Talk to Eva, our Virtual Assistant.</span>
                <span class="close-pill" id="close-chat-pill" aria-label="Dismiss message">&times;</span>
            </div>

            <button type="button" class="chatbot-toggle-btn" id="chatbot-toggle-btn" aria-label="Open NHF AI Assistant">
                <div class="pulse-ring"></div>
                <i class="fa-solid fa-comments"></i>
            </button>

            <div class="chat-window collapsed" id="chat-window" role="dialog" aria-label="Eva AI Assistant">
                <div class="chat-header">
                    <div class="chat-header-info">
                        <div class="bot-avatar">
                            <i class="fa-solid fa-robot"></i>
                            <span class="bot-status-dot"></span>
                        </div>
                        <div>
                            <h4 class="chat-title">Eva</h4>
                            <p class="chat-subtitle">NHF AI Assistant &bull; EN / বাং / हिं</p>
                        </div>
                    </div>
                    <div class="chat-header-actions">
                        <button type="button" class="chat-header-btn active" id="chat-voice-toggle" title="Toggle Eva Voice (English, Bengali, Hindi)" aria-label="Toggle voice output">
                            <i class="fa-solid fa-volume-high"></i>
                        </button>
                        <button type="button" class="chat-header-btn" id="chat-clear-btn" title="Clear Conversation" aria-label="Clear conversation">
                            <i class="fa-solid fa-rotate-right"></i>
                        </button>
                        <button type="button" class="chat-header-btn" id="chat-close-btn" title="Close" aria-label="Close chat">
                            <i class="fa-solid fa-xmark"></i>
                        </button>
                    </div>
                </div>

                <div class="chat-messages" id="chat-messages">
                    <div class="chat-bubble bot">
                        👋 Welcome to <strong>New Horizons Foundation</strong>! I am Eva, your AI Assistant. Chat or talk with me in <strong>English, বাংলা, or हिन्दी</strong> &mdash; verify a Member ID, apply for membership, or explore our community drives!
                        <span class="chat-time">${formatTime()}</span>
                    </div>
                </div>

                <div class="quick-chips-container" id="quick-chips-container">
                    ${QUICK_QUESTIONS.map((q) => `<button type="button" class="quick-chip" data-query="${q}">${q}</button>`).join('')}
                </div>

                <form class="chat-input-area" id="chat-input-form">
                    <input type="text" class="chat-input-field" id="chat-user-input" placeholder="${DEFAULT_PLACEHOLDER}" autocomplete="off" enterkeyhint="send" />
                    <button type="button" class="chat-lang-btn" id="chat-lang-btn" title="Voice Input: English" aria-label="Switch voice input language">EN</button>
                    <button type="button" class="chat-action-btn chat-voice-btn" id="chat-mic-btn" title="Voice Input" aria-label="Start voice input">
                        <i class="fa-solid fa-microphone"></i>
                    </button>
                    <button type="submit" class="chat-action-btn chat-send-btn" id="chat-send-btn" title="Send" aria-label="Send message">
                        <i class="fa-solid fa-paper-plane"></i>
                    </button>
                </form>
            </div>
        `;
        document.body.appendChild(wrapper);
    }

    function setupViewportAdaptation() {
        const updateHeight = () => {
            const chatWindow = document.getElementById('chat-window');
            if (!chatWindow) return;
            const vvH = window.visualViewport ? window.visualViewport.height : window.innerHeight;
            document.documentElement.style.setProperty('--chat-vh', `${Math.round(vvH)}px`);
            if (!chatWindow.classList.contains('collapsed')) {
                const msgs = document.getElementById('chat-messages');
                if (msgs) msgs.scrollTop = msgs.scrollHeight;
            }
        };

        updateHeight();
        if (window.visualViewport) {
            window.visualViewport.addEventListener('resize', updateHeight);
            window.visualViewport.addEventListener('scroll', updateHeight);
        }
        window.addEventListener('resize', updateHeight);
        window.addEventListener('orientationchange', () => setTimeout(updateHeight, 150));
    }

    function formatTime() {
        return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }

    function escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function updateVoiceToggleIcon(state) {
        const btn = document.getElementById('chat-voice-toggle');
        if (!btn) return;
        btn.classList.toggle('active', voiceOutputEnabled);
        btn.classList.toggle('speaking', state === 'speaking');

        if (!voiceOutputEnabled) {
            btn.innerHTML = '<i class="fa-solid fa-volume-xmark"></i>';
        } else if (state === 'loading') {
            btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';
        } else {
            btn.innerHTML = '<i class="fa-solid fa-volume-high"></i>';
        }
    }

    function unlockAudioEngine() {
        try {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (AudioCtx) {
                if (!audioCtx) audioCtx = new AudioCtx();
                if (audioCtx.state === 'suspended') audioCtx.resume();
                const silentBuf = audioCtx.createBuffer(1, 1, 22050);
                const src = audioCtx.createBufferSource();
                src.buffer = silentBuf;
                src.connect(audioCtx.destination);
                src.start(0);
            }
        } catch (err) {}

        try {
            if (!sharedHtmlAudio) {
                sharedHtmlAudio = new Audio();
                sharedHtmlAudio.preload = 'auto';
                sharedHtmlAudio.setAttribute('playsinline', '');
            }
        } catch (err) {}
    }

    function stopCurrentAudio() {
        ttsRequestCounter++;
        if (activeTtsAbortController) {
            try { activeTtsAbortController.abort(); } catch (e) {}
            activeTtsAbortController = null;
        }
        if (activeBufferSource) {
            try {
                activeBufferSource.onended = null;
                activeBufferSource.stop();
                activeBufferSource.disconnect();
            } catch (e) {}
            activeBufferSource = null;
        }
        if (sharedHtmlAudio) {
            try {
                sharedHtmlAudio.pause();
                sharedHtmlAudio.currentTime = 0;
                sharedHtmlAudio.removeAttribute('src');
            } catch (e) {}
        }
        if (activeObjectUrl) {
            try { URL.revokeObjectURL(activeObjectUrl); } catch (e) {}
            activeObjectUrl = null;
        }
        if ('speechSynthesis' in window) {
            try { window.speechSynthesis.cancel(); } catch (e) {}
        }
        updateVoiceToggleIcon('idle');
    }

    function closeChatWindow() {
        const chatWindow = document.getElementById('chat-window');
        const toggleBtn = document.getElementById('chatbot-toggle-btn');
        if (!chatWindow || chatWindow.classList.contains('collapsed')) return;
        stopCurrentAudio();
        chatWindow.classList.add('collapsed');
        if (toggleBtn) toggleBtn.innerHTML = '<div class="pulse-ring"></div><i class="fa-solid fa-comments"></i>';
    }

    function bindChatbotEvents() {
        const toggleBtn = document.getElementById('chatbot-toggle-btn');
        const closeBtn = document.getElementById('chat-close-btn');
        const welcomePill = document.getElementById('chatbot-welcome-pill');
        const chatWindow = document.getElementById('chat-window');
        const form = document.getElementById('chat-input-form');
        const input = document.getElementById('chat-user-input');
        const clearBtn = document.getElementById('chat-clear-btn');
        const voiceToggle = document.getElementById('chat-voice-toggle');
        const langBtn = document.getElementById('chat-lang-btn');
        const chipsContainer = document.getElementById('quick-chips-container');

        function toggleChat() {
            const isCollapsed = chatWindow.classList.contains('collapsed');
            if (isCollapsed) {
                unlockAudioEngine();
                chatWindow.classList.remove('collapsed');
                toggleBtn.innerHTML = '<i class="fa-solid fa-xmark"></i>';
                if (welcomePill) welcomePill.style.display = 'none';
                const isDesktopPointer = window.innerWidth > 768 && window.matchMedia('(pointer: fine)').matches;
                if (isDesktopPointer) setTimeout(() => input.focus(), 180);
            } else {
                closeChatWindow();
            }
        }

        toggleBtn?.addEventListener('click', toggleChat);
        closeBtn?.addEventListener('click', closeChatWindow);

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && chatWindow && !chatWindow.classList.contains('collapsed')) {
                closeChatWindow();
            }
        });

        welcomePill?.addEventListener('click', (e) => {
            if (e.target.id === 'close-chat-pill') {
                welcomePill.style.display = 'none';
            } else {
                toggleChat();
            }
        });

        voiceToggle?.addEventListener('click', () => {
            voiceOutputEnabled = !voiceOutputEnabled;
            if (voiceOutputEnabled) {
                unlockAudioEngine();
                updateVoiceToggleIcon('idle');
            } else {
                stopCurrentAudio();
            }
        });

        langBtn?.addEventListener('click', () => {
            currentLangIndex = (currentLangIndex + 1) % VOICE_INPUT_LANGUAGES.length;
            const selected = VOICE_INPUT_LANGUAGES[currentLangIndex];
            langBtn.textContent = selected.label;
            langBtn.title = selected.title;
            if (recognition) recognition.lang = selected.code;
        });

        clearBtn?.addEventListener('click', () => {
            stopCurrentAudio();
            const msgs = document.getElementById('chat-messages');
            if (msgs) {
                msgs.innerHTML = `
                    <div class="chat-bubble bot">
                        🧹 Chat history cleared! How can I assist you with NHF or member services?
                        <span class="chat-time">${formatTime()}</span>
                    </div>`;
            }
        });

        form?.addEventListener('submit', (e) => {
            e.preventDefault();
            const text = input.value.trim();
            if (!text) return;
            if (voiceOutputEnabled) unlockAudioEngine();
            handleUserMessage(text);
            input.value = '';
        });

        chipsContainer?.addEventListener('click', (e) => {
            if (e.target.classList.contains('quick-chip')) {
                if (voiceOutputEnabled) unlockAudioEngine();
                const query = e.target.getAttribute('data-query').replace(/^[^\w\s]+/, '').trim();
                handleUserMessage(query);
            }
        });
    }

    // 3. MESSAGE HANDLING (LOCAL UI INTENTS + SECURE PYTHON CHAT & MEMBER LOOKUP)
    function getLocalUIAction(userInput) {
        if (/NHF[-\s]?\d{4}[-\s]?\d{1,6}/i.test(userInput)) return null;
        const clean = userInput.toLowerCase();
        for (const item of NHF_UI_INTENTS) {
            if (item.keywords.some((kw) => clean.includes(kw))) {
                return { text: item.answer, action: item.action };
            }
        }
        return null;
    }

    async function handleUserMessage(query) {
        stopCurrentAudio();
        appendMessage(query, 'user');
        showTypingIndicator();

        const localMatch = getLocalUIAction(query);
        if (localMatch) {
            removeTypingIndicator();
            appendMessage(localMatch.text, 'bot', localMatch.action);
            speakText(localMatch.text);
            return;
        }

        try {
            const resp = await fetch('/api/public/chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ message: query })
            });

            const rawText = await resp.text();
            let data = {};
            try {
                data = rawText ? JSON.parse(rawText) : {};
            } catch (parseErr) {
                console.error('Eva /api/public/chat returned non-JSON:', resp.status, rawText.slice(0, 200));
            }

            removeTypingIndicator();

            if (!resp.ok) {
                console.error('Eva /api/public/chat HTTP error:', resp.status, data);
                appendMessage(
                    data.detail || "I'm having a little trouble connecting right now. Please try again in a moment!",
                    'bot'
                );
                return;
            }

            let action = null;
            if (data.type === 'member_verified' && data.member) {
                action = {
                    label: '🪪 Open Verified Credential',
                    type: 'verify',
                    verifyId: data.member.member_id
                };
            } else if (data.type === 'member_not_found') {
                action = {
                    label: '🔎 Open Verification Portal',
                    type: 'verify',
                    verifyId: data.member_id || ''
                };
            }

            const replyText = data.reply || "I'm sorry, I couldn't generate a response right now.";
            appendMessage(replyText, 'bot', action);
            speakText(data.speech_text || replyText);
        } catch (err) {
            console.error('Eva chat network error:', err);
            removeTypingIndicator();
            appendMessage('Sorry, I could not connect. Please check your internet connection and try again.', 'bot');
        }
    }

    // 4. GEMINI 3.8 NEURAL VOICE PLAYBACK + AUTOMATIC BROWSER VOICE FALLBACK
    function sanitizeTextForSpeech(text) {
        return String(text || '')
            .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
            .replace(/[*_#`~•]/g, '')
            .replace(/https?:\/\/\S+/g, '')
            .replace(/\n+/g, '. ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function detectSpeechLang(text) {
        if (/[\u0980-\u09FF]/.test(text)) return 'bn-IN';
        if (/[\u0900-\u097F]/.test(text)) return 'hi-IN';
        return 'en-IN';
    }

    function base64ToUint8Array(base64Str) {
        const binaryStr = atob(base64Str);
        const bytes = new Uint8Array(binaryStr.length);
        for (let i = 0; i < binaryStr.length; i++) {
            bytes[i] = binaryStr.charCodeAt(i);
        }
        return bytes;
    }

    function hasRiffWavHeader(bytes) {
        return (
            bytes.length >= 12 &&
            bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
            bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45
        );
    }

    function wrapPcmAsWav(pcmBytes, sampleRate = 24000, numChannels = 1, bitsPerSample = 16) {
        const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
        const blockAlign = numChannels * (bitsPerSample / 8);
        const wavBuffer = new ArrayBuffer(44 + pcmBytes.length);
        const view = new DataView(wavBuffer);

        const writeAscii = (offset, str) => {
            for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
        };

        writeAscii(0, 'RIFF');
        view.setUint32(4, 36 + pcmBytes.length, true);
        writeAscii(8, 'WAVE');
        writeAscii(12, 'fmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, numChannels, true);
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, byteRate, true);
        view.setUint16(32, blockAlign, true);
        view.setUint16(34, bitsPerSample, true);
        writeAscii(36, 'data');
        view.setUint32(40, pcmBytes.length, true);

        new Uint8Array(wavBuffer, 44).set(pcmBytes);
        return new Uint8Array(wavBuffer);
    }

    function fallbackBrowserSpeak(cleanText, requestId) {
        if (!voiceOutputEnabled || requestId !== ttsRequestCounter || !('speechSynthesis' in window)) {
            updateVoiceToggleIcon('idle');
            return;
        }
        try {
            window.speechSynthesis.cancel();
            const utter = new SpeechSynthesisUtterance(cleanText);
            const targetLang = detectSpeechLang(cleanText);
            utter.lang = targetLang;
            const voices = window.speechSynthesis.getVoices() || [];
            const langPrefix = targetLang.slice(0, 2);
            const preferred =
                voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix) && /female|google|samantha|veena|lekha|kalpana|priya|tanisha|heera/i.test(v.name)) ||
                voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix));
            if (preferred) utter.voice = preferred;
            utter.onstart = () => updateVoiceToggleIcon('speaking');
            utter.onend = () => updateVoiceToggleIcon('idle');
            utter.onerror = () => updateVoiceToggleIcon('idle');
            window.speechSynthesis.speak(utter);
        } catch (err) {
            console.warn('Browser voice fallback failed:', err);
            updateVoiceToggleIcon('idle');
        }
    }

    async function playAudioBytes(audioBytes, blobMime, requestId) {
        try {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (AudioCtx) {
                if (!audioCtx) audioCtx = new AudioCtx();
                if (audioCtx.state === 'suspended') await audioCtx.resume();

                const arrayBuf = audioBytes.buffer.slice(audioBytes.byteOffset, audioBytes.byteOffset + audioBytes.byteLength);
                const decoded = await audioCtx.decodeAudioData(arrayBuf);
                if (!voiceOutputEnabled || requestId !== ttsRequestCounter) return true;

                const source = audioCtx.createBufferSource();
                source.buffer = decoded;
                source.connect(audioCtx.destination);
                activeBufferSource = source;
                updateVoiceToggleIcon('speaking');

                source.onended = () => {
                    if (activeBufferSource === source) {
                        activeBufferSource = null;
                        updateVoiceToggleIcon('idle');
                    }
                };
                source.start(0);
                return true;
            }
        } catch (webAudioErr) {
            console.warn('Web Audio fallback to HTML5 Audio:', webAudioErr);
        }

        if (!voiceOutputEnabled || requestId !== ttsRequestCounter) return true;
        const blob = new Blob([audioBytes], { type: blobMime || 'audio/wav' });
        activeObjectUrl = URL.createObjectURL(blob);
        if (!sharedHtmlAudio) sharedHtmlAudio = new Audio();
        sharedHtmlAudio.src = activeObjectUrl;
        sharedHtmlAudio.onplay = () => updateVoiceToggleIcon('speaking');
        sharedHtmlAudio.onended = () => {
            if (requestId === ttsRequestCounter) updateVoiceToggleIcon('idle');
        };
        sharedHtmlAudio.onerror = () => {
            if (requestId === ttsRequestCounter) updateVoiceToggleIcon('idle');
        };
        await sharedHtmlAudio.play();
        return true;
    }

    async function speakText(text) {
        if (!voiceOutputEnabled) return;
        const cleanText = sanitizeTextForSpeech(text);
        if (!cleanText) return;

        stopCurrentAudio();
        const requestId = ttsRequestCounter;
        activeTtsAbortController = new AbortController();
        updateVoiceToggleIcon('loading');

        try {
            const resp = await fetch('/api/public/tts', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text: cleanText }),
                signal: activeTtsAbortController.signal
            });
            if (!resp.ok) {
                const errText = await resp.text().catch(() => '');
                console.error('Eva /api/public/tts HTTP error:', resp.status, errText.slice(0, 200));
                fallbackBrowserSpeak(cleanText, requestId);
                return;
            }

            const data = await resp.json();
            if (!voiceOutputEnabled || requestId !== ttsRequestCounter) return;
            if (!data.audio_base64) {
                fallbackBrowserSpeak(cleanText, requestId);
                return;
            }

            let audioBytes = base64ToUint8Array(data.audio_base64);
            const rawMime = String(data.mime_type || 'audio/wav');
            let blobMime = rawMime.split(';')[0].trim() || 'audio/wav';

            if (!hasRiffWavHeader(audioBytes) && /l16|pcm/i.test(rawMime)) {
                const rateMatch = rawMime.match(/rate=(\d+)/i);
                const rate = rateMatch ? parseInt(rateMatch[1], 10) : 24000;
                audioBytes = wrapPcmAsWav(audioBytes, rate, 1, 16);
                blobMime = 'audio/wav';
            } else if (hasRiffWavHeader(audioBytes)) {
                blobMime = 'audio/wav';
            }

            await playAudioBytes(audioBytes, blobMime, requestId);
        } catch (err) {
            if (err && err.name === 'AbortError') return;
            console.error('Eva TTS playback error:', err);
            fallbackBrowserSpeak(cleanText, requestId);
        }
    }

    // 5. UI HELPERS & ACTION ROUTING
    function appendMessage(text, sender, action = null) {
        const container = document.getElementById('chat-messages');
        if (!container) return;

        const bubble = document.createElement('div');
        bubble.className = `chat-bubble ${sender}`;

        const formatted = escapeHtml(text)
            .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
            .replace(/`([^`]+)`/g, '<code>$1</code>')
            .replace(/\n/g, '<br>');

        bubble.innerHTML = formatted;

        if (action) {
            const actionBtn = document.createElement('button');
            actionBtn.type = 'button';
            actionBtn.className = 'chat-card-action';
            actionBtn.innerHTML = `${escapeHtml(action.label)} <i class="fa-solid fa-arrow-up-right-from-square"></i>`;
            actionBtn.addEventListener('click', () => executeChatAction(action));
            bubble.appendChild(document.createElement('br'));
            bubble.appendChild(actionBtn);
        }

        const timeSpan = document.createElement('span');
        timeSpan.className = 'chat-time';
        timeSpan.textContent = formatTime();
        bubble.appendChild(timeSpan);

        container.appendChild(bubble);
        container.scrollTop = container.scrollHeight;
    }

    function showTypingIndicator() {
        const container = document.getElementById('chat-messages');
        if (!container) return;
        const typing = document.createElement('div');
        typing.id = 'typing-indicator';
        typing.className = 'typing-indicator';
        typing.innerHTML = '<span class="typing-dot"></span><span class="typing-dot"></span><span class="typing-dot"></span>';
        container.appendChild(typing);
        container.scrollTop = container.scrollHeight;
    }

    function removeTypingIndicator() {
        document.getElementById('typing-indicator')?.remove();
    }

    function executeChatAction(action) {
        if (window.innerWidth <= 768) closeChatWindow();

        if (action.type === 'verify') {
            if (action.verifyId && typeof window.NHFVerifyMember === 'function') {
                window.NHFVerifyMember(action.verifyId);
            } else {
                window.NHFPublicNav?.openInnerPage('page-verify', true);
            }
            return;
        }

        if (action.type === 'page' && action.targetId) {
            window.NHFPublicNav?.openInnerPage(action.targetId, false);
        }
    }

    // 6. MULTILINGUAL SPEECH RECOGNITION (EN / BN / HI + iPHONE BENGALI RECORDER)
    async function toggleIosAudioRecording(micBtn, inputField, langShort) {
        if (iosRecorder && iosRecorder.state === 'recording') {
            clearTimeout(iosAutoStopTimer);
            iosRecorder.stop();
            micBtn.classList.remove('recording');
            return;
        }

        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
            alert('Voice recording is not supported in this browser. Please type your message instead.');
            return;
        }

        try {
            iosMicStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const mimeType = getBestAudioMimeType();
            iosRecorder = mimeType ? new MediaRecorder(iosMicStream, { mimeType }) : new MediaRecorder(iosMicStream);
            iosAudioChunks = [];

            iosRecorder.ondataavailable = (e) => {
                if (e.data && e.data.size > 0) iosAudioChunks.push(e.data);
            };

            iosRecorder.onstop = async () => {
                clearTimeout(iosAutoStopTimer);
                if (iosMicStream) {
                    iosMicStream.getTracks().forEach((track) => track.stop());
                    iosMicStream = null;
                }
                const actualMime = (iosRecorder.mimeType || mimeType || 'audio/mp4').split(';')[0];
                const blob = new Blob(iosAudioChunks, { type: actualMime });
                const reader = new FileReader();

                reader.onloadend = async () => {
                    const base64Audio = String(reader.result || '').split(',')[1] || '';
                    if (!base64Audio) return;
                    if (inputField) inputField.placeholder = 'Transcribing voice...';
                    try {
                        const res = await fetch('/api/public/transcribe', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                audio_base64: base64Audio,
                                mime_type: actualMime,
                                lang: langShort
                            })
                        });
                        const data = await res.json().catch(() => ({}));
                        if (data.text) {
                            handleUserMessage(data.text);
                        } else {
                            console.error('Eva /api/public/transcribe returned empty text:', res.status, data);
                        }
                    } catch (err) {
                        console.error('Transcription failed:', err);
                    } finally {
                        if (inputField) inputField.placeholder = DEFAULT_PLACEHOLDER;
                    }
                };
                reader.readAsDataURL(blob);
            };

            iosRecorder.start();
            micBtn.classList.add('recording');
            if (inputField) inputField.placeholder = 'Listening... tap mic again to send';

            iosAutoStopTimer = setTimeout(() => {
                if (iosRecorder && iosRecorder.state === 'recording') {
                    iosRecorder.stop();
                    micBtn.classList.remove('recording');
                }
            }, 12000);
        } catch (err) {
            alert('Please allow microphone access in Safari Settings to speak in Bengali.');
        }
    }

    function setupSpeechRecognition() {
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        const hasMediaRecorder = !!(navigator.mediaDevices && window.MediaRecorder);
        const micBtn = document.getElementById('chat-mic-btn');
        const langBtn = document.getElementById('chat-lang-btn');

        if ((!SpeechRecognition && !hasMediaRecorder) || !micBtn) {
            if (micBtn) micBtn.style.display = 'none';
            if (langBtn) langBtn.style.display = 'none';
            return;
        }

        if (SpeechRecognition) {
            recognition = new SpeechRecognition();
            recognition.continuous = false;
            recognition.lang = VOICE_INPUT_LANGUAGES[currentLangIndex].code;
            recognition.interimResults = false;

            recognition.onstart = () => micBtn.classList.add('recording');
            recognition.onerror = () => micBtn.classList.remove('recording');
            recognition.onend = () => micBtn.classList.remove('recording');

            recognition.onresult = (event) => {
                const transcript = event.results[0][0].transcript;
                try { recognition.stop(); } catch (e) {}
                handleUserMessage(transcript);
            };
        }

        micBtn.addEventListener('click', () => {
            if (!voiceOutputEnabled) {
                voiceOutputEnabled = true;
                updateVoiceToggleIcon('idle');
            }
            unlockAudioEngine();
            stopCurrentAudio();

            const selected = VOICE_INPUT_LANGUAGES[currentLangIndex];
            const inputField = document.getElementById('chat-user-input');

            // Use Gemini server transcription for iPhone Bengali OR browsers without SpeechRecognition
            if ((isIosDevice() && selected.short === 'bn') || !recognition) {
                toggleIosAudioRecording(micBtn, inputField, selected.short);
                return;
            }

            recognition.lang = selected.code;
            try {
                recognition.start();
            } catch (err) {
                recognition.stop();
            }
        });
    }
})();
