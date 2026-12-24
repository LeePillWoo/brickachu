import * as THREE from 'three';
import { state, objects, materials } from './state.js';

// 블록 하나하나의 Mesh는 클릭·지면 검사·물리에 그대로 쓰고, 화면에는 색깔 슬롯마다
// 한 번에 그린다. Raycaster는 visible을 보지 않으므로 숨긴 Mesh도 계속 집을 수 있다.
const POP_SECONDS = 0.14;
const batches = new Map();
const popping = new Map();
const matrix = new THREE.Matrix4();
let enabled = false;
let dirty = false;

export function initBlockBatches() {
    enabled = true;
    dirty = true;
}

/** 화면 표시만 묶음 렌더링으로 넘긴다. pop이면 짧게 커지며 나타난다. */
export function batchBlock(block, pop = false) {
    if (!enabled) return;
    block.visible = false;
    block.matrixAutoUpdate = false;
    if (pop) popping.set(block, 0);
    dirty = true;
}

/** 폭발처럼 블록이 스스로 움직이기 시작하면 원래 Mesh로 돌려준다. */
export function unbatchBlock(block) {
    if (!enabled) return;
    block.visible = true;
    block.matrixAutoUpdate = true;
    popping.delete(block);
    dirty = true;
}

function popScale(progress) {
    const t = Math.min(progress, 1) - 1;
    return Math.max(0.01, 1 + 2.70158 * t * t * t + 1.70158 * t * t); // easeOutBack
}

function getBatch(slot, count) {
    let batch = batches.get(slot);
    if (batch && batch.instanceMatrix.count >= count) return batch;
    if (batch) { state.scene.remove(batch); batch.dispose(); }
    batch = new THREE.InstancedMesh(state.cubeGeo, materials[slot], Math.max(32, Math.ceil(count * 1.5)));
    batch.name = 'block-batch';
    batch.castShadow = true;
    batch.receiveShadow = true;
    batch.frustumCulled = false;
    batch.raycast = () => {};
    batches.set(slot, batch);
    state.scene.add(batch);
    return batch;
}

export function updateBlockBatches(dt = 0) {
    if (!enabled) return;
    for (const [block, elapsed] of popping) {
        if (elapsed >= POP_SECONDS) popping.delete(block);
        else popping.set(block, elapsed + dt);
        dirty = true;
    }
    if (!dirty) return;
    dirty = false;

    const counts = new Map();
    for (const block of objects) {
        if (block === state.plane) continue;
        counts.set(block.userData.slot, (counts.get(block.userData.slot) ?? 0) + 1);
    }
    const filled = new Map();
    for (const [slot, count] of counts) { getBatch(slot, count); filled.set(slot, 0); }
    for (const block of objects) {
        if (block === state.plane) continue;
        const { slot } = block.userData;
        const index = filled.get(slot);
        const scale = popping.has(block) ? popScale(popping.get(block) / POP_SECONDS) : 1;
        matrix.makeScale(scale, scale, scale).setPosition(block.position);
        batches.get(slot).setMatrixAt(index, matrix);
        filled.set(slot, index + 1);
    }
    for (const [slot, batch] of batches) {
        batch.count = filled.get(slot) ?? 0;
        batch.visible = batch.count > 0;
        batch.instanceMatrix.needsUpdate = true;
    }
}
