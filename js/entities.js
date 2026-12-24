import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { state, voxelSize, objects } from './state.js';
import { explodeBlockHeavy, pushHistory } from './scene.js';
import { foods } from './food.js';
import { playSound } from './sound.js';
import { applySnack, clearMagicEffect } from './magic.js';
import { detachTrainFollower } from './train.js';
import { createSoftBoxGeometry } from './model-utils.js';
import { ANIMAL_HEIGHTS, createAnimalMesh } from './animal-models.js';
import { ANIMAL_CATEGORIES, ANIMAL_NAMES } from './animal-catalog.js';
import { beginBlockIndex, endBlockIndex, getBlocks, getBlocksNear, isBlockIndexActive } from './block-index.js';
import { triggerAnimalPower, updateAnimalPowers, clearAnimalPower, getAnimalPowerInfo } from './animal-powers.js';

export const animals = [];
export const dogs = animals; // Aliased for backwards compatibility in main.js
export const MAX_ANIMALS = 30;

export const GROUP_ANIMALS = {
    quad:       ['dog','cat','sheep','pig','giraffe','otter'],
    hop:        ['rabbit','pikachu','eevee','frog','kangaroo','baby-dragon'],
    sneak:      ['snake','turtle','snail','crocodile','hedgehog'],
    heavy:      ['snorlax','elephant'],
    waddle:     ['penguin','jigglypuff','octopus','crab','panda'],
    special:    ['ditto'],
    carnivore:  ['lion','crocodile'],
    ...Object.fromEntries(ANIMAL_CATEGORIES.map(category => [category.id, category.types])),
};

const GROUND_BASE_HEIGHT = 0;
const EAT_RADIUS = voxelSize * 1.8;

export let grabbedAnimal = null;
export function setGrabbedAnimal(a) {
    if (a) { detachTrainFollower(a); clearAnimalPower(a); }
    grabbedAnimal = a;
}

export function disposeAnimalMesh(mesh) {
    if (!mesh) return;
    mesh.removeFromParent();
    const geometries = new Set();
    const materials = new Set();
    mesh.traverse(child => {
        if (child.geometry) geometries.add(child.geometry);
        if (child.material) {
            const childMaterials = Array.isArray(child.material) ? child.material : [child.material];
            childMaterials.forEach(material => materials.add(material));
        }
        delete child.userData.animalRef;
    });
    geometries.forEach(geometry => geometry.dispose());
    materials.forEach(material => material.dispose());
}

function detachAnimalBody(animal) {
    detachTrainFollower(animal);
    clearAnimalPower(animal);
    clearMagicEffect(animal);
    if (animal.body && state.world) state.world.removeBody(animal.body);
    animal.grabbed = false;
    if (grabbedAnimal === animal) grabbedAnimal = null;
}

export function clearAllAnimals() {
    while (animals.length > 0) {
        const animal = animals.pop();
        detachAnimalBody(animal);
        disposeAnimalMesh(animal.mesh);
    }
    grabbedAnimal = null;
}

// ── 개별 제거: "뿅" 스케일 팝 → 축소 → 삭제 ──
export function removeAnimalWithEffect(animal) {
    const idx = animals.indexOf(animal);
    if (idx === -1) return;
    animals.splice(idx, 1);
    detachAnimalBody(animal);
    if (animal.livingId) pushHistory();
    playSound('animal-remove');

    let t = 0;
    const mesh = animal.mesh;
    if (!mesh) return;

    function poof() {
        t += 0.13;
        if (t < 0.25) {
            const s = 1 + t * 1.8;
            mesh.scale.set(s, s, s);
            requestAnimationFrame(poof);
        } else {
            const s = Math.max(0, 1.45 - (t - 0.25) * 4.8);
            mesh.scale.set(s, s, s);
            if (s > 0.01) {
                requestAnimationFrame(poof);
            } else {
                disposeAnimalMesh(mesh);
            }
        }
    }
    poof();
}

// ── 연기 파티클 헬퍼 ──
function _createSmokePoof(position) {
    const geo = createSoftBoxGeometry(voxelSize * 0.48, voxelSize * 0.48, voxelSize * 0.38, voxelSize * 0.1);
    const particles = [];
    for (let i = 0; i < 10; i++) {
        const mat = new THREE.MeshBasicMaterial({ color: [0xffe9c8, 0xd9ecf5, 0xf0ddef][i % 3], transparent: true, opacity: 0.85 });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.copy(position);
        state.scene.add(mesh);
        particles.push({
            mesh,
            vel: new THREE.Vector3(
                (Math.random() - 0.5) * 200,
                Math.random() * 200 + 60,
                (Math.random() - 0.5) * 200
            ),
            life: 1.0
        });
    }
    function animateSmoke() {
        let alive = false;
        for (const p of particles) {
            if (p.life <= 0) continue;
            p.life -= 0.034;
            if (p.life <= 0) {
                p.mesh.removeFromParent();
                p.mesh.material.dispose();
                continue;
            }
            alive = true;
            p.mesh.position.addScaledVector(p.vel, 0.016);
            p.vel.y -= 55 * 0.016;
            const s = p.life * 2.6;
            p.mesh.scale.set(s, s, s);
            p.mesh.material.opacity = p.life * 0.8;
        }
        if (alive) requestAnimationFrame(animateSmoke);
        else geo.dispose();
    }
    animateSmoke();
}

// ── 전체 제거: 연기 파티클 + 축소 애니메이션 ──
export function removeAllAnimalsWithEffect() {
    const toRemove = [...animals];
    animals.length = 0;
    grabbedAnimal = null;
    if (toRemove.some(animal => animal.livingId)) pushHistory();

    toRemove.forEach(animal => {
        detachAnimalBody(animal);
        const mesh = animal.mesh;
        if (!mesh) return;

        _createSmokePoof(mesh.position.clone());

        let t = 0;
        function shrink() {
            t += 0.14;
            const s = Math.max(0, 1 - t);
            mesh.scale.set(s, s, s);
            if (s > 0.01) {
                requestAnimationFrame(shrink);
            } else {
                disposeAnimalMesh(mesh);
            }
        }
        shrink();
    });
}

// ── 지형/천장 계산용 Raycaster ──
const _groundRaycaster = new THREE.Raycaster();
const _groundRayDown = new THREE.Vector3(0, -1, 0);
const _groundRayUp = new THREE.Vector3(0, 1, 0);
const MAX_GROUND_CHECK_HEIGHT = 5000;
const RAY_ORIGIN = new THREE.Vector3();

// ── 전방 장애물 감지용 Raycaster ──
const _aimRay = new THREE.Raycaster();
const _aimOrigin = new THREE.Vector3();
const _thicknessCheck = new THREE.Vector3();

export function getGroundHeightBelow(x, yStart, z, defaultY = GROUND_BASE_HEIGHT) {
    if (objects.length === 0) return defaultY;
    RAY_ORIGIN.set(x, yStart, z);
    _groundRaycaster.set(RAY_ORIGIN, _groundRayDown);
    const candidates = isBlockIndexActive() ? [...getBlocksNear(x, z), ...(state.plane ? [state.plane] : [])] : objects;
    const hits = _groundRaycaster.intersectObjects(candidates, true);
    if (hits.length > 0) return hits[0].point.y;
    return defaultY;
}

export function getCeilingHeightAbove(x, yStart, z) {
    const blockObjects = getBlocksNear(x, z);
    if (blockObjects.length === 0) return Infinity;
    RAY_ORIGIN.set(x, yStart, z);
    _groundRaycaster.set(RAY_ORIGIN, _groundRayUp);
    const hits = _groundRaycaster.intersectObjects(blockObjects, false);
    if (hits.length > 0) return hits[0].point.y;
    return Infinity;
}

export function getGroundHeightAt(x, z, defaultY = GROUND_BASE_HEIGHT) {
    return getGroundHeightBelow(x, MAX_GROUND_CHECK_HEIGHT, z, defaultY);
}

export function snapAnimalToGround(animal) {
    if (!animal || !animal.body || !animal.mesh) return;
    const halfHeight = animal.heightOffset * (voxelSize / 20);
    const groundY = getGroundHeightBelow(
        animal.body.position.x,
        animal.body.position.y + 1,
        animal.body.position.z,
        GROUND_BASE_HEIGHT
    );
    const targetY = groundY + halfHeight;
    animal.body.position.y = targetY;
    animal.body.velocity.set(0, 0, 0);
    animal.body.aabbNeedsUpdate = true;
    animal.mesh.position.copy(animal.body.position);
    animal.mesh.position.y -= halfHeight;
}

function getBlocksAlong(from, direction, distance) {
    return getBlocksNear(from.x, from.z, from.x + direction.x * distance, from.z + direction.z * distance);
}

// ── 전방 장애물 감지 ──
// 발 높이 + 중간 높이 두 개의 레이를 쏴서 블록 히트를 반환
function probeAhead(animalPos, direction, groundY, halfHeight) {
    const PROBE_DIST = voxelSize * 3.5;
    const blockObjects = getBlocksAlong(animalPos, direction, PROBE_DIST);
    if (blockObjects.length === 0) return null;
    // 발 높이 레이 (블록 하단부 감지)
    _aimOrigin.set(animalPos.x, groundY + 2, animalPos.z);
    _aimRay.set(_aimOrigin, direction);
    const hitsLow = _aimRay.intersectObjects(blockObjects, false);
    if (hitsLow.length > 0 && hitsLow[0].distance < PROBE_DIST) return hitsLow[0];
    // 중간 높이 레이 (블록 상단부 감지)
    _aimOrigin.set(animalPos.x, groundY + halfHeight * 1.5 + 1, animalPos.z);
    _aimRay.set(_aimOrigin, direction);
    const hitsMid = _aimRay.intersectObjects(blockObjects, false);
    if (hitsMid.length > 0 && hitsMid[0].distance < PROBE_DIST) return hitsMid[0];
    return null;
}

// ── 벽 스택 최상단 Y 반환 (SNEAK 등반 목표 계산) ──
function getWallTopY(hitPoint, direction) {
    const checkX = hitPoint.x + direction.x * voxelSize * 0.4;
    const checkZ = hitPoint.z + direction.z * voxelSize * 0.4;
    const reach = voxelSize * 0.15; // 중심까지 0.65칸 = 블록 면까지 0.15칸
    const blockObjects = getBlocksNear(checkX - reach, checkZ - reach, checkX + reach, checkZ + reach);
    let topY = hitPoint.y;
    for (const obj of blockObjects) {
        const dx = Math.abs(obj.position.x - checkX);
        const dz = Math.abs(obj.position.z - checkZ);
        if (dx < voxelSize * 0.65 && dz < voxelSize * 0.65) {
            const top = obj.position.y + voxelSize * 0.5;
            if (top > topY) topY = top;
        }
    }
    return topY;
}

// ── 특정 XYZ 근처 블록 반환 (HEAVY 다단 파괴용) ──
function findBlockAtPos(x, y, z) {
    return getBlocks().find(obj =>
        Math.abs(obj.position.x - x) < voxelSize * 0.6 &&
        Math.abs(obj.position.y - y) < voxelSize * 0.6 &&
        Math.abs(obj.position.z - z) < voxelSize * 0.6
    ) || null;
}

// ── 벽 두께 측정 (히트 포인트에서 direction 방향으로 연속 블록 수 카운트) ──
function countThickness(firstHit, direction) {
    let count = 1;
    // 첫 히트 블록을 지나쳐 연속된 블록을 단계적으로 확인
    // 다섯 번째 블록까지 확인해야 4블록 제한을 실제로 판별할 수 있다.
    for (let step = 1; step <= 4; step++) {
        _thicknessCheck.copy(firstHit.point).addScaledVector(direction, voxelSize * step + 0.1);
        const found = getBlocksNear(_thicknessCheck.x, _thicknessCheck.z).some(obj => {
            return Math.abs(obj.position.x - _thicknessCheck.x) <= voxelSize * 0.5 &&
                Math.abs(obj.position.y - _thicknessCheck.y) <= voxelSize * 0.5 &&
                Math.abs(obj.position.z - _thicknessCheck.z) <= voxelSize * 0.5;
        });
        if (found) count++;
        else break;
    }
    return count;
}

// ── 장애물 우회 방향 탐색 (±30°~±150° 순서로 시도) ──
function steerAround(animalPos, desiredDir, groundY, halfHeight) {
    const angles = [
        Math.PI / 6, -Math.PI / 6,
        Math.PI / 3, -Math.PI / 3,
        Math.PI / 2, -Math.PI / 2,
        2 * Math.PI / 3, -2 * Math.PI / 3,
    ];
    for (const angle of angles) {
        const c = Math.cos(angle), s = Math.sin(angle);
        const tryDir = new THREE.Vector3(
            desiredDir.x * c - desiredDir.z * s,
            0,
            desiredDir.x * s + desiredDir.z * c
        ).normalize();
        if (!probeAhead(animalPos, tryDir, groundY, halfHeight)) return tryDir;
    }
    return null;
}

// ── 가장 가까운 먹이 찾기 (도달 가능 높이 필터 포함) ──
function findNearestFood(animal) {
    // Floating friends cannot reach floor snacks; chasing them would keep
    // reversing direction directly above the food. Direct feeding stays in input.js.
    if (foods.length === 0 || !animal.body || animal.magicEffect?.ingredients.includes('balloon')) return null;
    let nearest = null;
    let minDist = Infinity;

    const animalGroundY = getGroundHeightBelow(
        animal.body.position.x, animal.body.position.y + 0.5, animal.body.position.z, GROUND_BASE_HEIGHT
    );

    // 타입별 도달 가능 최대 높이 (지면 기준)
    let maxReach;
    if (animal.animGroup === 'SNEAK') {
        maxReach = voxelSize * 20;    // 벽 타기 가능 — 매우 높이까지
    } else if (animal.animGroup === 'HOP') {
        maxReach = voxelSize * 5;     // 점프 — 약 5블록
    } else {
        maxReach = voxelSize * 2;     // 나머지 — 약 2블록 단차
    }

    for (const food of foods) {
        if (food.eaten || food.consumeTimer > 0 || food.carriedBy) continue;
        if (food.falling) continue; // 낙하 중인 사과는 타겟 불가 (착지 후 재인식)
        const heightAboveGround = food.position.y - animalGroundY;
        // 너무 높아서 도달 불가능한 사과 제외
        if (heightAboveGround > maxReach) continue;

        const dx = food.position.x - animal.body.position.x;
        const dz = food.position.z - animal.body.position.z;
        const dist = Math.sqrt(dx * dx + dz * dz);
        if (dist < minDist) { minDist = dist; nearest = food; }
    }
    return nearest;
}

function canReachFood(animal, food) {
    _aimOrigin.copy(animal.body.position);
    const direction = food.position.clone();
    direction.y += voxelSize * 0.24;
    direction.sub(_aimOrigin);
    const distance = direction.length();
    if (distance < 0.001) return true;
    _aimRay.set(_aimOrigin, direction.normalize());
    const hits = _aimRay.intersectObjects(getBlocksAlong(_aimOrigin, direction, distance), false);
    return hits.length === 0 || hits[0].distance >= distance;
}

// ── 애니메이션 그룹 매핑 ──
const ANIM_TYPE = {};
[
    ['WADDLE',    ['penguin', 'jigglypuff', 'octopus', 'crab', 'panda']],
    ['HOP',       ['rabbit', 'pikachu', 'eevee', 'frog', 'kangaroo', 'baby-dragon']],
    ['SNEAK',     ['snake', 'turtle', 'snail', 'crocodile', 'hedgehog']],
    ['HEAVY',     ['snorlax', 'elephant']],
    ['quadruped', ['dog', 'cat', 'sheep', 'pig', 'giraffe', 'otter']],
    ['CARNIVORE', ['lion']],
    ['special',   ['ditto']],
].forEach(([grp, list]) => list.forEach(name => { ANIM_TYPE[name] = grp; }));

const CLICK_ACTION_MAP = {
    WADDLE:    'waddleSpin',
    HOP:       'aerialSpin',
    SNEAK:     'dash',
    HEAVY:     'groundShake',
    quadruped: 'spin',
    CARNIVORE: 'spin',
    special:   'pulse',
};

const CLICK_ACTION_OVERRIDES = {
    sheep: 'squash', pig: 'squash', snorlax: 'squash', ditto: 'squash', turtle: 'spin'
};
const CLICK_ACTION_INFO = {
    waddleSpin: { name: '뒤뚱뒤뚱 댄스', description: '톡 누르면 몸을 흔들며 한 바퀴 춤춰요.' },
    aerialSpin: { name: '공중 빙글 점프', description: '톡 누르면 폴짝 뛰어올라 공중에서 빙글 돌아요.' },
    dash: { name: '쌩쌩 대시', description: '톡 누르면 바라보는 쪽으로 짧게 달려요.' },
    groundShake: { name: '쿵쿵 발구르기', description: '톡 누르면 발을 굴러 땅을 살짝 흔들어요.' },
    spin: { name: '빙글빙글 팽이', description: '톡 누르면 제자리에서 귀엽게 한 바퀴 돌아요.' },
    squash: { name: '말랑말랑 변신', description: '톡 누르면 납작해졌다가 원래 모습으로 통통 돌아와요.' },
    pulse: { name: '두근두근 부풀기', description: '톡 누르면 몸이 커졌다 작아졌다 해요.' }
};

const ACTION_DURATION = {
    waddleSpin:  1.0,
    aerialSpin:  0.8,
    dash:        0.5,
    groundShake: 0.6,
    spin:        0.75,
    squash:      0.75,
    pulse:       0.75,
};

const SPEED_MULT = {
    HEAVY:     0.35,
    WADDLE:    0.65,
    SNEAK:     1.1,
    HOP:       1.25,
    quadruped: 1.0,
    CARNIVORE: 1.3,
    special:   0.9,
};

const FLEE_RADIUS = voxelSize * 6;
const MAX_CARNIVORES = 4;

export function triggerClickAction(animal) {
    if (!animals.includes(animal) || animal.grabbed) return;
    if (animal.trainRide) {
        state.onToyNotice?.('기차놀이 중이야! 손으로 친구를 내려주면 재주를 부려요 ✋');
        return;
    }
    if (triggerAnimalPower(animal, animals) || animal.clickActionTimer > 0) return;
    const actionType = CLICK_ACTION_OVERRIDES[animal.animalType] || CLICK_ACTION_MAP[animal.animGroup] || 'spin';
    animal.clickActionTimer = ACTION_DURATION[actionType] || 0.75;
    playSound('animal-click-' + animal.animGroup);
    animal.clickActionPhase = 0;
    animal.clickActionType = actionType;
    state.onToyNotice?.(`${animal.displayName || '블록 친구'} · ${animal.abilityName || CLICK_ACTION_INFO[actionType].name}`);
}

export function spawnDog(group = 'all') {
    const replacementCount = Math.max(0, animals.length - MAX_ANIMALS + 1);
    const replacements = animals.filter(animal => !animal.trainRide).slice(0, replacementCount);
    if (replacements.length < replacementCount) {
        state.onToyNotice?.(`동물 상한선이에요! ${MAX_ANIMALS}마리 모두 기차놀이 중이라 새 친구를 부를 수 없어요. 🚂`);
        return null;
    }
    const single = Object.hasOwn(ANIMAL_NAMES, group) ? group : null;
    let pool = single ? [single] : GROUP_ANIMALS[group] || GROUP_ANIMALS.all;
    const carnivoreCount = animals.filter(a => a.isCarnivore).length;
    if (carnivoreCount >= MAX_CARNIVORES) {
        // 육식동물 전용 버튼으로 호출 시 → 상한선 도달이면 생성 자체 중단
        if (group === 'carnivore') return;
        if (single && GROUP_ANIMALS.carnivore.includes(single)) {
            state.onToyNotice?.(`육식동물은 ${MAX_CARNIVORES}마리까지예요. 🧹로 한 마리를 보내고 다시 불러줘!`);
            return null;
        }
        // 랜덤/다른 그룹 → 풀에서 육식동물만 제외하고 계속 진행
        pool = pool.filter(t => !GROUP_ANIMALS.carnivore.includes(t));
        if (pool.length === 0) pool = GROUP_ANIMALS.all.filter(t => !GROUP_ANIMALS.carnivore.includes(t));
    }
    const type = pool[Math.floor(Math.random() * pool.length)];
    // Array order is summon order. Joining passengers are protected too.
    replacements.forEach(removeAnimalImmediately);
    if (replacements.some(animal => animal.livingId)) pushHistory();

    const animalGroup = new THREE.Group();
    const u = voxelSize / 25;
    const heightOffset = ANIMAL_HEIGHTS[type];
    const model = createAnimalMesh(type);
    model.userData.isAnimalPart = true;
    animalGroup.add(model);
    state.scene.add(animalGroup);

    const hw = (24 * u) / 2;
    const hh = heightOffset * (voxelSize / 20); // 메시 오프셋과 동일한 halfHeight로 맞춤
    const hd = (40 * u) / 2;
    const boxShape = new CANNON.Box(new CANNON.Vec3(hw, hh, hd));

    const spawnX = (Math.random() - 0.5) * 1600;
    const spawnZ = (Math.random() - 0.5) * 1600;
    const spawnY = Math.max(400 + Math.random() * 200, getGroundHeightAt(spawnX, spawnZ) + hh + voxelSize * 2);

    const body = new CANNON.Body({
        mass: 10,
        shape: boxShape,
        position: new CANNON.Vec3(spawnX, spawnY, spawnZ),
        material: state.animalMaterial || new CANNON.Material(),
        fixedRotation: true,
        linearDamping: 0.95
    });

    if (state.world) state.world.addBody(body);
    animalGroup.position.copy(body.position);
    animalGroup.position.y -= hh;

    const animGroup = ANIM_TYPE[type] || 'quadruped';
    const baseSpeed = 300 + Math.random() * 300;
    const speed = baseSpeed * (SPEED_MULT[animGroup] || 1.0);
    const clickActionType = CLICK_ACTION_OVERRIDES[type] || CLICK_ACTION_MAP[animGroup] || 'spin';
    const ability = getAnimalPowerInfo(type) || CLICK_ACTION_INFO[clickActionType];

    const animalData = {
        mesh: animalGroup,
        body: body,
        state: 'falling',
        timer: 1.0,
        targetDir: new THREE.Vector3(),
        speed: speed,
        heightOffset: heightOffset,
        grabbed: false,
        animalType: type,
        displayName: ANIMAL_NAMES[type] || type,
        abilityName: ability.name,
        abilityDescription: ability.description,
        animGroup,
        animTime: 0,
        _animYOffset: 0,
        baseScale: animalGroup.scale.clone(),
        clickActionTimer: 0,
        clickActionPhase: 0,
        clickActionType,
        clickBaseRotY: 0,
        // 먹이 AI 추가 필드
        isEating: false,
        eatTimer: 0,
        jumpCooldown: 0,
        // 육식동물 여부
        isCarnivore: (animGroup === 'CARNIVORE' || type === 'crocodile'),
        // SNEAK 벽 타기 필드
        isClimbing: false,
        climbTargetY: 0,
        climbDir: new THREE.Vector3(),
        climbMeshRotX: 0,
    };

    animalGroup.children.forEach(child => { child.userData.animalRef = animalData; });
    animals.push(animalData);
    playSound('animal-spawn');
    return animalData;
}

// Custom block friends use the same AI, picking, snack and cleanup paths as animals.
export function registerCustomAnimal(mesh, { position, size, blocks, animGroup, yaw = 0, livingDescriptor, eyes }) {
    const halfHeight = size.y / 2;
    const body = new CANNON.Body({
        mass: Math.max(10, blocks.length * 3),
        position: new CANNON.Vec3(position.x, position.y + halfHeight, position.z),
        material: state.animalMaterial || new CANNON.Material(),
        fixedRotation: true,
        linearDamping: 0.95
    });
    for (const block of blocks) {
        body.addShape(new CANNON.Box(new CANNON.Vec3(voxelSize / 2, voxelSize / 2, voxelSize / 2)),
            new CANNON.Vec3(block.pos[0], block.pos[1] - halfHeight, block.pos[2]));
    }
    body.quaternion.setFromEuler(0, yaw, 0);
    body.updateMassProperties();
    mesh.position.copy(position);
    mesh.rotation.y = yaw;
    const animal = {
        mesh, body, state: 'falling', timer: 0.5,
        targetDir: new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)),
        speed: 280 * (SPEED_MULT[animGroup] || 1),
        heightOffset: size.y / (voxelSize / 10),
        grabbed: false, animalType: 'living-block', animGroup,
        animTime: 0, _animYOffset: 0, baseScale: mesh.scale.clone(),
        clickActionTimer: 0, clickActionPhase: 0,
        clickActionType: CLICK_ACTION_MAP[animGroup], clickBaseRotY: 0,
        isEating: false, eatTimer: 0, jumpCooldown: 0, isCarnivore: false,
        isClimbing: false, climbTargetY: 0,
        climbDir: new THREE.Vector3(), climbMeshRotX: 0,
        livingId: livingDescriptor.id, livingDescriptor,
        livingEyes: eyes, livingBlinkIn: 1.5 + Math.random() * 2.5,
        livingBlinkTimer: 0, livingSize: size.clone(),
        abilityName: livingDescriptor.abilityName,
        abilityDescription: livingDescriptor.abilityDescription
    };
    mesh.traverse(child => { child.userData.animalRef = animal; });
    state.scene.add(mesh);
    if (state.world) state.world.addBody(body);
    mesh.updateMatrixWorld(true);
    animals.push(animal);
    return animal;
}

// Undo reconciliation removes only its missing custom entity, without a new action.
export function removeAnimalImmediately(animal) {
    const index = animals.indexOf(animal);
    if (index === -1) return;
    animals.splice(index, 1);
    detachAnimalBody(animal);
    disposeAnimalMesh(animal.mesh);
}

// Transfer a playground's animals into the same timed physics lifecycle as
// exploding blocks. Living friends break at their current, animated positions.
export function detachAnimalsForExplosion() {
    const parts = [];
    for (const animal of [...animals]) {
        animal.mesh.updateWorldMatrix(true, true);
        if (animal.livingId) {
            const geometries = new Map(), materials = new Map();
            const fragments = [];
            animal.mesh.traverse(child => {
                if (!child.isMesh || child.name !== 'living-voxel') return;
                if (!geometries.has(child.geometry)) geometries.set(child.geometry, child.geometry.clone());
                const cloneMaterial = material => {
                    if (!materials.has(material)) materials.set(material, material.clone());
                    return materials.get(material);
                };
                const material = Array.isArray(child.material) ? child.material.map(cloneMaterial) : cloneMaterial(child.material);
                const mesh = new THREE.Mesh(geometries.get(child.geometry), material);
                mesh.name = 'exploding-living-voxel';
                child.matrixWorld.decompose(mesh.position, mesh.quaternion, mesh.scale);
                mesh.castShadow = true;
                mesh.receiveShadow = true;
                state.scene.add(mesh);
                fragments.push({ mesh });
            });
            const fragmentResources = {
                geometries: [...geometries.values()], materials: [...materials.values()],
                references: fragments.length
            };
            fragments.forEach(part => { part.fragmentResources = fragmentResources; });
            parts.push(...fragments);
            removeAnimalImmediately(animal);
        } else {
            const mesh = animal.mesh;
            const displayedScale = mesh.scale.clone();
            animals.splice(animals.indexOf(animal), 1);
            detachAnimalBody(animal);
            mesh.scale.copy(displayedScale);
            mesh.traverse(child => { delete child.userData.animalRef; });
            const bounds = new THREE.Box3().setFromObject(mesh);
            const center = bounds.getCenter(new THREE.Vector3());
            const size = bounds.getSize(new THREE.Vector3());
            const wrapper = new THREE.Group();
            wrapper.name = 'exploding-animal';
            wrapper.position.copy(center);
            mesh.position.sub(center);
            wrapper.add(mesh);
            state.scene.add(wrapper);
            parts.push({ mesh: wrapper, physicsSize: size, ownsMeshResources: true });
        }
    }
    return parts;
}

function getAnimalFullHeight(animal) {
    return animal.heightOffset * (voxelSize / 10);
}

function getCurrentStandingGroundY(animal) {
    if (!animal.body) return GROUND_BASE_HEIGHT;
    return getGroundHeightBelow(animal.body.position.x, animal.body.position.y + 0.5, animal.body.position.z, GROUND_BASE_HEIGHT);
}

function pickWanderDirection(animal) {
    const body = animal.body;
    if (!body) return;
    const fullHeight = getAnimalFullHeight(animal);
    const currentGroundY = getCurrentStandingGroundY(animal);
    const maxStep = voxelSize * 1.5;
    const sampleDist = voxelSize * 3;

    for (let i = 0; i < 16; i++) {
        const angle = Math.random() * Math.PI * 2;
        const dirX = Math.sin(angle), dirZ = Math.cos(angle);
        const sampleX = body.position.x + dirX * sampleDist;
        const sampleZ = body.position.z + dirZ * sampleDist;
        const newGroundY = getGroundHeightBelow(sampleX, currentGroundY + fullHeight + 1, sampleZ, GROUND_BASE_HEIGHT);
        if (newGroundY - currentGroundY > maxStep) continue; // 위로는 제한, 아래로는 허용
        const ceilingY = getCeilingHeightAbove(sampleX, newGroundY + 0.1, sampleZ);
        if (ceilingY - newGroundY < fullHeight * 0.95) continue;
        animal.targetDir.set(dirX, 0, dirZ).normalize();
        animal.state = 'walking';
        animal.timer = 2 + Math.random() * 5;
        return;
    }
    const angleFallback = Math.random() * Math.PI * 2;
    animal.targetDir.set(Math.sin(angleFallback), 0, Math.cos(angleFallback)).normalize();
    animal.state = 'walking';
    animal.timer = 1.0 + Math.random() * 2.0;
}

export function updateDogs(dt) {
    beginBlockIndex();
    try { updateAnimals(dt); } finally { endBlockIndex(); }
}

function updateAnimals(dt) {
    const boardLimit = 1000 - voxelSize * 2;

    animals.forEach(animal => {
        animal.animTime += dt;
        if (animal.livingEyes) {
            animal.livingBlinkIn -= dt;
            if (animal.livingBlinkIn <= 0) {
                animal.livingBlinkTimer = 0.18;
                animal.livingBlinkIn = 2.0 + Math.random() * 3.0;
            }
            animal.livingBlinkTimer = Math.max(0, animal.livingBlinkTimer - dt);
            const openness = animal.livingBlinkTimer > 0
                ? Math.max(0.08, Math.abs(animal.livingBlinkTimer / 0.09 - 1)) : 1;
            animal.livingEyes.children.forEach(eye => { eye.scale.y = openness; });
        }
        if (animal.jumpCooldown > 0) animal.jumpCooldown -= dt;

        // ── 잡힌 상태 ──
        if (animal.grabbed) {
            if (animal.body) {
                animal.body.position.copy(animal.mesh.position);
                animal.body.position.y += animal.heightOffset * (voxelSize / 20);
                animal.body.velocity.set(0, 0, 0);
                animal.body.angularVelocity.set(0, 0, 0);
                animal.body.aabbNeedsUpdate = true;
            }
            animal.isClimbing = false;
            animal.climbMeshRotX = 0;
            animal.mesh.rotation.x = 0;
            return;
        }

        // ── 착지 감지 ──
        if (animal.magicEffect?.ingredients.includes('balloon')) {
            // Floating friends follow magic's breeze instead of ground AI.
            animal.state = 'idle'; animal.timer = 0;
            animal.isEating = false; animal.eatTimer = 0;
            animal.isClimbing = false; animal.climbMeshRotX = 0;
        } else if (animal.animalPower?.controlsMotion) {
            // A short toy ride owns movement and feeding until it finishes.
            animal.isClimbing = false;
            animal.climbMeshRotX = 0;
            animal.isEating = false;
            animal.eatTimer = 0;
        } else if (animal.trainRide) {
            // The train owns travel, including joining: friends keep their usual
            // visual animation and snacks without hunting, fleeing or smashing.
            animal.isClimbing = false;
            animal.climbMeshRotX = 0;
            if (animal.isEating) {
                animal.eatTimer -= dt;
                if (animal.eatTimer <= 0) animal.isEating = false;
            }
        } else if (animal.state === 'falling') {
            if (animal.body) {
                const halfHeight = animal.heightOffset * (voxelSize / 20);
                const groundY = getGroundHeightBelow(animal.body.position.x, animal.body.position.y + 0.5, animal.body.position.z, GROUND_BASE_HEIGHT);
                const targetY = groundY + halfHeight;
                // 고속 배속에서도 안정적으로 착지 감지: 하강 중이고 목표 위치에 충분히 가까우면 스냅
                if (animal.body.velocity.y <= 0 && Math.abs(animal.body.position.y - targetY) < halfHeight * 0.6) {
                    animal.body.position.y = targetY;
                    animal.body.velocity.y = 0;
                    animal.state = 'idle';
                    animal.timer = 0.3 + Math.random() * 0.7;
                }
            }
        } else if (animal.clickActionTimer <= 0) {
            const halfHeight = animal.heightOffset * (voxelSize / 20);
            const groundY = getCurrentStandingGroundY(animal);
            const targetFood = findNearestFood(animal);

            // ── 육식동물 도주 방향 계산 ──
            let fleeDir = null;
            if (!state.train && !animal.isCarnivore && animal.body) {
                for (const pred of animals) {
                    if (!pred.isCarnivore || pred.grabbed || pred.trainRide || !pred.body) continue;
                    const fdx = animal.body.position.x - pred.body.position.x;
                    const fdz = animal.body.position.z - pred.body.position.z;
                    const dist2 = fdx * fdx + fdz * fdz;
                    if (dist2 < FLEE_RADIUS * FLEE_RADIUS && dist2 > 1) {
                        const d = Math.sqrt(dist2);
                        fleeDir = new THREE.Vector3(fdx / d, 0, fdz / d);
                        break;
                    }
                }
            }

            // ── SNEAK / sliding 벽 타기 처리 ──
            if ((animal.animGroup === 'SNEAK' || animal.animGroup === 'sliding') && animal.isClimbing && animal.body) {
                const CLIMB_SPEED = Math.max(animal.speed * 3.0, 1800);
                // 등반 중에도 더 높은 블록이 있으면 목표 Y 갱신
                const midY = animal.body.position.y;
                _aimOrigin.set(animal.body.position.x, midY, animal.body.position.z);
                _aimRay.set(_aimOrigin, animal.climbDir);
                const climbCheckHits = _aimRay.intersectObjects(getBlocksAlong(_aimOrigin, animal.climbDir, voxelSize * 3.5), false);
                if (climbCheckHits.length > 0 && climbCheckHits[0].distance < voxelSize * 3.5) {
                    const newTarget = getWallTopY(climbCheckHits[0].point, animal.climbDir) + halfHeight + voxelSize * 0.6;
                    if (newTarget > animal.climbTargetY) animal.climbTargetY = newTarget;
                }

                if (animal.body.position.y >= animal.climbTargetY) {
                    // 꼭대기 도달: 계속 전진
                    animal.isClimbing = false;
                    animal.jumpCooldown = 0.8; // 즉시 재등반 방지
                    animal.body.velocity.x = animal.climbDir.x * animal.speed;
                    animal.body.velocity.z = animal.climbDir.z * animal.speed;
                    animal.body.velocity.y = 0;
                    animal.state = 'walking';
                } else {
                    // 벽 타고 올라가는 중 — 충분한 속도로 중력 극복
                    animal.body.velocity.y = CLIMB_SPEED;
                    animal.body.velocity.x = animal.climbDir.x * CLIMB_SPEED * 0.35;
                    animal.body.velocity.z = animal.climbDir.z * CLIMB_SPEED * 0.35;
                    animal.mesh.rotation.y = Math.atan2(animal.climbDir.x, animal.climbDir.z); // 벽 방향 고정
                    animal.state = 'walking';
                }
            }
            // ── 먹는 중 ──
            else if (animal.isEating) {
                animal.eatTimer -= dt;
                if (animal.body) { animal.body.velocity.x = 0; animal.body.velocity.z = 0; }
                if (animal.eatTimer <= 0) {
                    animal.isEating = false;
                    animal.state = 'idle';
                    animal.timer = 1.0 + Math.random() * 1.0;
                }
            }
            // ── 육식동물 도주 AI ──
            else if (fleeDir && animal.clickActionTimer <= 0) {
                // targetDir 갱신 → 도주 종료 후에도 자연스럽게 같은 방향 유지
                animal.targetDir.copy(fleeDir);
                // 속도 스무딩: 급격한 방향 전환 억제 → 떨림 방지
                const fleeSpeed = animal.speed * 1.8;
                animal.body.velocity.x += (fleeDir.x * fleeSpeed - animal.body.velocity.x) * Math.min(dt * 10, 1);
                animal.body.velocity.z += (fleeDir.z * fleeSpeed - animal.body.velocity.z) * Math.min(dt * 10, 1);
                animal.mesh.rotation.y = Math.atan2(fleeDir.x, fleeDir.z);
                animal.state = 'walking';
                animal.timer = 0.8; // 도주 종료 후 0.8초간 같은 방향으로 계속 이동
            }
            // ── 먹이 추적 AI ──
            else if (targetFood && animal.clickActionTimer <= 0) {
                const dx = targetFood.position.x - animal.body.position.x;
                const dz = targetFood.position.z - animal.body.position.z;
                const dist = Math.sqrt(dx * dx + dz * dz);
                const heightDiff = Math.abs(targetFood.position.y - (animal.body.position.y - halfHeight));

                if (dist < EAT_RADIUS && heightDiff < voxelSize * 1.5 && canReachFood(animal, targetFood)) {
                    // 먹기 시작!
                    if (!targetFood.eaten) {
                        targetFood.eaten = true;
                        targetFood.consumeTimer = 2.0;
                        applySnack(animal, targetFood.ingredients);
                    }
                    const floating = animal.magicEffect?.ingredients.includes('balloon');
                    animal.isEating = !floating;
                    animal.eatTimer = floating ? 0 : 1.2;
                    if (!floating) animal.state = 'idle';
                    playSound('food-eat');
                    if (animal.body && !floating) { animal.body.velocity.x = 0; animal.body.velocity.z = 0; }
                } else {
                    // 먹이 방향으로 이동
                    const desiredDir = new THREE.Vector3(dx, 0, dz).normalize();
                    animal.state = 'walking';

                    // 점프 중(상승)이면 장애물 회피 건너뜀 — 방향만 유지
                    if (animal.body.velocity.y > 80) {
                        animal.body.velocity.x = desiredDir.x * animal.speed;
                        animal.body.velocity.z = desiredDir.z * animal.speed;
                        animal.mesh.rotation.y = Math.atan2(desiredDir.x, desiredDir.z);
                    } else {
                        const wallHit = probeAhead(animal.body.position, desiredDir, groundY, halfHeight);

                        if (wallHit) {
                            const thickness = countThickness(wallHit, desiredDir);
                            const blockTop = getWallTopY(wallHit.point, desiredDir);

                            if (animal.animGroup === 'HOP' &&
                                blockTop <= groundY + voxelSize * 5 &&
                                thickness <= 4 &&
                                animal.jumpCooldown <= 0) {
                                // HOP: 점프로 넘기 (두께 ≤4, 높이 1~4블록)
                                animal.body.velocity.y = 1200;
                                animal.jumpCooldown = 1.5;
                                animal.body.velocity.x = desiredDir.x * animal.speed;
                                animal.body.velocity.z = desiredDir.z * animal.speed;
                                animal.mesh.rotation.y = Math.atan2(desiredDir.x, desiredDir.z);

                            } else if (animal.animGroup === 'HEAVY' &&
                                animal.jumpCooldown <= 0) {
                                // HEAVY: 2단 블록 폭발 파괴 후 관통
                                explodeBlockHeavy(wallHit.object, desiredDir);
                                // 바로 위 블록도 파괴
                                const upper = findBlockAtPos(
                                    wallHit.object.position.x,
                                    wallHit.object.position.y + voxelSize,
                                    wallHit.object.position.z
                                );
                                if (upper) explodeBlockHeavy(upper, desiredDir);
                                state.screenShakeTimer = 0.6;
                                state.screenShakeIntensity = 36;
                                animal.jumpCooldown = 1.0;
                                animal.body.velocity.x = desiredDir.x * animal.speed * 1.2;
                                animal.body.velocity.z = desiredDir.z * animal.speed * 1.2;

                            } else if ((animal.animGroup === 'SNEAK' || animal.animGroup === 'sliding') && !animal.isClimbing && animal.jumpCooldown <= 0) {
                                // SNEAK / sliding: 벽 타기 시작 — 스택 전체 꼭대기까지 목표 설정
                                animal.climbTargetY = getWallTopY(wallHit.point, desiredDir) + halfHeight + voxelSize * 0.6;
                                animal.climbDir.copy(desiredDir);
                                animal.isClimbing = true;

                            } else {
                                // 우회 탐색
                                const steerDir = steerAround(animal.body.position, desiredDir, groundY, halfHeight);
                                if (steerDir) {
                                    animal.body.velocity.x = steerDir.x * animal.speed;
                                    animal.body.velocity.z = steerDir.z * animal.speed;
                                    animal.mesh.rotation.y = Math.atan2(steerDir.x, steerDir.z);
                                } else {
                                    // 완전히 막힘 - 감속
                                    animal.body.velocity.x *= 0.85;
                                    animal.body.velocity.z *= 0.85;
                                }
                            }
                        } else {
                            // 직진
                            animal.body.velocity.x = desiredDir.x * animal.speed;
                            animal.body.velocity.z = desiredDir.z * animal.speed;
                            animal.mesh.rotation.y = Math.atan2(desiredDir.x, desiredDir.z);
                        }
                    }
                }
            }
            // ── 일반 배회 AI ──
            else {
                animal.timer -= dt;
                if (animal.timer <= 0) {
                    if (animal.state === 'idle') {
                        pickWanderDirection(animal);
                    } else {
                        animal.state = 'idle';
                        const restTime = animal.animGroup === 'HEAVY'
                            ? 1.5 + Math.random() * 3.0
                            : 0.5 + Math.random() * 1.5;
                        animal.timer = restTime;
                    }
                }

                // 일반 이동 & 경계 반사
                if (animal.state === 'walking' && animal.body) {
                    const predictX = animal.body.position.x + animal.targetDir.x * animal.speed * 0.5;
                    const predictZ = animal.body.position.z + animal.targetDir.z * animal.speed * 0.5;
                    const fullHeight = getAnimalFullHeight(animal);
                    const nextGroundY = getGroundHeightBelow(predictX, groundY + fullHeight, predictZ, GROUND_BASE_HEIGHT);
                    const maxStep = voxelSize * 1.5;

                    const outsideBoard = Math.abs(predictX) > boardLimit || Math.abs(predictZ) > boardLimit;
                    let blockForward = outsideBoard;
                    if (Math.abs(nextGroundY - groundY) > maxStep) blockForward = true;
                    const nextCeilingY = getCeilingHeightAbove(predictX, nextGroundY + 0.1, predictZ);
                    if (nextCeilingY - nextGroundY < fullHeight * 0.95) blockForward = true;

                    // ── HOP/HEAVY 전방 벽 감지 (배회 모드) ──
                    if (!outsideBoard && animal.body.velocity.y <= 80 && animal.jumpCooldown <= 0) {
                        const wHit = probeAhead(animal.body.position, animal.targetDir, groundY, halfHeight);
                        if (wHit) {
                            const wThick = countThickness(wHit, animal.targetDir);
                            const wTop = getWallTopY(wHit.point, animal.targetDir);
                            if (animal.animGroup === 'HOP' && wTop <= groundY + voxelSize * 5 && wThick <= 4) {
                                // HOP: 점프
                                blockForward = false;
                                animal.body.velocity.y = 1200;
                                animal.jumpCooldown = 1.5;
                                animal.body.velocity.x = animal.targetDir.x * animal.speed;
                                animal.body.velocity.z = animal.targetDir.z * animal.speed;
                            } else if (animal.animGroup === 'HEAVY') {
                                // HEAVY: 2단 블록 폭발 파괴
                                blockForward = false;
                                explodeBlockHeavy(wHit.object, animal.targetDir);
                                const wUpper = findBlockAtPos(
                                    wHit.object.position.x,
                                    wHit.object.position.y + voxelSize,
                                    wHit.object.position.z
                                );
                                if (wUpper) explodeBlockHeavy(wUpper, animal.targetDir);
                                state.screenShakeTimer = 0.6;
                                state.screenShakeIntensity = 36;
                                animal.jumpCooldown = 1.0;
                            } else if ((animal.animGroup === 'SNEAK' || animal.animGroup === 'sliding') && !animal.isClimbing) {
                                // SNEAK / sliding: 벽 타기 시작 — 스택 전체 꼭대기까지 목표 설정
                                blockForward = false;
                                animal.climbTargetY = getWallTopY(wHit.point, animal.targetDir) + halfHeight + voxelSize * 0.6;
                                animal.climbDir.copy(animal.targetDir);
                                animal.isClimbing = true;
                            } else {
                                blockForward = true; // 넘을 수 없으면 방향 전환
                            }
                        }
                    }

                    if (blockForward && !animal.isClimbing) {
                        animal.state = 'idle';
                        animal.timer = 0.2 + Math.random() * 0.3;
                        animal.body.velocity.x = 0;
                        animal.body.velocity.z = 0;
                    } else if (animal.body.velocity.y <= 80 && !animal.isClimbing) {
                        // 점프 중이 아닐 때만 수평 속도 덮어씀
                        animal.body.velocity.x = animal.targetDir.x * animal.speed;
                        animal.body.velocity.z = animal.targetDir.z * animal.speed;
                        animal.mesh.rotation.y = Math.atan2(animal.targetDir.x, animal.targetDir.z);
                    }
                } else if (animal.state === 'idle' && animal.body) {
                    animal.body.velocity.x = 0;
                    animal.body.velocity.z = 0;
                }
            }
        }

        // ── mesh 위치를 body에 동기화 ──
        if (animal.body) {
            if (animal.livingId) {
                animal.body.quaternion.setFromEuler(0, animal.mesh.rotation.y, 0);
                animal.body.aabbNeedsUpdate = true;
                animal.body.updateAABB();
            }
            // 먹이 추적, 도주, 클릭 대시에도 배회와 같은 보드 경계를 적용한다.
            for (const axis of ['x', 'z']) {
                const position = animal.body.position[axis];
                const extent = animal.livingId ? Math.max(
                    position - animal.body.aabb.lowerBound[axis],
                    animal.body.aabb.upperBound[axis] - position
                ) : 0;
                const limit = animal.livingId ? Math.min(boardLimit, Math.max(0, 1000 - extent - 12)) : boardLimit;
                if (Math.abs(position) >= limit) {
                    const edge = Math.sign(position);
                    animal.body.position[axis] = edge * limit;
                    animal.body.aabbNeedsUpdate = true;
                    if (animal.body.velocity[axis] * edge > 0) animal.body.velocity[axis] *= -1;
                    if (animal.targetDir[axis] * edge > 0) animal.targetDir[axis] *= -1;
                }
            }
            animal.mesh.position.copy(animal.body.position);
            animal.mesh.position.y -= (animal.heightOffset * (voxelSize / 20));
        }

        // ── SNEAK 벽 타기 mesh X축 기울기 ──
        if (animal.animGroup === 'SNEAK' && animal.clickActionTimer <= 0) {
            const targetRotX = animal.isClimbing ? -Math.PI / 2 : 0;
            animal.climbMeshRotX += (targetRotX - animal.climbMeshRotX) * Math.min(dt * 12, 1);
            animal.mesh.rotation.x = animal.climbMeshRotX;
        }

        // ── 타입별 루프 애니메이션 ──
        const baseY = animal.mesh.position.y;
        const t = animal.animTime;
        const baseScale = animal.baseScale;
        const isWalking = animal.state === 'walking';
        let yOffset = 0, sideTilt = 0;

        if (animal.isEating) {
            // 귀여운 먹기 애니메이션: 빠른 통통 + 살짝 기울기
            yOffset = Math.abs(Math.sin(t * 12)) * voxelSize * 0.18;
            sideTilt = Math.sin(t * 10) * 0.12;
        } else {
            switch (animal.animGroup) {
                case 'WADDLE':
                    sideTilt = Math.sin(t * 5) * 0.22;
                    yOffset = Math.abs(Math.sin(t * 5)) * 3;
                    break;
                case 'HOP':
                    if (isWalking) { yOffset = Math.abs(Math.sin(t * 8)) * 24; sideTilt = Math.sin(t * 16) * 0.06; }
                    else { yOffset = Math.abs(Math.sin(t * 3)) * 5; }
                    break;
                case 'SNEAK':
                    if (isWalking) { yOffset = Math.abs(Math.sin(t * 7)) * 2.5; sideTilt = Math.sin(t * 7) * 0.05; }
                    else { sideTilt = Math.sin(t * 1.8) * 0.07; }
                    break;
                case 'HEAVY':
                    yOffset = Math.abs(Math.sin(t * 1.8)) * 5;
                    sideTilt = Math.sin(t * 1.2) * 0.04;
                    break;
                case 'quadruped':
                    yOffset = Math.abs(Math.sin(t * 8)) * 4;
                    sideTilt = Math.sin(t * 6) * 0.08;
                    break;
                case 'CARNIVORE':
                    yOffset = Math.abs(Math.sin(t * 7)) * 5;
                    sideTilt = Math.sin(t * 5) * 0.1;
                    break;
                case 'hopping':
                    if (isWalking) yOffset = Math.abs(Math.sin(t * 6)) * 18;
                    break;
                case 'special':
                    yOffset = Math.abs(Math.sin(t * 2)) * 6;
                    animal.mesh.rotation.y += dt * 0.6;
                    break;
            }
        }

        animal.mesh.position.y = baseY + yOffset;
        if (sideTilt !== 0 && animal.clickActionTimer <= 0) {
            animal.mesh.rotation.z = sideTilt;
        }

        // ── 클릭 액션 오버레이 ──
        if (animal.clickActionTimer > 0) {
            animal.clickActionTimer -= dt;
            const duration = ACTION_DURATION[animal.clickActionType] || 0.75;
            const remaining = Math.max(animal.clickActionTimer, 0);
            const progress = 1 - remaining / duration;

            switch (animal.clickActionType) {
                case 'aerialSpin': {
                    if (animal.clickActionPhase === 0) {
                        animal.clickActionPhase = 1;
                        animal.clickBaseRotY = animal.mesh.rotation.y;
                        if (animal.body) animal.body.velocity.y = 420;
                    }
                    animal.mesh.rotation.y = animal.clickBaseRotY + progress * Math.PI * 4;
                    animal.mesh.rotation.z = Math.sin(progress * Math.PI) * 0.4;
                    break;
                }
                case 'waddleSpin': {
                    if (animal.clickActionPhase === 0) {
                        animal.clickActionPhase = 1;
                        animal.clickBaseRotY = animal.mesh.rotation.y;
                    }
                    animal.mesh.rotation.y = animal.clickBaseRotY + progress * Math.PI * 2;
                    animal.mesh.rotation.z = Math.sin(progress * Math.PI * 6) * 0.4;
                    break;
                }
                case 'dash': {
                    if (animal.clickActionPhase === 0) {
                        animal.clickActionPhase = 1;
                        if (animal.body) {
                            animal.body.velocity.x = Math.sin(animal.mesh.rotation.y) * 700;
                            animal.body.velocity.z = Math.cos(animal.mesh.rotation.y) * 700;
                        }
                    }
                    animal.mesh.rotation.x = -Math.sin(progress * Math.PI) * 0.3;
                    break;
                }
                case 'groundShake': {
                    if (animal.clickActionPhase === 0) {
                        animal.clickActionPhase = 1;
                        state.screenShakeTimer = 0.5;
                        state.screenShakeIntensity = 18;
                    }
                    const squash = 1 - Math.sin(progress * Math.PI) * 0.3;
                    animal.mesh.scale.set(baseScale.x / Math.max(squash, 0.01), baseScale.y * squash, baseScale.z / Math.max(squash, 0.01));
                    break;
                }
                case 'spin': {
                    if (animal.clickActionPhase === 0) { animal.clickBaseRotY = animal.mesh.rotation.y; animal.clickActionPhase = 1; }
                    animal.mesh.rotation.y = animal.clickBaseRotY + progress * Math.PI * 2;
                    break;
                }
                case 'scale': {
                    const s = 1 + Math.sin(progress * Math.PI) * 0.4;
                    animal.mesh.scale.set(baseScale.x * s, baseScale.y * s, baseScale.z * s);
                    break;
                }
                case 'jump': {
                    if (animal.clickActionPhase === 0) { animal.clickActionPhase = 1; if (animal.body) animal.body.velocity.y = 350; }
                    break;
                }
                case 'squash': {
                    const squash = 1 + Math.sin(progress * Math.PI) * 0.3;
                    animal.mesh.scale.set(baseScale.x * squash, baseScale.y / squash, baseScale.z * squash);
                    break;
                }
                case 'pulse': {
                    const p = 1 + Math.sin(progress * Math.PI * 2) * 0.25;
                    animal.mesh.scale.set(baseScale.x * p, baseScale.y * p, baseScale.z * p);
                    break;
                }
            }

            if (animal.clickActionTimer <= 0) {
                animal.clickActionTimer = 0;
                animal.clickActionPhase = 0;
                animal.mesh.scale.copy(baseScale);
                if (!(animal.animGroup === 'SNEAK' && animal.isClimbing)) {
                    animal.mesh.rotation.x = 0;
                }
                animal.mesh.rotation.z = 0;
            }
        } else {
            animal.mesh.scale.copy(baseScale);
        }
        if (animal.livingId && animal.body) {
            animal.body.quaternion.setFromEuler(0, animal.mesh.rotation.y, 0);
            animal.body.aabbNeedsUpdate = true;
        }
    });
    updateAnimalPowers(animals, dt);
}
