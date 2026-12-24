import assert from 'node:assert/strict';
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { state, objects, materials, guiParams } from '../js/state.js';
import { placeVoxel, removeVoxel, explodeBricks, applyActionState } from '../js/scene.js';
import { getGroundHeightBelow, getCeilingHeightAbove } from '../js/entities.js';
import { beginBlockIndex, endBlockIndex, getBlocksNear } from '../js/block-index.js';
import { StaticSkippingBroadphase } from '../js/broadphase.js';
import { initBlockBatches, updateBlockBatches } from '../js/block-render.js';

let seed = 11;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
state.scene = new THREE.Scene();
state.plane = new THREE.Mesh(new THREE.PlaneGeometry(2000, 2000).rotateX(-Math.PI / 2));
state.scene.add(state.plane);
objects.push(state.plane);
for (const slot of ['preset-0', 'preset-1']) materials[slot] = new THREE.MeshPhysicalMaterial();
const cell = n => n * 50 + 25;
let passed = 0;
const check = (name, run) => { applyActionState(JSON.stringify({ settings: guiParams, blocks: [] })); run(); passed++; console.log(`PASS ${name}`); };
const scatter = count => { for (let i = 0; i < count; i++) placeVoxel(new THREE.Vector3(cell(Math.floor(random() * 12) - 6), cell(Math.floor(random() * 5)), cell(Math.floor(random() * 12) - 6)), 'preset-0', true); };

check('indexed ground and ceiling rays match a search of every block, also on cell edges', () => {
    scatter(260);
    for (let i = 0; i < 1500; i++) {
        const snap = i % 3 === 0;
        const x = snap ? Math.floor(random() * 14 - 7) * 50 : random() * 700 - 350, z = random() * 700 - 350, y = random() * 320;
        const expected = [getGroundHeightBelow(x, y, z), getCeilingHeightAbove(x, y, z)];
        beginBlockIndex();
        const actual = [getGroundHeightBelow(x, y, z), getCeilingHeightAbove(x, y, z)];
        endBlockIndex();
        assert.deepEqual(actual, expected, `${x},${y},${z}`);
    }
});

check('indexed forward rays find the same first block within reach', () => {
    scatter(260);
    const ray = new THREE.Raycaster(), from = new THREE.Vector3(), direction = new THREE.Vector3(), reach = 175;
    const first = blocks => { const hit = ray.intersectObjects(blocks, false)[0]; return hit && hit.distance < reach ? hit.distance : null; };
    for (let i = 0; i < 1500; i++) {
        const angle = i % 4 === 0 ? Math.floor(random() * 4) * Math.PI / 2 : random() * Math.PI * 2;
        from.set(random() * 700 - 350, random() * 240, random() * 700 - 350); direction.set(Math.sin(angle), 0, Math.cos(angle));
        ray.set(from, direction);
        const expected = first(objects.slice(1));
        beginBlockIndex();
        const actual = first(getBlocksNear(from.x, from.z, from.x + direction.x * reach, from.z + direction.z * reach));
        endBlockIndex();
        assert.equal(actual, expected);
    }
});

check('the index notices blocks broken in the middle of a step', () => {
    const block = placeVoxel(new THREE.Vector3(25, 25, 25), 'preset-0', true);
    beginBlockIndex();
    assert.equal(getGroundHeightBelow(20, 200, 20), 50);
    removeVoxel(block);
    assert.equal(getGroundHeightBelow(20, 200, 20), 0);
    endBlockIndex();
});

check('broadphase returns exactly the default pairs in the default order', () => {
    const world = new CANNON.World();
    for (let i = 0; i < 160; i++) world.addBody(new CANNON.Body({
        mass: i % 5 ? 0 : 10, type: i % 11 === 1 ? CANNON.Body.KINEMATIC : i % 5 ? CANNON.Body.STATIC : CANNON.Body.DYNAMIC,
        shape: new CANNON.Box(new CANNON.Vec3(25, 25, 25)), position: new CANNON.Vec3(random() * 300, random() * 300, random() * 300)
    }));
    const pairs = broadphase => { const a = [], b = []; broadphase.collisionPairs(world, a, b); return a.map((body, i) => `${body.id}-${b[i].id}`); };
    const expected = pairs(new CANNON.NaiveBroadphase());
    assert.ok(expected.length > 20);
    assert.deepEqual(pairs(new StaticSkippingBroadphase()), expected);
});

check('many blocks draw in one batch per color while each block stays clickable', () => {
    initBlockBatches();
    for (let i = 0; i < 80; i++) placeVoxel(new THREE.Vector3(cell(i % 10), cell(Math.floor(i / 10)), 25), i % 2 ? 'preset-1' : 'preset-0', true);
    updateBlockBatches(1); updateBlockBatches(1);
    const batches = state.scene.children.filter(child => child.isInstancedMesh && child.visible);
    assert.deepEqual(batches.map(batch => batch.count), [40, 40]);
    assert.ok(objects.slice(1).every(block => !block.visible));
    state.scene.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(new THREE.Vector3(25, 25, 500), new THREE.Vector3(0, 0, -1));
    assert.equal(ray.intersectObjects(state.scene.children, true)[0].object, objects[1]);
    const matrix = new THREE.Matrix4(); batches[0].getMatrixAt(0, matrix);
    assert.deepEqual(new THREE.Vector3().setFromMatrixPosition(matrix).toArray(), objects[1].position.toArray());
    assert.equal(matrix.getMaxScaleOnAxis(), 1);
    const flying = objects[1]; explodeBricks(); updateBlockBatches(0);
    assert.ok(flying.visible && flying.matrixAutoUpdate);
    assert.ok(batches.every(batch => !batch.visible));
});
console.log(`RESULT ${passed} performance checks passed`);
