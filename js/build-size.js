import { voxelSize } from './state.js';

/** "12개 · 4×3×2칸" (가로 × 세로 × 높이) */
export function describeBuildSize(blocks) {
    if (!blocks.length) return '';
    const spans = ['x', 'y', 'z'].map(axis => {
        const values = blocks.map(block => block.position[axis]);
        return Math.round((Math.max(...values) - Math.min(...values)) / voxelSize) + 1;
    });
    return `${blocks.length}개 · ${spans[0]}×${spans[2]}×${spans[1]}칸`;
}
