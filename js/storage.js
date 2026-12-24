import { state, materials, guiParams, objects } from './state.js';
import { applyActionState, getFullSnapshot, pushHistory } from './scene.js';

const AUTOSAVE_KEY = 'brickachu.autosave.v1';
const AUTOSAVE_DELAY = 400;
const MAX_BLOCKS = 20000;
const BOARD_HALF = 1000;
const ANIM_GROUPS = ['HOP', 'SNEAK', 'HEAVY', 'WADDLE'];

const isVector = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

function readColor(value) {
    if (Number.isInteger(value) && value >= 0 && value <= 0xffffff) return value;
    // 2026년 2~3월 저장 파일은 색을 '#rrggbb' 문자열로 적었다.
    if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) return parseInt(value.slice(1), 16);
    return null;
}

const readRatio = (value, fallback) => Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback;

function readSettings(saved) {
    const settings = JSON.parse(JSON.stringify(guiParams));
    for (const [group, values] of Object.entries(settings)) {
        for (const [key, current] of Object.entries(values)) {
            const next = saved?.[group]?.[key];
            if (typeof next === typeof current && (typeof next !== 'number' || Number.isFinite(next))) values[key] = next;
        }
    }
    if (!materials[settings.block.slotTarget]) settings.block.slotTarget = 'preset-0';
    return settings;
}

function readOldSettings(data) {
    const light = data.lighting ?? {};
    return {
        board: { color: readColor(data.board?.color) ?? undefined, roughness: data.board?.roughness },
        light: {
            intensity: light.dirInt, color: readColor(light.dirColor) ?? undefined,
            x: light.dirPosX, y: light.dirPosY, z: light.dirPosZ, ambientInt: light.ambient
        }
    };
}

function isFriend(friend) {
    return friend && typeof friend.id === 'string' && ANIM_GROUPS.includes(friend.animGroup)
        && ['origin', 'size', 'eyePosition', 'eyeNormal'].every(key => isVector(friend[key]))
        && Number.isFinite(friend.yaw) && Array.isArray(friend.blocks) && friend.blocks.length > 0 && friend.blocks.length <= 96
        && friend.blocks.every(block => isVector(block?.pos) && readColor(block.color) !== null
            && Number.isFinite(block.roughness) && Number.isFinite(block.metalness));
}

/** 지금 형식과 예전(2026년 2~3월) 저장 파일을 모두 읽어 편집 기록과 같은 모양으로 돌려준다. */
export function parseSave(text) {
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('브릭카츄 저장 파일이 아니에요.'); }
    if (!Array.isArray(data?.blocks)) throw new Error('브릭카츄 저장 파일이 아니에요.');
    if (data.blocks.length > MAX_BLOCKS) throw new Error('블록이 너무 많아 열 수 없어요.');

    const blocks = [];
    const used = new Set();
    for (const block of data.blocks) {
        if (!isVector(block?.pos)) throw new Error('저장 파일이 손상되어 열 수 없어요.');
        const [x, y, z] = block.pos;
        if (Math.abs(x) > BOARD_HALF || Math.abs(z) > BOARD_HALF || y < 0) continue;
        const key = block.pos.join();
        if (used.has(key)) continue;
        used.add(key);
        blocks.push({ pos: block.pos, slot: materials[block.slot] ? block.slot : 'preset-0' });
    }

    const savedMaterials = {};
    for (const [slot, saved] of Object.entries(data.materials ?? {})) {
        const color = readColor(saved?.color);
        if (materials[slot] && color !== null) savedMaterials[slot] = { color, roughness: readRatio(saved.roughness, 0.2) };
    }
    return JSON.stringify({
        settings: readSettings(data.settings ?? readOldSettings(data)),
        materials: savedMaterials,
        blocks,
        living: Array.isArray(data.living) ? data.living.filter(isFriend) : []
    });
}

export function saveToFile() {
    const url = URL.createObjectURL(new Blob([getFullSnapshot()], { type: 'application/json' }));
    const link = document.createElement('a');
    const now = new Date();
    const stamp = [now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes()]
        .map(value => String(value).padStart(2, '0'));
    link.href = url;
    link.download = `NanoBlock_${stamp.slice(0, 3).join('')}_${stamp.slice(3).join('')}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 읽을 수 없는 파일이면 지금 놀이판을 건드리지 않고 이유를 던진다. */
export function loadFromText(text) {
    const snapshot = parseSave(text);
    pushHistory();
    applyActionState(snapshot);
    pushHistory();
}

let timer = null;

function writeAutosave() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const latest = state.actionHistory.at(-1);
    if (!latest) return;
    try { localStorage.setItem(AUTOSAVE_KEY, latest); } catch { /* 저장 공간이 없거나 막혀 있어도 놀이는 계속한다. */ }
}

export function scheduleAutosave() {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(writeAutosave, AUTOSAVE_DELAY);
}

export function flushAutosave() {
    if (timer !== null) writeAutosave();
}

export function restoreAutosave() {
    try {
        const saved = localStorage.getItem(AUTOSAVE_KEY);
        if (!saved) return false;
        applyActionState(parseSave(saved));
    } catch (error) {
        console.warn('자동 저장을 불러오지 못했습니다.', error);
        return false;
    }
    state.actionHistory = [getFullSnapshot()];
    state.actionRedoStack = [];
    return objects.length > 1 || JSON.parse(state.actionHistory[0]).living.length > 0;
}
