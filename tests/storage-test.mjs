import assert from 'node:assert/strict';
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { state, objects, materials, guiParams } from '../js/state.js';
import { placeVoxel, getFullSnapshot, pushHistory, undo, applyActionState } from '../js/scene.js';
import { animals, clearAllAnimals } from '../js/entities.js';
import { awakenBlocks } from '../js/living.js';
import { parseSave, loadFromText, restoreAutosave, scheduleAutosave, flushAutosave } from '../js/storage.js';
import { describeBuildSize } from '../js/build-size.js';

state.scene = new THREE.Scene();
state.world = new CANNON.World();
state.plane = new THREE.Mesh(new THREE.PlaneGeometry(2000, 2000).rotateX(-Math.PI / 2));
state.scene.add(state.plane);
objects.push(state.plane);
for (const slot of ['preset-0', 'preset-8', 'custom-0']) materials[slot] = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.2 });
const store = new Map();
globalThis.localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
const pos = (x, y = 25, z = 25) => new THREE.Vector3(x, y, z);
const coords = () => objects.slice(1).map(block => [...block.position.toArray(), block.userData.slot]);
const empty = JSON.stringify({ settings: guiParams, blocks: [] });
let passed = 0;
function check(name, run) {
    clearAllAnimals(); store.clear(); applyActionState(empty);
    state.actionHistory = [getFullSnapshot()]; state.actionRedoStack = [];
    run(); passed++; console.log(`PASS ${name}`);
}

check('a saved scene restores blocks, colors and block friends', () => {
    materials['custom-0'].color.setHex(0x123456);
    placeVoxel(pos(25), 'custom-0'); placeVoxel(pos(425), 'preset-8');
    assert.ok(awakenBlocks(objects[2]).ok);
    const text = getFullSnapshot(), expected = coords(), id = animals[0].livingId;
    clearAllAnimals(); materials['custom-0'].color.setHex(0xffffff); applyActionState(empty);
    loadFromText(text);
    assert.deepEqual(coords(), expected);
    assert.equal(materials['custom-0'].color.getHex(), 0x123456);
    assert.deepEqual(animals.map(animal => animal.livingId), [id]);
});

check('files written by the February-March version still open', () => {
    loadFromText(JSON.stringify({
        blocks: [{ pos: [25, 25, 25], slot: 'preset-8' }, { pos: [25, 75, 25], slot: 'custom-0' }],
        materials: { 'preset-8': { color: '#f44336', roughness: 0.4 } },
        lighting: { ambient: 4, dirPosX: 100, dirPosY: 900, dirPosZ: 200, dirInt: 2, dirColor: '#ffeedd' },
        board: { color: '#336699', roughness: 0.7 }
    }));
    assert.deepEqual(coords(), [[25, 25, 25, 'preset-8'], [25, 75, 25, 'custom-0']]);
    assert.equal(materials['preset-8'].color.getHex(), 0xf44336);
    assert.equal(guiParams.light.ambientInt, 4);
    assert.equal(guiParams.light.color, 0xffeedd);
    assert.equal(guiParams.board.color, 0x336699);
});

check('opening a file is one undoable edit', () => {
    placeVoxel(pos(125));
    const before = coords();
    loadFromText(JSON.stringify({ blocks: [{ pos: [25, 25, 25], slot: 'preset-0' }] }));
    assert.equal(objects.length - 1, 1);
    undo();
    assert.deepEqual(coords(), before);
});

check('broken files are refused without touching the current build', () => {
    placeVoxel(pos(125));
    const before = getFullSnapshot(), history = state.actionHistory.length;
    for (const text of ['', 'hello', '[]', '{}', 'null', '{"blocks":[{"pos":[1,null,2]}]}', '{"blocks":[{}]}']) {
        assert.throws(() => loadFromText(text), /저장 파일/);
    }
    assert.equal(getFullSnapshot(), before);
    assert.equal(state.actionHistory.length, history);
});

check('unknown colors, duplicates, out-of-board blocks and malformed friends are cleaned up', () => {
    const data = JSON.parse(parseSave(JSON.stringify({
        blocks: [{ pos: [25, 25, 25], slot: 'nope' }, { pos: [25, 25, 25], slot: 'preset-0' }, { pos: [99999, 25, 25], slot: 'preset-0' }],
        settings: { light: { intensity: 'bright', x: 10 }, ao: null },
        materials: { 'preset-0': { color: 'red' }, ghost: { color: 1 } },
        living: [null, { id: 'x' }, { id: 'y', animGroup: 'HOP', blocks: [] }]
    })));
    assert.deepEqual(data.blocks, [{ pos: [25, 25, 25], slot: 'preset-0' }]);
    assert.deepEqual(data.living, []);
    assert.deepEqual(data.materials, {});
    assert.equal(data.settings.light.x, 10);
    assert.equal(typeof data.settings.light.intensity, 'number');
});

check('autosave follows the latest edit, including undo, and survives a reload', () => {
    state.onHistoryChange = scheduleAutosave;
    placeVoxel(pos(25)); placeVoxel(pos(75));
    undo(); flushAutosave();
    const expected = coords();
    applyActionState(empty);
    assert.equal(restoreAutosave(), true);
    assert.deepEqual(coords(), expected);
    assert.equal(state.actionHistory.length, 1);
    state.onHistoryChange = null;
});

check('missing, damaged or blocked storage never stops the game', () => {
    assert.equal(restoreAutosave(), false);
    store.set('brickachu.autosave.v1', '{oops');
    const warn = console.warn; console.warn = () => {};
    assert.equal(restoreAutosave(), false);
    const real = globalThis.localStorage;
    globalThis.localStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); } };
    assert.equal(restoreAutosave(), false);
    pushHistory(); scheduleAutosave(); assert.doesNotThrow(flushAutosave);
    globalThis.localStorage = real; console.warn = warn;
});

check('build size counts cells as width, depth and height', () => {
    placeVoxel(pos(25)); placeVoxel(pos(125)); placeVoxel(pos(25, 75));
    assert.equal(describeBuildSize(objects.slice(1)), '3개 · 3×1×2칸');
    assert.equal(describeBuildSize([]), '');
});
console.log(`RESULT ${passed} storage checks passed`);
