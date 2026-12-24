import { state, objects, voxelSize } from './state.js';

// 동물 AI는 한 스텝에 수백 번 레이를 쏜다. 모든 블록 대신 레이가 지나는 칸 근처의
// 블록만 넘겨, 결과는 같게 유지하면서 검사 대상을 줄인다.
let columns = null;
let blocks = [];
let indexedLength = -1;

const cellOf = value => Math.floor(value / voxelSize);
const keyOf = (cx, cz) => (cx + 4096) * 8192 + cz + 4096;

function build() {
    blocks = objects.filter(object => object !== state.plane);
    columns = new Map();
    for (const block of blocks) {
        // 격자에서 벗어난 위치의 블록도 놓치지 않게 실제 폭이 닿는 모든 칸에 등록한다.
        const { x, z } = block.position;
        const half = voxelSize / 2 - 0.001;
        for (let cx = cellOf(x - half); cx <= cellOf(x + half); cx++) {
            for (let cz = cellOf(z - half); cz <= cellOf(z + half); cz++) {
                const key = keyOf(cx, cz);
                const column = columns.get(key);
                if (column) column.push(block);
                else columns.set(key, [block]);
            }
        }
    }
    indexedLength = objects.length;
}

/** 시뮬레이션 스텝 동안에만 색인을 쓴다. 스텝 밖의 호출은 항상 최신 objects를 본다. */
export function beginBlockIndex() { build(); }
export function endBlockIndex() { columns = null; blocks = []; indexedLength = -1; }

export function isBlockIndexActive() { return columns !== null; }

function ready() {
    if (!columns) return false;
    if (indexedLength !== objects.length) build(); // 스텝 도중 블록이 부서진 경우
    return true;
}

export function getBlocks() {
    return ready() ? blocks : objects.filter(object => object !== state.plane);
}

/** (x1,z1)-(x2,z2) 선분을 감싸는 칸의 블록. 칸 경계 위의 레이를 위해 조금 넓게 본다. */
export function getBlocksNear(x1, z1, x2 = x1, z2 = z1) {
    if (!ready()) return getBlocks();
    const margin = 0.01;
    const minX = cellOf(Math.min(x1, x2) - margin), maxX = cellOf(Math.max(x1, x2) + margin);
    const minZ = cellOf(Math.min(z1, z2) - margin), maxZ = cellOf(Math.max(z1, z2) + margin);
    if (!Number.isFinite(minX + maxX + minZ + maxZ)) return blocks;
    const found = [];
    for (let cx = minX; cx <= maxX; cx++) {
        for (let cz = minZ; cz <= maxZ; cz++) {
            const column = columns.get(keyOf(cx, cz));
            if (column) for (const block of column) if (!found.includes(block)) found.push(block);
        }
    }
    return found;
}
