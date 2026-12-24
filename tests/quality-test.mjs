import assert from 'node:assert/strict';
import { state, guiParams } from '../js/state.js';
import { initQuality, measureFrame, prepareFrame, setQualityLevel, getQualityLevel } from '../js/quality.js';

const sizes = [];
state.renderer = { shadowMap: { autoUpdate: true, needsUpdate: false }, getDrawingBufferSize: target => target.set(1000, 600) };
state.saoPass = { params: {}, setSize(width, height) { sizes.push([width, height]); } };
initQuality();
const run = (ms, seconds) => { for (let t = 0; t < seconds * 1000; t += ms) measureFrame(ms); };
let passed = 0;
function check(name, fn) { fn(); passed++; console.log(`PASS ${name}`); }

check('shadows are drawn once per frame, not again for the ambient occlusion pass', () => {
    assert.equal(state.renderer.shadowMap.autoUpdate, false);
    prepareFrame();
    assert.equal(state.renderer.shadowMap.needsUpdate, true);
    assert.equal(state.saoPass.params.saoKernelRadius, guiParams.ao.radius);
});
check('60 fps, 30 fps power saving and short stalls keep full quality', () => {
    run(16.7, 12); run(33.4, 12);
    for (let i = 0; i < 30; i++) { run(16.7, 1); measureFrame(900); }
    assert.equal(getQualityLevel(), 0);
});
check('sustained slow frames step down to a quarter and stop there without touching saved settings', () => {
    const saved = JSON.stringify(guiParams);
    for (let i = 0; i < 120 && getQualityLevel() === 0; i++) measureFrame(60);
    assert.equal(getQualityLevel(), 1); assert.deepEqual(sizes.at(-1), [500, 300]);
    prepareFrame(); assert.equal(state.saoPass.params.saoKernelRadius, guiParams.ao.radius / 2);
    run(60, 20); assert.equal(getQualityLevel(), 2); assert.deepEqual(sizes.at(-1), [250, 150]);
    assert.equal(JSON.stringify(guiParams), saved);
});
check('window resize keeps the lowered size', () => {
    state.saoPass.setSize(400, 800); assert.deepEqual(sizes.at(-1), [100, 200]);
});
check('nothing is lowered while the player has ambient occlusion off', () => {
    setQualityLevel(0); guiParams.ao.enabled = false; run(100, 20); assert.equal(getQualityLevel(), 0); guiParams.ao.enabled = true;
});
console.log(`RESULT ${passed} quality checks passed`);
