const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'oldBuildingsGraphic.user.js'), 'utf8');
const configPath = process.env.SC_SKIN_TEST_CONFIG || path.join(root, 'oldBuildingsGraphicConfig.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const CDN = 'https://scimg.22-7.top/images/';
const STATIC = 'https://www.simcompanies.com/static/';
const haunted = 'images/buildings/other/hq_haunted.png';
const construction = 'images/buildings/other/hq_construction.png';
const cyberpunk = 'images/buildings/other/hq_cyberpunk_tier01.png';
const endpoint = '/api/v3/companies/auth-data/';

function objectSource(name) {
    const start = source.indexOf(`    const ${name} = {`);
    const end = source.indexOf('\n    };', start);
    assert(start >= 0 && end > start, `找不到 ${name}`);
    return source.slice(start, end + '\n    };'.length);
}

function harness() {
    const timers = new Map();
    let serial = 0;
    const storage = new Map();
    const state = { reloads: 0, fetchCalls: [], requests: [], raw: {} };
    class Element {
        constructor(tagName = 'DIV') { this.tagName = tagName; this.attributes = {}; }
        setAttribute(name, value) { this.attributes[name] = String(value); }
        closest() { return null; }
    }
    class Image extends Element {
        constructor() { super('IMG'); }
        get src() { return this.attributes.src || ''; }
        set src(value) { this.attributes.src = value; }
    }
    class CSSStyleDeclaration { setProperty(name, value) { this[name] = value; } }
    class CSSStyleSheet { insertRule() { return 0; } }
    class XHR {
        open(method, url) { this.method = method; this.url = url; }
        send(body) { this.body = body; state.requests.push(this); }
        get responseText() { return JSON.stringify(state.raw); }
        get response() { return this.responseType === 'json' ? state.raw : JSON.stringify(state.raw); }
    }
    const win = {
        Element, HTMLImageElement: Image, CSSStyleDeclaration, CSSStyleSheet,
        XMLHttpRequest: XHR,
        fetch: async (...args) => {
            state.fetchCalls.push(args);
            return new Response(JSON.stringify(state.raw), { headers: { 'content-type': 'application/json', 'x-fixture': 'yes' } });
        }
    };
    const ctx = vm.createContext({
        UI_MANIFEST: structuredClone(config.uiManifest), PATH_MAP: config.pathMap,
        HQ_CONFIG: {}, CONSTANTS: { CDN_BASE: CDN, STATIC_ROOT: STATIC, STORAGE_KEY: 'SC_SKIN_SETTINGS' },
        URL, Headers, Response, Request, window: win, unsafeWindow: win,
        localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
        location: { reload: () => state.reloads++ },
        setTimeout: fn => { timers.set(++serial, fn); return serial; },
        clearTimeout: id => timers.delete(id),
        console: { log() {}, warn() {}, error() {} },
        Scheduler: { scanAll() {} }, StyleManager: { updateTheme() {} }
    });
    const objects = {};
    for (const name of ['HQManager', 'Settings', 'UrlReplacer', 'HQNetworkHook', 'SCobgUIManager', 'TileEdgeManager']) {
        objects[name] = vm.runInContext(`${objectSource(name)}\n${name}`, ctx);
    }
    objects.Settings.data = {};
    objects.Settings.refreshKeys();
    objects.SCobgUIManager.renderContent = () => {};
    objects.SCobgUIManager.renderTree = () => {};
    return {
        ...objects, state, win, storage, manifest: ctx.UI_MANIFEST,
        set(from, to) { objects.Settings.data[path.posix.basename(from)] = { enabled: true, target: to.startsWith('images/') ? CDN + to.slice(7) : to }; },
        flush() { const callbacks = [...timers.values()]; timers.clear(); callbacks.forEach(fn => fn()); }
    };
}

const environment = config.uiManifest['背景和环境']['季节性'];
const environmentRows = { ...environment['道路'], ...environment['地块'] };
const withHash = url => url.replace('.png', '.a1b2c3d4.png?cache=1#preview');

const resources = manifest => Object.assign({}, ...Object.values(manifest['资源']).flatMap(group => Object.values(group)));

test('新旧图标和历史预设共用原资源键，改名、哈希、查询串及自定义目标均可双向切换', () => {
    const h = harness();
    const renamed = {
        'coffee-ground': 'coffee-powder', meatballs: 'meat-balls', samosas: 'samosa',
        pizza: 'frozen-pizza', 'gravy-boat': 'sauce', 'steel-beams': 'beams', 'carbon-fiber': 'carbon-fibers'
    };
    let paired = 0;
    const rows = resources(h.manifest);
    for (const [key, row] of Object.entries(rows)) {
        const original = config.pathMap[key];
        const old = row.presets.find(p => p.url === CDN + original.slice('images/'.length));
        const current = row.presets.find(p => p.url.startsWith(CDN + 'resource/'));
        if (!current) continue;
        paired++;
        assert.ok(old?.legacy && !current.legacy, key);
        const renamedBase = renamed[key.slice(0, -4)];
        assert.equal(path.posix.basename(current.url), renamedBase ? renamedBase + '.png' : key);
        if (renamedBase) assert.ok(!rows[renamedBase + '.png']);
        const inputs = row.presets.flatMap(p => {
            const asset = p.url.replace(CDN, 'images/');
            return [asset, '/static/' + asset, withHash(STATIC + asset)];
        });
        for (const target of [old.url, current.url, 'https://example.test/custom/' + key]) {
            h.set(key, target);
            for (const input of inputs) {
                assert.equal(h.Settings.getReplacementUrl(input), target, input);
                assert.equal(h.UrlReplacer.mapCss('url(' + input + ')'), 'url("' + target + '")');
            }
        }
        h.Settings.data[key].enabled = false;
        for (const input of inputs) assert.equal(h.Settings.getReplacementUrl(input), null, input);
    }
    assert.ok(paired >= 98);
    assert.ok(Object.keys(renamed).every(name => rows[name + '.png'].presets.some(p => p.url.endsWith('/' + renamed[name] + '.png'))));
});

test('资源不按子串猜测，未设置、关闭、同名异目录和建筑均不串图', () => {
    const h = harness();
    for (const key of ['sugar.png', 'steel.png', 'pizza.png', 'water.png', 'power.png']) h.set(key, CDN + 'custom/' + key);
    h.Settings.data['sugarcane.png'] = { enabled: false, target: 'disabled' };
    for (const input of [
        'images/resources/sugarcane.png', 'images/resource/agriculture/sugarcane.png',
        'images/resources/steel-beams.png', 'images/resource/food/another-pizza.png',
        'images/resource/future/frozen-pizza.png', 'images/resource/unknown/pizza.png',
        'images/resource/food/sauce.png?next=/images/resources/pizza.png',
        'images/buildings/production/water_reservoir_tier01-active.png',
        'images/buildings/production/power_plant_tier01.png', 'images/other/water.png'
    ]) assert.equal(h.Settings.getReplacementUrl(STATIC + input), null, input);
});

test('缓存更新增删预设时重建别名，不重写持久化的自定义目标或预览图', () => {
    const h = harness();
    const presets = resources(h.manifest)['coffee-ground.png'].presets;
    const added = CDN + 'resource/food/future-coffee.png';
    const target = 'https://example.test/a.png';
    h.set('coffee-ground.png', target);
    h.Settings.save();
    const before = h.storage.get('SC_SKIN_SETTINGS');
    assert.equal(h.Settings.getReplacementUrl(added), null);
    presets.push({ name: '新路径', url: added });
    h.Settings.init();
    assert.equal(h.Settings.getReplacementUrl(withHash(added)), target);
    assert.equal(h.UrlReplacer.mapUrl(added, { closest: s => s.includes('.scobg-menu') }), added);
    presets.pop();
    h.Settings.refreshKeys();
    assert.equal(h.Settings.getReplacementUrl(added), null);
    assert.equal(h.storage.get('SC_SKIN_SETTINGS'), before);
});

test('用新版文件名能找到原资源行，仍遵循面板状态筛选', () => {
    const h = harness();
    const ui = h.SCobgUIManager;
    const rows = h.manifest['资源']['食品加工业']['咖啡粉'];
    ui.searchQuery = 'COFFEE-POWDER.PNG';
    const filtered = () => Object.keys(ui.filterItems(rows, '资源', '食品加工业', '咖啡粉'));
    assert.deepEqual(filtered(), ['coffee-ground.png']);
    ui.filterMode = 'enabled';
    assert.deepEqual(filtered(), []);
    h.set('coffee-ground.png', CDN + 'resources/coffee-ground.png');
    assert.deepEqual(filtered(), ['coffee-ground.png']);
});

test('资源 img 在游戏切换图标后能随时改选、关闭、恢复最新原图，目标不二次替换', () => {
    const h = harness();
    h.UrlReplacer.install();
    const img = new h.win.HTMLImageElement();
    const key = 'pizza.png';
    const game = withHash(STATIC + 'images/resource/food/frozen-pizza.png');
    const old = CDN + 'resources/pizza.png';
    const custom = CDN + 'resources/water.png';
    h.set(key, old);
    h.set('water.png', 'https://example.test/unrelated.png');
    img.src = STATIC + 'images/resources/pizza.png';
    img.setAttribute('src', game);
    assert.equal(img.src, old);
    h.set(key, custom);
    h.UrlReplacer.applyToElement(img);
    assert.equal(img.src, custom);
    h.Settings.data[key].enabled = false;
    h.UrlReplacer.applyToElement(img);
    assert.equal(img.src, game);
    assert.equal(h.UrlReplacer.imageStates.has(img), false);
});

test('普通建筑的活动图、普通占位图和视频按目录和等级配对，视频 URL 不改写', () => {
    const h = harness();
    const target = CDN + 'landscape/beverage-factory-lvl1.png';
    for (const [directory, base] of [
        ['production', 'beverage_factory_tier01'], ['production', 'power_plant_tier01'],
        ['production', 'farm_tier01'], ['sales', 'grocery_store_idle_tier01'], ['seasonal', 'xmas_market_tier01']
    ]) {
        const key = base + '.png';
        const prefix = STATIC + 'images/buildings/' + directory + '/' + base;
        h.set(key, target);
        for (const suffix of ['.png', '-active.png']) {
            const url = withHash(prefix + suffix);
            assert.equal(h.Settings.getReplacementUrl(url), target);
            assert.equal(h.UrlReplacer.mapCss('url(' + url + ')'), 'url("' + target + '")');
        }
        for (const ext of ['webm', 'mov']) {
            const active = prefix + '-active.c01de2.' + ext + '?cache=1#preview';
            assert.equal(h.Settings.buildingKey(active, true), key);
            assert.equal(h.Settings.getReplacementUrl(active), null);
            assert.equal(h.Settings.buildingKey(prefix + '.' + ext, true), null);
        }
        assert.equal(h.Settings.buildingKey(prefix.replace('/' + directory + '/', '/other/') + '-active.webm', true), null);
        assert.equal(h.Settings.getReplacementUrl(prefix.replace('tier01', 'tier02') + '-active.png'), null);
        h.Settings.data[key].enabled = false;
        assert.equal(h.Settings.getReplacementUrl(prefix + '-active.png'), null);
    }
});

test('仅静止相邻且匹配的普通建筑视频，换层、还原、施工和总部不受影响', () => {
    const h = harness();
    const key = 'power_plant_tier01.png';
    const src = STATIC + config.pathMap[key];
    const target = CDN + 'landscape/powerplant-lvl1.png';
    const img = new h.win.HTMLImageElement();
    const attrs = new Set();
    img.getAttribute = name => img.attributes[name];
    img.hasAttribute = name => attrs.has(name);
    img.toggleAttribute = (name, on) => on ? attrs.add(name) : attrs.delete(name);
    const video = {
        tagName: 'VIDEO', paused: false,
        getAttribute: name => name === 'src' ? video.src : null,
        pause() { this.paused = true; }
    };
    img.nextElementSibling = video;
    h.UrlReplacer.install();
    h.set(key, target);
    img.src = withHash(src);
    assert.equal(img.src, target);
    for (const other of ['other/hq_construction.webm', 'other/construction_overlay_01_front.webm',
        'production/power_plant_tier02-active.webm', 'production/farm_tier01-active.mov']) {
        video.src = STATIC + 'images/buildings/' + other;
        h.UrlReplacer.syncBuildingLayer(img);
        assert.equal(video.paused, false);
        assert.equal(attrs.size, 0);
    }
    video.src = src.replace('.png', '-active.abbcde.mov');
    h.UrlReplacer.syncBuildingLayer(img);
    assert.equal(video.paused, true);
    assert.ok(attrs.has('data-sc-skin-static'));
    img.nextElementSibling = null;
    h.UrlReplacer.syncBuildingLayer(img);
    assert.equal(attrs.size, 0);
    img.nextElementSibling = video;
    h.UrlReplacer.syncBuildingLayer(img);
    assert.ok(attrs.has('data-sc-skin-static'));
    delete h.Settings.data[key];
    h.UrlReplacer.applyToElement(img);
    h.UrlReplacer.syncBuildingLayer(img);
    assert.equal(img.src, withHash(src));
    assert.equal(attrs.size, 0);
});

test('所有道路/地砖预设在游戏普通、季节及皮肤图片之间切换，保持方向和形状', () => {
    const h = harness();
    const styles = ['普通', '圣诞节', '春季', '夏季', '万圣节', '万圣节旧版', '哥特式'];
    for (const style of styles) {
        for (const [key, item] of Object.entries(environmentRows)) {
            const target = item.presets.find(p => p.name === style);
            assert.ok(target, `${key} 缺少 ${style}`);
            h.set(key, target.url);
        }
        for (const [key, item] of Object.entries(environmentRows)) {
            const target = item.presets.find(p => p.name === style).url;
            const incoming = [STATIC + config.pathMap[key], ...item.presets.map(p => p.url.replace(CDN, STATIC + 'images/'))];
            for (const url of incoming) {
                assert.equal(h.Settings.getReplacementUrl(url), target, `${style}: ${url}`);
                assert.equal(h.Settings.getReplacementUrl(withHash(url)), target, `${style}: ${url}（哈希）`);
            }
        }
    }
});

test('未登记的未来季节/皮肤沿用对应道路和地砖设置，不依赖预设反查', () => {
    const h = harness();
    h.Settings._presetMap.clear();
    const cases = [
        ['roads/seasonal/road-left-future-event-00', 'road-left-00.png'],
        ['roads/skins/road-new_style-01', 'road-01.png'],
        ['roads/seasonal/intersection-future2027', 'intersection.png'],
        ['tiles/seasonal/concrete-future-event-1001', 'concrete-1001.png'],
        ['tiles/skins/concrete-new_style-0110', 'concrete-0110.png']
    ];
    for (const [name, key] of cases) {
        const target = `https://example.test/${key}`;
        h.set(key, target);
        for (const prefix of [STATIC + 'images/buildings/', '/static/images/buildings/', 'images/buildings/']) {
            assert.equal(h.Settings.getReplacementUrl(withHash(prefix + name + '.png')), target);
        }
    }
});

test('关闭的形状、未知形状和其他目录的同名图片不借用环境设置', () => {
    const h = harness();
    for (const key of Object.keys(environmentRows)) h.set(key, `https://example.test/${key}`);
    h.Settings.data['road-left-00.png'].enabled = false;
    for (const asset of [
        'roads/seasonal/road-left-halloween-00.png',
        'roads/seasonal/road-halloween-11.png',
        'tiles/seasonal/concrete-future-1010.png',
        'tiles/seasonal/concrete-summer-00000.png',
        'roads/skins/hq_road_gothic_overlay.png',
        'other/road-00.png',
        'other/intersection-halloween.png',
        'other/concrete-summer-0000.png',
        'roads/concrete-summer-0000.png',
        'tiles/road-halloween-01.png',
        'roads/seasonal/road-left-halloween-00.webm',
        'other/example.png?next=/images/buildings/roads/road-01.png'
    ]) assert.equal(h.Settings.getReplacementUrl(STATIC + 'images/buildings/' + asset), null, asset);
    delete h.Settings.data['concrete-0000.png'];
    assert.equal(h.Settings.getReplacementUrl(STATIC + 'images/buildings/tiles/seasonal/concrete-halloween-0000.png'), null);
});

test('游戏自动换季、用户改选及恢复默认时，IMG 与 CSS 跟随当前原图', () => {
    const h = harness();
    h.UrlReplacer.install();
    const image = new h.win.HTMLImageElement();
    const element = { style: new h.win.CSSStyleDeclaration() };
    const key = 'concrete-0000.png';
    const ordinary = environmentRows[key].presets.find(p => p.name === '普通').url;
    const legacy = environmentRows[key].presets.find(p => p.name === '万圣节旧版').url;
    h.set(key, ordinary);
    for (const season of ['summer', 'halloween', 'xmas', 'future-event']) {
        const original = withHash(STATIC + `images/buildings/tiles/seasonal/concrete-${season}-0000.png`);
        image.src = original;
        element.style.backgroundImage = `url("${original}")`;
        h.UrlReplacer.applyToElementStyle(element);
        assert.equal(image.src, h.Settings.data[key].target);
        assert.equal(element.style.backgroundImage, `url("${h.Settings.data[key].target}")`);
    }
    const lastOriginal = h.UrlReplacer.imageStates.get(image).original;
    h.set(key, legacy);
    h.UrlReplacer.applyToElement(image);
    h.UrlReplacer.applyToElementStyle(element);
    assert.equal(image.src, legacy);
    assert.equal(element.style.backgroundImage, `url("${legacy}")`);
    h.Settings.data[key].enabled = false;
    h.UrlReplacer.applyToElement(image);
    h.UrlReplacer.applyToElementStyle(element);
    assert.equal(image.src, lastOriginal);
    assert.equal(element.style.backgroundImage, `url("${lastOriginal}")`);
});

test('万圣节集市只保留新等级主条目，三个旧等级作为预设且仍可查路径', () => {
    const market = config.uiManifest['建筑外观']['季节性设施']['万圣节集市'];
    assert.deepEqual(Object.keys(market), [1, 2, 3].map(level => `halloween_market_tier0${level}.png`));
    for (const [index, item] of Object.values(market).entries()) {
        assert.equal(item.name, `新${index + 1}级万圣节集市`);
        for (const level of [1, 2, 3]) {
            const filename = `autumn-market-lvl${level}.png`;
            assert.ok(config.pathMap[filename]);
            assert.ok(item.presets.some(p => p.url.endsWith('/' + filename)));
        }
    }
});

test('总部主题改变 API 路径，保留输入对象及其他字段', () => {
    const h = harness(); h.set(haunted, construction);
    const raw = { authCompany: { hqImage: haunted, level: 10, companyId: 123, tileSkin: 1 }, money: 999 };
    const result = h.HQNetworkHook.rewriteValue(raw, endpoint);
    assert.equal(result.changed, true);
    assert.equal(result.value.authCompany.hqImage, construction);
    assert.equal(raw.authCompany.hqImage, haunted);
    assert.equal(result.value.authCompany.tileSkin, 1);
    assert.equal(result.value.money, 999);
});

test('A→B、B→C 不在图片或 CSS 层连锁替换', () => {
    const h = harness(); h.set(haunted, cyberpunk); h.set(cyberpunk, construction);
    assert.equal(h.HQNetworkHook.rewriteValue({ hqImage: haunted }).value.hqImage, cyberpunk);
    const image = STATIC + cyberpunk.replace('.png', '.abc123.png');
    assert.equal(h.UrlReplacer.mapUrl(image), image);
    assert.equal(h.UrlReplacer.mapCss(`url("${image}")`), `url("${image}")`);
    assert.equal(h.HQManager.getImageFallback(image), null);
});

test('A↔B 双向互换后，图片和配套图层不会又被换回去', () => {
    const h = harness(); h.set(haunted, cyberpunk); h.set(cyberpunk, haunted);
    for (const [from, to] of [[haunted, cyberpunk], [cyberpunk, haunted]]) {
        assert.equal(h.HQNetworkHook.rewriteValue({ hqImage: from }).value.hqImage, to);
        for (const filename of [to, to.replace('.png', '_animation.png'), to.replace('.png', '_car.png')]) {
            const url = STATIC + filename;
            assert.equal(h.UrlReplacer.mapUrl(url), url);
        }
    }
});

test('MOV/WebM 不匹配同名 PNG，保留游戏选择的视频', () => {
    const h = harness(); h.set(haunted, construction);
    for (const ext of ['mov', 'webm', 'WEBM']) {
        const url = STATIC + haunted.replace('.png', `.abc123.${ext}?v=1`);
        assert.equal(h.Settings.getReplacementUrl(url), null);
        assert.equal(h.UrlReplacer.mapUrl(url), url);
    }
});

test('真实 src 拦截实现仅处理 IMG，VIDEO/SOURCE/AUDIO 原样通过', () => {
    const h = harness(); h.set(haunted, 'https://example.test/custom.png');
    h.UrlReplacer.install(); h.UrlReplacer.install();
    const url = STATIC + haunted;
    for (const tag of ['VIDEO', 'SOURCE', 'AUDIO', 'SCRIPT']) {
        const node = new h.win.Element(tag); node.setAttribute('src', url);
        assert.equal(node.attributes.src, url);
    }
    const image = new h.win.HTMLImageElement(); image.src = url;
    assert.equal(image.src, 'https://example.test/custom.png');
});

test('旧版总部图片与自定义图片继续走静态替换，不写入 hqImage', () => {
    const h = harness();
    for (const to of [CDN + 'landscape/hq/hq-lvl1.png', 'https://example.test/custom.png', CDN + 'custom/unknown.png']) {
        h.set(haunted, to);
        assert.equal(h.HQManager.getWholeThemeTarget('hq_haunted.png'), null);
        assert.equal(h.HQNetworkHook.rewriteValue({ hqImage: haunted }).changed, false);
        assert.equal(h.Settings.getReplacementUrl(STATIC + haunted), to);
    }
});

test('默认总部只按公司等级对应条目替换，不误用其他总部规则', () => {
    const h = harness(); h.set('images/buildings/other/hq_tier11.png', haunted); h.set(cyberpunk, construction);
    assert.equal(h.HQNetworkHook.rewriteValue({ level: 12, hqImage: '' }).value.hqImage, haunted);
    assert.equal(h.HQNetworkHook.rewriteValue({ level: 10, hqImage: '' }).changed, false);
    assert.equal(h.HQNetworkHook.rewriteValue({ hqImage: '' }).changed, false);
});

test('总部预览目录只改主题 image，不影响购买编号、价格和普通公司 image', () => {
    const h = harness(); h.set(haunted, cyberpunk);
    const raw = [{ idx: 7, image: haunted, simboosts: 100, unlocked: false }];
    const result = h.HQNetworkHook.rewriteValue(raw, '/api/v2/players/unlocked-hqs/?v=1');
    assert.equal(result.value[0].image, cyberpunk);
    assert.equal(result.value[0].idx, 7); assert.equal(result.value[0].simboosts, 100);
    assert.equal(raw[0].image, haunted);
    assert.equal(h.HQNetworkHook.rewriteValue({ image: haunted }, endpoint).changed, false);
});

test('API 匹配支持查询参数、Request 和 URL，排除其他接口与域名', () => {
    const h = harness();
    for (const url of [endpoint, '/api/v3/companies/123?realm=0', '/api/v2/companies/123/', '/api/v3/companies-by-company/0/Example/', '/api/v2/players/unlocked-hqs/', new URL('https://www.simcompanies.com' + endpoint), new Request('https://www.simcompanies.com' + endpoint)]) assert(h.HQNetworkHook.shouldHook(url));
    for (const url of ['/api/v3/companies/123/collectibles/', '/api/v2/players/unlocked-tile-skins/', 'https://example.test' + endpoint]) assert.equal(h.HQNetworkHook.shouldHook(url), false);
});

test('fetch 只改响应，保留请求方法、参数、状态和业务头', async () => {
    const h = harness(); h.set(haunted, cyberpunk); h.state.raw = { hqImage: haunted };
    h.HQNetworkHook.init(); h.HQNetworkHook.init();
    const input = new Request('https://www.simcompanies.com' + endpoint);
    const init = { headers: { 'x-example': 'test' } };
    const response = await h.win.fetch(input, init);
    assert.equal((await response.json()).hqImage, cyberpunk);
    assert.equal(response.status, 200); assert.equal(response.headers.get('x-fixture'), 'yes');
    assert.equal(h.state.fetchCalls.length, 1);
    assert.equal(h.state.fetchCalls[0][0], input); assert.equal(h.state.fetchCalls[0][1], init);
});

test('XHR JSON response 多次读取稳定，原始对象不被改写', () => {
    const h = harness(); h.set(haunted, cyberpunk); h.set(cyberpunk, construction);
    h.state.raw = { hqImage: haunted }; h.HQNetworkHook.init();
    const xhr = new h.win.XMLHttpRequest(); xhr.open('GET', endpoint); xhr.responseType = 'json'; xhr.send();
    assert.equal(xhr.response.hqImage, cyberpunk); assert.equal(xhr.response.hqImage, cyberpunk);
    assert.equal(h.state.raw.hqImage, haunted);
    assert.equal(JSON.parse(xhr.responseText).hqImage, cyberpunk);
});

test('禁用后新响应恢复原主题，不保留之前的改写结果', () => {
    const h = harness(); h.set(haunted, cyberpunk);
    const raw = { hqImage: haunted };
    assert.equal(h.HQNetworkHook.rewriteValue(raw).value.hqImage, cyberpunk);
    h.Settings.data['hq_haunted.png'].enabled = false;
    assert.equal(h.HQNetworkHook.rewriteValue(raw).value.hqImage, haunted);
});

test('总部批量恢复先保存，关闭面板时才应用刷新且不会重复刷新', () => {
    const h = harness(); h.set(haunted, cyberpunk);
    h.SCobgUIManager.resetSet('HQ 总部', 'HQ 皮肤', 'HQ 主题', config.uiManifest['HQ 总部']['HQ 皮肤']['HQ 主题']);
    assert.equal(h.Settings.data['hq_haunted.png'], undefined);
    h.flush(); assert.equal(h.state.reloads, 0);
    assert.equal(h.HQManager.pendingReload, true);
    h.HQManager.applyPendingHqChange(); assert.equal(h.state.reloads, 1);
    h.HQManager.applyPendingHqChange(); assert.equal(h.state.reloads, 1);
});

test('普通图片保持即时替换，批量恢复不刷新整页', () => {
    const h = harness(); const key = 'road-00.png'; h.set(key, 'https://example.test/road.png');
    assert.equal(h.Settings.getReplacementUrl(STATIC + 'images/buildings/roads/seasonal/road-halloween-00.abc123.png'), 'https://example.test/road.png');
    h.SCobgUIManager.resetSet('背景和环境', '季节性', '道路', config.uiManifest['背景和环境']['季节性']['道路']);
    h.flush(); assert.equal(h.state.reloads, 0);
});

test('HQ 完整主题与道路及独立边缘设置共存，普通地块无需一起启用', () => {
    const h = harness();
    h.set(haunted, cyberpunk);
    h.set(cyberpunk, construction);
    h.Settings.data[h.Settings.tileEdgeModeKey] = { mode: 'preset', name: '冰雪' };
    const target = environmentRows['road-left-00.png'].presets.find(p => p.name === '夏季').url;
    h.set('road-left-00.png', target);
    const raw = { authCompany: { level: 12, hqImage: haunted, tileSkin: 0 } };
    const result = h.HQNetworkHook.rewriteValue(raw, endpoint).value;
    assert.equal(result.authCompany.hqImage, cyberpunk);
    assert.equal(raw.authCompany.hqImage, haunted);
    assert.equal(result.authCompany.tileSkin, 0);
    assert.equal(h.UrlReplacer.mapUrl(STATIC + result.authCompany.hqImage), STATIC + cyberpunk);
    assert.equal(h.Settings.getReplacementUrl(STATIC + 'images/buildings/roads/seasonal/road-left-future-event-00.abc123.png'), target);
    assert.equal(h.Settings.getReplacementUrl(STATIC + 'images/buildings/tiles/concrete-0000.png'), null);
    const edges = h.TileEdgeManager.getUniformProfile();
    assert.equal(edges.filter(Boolean).length, 4);
    for (const [index, side] of h.TileEdgeManager.sides.entries()) {
        assert.equal(h.Settings.getReplacementUrl(STATIC + 'images/buildings/tiles/skins/concrete-frozen-' + side + '.png'), edges[index]);
    }
});

test('统一状态筛选同时应用于普通图片和总部主题', () => {
    const h = harness();
    const ui = h.SCobgUIManager;
    const ordinaryRows = config.uiManifest['建筑外观']['生产建筑']['机库'];
    const ordinaryKeys = Object.keys(ordinaryRows);
    const hqRows = config.uiManifest['HQ 总部']['HQ 皮肤']['HQ 主题'];
    const hqKeys = Object.keys(hqRows);
    const [ordinaryEnabled, ordinaryDisabled, ordinaryUntouched] = ordinaryKeys;
    const [hqEnabled, hqDisabled] = hqKeys;
    h.Settings.data[ordinaryEnabled] = { target: 'enabled.png', enabled: true };
    h.Settings.data[ordinaryDisabled] = { target: 'disabled.png', enabled: false };
    h.Settings.data[hqEnabled] = { target: 'enabled.png', enabled: true };
    h.Settings.data[hqDisabled] = { target: 'disabled.png', enabled: false };

    ui.filterMode = 'enabled';
    assert.deepEqual(Object.keys(ui.filterItems(ordinaryRows, '建筑外观', '生产建筑', '机库')), [ordinaryEnabled]);
    assert.deepEqual(Object.keys(ui.filterItems(hqRows, 'HQ 总部', 'HQ 皮肤', 'HQ 主题')), [hqEnabled]);

    ui.filterMode = 'configured-disabled';
    assert.deepEqual(Object.keys(ui.filterItems(ordinaryRows, '建筑外观', '生产建筑', '机库')), [ordinaryDisabled]);
    assert.deepEqual(Object.keys(ui.filterItems(hqRows, 'HQ 总部', 'HQ 皮肤', 'HQ 主题')), [hqDisabled]);

    ui.filterMode = 'all';
    assert.equal(Object.keys(ui.filterItems(ordinaryRows, '建筑外观', '生产建筑', '机库')).length, ordinaryKeys.length);
    assert.equal(Object.keys(ui.filterItems(hqRows, 'HQ 总部', 'HQ 皮肤', 'HQ 主题')).length, hqKeys.length);
    assert.equal(h.Settings.isModified(ordinaryUntouched), false);
});

test('有 legacy 标记或旧版名称的 HQ 选项稳定排在菜单末尾', () => {
    const h = harness();
    const hqRows = config.uiManifest['HQ 总部']['HQ 皮肤']['HQ 主题'];
    const presets = hqRows[Object.keys(hqRows)[0]].presets;
    const ordered = h.SCobgUIManager.getOrderedPresets(presets);
    const isLegacy = preset => !!preset.legacy || /^旧版/.test(preset.name || '');
    const firstLegacy = ordered.findIndex(isLegacy);
    assert(firstLegacy > 0);
    assert(ordered.slice(0, firstLegacy).every(preset => !isLegacy(preset)));
    assert(ordered.slice(firstLegacy).every(isLegacy));
    assert.deepEqual(JSON.parse(JSON.stringify(ordered.map(preset => preset.name))), [
        ...presets.filter(preset => !isLegacy(preset)).map(preset => preset.name),
        ...presets.filter(isLegacy).map(preset => preset.name)
    ]);
});
