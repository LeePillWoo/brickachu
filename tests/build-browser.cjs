const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
fs.mkdirSync(path.join(root, '.tmp/qa'), { recursive: true });
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
const server = http.createServer((req, res) => {
    const name = path.resolve(root, '.' + new URL(req.url, 'http://localhost').pathname.replace(/\/$/, '/index.html'));
    if (!name.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    fs.readFile(name, (error, data) => {
        res.writeHead(error ? 404 : 200, { 'Content-Type': mime[path.extname(name)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(error ? 'Not found' : data);
    });
});
const cache = new Map();
let passed = 0;
function check(name, condition, details) { assert.ok(condition, `${name}: ${JSON.stringify(details)}`); passed++; console.log('PASS', name); }

async function open(context, url) {
    const page = await context.newPage();
    page.setDefaultTimeout(45000);
    page.errors = [];
    page.on('pageerror', error => page.errors.push(error.message));
    await page.route('**/www.googletagmanager.com/**', route => route.fulfill({ body: '', contentType: 'text/javascript' }));
    await page.route('https://unpkg.com/**', async route => {
        const target = route.request().url();
        if (!cache.has(target)) cache.set(target, fetch(target).then(async response => Buffer.from(await response.arrayBuffer())));
        await route.fulfill({ body: await cache.get(target), contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' } });
    });
    await page.goto(url);
    await ready(page);
    return page;
}
async function ready(page) {
    await page.waitForFunction(() => Boolean(document.querySelector('#preview-container canvas')));
    await page.evaluate(async () => {
        const load = file => import(new URL('js/' + file, document.baseURI).href);
        window.qa = { ...await load('state.js'), ...await load('scene.js'), ...await load('entities.js'), THREE: await import('three') };
        qa.blocks = () => qa.objects.length - 1;
    });
}

(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = process.argv.find(arg => arg.startsWith('--url='))?.slice(6) || `http://127.0.0.1:${server.address().port}/`;
    const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE || undefined, args: ['--enable-webgl', '--use-angle=swiftshader'] });
    try {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
        const page = await open(context, url);
        check('Undo and redo start disabled', await page.locator('#btn-undo').isDisabled() && await page.locator('#btn-redo').isDisabled());
        const point = await page.evaluate(() => {
            const p = new qa.THREE.Vector3(200, 0, 200).project(qa.state.camera);
            return { x: (p.x + 1) * innerWidth / 2, y: (1 - p.y) * innerHeight / 2 };
        });
        await page.mouse.click(point.x, point.y);
        check('A click places one block', await page.evaluate(() => qa.blocks()) === 1);
        await page.waitForFunction(() => document.getElementById('build-size').textContent === '1개 · 1×1×1칸');
        await page.locator('#btn-undo').click();
        check('Undo button removes it', await page.evaluate(() => qa.blocks()) === 0);
        await page.locator('#btn-redo').click();
        check('Redo button brings it back', await page.evaluate(() => qa.blocks()) === 1);

        const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#btn-save').click()]);
        const file = path.join(root, '.tmp/qa/saved-build.json');
        await download.saveAs(file);
        check('Save downloads a NanoBlock file', /^NanoBlock_\d{8}_\d{4}\.json$/.test(download.suggestedFilename()), download.suggestedFilename());
        await page.locator('#btn-undo').click();
        await page.locator('#load-file').setInputFiles(file);
        await page.waitForFunction(() => qa.blocks() === 1);
        check('Open restores the saved build', true);
        const broken = path.join(root, '.tmp/qa/broken.json');
        fs.writeFileSync(broken, '{"hello":1}');
        await page.locator('#load-file').setInputFiles(broken);
        await page.waitForFunction(() => document.getElementById('toy-notice').textContent.includes('저장 파일이 아니에요'));
        check('A wrong file is explained and changes nothing', await page.evaluate(() => qa.blocks()) === 1);

        await page.waitForFunction(() => JSON.parse(localStorage.getItem('brickachu.autosave.v1') ?? '{}').blocks?.length === 1);
        await page.reload();
        await ready(page);
        check('Reload continues the last build', await page.evaluate(() => qa.blocks()) === 1);

        await page.locator('#btn-animal-category').click();
        await page.locator('.atm-item[data-group="forest"]').click();
        await page.locator('#animal-type-menu').waitFor({ state: 'hidden' });
        await page.locator('#btn-animal-category').click();
        await page.locator('.atm-chip[data-species="panda"]').click();
        for (let i = 0; i < 3; i++) await page.locator('#add-dog-btn').click();
        check('Choosing one species summons only that species', await page.evaluate(() => qa.animals.length === 3 && qa.animals.every(a => a.animalType === 'panda')));
        check('Desktop has no runtime exceptions', page.errors.length === 0, page.errors);
        await page.screenshot({ path: path.join(root, '.tmp/qa/build-desktop.png') });
        await context.close();

        const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
        const mobile = await open(phone, url);
        await mobile.touchscreen.tap(195, 500);
        check('Mobile tap places one block', await mobile.evaluate(() => qa.blocks()) === 1);
        await mobile.locator('#btn-undo').tap();
        check('Mobile can undo without a keyboard', await mobile.evaluate(() => qa.blocks()) === 0);
        await mobile.locator('#mobile-help').tap();
        check('Mobile can open help', await mobile.locator('#instructions').isVisible());
        await mobile.locator('#btn-close-help').tap();
        for (const [width, height] of [[390, 844], [360, 640], [320, 568], [667, 375], [820, 1180]]) {
            await mobile.setViewportSize({ width, height });
            const layout = await mobile.evaluate(() => {
                const box = id => document.getElementById(id).getBoundingClientRect();
                const ids = ['btn-undo', 'btn-build-more', 'mobile-help', 'mobile-palette-toggle'];
                const panel = box('preview-panel'), toolbar = box('edit-mode-panel');
                const hits = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
                return {
                    panelHeight: panel.height,
                    outside: ids.filter(id => { const r = box(id); return r.width < 43.5 || r.height < 43.5 || r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight; }),
                    clipped: ids.filter(id => { const el = document.getElementById(id); return el.scrollWidth > el.clientWidth + 1; }),
                    overlap: [hits(panel, toolbar), hits(box('mobile-help'), toolbar), hits(box('mobile-help'), panel), hits(box('mobile-help'), box('mobile-palette-toggle'))]
                };
            });
            check(`Panel stays short at ${width}x${height}`, layout.panelHeight <= 200, layout.panelHeight);
            await mobile.locator('#btn-build-more').tap();
            const opened = await mobile.evaluate(() => {
                const more = document.getElementById('build-more').getBoundingClientRect(), toolbar = document.getElementById('edit-mode-panel').getBoundingClientRect();
                const targets = [...document.querySelectorAll('#build-more button')];
                const boxes = targets.map(el => el.getBoundingClientRect());
                return {
                    count: targets.length,
                    small: targets.filter((el, i) => boxes[i].width < 43.5 || boxes[i].height < 43.5).map(el => el.textContent),
                    blocked: targets.filter((el, i) => document.elementFromPoint(boxes[i].left + boxes[i].width / 2, boxes[i].top + boxes[i].height / 2) !== el).map(el => el.textContent),
                    overlap: boxes.some((a, i) => boxes.some((b, j) => i < j && a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5)),
                    inside: more.left >= 0 && more.right <= toolbar.left && more.bottom <= innerHeight
                };
            });
            check(`Folded buttons are easy to press at ${width}x${height}`, opened.count === 13 && !opened.small.length && !opened.blocked.length && !opened.overlap && opened.inside, opened);
            await mobile.locator('#btn-build-more').tap();
            check(`Buttons fit ${width}x${height}`, !layout.outside.length && !layout.clipped.length && !layout.overlap.includes(true), layout);
        }
        await mobile.setViewportSize({ width: 390, height: 844 });
        await mobile.locator('#btn-build-more').tap();
        await mobile.locator('[data-dir="top"]').tap();
        check('A view button works by touch', await mobile.locator('[data-dir="top"]').evaluate(el => el.classList.contains('active')));
        await mobile.screenshot({ path: path.join(root, '.tmp/qa/build-mobile-more.png') });
        await mobile.locator('#mobile-palette-toggle').tap();
        check('Touching elsewhere folds the panel again', !await mobile.locator('#build-more').isVisible());
        await mobile.locator('.color-btn[data-slot="preset-8"]').tap();
        await mobile.locator('#btn-edit-color').tap();
        const popup = await mobile.locator('#palette-popup').boundingBox();
        check('Phones can open the color editor without a right click', popup.x >= 0 && popup.y >= 0 && popup.x + popup.width <= 390 && popup.y + popup.height <= 844, popup);
        await mobile.screenshot({ path: path.join(root, '.tmp/qa/build-mobile-color.png') });
        await mobile.locator('#pop-color').fill('#12ab34');
        check('The chosen slot changes color and nothing else', await mobile.evaluate(async () => {
            const { materials, state } = await import(new URL('js/state.js', document.baseURI).href);
            return materials['preset-8'].color.getHexString() === '12ab34' && materials['preset-9'].color.getHexString() === 'e91e63' && state.currentSlot === 'preset-8' && qa.blocks() === 0;
        }));
        await mobile.locator('#mobile-palette-toggle').tap();
        await mobile.locator('#btn-undo').tap();
        check('A color change can be undone', await mobile.evaluate(async () => (await import(new URL('js/state.js', document.baseURI).href)).materials['preset-8'].color.getHexString() === 'f44336'));
        await mobile.screenshot({ path: path.join(root, '.tmp/qa/build-mobile.png') });
        check('Mobile has no runtime exceptions', mobile.errors.length === 0, mobile.errors);
        console.log('RESULT', passed, 'checks passed');
    } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
