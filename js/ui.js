import GUI from 'three/addons/libs/lil-gui.module.min.js';
import { state, guiParams, defaultParams, materials, presetColors, numCustomSlots } from './state.js';
import { explodeBricks, pushHistory, restoreBricks, undo, redo } from './scene.js';
import { saveToFile, loadFromText, scheduleAutosave, flushAutosave } from './storage.js';
import { snapPreviewCamera } from './camera.js';
import { spawnDog, removeAllAnimalsWithEffect } from './entities.js';
import { clearAllFoodWithEffect } from './food.js';
import { onPointerCancel } from './input.js';
import { setupToyUI } from './toy-ui.js';
import { clearTrain, spawnTrain } from './train.js';
import { ANIMAL_CATEGORIES, ANIMAL_NAMES } from './animal-catalog.js';

export function setupPalette() {
    const panel = document.getElementById('palette-panel');
    state.popup = document.getElementById('palette-popup');

    const presetRow = document.createElement('div');
    presetRow.className = 'palette-row';
    const customRow = document.createElement('div');
    customRow.className = 'palette-row';

    presetColors.forEach((color, idx) => {
        const btn = document.createElement('div');
        btn.className = 'color-btn' + (idx === 0 ? ' active' : '');
        btn.style.backgroundColor = color;
        btn.setAttribute('data-slot', `preset-${idx}`);
        presetRow.appendChild(btn);
    });
    for (let i = 0; i < numCustomSlots; i++) {
        const btn = document.createElement('div');
        btn.className = 'color-btn custom-slot';
        btn.style.backgroundColor = '#FFFFFF';
        btn.setAttribute('data-slot', `custom-${i}`);
        customRow.appendChild(btn);
    }

    panel.appendChild(presetRow);
    panel.appendChild(customRow);

    const btns = document.querySelectorAll('.color-btn');
    btns.forEach(btn => {
        btn.addEventListener('pointerdown', (e) => {
            if (e.button === 0) {
                state.popup.style.display = 'none';
                btns.forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                state.currentSlot = btn.getAttribute('data-slot');
                state.rollOverMaterial.color.copy(materials[state.currentSlot].color);
                if (window.syncGUIToSlot) window.syncGUIToSlot(state.currentSlot);
            }
        });

        btn.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            openColorPopup(btn.getAttribute('data-slot'), e.clientX, e.clientY);
        });
    });

    function openColorPopup(slot, x, y) {
        state.selectedSlotForPopup = slot;
        const mat = materials[state.selectedSlotForPopup];

        state.popup.style.display = 'flex';
        const { width, height } = state.popup.getBoundingClientRect();
        state.popup.style.left = `${Math.max(8, Math.min(x, window.innerWidth - width - 8))}px`;
        state.popup.style.top = `${Math.max(8, Math.min(y, window.innerHeight - height - 8))}px`;

        document.getElementById('pop-color').value = '#' + mat.color.getHexString();
        document.getElementById('pop-roughness').value = mat.roughness;
    }

    // 우클릭이 없는 휴대폰에서도 지금 고른 칸의 색을 바꿀 수 있다.
    document.getElementById('btn-edit-color').addEventListener('click', event => {
        const { left, top } = event.currentTarget.getBoundingClientRect();
        const edge = panel.getBoundingClientRect().right - 190; // 오른쪽 도구 막대를 가리지 않게
        openColorPopup(state.currentSlot, Math.min(left, edge), top - 170);
    });

    document.addEventListener('pointerdown', (e) => {
        if (!e.target.closest('#palette-popup') && !e.target.closest('.color-btn')) {
            if (state.popup) state.popup.style.display = 'none';
        }
    });

    // Color Picker listener
    const popColor = document.getElementById('pop-color');
    if (popColor) {
        popColor.addEventListener('input', (e) => {
            if (!state.selectedSlotForPopup) return;
            const mat = materials[state.selectedSlotForPopup];
            const hex = e.target.value;
            mat.color.set(hex);
            updatePaletteIcon(state.selectedSlotForPopup, hex);
            if (state.currentSlot === state.selectedSlotForPopup) state.rollOverMaterial.color.set(hex);
            if (guiParams.block.slotTarget === state.selectedSlotForPopup && window.syncGUIToSlot) window.syncGUIToSlot(state.selectedSlotForPopup);
        });
        popColor.addEventListener('change', pushHistory);
    }

    ['roughness'].forEach(id => {
        const el = document.getElementById(`pop-${id}`);
        if (el) {
            el.addEventListener('input', () => {
                const val = parseFloat(el.value);
                if (!state.selectedSlotForPopup) return;
                const mat = materials[state.selectedSlotForPopup];
                mat[id] = val;
                if (guiParams.block.slotTarget === state.selectedSlotForPopup && window.syncGUIToSlot) window.syncGUIToSlot(state.selectedSlotForPopup);
            });
            el.addEventListener('change', pushHistory);
        }
    });
}

function updatePaletteIcon(slot, hex) {
    const btn = document.querySelector(`.color-btn[data-slot="${slot}"]`);
    if (btn) btn.style.backgroundColor = hex;
}

export function setupModeButtons() {
    const btnBlock = document.getElementById('btn-add');   // 블록 그룹 루프 버튼
    const btnExplode = document.getElementById('btn-explode');
    const btnRestore = document.getElementById('btn-restore');
    const countdownEl = document.getElementById('countdown-overlay');
    const btnAnimal = document.getElementById('add-dog-btn'); // 동물 그룹 루프 버튼
    const btnFood = document.getElementById('btn-food');       // 먹이 그룹 루프 버튼
    const btnEyes = document.getElementById('btn-eyes');
    const btnTrain = document.getElementById('btn-train');
    const btnGrab = document.getElementById('btn-grab');
    const btnAnimalCategory = document.getElementById('btn-animal-category');
    let toyUI = null;

    // ── 블록 그룹 (add ↔ remove 루프 토글) ──
    let blockState = 'add'; // 'add' | 'remove'

    function applyBlockState(s) {
        onPointerCancel();
        blockState = s;
        state.currentMode = s;
        if (s === 'add') {
            btnBlock.textContent = '✏️';
            btnBlock.title = '블록 추가 (클릭 → 제거 모드)';
            btnBlock.classList.remove('remove-mode');
            btnBlock.classList.add('active');
        } else {
            btnBlock.textContent = '⬜';
            btnBlock.title = '블록 제거 (클릭 → 추가 모드)';
            btnBlock.classList.remove('active');
            btnBlock.classList.add('remove-mode');
        }
        // 먹이 모드 비활성화
        if (btnFood) {
            btnFood.classList.remove('active');
        }
        btnEyes.classList.remove('active');
        toyUI?.sync();
    }

    function activateToyMode(mode) {
        onPointerCancel();
        deactivateClearMode();
        state.currentMode = mode;
        btnBlock.classList.remove('active', 'remove-mode');
        btnFood.classList.toggle('active', mode === 'food');
        btnEyes.classList.toggle('active', mode === 'eyes');
        document.getElementById('palette-panel').classList.remove('mobile-open');
        toyUI?.sync();
    }

    btnEyes.addEventListener('click', e => {
        e.stopPropagation();
        activateToyMode('eyes');
        state.onToyNotice?.('눈 붙일 블록을 콕 눌러줘! 👀');
    });

    btnGrab.addEventListener('click', e => {
        e.stopPropagation();
        activateToyMode('grab');
        state.onToyNotice?.('친구를 바로 잡아 끌어줘! 놓으면 사뿐 내려와 ✋');
    });

    btnTrain.addEventListener('click', e => {
        e.stopPropagation();
        activateToyMode('train');
        if (state.train || spawnTrain()) state.onToyNotice?.('기차를 끌면 마법 길을 따라 달려요 🚂');
    });

    btnBlock.addEventListener('click', (e) => {
        e.stopPropagation();
        const wasClearMode = state.animalMode === 'remove';
        deactivateClearMode();
        if (wasClearMode) {
            applyBlockState(blockState);
        } else if (state.currentMode === 'add' || state.currentMode === 'remove') {
            applyBlockState(blockState === 'add' ? 'remove' : 'add');
        } else {
            applyBlockState('add');
        }
    });

    applyBlockState('add'); // 초기값

    // ── 동물 소환 / 카테고리 탭 / 기존 길게 누르기 ──

    let selectedAnimalGroup = 'all';
    let _animalLongPressTimer = null;
    let _animalLongPressFired = false;
    let _animalMenuOpen = false;
    let _animalPointerId = null;

    // 메뉴 DOM 생성
    const animalTypeMenu = document.createElement('div');
    animalTypeMenu.id = 'animal-type-menu';
    animalTypeMenu.setAttribute('role', 'group');
    animalTypeMenu.setAttribute('aria-label', '동물 카테고리');
    ANIMAL_CATEGORIES.forEach(g => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'atm-item' + (g.id === 'all' ? ' atm-selected' : '');
        item.dataset.group = g.id;
        item.title = g.description;
        item.innerHTML = `<span class="atm-icon">${g.icon}</span><span class="atm-label">${g.label}</span>`;
        item.addEventListener('click', (e) => {
            e.stopPropagation();
            selectAnimalGroup(g.id);
            closeAnimalMenu();
            btnAnimalCategory.focus({ preventScroll: true });
            state.onToyNotice?.(g.id === 'all'
                ? `${g.icon} ${g.label} · 동물 버튼을 누르면 친구가 찾아와!`
                : `${g.icon} ${g.label} · 동물 버튼을 누르면 친구가 찾아와! 한 종류만 고르려면 🗂️를 한 번 더`);
        });
        animalTypeMenu.appendChild(item);
    });
    const speciesRow = document.createElement('div');
    speciesRow.className = 'atm-species';
    speciesRow.setAttribute('role', 'group');
    speciesRow.setAttribute('aria-label', '동물 한 종류만 부르기');
    animalTypeMenu.appendChild(speciesRow);
    document.getElementById('ui-layer').appendChild(animalTypeMenu);

    // 고른 카테고리의 동물 이름. 고르면 그 동물만 부르고, 카테고리를 다시 누르면 풀린다.
    let selectedSpecies = null;
    function renderSpecies() {
        const category = ANIMAL_CATEGORIES.find(x => x.id === selectedAnimalGroup);
        speciesRow.replaceChildren(...(category.id === 'all' ? [] : category.types).map(type => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'atm-chip';
            chip.dataset.species = type;
            chip.textContent = ANIMAL_NAMES[type];
            chip.setAttribute('aria-pressed', String(type === selectedSpecies));
            chip.addEventListener('click', e => {
                e.stopPropagation();
                selectedSpecies = type;
                labelAnimalButton(category);
                renderSpecies();
                closeAnimalMenu();
                btnAnimalCategory.focus({ preventScroll: true });
                state.onToyNotice?.(`${category.icon} ${ANIMAL_NAMES[type]} · 동물 버튼을 누르면 찾아와!`);
            });
            return chip;
        }));
    }

    function labelAnimalButton(g) {
        const label = selectedSpecies ? ANIMAL_NAMES[selectedSpecies] : g.label;
        btnAnimal.textContent = g.icon;
        btnAnimal.title = `${label} 소환 · 꾹 누르면 카테고리 선택`;
        btnAnimal.setAttribute('aria-label', `${label} 동물 소환`);
        btnAnimalCategory.title = `동물 카테고리: ${label}`;
        btnAnimalCategory.setAttribute('aria-label', `동물 카테고리 선택 · 현재 ${label}`);
    }

    function selectAnimalGroup(groupId) {
        selectedAnimalGroup = groupId;
        selectedSpecies = null;
        const g = ANIMAL_CATEGORIES.find(x => x.id === groupId);
        if (g && btnAnimal) labelAnimalButton(g);
        renderSpecies();
        animalTypeMenu.querySelectorAll('.atm-item').forEach(el => {
            el.classList.toggle('atm-selected', el.dataset.group === groupId);
            el.setAttribute('aria-pressed', String(el.dataset.group === groupId));
        });
    }

    function openAnimalMenu() {
        _animalMenuOpen = true;
        btnAnimalCategory.setAttribute('aria-expanded', 'true');
        const rect = btnAnimal.getBoundingClientRect();
        animalTypeMenu.style.display = 'flex';
        // 버튼 왼쪽에 메뉴 표시 (버튼 그룹이 우측에 있으므로)
        animalTypeMenu.style.top = `${Math.max(8, Math.min(rect.top, window.innerHeight - animalTypeMenu.offsetHeight - 8))}px`;
        animalTypeMenu.style.left = `${Math.max(8, rect.left - animalTypeMenu.offsetWidth - 8)}px`;
        requestAnimationFrame(() => { if (_animalMenuOpen) animalTypeMenu.classList.add('atm-visible'); });
    }

    function closeAnimalMenu() {
        _animalMenuOpen = false;
        btnAnimalCategory.setAttribute('aria-expanded', 'false');
        animalTypeMenu.classList.remove('atm-visible');
        animalTypeMenu.querySelectorAll('.atm-item').forEach(item => item.classList.remove('atm-hover'));
        setTimeout(() => { if (!_animalMenuOpen) animalTypeMenu.style.display = 'none'; }, 200);
    }

    function cancelAnimalPress() {
        if (_animalLongPressTimer !== null) clearTimeout(_animalLongPressTimer);
        _animalLongPressTimer = null;
        _animalPointerId = null;
        closeAnimalMenu();
    }

    function spawnSelectedAnimal() {
        const wasClearMode = state.animalMode === 'remove';
        deactivateClearMode();
        if (wasClearMode) applyBlockState(blockState);
        const animal = spawnDog(selectedSpecies ?? selectedAnimalGroup);
        if (animal) state.onToyNotice?.(`${animal.displayName || '새 친구'} · ${animal.abilityName || '친구를 톡 눌러 놀아봐!'} ✨`);
    }

    btnAnimalCategory.addEventListener('click', e => {
        e.stopPropagation();
        if (_animalMenuOpen) closeAnimalMenu();
        else openAnimalMenu();
    });
    animalTypeMenu.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
            closeAnimalMenu();
            btnAnimalCategory.focus({ preventScroll: true });
        }
    });

    if (btnAnimal) {
        btnAnimal.addEventListener('pointerdown', (e) => {
            e.stopPropagation();
            if (e.button !== 0 || e.isPrimary === false) return;
            if (_animalLongPressTimer !== null) clearTimeout(_animalLongPressTimer);
            _animalPointerId = e.pointerId;
            _animalLongPressFired = false;
            btnAnimal.setPointerCapture(e.pointerId);
            _animalLongPressTimer = setTimeout(() => {
                _animalLongPressTimer = null;
                _animalLongPressFired = true;
                openAnimalMenu();
            }, 500);
        });

        btnAnimal.addEventListener('pointermove', (e) => {
            if (!_animalMenuOpen) return;
            animalTypeMenu.querySelectorAll('.atm-item').forEach(item => {
                const r = item.getBoundingClientRect();
                const over = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
                item.classList.toggle('atm-hover', over);
            });
        });

        btnAnimal.addEventListener('pointerup', (e) => {
            if (e.pointerId !== _animalPointerId || e.button !== 0) return;
            _animalPointerId = null;
            if (_animalLongPressTimer) { clearTimeout(_animalLongPressTimer); _animalLongPressTimer = null; }
            if (_animalMenuOpen) {
                let selected = false;
                // 드래그 후 메뉴 아이템 위에서 놓으면 해당 타입 선택
                animalTypeMenu.querySelectorAll('.atm-item').forEach(item => {
                    const r = item.getBoundingClientRect();
                    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
                        selectAnimalGroup(item.dataset.group);
                        selected = true;
                    }
                    item.classList.remove('atm-hover');
                });
                if (selected) closeAnimalMenu();
                return;
            }
            if (_animalLongPressFired) return;
            const rect = btnAnimal.getBoundingClientRect();
            if (e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) spawnSelectedAnimal();
        });
        btnAnimal.addEventListener('pointercancel', cancelAnimalPress);
        btnAnimal.addEventListener('lostpointercapture', () => { if (_animalPointerId !== null) cancelAnimalPress(); });
        btnAnimal.addEventListener('click', e => { if (e.detail === 0) spawnSelectedAnimal(); });
        btnAnimal.addEventListener('keydown', e => {
            if (e.key !== 'ArrowDown') return;
            e.preventDefault();
            openAnimalMenu();
            animalTypeMenu.querySelector('.atm-selected').focus({ preventScroll: true });
        });
        btnAnimal.addEventListener('contextmenu', e => e.preventDefault());
        window.addEventListener('blur', cancelAnimalPress);

        // 메뉴 외부 클릭 시 닫기
        document.addEventListener('pointerdown', (e) => {
            if (_animalMenuOpen && !e.target.closest('#animal-type-menu') && e.target !== btnAnimal && e.target !== btnAnimalCategory) {
                closeAnimalMenu();
            }
        }, true);

        selectAnimalGroup('all'); // 초기 아이콘 및 타이틀 설정
    }

    // ── 간식 버튼: 현재 간식으로 돌아오기 / 선택 중 다시 누르면 다음 간식 ──
    if (btnFood) {
        btnFood.addEventListener('click', (e) => {
            e.stopPropagation();
            const recipeName = toyUI.cycleSnack(state.currentMode === 'food' && state.animalMode !== 'remove');
            activateToyMode('food');
            state.onToyNotice?.(`${recipeName} · 친구에게 콕, 바닥에 톡!`);
        });
    }

    // ── 통합 제거 버튼 (클릭 → 제거 모드 토글 / 2초 누름 → 전체 삭제) ──
    const btnClearAll = document.getElementById('btn-clear-all');
    let _clearLongPressTimer = null;
    let _clearLongPressFired = false;
    let _clearPointerId = null;

    function cancelClearPress() {
        if (_clearLongPressTimer !== null) clearTimeout(_clearLongPressTimer);
        _clearLongPressTimer = null;
        _clearPointerId = null;
        if (btnClearAll) btnClearAll.classList.remove('longpress-active');
    }

    // 제거 모드 해제 (다른 버튼 활성화 시 호출)
    function deactivateClearMode() {
        cancelClearPress();
        if (state.animalMode !== 'remove') return;
        state.animalMode = 'spawn';
        if (btnClearAll) {
            btnClearAll.classList.remove('remove-mode', 'longpress-active');
            btnClearAll.title = '친구/먹이/기차 개별 제거 (2초 누름: 전체 삭제)';
        }
    }

    function applyClearMode(active) {
        onPointerCancel();
        state.animalMode = active ? 'remove' : 'spawn';
        if (active) {
            btnClearAll.classList.add('remove-mode');
            btnClearAll.title = '친구/먹이/기차를 눌러 제거 | 2초 누름 → 전체 삭제';
            // 먹이 모드 비활성화
            if (btnFood) {
                btnFood.classList.remove('active');
            }
            // 블록 버튼 시각적 비활성화 (blockState는 유지, currentMode는 복원)
            state.currentMode = blockState;
            btnBlock.classList.remove('active', 'remove-mode');
        } else {
            state.currentMode = blockState;
            if (btnFood) btnFood.classList.remove('active');
            btnClearAll.classList.remove('remove-mode', 'longpress-active');
            btnClearAll.title = '친구/먹이/기차 개별 제거 (2초 누름: 전체 삭제)';
            // 블록 버튼 상태 복원
            if (blockState === 'add') {
                btnBlock.classList.add('active');
                btnBlock.classList.remove('remove-mode');
            } else {
                btnBlock.classList.add('remove-mode');
                btnBlock.classList.remove('active');
            }
        }
        btnEyes.classList.remove('active');
        toyUI?.sync();
    }

    function showClearFlash() {
        const prev = document.getElementById('animal-clear-toast');
        if (prev) prev.remove();
        const toast = document.createElement('div');
        toast.id = 'animal-clear-toast';
        toast.innerHTML = '<span>🧹 전체 삭제 완료!</span>';
        document.getElementById('ui-layer').appendChild(toast);
        setTimeout(() => { if (toast.parentNode) toast.remove(); }, 1500);
    }

    if (btnClearAll) {
        btnClearAll.addEventListener('pointerdown', (e) => {
            e.stopPropagation();
            if (e.button !== 0 || e.isPrimary === false) return;
            cancelClearPress();
            _clearLongPressFired = false;
            _clearPointerId = e.pointerId;

            btnClearAll.setPointerCapture(e.pointerId); // 버튼 밖으로 나가도 pointerup 수신
            btnClearAll.classList.add('longpress-active');
            _clearLongPressTimer = setTimeout(() => {
                _clearLongPressTimer = null;
                _clearLongPressFired = true;
                btnClearAll.classList.remove('longpress-active');
                onPointerCancel();
                clearTrain();
                removeAllAnimalsWithEffect();
                clearAllFoodWithEffect();
                applyClearMode(false);
                showClearFlash();
            }, 2000);
        });

        btnClearAll.addEventListener('pointerup', (e) => {
            if (e.pointerId !== _clearPointerId || e.button !== 0) return;
            cancelClearPress();
            if (_clearLongPressFired) return;

            if (e.button === 0) {
                applyClearMode(state.animalMode !== 'remove');
            }
        });

        btnClearAll.addEventListener('pointermove', e => {
            if (_clearPointerId !== e.pointerId) return;
            const rect = btnClearAll.getBoundingClientRect();
            if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) cancelClearPress();
        });
        btnClearAll.addEventListener('pointercancel', cancelClearPress);
        btnClearAll.addEventListener('lostpointercapture', cancelClearPress);
        btnClearAll.addEventListener('click', e => { if (e.detail === 0) applyClearMode(state.animalMode !== 'remove'); });
        window.addEventListener('blur', cancelClearPress);

        btnClearAll.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); });

        applyClearMode(false);
    }

    toyUI = setupToyUI();

    // ── 폭발 ──
    let explosionInProgress = false;
    let explosionTimer = null;
    btnExplode.addEventListener('click', (e) => {
        e.stopPropagation();
        if (explosionInProgress) return;

        onPointerCancel();
        explosionInProgress = true;

        let count = 3;
        countdownEl.innerText = count;
        countdownEl.style.display = 'block';

        explosionTimer = setInterval(() => {
            count--;
            if (count > 0) {
                countdownEl.innerText = count;
            } else {
                clearInterval(explosionTimer);
                explosionTimer = null;
                countdownEl.style.display = 'none';
                onPointerCancel();
                explodeBricks();
                explosionInProgress = false;
            }
        }, 1000);
    });

    // ── 복원 ──
    btnRestore.addEventListener('click', (e) => {
        e.stopPropagation();
        onPointerCancel();
        if (explosionTimer !== null) {
            clearInterval(explosionTimer);
            explosionTimer = null;
            explosionInProgress = false;
            countdownEl.style.display = 'none';
            return;
        }
        restoreBricks();
    });

    // ── 게임 속도 ──
    const btnGameSpeed = document.getElementById('btn-game-speed');
    if (btnGameSpeed) {
        const cycle = [1, 2, 3];
        const updateLabel = () => {
            const s = state.gameSpeed || 1;
            btnGameSpeed.textContent = `×${s}`;
            btnGameSpeed.title = `배속 ×${s} (클릭 시 ×1 → ×2 → ×3 순환)`;
        };
        updateLabel();
        btnGameSpeed.addEventListener('click', (e) => {
            e.stopPropagation();
            const idx = cycle.indexOf(state.gameSpeed || 1);
            state.gameSpeed = cycle[(idx + 1) % cycle.length];
            updateLabel();
        });
    }

    // ── 모바일 팔레트 ──
    const paletteToggle = document.getElementById('mobile-palette-toggle');
    const palettePanel = document.getElementById('palette-panel');
    if (paletteToggle) {
        paletteToggle.addEventListener('click', () => {
            palettePanel.classList.toggle('mobile-open');
        });
    }

    // ── 도움말 ──
    const helpBtn = document.getElementById('btn-help');
    const closeHelpBtn = document.getElementById('btn-close-help');
    const instructionsPanel = document.getElementById('instructions');

    const toggleHelp = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const isVisible = instructionsPanel.style.display === 'block';
        instructionsPanel.style.display = isVisible ? 'none' : 'block';
    };

    helpBtn.addEventListener('click', toggleHelp);
    document.getElementById('mobile-help').addEventListener('click', toggleHelp);

    const closeHelp = (e) => {
        e.preventDefault();
        instructionsPanel.style.display = 'none';
    };
    closeHelpBtn.addEventListener('click', closeHelp);
}

// ── 내 블록: 되돌리기 / 다시 / 저장 / 열기 ──
export function setupBuildActions() {
    const undoButton = document.getElementById('btn-undo');
    const redoButton = document.getElementById('btn-redo');
    const fileInput = document.getElementById('load-file');

    function syncButtons() {
        undoButton.disabled = state.actionHistory.length <= 1;
        redoButton.disabled = state.actionRedoStack.length === 0;
    }
    state.onHistoryChange = () => { syncButtons(); scheduleAutosave(); };
    window.addEventListener('pagehide', flushAutosave);
    document.addEventListener('visibilitychange', () => { if (document.hidden) flushAutosave(); });

    undoButton.addEventListener('click', () => { onPointerCancel(); undo(); });
    redoButton.addEventListener('click', () => { onPointerCancel(); redo(); });
    document.getElementById('btn-save').addEventListener('click', () => {
        saveToFile();
        state.onToyNotice?.('블록과 블록 친구를 파일로 저장했어요');
    });
    document.getElementById('btn-load').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
        const file = fileInput.files[0];
        fileInput.value = ''; // 같은 파일을 다시 골라도 열리게 한다.
        if (!file) return;
        try {
            const text = await file.text();
            onPointerCancel();
            loadFromText(text);
            state.onToyNotice?.('저장한 블록을 열었어요 · 되돌리기로 이전 블록을 볼 수 있어요');
        } catch (error) {
            state.onToyNotice?.(error.message);
        }
    });
    syncButtons();
}

export function setupGUI() {
    const gui = new GUI({ title: '설정' });
    const blockFolder = gui.addFolder('블록 재질');
    const slotOptions = {};
    presetColors.forEach((_, i) => slotOptions[`기본 색 ${i + 1}`] = `preset-${i}`);
    for (let i = 0; i < numCustomSlots; i++) slotOptions[`내 색 ${i + 1}`] = `custom-${i}`;

    function updateBlockGUIOptions() {
        const mat = materials[guiParams.block.slotTarget];
        if (!mat) return;
        guiParams.block.color = mat.color.getHex();
        guiParams.block.roughness = mat.roughness;
        if (cCtrl) cCtrl.updateDisplay();
        if (rCtrl) rCtrl.updateDisplay();
    }

    const blockTargetCtrl = blockFolder.add(guiParams.block, 'slotTarget', slotOptions).name('색 칸').onChange(updateBlockGUIOptions);
    let cCtrl = blockFolder.addColor(guiParams.block, 'color').name('색').onChange(v => {
        materials[guiParams.block.slotTarget].color.setHex(v);
        updatePaletteIcon(guiParams.block.slotTarget, '#' + materials[guiParams.block.slotTarget].color.getHexString());
    }).onFinishChange(pushHistory);
    let rCtrl = blockFolder.add(guiParams.block, 'roughness', 0, 1).name('거칠기').onChange(v => {
        materials[guiParams.block.slotTarget].roughness = v;
    }).onFinishChange(pushHistory);

    blockFolder.add({
        reset: () => {
            const mat = materials[guiParams.block.slotTarget];
            mat.color.setHex(defaultParams.block.color);
            mat.roughness = defaultParams.block.roughness;
            updatePaletteIcon(guiParams.block.slotTarget, '#' + mat.color.getHexString());
            updateBlockGUIOptions();
            pushHistory();
        }
    }, 'reset').name('↺ 블록 처음대로');

    window.syncGUIToSlot = function (slot) {
        guiParams.block.slotTarget = slot;
        blockTargetCtrl.updateDisplay();
        updateBlockGUIOptions();
    };

    const boardFolder = gui.addFolder('바닥판');
    boardFolder.addColor(guiParams.board, 'color').name('색').onChange(v => state.baseBoard.material.color.setHex(v)).onFinishChange(pushHistory);
    boardFolder.add(guiParams.board, 'roughness', 0, 1).name('거칠기').onChange(v => state.baseBoard.material.roughness = v).onFinishChange(pushHistory);
    boardFolder.add({
        reset: () => {
            Object.assign(guiParams.board, defaultParams.board);
            state.baseBoard.material.color.setHex(guiParams.board.color);
            state.baseBoard.material.roughness = guiParams.board.roughness;
            gui.controllersRecursive().forEach(c => c.updateDisplay());
            pushHistory();
        }
    }, 'reset').name('↺ 바닥판 처음대로');

    const lightFolder = gui.addFolder('조명');
    lightFolder.add(guiParams.light, 'ambientInt', 0, 10).name('전체 밝기').onChange(v => state.ambientLight.intensity = v).onFinishChange(pushHistory);
    lightFolder.addColor(guiParams.light, 'color').name('햇빛 색').onChange(v => state.directionalLight.color.setHex(v)).onFinishChange(pushHistory);
    lightFolder.add(guiParams.light, 'intensity', 0, 10).name('햇빛 세기').onChange(v => state.directionalLight.intensity = v).onFinishChange(pushHistory);
    lightFolder.add(guiParams.light, 'x', -2000, 2000).name('햇빛 좌우').onChange(v => state.directionalLight.position.x = v).onFinishChange(pushHistory);
    lightFolder.add(guiParams.light, 'y', 100, 3000).name('햇빛 높이').onChange(v => state.directionalLight.position.y = v).onFinishChange(pushHistory);
    lightFolder.add(guiParams.light, 'z', -2000, 2000).name('햇빛 앞뒤').onChange(v => state.directionalLight.position.z = v).onFinishChange(pushHistory);
    lightFolder.add({
        reset: () => {
            Object.assign(guiParams.light, defaultParams.light);
            state.ambientLight.intensity = guiParams.light.ambientInt;
            state.directionalLight.color.setHex(guiParams.light.color);
            state.directionalLight.intensity = guiParams.light.intensity;
            state.directionalLight.position.set(guiParams.light.x, guiParams.light.y, guiParams.light.z);
            gui.controllersRecursive().forEach(c => c.updateDisplay());
            pushHistory();
        }
    }, 'reset').name('↺ 조명 처음대로');

    const aoFolder = gui.addFolder('틈새 그늘');
    aoFolder.add(guiParams.ao, 'enabled').name('그늘 켜기').onChange(v => state.saoPass.enabled = v).onFinishChange(pushHistory);
    aoFolder.add(guiParams.ao, 'intensity', 0, 4).step(1).name('진하기').onChange(v => {
        state.saoPass.params.saoIntensity = v * 0.00005;
    }).onFinishChange(pushHistory);
    aoFolder.add(guiParams.ao, 'radius', 0, 500).name('퍼지는 범위').onChange(v => state.saoPass.params.saoKernelRadius = v).onFinishChange(pushHistory);
    aoFolder.add(guiParams.ao, 'bias', 0, 1).name('옅게 하기').onChange(v => state.saoPass.params.saoBias = v).onFinishChange(pushHistory);
    aoFolder.add({
        reset: () => {
            Object.assign(guiParams.ao, defaultParams.ao);
            state.saoPass.enabled = guiParams.ao.enabled;
            state.saoPass.params.saoIntensity = guiParams.ao.intensity * 0.00005;
            state.saoPass.params.saoKernelRadius = guiParams.ao.radius;
            state.saoPass.params.saoBias = guiParams.ao.bias;
            gui.controllersRecursive().forEach(c => c.updateDisplay());
            pushHistory();
        }
    }, 'reset').name('↺ 그늘 처음대로');

    window.refreshGUI = function () {
        state.baseBoard.material.color.setHex(guiParams.board.color);
        state.baseBoard.material.roughness = guiParams.board.roughness;
        state.ambientLight.intensity = guiParams.light.ambientInt;
        state.directionalLight.color.setHex(guiParams.light.color);
        state.directionalLight.intensity = guiParams.light.intensity;
        state.directionalLight.position.set(guiParams.light.x, guiParams.light.y, guiParams.light.z);
        state.saoPass.enabled = guiParams.ao.enabled;
        state.saoPass.params.saoIntensity = guiParams.ao.intensity * 0.00005;
        state.saoPass.params.saoKernelRadius = guiParams.ao.radius;
        state.saoPass.params.saoBias = guiParams.ao.bias;
        updateBlockGUIOptions();
        gui.controllersRecursive().forEach(c => c.updateDisplay());
        Object.entries(materials).forEach(([slot, mat]) => updatePaletteIcon(slot, '#' + mat.color.getHexString()));
        if (state.selectedSlotForPopup && materials[state.selectedSlotForPopup]) {
            const mat = materials[state.selectedSlotForPopup];
            document.getElementById('pop-color').value = '#' + mat.color.getHexString();
            document.getElementById('pop-roughness').value = mat.roughness;
        }
        state.rollOverMaterial.color.copy(materials[state.currentSlot].color);
    };

    gui.close();
}

export function setupSnapControls() {
    const snapBtns = document.querySelectorAll('.snap-btn[data-dir]');
    snapBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            snapBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            snapPreviewCamera(btn.dataset.dir);
        });
    });

    // 휴대폰에서는 자주 쓰는 되돌리기만 남기고 나머지는 접어 둔다.
    const moreButton = document.getElementById('btn-build-more');
    const more = document.getElementById('build-more');
    const toggleMore = open => {
        more.classList.toggle('open', open);
        moreButton.setAttribute('aria-expanded', String(open));
        moreButton.textContent = open ? '닫기' : '더보기';
    };
    moreButton.addEventListener('click', () => toggleMore(!more.classList.contains('open')));
    document.addEventListener('pointerdown', event => {
        if (!event.target.closest?.('#build-actions')) toggleMore(false);
    });
    document.addEventListener('keydown', event => { if (event.key === 'Escape') toggleMore(false); });
}
