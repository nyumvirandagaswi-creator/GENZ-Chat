const SUPABASE_URL = 'https://jgzqpacipsixuzqbavrp.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_jPkj--OYtigrj_tQGttX6Q_Y7PgyyHM';

const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const TEN_MINUTES_MS = 10 * 60 * 1000;
const SESSION_STORAGE_KEY = 'genz_chat_session_phone';
const THEME_STORAGE_KEY = 'genz_chat_theme';

let authMode = 'login';
let currentUserPhone = '';
let currentUserAvatar = '';
let activeContactPhone = '';
let contacts = [];
let activeMessages = [];
let realtimeChannel = null;
let cleanupInterval = null;
let presenceInterval = null;

// Elements
const authScreen = document.getElementById('authScreen');
const chatApp = document.getElementById('chatApp');
const contactsSidebar = document.getElementById('contactsSidebar');
const chatPanel = document.getElementById('chatPanel');
const backToContactsBtn = document.getElementById('backToContactsBtn');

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
const messagesFeed = document.getElementById('messagesFeed');
const messageForm = document.getElementById('messageForm');
const messageInput = document.getElementById('messageInput');
const sendMessageBtn = document.getElementById('sendMessageBtn');

// Theme management (Dark / Light)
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
    return clean ? clean.charAt(0).toUpperCase() : 'G';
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

    const timeStr = dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (isSameDay) {
        return `Last seen today at ${timeStr}`;
    }
    const dateStr = dt.toLocaleDateString([], { month: 'short', day: 'numeric' });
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

// Presence / Online & Last Seen tracking
async function setOnlineStatus(isOnline) {
    if (!currentUserPhone) return;
    await supabaseClient
        .from('genz_accounts')
        .update({
            is_online: Boolean(isOnline),
            last_seen: new Date().toISOString()
        })
        .eq('phone_number', currentUserPhone);
}

function startPresenceHeartbeat() {
    if (presenceInterval) clearInterval(presenceInterval);
    setOnlineStatus(!document.hidden);

    presenceInterval = setInterval(async () => {
        if (!currentUserPhone) return;
        await setOnlineStatus(!document.hidden);
        await refreshContactsPresence();
    }, 20000);
}

document.addEventListener('visibilitychange', () => {
    if (!currentUserPhone) return;
    setOnlineStatus(!document.hidden);
});

window.addEventListener('beforeunload', () => {
    if (!currentUserPhone) return;
    setOnlineStatus(false);
});

// Switch between Log In and Create Account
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

// 1. Create Account or Log In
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
                    is_online: true,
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
    renderAvatarElement(currentUserAvatarImg, currentUserAvatarFallback, currentUserAvatar, currentUserPhone);
}

// Change profile picture and save to genz_accounts
avatarFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || !currentUserPhone) return;

    if (file.size > 900 * 1024) {
        alert('Please select an image smaller than 900 KB.');
        avatarFileInput.value = '';
        return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
        const dataUrl = String(reader.result || '');
        const { error } = await supabaseClient
            .from('genz_accounts')
            .update({ avatar_url: dataUrl })
            .eq('phone_number', currentUserPhone);

        if (error) {
            alert('Failed to update profile picture: ' + error.message);
            return;
        }

        currentUserAvatar = dataUrl;
        renderAvatarElement(currentUserAvatarImg, currentUserAvatarFallback, currentUserAvatar, currentUserPhone);
        await loadSavedContacts();
    };
    reader.readAsDataURL(file);
});

async function enterChatApp(phone) {
    currentUserPhone = phone;
    localStorage.setItem(SESSION_STORAGE_KEY, phone);
    currentUserLabel.textContent = phone;
    authScreen.style.display = 'none';
    chatApp.style.display = 'flex';
    authForm.reset();

    await setOnlineStatus(true);
    await loadCurrentAccountProfile();
    await loadSavedContacts();
    showContactsView();
    startPresenceHeartbeat();
    subscribeRealtime();
    startExpiryWatcher();
}

// 2. Log Out
logoutBtn.addEventListener('click', async () => {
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

    messageInput.disabled = true;
    sendMessageBtn.disabled = true;
    backToContactsBtn.style.display = 'none';
    renderAvatarElement(activeChatAvatarImg, activeChatAvatarFallback, '', '?');
    activeChatTitle.textContent = 'Select a saved contact to start chatting';
    activeChatSubtitle.textContent = '';
    messagesFeed.innerHTML = '<div class="empty-state">Select a contact from Saved Contacts on the left or add a new one above.</div>';

    chatApp.style.display = 'none';
    authScreen.style.display = 'block';
});

// 3. Load permanently saved contacts + profile pictures + online/last seen
async function loadSavedContacts() {
    const contactMap = new Map();

    const { data: savedRows, error } = await supabaseClient
        .from('genz_contacts')
        .select('contact_phone, contact_name')
        .eq('owner_phone', currentUserPhone)
        .order('created_at', { ascending: false });

    const phones = [];
    if (!error && savedRows) {
        savedRows.forEach((row) => {
            if (row.contact_phone && row.contact_phone !== currentUserPhone && !contactMap.has(row.contact_phone)) {
                const cleanName = normalizeName(row.contact_name);
                contactMap.set(row.contact_phone, {
                    phone: row.contact_phone,
                    name: cleanName || row.contact_phone,
                    avatarUrl: '',
                    isOnline: false,
                    lastSeen: null
                });
                phones.push(row.contact_phone);
            }
        });
    }

    if (phones.length > 0) {
        const { data: accountsData } = await supabaseClient
            .from('genz_accounts')
            .select('phone_number, avatar_url, is_online, last_seen')
            .in('phone_number', phones);

        if (accountsData) {
            accountsData.forEach((acc) => {
                const item = contactMap.get(acc.phone_number);
                if (item) {
                    item.avatarUrl = acc.avatar_url || '';
                    item.isOnline = Boolean(acc.is_online);
                    item.lastSeen = acc.last_seen || null;
                }
            });
        }
    }

    contacts = Array.from(contactMap.values());
    renderContacts(contactSearch ? contactSearch.value.trim() : '');
    updateActiveChatHeader();
}

async function refreshContactsPresence() {
    if (!contacts.length) return;
    const phones = contacts.map((c) => c.phone);
    const { data: accountsData } = await supabaseClient
        .from('genz_accounts')
        .select('phone_number, avatar_url, is_online, last_seen')
        .in('phone_number', phones);

    if (!accountsData) return;

    const map = new Map(accountsData.map((a) => [a.phone_number, a]));
    contacts = contacts.map((c) => {
        const acc = map.get(c.phone);
        if (!acc) return c;
        return {
            ...c,
            avatarUrl: acc.avatar_url || c.avatarUrl,
            isOnline: Boolean(acc.is_online),
            lastSeen: acc.last_seen || c.lastSeen
        };
    });

    renderContacts(contactSearch ? contactSearch.value.trim() : '');
    updateActiveChatHeader();
    renderMessages();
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
        : `${activeContactPhone} • Opened messages auto-delete after 10 minutes`;
}

// Save a new contact (name + phone) permanently into genz_contacts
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

        li.innerHTML = `
            <div class="contact-left">
                ${avatarHtml}
                <div class="contact-meta">
                    <strong class="contact-title">${escapeHtml(c.name)}</strong>
                    <small class="contact-sub">${escapeHtml(c.phone)} • ${escapeHtml(statusLabel)}</small>
                </div>
            </div>
            <span class="contact-tag">${c.isOnline ? '●' : 'Chat'}</span>
        `;
        li.addEventListener('click', () => selectContact(c.phone));
        contactsList.appendChild(li);
    });
}

// 4. Select a contact and open the conversation page
async function selectContact(phone) {
    activeContactPhone = phone;
    messageInput.disabled = false;
    sendMessageBtn.disabled = false;
    messageInput.focus();

    updateActiveChatHeader();
    renderContacts(contactSearch ? contactSearch.value.trim() : '');
    showChatView();

    await fetchConversation();
}

async function fetchConversation() {
    if (!activeContactPhone) return;

    const { data, error } = await supabaseClient
        .from('genz_messages')
        .select('*')
        .or(
            `and(sender_phone.eq.${currentUserPhone},receiver_phone.eq.${activeContactPhone}),and(sender_phone.eq.${activeContactPhone},receiver_phone.eq.${currentUserPhone})`
        )
        .order('created_at', { ascending: true });

    if (error) {
        console.error(error.message);
        return;
    }

    const now = Date.now();
    const validMessages = [];

    for (const msg of (data || [])) {
        if (msg.expires_at && new Date(msg.expires_at).getTime() <= now) {
            await deleteMessageById(msg.id);
            continue;
        }

        // When current user opens/views incoming messages, mark read_at + start 10-minute self-destruct timer
        if (msg.receiver_phone === currentUserPhone && (!msg.expires_at || !msg.read_at)) {
            const openedAtIso = msg.opened_at || new Date(now).toISOString();
            const expiresAtIso = msg.expires_at || new Date(now + TEN_MINUTES_MS).toISOString();
            const readAtIso = msg.read_at || new Date(now).toISOString();

            msg.opened_at = openedAtIso;
            msg.expires_at = expiresAtIso;
            msg.read_at = readAtIso;

            await supabaseClient
                .from('genz_messages')
                .update({
                    opened_at: openedAtIso,
                    expires_at: expiresAtIso,
                    read_at: readAtIso
                })
                .eq('id', msg.id);
        }

        validMessages.push(msg);
    }

    activeMessages = validMessages;
    renderMessages();
}

// 5. Send a message
messageForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = messageInput.value.trim();
    if (!text || !activeContactPhone) return;

    sendMessageBtn.disabled = true;

    const { error } = await supabaseClient
        .from('genz_messages')
        .insert([{
            sender_phone: currentUserPhone,
            receiver_phone: activeContactPhone,
            message_text: text,
            delivered_at: new Date().toISOString()
        }]);

    sendMessageBtn.disabled = false;

    if (error) {
        alert('Failed to send message: ' + error.message);
        return;
    }

    messageInput.value = '';
    messageInput.focus();
    await fetchConversation();
});

// 6. Real-time updates for messages & account presence
function subscribeRealtime() {
    if (realtimeChannel) supabaseClient.removeChannel(realtimeChannel);

    realtimeChannel = supabaseClient
        .channel('genz-chat-live-updates')
        .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'genz_messages' },
            async () => {
                if (activeContactPhone) {
                    await fetchConversation();
                }
            }
        )
        .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'genz_accounts' },
            async () => {
                await refreshContactsPresence();
            }
        )
        .subscribe();
}

// 7. Check every second for messages past their 10-minute opened window
function startExpiryWatcher() {
    if (cleanupInterval) clearInterval(cleanupInterval);

    cleanupInterval = setInterval(async () => {
        if (!activeMessages.length) return;
        const now = Date.now();
        let changed = false;

        for (const msg of activeMessages) {
            if (msg.expires_at && new Date(msg.expires_at).getTime() <= now) {
                await deleteMessageById(msg.id);
                changed = true;
            }
        }

        if (changed) {
            await fetchConversation();
        } else {
            renderMessages();
        }
    }, 1000);
}

async function deleteMessageById(id) {
    await supabaseClient.from('genz_messages').delete().eq('id', id);
}

function getReceiptHtml(msg) {
    // Green double tick when recipient opened/read the message
    if (msg.read_at || msg.opened_at) {
        return '<span class="receipt-ticks read" title="Read">✓✓</span>';
    }

    // Grey double tick only if the recipient is currently online
    const peer = contacts.find((c) => c.phone === msg.receiver_phone);
    if (peer && peer.isOnline) {
        return '<span class="receipt-ticks delivered" title="Online / Delivered">✓✓</span>';
    }

    // Single tick when sent to server/database while recipient is offline
    return '<span class="receipt-ticks sent" title="Sent">✓</span>';
}

function renderMessages() {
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

        const receiptHtml = isMine ? getReceiptHtml(msg) : '';

        bubble.innerHTML = `
            <div>${escapeHtml(msg.message_text)}</div>
            <div class="msg-footer">
                <span>${timerLabel}</span>
                ${receiptHtml}
            </div>
        `;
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

// Restore active session if user has not logged out
const savedSessionPhone = localStorage.getItem(SESSION_STORAGE_KEY);
if (savedSessionPhone) {
    enterChatApp(savedSessionPhone);
}
