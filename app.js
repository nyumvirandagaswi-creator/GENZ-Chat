const SUPABASE_URL = 'https://jgzqpacipsixuzqbavrp.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_jPkj--OYtigrj_tQGttX6Q_Y7PgyyHM';

const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const TEN_MINUTES_MS = 10 * 60 * 1000;
const SESSION_STORAGE_KEY = 'genz_chat_session_phone';
const THEME_STORAGE_KEY = 'genz_chat_theme';

function getStorageKeys(phone) {
    return {
        contacts: `genz_contacts_cache_${phone}`,
        messagesPrefix: `genz_messages_cache_${phone}_`
    };
}

let authMode = 'login';
let currentUserPhone = '';
let currentUserAvatar = '';
let activeContactPhone = '';
let contacts = [];
let messages = [];
let seenMessageIds = new Set();
let seenSignalIds = new Set();
let totalUnread = 0;

let realtimeChannel = null;
let expiryTimer = null;
let presenceTimer = null;
let ringTimer = null;

let audioCtx = null;
let deferredInstallPrompt = null;
let isLoadingConversation = false;
let hasQueuedConversationLoad = false;

// Voice recording & pre-decoded AudioBuffer state
let recStream = null;
let recAudioCtx = null;
let recSource = null;
let recProcessor = null;
let recChunks = [];
let recSampleRate = 16000;
let recSeconds = 0;
let recInterval = null;
let isRecording = false;

const decodedBufferCache = new Map();
const decodingInFlight = new Map();
let activeVnSource = null;
let activeVnId = null;
let activeVnBuffer = null;
let activeVnStartedAt = 0;
let activeVnOffset = 0;
let activeVnTicker = null;

// WebRTC calling state
let peerConn = null;
let callLocalStream = null;
let remoteAudio = null;
let iceQueue = [];
let incomingCallData = null;
let activeCallPhone = '';

const RTC_CONFIG = {
    iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' }
    ],
    iceCandidatePoolSize: 8
};

// DOM elements
const authScreen = document.getElementById('authScreen');
const chatApp = document.getElementById('chatApp');
const contactsSidebar = document.getElementById('contactsSidebar');
const chatPanel = document.getElementById('chatPanel');
const backToContactsBtn = document.getElementById('backToContactsBtn');

const installAppBtn = document.getElementById('installAppBtn');
const installAppAuthBtn = document.getElementById('installAppAuthBtn');
const themeToggleAuthBtn = document.getElementById('themeToggleAuthBtn');
const themeToggleBtn = document.getElementById('themeToggleBtn');

const tabLogin = document.getElementById('tabLogin');
const tabSignup = document.getElementById('tabSignup');
const authForm = document.getElementById('authForm');
const authPhoneInput = document.getElementById('authPhone');
const authPasswordInput = document.getElementById('authPassword');
const authSubmitBtn = document.getElementById('authSubmitBtn');
const authHint = document.getElementById('authHint');

const currentUserLabel = document.getElementById('currentUserLabel');
const currentUserAvatarImg = document.getElementById('currentUserAvatarImg');
const currentUserAvatarFallback = document.getElementById('currentUserAvatarFallback');
const avatarFileInput = document.getElementById('avatarFileInput');
const logoutBtn = document.getElementById('logoutBtn');

const addContactForm = document.getElementById('addContactForm');
const newContactNameInput = document.getElementById('newContactName');
const newContactPhoneInput = document.getElementById('newContactPhone');
const contactSearch = document.getElementById('contactSearch');
const contactsList = document.getElementById('contactsList');

const activeChatAvatarImg = document.getElementById('activeChatAvatarImg');
const activeChatAvatarFallback = document.getElementById('activeChatAvatarFallback');
const activeChatTitle = document.getElementById('activeChatTitle');
const activeChatSubtitle = document.getElementById('activeChatSubtitle');
const callContactBtn = document.getElementById('callContactBtn');
const callBanner = document.getElementById('callBanner');
const callStatusText = document.getElementById('callStatusText');
const acceptCallBtn = document.getElementById('acceptCallBtn');
const hangupCallBtn = document.getElementById('hangupCallBtn');

const messagesFeed = document.getElementById('messagesFeed');
const messageForm = document.getElementById('messageForm');
const attachmentFileInput = document.getElementById('attachmentFileInput');
const attachBtn = document.getElementById('attachBtn');
const voiceRecordBtn = document.getElementById('voiceRecordBtn');
const messageInput = document.getElementById('messageInput');
const sendMessageBtn = document.getElementById('sendMessageBtn');

// Service Worker & PWA install prompt
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
}

function setInstallPromptVisible(visible) {
    if (installAppBtn) installAppBtn.style.display = visible ? 'inline-flex' : 'none';
    if (installAppAuthBtn) installAppAuthBtn.style.display = visible ? 'inline-flex' : 'none';
}

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    setInstallPromptVisible(true);
});

async function promptInstall() {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice.catch(() => {});
    deferredInstallPrompt = null;
    setInstallPromptVisible(false);
}

if (installAppBtn) installAppBtn.addEventListener('click', promptInstall);
if (installAppAuthBtn) installAppAuthBtn.addEventListener('click', promptInstall);

window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    setInstallPromptVisible(false);
});

function getAudioContext() {
    try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return null;
        if (!audioCtx) audioCtx = new Ctx();
        if (audioCtx.state === 'suspended') {
            audioCtx.resume().catch(() => {});
        }
        return audioCtx;
    } catch (_) {
        return null;
    }
}

document.addEventListener('pointerdown', () => {
    getAudioContext();
}, { passive: true });

function playSoftChime() {
    try {
        const ctx = getAudioContext();
        if (!ctx) return;

        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(520, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(680, ctx.currentTime + 0.08);

        gain.gain.setValueAtTime(0.04, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.09);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.09);
    } catch (_) {}
}

function playAlertTone() {
    try {
        const ctx = getAudioContext();
        if (!ctx) return;

        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(880, now);
        osc.frequency.setValueAtTime(1046, now + 0.11);
        osc.frequency.exponentialRampToValueAtTime(740, now + 0.28);

        gain.gain.setValueAtTime(0.14, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.3);
    } catch (_) {}
}

function playRingPulse() {
    try {
        const ctx = getAudioContext();
        if (!ctx) return;

        const now = ctx.currentTime;
        const oscA = ctx.createOscillator();
        const oscB = ctx.createOscillator();
        const gain = ctx.createGain();

        oscA.type = 'sine';
        oscB.type = 'sine';
        oscA.frequency.setValueAtTime(440, now);
        oscB.frequency.setValueAtTime(480, now);

        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);

        oscA.connect(gain);
        oscB.connect(gain);
        gain.connect(ctx.destination);

        oscA.start(now);
        oscB.start(now);
        oscA.stop(now + 0.65);
        oscB.stop(now + 0.65);
    } catch (_) {}
}

function startRingLoop() {
    stopRingLoop();
    playRingPulse();
    ringTimer = setInterval(playRingPulse, 1500);
}

function stopRingLoop() {
    if (ringTimer) {
        clearInterval(ringTimer);
        ringTimer = null;
    }
}

function setUnreadTitle(count) {
    totalUnread = count;
    document.title = count > 0 ? `(${count}) GENZ Chat` : 'GENZ Chat';
}

async function notifyUser(title, body) {
    if (!('Notification' in window)) return;
    if (Notification.permission === 'default') {
        await Notification.requestPermission().catch(() => {});
    }
    if (Notification.permission !== 'granted') return;

    try {
        if ('serviceWorker' in navigator && navigator.serviceWorker.ready) {
            const reg = await navigator.serviceWorker.ready;
            if (reg && typeof reg.showNotification === 'function') {
                await reg.showNotification(title, {
                    body,
                    tag: 'genz-chat-alert',
                    renotify: true,
                    vibrate: [200, 100, 200]
                });
                return;
            }
        }
    } catch (_) {}

    try {
        new Notification(title, { body });
    } catch (_) {}
}

async function triggerIncomingAlert(senderPhone, text) {
    const viewingChatNow =
        !document.hidden &&
        document.visibilityState === 'visible' &&
        activeContactPhone === senderPhone;

    if (viewingChatNow) {
        playSoftChime();
        return;
    }

    playAlertTone();
    const peer = contacts.find((c) => c.phone === senderPhone);
    const label = `GENZ Chat • ${peer ? peer.name : senderPhone}`;
    await notifyUser(label, text);
}

function applyThemeMode(mode) {
    const isLight = mode === 'light';
    document.body.classList.toggle('theme-light', isLight);
    document.body.classList.toggle('theme-dark', !isLight);
    localStorage.setItem(THEME_STORAGE_KEY, isLight ? 'light' : 'dark');
    if (themeToggleBtn) themeToggleBtn.textContent = isLight ? 'Dark' : 'Light';
    if (themeToggleAuthBtn) themeToggleAuthBtn.textContent = isLight ? 'Dark Mode' : 'Light Mode';
}

function toggleThemeMode() {
    const current = localStorage.getItem(THEME_STORAGE_KEY) || 'dark';
    applyThemeMode(current === 'dark' ? 'light' : 'dark');
}

if (themeToggleBtn) themeToggleBtn.addEventListener('click', toggleThemeMode);
if (themeToggleAuthBtn) themeToggleAuthBtn.addEventListener('click', toggleThemeMode);
applyThemeMode(localStorage.getItem(THEME_STORAGE_KEY) || 'dark');

function cleanPhone(raw) {
    return String(raw || '').replace(/[^\d+]/g, '').trim();
}

function cleanName(raw) {
    return String(raw || '').replace(/\s+/g, ' ').trim();
}

function initialsOf(text) {
    const str = String(text || '').trim();
    if (!str) return 'G';
    const first = str.charAt(0);
    if (first === '0' || /\d/.test(first)) return 'G';
    return first.toUpperCase();
}

function isOnlineFresh(lastSeenIso) {
    if (!lastSeenIso) return false;
    const ms = new Date(lastSeenIso).getTime();
    if (Number.isNaN(ms)) return false;
    return (Date.now() - ms) <= 55000;
}

function formatSeenLabel(lastSeenIso) {
    if (!lastSeenIso) return 'Last seen recently';
    const dt = new Date(lastSeenIso);
    if (Number.isNaN(dt.getTime())) return 'Last seen recently';

    const now = new Date();
    const sameDay =
        dt.getFullYear() === now.getFullYear() &&
        dt.getMonth() === now.getMonth() &&
        dt.getDate() === now.getDate();

    const clock = dt.toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
    });

    if (sameDay) return `Last seen today at ${clock}`;
    const day = dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return `Last seen ${day} at ${clock}`;
}

function presenceSummary(contact) {
    if (!contact) return '';
    if (contact.isOnline) return 'Online';
    return formatSeenLabel(contact.lastSeen);
}

function paintAvatar(imgEl, fallbackEl, avatarUrl, label) {
    if (!imgEl || !fallbackEl) return;
    if (avatarUrl) {
        imgEl.src = avatarUrl;
        imgEl.style.display = 'inline-block';
        fallbackEl.style.display = 'none';
    } else {
        imgEl.removeAttribute('src');
        imgEl.style.display = 'none';
        fallbackEl.textContent = initialsOf(label);
        fallbackEl.style.display = 'inline-flex';
    }
}

function shrinkAvatar(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const img = new Image();
            img.onload = () => {
                const maxEdge = 160;
                let w = img.width;
                let h = img.height;
                if (w > h && w > maxEdge) {
                    h = Math.round((h * maxEdge) / w);
                    w = maxEdge;
                } else if (h >= w && h > maxEdge) {
                    w = Math.round((w * maxEdge) / h);
                    h = maxEdge;
                }
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, w, h);
                resolve(canvas.toDataURL('image/jpeg', 0.72));
            };
            img.onerror = reject;
            img.src = String(reader.result || '');
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

function shrinkPhoto(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const img = new Image();
            img.onload = () => {
                const maxEdge = 900;
                let w = img.width;
                let h = img.height;
                if (w > h && w > maxEdge) {
                    h = Math.round((h * maxEdge) / w);
                    w = maxEdge;
                } else if (h >= w && h > maxEdge) {
                    w = Math.round((w * maxEdge) / h);
                    h = maxEdge;
                }
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, w, h);
                resolve(canvas.toDataURL('image/jpeg', 0.75));
            };
            img.onerror = reject;
            img.src = String(reader.result || '');
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

function isMobileScreen() {
    return window.innerWidth <= 768;
}

function openContactsPane() {
    activeContactPhone = '';
    if (isMobileScreen()) {
        contactsSidebar.style.display = 'flex';
        chatPanel.style.display = 'none';
        backToContactsBtn.style.display = 'none';
    } else {
        contactsSidebar.style.display = 'flex';
        chatPanel.style.display = 'flex';
        backToContactsBtn.style.display = 'none';
    }
    syncControlsState();
    drawContactsList(contactSearch ? contactSearch.value.trim() : '');
}

function openChatPane() {
    if (isMobileScreen()) {
        contactsSidebar.style.display = 'none';
        chatPanel.style.display = 'flex';
        backToContactsBtn.style.display = 'inline-flex';
    } else {
        contactsSidebar.style.display = 'flex';
        chatPanel.style.display = 'flex';
        backToContactsBtn.style.display = 'none';
    }
    syncControlsState();
}

function syncControlsState() {
    const active = Boolean(activeContactPhone);
    messageInput.disabled = !active;
    sendMessageBtn.disabled = !active;
    attachBtn.disabled = !active;
    voiceRecordBtn.disabled = !active;
    callContactBtn.disabled = !active;
}

backToContactsBtn.addEventListener('click', openContactsPane);

window.addEventListener('resize', () => {
    if (chatApp.style.display === 'none') return;
    if (activeContactPhone) {
        openChatPane();
    } else {
        openContactsPane();
    }
});

async function updatePresence(online) {
    if (!currentUserPhone) return;
    const state = Boolean(online) && navigator.onLine;
    await supabaseClient
        .from('genz_accounts')
        .update({
            is_online: state,
            last_seen: new Date().toISOString()
        })
        .eq('phone_number', currentUserPhone);
}

function beginPresenceLoop() {
    if (presenceTimer) clearInterval(presenceTimer);
    updatePresence(true);

    presenceTimer = setInterval(async () => {
        if (!currentUserPhone) return;
        await updatePresence(true);
        await refreshContactsAndReceipts();
    }, 20000);
}

window.addEventListener('online', async () => {
    if (!currentUserPhone) return;
    await updatePresence(true);
    await fetchContacts();
    if (activeContactPhone) await fetchMessages();
});

window.addEventListener('offline', async () => {
    if (!currentUserPhone) return;
    await supabaseClient
        .from('genz_accounts')
        .update({ is_online: false })
        .eq('phone_number', currentUserPhone);
    await refreshContactsAndReceipts();
});

document.addEventListener('visibilitychange', async () => {
    if (!currentUserPhone) return;
    await updatePresence(true);
    if (!document.hidden && activeContactPhone) {
        await fetchMessages();
        await fetchContacts();
    }
});

window.addEventListener('beforeunload', () => {
    if (!currentUserPhone) return;
    updatePresence(false);
});

tabLogin.addEventListener('click', () => {
    authMode = 'login';
    tabLogin.classList.add('active');
    tabSignup.classList.remove('active');
    authSubmitBtn.textContent = 'Log In';
    authHint.innerHTML = "Don't have an account yet? Switch to <strong>Create Account</strong>.";
});

tabSignup.addEventListener('click', () => {
    authMode = 'signup';
    tabSignup.classList.add('active');
    tabLogin.classList.remove('active');
    authSubmitBtn.textContent = 'Create Account';
    authHint.innerHTML = 'Create an account using your <strong>Phone Number</strong> and <strong>Password</strong>.';
});

authForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const phone = cleanPhone(authPhoneInput.value);
    const password = authPasswordInput.value;

    if (!phone || !password) return;

    authSubmitBtn.disabled = true;
    const prevText = authSubmitBtn.textContent;
    authSubmitBtn.textContent = 'Please wait...';

    try {
        if (authMode === 'signup') {
            const { data: exists, error: checkErr } = await supabaseClient
                .from('genz_accounts')
                .select('phone_number')
                .eq('phone_number', phone)
                .maybeSingle();

            if (checkErr) throw checkErr;
            if (exists) {
                alert('This phone number already has an account. Please use Log In.');
                return;
            }

            const { error: insErr } = await supabaseClient
                .from('genz_accounts')
                .insert([{
                    phone_number: phone,
                    password,
                    is_online: navigator.onLine,
                    last_seen: new Date().toISOString()
                }]);

            if (insErr) throw insErr;
            await startSession(phone);
        } else {
            const { data: acc, error: loginErr } = await supabaseClient
                .from('genz_accounts')
                .select('phone_number, password, avatar_url')
                .eq('phone_number', phone)
                .maybeSingle();

            if (loginErr) throw loginErr;
            if (!acc) {
                alert('No account found for this phone number. Please click Create Account.');
                return;
            }
            if (acc.password !== password) {
                alert('Incorrect password. Please try again.');
                return;
            }

            currentUserAvatar = acc.avatar_url || '';
            await startSession(phone);
        }
    } catch (err) {
        alert('Authentication error: ' + err.message);
    } finally {
        authSubmitBtn.disabled = false;
        authSubmitBtn.textContent = prevText;
    }
});

async function loadOwnProfile() {
    const { data } = await supabaseClient
        .from('genz_accounts')
        .select('avatar_url')
        .eq('phone_number', currentUserPhone)
        .maybeSingle();

    currentUserAvatar = data?.avatar_url || '';
    paintAvatar(currentUserAvatarImg, currentUserAvatarFallback, currentUserAvatar, 'G');
}

avatarFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || !currentUserPhone) return;

    try {
        const dataUrl = await shrinkAvatar(file);
        const { error } = await supabaseClient
            .from('genz_accounts')
            .update({ avatar_url: dataUrl })
            .eq('phone_number', currentUserPhone);

        if (error) {
            alert('Failed to update profile picture: ' + error.message);
            return;
        }

        currentUserAvatar = dataUrl;
        paintAvatar(currentUserAvatarImg, currentUserAvatarFallback, currentUserAvatar, 'G');
        await fetchContacts();
    } catch (_) {
        alert('Could not process that image. Please choose another one.');
    } finally {
        avatarFileInput.value = '';
    }
});

function loadCachedContacts(phone) {
    try {
        const keys = getStorageKeys(phone);
        const raw = localStorage.getItem(keys.contacts);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
            contacts = parsed;
            const sum = contacts.reduce((acc, item) => acc + (item.unreadCount || 0), 0);
            setUnreadTitle(sum);
            drawContactsList(contactSearch ? contactSearch.value.trim() : '');
        }
    } catch (_) {}
}

function saveCachedContacts(phone, list) {
    try {
        const keys = getStorageKeys(phone);
        localStorage.setItem(keys.contacts, JSON.stringify(list));
    } catch (_) {}
}

function loadCachedMessages(phone, peerPhone) {
    try {
        const keys = getStorageKeys(phone);
        const raw = localStorage.getItem(`${keys.messagesPrefix}${peerPhone}`);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
            messages = parsed;
            drawMessagesFeed();
        }
    } catch (_) {}
}

function saveCachedMessages(phone, peerPhone, list) {
    try {
        const keys = getStorageKeys(phone);
        const cleanList = list
            .filter((m) => !m.is_call_signal && !String(m.id).startsWith('temp_'))
            .slice(-40);
        localStorage.setItem(`${keys.messagesPrefix}${peerPhone}`, JSON.stringify(cleanList));
    } catch (_) {}
}

async function startSession(phone) {
    currentUserPhone = phone;
    localStorage.setItem(SESSION_STORAGE_KEY, phone);
    currentUserLabel.textContent = phone;
    paintAvatar(currentUserAvatarImg, currentUserAvatarFallback, currentUserAvatar, 'G');
    authScreen.style.display = 'none';
    chatApp.style.display = 'flex';
    authForm.reset();

    loadCachedContacts(phone);
    openContactsPane();

    if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
    }

    await updatePresence(true);
    await Promise.all([
        loadOwnProfile(),
        fetchContacts()
    ]);
    beginPresenceLoop();
    connectRealtimeChannel();
    beginExpiryLoop();
}

logoutBtn.addEventListener('click', async () => {
    teardownCall();
    finishVoiceRecording(false);
    await updatePresence(false);
    localStorage.removeItem(SESSION_STORAGE_KEY);
    if (realtimeChannel) supabaseClient.removeChannel(realtimeChannel);
    if (expiryTimer) clearInterval(expiryTimer);
    if (presenceTimer) clearInterval(presenceTimer);

    currentUserPhone = '';
    currentUserAvatar = '';
    activeContactPhone = '';
    contacts = [];
    messages = [];
    decodedBufferCache.clear();
    decodingInFlight.clear();
    setUnreadTitle(0);

    syncControlsState();
    backToContactsBtn.style.display = 'none';
    paintAvatar(activeChatAvatarImg, activeChatAvatarFallback, '', '?');
    activeChatTitle.textContent = 'Select a saved contact to start chatting';
    activeChatSubtitle.textContent = '';
    messagesFeed.innerHTML = '<div class="empty-state">Select a contact from Saved Contacts on the left or add a new one above.</div>';

    chatApp.style.display = 'none';
    authScreen.style.display = 'block';
});
async function fetchContacts() {
    if (!currentUserPhone) return;

    const { data: savedRows, error } = await supabaseClient
        .from('genz_contacts')
        .select('contact_phone, contact_name')
        .eq('owner_phone', currentUserPhone)
        .order('created_at', { ascending: false });

    if (error || !savedRows) return;

    const map = new Map();
    const phones = [];

    savedRows.forEach((row) => {
        if (row.contact_phone && row.contact_phone !== currentUserPhone && !map.has(row.contact_phone)) {
            const clean = cleanName(row.contact_name);
            map.set(row.contact_phone, {
                phone: row.contact_phone,
                name: clean || row.contact_phone,
                avatarUrl: '',
                isOnline: false,
                lastSeen: null,
                unreadCount: 0,
                lastActivityMs: 0
            });
            phones.push(row.contact_phone);
        }
    });

    if (phones.length === 0) {
        contacts = [];
        saveCachedContacts(currentUserPhone, contacts);
        setUnreadTitle(0);
        drawContactsList(contactSearch ? contactSearch.value.trim() : '');
        return;
    }

    const [accountsRes, msgsRes] = await Promise.all([
        supabaseClient
            .from('genz_accounts')
            .select('phone_number, avatar_url, is_online, last_seen')
            .in('phone_number', phones),
        supabaseClient
            .from('genz_messages')
            .select('id, sender_phone, receiver_phone, created_at, read_at, opened_at, is_call_signal')
            .or(`sender_phone.eq.${currentUserPhone},receiver_phone.eq.${currentUserPhone}`)
            .order('created_at', { ascending: false })
            .limit(200)
    ]);

    if (accountsRes.data) {
        accountsRes.data.forEach((acc) => {
            const c = map.get(acc.phone_number);
            if (c) {
                c.avatarUrl = acc.avatar_url || '';
                c.isOnline = Boolean(acc.is_online) && isOnlineFresh(acc.last_seen);
                c.lastSeen = acc.last_seen || null;
            }
        });
    }

    if (msgsRes.data) {
        msgsRes.data.forEach((m) => {
            if (m.is_call_signal) return;
            const peer = m.sender_phone === currentUserPhone ? m.receiver_phone : m.sender_phone;
            const c = map.get(peer);
            if (!c) return;

            const ts = new Date(m.created_at).getTime() || 0;
            if (ts > c.lastActivityMs) {
                c.lastActivityMs = ts;
            }

            const unread =
                m.receiver_phone === currentUserPhone &&
                peer !== activeContactPhone &&
                !m.read_at &&
                !m.opened_at;

            if (unread) {
                c.unreadCount += 1;
            }
        });
    }

    contacts = Array.from(map.values()).sort((a, b) => {
        if (b.lastActivityMs !== a.lastActivityMs) {
            return b.lastActivityMs - a.lastActivityMs;
        }
        return a.name.localeCompare(b.name);
    });

    saveCachedContacts(currentUserPhone, contacts);

    const unreadTotal = contacts.reduce((acc, item) => acc + (item.unreadCount || 0), 0);
    setUnreadTitle(unreadTotal);

    drawContactsList(contactSearch ? contactSearch.value.trim() : '');
    syncChatHeader();
}

async function refreshContactsAndReceipts() {
    await fetchContacts();
    syncMessageReceipts();
}

function syncChatHeader() {
    if (!activeContactPhone) return;
    const found = contacts.find((c) => c.phone === activeContactPhone);
    const title = found ? found.name : activeContactPhone;
    const seen = presenceSummary(found);

    paintAvatar(activeChatAvatarImg, activeChatAvatarFallback, found?.avatarUrl || '', title);
    activeChatTitle.textContent = title;
    activeChatSubtitle.textContent = seen
        ? `${activeContactPhone} • ${seen}`
        : `${activeContactPhone} • Opened items auto-delete after 10 minutes`;
}

addContactForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = cleanName(newContactNameInput ? newContactNameInput.value : '');
    const phone = cleanPhone(newContactPhoneInput.value);

    if (!phone) return;
    if (phone === currentUserPhone) {
        alert('You cannot add your own phone number as a contact.');
        return;
    }

    const saveBtn = document.getElementById('addContactBtn');
    if (saveBtn) saveBtn.disabled = true;

    const { error } = await supabaseClient
        .from('genz_contacts')
        .upsert(
            [{
                owner_phone: currentUserPhone,
                contact_phone: phone,
                contact_name: name || phone
            }],
            { onConflict: 'owner_phone,contact_phone' }
        );

    if (saveBtn) saveBtn.disabled = false;

    if (error) {
        alert('Failed to save contact: ' + error.message);
        return;
    }

    if (newContactNameInput) newContactNameInput.value = '';
    newContactPhoneInput.value = '';
    await fetchContacts();
    await chooseContact(phone);
});

if (contactSearch) {
    contactSearch.addEventListener('input', (e) => {
        drawContactsList(e.target.value.trim());
    });
}

function drawContactsList(filter = '') {
    contactsList.innerHTML = '';
    const q = filter.toLowerCase();

    const list = contacts.filter((c) =>
        c.phone.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q)
    );

    if (list.length === 0) {
        contactsList.innerHTML = '<li class="contact-item"><span class="contact-tag">No saved contacts yet. Add a name and number above.</span></li>';
        return;
    }

    list.forEach((c) => {
        const li = document.createElement('li');
        li.className = `contact-item ${c.phone === activeContactPhone ? 'active' : ''}`;

        const avatarHtml = c.avatarUrl
            ? `<img src="${c.avatarUrl}" alt="${escapeHtml(c.name)}" class="contact-avatar-img">`
            : `<span class="contact-avatar-fallback">${escapeHtml(initialsOf(c.name))}</span>`;

        const seenText = c.isOnline ? 'Online' : formatSeenLabel(c.lastSeen);
        const badgeHtml = c.unreadCount > 0 && c.phone !== activeContactPhone
            ? `<span class="unread-badge">${c.unreadCount}</span>`
            : '';

        li.innerHTML = `
            <div class="contact-left">
                ${avatarHtml}
                <div class="contact-meta">
                    <strong class="contact-title">${escapeHtml(c.name)}</strong>
                    <small class="contact-sub">${escapeHtml(c.phone)} • ${escapeHtml(seenText)}</small>
                </div>
            </div>
            <div class="contact-right">
                ${badgeHtml}
                <span class="contact-tag">${c.isOnline ? '●' : 'Chat'}</span>
            </div>
        `;
        li.addEventListener('click', () => chooseContact(c.phone));
        contactsList.appendChild(li);
    });
}

async function chooseContact(phone) {
    activeContactPhone = phone;

    contacts = contacts.map((c) =>
        c.phone === phone ? { ...c, unreadCount: 0 } : c
    );
    saveCachedContacts(currentUserPhone, contacts);

    const unreadTotal = contacts.reduce((acc, item) => acc + (item.unreadCount || 0), 0);
    setUnreadTitle(unreadTotal);

    syncControlsState();
    messageInput.focus();

    syncChatHeader();
    drawContactsList(contactSearch ? contactSearch.value.trim() : '');
    openChatPane();
    loadCachedMessages(currentUserPhone, phone);

    await fetchMessages();
    await fetchContacts();
}

async function fetchMessages() {
    if (!activeContactPhone) return;
    if (isLoadingConversation) {
        hasQueuedConversationLoad = true;
        return;
    }

    isLoadingConversation = true;
    const peerPhone = activeContactPhone;
    syncControlsState();

    try {
        const { data, error } = await supabaseClient
            .from('genz_messages')
            .select('*')
            .or(
                `and(sender_phone.eq.${currentUserPhone},receiver_phone.eq.${peerPhone}),and(sender_phone.eq.${peerPhone},receiver_phone.eq.${currentUserPhone})`
            )
            .order('created_at', { ascending: true })
            .limit(80);

        if (error) {
            console.error(error.message);
            return;
        }

        if (activeContactPhone !== peerPhone) return;

        const nowMs = Date.now();
        const freshRows = [];
        const expiredIds = [];
        const markOpenedRows = [];

        for (const row of (data || [])) {
            if (row.is_call_signal) continue;

            if (row.expires_at && new Date(row.expires_at).getTime() <= nowMs) {
                expiredIds.push(row.id);
                continue;
            }

            if (row.receiver_phone === currentUserPhone && !document.hidden && (!row.expires_at || !row.read_at)) {
                const openedAt = row.opened_at || new Date(nowMs).toISOString();
                const expiresAt = row.expires_at || new Date(nowMs + TEN_MINUTES_MS).toISOString();
                const readAt = row.read_at || new Date(nowMs).toISOString();

                row.opened_at = openedAt;
                row.expires_at = expiresAt;
                row.read_at = readAt;

                markOpenedRows.push({
                    id: row.id,
                    opened_at: openedAt,
                    expires_at: expiresAt,
                    read_at: readAt
                });
            }

            freshRows.push(row);
        }

        const pendingTemp = messages.filter((m) =>
            String(m.id).startsWith('temp_') &&
            m.sender_phone === currentUserPhone &&
            m.receiver_phone === peerPhone &&
            !freshRows.some((dbRow) =>
                dbRow.message_text === m.message_text &&
                Math.abs(new Date(dbRow.created_at).getTime() - new Date(m.created_at).getTime()) < 15000
            )
        );

        messages = [...freshRows, ...pendingTemp];
        saveCachedMessages(currentUserPhone, peerPhone, freshRows);
        drawMessagesFeed();

        if (expiredIds.length > 0) {
            await supabaseClient.from('genz_messages').delete().in('id', expiredIds);
        }

        if (markOpenedRows.length > 0) {
            const ids = markOpenedRows.map((x) => x.id);
            await supabaseClient
                .from('genz_messages')
                .update({
                    opened_at: markOpenedRows[0].opened_at,
                    expires_at: markOpenedRows[0].expires_at,
                    read_at: markOpenedRows[0].read_at
                })
                .in('id', ids);
        }
    } finally {
        isLoadingConversation = false;
        if (hasQueuedConversationLoad) {
            hasQueuedConversationLoad = false;
            fetchMessages();
        }
    }
}

messageForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = messageInput.value.trim();
    if (!text || !activeContactPhone) return;

    const peer = activeContactPhone;
    const tempId = `temp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const nowIso = new Date().toISOString();

    const optimistic = {
        id: tempId,
        sender_phone: currentUserPhone,
        receiver_phone: peer,
        message_text: text,
        created_at: nowIso,
        delivered_at: nowIso
    };

    messages = [...messages, optimistic];
    drawMessagesFeed();

    messageInput.value = '';
    messageInput.focus();

    const { data: savedRow, error } = await supabaseClient
        .from('genz_messages')
        .insert([{
            sender_phone: currentUserPhone,
            receiver_phone: peer,
            message_text: text,
            delivered_at: nowIso
        }])
        .select('*')
        .maybeSingle();

    if (error) {
        messages = messages.filter((m) => m.id !== tempId);
        drawMessagesFeed();
        alert('Failed to send message: ' + error.message);
        return;
    }

    if (savedRow && activeContactPhone === peer) {
        messages = messages.map((m) => (m.id === tempId ? savedRow : m));
        saveCachedMessages(currentUserPhone, peer, messages);
        drawMessagesFeed();
    }

    fetchContacts();
});

attachBtn.addEventListener('click', () => {
    if (!activeContactPhone) return;
    attachmentFileInput.click();
});

attachmentFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || !activeContactPhone) return;

    const peer = activeContactPhone;

    try {
        let payload = '';
        let mime = file.type || 'application/octet-stream';

        if (file.type && file.type.startsWith('image/')) {
            payload = await shrinkPhoto(file);
            mime = 'image/jpeg';
        } else {
            if (file.size > 1500000) {
                alert('Please choose a document smaller than 1.5 MB so chat stays fast.');
                return;
            }
            payload = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result || ''));
                reader.onerror = reject;
                reader.readAsDataURL(file);
            });
        }

        const tempId = `temp_file_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const nowIso = new Date().toISOString();

        const optimisticFile = {
            id: tempId,
            sender_phone: currentUserPhone,
            receiver_phone: peer,
            message_text: file.name,
            file_data: payload,
            file_name: file.name,
            file_type: mime,
            created_at: nowIso,
            delivered_at: nowIso
        };

        messages = [...messages, optimisticFile];
        drawMessagesFeed();

        const { data: savedFile, error } = await supabaseClient
            .from('genz_messages')
            .insert([{
                sender_phone: currentUserPhone,
                receiver_phone: peer,
                message_text: file.name,
                file_data: payload,
                file_name: file.name,
                file_type: mime,
                delivered_at: nowIso
            }])
            .select('*')
            .maybeSingle();

        if (error) {
            messages = messages.filter((m) => m.id !== tempId);
            drawMessagesFeed();
            alert('Failed to send file: ' + error.message);
            return;
        }

        if (savedFile && activeContactPhone === peer) {
            messages = messages.map((m) => (m.id === tempId ? savedFile : m));
            saveCachedMessages(currentUserPhone, peer, messages);
            drawMessagesFeed();
        }

        fetchContacts();
    } catch (_) {
        alert('Could not attach this file.');
    } finally {
        attachmentFileInput.value = '';
    }
});

function buildWavDataUrl(chunks, inputRate, targetRate = 16000) {
    let total = 0;
    for (const part of chunks) total += part.length;
    if (total === 0) return '';

    const merged = new Float32Array(total);
    let cursor = 0;
    for (const part of chunks) {
        merged.set(part, cursor);
        cursor += part.length;
    }

    let pcm = merged;
    const rate = Math.min(inputRate || targetRate, targetRate);
    if (inputRate && inputRate > rate) {
        const ratio = inputRate / rate;
        const len = Math.floor(merged.length / ratio);
        const resampled = new Float32Array(len);
        for (let i = 0; i < len; i++) {
            resampled[i] = merged[Math.floor(i * ratio)];
        }
        pcm = resampled;
    }

    const buf = new ArrayBuffer(44 + pcm.length * 2);
    const view = new DataView(buf);

    function writeAscii(pos, str) {
        for (let i = 0; i < str.length; i++) {
            view.setUint8(pos + i, str.charCodeAt(i));
        }
    }

    writeAscii(0, 'RIFF');
    view.setUint32(4, 36 + pcm.length * 2, true);
    writeAscii(8, 'WAVE');
    writeAscii(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeAscii(36, 'data');
    view.setUint32(40, pcm.length * 2, true);

    let offset = 44;
    for (let i = 0; i < pcm.length; i++) {
        const s = Math.max(-1, Math.min(1, pcm[i]));
        const sample = s < 0 ? s * 0x8000 : s * 0x7fff;
        view.setInt16(offset, sample, true);
        offset += 2;
    }

    const bytes = new Uint8Array(buf);
    let bin = '';
    const block = 8192;
    for (let i = 0; i < bytes.length; i += block) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + block));
    }

    return 'data:audio/wav;base64,' + btoa(bin);
}

function formatSec(sec) {
    const clean = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(clean / 60);
    const s = clean % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
}

function resetVnRowUi(msgId, dur = 0) {
    const el = messagesFeed.querySelector(`[data-vn-id="${msgId}"]`);
    if (!el) return;
    const btn = el.querySelector('.vn-play-btn');
    const seek = el.querySelector('.vn-seek');
    const time = el.querySelector('.vn-time');
    if (btn && !btn.disabled) btn.textContent = 'Play';
    if (seek) seek.value = '0';
    if (time) time.textContent = `0:00 / ${formatSec(dur)}`;
}

function haltVoicePlayback(resetUi = true) {
    if (activeVnTicker) {
        clearInterval(activeVnTicker);
        activeVnTicker = null;
    }
    const prevId = activeVnId;
    const prevDur = activeVnBuffer ? activeVnBuffer.duration : 0;

    if (activeVnSource) {
        try {
            activeVnSource.onended = null;
            activeVnSource.stop();
            activeVnSource.disconnect();
        } catch (_) {}
        activeVnSource = null;
    }

    activeVnId = null;
    activeVnBuffer = null;
    activeVnStartedAt = 0;
    activeVnOffset = 0;

    if (prevId && resetUi) {
        resetVnRowUi(prevId, prevDur);
    }
}

function decodeVoiceBuffer(msgId, dataUrl) {
    if (!msgId || !dataUrl) return Promise.resolve(null);
    if (decodedBufferCache.has(msgId)) {
        return Promise.resolve(decodedBufferCache.get(msgId));
    }
    if (decodingInFlight.has(msgId)) {
        return decodingInFlight.get(msgId);
    }

    const task = (async () => {
        try {
            const b64 = dataUrl.split(',')[1];
            if (!b64) return null;

            const raw = atob(b64);
            const arr = new Uint8Array(raw.length);
            for (let i = 0; i < raw.length; i++) {
                arr[i] = raw.charCodeAt(i);
            }

            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (!Ctx) return null;
            const ctx = audioCtx || new Ctx();
            if (!audioCtx) audioCtx = ctx;

            const audioBuf = await ctx.decodeAudioData(arr.buffer.slice(0));
            decodedBufferCache.set(msgId, audioBuf);
            return audioBuf;
        } catch (_) {
            return null;
        } finally {
            decodingInFlight.delete(msgId);
        }
    })();

    decodingInFlight.set(msgId, task);
    return task;
}

function playDecodedVoice(msgId, audioBuf, startSec) {
    const ctx = getAudioContext();
    if (!ctx || !audioBuf) return;

    const safeStart = Math.max(0, Math.min(startSec || 0, Math.max(0, audioBuf.duration - 0.05)));
    haltVoicePlayback(false);

    const src = ctx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(ctx.destination);

    activeVnSource = src;
    activeVnId = msgId;
    activeVnBuffer = audioBuf;
    activeVnOffset = safeStart;
    activeVnStartedAt = ctx.currentTime;

    const row = messagesFeed.querySelector(`[data-vn-id="${msgId}"]`);
    const btn = row?.querySelector('.vn-play-btn');
    const seek = row?.querySelector('.vn-seek');
    const time = row?.querySelector('.vn-time');
    if (btn) {
        btn.disabled = false;
        btn.textContent = 'Stop';
    }

    src.onended = () => {
        if (activeVnSource === src) {
            haltVoicePlayback(true);
        }
    };

    src.start(0, safeStart);

    activeVnTicker = setInterval(() => {
        if (!activeVnBuffer || activeVnId !== msgId) return;
        const pos = activeVnOffset + (ctx.currentTime - activeVnStartedAt);
        const total = activeVnBuffer.duration || 0;
        if (pos >= total) {
            haltVoicePlayback(true);
            return;
        }
        if (seek && total > 0) {
            seek.value = String(Math.min(1000, Math.round((pos / total) * 1000)));
        }
        if (time) {
            time.textContent = `${formatSec(pos)} / ${formatSec(total)}`;
        }
    }, 80);
}

voiceRecordBtn.addEventListener('click', async () => {
    if (!activeContactPhone) return;

    if (!isRecording) {
        try {
            haltVoicePlayback(true);
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (!Ctx || !navigator.mediaDevices?.getUserMedia) {
                alert('Voice recording is not supported on this browser.');
                return;
            }

            const stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true,
                    channelCount: 1
                },
                video: false
            });

            const recCtx = new Ctx();
            if (recCtx.state === 'suspended') {
                await recCtx.resume().catch(() => {});
            }

            const src = recCtx.createMediaStreamSource(stream);
            const proc = recCtx.createScriptProcessor(4096, 1, 1);
            const silent = recCtx.createGain();
            silent.gain.value = 0;

            recChunks = [];
            recSampleRate = recCtx.sampleRate || 16000;
            recSeconds = 0;

            proc.onaudioprocess = (ev) => {
                if (!isRecording) return;
                recChunks.push(new Float32Array(ev.inputBuffer.getChannelData(0)));
            };

            src.connect(proc);
            proc.connect(silent);
            silent.connect(recCtx.destination);

            recStream = stream;
            recAudioCtx = recCtx;
            recSource = src;
            recProcessor = proc;
            isRecording = true;

            voiceRecordBtn.textContent = 'Stop 0:00';
            voiceRecordBtn.classList.add('recording');

            recInterval = setInterval(() => {
                recSeconds += 1;
                const m = Math.floor(recSeconds / 60);
                const s = recSeconds % 60;
                voiceRecordBtn.textContent = `Stop ${m}:${String(s).padStart(2, '0')}`;
            }, 1000);
        } catch (_) {
            alert('Microphone permission is needed to record voice notes.');
        }
    } else {
        await finishVoiceRecording(true);
    }
});

async function finishVoiceRecording(sendIt) {
    if (recInterval) {
        clearInterval(recInterval);
        recInterval = null;
    }

    const samples = [...recChunks];
    const rate = recSampleRate;
    const peer = activeContactPhone;

    isRecording = false;
    recChunks = [];
    recSeconds = 0;
    voiceRecordBtn.textContent = 'Mic';
    voiceRecordBtn.classList.remove('recording');

    try { recProcessor?.disconnect(); } catch (_) {}
    try { recSource?.disconnect(); } catch (_) {}
    try { recStream?.getTracks().forEach((t) => t.stop()); } catch (_) {}
    try { await recAudioCtx?.close(); } catch (_) {}

    recProcessor = null;
    recSource = null;
    recStream = null;
    recAudioCtx = null;

    if (!sendIt || !peer || samples.length === 0) return;

    const wavUrl = buildWavDataUrl(samples, rate, 16000);
    if (!wavUrl || wavUrl.length < 200) {
        alert('Voice note was too short. Please speak for at least 1 second.');
        return;
    }

    const tempId = `temp_vn_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const nowIso = new Date().toISOString();

    const optimisticVn = {
        id: tempId,
        sender_phone: currentUserPhone,
        receiver_phone: peer,
        message_text: 'Voice note',
        audio_data: wavUrl,
        created_at: nowIso,
        delivered_at: nowIso
    };

    messages = [...messages, optimisticVn];
    drawMessagesFeed();

    const { data: savedVn, error } = await supabaseClient
        .from('genz_messages')
        .insert([{
            sender_phone: currentUserPhone,
            receiver_phone: peer,
            message_text: 'Voice note',
            audio_data: wavUrl,
            delivered_at: nowIso
        }])
        .select('*')
        .maybeSingle();

    if (error) {
        messages = messages.filter((m) => m.id !== tempId);
        drawMessagesFeed();
        alert('Failed to send voice note: ' + error.message);
        return;
    }

    if (savedVn && activeContactPhone === peer) {
        const cached = decodedBufferCache.get(tempId);
        if (cached) {
            decodedBufferCache.set(String(savedVn.id), cached);
        }
        messages = messages.map((m) => (m.id === tempId ? savedVn : m));
        saveCachedMessages(currentUserPhone, peer, messages);
        drawMessagesFeed();
    }

    fetchContacts();
}
async function postSignal(targetPhone, payload) {
    const expiresAt = new Date(Date.now() + 60000).toISOString();
    await supabaseClient
        .from('genz_messages')
        .insert([{
            sender_phone: currentUserPhone,
            receiver_phone: targetPhone,
            message_text: JSON.stringify(payload),
            is_call_signal: true,
            expires_at: expiresAt
        }]);
}

async function removeSignalRow(signalId) {
    if (!signalId) return;
    await supabaseClient.from('genz_messages').delete().eq('id', signalId);
}

function ensureCallAudioSink() {
    if (!remoteAudio) {
        remoteAudio = document.createElement('audio');
        remoteAudio.autoplay = true;
        remoteAudio.playsInline = true;
        remoteAudio.controls = false;
        remoteAudio.muted = false;
        remoteAudio.volume = 1.0;
        document.body.appendChild(remoteAudio);
    }
}

async function drainIceQueue(pc) {
    if (!pc || !pc.remoteDescription || !iceQueue.length) return;
    const queued = [...iceQueue];
    iceQueue = [];
    for (const cand of queued) {
        try {
            await pc.addIceCandidate(new RTCIceCandidate(cand));
        } catch (_) {}
    }
}

async function setupPeerConnection(peerPhone) {
    ensureCallAudioSink();
    iceQueue = [];
    const pc = new RTCPeerConnection(RTC_CONFIG);

    const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
        },
        video: false
    });
    callLocalStream = stream;
    stream.getTracks().forEach((track) => pc.addTrack(track, stream));

    pc.ontrack = (event) => {
        ensureCallAudioSink();
        if (event.streams && event.streams[0]) {
            remoteAudio.srcObject = event.streams[0];
        } else {
            const inbound = new MediaStream([event.track]);
            remoteAudio.srcObject = inbound;
        }
        remoteAudio.play().catch(() => {});
    };

    pc.onicecandidate = async (event) => {
        if (event.candidate) {
            await postSignal(peerPhone, {
                type: 'ice',
                candidate: event.candidate
            });
        }
    };

    pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
            stopRingLoop();
            if (remoteAudio) remoteAudio.play().catch(() => {});
            callStatusText.textContent = `Connected with ${peerPhone}`;
        } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
            teardownCall();
        }
    };

    peerConn = pc;
    return pc;
}

callContactBtn.addEventListener('click', async () => {
    if (!activeContactPhone || activeCallPhone) return;
    getAudioContext();
    const target = activeContactPhone;
    activeCallPhone = target;

    try {
        const pc = await setupPeerConnection(target);
        const offer = await pc.createOffer({ offerToReceiveAudio: true });
        await pc.setLocalDescription(offer);

        callBanner.style.display = 'flex';
        acceptCallBtn.style.display = 'none';
        callStatusText.textContent = `Calling ${target}...`;
        startRingLoop();

        await postSignal(target, {
            type: 'offer',
            sdp: offer
        });
    } catch (_) {
        alert('Could not start call. Please allow microphone access.');
        teardownCall();
    }
});

acceptCallBtn.addEventListener('click', async () => {
    if (!incomingCallData) return;
    getAudioContext();
    stopRingLoop();
    const { senderPhone, sdp, signalId } = incomingCallData;
    incomingCallData = null;
    activeCallPhone = senderPhone;

    try {
        const pc = await setupPeerConnection(senderPhone);
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        await drainIceQueue(pc);

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        acceptCallBtn.style.display = 'none';
        callStatusText.textContent = `Connected with ${senderPhone}`;

        await postSignal(senderPhone, {
            type: 'answer',
            sdp: answer
        });
        await removeSignalRow(signalId);
    } catch (_) {
        teardownCall();
    }
});

hangupCallBtn.addEventListener('click', async () => {
    const peer = activeCallPhone || incomingCallData?.senderPhone || '';
    if (peer) {
        await postSignal(peer, { type: 'hangup' });
    }
    teardownCall();
});

function teardownCall() {
    stopRingLoop();
    incomingCallData = null;
    activeCallPhone = '';
    iceQueue = [];

    if (callLocalStream) {
        callLocalStream.getTracks().forEach((t) => t.stop());
        callLocalStream = null;
    }
    if (peerConn) {
        peerConn.close();
        peerConn = null;
    }
    if (remoteAudio) {
        remoteAudio.srcObject = null;
    }
    callBanner.style.display = 'none';
    acceptCallBtn.style.display = 'none';
    callStatusText.textContent = '';
}

async function processCallSignal(row) {
    if (!row || row.receiver_phone !== currentUserPhone) return;
    if (seenSignalIds.has(row.id)) return;
    seenSignalIds.add(row.id);

    let payload = null;
    try {
        payload = JSON.parse(row.message_text || '{}');
    } catch (_) {
        return;
    }

    if (payload.type === 'offer') {
        incomingCallData = {
            senderPhone: row.sender_phone,
            sdp: payload.sdp,
            signalId: row.id
        };
        const peer = contacts.find((c) => c.phone === row.sender_phone);
        const caller = peer ? peer.name : row.sender_phone;

        callBanner.style.display = 'flex';
        acceptCallBtn.style.display = 'inline-block';
        callStatusText.textContent = `Incoming call from ${caller} (${row.sender_phone})...`;
        startRingLoop();
        playAlertTone();
        await notifyUser(`GENZ Chat • Incoming Call`, `${caller} (${row.sender_phone}) is calling you`);
    } else if (payload.type === 'answer' && peerConn) {
        stopRingLoop();
        await peerConn.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        await drainIceQueue(peerConn);
        if (remoteAudio) remoteAudio.play().catch(() => {});
        callStatusText.textContent = `Connected with ${row.sender_phone}`;
        await removeSignalRow(row.id);
    } else if (payload.type === 'ice') {
        if (peerConn && peerConn.remoteDescription) {
            try {
                await peerConn.addIceCandidate(new RTCIceCandidate(payload.candidate));
            } catch (_) {}
        } else if (payload.candidate) {
            iceQueue.push(payload.candidate);
        }
        await removeSignalRow(row.id);
    } else if (payload.type === 'hangup') {
        await removeSignalRow(row.id);
        teardownCall();
    }
}

async function editSentMessage(msg) {
    if (!msg || msg.sender_phone !== currentUserPhone) return;
    const nextRaw = prompt('Edit your message:', msg.message_text);
    if (nextRaw === null) return;

    const nextText = nextRaw.trim();
    if (!nextText || nextText === msg.message_text) return;

    msg.message_text = nextText;
    msg.edited_at = new Date().toISOString();
    drawMessagesFeed();

    const { error } = await supabaseClient
        .from('genz_messages')
        .update({
            message_text: nextText,
            edited_at: msg.edited_at
        })
        .eq('id', msg.id)
        .eq('sender_phone', currentUserPhone);

    if (error) {
        alert('Failed to edit message: ' + error.message);
        await fetchMessages();
        return;
    }

    await fetchMessages();
}

function connectRealtimeChannel() {
    if (realtimeChannel) supabaseClient.removeChannel(realtimeChannel);

    realtimeChannel = supabaseClient
        .channel('genz-chat-live-stream')
        .on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'genz_messages' },
            async (payload) => {
                const row = payload.new;
                if (!row) return;

                if (row.is_call_signal && row.receiver_phone === currentUserPhone) {
                    await processCallSignal(row);
                    return;
                }

                if (row.receiver_phone === currentUserPhone) {
                    if (!seenMessageIds.has(row.id)) {
                        seenMessageIds.add(row.id);
                        await triggerIncomingAlert(row.sender_phone, row.message_text || 'New message');
                    }
                    if (activeContactPhone === row.sender_phone) {
                        const exists = messages.some((m) => String(m.id) === String(row.id));
                        if (!exists) {
                            messages = [...messages, row];
                            saveCachedMessages(currentUserPhone, activeContactPhone, messages);
                            drawMessagesFeed();
                        }
                    }
                }

                if (activeContactPhone) {
                    await fetchMessages();
                }
                await fetchContacts();
            }
        )
        .on(
            'postgres_changes',
            { event: 'UPDATE', schema: 'public', table: 'genz_messages' },
            async () => {
                if (activeContactPhone) {
                    await fetchMessages();
                }
                await fetchContacts();
            }
        )
        .on(
            'postgres_changes',
            { event: 'DELETE', schema: 'public', table: 'genz_messages' },
            async () => {
                if (activeContactPhone) {
                    await fetchMessages();
                }
                await fetchContacts();
            }
        )
        .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'genz_accounts' },
            async () => {
                await refreshContactsAndReceipts();
            }
        )
        .subscribe();
}

function beginExpiryLoop() {
    if (expiryTimer) clearInterval(expiryTimer);

    expiryTimer = setInterval(async () => {
        if (!messages.length) return;
        const nowMs = Date.now();
        const expiredIds = messages
            .filter((m) => m.expires_at && new Date(m.expires_at).getTime() <= nowMs)
            .map((m) => m.id);

        if (expiredIds.length > 0) {
            await supabaseClient.from('genz_messages').delete().in('id', expiredIds);
            await Promise.all([
                fetchMessages(),
                fetchContacts()
            ]);
        } else {
            const hasTimer = messages.some((m) => Boolean(m.expires_at));
            if (hasTimer) {
                syncTimerLabelsOnly();
            }
        }
    }, 1000);
}

function syncTimerLabelsOnly() {
    const nowMs = Date.now();
    const els = messagesFeed.querySelectorAll('[data-expires-at]');
    els.forEach((el) => {
        const expIso = el.getAttribute('data-expires-at');
        const edited = el.getAttribute('data-edited') || '';
        if (!expIso) return;
        const leftSec = Math.max(0, Math.ceil((new Date(expIso).getTime() - nowMs) / 1000));
        const m = Math.floor(leftSec / 60);
        const s = leftSec % 60;
        el.textContent = `Deletes in ${m}:${String(s).padStart(2, '0')}${edited}`;
    });
}

function buildReceiptMarkup(msg) {
    if (msg.read_at || msg.opened_at) {
        return '<span class="receipt-ticks read" title="Read">✓✓</span>';
    }

    const peer = contacts.find((c) => c.phone === msg.receiver_phone);
    if (peer && peer.isOnline) {
        return '<span class="receipt-ticks delivered" title="Online / Delivered">✓✓</span>';
    }

    return '<span class="receipt-ticks sent" title="Sent">✓</span>';
}

function syncMessageReceipts() {
    if (!activeContactPhone || !messages.length) return;
    const outBubbles = messagesFeed.querySelectorAll('.msg-bubble.msg-out');
    let idx = 0;
    messages.forEach((msg) => {
        if (msg.sender_phone !== currentUserPhone) return;
        const bubble = outBubbles[idx++];
        if (!bubble) return;
        const footer = bubble.querySelector('.msg-footer');
        if (!footer) return;
        const oldTicks = footer.querySelector('.receipt-ticks');
        if (oldTicks) oldTicks.remove();
        footer.insertAdjacentHTML('beforeend', buildReceiptMarkup(msg));
    });
}

function drawMessagesFeed() {
    const playingId = activeVnId;
    const wasPlaying = Boolean(activeVnSource);
    const resumeOffset = playingId && activeVnBuffer
        ? Math.min(activeVnBuffer.duration, activeVnOffset + ((audioCtx?.currentTime || activeVnStartedAt) - activeVnStartedAt))
        : 0;

    if (activeVnTicker) {
        clearInterval(activeVnTicker);
        activeVnTicker = null;
    }
    if (activeVnSource) {
        try {
            activeVnSource.onended = null;
            activeVnSource.stop();
            activeVnSource.disconnect();
        } catch (_) {}
        activeVnSource = null;
    }
    activeVnId = null;
    activeVnBuffer = null;

    messagesFeed.innerHTML = '';

    if (!activeContactPhone) {
        messagesFeed.innerHTML = '<div class="empty-state">Select a contact from Saved Contacts on the left or add a new one above.</div>';
        return;
    }

    if (messages.length === 0) {
        messagesFeed.innerHTML = '<div class="empty-state">No messages yet. Start the conversation.</div>';
        return;
    }

    const nowMs = Date.now();

    messages.forEach((msg) => {
        const isMine = msg.sender_phone === currentUserPhone;
        const bubble = document.createElement('div');
        bubble.className = `msg-bubble ${isMine ? 'msg-out' : 'msg-in'}`;

        let timerText = 'Not opened yet';
        if (msg.expires_at) {
            const leftSec = Math.max(0, Math.ceil((new Date(msg.expires_at).getTime() - nowMs) / 1000));
            const m = Math.floor(leftSec / 60);
            const s = leftSec % 60;
            timerText = `Deletes in ${m}:${String(s).padStart(2, '0')}`;
        }

        const editedSuffix = msg.edited_at ? ' • edited' : '';
        const receiptHtml = isMine ? buildReceiptMarkup(msg) : '';

        const topRow = document.createElement('div');
        topRow.className = 'msg-top-row';

        const contentCol = document.createElement('div');
        contentCol.className = 'msg-text';

        if (msg.audio_data) {
            const key = String(msg.id);
            const voiceBox = document.createElement('div');
            voiceBox.className = 'vn-player-row';
            voiceBox.setAttribute('data-vn-id', key);

            const playBtn = document.createElement('button');
            playBtn.type = 'button';
            playBtn.className = 'edit-msg-btn vn-play-btn';

            const seekInput = document.createElement('input');
            seekInput.type = 'range';
            seekInput.min = '0';
            seekInput.max = '1000';
            seekInput.value = '0';
            seekInput.className = 'vn-seek';

            const timeLabel = document.createElement('span');
            timeLabel.className = 'vn-time';
            timeLabel.textContent = '0:00 / 0:00';

            const cachedBuf = decodedBufferCache.get(key);
            if (cachedBuf) {
                playBtn.disabled = false;
                playBtn.textContent = 'Play';
                timeLabel.textContent = `0:00 / ${formatSec(cachedBuf.duration)}`;
                if (wasPlaying && playingId === key) {
                    setTimeout(() => {
                        if (playBtn.isConnected) {
                            playDecodedVoice(key, cachedBuf, resumeOffset);
                        }
                    }, 0);
                }
            } else {
                playBtn.disabled = true;
                playBtn.textContent = 'Downloading...';
                decodeVoiceBuffer(key, msg.audio_data).then((buf) => {
                    if (!playBtn.isConnected) return;
                    if (buf) {
                        playBtn.disabled = false;
                        playBtn.textContent = 'Play';
                        timeLabel.textContent = `0:00 / ${formatSec(buf.duration)}`;
                        if (wasPlaying && playingId === key) {
                            playDecodedVoice(key, buf, resumeOffset);
                        }
                    } else {
                        playBtn.disabled = false;
                        playBtn.textContent = 'Play';
                    }
                });
            }

            playBtn.addEventListener('click', async (e) => {
                e.stopPropagation();
                if (activeVnId === key && activeVnSource) {
                    haltVoicePlayback(true);
                    return;
                }
                const buf = decodedBufferCache.get(key) || await decodeVoiceBuffer(key, msg.audio_data);
                if (!buf) {
                    playBtn.disabled = false;
                    playBtn.textContent = 'Play';
                    return;
                }
                const frac = Number(seekInput.value || 0) / 1000;
                playDecodedVoice(key, buf, frac * (buf.duration || 0));
            });

            seekInput.addEventListener('change', async (e) => {
                e.stopPropagation();
                const buf = decodedBufferCache.get(key) || await decodeVoiceBuffer(key, msg.audio_data);
                if (!buf) return;
                const frac = Number(seekInput.value || 0) / 1000;
                const targetSec = frac * (buf.duration || 0);
                timeLabel.textContent = `${formatSec(targetSec)} / ${formatSec(buf.duration)}`;
                if (activeVnId === key && activeVnSource) {
                    playDecodedVoice(key, buf, targetSec);
                }
            });

            voiceBox.appendChild(playBtn);
            voiceBox.appendChild(seekInput);
            voiceBox.appendChild(timeLabel);
            contentCol.appendChild(voiceBox);
        } else if (msg.file_data && msg.file_type && msg.file_type.startsWith('image/')) {
            const imgEl = document.createElement('img');
            imgEl.src = msg.file_data;
            imgEl.alt = msg.file_name || 'Photo';
            imgEl.className = 'msg-image';
            contentCol.appendChild(imgEl);
        } else if (msg.file_data) {
            const linkEl = document.createElement('a');
            linkEl.href = msg.file_data;
            linkEl.download = msg.file_name || 'document';
            linkEl.textContent = `Document: ${msg.file_name || 'Download file'}`;
            linkEl.className = 'msg-doc-link';
            contentCol.appendChild(linkEl);
        } else {
            contentCol.textContent = msg.message_text;
        }

        topRow.appendChild(contentCol);

        if (isMine && !String(msg.id).startsWith('temp_') && !msg.audio_data && !msg.file_data) {
            const editBtn = document.createElement('button');
            editBtn.type = 'button';
            editBtn.className = 'edit-msg-btn';
            editBtn.textContent = 'Edit';
            editBtn.title = 'Edit message';
            editBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                editSentMessage(msg);
            });
            topRow.appendChild(editBtn);
        }

        const footerDiv = document.createElement('div');
        footerDiv.className = 'msg-footer';

        const timerSpan = document.createElement('span');
        timerSpan.textContent = `${timerText}${editedSuffix}`;
        if (msg.expires_at) {
            timerSpan.setAttribute('data-expires-at', msg.expires_at);
            if (editedSuffix) timerSpan.setAttribute('data-edited', editedSuffix);
        }

        footerDiv.appendChild(timerSpan);
        if (receiptHtml) {
            footerDiv.insertAdjacentHTML('beforeend', receiptHtml);
        }

        bubble.appendChild(topRow);
        bubble.appendChild(footerDiv);
        messagesFeed.appendChild(bubble);
    });

    messagesFeed.scrollTop = messagesFeed.scrollHeight;
}

function escapeHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

const savedSession = localStorage.getItem(SESSION_STORAGE_KEY);
if (savedSession) {
    startSession(savedSession);
}
