const SUPABASE_URL = 'https://jgzqpacipsixuzqbavrp.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_jPkj--OYtigrj_tQGttX6Q_Y7PgyyHM';

const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const TEN_MINUTES_MS = 10 * 60 * 1000;
const SESSION_STORAGE_KEY = 'genz_chat_session_phone';

let authMode = 'login'; // 'login' or 'signup'
let currentUserPhone = '';
let activeContactPhone = '';
let contacts = [];
let activeMessages = [];
let realtimeChannel = null;
let cleanupInterval = null;

// Elements
const authScreen = document.getElementById('authScreen');
const chatApp = document.getElementById('chatApp');
const contactsSidebar = document.getElementById('contactsSidebar');
const chatPanel = document.getElementById('chatPanel');
const backToContactsBtn = document.getElementById('backToContactsBtn');

const tabLogin = document.getElementById('tabLogin');
const tabSignup = document.getElementById('tabSignup');
const authForm = document.getElementById('authForm');
const authPhoneInput = document.getElementById('authPhone');
const authPasswordInput = document.getElementById('authPassword');
const authSubmitBtn = document.getElementById('authSubmitBtn');
const authHint = document.getElementById('authHint');

const currentUserLabel = document.getElementById('currentUserLabel');
const logoutBtn = document.getElementById('logoutBtn');
const addContactForm = document.getElementById('addContactForm');
const newContactNameInput = document.getElementById('newContactName');
const newContactPhoneInput = document.getElementById('newContactPhone');
const contactSearch = document.getElementById('contactSearch');
const contactsList = document.getElementById('contactsList');
const activeChatTitle = document.getElementById('activeChatTitle');
const activeChatSubtitle = document.getElementById('activeChatSubtitle');
const messagesFeed = document.getElementById('messagesFeed');
const messageForm = document.getElementById('messageForm');
const messageInput = document.getElementById('messageInput');
const sendMessageBtn = document.getElementById('sendMessageBtn');

function normalizePhone(raw) {
    return String(raw || '').replace(/[^\d+]/g, '').trim();
}

function normalizeName(raw) {
    return String(raw || '').replace(/\s+/g, ' ').trim();
}

function isMobileView() {
    return window.innerWidth <= 768;
}

function showContactsView() {
    activeContactPhone = '';
    if (isMobileView()) {
        contactsSidebar.style.display = 'flex';
        chatPanel.style.display = 'none';
    } else {
        contactsSidebar.style.display = 'flex';
        chatPanel.style.display = 'flex';
    }
    backToContactsBtn.style.display = 'none';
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

backToContactsBtn.addEventListener('click', () => {
    showContactsView();
});

window.addEventListener('resize', () => {
    if (chatApp.style.display === 'none') return;
    if (activeContactPhone) {
        showChatView();
    } else {
        showContactsView();
    }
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
                .insert([{ phone_number: phone, password }]);

            if (insertError) throw insertError;

            enterChatApp(phone);
        } else {
            const { data: account, error: loginError } = await supabaseClient
                .from('genz_accounts')
                .select('phone_number, password')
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

            enterChatApp(phone);
        }
    } catch (err) {
        alert('Authentication error: ' + err.message);
    } finally {
        authSubmitBtn.disabled = false;
        authSubmitBtn.textContent = originalLabel;
    }
});

async function enterChatApp(phone) {
    currentUserPhone = phone;
    localStorage.setItem(SESSION_STORAGE_KEY, phone);
    currentUserLabel.textContent = phone;
    authScreen.style.display = 'none';
    chatApp.style.display = 'flex';
    authForm.reset();

    await loadSavedContacts();
    showContactsView();
    subscribeRealtime();
    startExpiryWatcher();
}

// 2. Log Out
logoutBtn.addEventListener('click', () => {
    localStorage.removeItem(SESSION_STORAGE_KEY);
    if (realtimeChannel) supabaseClient.removeChannel(realtimeChannel);
    if (cleanupInterval) clearInterval(cleanupInterval);

    currentUserPhone = '';
    activeContactPhone = '';
    contacts = [];
    activeMessages = [];

    messageInput.disabled = true;
    sendMessageBtn.disabled = true;
    backToContactsBtn.style.display = 'none';
    activeChatTitle.textContent = 'Select a saved contact to start chatting';
    activeChatSubtitle.textContent = '';
    messagesFeed.innerHTML = '<div class="empty-state">Select a contact from Saved Contacts on the left or add a new one above.</div>';

    chatApp.style.display = 'none';
    authScreen.style.display = 'block';
});

// 3. Load permanently saved contacts (name + phone) from genz_contacts
async function loadSavedContacts() {
    const contactMap = new Map();

    const { data: savedRows, error } = await supabaseClient
        .from('genz_contacts')
        .select('contact_phone, contact_name')
        .eq('owner_phone', currentUserPhone)
        .order('created_at', { ascending: false });

    if (!error && savedRows) {
        savedRows.forEach((row) => {
            if (row.contact_phone && row.contact_phone !== currentUserPhone && !contactMap.has(row.contact_phone)) {
                const cleanName = normalizeName(row.contact_name);
                contactMap.set(row.contact_phone, {
                    phone: row.contact_phone,
                    name: cleanName || row.contact_phone
                });
            }
        });
    }

    contacts = Array.from(contactMap.values());
    renderContacts(contactSearch ? contactSearch.value.trim() : '');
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
        li.innerHTML = `
            <div class="contact-meta">
                <strong class="contact-title">${escapeHtml(c.name)}</strong>
                <small class="contact-sub">${escapeHtml(c.phone)}</small>
            </div>
            <span class="contact-tag">Open</span>
        `;
        li.addEventListener('click', () => selectContact(c.phone));
        contactsList.appendChild(li);
    });
}

// 4. Select a contact and open the chat conversation page
async function selectContact(phone) {
    activeContactPhone = phone;
    const found = contacts.find((c) => c.phone === phone);
    const displayName = found ? found.name : phone;

    activeChatTitle.textContent = displayName;
    activeChatSubtitle.textContent = `${phone} • Opened messages auto-delete after 10 minutes`;
    messageInput.disabled = false;
    sendMessageBtn.disabled = false;
    messageInput.focus();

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

        // Start the 10-minute timer once the recipient opens the message
        if (msg.receiver_phone === currentUserPhone && !msg.expires_at) {
            const openedAtIso = new Date(now).toISOString();
            const expiresAtIso = new Date(now + TEN_MINUTES_MS).toISOString();
            msg.opened_at = openedAtIso;
            msg.expires_at = expiresAtIso;

            await supabaseClient
                .from('genz_messages')
                .update({ opened_at: openedAtIso, expires_at: expiresAtIso })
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
            message_text: text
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

// 6. Real-time updates
function subscribeRealtime() {
    if (realtimeChannel) supabaseClient.removeChannel(realtimeChannel);

    realtimeChannel = supabaseClient
        .channel('genz-chat-messages-room')
        .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'genz_messages' },
            async () => {
                if (activeContactPhone) {
                    await fetchConversation();
                }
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

        bubble.innerHTML = `
            <div>${escapeHtml(msg.message_text)}</div>
            <span class="msg-meta">${timerLabel}</span>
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
