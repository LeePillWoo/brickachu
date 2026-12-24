import * as CANNON from 'cannon-es';

const { STATIC } = CANNON.Body;

// 기본 NaiveBroadphase는 움직이지 않는 블록끼리도 매번 짝을 지어 블록 수의 제곱으로 느려진다.
// 같은 순서로 같은 짝을 만들되, 정적인 물체끼리는 처음부터 건너뛴다.
export class StaticSkippingBroadphase extends CANNON.NaiveBroadphase {
    collisionPairs(world, pairs1, pairs2) {
        const { bodies } = world;
        const moving = [];
        for (let i = 0; i < bodies.length; i++) {
            const body = bodies[i];
            const isStatic = (body.type & STATIC) !== 0;
            const others = isStatic ? moving : bodies;
            const count = isStatic ? moving.length : i;
            for (let j = 0; j < count; j++) {
                if (this.needBroadphaseCollision(body, others[j])) this.intersectionTest(body, others[j], pairs1, pairs2);
            }
            if (!isStatic) moving.push(body);
        }
    }
}
