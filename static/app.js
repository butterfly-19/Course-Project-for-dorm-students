const tg = window.Telegram.WebApp;
tg.ready();
tg.expand();

const ADMIN_ID = 672475557;
const user = tg.initDataUnsafe.user || {};
const userId = user.id;

function escapeHtml(value) {
    return String(value || '').replace(/[&<>"']/g, (character) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[character]));
}

// ===== Вкладки =====
document.querySelectorAll('.tab').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(btn.dataset.tab).classList.add('active');
        
        if (btn.dataset.tab === 'search') {
            loadCandidates();
        }
        if (btn.dataset.tab === 'chats') {
            loadChats();
        }
        if (btn.dataset.tab === 'admin') {
            loadApproved();
        }
    });
});

// Админ-вкладка только для тебя
if (userId === ADMIN_ID) {
    const tabs = document.getElementById('tabs');
    const adminBtn = document.createElement('button');
    adminBtn.className = 'tab nav-link';
    adminBtn.dataset.tab = 'admin';
    adminBtn.innerHTML = `
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6M9 9h.01M15 9h.01M9 12h.01M15 12h.01"/></svg>
        <span>Админ</span>
    `;
    tabs.appendChild(adminBtn);

    adminBtn.addEventListener('click', () => {
        document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
        adminBtn.classList.add('active');
        document.getElementById('admin').classList.add('active');
        loadApproved();
    });
}

// ===== Профиль =====
async function loadProfile() {
    if (!userId) return;
    
    const res = await fetch(`/api/profile/${userId}`);
    const data = await res.json();
    
    if (data.exists) {
        document.getElementById('name').value = data.name || '';
        document.getElementById('gender').value = data.gender || 'Парень';
        document.getElementById('dorm').value = data.dorm || '';
        document.getElementById('floor').value = data.floor || '';
        document.getElementById('sleep_mode').value = data.sleep_mode || 'Сова';
        document.getElementById('schedule').value = data.schedule || '';
        document.getElementById('lifestyle').value = data.lifestyle || '';
        document.getElementById('campus').value = data.campus || '';
        document.getElementById('description').value = data.description || '';
        document.getElementById('study_direction').value = data.study_direction || '';
        document.getElementById('study_year').value = data.study_year || '';
        
        const statusEl = document.getElementById('profile-status');
        const statuses = {
            pending: {
                title: 'На модерации',
                message: 'Анкета ожидает проверки администратором.',
                icon: '<circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path>'
            },
            approved: {
                title: 'Анкета одобрена',
                message: 'Она уже доступна в поиске соседей.',
                icon: '<path d="m5 12 4 4L19 6"></path>'
            },
            rejected: {
                title: 'Анкета отклонена',
                message: 'Измени данные и отправь анкету повторно.',
                icon: '<path d="m18 6-12 12M6 6l12 12"></path>'
            }
        };
        const status = statuses[data.status] || {
            title: 'Статус анкеты',
            message: 'Здесь появится информация о проверке анкеты.',
            icon: '<circle cx="12" cy="12" r="9"></circle><path d="M12 11v5M12 8h.01"></path>'
        };

        statusEl.className = `profile-status profile-status-${data.status || 'pending'}`;
        statusEl.innerHTML = `
            <span class="profile-status-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24">${status.icon}</svg>
            </span>
            <span class="profile-status-copy">
                <strong>${status.title}</strong>
                <span>${status.message}</span>
            </span>
        `;
    }
}

document.getElementById('profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();

    const submitBtn = document.querySelector('#profile-form button[type="submit"]');
    const originalText = submitBtn.textContent;
    
    submitBtn.disabled = true;
    submitBtn.textContent = "Отправляем...";

    const profile = {
        user_id: userId,
        username: user.username || null,
        name: document.getElementById('name').value,
        gender: document.getElementById('gender').value,
        dorm: document.getElementById('dorm').value,
        floor: document.getElementById('floor').value,
        sleep_mode: document.getElementById('sleep_mode').value,
        schedule: document.getElementById('schedule').value,
        lifestyle: document.getElementById('lifestyle').value,
        campus: document.getElementById('campus').value,
        description: document.getElementById('description').value,
        study_direction: document.getElementById('study_direction').value.trim(),
        study_year: document.getElementById('study_year').value
    };
    
    try {
        const res = await fetch('/api/profile', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(profile)
        });
        
        const data = await res.json();
        
        if (data.ok) {
            tg.showAlert(data.message);
            loadProfile();
        } else {
            tg.showAlert("Ошибка при сохранении");
        }
    } catch (err) {
        tg.showAlert("Ошибка сети");
    } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = originalText;
    }
});

// ===== Tinder =====
let candidates = [];
let currentIndex = 0;
let lastSkippedUserId = null;

function updateReturnButton() {
    const returnButton = document.getElementById('btn-undo-skip');
    const hasSkippedCandidate = candidates.some(
        candidate => String(candidate.user_id) === String(lastSkippedUserId)
    );
    returnButton.disabled = !hasSkippedCandidate;
}

async function loadCandidates() {
    const res = await fetch(`/api/candidates/${userId}`);
    candidates = await res.json();
    currentIndex = 0;
    updateReturnButton();
    showCurrentCard();
}

function showCurrentCard() {
    const container = document.getElementById('card-container');
    const buttons = document.getElementById('swipe-buttons');
    const noMore = document.getElementById('no-more');
    updateReturnButton();

    if (currentIndex >= candidates.length) {
        container.innerHTML = '';
        buttons.style.display = 'none';
        noMore.style.display = 'block';
        return;
    }

    noMore.style.display = 'none';
    buttons.style.display = 'flex';

    const u = candidates[currentIndex];
    const compatibility = Math.min(100, Math.max(0, Number(u.compatibility) || 0));
    const name = u.name || 'Без имени';
    const initial = name.trim().charAt(0).toUpperCase() || '—';
    const dorm = [u.dorm, u.floor ? `${u.floor} этаж` : ''].filter(Boolean).map(escapeHtml).join(', ');
    const study = [u.study_direction, u.study_year].filter(Boolean).map(escapeHtml).join(' · ');

    container.innerHTML = `
        <div class="card candidate-card">
            <div class="candidate-heading">
                <div class="candidate-initial avatar" aria-hidden="true">${escapeHtml(initial)}</div>
                <div class="candidate-name">
                    <h3>${escapeHtml(name)}</h3>
                    <span>${escapeHtml(u.gender || '')}</span>
                </div>
            </div>
            <div class="candidate-compatibility">
                <div class="candidate-match-row">
                    <span class="candidate-match-label">Совместимость с тобой</span>
                    <span class="badge bg-primary-lt candidate-match-badge">${compatibility}%</span>
                </div>
                <div class="progress progress-sm" role="progressbar" aria-label="Совместимость по анкете" aria-valuenow="${compatibility}" aria-valuemin="0" aria-valuemax="100">
                    <div class="progress-bar bg-primary" style="width: ${compatibility}%"></div>
                </div>
            </div>
            <div class="candidate-facts">
                <div><span>Общежитие</span><strong>${dorm || 'Не указано'}</strong></div>
                <div><span>Учёба</span><strong>${study || 'Не указана'}</strong></div>
                <div><span>Режим сна</span><strong>${escapeHtml(u.sleep_mode || 'Не указан')}</strong></div>
                <div><span>Расписание</span><strong>${escapeHtml(u.schedule || 'Не указано')}</strong></div>
                <div><span>Образ жизни</span><strong>${escapeHtml(u.lifestyle || 'Не указан')}</strong></div>
                <div><span>Учебный корпус</span><strong>${escapeHtml(u.campus || 'Не указан')}</strong></div>
            </div>
            ${u.description ? `<p class="desc">${escapeHtml(u.description)}</p>` : ''}
        </div>
    `;
}

document.getElementById('btn-skip').addEventListener('click', () => {
    lastSkippedUserId = candidates[currentIndex].user_id;
    currentIndex++;
    showCurrentCard();
});

document.getElementById('btn-undo-skip').addEventListener('click', () => {
    const skippedIndex = candidates.findIndex(
        candidate => String(candidate.user_id) === String(lastSkippedUserId)
    );

    if (skippedIndex === -1) return;

    currentIndex = skippedIndex;
    lastSkippedUserId = null;
    showCurrentCard();
});

document.getElementById('btn-like').addEventListener('click', async () => {
    const u = candidates[currentIndex];
    if (!u) return;

    const likeButton = document.getElementById('btn-like');
    likeButton.disabled = true;

    try {
        const res = await fetch('/api/likes', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({user_id: userId, liked_user_id: u.user_id})
        });
        const data = await res.json();

        if (!res.ok || !data.ok) {
            throw new Error('Не удалось сохранить лайк');
        }

        currentIndex++;
        showCurrentCard();
    } catch (err) {
        tg.showAlert('Не удалось сохранить лайк. Попробуй ещё раз.');
    } finally {
        likeButton.disabled = false;
    }
});

// ===== Чаты =====
async function loadChats() {
    const container = document.getElementById('chat-list');
    container.innerHTML = '<div class="card empty-state"><p>Загружаем анкеты…</p></div>';

    try {
        const res = await fetch(`/api/chats/${userId}`);
        const users = await res.json();

        if (!res.ok) {
            throw new Error('Не удалось загрузить список');
        }

        container.innerHTML = '';

        if (users.length === 0) {
            container.innerHTML = '<div class="card empty-state"><h3>Пока нет лайков</h3><p>Понравившиеся анкеты появятся здесь.</p></div>';
            return;
        }

        users.forEach(u => {
            const card = document.createElement('article');
            card.className = 'card chat-card';
            card.innerHTML = `
                <div class="chat-card-heading">
                    <div class="chat-avatar avatar" aria-hidden="true">${escapeHtml((u.name || '').trim().charAt(0).toUpperCase() || '—')}</div>
                    <div class="chat-card-name">
                        <h3>${escapeHtml(u.name || 'Студент')}</h3>
                        <p>${escapeHtml(u.dorm || 'Общежитие не указано')}${u.floor ? ` · ${escapeHtml(u.floor)} этаж` : ''}</p>
                    </div>
                </div>
                <div class="chat-card-details">
                    ${u.study_direction || u.study_year ? `<p>🎓 ${escapeHtml(u.study_direction || 'Направление не указано')} · ${escapeHtml(u.study_year || 'курс не указан')}</p>` : ''}
                    ${u.description ? `<p class="desc">${escapeHtml(u.description)}</p>` : ''}
                </div>
                <div class="chat-card-action"></div>
            `;

            const action = card.querySelector('.chat-card-action');
            if (u.username) {
                const linkButton = document.createElement('button');
                linkButton.type = 'button';
                linkButton.className = 'btn btn-primary chat-link';
                linkButton.textContent = 'Открыть Telegram';
                linkButton.addEventListener('click', () => {
                    tg.openTelegramLink(`https://t.me/${encodeURIComponent(u.username)}`);
                });
                action.appendChild(linkButton);
            } else {
                const note = document.createElement('p');
                note.className = 'chat-no-username';
                note.textContent = 'У пользователя не указан username в Telegram.';
                action.appendChild(note);
            }

            container.appendChild(card);
        });
    } catch (err) {
        container.innerHTML = '<div class="card empty-state"><h3>Не удалось загрузить чаты</h3><p>Проверь соединение и открой вкладку ещё раз.</p></div>';
    }
}

// ===== Админка =====
async function loadApproved() {
    const res = await fetch('/api/admin/approved');
    const users = await res.json();
    
    const container = document.getElementById('admin-list');
    container.innerHTML = '';

    if (users.length === 0) {
        container.innerHTML = '<div class="card empty-state"><h3>Пока нет анкет</h3><p>Когда появятся одобренные анкеты, они будут здесь.</p></div>';
        return;
    }

    users.forEach(u => {
        const card = document.createElement('div');
        card.className = 'card';
        card.innerHTML = `
            <h3>${escapeHtml(u.name || 'Без имени')}</h3>
            <p>Пол: ${escapeHtml(u.gender || 'Не указан')}</p>
            <p>Общежитие: ${escapeHtml(u.dorm || 'Не указано')}${u.floor ? `, ${escapeHtml(u.floor)} этаж` : ''}</p>
            <p>Режим сна: ${escapeHtml(u.sleep_mode || 'Не указан')} · Расписание: ${escapeHtml(u.schedule || 'Не указано')}</p>
            <p>Образ жизни: ${escapeHtml(u.lifestyle || 'Не указан')}</p>
            <p>Учебный корпус: ${escapeHtml(u.campus || 'Не указан')}</p>
            ${u.study_direction || u.study_year ? `<p>Учёба: ${escapeHtml(u.study_direction || 'Направление не указано')} · ${escapeHtml(u.study_year || 'курс не указан')}</p>` : ''}
            ${u.description ? `<p class="desc">${escapeHtml(u.description)}</p>` : ''}
            <p class="admin-id">ID: ${u.user_id}</p>
            <div class="admin-actions">
                ${u.username ? `<a href="https://t.me/${u.username}" target="_blank" rel="noopener noreferrer">Написать</a>` : ''}
                <button type="button" onclick="deleteUser(${u.user_id})">Удалить</button>
            </div>
        `;
        container.appendChild(card);
    });
}

async function deleteUser(userIdToDelete) {
    if (!confirm('Точно удалить эту анкету?')) return;

    const res = await fetch(`/api/admin/delete/${userIdToDelete}`, {
        method: 'DELETE'
    });
    const data = await res.json();

    if (data.ok) {
        tg.showAlert('Анкета удалена');
        loadApproved();
    } else {
        tg.showAlert('Ошибка при удалении');
    }
}

// Запуск
loadProfile();
