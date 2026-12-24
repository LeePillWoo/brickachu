import * as THREE from 'three';
import { voxelSize } from './state.js';

// ── 동물은 모두 하나의 정수 격자에 쌓는다 ──
// 게임 블록 한 칸이 정확히 10칸이다. 회전하거나 반 칸 걸친 부품은 두지 않는다.
// 격자를 벗어나는 것은 눈동자 빛(glint) 하나뿐이다.
export const CELLS_PER_BLOCK = 10;
export const CELL = voxelSize / CELLS_PER_BLOCK;

// 크기가 다른 면이 만나는 곳에 바늘구멍이 비치지 않도록 면끼리 겹치는 폭(칸).
const SEAM = 0.006;

const INK = 0x232838, WHITE = 0xfffaf0;

// x는 좌우 가운데가 0, y는 발바닥이 0, z는 얼굴 쪽이 +. 단위는 모두 칸이다.
// odd 모델은 가운데 칸이 하나라 좌표가 .5로 끝나고, 짝수 모델은 정수로 끝난다.
class Sculpture {
    constructor(odd = false) {
        this.shift = odd ? 0.5 : 0;
        this.cells = new Map();
        this.glints = [];
    }

    // 나중에 놓은 칸이 앞의 칸을 덮고, color가 null이면 깎아 낸다.
    box(color, x, w, y, h, z, d) {
        const left = x + this.shift;
        if (![left, w, y, h, z, d].every(Number.isInteger)) throw new Error(`Off-grid part: ${[x, w, y, h, z, d]}`);
        for (let i = left; i < left + w; i++) for (let j = y; j < y + h; j++) for (let k = z; k < z + d; k++) {
            if (color === null) this.cells.delete(`${i},${j},${k}`);
            else this.cells.set(`${i},${j},${k}`, color);
        }
        return this;
    }

    mid(color, w, y, h, z, d) { return this.box(color, -w / 2, w, y, h, z, d); }

    // 가운데에서 x칸 떨어진 자리부터 바깥으로 w칸, 좌우 한 쌍.
    pair(color, x, w, y, h, z, d) { return this.box(color, x, w, y, h, z, d).box(color, -x - w, w, y, h, z, d); }

    // 위에서 아래로 적은 그림을 앞면에 칠한다. '.'은 그대로 두고 '*'은 빛이 있는 눈이다.
    front(colors, z, y, rows) {
        rows.forEach((row, r) => [...row].forEach((key, i) => {
            if (key === '.') return;
            const x = i - row.length / 2, level = y + rows.length - 1 - r;
            this.box(key === '*' ? INK : colors[key], x, 1, level, 1, z, 1);
            if (key === '*') this.glints.push([x, level, z + 1]);
        }));
        return this;
    }

    // 왼쪽이 꼬리, 오른쪽이 얼굴인 그림을 x칸 바깥의 양 옆면에 칠한다.
    sides(colors, x, y, z, rows) {
        rows.forEach((row, r) => [...row].forEach((key, k) => {
            if (key !== '.') this.pair(colors[key], x, 1, y + rows.length - 1 - r, 1, z + k, 1);
        }));
        return this;
    }

    build() {
        const position = [], normal = [], color = [], index = [];
        const quad = (corners, n, hex) => {
            const start = position.length / 3, rgb = new THREE.Color(hex);
            for (const [x, y, z] of corners) {
                position.push((x - this.shift) * CELL, Math.max(0, y) * CELL, z * CELL);
                normal.push(...n);
                color.push(rgb.r, rgb.g, rgb.b);
            }
            index.push(start, start + 1, start + 2, start, start + 2, start + 3);
        };
        // 밖에서 보이는 면만 남기고, 색이 같은 이웃 면은 하나로 합친다.
        for (let axis = 0; axis < 3; axis++) for (const dir of [1, -1]) {
            const u = (axis + 1) % 3, v = (axis + 2) % 3, slices = new Map();
            for (const [key, hex] of this.cells) {
                const cell = key.split(',').map(Number), next = [...cell];
                next[axis] += dir;
                if (this.cells.has(next.join())) continue;
                if (!slices.has(cell[axis])) slices.set(cell[axis], new Map());
                slices.get(cell[axis]).set(`${cell[u]},${cell[v]}`, hex);
            }
            for (const [level, faces] of slices) {
                const order = [...faces.keys()].map(key => key.split(',').map(Number)).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
                for (const [a, b] of order) {
                    const hex = faces.get(`${a},${b}`);
                    if (hex === undefined) continue;
                    let w = 1, h = 1;
                    while (faces.get(`${a + w},${b}`) === hex) w++;
                    grow: for (;; h++) for (let i = 0; i < w; i++) if (faces.get(`${a + i},${b + h}`) !== hex) break grow;
                    for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) faces.delete(`${a + i},${b + j}`);
                    const corner = (i, j) => { const p = []; p[axis] = level + (dir > 0 ? 1 : 0); p[u] = i; p[v] = j; return p; };
                    const e = SEAM, corners = [corner(a - e, b - e), corner(a + w + e, b - e), corner(a + w + e, b + h + e), corner(a - e, b + h + e)];
                    const n = [0, 0, 0]; n[axis] = dir;
                    quad(dir > 0 ? corners : corners.reverse(), n, hex);
                }
            }
        }
        for (const [x, y, z] of this.glints) {
            const l = x + this.shift, r = l + 0.5, b = y + 0.5, t = y + 1, f = z + 0.12;
            quad([[l, b, f], [r, b, f], [r, t, f], [l, t, f]], [0, 0, 1], WHITE);
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
        geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
        geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
        geometry.setIndex(index);
        // 겹침 폭과 눈빛은 빼고 칸에 딱 맞는 크기를 알린다.
        const bounds = geometry.boundingBox = new THREE.Box3(), point = new THREE.Vector3();
        for (const key of this.cells.keys()) {
            const [x, y, z] = key.split(',').map(Number);
            bounds.expandByPoint(point.set(x - this.shift, y, z).multiplyScalar(CELL));
            bounds.expandByPoint(point.set(x + 1 - this.shift, y + 1, z + 1).multiplyScalar(CELL));
        }
        return geometry;
    }
}

// 강아지·고양이·뱀은 부를 때마다 털빛이 다르다. [몸, 밝은 곳, 어두운 곳]
const PALETTES = [
    [0xd99350, 0xffe3b0, 0x8a4e2a], [0x82b6d8, 0xe6f4fa, 0x44719f],
    [0xb08ad8, 0xf0e2fb, 0x7450a4], [0x92c67f, 0xeaf6cc, 0x4f8650],
    [0xee94a0, 0xffe6dd, 0xb4506a],
];

const MODELS = {
    snail() {
        const s = new Sculpture(), body = 0xe9b949, dark = 0xb0502a, light = 0xf7c873, eye = 0xfff0cf;
        s.mid(body, 6, 0, 2, -6, 12).mid(body, 4, 0, 1, -8, 2).mid(body, 2, 0, 1, -9, 1);
        s.mid(body, 6, 2, 4, 3, 4);
        s.front({ k: INK, p: 0xf08a5d }, 6, 2, ['......', 'p....p', '..kk..', '......']);
        s.pair(body, 2, 1, 6, 3, 4, 1).pair(eye, 1, 3, 9, 3, 4, 2).pair(INK, 2, 1, 9, 2, 5, 1);
        s.glints.push([2, 10, 6], [-3, 10, 6]);
        // 위로 갈수록 좁아지는 세 단 껍데기. 옆면에는 끊기지 않고 감기는 네모 소용돌이.
        s.mid(dark, 8, 2, 8, -8, 9).mid(dark, 6, 10, 2, -7, 7).mid(light, 4, 12, 1, -5, 4).mid(dark, 2, 13, 1, -4, 2);
        s.sides({ o: light }, 3, 2, -7, ['ooooo.o', 'o...o.o', 'o.o.o.o', 'o.o.o.o', 'o.ooo.o', 'o.....o', 'ooooooo']);
        return s;
    },

    lion() {
        const s = new Sculpture(true), gold = 0xeba92f, mane = 0xa8481c, deep = 0x7d3216, cream = 0xffdf9e;
        s.mid(gold, 9, 6, 8, -8, 14);
        s.pair(gold, 1.5, 3, 0, 6, -8, 3).pair(gold, 1.5, 3, 0, 6, 3, 3);
        s.pair(cream, 1.5, 3, 0, 1, -8, 4).pair(cream, 1.5, 3, 0, 1, 3, 4);
        // 톱니 모양 갈기 두 겹
        s.mid(deep, 11, 7, 11, 4, 3).mid(deep, 3, 18, 1, 4, 3).mid(deep, 3, 6, 1, 4, 3);
        s.pair(deep, 3.5, 2, 18, 1, 4, 3).pair(deep, 3.5, 2, 6, 1, 4, 3);
        for (const [y, h] of [[7, 2], [11, 3], [16, 2]]) s.pair(deep, 5.5, 1, y, h, 4, 3);
        s.mid(mane, 9, 8, 9, 7, 2);
        s.mid(gold, 7, 9, 7, 8, 5);
        s.front({ b: deep, k: INK }, 12, 13, ['bb...bb', '.*...*.', '.k...k.']);
        s.mid(cream, 5, 9, 3, 13, 2).front({ n: 0x4a2118 }, 14, 9, ['.nnn.', '..n..', '.....']);
        s.mid(mane, 3, 8, 1, 11, 3);
        s.pair(gold, 2.5, 3, 15, 3, 8, 2).pair(cream, 3.5, 1, 16, 1, 9, 1);
        s.mid(gold, 1, 12, 1, -11, 3).mid(gold, 1, 12, 6, -12, 1).mid(mane, 3, 17, 3, -13, 3);
        return s;
    },

    penguin() {
        const s = new Sculpture(), black = 0x272d3d, wing = 0x465069, orange = 0xff9f2e, beak = 0xe07b1a, blush = 0xffc46b;
        s.mid(black, 10, 1, 8, -4, 8).mid(black, 8, 9, 2, -4, 8).mid(black, 8, 11, 7, -3, 7);
        s.front({ w: WHITE }, 3, 1, ['..wwww..', '.wwwwww.', 'wwwwwwww', 'wwwwwwww', 'wwwwwwww', 'wwwwwwww', 'wwwwwwww', 'wwwwwwww', '.wwwwww.']);
        s.front({ w: WHITE, k: INK, p: blush }, 3, 11, ['.ww..ww.', '.wwwwww.', '.w*ww*w.', '.wkwwkw.', '.pwwwwp.', '..wwww..']);
        s.mid(orange, 4, 11, 1, 4, 3).mid(beak, 2, 10, 1, 4, 2);
        s.pair(wing, 5, 1, 2, 7, -2, 4).pair(wing, 6, 1, 2, 2, -1, 2);
        s.pair(orange, 1, 3, 0, 1, -2, 8);
        s.mid(black, 4, 1, 2, -5, 1).mid(black, 2, 1, 1, -7, 2);
        return s;
    },
    dog(p) {
        const s = new Sculpture(), [base, light, dark] = PALETTES[p], pink = 0xf0788c;
        s.mid(base, 8, 4, 6, -6, 12);
        s.pair(base, 1, 3, 0, 4, -6, 3).pair(base, 1, 3, 0, 4, 3, 3);
        s.pair(light, 1, 3, 0, 1, -6, 4).pair(light, 1, 3, 0, 1, 3, 4);
        s.mid(0xd84a3a, 8, 8, 1, 4, 3).mid(0xffd24a, 2, 7, 1, 6, 1);
        s.mid(base, 8, 9, 7, 5, 7);
        // 한쪽 눈 얼룩과 내민 혀
        s.front({ l: light, k: INK }, 11, 12, ['.....lll', '.*...l*l', '.k...lkl', '.....lll']);
        s.mid(light, 4, 9, 3, 12, 3).front({ k: INK }, 14, 11, ['.kk.']).mid(pink, 2, 8, 1, 12, 3);
        s.pair(dark, 4, 1, 10, 6, 6, 4).pair(dark, 3, 1, 16, 1, 6, 4);
        s.mid(base, 2, 9, 2, -8, 2).mid(base, 2, 11, 2, -9, 2).mid(light, 2, 13, 2, -9, 2);
        return s;
    },

    cat(p) {
        const s = new Sculpture(true), [base, light, dark] = PALETTES[p];
        s.mid(base, 5, 3, 5, -5, 10);
        for (const z of [-4, -1, 2]) s.mid(dark, 5, 6, 2, z, 1);
        s.pair(base, 0.5, 2, 0, 3, -5, 2).pair(base, 0.5, 2, 0, 3, 3, 2);
        s.pair(WHITE, 0.5, 2, 0, 1, -5, 3).pair(WHITE, 0.5, 2, 0, 1, 3, 3);
        s.mid(base, 7, 7, 6, 4, 6);
        s.pair(base, 0.5, 3, 13, 1, 6, 2).pair(base, 1.5, 2, 14, 1, 6, 2).pair(base, 2.5, 1, 15, 1, 6, 2).pair(dark, 1.5, 1, 13, 1, 7, 1);
        s.front({ d: dark, g: 0xc9dd4e, k: INK, l: light }, 9, 7, ['.d.d.d.', '...d...', '*g...g*', 'kg...gk', 'l.....l', 'll...ll']);
        s.mid(WHITE, 3, 7, 2, 10, 1).front({ n: 0xe8768a }, 10, 8, ['.n.']);
        // 갈고리처럼 앞으로 굽은 꼬리
        s.mid(base, 1, 6, 8, -7, 2).mid(dark, 1, 9, 1, -7, 2).mid(light, 1, 13, 2, -7, 4);
        return s;
    },

    rabbit() {
        const s = new Sculpture(), fur = 0xf4e6d2, pink = 0xf08aa4;
        s.mid(fur, 6, 1, 6, -5, 8).pair(fur, 3, 1, 1, 4, -5, 5);
        s.pair(WHITE, 2, 2, 0, 1, -4, 6).pair(WHITE, 1, 2, 0, 2, 2, 3);
        s.mid(fur, 6, 6, 6, 1, 6).mid(WHITE, 8, 6, 3, 2, 4);
        s.front({ k: INK, p: pink, w: WHITE }, 6, 6, ['......', '.*..*.', '.k..k.', 'wwppww', 'pwwwwp', '.wkkw.']);
        s.mid(WHITE, 2, 5, 1, 6, 1);
        // 한쪽 귀 끝이 꺾여 있다.
        s.pair(fur, 1, 2, 12, 6, 2, 2).pair(pink, 1, 1, 12, 5, 3, 1);
        s.box(null, 1, 2, 17, 1, 2, 2).box(fur, 3, 2, 15, 2, 2, 2).box(fur, 4, 1, 14, 1, 2, 2).box(pink, 2, 2, 15, 1, 3, 1);
        s.mid(WHITE, 4, 3, 3, -7, 2);
        return s;
    },

    sheep() {
        const s = new Sculpture(), wool = 0xfff8ea, shade = 0xe6d9c4, face = 0x3b3650;
        s.mid(shade, 10, 4, 8, -6, 12);
        // 어긋나게 얹은 네모 털뭉치
        for (const [x, z] of [[0, -5], [0, 1]]) s.pair(wool, x + 1, 3, 12, 1, z, 4);
        for (const [y, z] of [[5, -5], [9, -2], [5, 1], [9, 3], [9, -6]]) s.pair(wool, 5, 1, y, 3, z, 3);
        s.pair(wool, 1, 3, 9, 2, -7, 1).mid(wool, 4, 5, 3, -7, 1);
        s.pair(face, 2, 2, 0, 4, -5, 2).pair(face, 2, 2, 0, 4, 3, 2);
        s.mid(face, 8, 7, 7, 6, 5).mid(wool, 10, 13, 2, 5, 5).mid(wool, 6, 15, 1, 6, 3);
        s.pair(face, 4, 3, 11, 1, 7, 2).pair(face, 6, 1, 10, 1, 7, 2);
        s.front({ w: WHITE, k: INK, p: 0xe89aa2 }, 10, 8, ['www..www', 'w*w..w*w', 'www..www', '...pp...', '........']);
        s.mid(wool, 4, 8, 3, -8, 2);
        return s;
    },

    pig() {
        const s = new Sculpture(), pink = 0xf6a8b8, rose = 0xd96c88, spot = 0xe88aa0;
        s.mid(pink, 10, 2, 8, -7, 13);
        s.pair(pink, 2, 3, 0, 2, -6, 3).pair(pink, 2, 3, 0, 2, 2, 3);
        s.pair(rose, 2, 3, 0, 1, -6, 3).pair(rose, 2, 3, 0, 1, 2, 3);
        s.box(spot, 0, 5, 7, 3, -4, 4).box(spot, -5, 3, 4, 3, -1, 3);
        s.mid(pink, 8, 6, 8, 5, 7);
        s.front({ k: INK, r: spot }, 11, 9, ['........', '.*....*.', '.k....k.', 'r......r']);
        s.mid(rose, 6, 7, 3, 12, 2).front({ k: 0x7a2f46 }, 13, 7, ['......', '.k..k.', '......']);
        s.pair(pink, 1, 3, 14, 1, 8, 2).pair(pink, 2, 2, 15, 1, 8, 2).pair(rose, 2, 1, 14, 1, 9, 1);
        s.box(rose, 0, 1, 6, 1, -8, 1).box(rose, -1, 3, 6, 3, -9, 1).box(null, 0, 1, 7, 1, -9, 1);
        return s;
    },

    elephant() {
        const s = new Sculpture(), grey = 0x8593a8, dark = 0x66738a, light = 0xc3cbd6, pink = 0xe0a3a8, ivory = 0xfff3d6;
        s.mid(grey, 14, 7, 12, -10, 18);
        s.pair(grey, 2, 5, 0, 7, -10, 5).pair(grey, 2, 5, 0, 7, 3, 5);
        for (const z of [-6, 7]) s.pair(light, 2, 1, 0, 1, z, 1).pair(light, 4, 1, 0, 1, z, 1).pair(light, 6, 1, 0, 1, z, 1);
        s.mid(grey, 12, 11, 10, 7, 10).mid(grey, 8, 21, 1, 8, 8);
        // 부채처럼 펼친 계단 귀
        s.pair(grey, 6, 5, 11, 10, 9, 2).pair(grey, 11, 2, 13, 8, 9, 2);
        s.pair(pink, 7, 4, 12, 8, 10, 1).pair(pink, 11, 1, 14, 6, 10, 1);
        s.front({ k: INK, d: dark }, 16, 15, ['.dd......dd.', '..*......*..', '..k......k..']);
        s.mid(grey, 4, 7, 10, 17, 3).mid(grey, 4, 4, 4, 18, 3).mid(grey, 4, 4, 3, 21, 2).mid(grey, 4, 4, 6, 22, 2);
        for (const y of [15, 12, 9]) s.mid(dark, 4, y, 1, 19, 1);
        s.mid(pink, 2, 9, 1, 22, 2);
        s.pair(ivory, 3, 1, 10, 2, 17, 2).pair(ivory, 3, 1, 10, 1, 19, 2);
        s.mid(grey, 2, 11, 5, -11, 1).mid(dark, 2, 8, 3, -12, 2);
        return s;
    },

    giraffe() {
        const s = new Sculpture(), yellow = 0xf5c04a, brown = 0x9c5428, cream = 0xffe7b0;
        s.mid(yellow, 8, 14, 8, -7, 13);
        for (const z of [-7, 4]) s.pair(yellow, 2, 2, 2, 12, z, 2).pair(brown, 2, 2, 0, 2, z, 2);
        s.mid(yellow, 4, 20, 13, 3, 4).mid(brown, 2, 22, 13, 2, 1);
        s.sides({ b: brown }, 3, 14, -7, ['bb..bbb...bb.', 'bb..bbb..bbb.', '....bbb..bb..', '.bbb....b....', '.bbb..bbb.bb.', '..bb..bbb.bb.', '......bb.....', '.............']);
        s.sides({ b: brown }, 1, 21, 3, ['bb..', 'bb.b', '...b', 'bb..', 'bbb.', '...b', '.bbb', '.bb.', '....', 'bb..']);
        s.pair(brown, 1, 2, 21, 1, -5, 3).pair(brown, 0, 2, 21, 1, -1, 3);
        s.mid(yellow, 6, 31, 5, 3, 8).mid(cream, 6, 31, 3, 11, 3);
        s.front({ k: INK }, 10, 34, ['*....*', 'k....k']);
        s.front({ b: brown }, 13, 31, ['.b..b.', '......', '..bb..']);
        s.pair(yellow, 3, 2, 34, 1, 3, 2).pair(yellow, 4, 1, 35, 1, 3, 2);
        s.pair(yellow, 1, 1, 36, 2, 4, 1).pair(brown, 1, 1, 38, 1, 4, 1);
        s.mid(yellow, 2, 16, 5, -8, 1).mid(brown, 2, 13, 3, -9, 2);
        return s;
    },

    kangaroo() {
        const s = new Sculpture(), tan = 0xc98540, light = 0xffdca0, joey = 0xe2a864;
        s.mid(tan, 8, 2, 9, -4, 8).pair(tan, 4, 1, 1, 7, -4, 6);
        s.pair(light, 1, 4, 0, 1, -4, 11).pair(tan, 1, 4, 1, 1, -4, 6);
        s.mid(tan, 6, 11, 6, -3, 6).mid(tan, 6, 17, 6, -1, 7);
        s.front({ k: INK }, 5, 20, ['*....*', 'k....k']);
        s.mid(light, 4, 17, 3, 6, 3).front({ k: INK }, 8, 17, ['.kk.', '....', '.kk.']);
        s.pair(tan, 1, 2, 23, 6, 1, 2).pair(light, 1, 1, 23, 5, 2, 1).pair(null, 1, 1, 28, 1, 1, 2);
        s.pair(tan, 3, 2, 11, 5, -1, 3).pair(tan, 3, 2, 11, 2, 2, 3).pair(light, 3, 2, 11, 2, 5, 1);
        // 주머니에서 새끼가 내다본다.
        s.mid(light, 6, 3, 4, 4, 1).mid(joey, 4, 7, 3, 3, 2).front({ k: INK, n: 0x7a3f1c }, 4, 7, ['*..*', '.nn.']);
        s.pair(joey, 1, 1, 10, 2, 3, 1);
        s.mid(tan, 4, 2, 4, -8, 4).mid(tan, 4, 0, 3, -11, 4).mid(tan, 2, 0, 2, -14, 3);
        return s;
    },

    panda() {
        const s = new Sculpture(), black = 0x2d313d, pad = 0xd99aa0, bamboo = 0x6fae3d, leaf = 0x4a8a2e;
        s.mid(WHITE, 12, 2, 11, -5, 10).mid(black, 12, 10, 3, -5, 10);
        s.pair(black, 1, 5, 0, 4, -2, 9).pair(pad, 2, 3, 1, 2, 6, 1);
        s.mid(WHITE, 12, 13, 8, -4, 10).mid(WHITE, 10, 21, 1, -3, 8);
        s.pair(black, 3, 3, 21, 2, -1, 2).pair(black, 4, 2, 23, 1, -1, 2);
        s.front({ k: black }, 5, 15, ['..kkk..kkk..', '.kk*k..k*kk.', '.kkkk..kkkk.', '.kk......kk.']);
        s.mid(0xf3e8d8, 6, 13, 3, 6, 1).front({ k: black }, 6, 13, ['..kk..', '......', '..kk..']);
        s.pair(black, 6, 2, 6, 7, -2, 4).pair(black, 5, 2, 6, 2, 2, 4);
        // 손에 든 대나무
        s.box(bamboo, 5, 1, 3, 11, 6, 1).box(leaf, 5, 1, 6, 1, 6, 1).box(leaf, 5, 1, 10, 1, 6, 1).box(leaf, 6, 2, 12, 1, 6, 1).box(leaf, 7, 2, 11, 1, 6, 1).box(leaf, 3, 2, 9, 1, 6, 1);
        s.mid(WHITE, 4, 3, 3, -7, 2);
        return s;
    },

    otter() {
        const s = new Sculpture(), brown = 0x8a5a38, dark = 0x633c24, cream = 0xf4d6a6, shell = 0xf2939a;
        s.mid(brown, 8, 2, 10, -4, 8).front({ c: cream }, 3, 2, ['.cccccc.', '.cccccc.', '.cccccc.', '.cccccc.', '.cccccc.', '.cccccc.', '.cccccc.', '..cccc..']);
        s.pair(dark, 1, 4, 0, 2, -3, 8);
        s.mid(brown, 10, 11, 7, -4, 9).mid(brown, 8, 18, 1, -3, 7).pair(dark, 5, 1, 15, 2, -1, 2);
        s.front({ k: INK, c: cream }, 4, 11, ['..........', '..*....*..', '..k....k..', 'cc......cc', 'cccccccccc', '.cccccccc.']);
        s.mid(cream, 8, 12, 2, 5, 1).mid(cream, 6, 12, 3, 5, 2).front({ k: INK }, 6, 12, ['..kk..', '..kk..', '......']);
        // 배 위에 꼭 쥔 조개
        s.pair(brown, 4, 1, 5, 5, -1, 3).pair(brown, 3, 2, 5, 2, 2, 4);
        s.mid(shell, 6, 6, 2, 4, 2).mid(shell, 4, 8, 1, 4, 2).pair(0xffc9c4, 1, 1, 6, 2, 5, 1);
        s.mid(brown, 4, 0, 3, -8, 5).box(brown, -2, 9, 0, 2, -11, 3).box(dark, 7, 2, 0, 2, -10, 5);
        return s;
    },

    turtle() {
        const s = new Sculpture(), skin = 0x5fbf62, dark = 0x2f6b3c, moss = 0x4c9144, top = 0x8cc152, cream = 0xefdc9a;
        s.mid(cream, 12, 1, 1, -7, 14);
        // 층층이 쌓인 등딱지
        s.mid(dark, 12, 2, 2, -7, 14).pair(null, 5, 1, 1, 3, -7, 1).pair(null, 5, 1, 1, 3, 6, 1);
        s.mid(moss, 10, 4, 2, -6, 12).mid(dark, 8, 6, 2, -5, 9).mid(top, 4, 8, 1, -3, 5);
        s.sides({ t: top }, 4, 4, -6, ['.tt.tt..tt..', '.tt.tt..tt..']);
        s.pair(skin, 5, 3, 0, 2, 3, 4).pair(skin, 7, 2, 0, 1, 2, 4).pair(skin, 5, 3, 0, 2, -8, 3);
        s.mid(skin, 4, 1, 3, 6, 2).mid(skin, 6, 1, 5, 8, 5);
        s.front({ k: INK, m: dark }, 12, 1, ['......', '*....*', 'k....k', 'm....m', '.mmmm.']);
        s.mid(skin, 2, 1, 1, -10, 3);
        return s;
    },

    frog() {
        const s = new Sculpture(), green = 0x5bbd4e, dark = 0x34853a, lime = 0xdcee9c, gold = 0xffc93c;
        s.mid(green, 8, 1, 4, -6, 9).mid(lime, 6, 1, 3, 2, 2);
        s.mid(green, 10, 4, 5, -2, 7).front({ k: 0x1d4f2a, l: lime }, 4, 4, ['..........', 'k........k', '.kkkkkkkk.', 'llllllllll', '.llllllll.']);
        s.mid(null, 10, 8, 1, -2, 1);
        s.pair(green, 2, 3, 9, 3, 1, 3).front({ g: gold }, 3, 9, ['ggg....ggg', 'g*g....g*g', 'ggg....ggg']);
        s.pair(dark, 1, 1, 8, 1, 0, 2).pair(dark, 3, 1, 8, 1, -1, 1);
        s.pair(green, 4, 2, 0, 4, -6, 5).pair(dark, 5, 1, 1, 2, -5, 3).pair(lime, 4, 3, 0, 1, -2, 3);
        s.pair(green, 2, 2, 1, 3, 3, 2).pair(lime, 2, 3, 0, 1, 3, 3);
        return s;
    },

    crocodile() {
        const s = new Sculpture(), green = 0x4d9a55, dark = 0x2c6440, belly = 0xd3d98a, gold = 0xffd23c;
        s.mid(belly, 8, 0, 1, -8, 26).mid(green, 10, 1, 3, -8, 16);
        // 위아래로 맞물린 이빨이 보이는 긴 주둥이
        s.mid(green, 8, 1, 3, 8, 4).mid(green, 6, 2, 2, 12, 6).mid(belly, 6, 0, 1, 12, 6).mid(WHITE, 6, 1, 1, 8, 10).mid(green, 8, 1, 3, 8, 2);
        s.sides({ d: INK }, 2, 1, 12, ['d.d.d.']).front({ d: INK }, 17, 1, ['.d..d.']);
        s.pair(green, 1, 2, 4, 1, 16, 2).pair(INK, 1, 1, 4, 1, 17, 1);
        s.pair(green, 2, 2, 4, 2, 8, 3).pair(gold, 2, 2, 4, 2, 10, 1).pair(INK, 2, 1, 4, 2, 10, 1);
        s.glints.push([2, 5, 11], [-3, 5, 11]);
        s.pair(green, 5, 3, 0, 3, 3, 3).pair(green, 5, 3, 0, 3, -7, 3).pair(belly, 6, 3, 0, 1, 4, 3).pair(belly, 6, 3, 0, 1, -6, 3);
        s.mid(green, 8, 0, 4, -13, 5).mid(green, 6, 0, 3, -17, 4).mid(green, 4, 0, 2, -21, 4);
        for (const z of [-11, -8, -5, -2, 1, 4]) s.pair(dark, 1, 2, 4, 1, z, 2);
        s.mid(dark, 2, 3, 1, -16, 2).mid(dark, 2, 2, 1, -20, 2);
        return s;
    },

    snake(p) {
        const s = new Sculpture(true), [base, light, dark] = PALETTES[p], red = 0xe0473f;
        // 칸을 따라 꺾이는 S자 몸통
        [[0, 7], [-2, 5], [-3, 3], [-2, 0], [0, -3], [2, -5], [3, -7], [2, -10]].forEach(([x, z], i) => {
            s.box(i % 2 ? dark : base, x - 1.5, 3, 0, 3, z, 3).box(light, x - 1.5, 3, 0, 1, z, 3);
        });
        s.box(base, -0.5, 2, 0, 2, -12, 3).box(dark, -1.5, 1, 0, 1, -14, 3);
        s.mid(base, 3, 2, 3, 8, 3).mid(base, 5, 3, 4, 9, 5).mid(dark, 3, 6, 1, 9, 2).mid(light, 5, 3, 1, 10, 5);
        s.mid(base, 5, 6, 2, 9, 3).mid(dark, 3, 7, 1, 9, 2).pair(0xffe066, 1.5, 1, 5, 2, 12, 1);
        s.front({ k: INK }, 13, 5, ['*...*', 'k...k']).mid(red, 1, 3, 1, 14, 1).mid(red, 3, 3, 1, 15, 1).pair(red, 0.5, 1, 3, 1, 16, 1);
        return s;
    },

    pikachu() {
        const s = new Sculpture(true), yellow = 0xffd02e, red = 0xe8412f, brown = 0x94552a;
        s.mid(yellow, 7, 1, 7, -3, 6).mid(yellow, 9, 8, 7, -3, 7);
        s.pair(red, 3.5, 1, 10, 2, 2, 2);
        s.front({ k: INK, r: red }, 3, 8, ['.*.....*.', '.k..k..k.', 'rr.....rr', 'rrk...krr', '...kkk...', '.........']);
        // 바깥으로 꺾이며 올라가는 귀
        s.pair(yellow, 2.5, 2, 15, 3, -1, 2).pair(yellow, 3.5, 2, 17, 3, -1, 2).pair(INK, 4.5, 2, 19, 3, -1, 2);
        s.pair(yellow, 3.5, 1, 4, 3, 0, 3).pair(yellow, 2.5, 2, 4, 2, 3, 1);
        s.pair(yellow, 0.5, 3, 0, 1, -1, 6);
        s.mid(brown, 7, 6, 1, -3, 1).mid(brown, 7, 4, 1, -3, 1);
        // 번개 꼬리
        s.mid(brown, 1, 2, 2, -4, 1).box(brown, -0.5, 3, 3, 2, -5, 1).box(yellow, 1.5, 3, 4, 2, -5, 1);
        s.box(yellow, 3.5, 2, 6, 2, -5, 1).box(yellow, 3.5, 5, 8, 2, -5, 1).box(yellow, 6.5, 3, 10, 5, -5, 1);
        return s;
    },

    snorlax() {
        const s = new Sculpture(), teal = 0x2f7c86, cream = 0xf7e2b8, pad = 0xb27a4c;
        s.mid(teal, 16, 1, 12, -6, 12).mid(teal, 14, 13, 2, -5, 10);
        s.front({ c: cream }, 5, 1, ['...cccccccccc...', '..cccccccccccc..', ...Array(9).fill('.cccccccccccccc.'), '..cccccccccccc..']);
        s.mid(teal, 12, 15, 7, -4, 9);
        // 감은 눈과 비죽 나온 송곳니
        s.front({ c: cream, k: INK, w: WHITE }, 4, 15, ['..ccc..ccc..', '.cccccccccc.', '.ckkkcckkkc.', '.cccccccccc.', '.ccwccccwcc.', '.cckkkkkkcc.', '..cccccccc..']);
        s.pair(teal, 3, 3, 22, 1, -1, 3).pair(teal, 4, 2, 23, 1, -1, 2);
        s.pair(teal, 8, 3, 5, 8, -3, 6).pair(teal, 8, 2, 4, 2, 2, 3);
        s.pair(cream, 2, 5, 0, 5, 6, 3).pair(pad, 3, 3, 1, 2, 8, 1).pair(WHITE, 2, 1, 5, 1, 7, 2).pair(WHITE, 4, 1, 5, 1, 7, 2).pair(WHITE, 6, 1, 5, 1, 7, 2);
        return s;
    },

    jigglypuff() {
        const s = new Sculpture(), pink = 0xffa9c6, rose = 0xdb6590, teal = 0x2f9bb5;
        s.mid(pink, 10, 1, 10, -5, 10);
        s.front({ w: WHITE, b: teal, k: INK, r: rose }, 4, 4, ['.wbb..wbb.', '.b*b..b*b.', '.bkb..bkb.', '.bbb..bbb.', 'rr......rr', '....kk....']);
        s.pair(pink, 2, 3, 11, 1, -2, 2).pair(pink, 3, 2, 12, 1, -2, 2).pair(pink, 4, 1, 13, 1, -2, 2).pair(0x3a2a3c, 3, 1, 11, 1, -1, 1);
        // 이마에 말린 앞머리
        s.box(pink, -2, 5, 11, 2, 0, 5).box(pink, -1, 3, 13, 1, 1, 3).box(pink, 0, 3, 10, 1, 4, 1);
        s.box(rose, -1, 2, 12, 1, 4, 1).box(rose, 0, 1, 11, 1, 4, 1);
        s.pair(pink, 5, 1, 4, 3, 0, 3).pair(pink, 6, 1, 5, 2, 0, 3);
        s.pair(rose, 1, 3, 0, 1, -1, 7);
        return s;
    },

    ditto() {
        const s = new Sculpture(), purple = 0xc58ae0, light = 0xdcaef0, deep = 0xa468c4;
        // 한쪽으로 흘러내리는 덩어리
        s.mid(deep, 12, 0, 1, -5, 10).box(deep, 6, 2, 0, 1, -2, 5).box(deep, -7, 1, 0, 1, -3, 4);
        s.mid(purple, 10, 1, 4, -4, 8).box(purple, 5, 1, 1, 2, -2, 4).box(purple, -6, 1, 1, 3, 0, 3);
        s.box(purple, -4, 7, 5, 2, -3, 6).box(light, -3, 5, 7, 1, -2, 4).box(purple, 5, 1, 4, 2, 0, 2);
        s.box(light, 3, 2, 4, 1, -3, 5);
        s.front({ k: INK }, 3, 2, ['...*..*...', '.k......k.', '..kkkkkk..']);
        return s;
    },

    eevee() {
        const s = new Sculpture(), brown = 0xb8722f, dark = 0x5a3018, cream = 0xffedc4;
        s.mid(brown, 6, 3, 5, -5, 9);
        s.pair(brown, 1, 2, 0, 3, -5, 2).pair(brown, 1, 2, 0, 3, 2, 2).pair(dark, 1, 2, 0, 1, -5, 3).pair(dark, 1, 2, 0, 1, 2, 3);
        // 톱니처럼 뾰족한 목털
        s.mid(cream, 10, 6, 3, -1, 6).mid(cream, 8, 5, 1, 0, 6).pair(cream, 1, 2, 4, 1, 4, 2).pair(cream, 5, 1, 5, 2, 1, 2);
        s.mid(brown, 8, 9, 6, 0, 6);
        s.front({ k: INK, d: dark }, 5, 9, ['........', '........', '.*....*.', '.k....k.', '........', '........']);
        s.mid(cream, 4, 9, 2, 6, 1).front({ k: INK }, 6, 10, ['.kk.']);
        s.pair(brown, 1, 4, 15, 3, 1, 2).pair(brown, 2, 4, 17, 2, 1, 2).pair(brown, 4, 2, 19, 1, 1, 2);
        s.pair(dark, 2, 2, 15, 2, 2, 1).pair(dark, 3, 2, 17, 1, 2, 1);
        s.mid(brown, 2, 5, 2, -7, 2).mid(brown, 6, 5, 5, -11, 4).mid(brown, 4, 10, 1, -11, 4).mid(cream, 4, 7, 5, -13, 3).mid(cream, 2, 12, 1, -13, 2);
        return s;
    },

    octopus() {
        const s = new Sculpture(), coral = 0xec6d84, dark = 0xc4486a, pale = 0xffc6c4;
        s.mid(coral, 12, 3, 10, -6, 11).mid(coral, 10, 13, 1, -5, 9);
        s.box(dark, -4, 2, 13, 1, -3, 2).box(dark, 1, 3, 13, 1, -1, 2).box(dark, -1, 2, 13, 1, 2, 1);
        s.front({ w: WHITE, k: INK, p: dark }, 4, 5, ['..www..www..', '..w*w..wkw..', '..wkw..wkw..', '.p........p.', '.....kk.....', '.....kk.....']);
        s.glints.push([3, 9, 5]);
        // 끝이 말려 올라간 여덟 다리
        s.pair(coral, 1, 3, 0, 3, 4, 5).pair(coral, 2, 3, 0, 2, 8, 2).pair(coral, 1, 3, 0, 3, -10, 5);
        for (const z of [1, -4]) s.pair(coral, 5, 3, 0, 3, z, 3).pair(coral, 7, 2, 0, 2, z, 3).pair(pale, 8, 1, 2, 2, z, 3);
        s.pair(pale, 2, 3, 2, 1, 9, 1).pair(pale, 1, 3, 3, 1, -10, 1);
        return s;
    },

    crab() {
        const s = new Sculpture(), red = 0xe8593c, dark = 0xb93a28, cream = 0xffd6a0;
        s.mid(red, 14, 3, 4, -4, 8).mid(red, 12, 7, 1, -3, 6).mid(red, 10, 2, 1, -3, 6);
        s.pair(dark, 2, 2, 7, 1, -2, 2).mid(dark, 2, 7, 1, 0, 2);
        s.front({ c: cream, k: INK }, 3, 3, ['.....kkkk.....', '....c....c....', '..cccccccccc..']);
        for (const z of [-4, -1, 2]) s.pair(red, 7, z === -1 ? 2 : 1, 3, 2, z, 1).pair(dark, z === -1 ? 8 : 7, 1, 0, 4, z, 1);
        s.pair(red, 2, 1, 7, 3, 1, 1).pair(WHITE, 1, 3, 10, 3, 1, 2).pair(dark, 1, 3, 13, 1, 1, 2);
        s.pair(INK, 2, 1, 10, 2, 2, 1); s.glints.push([2, 11, 3], [-3, 11, 3]);
        // 한쪽만 유난히 큰 집게
        s.pair(red, 6, 3, 5, 2, 4, 2);
        s.box(red, 8, 5, 6, 3, 4, 3).box(red, 8, 2, 9, 4, 4, 3).box(red, 12, 2, 8, 4, 4, 3).box(cream, 9, 1, 12, 1, 4, 3).box(cream, 12, 1, 11, 1, 4, 3);
        s.box(red, -12, 4, 6, 3, 4, 3).box(red, -9, 1, 9, 2, 4, 3).box(red, -12, 1, 9, 2, 4, 3).box(cream, -9, 1, 10, 1, 4, 3).box(cream, -12, 1, 10, 1, 4, 3);
        return s;
    },

    hedgehog() {
        const s = new Sculpture(), brown = 0x6b4630, tip = 0xd9b483, cream = 0xf7dcae;
        s.mid(brown, 10, 1, 7, -8, 12).mid(brown, 8, 8, 1, -7, 10);
        // 칸마다 솟은 가시: 등, 옆구리, 엉덩이
        for (let row = 0; row < 5; row++) {
            const z = row * 2 - 7, even = row % 2 === 0;
            for (const x of even ? [1, 3] : [2]) s.pair(tip, x, 1, 9, even ? 1 : 2, z, 1);
            if (!even) s.mid(tip, 2, 9, 2, z, 1);
            for (const y of even ? [2, 6] : [4]) s.pair(tip, 5, 1, y, 1, z, 1);
        }
        for (const [x, y] of [[1, 6], [3, 6], [0, 4], [2, 4], [1, 2], [3, 2]]) s.pair(tip, x, 1, y, 1, -9, 1);
        s.mid(cream, 8, 1, 5, 4, 3).mid(cream, 6, 1, 5, 7, 2).mid(cream, 4, 2, 2, 9, 2).mid(INK, 2, 3, 1, 11, 1);
        s.front({ k: INK, p: 0xef9a8a }, 8, 3, ['.....', '*....*', 'p....p'].map(r => r.padEnd(6, '.')));
        s.pair(brown, 2, 2, 6, 2, 5, 1).pair(cream, 2, 1, 6, 1, 6, 1);
        s.pair(cream, 2, 2, 0, 1, 4, 3).pair(cream, 2, 2, 0, 1, -6, 3);
        return s;
    },

    'baby-dragon'() {
        const s = new Sculpture(), mint = 0x4fb99a, dark = 0x2f8573, cream = 0xffe39a, violet = 0x9a6fd0, bone = 0x7a4fb0, horn = 0xfff0cc;
        s.mid(mint, 8, 2, 9, -4, 8).front({ c: cream, d: 0xe8b85e }, 3, 2, ['..cccc..', '.cccccc.', '.dddddd.', '.cccccc.', '.dddddd.', '.cccccc.', '.dddddd.', '..cccc..']);
        s.pair(mint, 1, 4, 0, 2, -3, 8).pair(horn, 1, 1, 0, 1, 5, 1).pair(horn, 3, 1, 0, 1, 5, 1);
        s.mid(mint, 10, 11, 8, -3, 8);
        s.front({ k: INK }, 4, 14, ['.*......*.', '.k......k.', '.k......k.']);
        s.mid(mint, 6, 11, 3, 5, 3).front({ d: dark, w: WHITE }, 7, 11, ['.d..d.', '......', '.w....']);
        // 뒤로 꺾인 뿔과 등줄기 가시
        s.pair(horn, 2, 2, 19, 2, 0, 2).pair(horn, 3, 1, 21, 2, -1, 2);
        s.mid(violet, 2, 19, 2, -1, 1).mid(violet, 2, 17, 2, -4, 1).mid(violet, 2, 13, 2, -4, 1).mid(violet, 2, 8, 2, -5, 1);
        // 계단으로 펼친 박쥐 날개
        s.pair(bone, 3, 3, 10, 1, -6, 1).pair(bone, 6, 3, 12, 1, -6, 1).pair(bone, 9, 3, 14, 1, -6, 1).pair(bone, 3, 1, 8, 2, -5, 1);
        s.pair(violet, 3, 2, 7, 3, -6, 1).pair(violet, 5, 1, 6, 4, -6, 1).pair(violet, 6, 2, 8, 4, -6, 1).pair(violet, 8, 1, 7, 5, -6, 1).pair(violet, 9, 2, 10, 4, -6, 1).pair(violet, 11, 1, 9, 5, -6, 1);
        s.pair(bone, 5, 1, 10, 2, -6, 1).pair(bone, 8, 1, 12, 2, -6, 1);
        s.pair(mint, 4, 2, 7, 3, 0, 3).pair(mint, 4, 2, 7, 1, 3, 1);
        s.mid(mint, 4, 2, 3, -8, 4).mid(mint, 2, 1, 2, -11, 3).mid(violet, 4, 1, 3, -13, 2).mid(violet, 2, 4, 1, -13, 2);
        return s;
    },
};

// 충돌체의 절반 높이를 정하는 값(단위 voxelSize / 20). 모양을 바꿔도 게임 규칙은 그대로 둔다.
export const ANIMAL_HEIGHTS = Object.freeze({
    dog: 20, cat: 16, rabbit: 12, sheep: 20, pig: 12, elephant: 36, giraffe: 60, lion: 24, kangaroo: 28,
    panda: 24, otter: 19, penguin: 16, turtle: 8, frog: 10, crocodile: 6, octopus: 13, crab: 10,
    snake: 6, snail: 10, hedgehog: 12, pikachu: 16, snorlax: 24, jigglypuff: 12, ditto: 8, eevee: 14, 'baby-dragon': 22,
});

export function sculptAnimal(type, palette = 0) { return MODELS[type](palette); }

export const PALETTE_COUNT = PALETTES.length;

const cache = new Map();

// 동물마다 자기 geometry를 소유해야 제거할 때 서로 영향을 주지 않으므로 복사본을 준다.
export function createAnimalMesh(type) {
    const palette = MODELS[type].length ? Math.floor(Math.random() * PALETTES.length) : 0, key = `${type}:${palette}`;
    if (!cache.has(key)) cache.set(key, sculptAnimal(type, palette).build());
    const mesh = new THREE.Mesh(cache.get(key).clone(), new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.8, shadowSide: THREE.DoubleSide }));
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
}
