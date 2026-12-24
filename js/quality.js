import * as THREE from 'three';
import { state, guiParams } from './state.js';

// 느린 기기에서만 음영을 작게 계산한다. 끄지 않으므로 블록 틈의 그늘은 남는다.
const SAO_SCALES = [1, 0.5, 0.25];
const SLOW_FRAME_MS = 40;   // 25fps보다 느리면. 30fps로 묶인 절전 모드는 건드리지 않는다.
const WINDOW_MS = 3000;
const WARMUP_MS = 4000;     // 첫 화면의 셰이더 준비 시간은 세지 않는다.
let level = 0;
let skipMs = WARMUP_MS;
let intervals = [];
let elapsed = 0;

function resizeAmbientOcclusion() {
    const size = state.renderer.getDrawingBufferSize(new THREE.Vector2());
    state.saoPass.setSize(size.x, size.y);
}

export function initQuality() {
    // SAO가 장면을 한 번 더 그릴 때 같은 그림자까지 다시 그리지 않게 한다.
    state.renderer.shadowMap.autoUpdate = false;
    const setSize = state.saoPass.setSize.bind(state.saoPass);
    state.saoPass.setSize = (width, height) => setSize(
        Math.max(1, Math.round(width * SAO_SCALES[level])), Math.max(1, Math.round(height * SAO_SCALES[level])));
}

export const getQualityLevel = () => level;

export function setQualityLevel(next) {
    level = Math.min(Math.max(next, 0), SAO_SCALES.length - 1);
    resizeAmbientOcclusion();
}

/** 3초 동안의 중간 프레임 시간이 느리면 한 단계 낮춘다. 다시 올리지 않아 화면이 오락가락하지 않는다. */
export function measureFrame(ms) {
    if (level === SAO_SCALES.length - 1 || !guiParams.ao.enabled || !(ms > 0)) return;
    if (skipMs > 0) { skipMs -= ms; return; }
    intervals.push(ms);
    elapsed += ms;
    if (elapsed < WINDOW_MS || intervals.length < 5) return;
    const median = intervals.sort((a, b) => a - b)[intervals.length >> 1];
    intervals = [];
    elapsed = 0;
    if (median > SLOW_FRAME_MS) setQualityLevel(level + 1);
}

/** 장면을 그리기 직전에 부른다. 반경은 픽셀 단위라 해상도와 함께 줄인다. */
export function prepareFrame() {
    state.renderer.shadowMap.needsUpdate = true;
    state.saoPass.params.saoKernelRadius = guiParams.ao.radius * SAO_SCALES[level];
}
