const SUPABASE_URL = 'https://jgzqpacipsixuzqbavrp.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_jPkj--OYtigrj_tQGttX6Q_Y7PgyyHM';

const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const TEN_MINUTES_MS = 10 * 60 * 1000;
const SESSION_STORAGE_KEY = 'genz_chat_session_phone';
const THEME_STORAGE_KEY = 'genz_chat_theme';

function getCacheKeys(phone) {
    return {
        contacts: `genz_cache_contacts_${phone}`,
        messagesPrefix: `genz_cache_msgs_${phone}_`
    };
}

let authMode = 'login';
let currentUserPhone = '';
let currentUserAvatar = '';
let activeContactPhone = '';
let contacts = [];
let activeMessages = [];
let playedNotificationIds = new Set();
let handledSignalIds = new Set();
let totalUnreadCount = 0;
let realtimeChannel = null;
let cleanupInterval = null;
let presenceInterval = null;
let ringInterval = null;
let audioCtx = null;
let deferredInstallPrompt = null;
let isFetchingConversation = false;
let pendingConversationRefresh = false;

// Voice recording & WhatsApp-style auto-decoded buffer playback state
let voiceAudioCtx = null;
let voiceScriptNode = null;
let voiceSourceNode = null;
let voiceStream = null;
let voiceSamples = [];
let voiceSampleRate = 16000;
let voiceTimerInterval = null;
let voiceSeconds = 0;
let isRecordingVoice = false;

const decodedAudioCache = new Map();
const decodingAudioPromises = new Map();
let activeVnSource = null;
let activeVnMsgId = null;
let activeVnBuffer = null;
let activeVnStartTime = 0;
let activeVnOffsetSec = 0;
let activeVnUiTimer = null;

// WebRTC Calling state
let peerConnection = null;
let localStream = null;
let remoteAudioEl = null;
let pendingIceCandidates = [];
let pendingIncomingCall = null;
let activeCallPeerPhone = '';

const RTC_CONFIG = {
    iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' }
    ],
    iceCandidatePoolSize: 8
};

// Elements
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

// PWA Service Worker & Install Prompt
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
}

function updateInstallButtonsVisibility(show) {
    if (installAppBtn) installAppBtn.style.display = show ? 'inline-flex' : 'none';
    if (installAppAuthBtn) installAppAuthBtn.style.display = show ? 'inline-flex' : 'none';
}

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    updateInstallButtonsVisibility(true);
});

async function triggerAppInstall() {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice.catch(() => {});
    deferredInstallPrompt = null;
    updateInstallButtonsVisibility(false);
}

if (installAppBtn) installAppBtn.addEventListener('click', triggerAppInstall);
if (installAppAuthBtn) installAppAuthBtn.addEventListener('click', triggerAppInstall);

window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    updateInstallButtonsVisibility(false);
});

function ensureAudioContextUnlocked() {
    try {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return null;
        if (!audioCtx) audioCtx = new AudioContextClass();
        if (audioCtx.state === 'suspended') {
            audioCtx.resume().catch(() => {});
        }
        return audioCtx;
    } catch (_) {
        return null;
    }
}

document.addEventListener('pointerdown', () => {
    ensureAudioContextUnlocked();
}, { passive: true });

// Two distinct sounds: soft in-chat chime vs full notification alert
function playInChatSound() {
    try {
        const ctx = ensureAudioContextUnlocked();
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

function playNotificationSound() {
    try {
        const ctx = ensureAudioContextUnlocked();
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

function playRingToneOnce() {
    try {
        const ctx = ensureAudioContextUnlocked();
        if (!ctx) return;

        const now = ctx.currentTime;
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const gain = ctx.createGain();

        osc1.type = 'sine';
        osc2.type = 'sine';
        osc1.frequency.setValueAtTime(440, now);
        osc2.frequency.setValueAtTime(480, now);

        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);

        osc1.connect(gain);
        osc2.connect(gain);
        gain.connect(ctx.destination);

        osc1.start(now);
        osc2.start(now);
        osc1.stop(now + 0.65);
        osc2.stop(now + 0.65);
    } catch (_) {}
}

function startRinging() {
    stopRinging();
    playRingToneOnce();
    ringInterval = setInterval(playRingToneOnce, 1500);
}

function stopRinging() {
    if (ringInterval) {
        clearInterval(ringInterval);
        ringInterval = null;
    }
}

function updatePageTitleBadge(unreadTotal) {
    totalUnreadCount = unreadTotal;
    document.title = unreadTotal > 0 ? `(${unreadTotal}) GENZ Chat` : 'GENZ Chat';
}

async function showSystemNotification(title, body) {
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

async function handleIncomingMessageAlert(senderPhone, messageText) {
    const isActivelyChattingWithSender =
        !document.hidden &&
        document.visibilityState === 'visible' &&
        activeContactPhone === senderPhone;

    if (isActivelyChattingWithSender) {
        playInChatSound();
        return;
    }

    playNotificationSound();
    const peer = contacts.find((c) => c.phone === senderPhone);
    const title = `GENZ Chat • ${peer ? peer.name : senderPhone}`;
    await showSystemNotification(title, messageText);
}

function applyTheme(theme) {
    const isLight = theme === 'light';
    document.body.classList.toggle('theme-light', isLight);
    document.body.classList.toggle('theme-dark', !isLight);
    localStorage.setItem(THEME_STORAGE_KEY, isLight ? 'light' : 'dark');
    if (themeToggleBtn) themeToggleBtn.textContent = isLight ? 'Dark' : 'Light';
    if (themeToggleAuthBtn) themeToggleAuthBtn.textContent = isLight ? 'Dark Mode' : 'Light Mode';
}

function toggleTheme() {
    const current = localStorage.getItem(THEME_STORAGE_KEY) || 'dark';
    applyTheme(current === 'dark' ? 'light' : 'dark');
}

if (themeToggleBtn) themeToggleBtn.addEventListener('click', toggleTheme);
if (themeToggleAuthBtn) themeToggleAuthBtn.addEventListener('click', toggleTheme);
applyTheme(localStorage.getItem(THEME_STORAGE_KEY) || 'dark');

function normalizePhone(raw) {
    return String(raw || '').replace(/[^\d+]/g, '').trim();
}

function normalizeName(raw) {
    return String(raw || '').replace(/\s+/g, ' ').trim();
}

function getInitials(label) {
    const clean = String(label || '').trim();
    if (!clean) return 'G';
    const firstChar = clean.charAt(0);
    if (firstChar === '0' || /\d/.test(firstChar)) {
        return 'G';
    }
    return firstChar.toUpperCase();
}

function isRecentPresence(lastSeenIso) {
    if (!lastSeenIso) return false;
    const dt = new Date(lastSeenIso).getTime();
    if (Number.isNaN(dt)) return false;
    return (Date.now() - dt) <= 55000;
}

function formatLastSeen(lastSeenIso) {
    if (!lastSeenIso) return 'Last seen recently';
    const dt = new Date(lastSeenIso);
    if (Number.isNaN(dt.getTime())) return 'Last seen recently';

    const now = new Date();
    const isSameDay =
        dt.getFullYear() === now.getFullYear() &&
        dt.getMonth() === now.getMonth() &&
        dt.getDate() === now.getDate();

    const timeStr = dt.toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
    });

    if (isSameDay) {
        return `Last seen today at ${timeStr}`;
    }
    const dateStr = dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return `Last seen ${dateStr} at ${timeStr}`;
}

function getPresenceText(contact) {
    if (!contact) return '';
    if (contact.isOnline) return 'Online';
    return formatLastSeen(contact.lastSeen);
}

function renderAvatarElement(imgEl, fallbackEl, avatarUrl, fallbackText) {
    if (!imgEl || !fallbackEl) return;
    if (avatarUrl) {
        imgEl.src = avatarUrl;
        imgEl.style.display = 'inline-block';
        fallbackEl.style.display = 'none';
    } else {
        imgEl.removeAttribute('src');
        imgEl.style.display = 'none';
        fallbackEl.textContent = getInitials(fallbackText);
        fallbackEl.style.display = 'inline-flex';
    }
}

function compressAvatarFile(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const img = new Image();
            img.onload = () => {
                const maxSize = 160;
                let width = img.width;
                let height = img.height;
                if (width > height && width > maxSize) {
                    height = Math.round((height * maxSize) / width);
                    width = maxSize;
                } else if (height >= width && height > maxSize) {
                    width = Math.round((width * maxSize) / height);
                    height = maxSize;
                }
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, width, height);
                resolve(canvas.toDataURL('image/jpeg', 0.72));
            };
            img.onerror = reject;
            img.src = String(reader.result || '');
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

function compressAttachmentImage(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const img = new Image();
            img.onload = () => {
                const maxDim = 900;
                let width = img.width;
                let height = img.height;
                if (width > height && width > maxDim) {
                    height = Math.round((height * maxDim) / width);
                    width = maxDim;
                } else if (height >= width && height > maxDim) {
                    width = Math.round((width * maxDim) / height);
                    height = maxDim;
                }
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, width, height);
                resolve(canvas.toDataURL('image/jpeg', 0.75));
            };
            img.onerror = reject;
            img.src = String(reader.result || '');
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

function isMobileView() {
    return window.innerWidth <= 768;
}

function showContactsView() {
    activeContactPhone = '';
    if (isMobileView()) {
        contactsSidebar.style.display = 'flex';
        chatPanel.style.display = 'none';
        backToContactsBtn.style.display = 'none';
    } else {
        contactsSidebar.style.display = 'flex';
        chatPanel.style.display = 'flex';
        backToContactsBtn.style.display = 'none';
    }
    updateComposerAndCallState();
    renderContacts(contactSearch ? contactSearch.value.trim() : '');
}

function showChatView() {
    if (isMobileView()) {
        contactsSidebar.style.display = 'none';
        chatPanel.style.display = 'flex';
        backToContactsBtn.style.display = 'inline-flex';
    } else {
        contactsSidebar.style.display = 'flex';
        chatPanel.style.display = 'flex';
        backToContactsBtn.style.display = 'none';
    }
    updateComposerAndCallState();
}

function updateComposerAndCallState() {
    const enabled = Boolean(activeContactPhone);
    messageInput.disabled = !enabled;
    sendMessageBtn.disabled = !enabled;
    attachBtn.disabled = !enabled;
    voiceRecordBtn.disabled = !enabled;
    callContactBtn.disabled = !enabled;
}

backToContactsBtn.addEventListener('click', showContactsView);

window.addEventListener('resize', () => {
    if (chatApp.style.display === 'none') return;
    if (activeContactPhone) {
        showChatView();
    } else {
        showContactsView();
    }
});

async function setOnlineStatus(isOnline) {
    if (!currentUserPhone) return;
    const effectiveOnline = Boolean(isOnline) && navigator.onLine;
    await supabaseClient
        .from('genz_accounts')
        .update({
            is_online: effectiveOnline,
            last_seen: new Date().toISOString()
        })
        .eq('phone_number', currentUserPhone);
}

function startPresenceHeartbeat() {
    if (presenceInterval) clearInterval(presenceInterval);
    setOnlineStatus(true);

    presenceInterval = setInterval(async () => {
        if (!currentUserPhone) return;
        await setOnlineStatus(true);
        await refreshContactsMeta();
    }, 20000);
}

window.addEventListener('online', async () => {
    if (!currentUserPhone) return;
    await setOnlineStatus(true);
    await loadSavedContacts();
    if (activeContactPhone) await fetchConversation();
});

window.addEventListener('offline', async () => {
    if (!currentUserPhone) return;
    await supabaseClient
        .from('genz_accounts')
        .update({ is_online: false })
        .eq('phone_number', currentUserPhone);
    await refreshContactsMeta();
});

document.addEventListener('visibilitychange', async () => {
    if (!currentUserPhone) return;
    await setOnlineStatus(true);
    if (!document.hidden && activeContactPhone) {
        await fetchConversation();
        await loadSavedContacts();
    }
});

window.addEventListener('beforeunload', () => {
    if (!currentUserPhone) return;
    setOnlineStatus(false);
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
    const phone = normalizePhone(authPhoneInput.value);
    const password = authPasswordInput.value;

    if (!phone || !password) return;

    authSubmitBtn.disabled = true;
    const originalLabel = authSubmitBtn.textContent;
    authSubmitBtn.textContent = 'Please wait...';

    try {
        if (authMode === 'signup') {
            const { data: existing, error: checkError } = await supabaseClient
                .from('genz_accounts')
                .select('phone_number')
                .eq('phone_number', phone)
                .maybeSingle();

            if (checkError) throw checkError;

            if (existing) {
                alert('This phone number already has an account. Please use Log In.');
                return;
            }

            const { error: insertError } = await supabaseClient
                .from('genz_accounts')
                .insert([{
                    phone_number: phone,
                    password,
                    is_online: navigator.onLine,
                    last_seen: new Date().toISOString()
                }]);

            if (insertError) throw insertError;

            await enterChatApp(phone);
        } else {
            const { data: account, error: loginError } = await supabaseClient
                .from('genz_accounts')
                .select('phone_number, password, avatar_url')
                .eq('phone_number', phone)
                .maybeSingle();

            if (loginError) throw loginError;

            if (!account) {
                alert('No account found for this phone number. Please click Create Account.');
                return;
            }

            if (account.password !== password) {
                alert('Incorrect password. Please try again.');
                return;
            }

            currentUserAvatar = account.avatar_url || '';
            await enterChatApp(phone);
        }
    } catch (err) {
        alert('Authentication error: ' + err.message);
    } finally {
        authSubmitBtn.disabled = false;
        authSubmitBtn.textContent = originalLabel;
    }
});

async function loadCurrentAccountProfile() {
    const { data } = await supabaseClient
        .from('genz_accounts')
        .select('avatar_url')
        .eq('phone_number', currentUserPhone)
        .maybeSingle();

    currentUserAvatar = data?.avatar_url || '';
    renderAvatarElement(currentUserAvatarImg, currentUserAvatarFallback, currentUserAvatar, 'G');
}

avatarFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || !currentUserPhone) return;

    try {
        const compressedDataUrl = await compressAvatarFile(file);
        const { error } = await supabaseClient
            .from('genz_accounts')
            .update({ avatar_url: compressedDataUrl })
            .eq('phone_number', currentUserPhone);

        if (error) {
            alert('Failed to update profile picture: ' + error.message);
            return;
        }

        currentUserAvatar = compressedDataUrl;
        renderAvatarElement(currentUserAvatarImg, currentUserAvatarFallback, currentUserAvatar, 'G');
        await loadSavedContacts();
    } catch (_) {
        alert('Could not process that image. Please choose another one.');
    } finally {
        avatarFileInput.value = '';
    }
});

function restoreCachedContacts(phone) {
    try {
        const keys = getCacheKeys(phone);
        const raw = localStorage.getItem(keys.contacts);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
            contacts = parsed;
            const sumUnread = contacts.reduce((acc, item) => acc + (item.unreadCount || 0), 0);
            updatePageTitleBadge(sumUnread);
            renderContacts(contactSearch ? contactSearch.value.trim() : '');
        }
    } catch (_) {}
}

function saveCachedContacts(phone, list) {
    try {
        const keys = getCacheKeys(phone);
        localStorage.setItem(keys.contacts, JSON.stringify(list));
    } catch (_) {}
}

function restoreCachedMessages(phone, peerPhone) {
    try {
        const keys = getCacheKeys(phone);
        const raw = localStorage.getItem(`${keys.messagesPrefix}${peerPhone}`);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
            activeMessages = parsed;
            renderMessages();
        }
    } catch (_) {}
}

function saveCachedMessages(phone, peerPhone, msgs) {
    try {
        const keys = getCacheKeys(phone);
        const safeList = msgs
            .filter((m) => !m.is_call_signal && !String(m.id).startsWith('temp_'))
            .slice(-40);
        localStorage.setItem(`${keys.messagesPrefix}${peerPhone}`, JSON.stringify(safeList));
    } catch (_) {}
}

async function enterChatApp(phone) {
    currentUserPhone = phone;
    localStorage.setItem(SESSION_STORAGE_KEY, phone);
    currentUserLabel.textContent = phone;
    renderAvatarElement(currentUserAvatarImg, currentUserAvatarFallback, currentUserAvatar, 'G');
    authScreen.style.display = 'none';
    chatApp.style.display = 'flex';
    authForm.reset();

    restoreCachedContacts(phone);
    showContactsView();

    if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
    }

    await setOnlineStatus(true);
    await Promise.all([
        loadCurrentAccountProfile(),
        loadSavedContacts()
    ]);
    startPresenceHeartbeat();
    subscribeRealtime();
    startExpiryWatcher();
}

logoutBtn.addEventListener('click', async () => {
    cleanupCall();
    stopVoiceRecording(false);
    await setOnlineStatus(false);
    localStorage.removeItem(SESSION_STORAGE_KEY);
    if (realtimeChannel) supabaseClient.removeChannel(realtimeChannel);
    if (cleanupInterval) clearInterval(cleanupInterval);
    if (presenceInterval) clearInterval(presenceInterval);

    currentUserPhone = '';
    currentUserAvatar = '';
    activeContactPhone = '';
    contacts = [];
    activeMessages = [];
    decodedAudioCache.clear();
    decodingAudioPromises.clear();
    updatePageTitleBadge(0);

    updateComposerAndCallState();
    backToContactsBtn.style.display = 'none';
    renderAvatarElement(activeChatAvatarImg, activeChatAvatarFallback, '', '?');
    activeChatTitle.textContent = 'Select a saved contact to start chatting';
    activeChatSubtitle.textContent = '';
    messagesFeed.innerHTML = '<div class="empty-state">Select a contact from Saved Contacts on the left or add a new one above.</div>';

    chatApp.style.display = 'none';
    authScreen.style.display = 'block';
});

async function loadSavedContacts() {
    if (!currentUserPhone) return;

    const { data: savedRows, error } = await supabaseClient
        .from('genz_contacts')
        .select('contact_phone, contact_name')
        .eq('owner_phone', currentUserPhone)
        .order('created_at', { ascending: false });

    if (error || !savedRows) return;

    const contactMap = new Map();
    const phones = [];

    savedRows.forEach((row) => {
        if (row.contact_phone && row.contact_phone !== currentUserPhone && !contactMap.has(row.contact_phone)) {
            const cleanName = normalizeName(row.contact_name);
            contactMap.set(row.contact_phone, {
                phone: row.contact_phone,
                name: cleanName || row.contact_phone,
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
        updatePageTitleBadge(0);
        renderContacts(contactSearch ? contactSearch.value.trim() : '');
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
            const item = contactMap.get(acc.phone_number);
            if (item) {
                item.avatarUrl = acc.avatar_url || '';
                item.isOnline = Boolean(acc.is_online) && isRecentPresence(acc.last_seen);
                item.lastSeen = acc.last_seen || null;
            }
        });
    }

    if (msgsRes.data) {
        msgsRes.data.forEach((m) => {
            if (m.is_call_signal) return;
            const peerPhone = m.sender_phone === currentUserPhone ? m.receiver_phone : m.sender_phone;
            const contact = contactMap.get(peerPhone);
            if (!contact) return;

            const msgTime = new Date(m.created_at).getTime() || 0;
            if (msgTime > contact.lastActivityMs) {
                contact.lastActivityMs = msgTime;
            }

            const isUnreadIncoming =
                m.receiver_phone === currentUserPhone &&
                peerPhone !== activeContactPhone &&
                !m.read_at &&
                !m.opened_at;

            if (isUnreadIncoming) {
                contact.unreadCount += 1;
            }
        });
    }

    contacts = Array.from(contactMap.values()).sort((a, b) => {
        if (b.lastActivityMs !== a.lastActivityMs) {
            return b.lastActivityMs - a.lastActivityMs;
        }
        return a.name.localeCompare(b.name);
    });

    saveCachedContacts(currentUserPhone, contacts);

    const sumUnread = contacts.reduce((acc, item) => acc + (item.unreadCount || 0), 0);
    updatePageTitleBadge(sumUnread);

    renderContacts(contactSearch ? contactSearch.value.trim() : '');
    updateActiveChatHeader();
}

async function refreshContactsMeta() {
    await loadSavedContacts();
    updateReceiptsOnly();
}

function updateActiveChatHeader() {
    if (!activeContactPhone) return;
    const found = contacts.find((c) => c.phone === activeContactPhone);
    const displayName = found ? found.name : activeContactPhone;
    const presenceText = getPresenceText(found);

    renderAvatarElement(activeChatAvatarImg, activeChatAvatarFallback, found?.avatarUrl || '', displayName);
    activeChatTitle.textContent = displayName;
    activeChatSubtitle.textContent = presenceText
        ? `${activeContactPhone} • ${presenceText}`
        : `${activeContactPhone} • Opened items auto-delete after 10 minutes`;
}

addContactForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const contactName = normalizeName(newContactNameInput ? newContactNameInput.value : '');
    const contactPhone = normalizePhone(newContactPhoneInput.value);

    if (!contactPhone) return;
    if (contactPhone === currentUserPhone) {
        alert('You cannot add your own phone number as a contact.');
        return;
    }

    const addBtn = document.getElementById('addContactBtn');
    if (addBtn) addBtn.disabled = true;

    const { error } = await supabaseClient
        .from('genz_contacts')
        .upsert(
            [{
                owner_phone: currentUserPhone,
                contact_phone: contactPhone,
                contact_name: contactName || contactPhone
            }],
            { onConflict: 'owner_phone,contact_phone' }
        );

    if (addBtn) addBtn.disabled = false;

    if (error) {
        alert('Failed to save contact: ' + error.message);
        return;
    }

    if (newContactNameInput) newContactNameInput.value = '';
    newContactPhoneInput.value = '';
    await loadSavedContacts();
    await selectContact(contactPhone);
});

if (contactSearch) {
    contactSearch.addEventListener('input', (e) => {
        renderContacts(e.target.value.trim());
    });
}

function renderContacts(filterText = '') {
    contactsList.innerHTML = '';
    const query = filterText.toLowerCase();

    const filtered = contacts.filter((c) =>
        c.phone.toLowerCase().includes(query) ||
        c.name.toLowerCase().includes(query)
    );

    if (filtered.length === 0) {
        contactsList.innerHTML = '<li class="contact-item"><span class="contact-tag">No saved contacts yet. Add a name and number above.</span></li>';
        return;
    }

    filtered.forEach((c) => {
        const li = document.createElement('li');
        li.className = `contact-item ${c.phone === activeContactPhone ? 'active' : ''}`;

        const avatarHtml = c.avatarUrl
            ? `<img src="${c.avatarUrl}" alt="${escapeHtml(c.name)}" class="contact-avatar-img">`
            : `<span class="contact-avatar-fallback">${escapeHtml(getInitials(c.name))}</span>`;

        const statusLabel = c.isOnline ? 'Online' : formatLastSeen(c.lastSeen);
        const unreadBadgeHtml = c.unreadCount > 0 && c.phone !== activeContactPhone
            ? `<span class="unread-badge">${c.unreadCount}</span>`
            : '';

        li.innerHTML = `
            <div class="contact-left">
                ${avatarHtml}
                <div class="contact-meta">
                    <strong class="contact-title">${escapeHtml(c.name)}</strong>
                    <small class="contact-sub">${escapeHtml(c.phone)} • ${escapeHtml(statusLabel)}</small>
                </div>
            </div>
            <div class="contact-right">
                ${unreadBadgeHtml}
                <span class="contact-tag">${c.isOnline ? '●' : 'Chat'}</span>
            </div>
        `;
        li.addEventListener('click', () => selectContact(c.phone));
        contactsList.appendChild(li);
    });
}

async function selectContact(phone) {
    activeContactPhone = phone;

    contacts = contacts.map((c) =>
        c.phone === phone ? { ...c, unreadCount: 0 } : c
    );
    saveCachedContacts(currentUserPhone, contacts);

    const sumUnread = contacts.reduce((acc, item) => acc + (item.unreadCount || 0), 0);
    updatePageTitleBadge(sumUnread);

    updateComposerAndCallState();
    messageInput.focus();

    updateActiveChatHeader();
    renderContacts(contactSearch ? contactSearch.value.trim() : '');
    showChatView();
    restoreCachedMessages(currentUserPhone, phone);

    await fetchConversation();
    await loadSavedContacts();
}

async function fetchConversation() {
    if (!activeContactPhone) return;
    if (isFetchingConversation) {
        pendingConversationRefresh = true;
        return;
    }

    isFetchingConversation = true;
    const peerAtStart = activeContactPhone;
    updateComposerAndCallState();

    try {
        const { data, error } = await supabaseClient
            .from('genz_messages')
            .select('*')
            .or(
                `and(sender_phone.eq.${currentUserPhone},receiver_phone.eq.${peerAtStart}),and(sender_phone.eq.${peerAtStart},receiver_phone.eq.${currentUserPhone})`
            )
            .order('created_at', { ascending: true })
            .limit(80);

        if (error) {
            console.error(error.message);
            return;
        }

        if (activeContactPhone !== peerAtStart) return;

        const now = Date.now();
        const validMessages = [];
        const expiredIds = [];
        const unreadToMark = [];

        for (const msg of (data || [])) {
            if (msg.is_call_signal) continue;

            if (msg.expires_at && new Date(msg.expires_at).getTime() <= now) {
                expiredIds.push(msg.id);
                continue;
            }

            if (msg.receiver_phone === currentUserPhone && !document.hidden && (!msg.expires_at || !msg.read_at)) {
                const openedAtIso = msg.opened_at || new Date(now).toISOString();
                const expiresAtIso = msg.expires_at || new Date(now + TEN_MINUTES_MS).toISOString();
                const readAtIso = msg.read_at || new Date(now).toISOString();

                msg.opened_at = openedAtIso;
                msg.expires_at = expiresAtIso;
                msg.read_at = readAtIso;

                unreadToMark.push({
                    id: msg.id,
                    opened_at: openedAtIso,
                    expires_at: expiresAtIso,
                    read_at: readAtIso
                });
            }

            validMessages.push(msg);
        }

        const stillPendingOptimistic = activeMessages.filter((m) =>
            String(m.id).startsWith('temp_') &&
            m.sender_phone === currentUserPhone &&
            m.receiver_phone === peerAtStart &&
            !validMessages.some((dbMsg) => dbMsg.message_text === m.message_text && Math.abs(new Date(dbMsg.created_at).getTime() - new Date(m.created_at).getTime()) < 15000)
        );

        activeMessages = [...validMessages, ...stillPendingOptimistic];
        saveCachedMessages(currentUserPhone, peerAtStart, validMessages);
        renderMessages();

        if (expiredIds.length > 0) {
            await supabaseClient.from('genz_messages').delete().in('id', expiredIds);
        }

        if (unreadToMark.length > 0) {
            const ids = unreadToMark.map((item) => item.id);
            await supabaseClient
                .from('genz_messages')
                .update({
                    opened_at: unreadToMark[0].opened_at,
                    expires_at: unreadToMark[0].expires_at,
                    read_at: unreadToMark[0].read_at
                })
                .in('id', ids);
        }
    } finally {
        isFetchingConversation = false;
        if (pendingConversationRefresh) {
            pendingConversationRefresh = false;
            fetchConversation();
        }
    }
}
messageForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = messageInput.value.trim();
    if (!text || !activeContactPhone) return;

    const targetPeer = activeContactPhone;
    const tempId = `temp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const nowIso = new Date().toISOString();
    const optimisticMsg = {
        id: tempId,
        sender_phone: currentUserPhone,
        receiver_phone: targetPeer,
        message_text: text,
        created_at: nowIso,
        delivered_at: nowIso
    };

    activeMessages = [...activeMessages, optimisticMsg];
    renderMessages();

    messageInput.value = '';
    messageInput.focus();

    const { data: insertedRow, error } = await supabaseClient
        .from('genz_messages')
        .insert([{
            sender_phone: currentUserPhone,
            receiver_phone: targetPeer,
            message_text: text,
            delivered_at: nowIso
        }])
        .select('*')
        .maybeSingle();

    if (error) {
        activeMessages = activeMessages.filter((m) => m.id !== tempId);
        renderMessages();
        alert('Failed to send message: ' + error.message);
        return;
    }

    if (insertedRow && activeContactPhone === targetPeer) {
        activeMessages = activeMessages.map((m) => (m.id === tempId ? insertedRow : m));
        saveCachedMessages(currentUserPhone, targetPeer, activeMessages);
        renderMessages();
    }

    loadSavedContacts();
});

attachBtn.addEventListener('click', () => {
    if (!activeContactPhone) return;
    attachmentFileInput.click();
});

attachmentFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || !activeContactPhone) return;

    const targetPeer = activeContactPhone;

    try {
        let filePayload = '';
        let mimeType = file.type || 'application/octet-stream';

        if (file.type && file.type.startsWith('image/')) {
            filePayload = await compressAttachmentImage(file);
            mimeType = 'image/jpeg';
        } else {
            if (file.size > 1500000) {
                alert('Please choose a document smaller than 1.5 MB so chat stays fast.');
                return;
            }
            filePayload = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result || ''));
                reader.onerror = reject;
                reader.readAsDataURL(file);
            });
        }

        const tempId = `temp_file_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const nowIso = new Date().toISOString();
        const optimisticFileMsg = {
            id: tempId,
            sender_phone: currentUserPhone,
            receiver_phone: targetPeer,
            message_text: file.name,
            file_data: filePayload,
            file_name: file.name,
            file_type: mimeType,
            created_at: nowIso,
            delivered_at: nowIso
        };

        activeMessages = [...activeMessages, optimisticFileMsg];
        renderMessages();

        const { data: insertedFileRow, error } = await supabaseClient
            .from('genz_messages')
            .insert([{
                sender_phone: currentUserPhone,
                receiver_phone: targetPeer,
                message_text: file.name,
                file_data: filePayload,
                file_name: file.name,
                file_type: mimeType,
                delivered_at: nowIso
            }])
            .select('*')
            .maybeSingle();

        if (error) {
            activeMessages = activeMessages.filter((m) => m.id !== tempId);
            renderMessages();
            alert('Failed to send file: ' + error.message);
            return;
        }

        if (insertedFileRow && activeContactPhone === targetPeer) {
            activeMessages = activeMessages.map((m) => (m.id === tempId ? insertedFileRow : m));
            saveCachedMessages(currentUserPhone, targetPeer, activeMessages);
            renderMessages();
        }

        loadSavedContacts();
    } catch (_) {
        alert('Could not attach this file.');
    } finally {
        attachmentFileInput.value = '';
    }
});

// Downsample & encode clean 16kHz mono WAV
function downsampleAndEncodeWav(sampleChunks, inputRate, targetRate = 16000) {
    let totalLength = 0;
    for (const chunk of sampleChunks) totalLength += chunk.length;
    if (totalLength === 0) return '';

    const merged = new Float32Array(totalLength);
    let offset = 0;
    for (const chunk of sampleChunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
    }

    let pcmData = merged;
    const finalRate = Math.min(inputRate || targetRate, targetRate);
    if (inputRate && inputRate > finalRate) {
        const ratio = inputRate / finalRate;
        const outLength = Math.floor(merged.length / ratio);
        const downsampled = new Float32Array(outLength);
        for (let i = 0; i < outLength; i++) {
            downsampled[i] = merged[Math.floor(i * ratio)];
        }
        pcmData = downsampled;
    }

    const buffer = new ArrayBuffer(44 + pcmData.length * 2);
    const view = new DataView(buffer);

    function writeString(pos, str) {
        for (let i = 0; i < str.length; i++) {
            view.setUint8(pos + i, str.charCodeAt(i));
        }
    }

    writeString(0, 'RIFF');
    view.setUint32(4, 36 + pcmData.length * 2, true);
    writeString(8, 'WAVE');
    writeString(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, finalRate, true);
    view.setUint32(28, finalRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeString(36, 'data');
    view.setUint32(40, pcmData.length * 2, true);

    let pcmOffset = 44;
    for (let i = 0; i < pcmData.length; i++) {
        const clamped = Math.max(-1, Math.min(1, pcmData[i]));
        const intSample = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
        view.setInt16(pcmOffset, intSample, true);
        pcmOffset += 2;
    }

    const bytes = new Uint8Array(buffer);
    let binary = '';
    const step = 8192;
    for (let i = 0; i < bytes.length; i += step) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
    }

    return 'data:audio/wav;base64,' + btoa(binary);
}

function formatClockSec(sec) {
    const clean = Math.max(0, Math.floor(Number(sec) || 0));
    const mins = Math.floor(clean / 60);
    const secs = clean % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
}

function resetVnUiForId(msgId, totalSec = 0) {
    const container = messagesFeed.querySelector(`[data-vn-id="${msgId}"]`);
    if (!container) return;
    const btn = container.querySelector('.vn-play-btn');
    const seek = container.querySelector('.vn-seek');
    const timeEl = container.querySelector('.vn-time');
    if (btn && !btn.disabled) btn.textContent = 'Play';
    if (seek) seek.value = '0';
    if (timeEl) timeEl.textContent = `0:00 / ${formatClockSec(totalSec)}`;
}

function stopCurrentVoicePlayback(resetSeek = true) {
    if (activeVnUiTimer) {
        clearInterval(activeVnUiTimer);
        activeVnUiTimer = null;
    }
    const prevId = activeVnMsgId;
    const prevDur = activeVnBuffer ? activeVnBuffer.duration : 0;

    if (activeVnSource) {
        try {
            activeVnSource.onended = null;
            activeVnSource.stop();
            activeVnSource.disconnect();
        } catch (_) {}
        activeVnSource = null;
    }

    activeVnMsgId = null;
    activeVnBuffer = null;
    activeVnStartTime = 0;
    activeVnOffsetSec = 0;

    if (prevId && resetSeek) {
        resetVnUiForId(prevId, prevDur);
    }
}

// Auto-download / decode WAV buffer in background as soon as message appears
function decodeVoiceDataUrl(msgId, dataUrl) {
    if (!msgId || !dataUrl) return Promise.resolve(null);
    if (decodedAudioCache.has(msgId)) {
        return Promise.resolve(decodedAudioCache.get(msgId));
    }
    if (decodingAudioPromises.has(msgId)) {
        return decodingAudioPromises.get(msgId);
    }

    const promise = (async () => {
        try {
            const base64Part = dataUrl.split(',')[1];
            if (!base64Part) return null;

            const binaryStr = atob(base64Part);
            const len = binaryStr.length;
            const arrayBuffer = new ArrayBuffer(len);
            const view = new Uint8Array(arrayBuffer);
            for (let i = 0; i < len; i++) {
                view[i] = binaryStr.charCodeAt(i);
            }

            const AudioContextClass = window.AudioContext || window.webkitAudioContext;
            if (!AudioContextClass) return null;
            const tempCtx = audioCtx || new AudioContextClass();
            if (!audioCtx) audioCtx = tempCtx;

            const audioBuffer = await tempCtx.decodeAudioData(arrayBuffer.slice(0));
            decodedAudioCache.set(msgId, audioBuffer);
            return audioBuffer;
        } catch (_) {
            return null;
        } finally {
            decodingAudioPromises.delete(msgId);
        }
    })();

    decodingAudioPromises.set(msgId, promise);
    return promise;
}

function startBufferPlaybackFrom(msgId, audioBuffer, offsetSec) {
    const ctx = ensureAudioContextUnlocked();
    if (!ctx || !audioBuffer) return;

    const clampedOffset = Math.max(0, Math.min(offsetSec || 0, Math.max(0, audioBuffer.duration - 0.05)));
    stopCurrentVoicePlayback(false);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    activeVnSource = source;
    activeVnMsgId = msgId;
    activeVnBuffer = audioBuffer;
    activeVnOffsetSec = clampedOffset;
    activeVnStartTime = ctx.currentTime;

    const container = messagesFeed.querySelector(`[data-vn-id="${msgId}"]`);
    const btn = container?.querySelector('.vn-play-btn');
    const seek = container?.querySelector('.vn-seek');
    const timeEl = container?.querySelector('.vn-time');
    if (btn) {
        btn.disabled = false;
        btn.textContent = 'Stop';
    }

    source.onended = () => {
        if (activeVnSource === source) {
            stopCurrentVoicePlayback(true);
        }
    };

    source.start(0, clampedOffset);

    activeVnUiTimer = setInterval(() => {
        if (!activeVnBuffer || activeVnMsgId !== msgId) return;
        const elapsed = activeVnOffsetSec + (ctx.currentTime - activeVnStartTime);
        const dur = activeVnBuffer.duration || 0;
        if (elapsed >= dur) {
            stopCurrentVoicePlayback(true);
            return;
        }
        if (seek && dur > 0) {
            seek.value = String(Math.min(1000, Math.round((elapsed / dur) * 1000)));
        }
        if (timeEl) {
            timeEl.textContent = `${formatClockSec(elapsed)} / ${formatClockSec(dur)}`;
        }
    }, 80);
}

voiceRecordBtn.addEventListener('click', async () => {
    if (!activeContactPhone) return;

    if (!isRecordingVoice) {
        try {
            stopCurrentVoicePlayback(true);
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx || !navigator.mediaDevices?.getUserMedia) {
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

            const recCtx = new AudioCtx();
            if (recCtx.state === 'suspended') {
                await recCtx.resume().catch(() => {});
            }

            const source = recCtx.createMediaStreamSource(stream);
            const processor = recCtx.createScriptProcessor(4096, 1, 1);
            const gainMute = recCtx.createGain();
            gainMute.gain.value = 0;

            voiceSamples = [];
            voiceSampleRate = recCtx.sampleRate || 16000;
            voiceSeconds = 0;

            processor.onaudioprocess = (ev) => {
                if (!isRecordingVoice) return;
                const input = ev.inputBuffer.getChannelData(0);
                voiceSamples.push(new Float32Array(input));
            };

            source.connect(processor);
            processor.connect(gainMute);
            gainMute.connect(recCtx.destination);

            voiceStream = stream;
            voiceAudioCtx = recCtx;
            voiceSourceNode = source;
            voiceScriptNode = processor;
            isRecordingVoice = true;

            voiceRecordBtn.textContent = 'Stop 0:00';
            voiceRecordBtn.classList.add('recording');

            voiceTimerInterval = setInterval(() => {
                voiceSeconds += 1;
                const mins = Math.floor(voiceSeconds / 60);
                const secs = voiceSeconds % 60;
                voiceRecordBtn.textContent = `Stop ${mins}:${String(secs).padStart(2, '0')}`;
            }, 1000);
        } catch (_) {
            alert('Microphone permission is needed to record voice notes.');
        }
    } else {
        await finalizeVoiceRecording(true);
    }
});

async function finalizeVoiceRecording(shouldSend) {
    if (voiceTimerInterval) {
        clearInterval(voiceTimerInterval);
        voiceTimerInterval = null;
    }

    const capturedSamples = [...voiceSamples];
    const capturedRate = voiceSampleRate;
    const targetPeer = activeContactPhone;

    isRecordingVoice = false;
    voiceSamples = [];
    voiceSeconds = 0;
    voiceRecordBtn.textContent = 'Mic';
    voiceRecordBtn.classList.remove('recording');

    try { voiceScriptNode?.disconnect(); } catch (_) {}
    try { voiceSourceNode?.disconnect(); } catch (_) {}
    try { voiceStream?.getTracks().forEach((t) => t.stop()); } catch (_) {}
    try { await voiceAudioCtx?.close(); } catch (_) {}

    voiceScriptNode = null;
    voiceSourceNode = null;
    voiceStream = null;
    voiceAudioCtx = null;

    if (!shouldSend || !targetPeer || capturedSamples.length === 0) return;

    const wavDataUrl = downsampleAndEncodeWav(capturedSamples, capturedRate, 16000);
    if (!wavDataUrl || wavDataUrl.length < 200) {
        alert('Voice note was too short. Please speak for at least 1 second.');
        return;
    }

    const tempId = `temp_vn_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const nowIso = new Date().toISOString();
    const optimisticVn = {
        id: tempId,
        sender_phone: currentUserPhone,
        receiver_phone: targetPeer,
        message_text: 'Voice note',
        audio_data: wavDataUrl,
        created_at: nowIso,
        delivered_at: nowIso
    };

    activeMessages = [...activeMessages, optimisticVn];
    renderMessages();

    const { data: insertedVn, error } = await supabaseClient
        .from('genz_messages')
        .insert([{
            sender_phone: currentUserPhone,
            receiver_phone: targetPeer,
            message_text: 'Voice note',
            audio_data: wavDataUrl,
            delivered_at: nowIso
        }])
        .select('*')
        .maybeSingle();

    if (error) {
        activeMessages = activeMessages.filter((m) => m.id !== tempId);
        renderMessages();
        alert('Failed to send voice note: ' + error.message);
        return;
    }

    if (insertedVn && activeContactPhone === targetPeer) {
        const cachedBuf = decodedAudioCache.get(tempId);
        if (cachedBuf) {
            decodedAudioCache.set(String(insertedVn.id), cachedBuf);
        }
        activeMessages = activeMessages.map((m) => (m.id === tempId ? insertedVn : m));
        saveCachedMessages(currentUserPhone, targetPeer, activeMessages);
        renderMessages();
    }

    loadSavedContacts();
}

function stopVoiceRecording(shouldSend) {
    finalizeVoiceRecording(Boolean(shouldSend)).catch(() => {});
}

async function sendCallSignal(targetPhone, payloadObj) {
    const expiresAt = new Date(Date.now() + 60000).toISOString();
    await supabaseClient
        .from('genz_messages')
        .insert([{
            sender_phone: currentUserPhone,
            receiver_phone: targetPhone,
            message_text: JSON.stringify(payloadObj),
            is_call_signal: true,
            expires_at: expiresAt
        }]);
}

async function deleteSignalRow(signalId) {
    if (!signalId) return;
    await supabaseClient.from('genz_messages').delete().eq('id', signalId);
}

function ensureRemoteAudioElement() {
    if (!remoteAudioEl) {
        remoteAudioEl = document.createElement('audio');
        remoteAudioEl.autoplay = true;
        remoteAudioEl.playsInline = true;
        remoteAudioEl.controls = false;
        remoteAudioEl.muted = false;
        remoteAudioEl.volume = 1.0;
        document.body.appendChild(remoteAudioEl);
    }
}

async function flushPendingIceCandidates(pc) {
    if (!pc || !pc.remoteDescription || !pendingIceCandidates.length) return;
    const queued = [...pendingIceCandidates];
    pendingIceCandidates = [];
    for (const cand of queued) {
        try {
            await pc.addIceCandidate(new RTCIceCandidate(cand));
        } catch (_) {}
    }
}

async function createPeerConnection(peerPhone) {
    ensureRemoteAudioElement();
    pendingIceCandidates = [];
    const pc = new RTCPeerConnection(RTC_CONFIG);

    const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
        },
        video: false
    });
    localStream = stream;
    stream.getTracks().forEach((track) => pc.addTrack(track, stream));

    pc.ontrack = (event) => {
        ensureRemoteAudioElement();
        if (event.streams && event.streams[0]) {
            remoteAudioEl.srcObject = event.streams[0];
        } else {
            const inboundStream = new MediaStream([event.track]);
            remoteAudioEl.srcObject = inboundStream;
        }
        remoteAudioEl.play().catch(() => {});
    };

    pc.onicecandidate = async (event) => {
        if (event.candidate) {
            await sendCallSignal(peerPhone, {
                type: 'ice',
                candidate: event.candidate
            });
        }
    };

    pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
            stopRinging();
            if (remoteAudioEl) remoteAudioEl.play().catch(() => {});
            callStatusText.textContent = `Connected with ${peerPhone}`;
        } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
            cleanupCall();
        }
    };

    peerConnection = pc;
    return pc;
}

callContactBtn.addEventListener('click', async () => {
    if (!activeContactPhone || activeCallPeerPhone) return;
    ensureAudioContextUnlocked();
    const target = activeContactPhone;
    activeCallPeerPhone = target;

    try {
        const pc = await createPeerConnection(target);
        const offer = await pc.createOffer({ offerToReceiveAudio: true });
        await pc.setLocalDescription(offer);

        callBanner.style.display = 'flex';
        acceptCallBtn.style.display = 'none';
        callStatusText.textContent = `Calling ${target}...`;
        startRinging();

        await sendCallSignal(target, {
            type: 'offer',
            sdp: offer
        });
    } catch (_) {
        alert('Could not start call. Please allow microphone access.');
        cleanupCall();
    }
});

acceptCallBtn.addEventListener('click', async () => {
    if (!pendingIncomingCall) return;
    ensureAudioContextUnlocked();
    stopRinging();
    const { senderPhone, sdp, signalId } = pendingIncomingCall;
    pendingIncomingCall = null;
    activeCallPeerPhone = senderPhone;

    try {
        const pc = await createPeerConnection(senderPhone);
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        await flushPendingIceCandidates(pc);

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        acceptCallBtn.style.display = 'none';
        callStatusText.textContent = `Connected with ${senderPhone}`;

        await sendCallSignal(senderPhone, {
            type: 'answer',
            sdp: answer
        });
        await deleteSignalRow(signalId);
    } catch (_) {
        cleanupCall();
    }
});

hangupCallBtn.addEventListener('click', async () => {
    const peer = activeCallPeerPhone || pendingIncomingCall?.senderPhone || '';
    if (peer) {
        await sendCallSignal(peer, { type: 'hangup' });
    }
    cleanupCall();
});

function cleanupCall() {
    stopRinging();
    pendingIncomingCall = null;
    activeCallPeerPhone = '';
    pendingIceCandidates = [];

    if (localStream) {
        localStream.getTracks().forEach((t) => t.stop());
        localStream = null;
    }
    if (peerConnection) {
        peerConnection.close();
        peerConnection = null;
    }
    if (remoteAudioEl) {
        remoteAudioEl.srcObject = null;
    }
    callBanner.style.display = 'none';
    acceptCallBtn.style.display = 'none';
    callStatusText.textContent = '';
}

async function handleIncomingCallSignal(row) {
    if (!row || row.receiver_phone !== currentUserPhone) return;
    if (handledSignalIds.has(row.id)) return;
    handledSignalIds.add(row.id);

    let data = null;
    try {
        data = JSON.parse(row.message_text || '{}');
    } catch (_) {
        return;
    }

    if (data.type === 'offer') {
        pendingIncomingCall = {
            senderPhone: row.sender_phone,
            sdp: data.sdp,
            signalId: row.id
        };
        const peer = contacts.find((c) => c.phone === row.sender_phone);
        const callerName = peer ? peer.name : row.sender_phone;

        callBanner.style.display = 'flex';
        acceptCallBtn.style.display = 'inline-block';
        callStatusText.textContent = `Incoming call from ${callerName} (${row.sender_phone})...`;
        startRinging();
        playNotificationSound();
        await showSystemNotification(`GENZ Chat • Incoming Call`, `${callerName} (${row.sender_phone}) is calling you`);
    } else if (data.type === 'answer' && peerConnection) {
        stopRinging();
        await peerConnection.setRemoteDescription(new RTCSessionDescription(data.sdp));
        await flushPendingIceCandidates(peerConnection);
        if (remoteAudioEl) remoteAudioEl.play().catch(() => {});
        callStatusText.textContent = `Connected with ${row.sender_phone}`;
        await deleteSignalRow(row.id);
    } else if (data.type === 'ice') {
        if (peerConnection && peerConnection.remoteDescription) {
            try {
                await peerConnection.addIceCandidate(new RTCIceCandidate(data.candidate));
            } catch (_) {}
        } else if (data.candidate) {
            pendingIceCandidates.push(data.candidate);
        }
        await deleteSignalRow(row.id);
    } else if (data.type === 'hangup') {
        await deleteSignalRow(row.id);
        cleanupCall();
    }
}
async function editMessage(msg) {
    if (!msg || msg.sender_phone !== currentUserPhone) return;
    const updated = prompt('Edit your message:', msg.message_text);
    if (updated === null) return;

    const cleanText = updated.trim();
    if (!cleanText || cleanText === msg.message_text) return;

    msg.message_text = cleanText;
    msg.edited_at = new Date().toISOString();
    renderMessages();

    const { error } = await supabaseClient
        .from('genz_messages')
        .update({
            message_text: cleanText,
            edited_at: msg.edited_at
        })
        .eq('id', msg.id)
        .eq('sender_phone', currentUserPhone);

    if (error) {
        alert('Failed to edit message: ' + error.message);
        await fetchConversation();
        return;
    }

    await fetchConversation();
}

function subscribeRealtime() {
    if (realtimeChannel) supabaseClient.removeChannel(realtimeChannel);

    realtimeChannel = supabaseClient
        .channel('genz-chat-live-updates')
        .on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'genz_messages' },
            async (payload) => {
                const row = payload.new;
                if (!row) return;

                if (row.is_call_signal && row.receiver_phone === currentUserPhone) {
                    await handleIncomingCallSignal(row);
                    return;
                }

                if (row.receiver_phone === currentUserPhone) {
                    if (!playedNotificationIds.has(row.id)) {
                        playedNotificationIds.add(row.id);
                        await handleIncomingMessageAlert(row.sender_phone, row.message_text || 'New message');
                    }
                    if (activeContactPhone === row.sender_phone) {
                        const alreadyExists = activeMessages.some((m) => String(m.id) === String(row.id));
                        if (!alreadyExists) {
                            activeMessages = [...activeMessages, row];
                            saveCachedMessages(currentUserPhone, activeContactPhone, activeMessages);
                            renderMessages();
                        }
                    }
                }

                if (activeContactPhone) {
                    await fetchConversation();
                }
                await loadSavedContacts();
            }
        )
        .on(
            'postgres_changes',
            { event: 'UPDATE', schema: 'public', table: 'genz_messages' },
            async () => {
                if (activeContactPhone) {
                    await fetchConversation();
                }
                await loadSavedContacts();
            }
        )
        .on(
            'postgres_changes',
            { event: 'DELETE', schema: 'public', table: 'genz_messages' },
            async () => {
                if (activeContactPhone) {
                    await fetchConversation();
                }
                await loadSavedContacts();
            }
        )
        .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'genz_accounts' },
            async () => {
                await refreshContactsMeta();
            }
        )
        .subscribe();
}

function startExpiryWatcher() {
    if (cleanupInterval) clearInterval(cleanupInterval);

    cleanupInterval = setInterval(async () => {
        if (!activeMessages.length) return;
        const now = Date.now();
        const expiredIds = activeMessages
            .filter((msg) => msg.expires_at && new Date(msg.expires_at).getTime() <= now)
            .map((msg) => msg.id);

        if (expiredIds.length > 0) {
            await supabaseClient.from('genz_messages').delete().in('id', expiredIds);
            await Promise.all([
                fetchConversation(),
                loadSavedContacts()
            ]);
        } else {
            const hasExpiring = activeMessages.some((m) => Boolean(m.expires_at));
            if (hasExpiring) {
                updateMessageTimersOnly();
            }
        }
    }, 1000);
}

function updateMessageTimersOnly() {
    const now = Date.now();
    const timerEls = messagesFeed.querySelectorAll('[data-expires-at]');
    timerEls.forEach((el) => {
        const expIso = el.getAttribute('data-expires-at');
        const editedSuffix = el.getAttribute('data-edited') || '';
        if (!expIso) return;
        const remainingSec = Math.max(0, Math.ceil((new Date(expIso).getTime() - now) / 1000));
        const mins = Math.floor(remainingSec / 60);
        const secs = remainingSec % 60;
        el.textContent = `Deletes in ${mins}:${String(secs).padStart(2, '0')}${editedSuffix}`;
    });
}

function getReceiptHtml(msg) {
    if (msg.read_at || msg.opened_at) {
        return '<span class="receipt-ticks read" title="Read">✓✓</span>';
    }

    const peer = contacts.find((c) => c.phone === msg.receiver_phone);
    if (peer && peer.isOnline) {
        return '<span class="receipt-ticks delivered" title="Online / Delivered">✓✓</span>';
    }

    return '<span class="receipt-ticks sent" title="Sent">✓</span>';
}

function updateReceiptsOnly() {
    if (!activeContactPhone || !activeMessages.length) return;
    const bubbles = messagesFeed.querySelectorAll('.msg-bubble.msg-out');
    let idx = 0;
    activeMessages.forEach((msg) => {
        if (msg.sender_phone !== currentUserPhone) return;
        const bubble = bubbles[idx++];
        if (!bubble) return;
        const footer = bubble.querySelector('.msg-footer');
        if (!footer) return;
        const existingTicks = footer.querySelector('.receipt-ticks');
        if (existingTicks) existingTicks.remove();
        footer.insertAdjacentHTML('beforeend', getReceiptHtml(msg));
    });
}

function renderMessages() {
    const currentlyPlayingId = activeVnMsgId;
    const wasPlaying = Boolean(activeVnSource);
    const savedOffset = currentlyPlayingId && activeVnBuffer
        ? Math.min(activeVnBuffer.duration, activeVnOffsetSec + ((audioCtx?.currentTime || activeVnStartTime) - activeVnStartTime))
        : 0;

    if (activeVnUiTimer) {
        clearInterval(activeVnUiTimer);
        activeVnUiTimer = null;
    }
    if (activeVnSource) {
        try {
            activeVnSource.onended = null;
            activeVnSource.stop();
            activeVnSource.disconnect();
        } catch (_) {}
        activeVnSource = null;
    }
    activeVnMsgId = null;
    activeVnBuffer = null;

    messagesFeed.innerHTML = '';

    if (!activeContactPhone) {
        messagesFeed.innerHTML = '<div class="empty-state">Select a contact from Saved Contacts on the left or add a new one above.</div>';
        return;
    }

    if (activeMessages.length === 0) {
        messagesFeed.innerHTML = '<div class="empty-state">No messages yet. Start the conversation.</div>';
        return;
    }

    const now = Date.now();

    activeMessages.forEach((msg) => {
        const isMine = msg.sender_phone === currentUserPhone;
        const bubble = document.createElement('div');
        bubble.className = `msg-bubble ${isMine ? 'msg-out' : 'msg-in'}`;

        let timerLabel = 'Not opened yet';
        if (msg.expires_at) {
            const remainingSec = Math.max(0, Math.ceil((new Date(msg.expires_at).getTime() - now) / 1000));
            const mins = Math.floor(remainingSec / 60);
            const secs = remainingSec % 60;
            timerLabel = `Deletes in ${mins}:${String(secs).padStart(2, '0')}`;
        }

        const editedLabel = msg.edited_at ? ' • edited' : '';
        const receiptHtml = isMine ? getReceiptHtml(msg) : '';

        const topRow = document.createElement('div');
        topRow.className = 'msg-top-row';

        const contentCol = document.createElement('div');
        contentCol.className = 'msg-text';

        if (msg.audio_data) {
            const msgKey = String(msg.id);
            const voiceBox = document.createElement('div');
            voiceBox.className = 'vn-player-row';
            voiceBox.setAttribute('data-vn-id', msgKey);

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

            const cachedBuf = decodedAudioCache.get(msgKey);
            if (cachedBuf) {
                playBtn.disabled = false;
                playBtn.textContent = 'Play';
                timeLabel.textContent = `0:00 / ${formatClockSec(cachedBuf.duration)}`;
                if (wasPlaying && currentlyPlayingId === msgKey) {
                    setTimeout(() => {
                        if (playBtn.isConnected) {
                            startBufferPlaybackFrom(msgKey, cachedBuf, savedOffset);
                        }
                    }, 0);
                }
            } else {
                playBtn.disabled = true;
                playBtn.textContent = 'Downloading...';
                decodeVoiceDataUrl(msgKey, msg.audio_data).then((buf) => {
                    if (!playBtn.isConnected) return;
                    if (buf) {
                        playBtn.disabled = false;
                        playBtn.textContent = 'Play';
                        timeLabel.textContent = `0:00 / ${formatClockSec(buf.duration)}`;
                        if (wasPlaying && currentlyPlayingId === msgKey) {
                            startBufferPlaybackFrom(msgKey, buf, savedOffset);
                        }
                    } else {
                        playBtn.disabled = false;
                        playBtn.textContent = 'Play';
                    }
                });
            }

            playBtn.addEventListener('click', async (e) => {
                e.stopPropagation();
                if (activeVnMsgId === msgKey && activeVnSource) {
                    stopCurrentVoicePlayback(true);
                    return;
                }
                const buf = decodedAudioCache.get(msgKey) || await decodeVoiceDataUrl(msgKey, msg.audio_data);
                if (!buf) {
                    playBtn.disabled = false;
                    playBtn.textContent = 'Play';
                    return;
                }
                const currentSliderPos = Number(seekInput.value || 0) / 1000;
                startBufferPlaybackFrom(msgKey, buf, currentSliderPos * (buf.duration || 0));
            });

            seekInput.addEventListener('change', async (e) => {
                e.stopPropagation();
                const buf = decodedAudioCache.get(msgKey) || await decodeVoiceDataUrl(msgKey, msg.audio_data);
                if (!buf) return;
                const ratio = Number(seekInput.value || 0) / 1000;
                const targetSec = ratio * (buf.duration || 0);
                timeLabel.textContent = `${formatClockSec(targetSec)} / ${formatClockSec(buf.duration)}`;
                if (activeVnMsgId === msgKey && activeVnSource) {
                    startBufferPlaybackFrom(msgKey, buf, targetSec);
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
                editMessage(msg);
            });
            topRow.appendChild(editBtn);
        }

        const footerDiv = document.createElement('div');
        footerDiv.className = 'msg-footer';

        const timerSpan = document.createElement('span');
        timerSpan.textContent = `${timerLabel}${editedLabel}`;
        if (msg.expires_at) {
            timerSpan.setAttribute('data-expires-at', msg.expires_at);
            if (editedLabel) timerSpan.setAttribute('data-edited', editedLabel);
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

const savedSessionPhone = localStorage.getItem(SESSION_STORAGE_KEY);
if (savedSessionPhone) {
    enterChatApp(savedSessionPhone);
}
