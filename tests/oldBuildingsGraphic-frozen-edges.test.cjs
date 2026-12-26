const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(process.env.SC_SKIN_EDGE_SOURCE || path.join(root, 'oldBuildingsGraphic.user.js'), 'utf8');
const config = JSON.parse(fs.readFileSync(path.join(root, 'oldBuildingsGraphicConfig.json'), 'utf8'));
const STATIC = 'https://www.simcompanies.com/static/';
const tileRows = config.uiManifest['背景和环境']['季节性']['地块'];
const transparent = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const edges = ['back-left', 'back-right', 'front-left', 'front-right'].map(side => `images/buildings/tiles/skins/concrete-frozen-${side}.png`);
const hashed = value => value.replace(/\.png$/, '.b63edd787412.png?cache=1#preview');

function objectSource(name) {
    const start = source.indexOf(`    const ${name} = {`);
    const end = source.indexOf('\n    };', start);
    assert(start >= 0 && end > start, `Missing ${name}`);
    return source.slice(start, end + '\n    };'.length);
}

function harness() {
    const storage = new Map();
    const state = { scans: 0 };
    const ctx = vm.createContext({
        URL, UI_MANIFEST: structuredClone(config.uiManifest), PATH_MAP: structuredClone(config.pathMap),
        CONSTANTS: { STATIC_ROOT: STATIC, STORAGE_KEY: 'SC_SKIN_SETTINGS' },
        localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
        HQManager: { isHqKey: () => false, getWholeThemeTarget: () => null, getImageFallback: () => null },
        Scheduler: { scanAll: () => state.scans++ },
        StyleManager: { updateTheme() {} }, console
    });
    const Settings = vm.runInContext(objectSource('Settings') + '\nSettings', ctx);
    const UrlReplacer = vm.runInContext(objectSource('UrlReplacer') + '\nUrlReplacer', ctx);
    const UI = vm.runInContext(objectSource('SCobgUIManager') + '\nSCobgUIManager', ctx);
    const TileEdges = vm.runInContext(objectSource('TileEdgeManager') + String.fromCharCode(10) + 'TileEdgeManager', ctx);
    Settings.refreshKeys();
    UI.renderContent = () => {};
    UI.renderTree = () => {};
    return { Settings, UrlReplacer, TileEdges, manifest: ctx.UI_MANIFEST, paths: ctx.PATH_MAP, UI, storage, state,
        apply(name) { UI.applySet('背景和环境', '季节性', '地块', tileRows, name); }
    };
}

test('四张冰雪边缘跟随现有地块的全部非冰雪套装，包括哈希和相对路径', () => {
    const h = harness();
    for (const edge of edges) assert.equal(h.Settings.getReplacementUrl(STATIC + edge), null);
    for (const preset of tileRows['concrete-0000.png'].presets.filter(p => p.name !== '冰雪')) {
        h.apply(preset.name);
        for (const edge of edges) {
            for (const input of [STATIC + edge, hashed(STATIC + edge), '/static/' + edge, edge]) {
                assert.equal(h.Settings.getReplacementUrl(input), transparent, `${preset.name}: ${input}`);
            }
        }
        assert.equal(h.Settings.getReplacementUrl(STATIC + 'images/buildings/tiles/skins/concrete-frozen-0000.png'), preset.url);
    }
});

test('默认跟随地块：切回冰雪或整套还原后恢复原边缘，不新增个人边缘设置', () => {
    const h = harness();
    h.apply('普通');
    h.apply('冰雪');
    for (const edge of edges) assert.equal(h.Settings.getReplacementUrl(hashed(STATIC + edge)), null);
    h.apply('普通');
    const saved = JSON.parse(h.storage.get('SC_SKIN_SETTINGS'));
    assert.deepEqual(Object.keys(saved).sort(), Object.keys(tileRows).sort());
    h.UI.resetSet('背景和环境', '季节性', '地块', tileRows);
    for (const edge of edges) assert.equal(h.Settings.getReplacementUrl(STATIC + edge), null);
    assert.equal(Object.keys(h.Settings.data).length, 0);
});

test('缺项、关闭、含冰雪或未知自定义图片时保留原边缘', () => {
    const h = harness();
    const key = 'concrete-0001.png';
    for (const change of [
        () => delete h.Settings.data[key],
        () => { h.Settings.data[key].enabled = false; },
        () => { h.Settings.data[key].target = tileRows[key].presets.find(p => p.name === '冰雪').url; },
        () => { h.Settings.data[key].target = 'https://example.test/custom-tile.png'; }
    ]) {
        h.apply('普通');
        change();
        for (const edge of edges) assert.equal(h.Settings.getReplacementUrl(STATIC + edge), null);
    }
});

test('导入现有配置即可联动，关闭或还原后重新读取原始设置', () => {
    const h = harness();
    h.apply('普通');
    const exported = h.storage.get('SC_SKIN_SETTINGS');
    const restored = harness();
    restored.storage.set('SC_SKIN_SETTINGS', exported);
    restored.Settings.load();
    for (const edge of edges) assert.equal(restored.Settings.getReplacementUrl(STATIC + edge), transparent);
    restored.Settings.data['concrete-0010.png'].enabled = false;
    for (const edge of edges) assert.equal(restored.Settings.getReplacementUrl(STATIC + edge), null);
});

test('不将道路边缘、其它目录、外部域名或视频纳入地块联动', () => {
    const h = harness();
    h.apply('普通');
    for (const input of [
        'https://example.test/static/' + edges[0],
        STATIC + 'images/buildings/other/concrete-frozen-back-left.png',
        STATIC + 'images/buildings/roads/skins/intersection-frozen-back-left.png',
        STATIC + 'images/buildings/tiles/skins/concrete-frozen-back-left.webm',
        STATIC + 'images/buildings/tiles/skins/concrete-frozen-back-left-extra.png'
    ]) assert.equal(h.Settings.getReplacementUrl(input), null, input);
});

test('IMG 与多层 CSS 映射始终根据原图，切换和还原不累积替换', () => {
    const h = harness();
    const originals = edges.map(edge => hashed(STATIC + edge));
    const css = originals.map(url => `url("${url}")`).join(', ');
    assert.equal(h.UrlReplacer.mapCss(css), css);
    for (let cycle = 0; cycle < 3; cycle++) {
        h.apply('普通');
        for (const url of originals) assert.equal(h.UrlReplacer.mapUrl(url), transparent);
        const mapped = h.UrlReplacer.mapCss(css);
        assert.equal(mapped.split('data:image/gif').length - 1, 4);
        h.apply('冰雪');
        for (const url of originals) assert.equal(h.UrlReplacer.mapUrl(url), url);
        assert.equal(h.UrlReplacer.mapCss(css), css);
    }
});

test('未购买地块也可解析完整冰雪边缘资源，道路设置不改变地块边缘主题', () => {
    const h = harness();
    h.apply('冰雪');
    const expected = ['back-right', 'front-right', 'front-left', 'back-left'].map(side => 'https://scimg.22-7.top/images/buildings/tiles/skins/concrete-frozen-' + side + '.png');
    assert.deepEqual(Array.from(h.TileEdges.getUniformProfile()), expected);
    const roads = config.uiManifest['背景和环境']['季节性']['道路'];
    h.UI.applySet('背景和环境', '季节性', '道路', roads, '普通');
    assert.deepEqual(Array.from(h.TileEdges.getUniformProfile()), expected);
    h.UI.resetSet('背景和环境', '季节性', '道路', roads);
    assert.deepEqual(Array.from(h.TileEdges.getUniformProfile()), expected);
    h.UI.resetSet('背景和环境', '季节性', '地块', tileRows);
    assert.equal(h.TileEdges.getUniformProfile(), null);
});

test('预设可通过配置扩展四方向边缘，不需要增加独立用户设置项', () => {
    const h = harness();
    const meta = h.manifest['背景和环境']['季节性']['地块']['concrete-0000.png'];
    const preset = meta.presets.find(preset => preset.name === '普通');
    preset.edges = { 'back-right': 'https://example.test/custom-back.png', 'front-left': 'https://example.test/custom-front.png' };
    h.apply('普通');
    assert.deepEqual(Array.from(h.TileEdges.getProfile('concrete-0000.png')), ['https://example.test/custom-back.png', null, 'https://example.test/custom-front.png', null]);
    assert.equal(h.TileEdges.getUniformProfile(), null);
    h.Settings.data['concrete-0000.png'].target = 'https://example.test/custom.png';
    assert.equal(h.TileEdges.getProfile('concrete-0000.png'), null);
});

test('只开冰雪边缘：不需要启用地块设置，切换和还原道路、地块均不影响边缘', () => {
    const h = harness();
    h.UI.setEdgeMode('preset', '冰雪');
    const expected = Array.from(h.TileEdges.getUniformProfile());
    assert.equal(expected.length, 4);
    assert.deepEqual(Object.keys(h.Settings.data), ['sc-tile-edges']);
    assert.equal(h.Settings.getReplacementUrl(STATIC + 'images/buildings/tiles/concrete-0000.png'), null);
    for (const input of edges) assert.equal(h.Settings.getReplacementUrl(hashed(STATIC + input)), 'https://scimg.22-7.top/' + input);
    h.apply('春季');
    assert.deepEqual(Array.from(h.TileEdges.getProfile('concrete-0000.png')), expected);
    const roads = config.uiManifest['背景和环境']['季节性']['道路'];
    h.UI.applySet('背景和环境', '季节性', '道路', roads, '冰雪');
    assert.deepEqual(Array.from(h.TileEdges.getUniformProfile()), expected);
    h.UI.resetSet('背景和环境', '季节性', '道路', roads);
    h.UI.resetSet('背景和环境', '季节性', '地块', tileRows);
    assert.deepEqual(Array.from(h.TileEdges.getUniformProfile()), expected);
    h.UI.setEdgeMode('follow');
    assert.equal(h.TileEdges.getUniformProfile(), null);
    assert.equal(h.Settings.getReplacementUrl(STATIC + edges[0]), null);
});

test('无边缘优先于冰雪地块，四方向原生边缘隐藏且道路图片不受影响', () => {
    const h = harness();
    h.apply('冰雪');
    const tileTarget = h.Settings.data['concrete-0000.png'].target;
    h.UI.setEdgeMode('none');
    assert.deepEqual(Array.from(h.TileEdges.getUniformProfile()), [null, null, null, null]);
    for (const input of edges) assert.equal(h.Settings.getReplacementUrl(STATIC + input), transparent);
    assert.equal(h.Settings.data['concrete-0000.png'].target, tileTarget);
    assert.equal(h.Settings.getReplacementUrl(STATIC + 'images/buildings/roads/skins/intersection-frozen-back-left.png'), null);
    h.UI.setEdgeMode('follow');
    assert(h.TileEdges.getUniformProfile().every(Boolean));
});

test('四方向自定义可只启用部分方向，空链接或关闭表示隐藏；可暂切主题再切回', () => {
    const h = harness();
    h.UI.setEdgeMode('custom');
    const sides = ['back-right', 'front-right', 'front-left', 'back-left'];
    const urls = sides.map(side => 'https://example.test/' + side + '.png');
    for (let index = 0; index < sides.length; index++) {
        h.UI.update('concrete-frozen-' + sides[index] + '.png', urls[index], true);
    }
    assert.deepEqual(Array.from(h.TileEdges.getUniformProfile()), urls);
    h.Settings.data['concrete-frozen-front-right.png'].enabled = false;
    h.Settings.data['concrete-frozen-back-left.png'].target = '';
    assert.deepEqual(Array.from(h.TileEdges.getUniformProfile()), [urls[0], null, urls[2], null]);
    assert.equal(h.Settings.getReplacementUrl(STATIC + 'images/buildings/tiles/skins/concrete-frozen-front-right.png'), transparent);
    for (const input of [STATIC + 'images/buildings/other/concrete-frozen-back-right.png', 'https://example.test/static/images/buildings/tiles/skins/concrete-frozen-back-right.png']) {
        assert.equal(h.Settings.getReplacementUrl(input), null);
    }
    h.UI.setEdgeMode('preset', '冰雪');
    assert(h.TileEdges.getUniformProfile().every(url => url.includes('scimg')));
    h.UI.setEdgeMode('custom');
    assert.deepEqual(Array.from(h.TileEdges.getUniformProfile()), [urls[0], null, urls[2], null]);
    h.UI.setEdgeMode('follow');
    assert.equal(h.Settings.getReplacementUrl(STATIC + edges[0]), null, '休眠的自定义设置不能绕过跟随模式');
});

test('独立边缘随现有导入导出保存，配置清理和旧配置缓存均不丢失用户设置', () => {
    const h = harness();
    h.UI.update('concrete-frozen-back-left.png', 'https://example.test/custom.png', true);
    h.Settings.data['obsolete.png'] = { enabled: true, target: 'https://example.test/old.png' };
    const restored = harness();
    restored.storage.set('SC_SKIN_SETTINGS', JSON.stringify(h.Settings.data));
    restored.Settings.init();
    assert.equal(restored.TileEdges.getMode().mode, 'custom');
    assert.equal(restored.Settings.data['obsolete.png'], undefined);
    assert.equal(restored.TileEdges.getUniformProfile()[3], 'https://example.test/custom.png');
    delete restored.manifest['背景和环境']['季节性']['边缘'];
    for (const key of Object.keys(restored.paths).filter(key => restored.Settings.isTileEdgeKey(key))) delete restored.paths[key];
    restored.TileEdges.injectManifest();
    restored.Settings.refreshKeys();
    restored.Settings.cleanup();
    assert.equal(Object.keys(restored.manifest['背景和环境']['季节性']['边缘']).length, 4);
    assert.equal(restored.paths['concrete-frozen-back-left.png'], 'images/buildings/tiles/skins/concrete-frozen-back-left.png');
    assert.equal(restored.TileEdges.getUniformProfile()[3], 'https://example.test/custom.png');
});

test('配置文件可扩展新的整套边缘预设，缺失方向的错误预设安全退回跟随', () => {
    const h = harness();
    const rows = h.manifest['背景和环境']['季节性']['边缘'];
    for (const [key, meta] of Object.entries(rows)) meta.presets.push({ name: '未来主题', url: 'https://example.test/' + key });
    assert(h.UI.getSetOptions(rows).includes('未来主题'));
    h.UI.setEdgeMode('preset', '未来主题');
    assert(h.TileEdges.getUniformProfile().every(url => url.startsWith('https://example.test/')));
    rows['concrete-frozen-back-left.png'].presets.pop();
    assert.equal(h.TileEdges.getIndependentProfile(), undefined);
    assert.equal(h.TileEdges.getUniformProfile(), null);
});

test('筛选和已修改计数识别独立边缘；默认跟随不会被休眠的自定义图片误启用', () => {
    const h = harness();
    const rows = h.manifest['背景和环境']['季节性']['边缘'];
    h.UI.filterMode = 'configured-disabled';
    assert.equal(Object.keys(h.UI.filterItems(rows, '背景和环境', '季节性', '边缘')).length, 0);
    h.UI.setEdgeMode('preset', '冰雪');
    assert.equal(Object.keys(h.UI.filterItems(rows, '背景和环境', '季节性', '边缘')).length, 0);
    h.UI.filterMode = 'enabled';
    assert.equal(Object.keys(h.UI.filterItems(rows, '背景和环境', '季节性', '边缘')).length, 4);
    h.UI.setEdgeMode('none');
    assert.equal(Object.keys(h.UI.filterItems(rows, '背景和环境', '季节性', '边缘')).length, 0);
    h.UI.filterMode = 'configured-disabled';
    assert.equal(Object.keys(h.UI.filterItems(rows, '背景和环境', '季节性', '边缘')).length, 4);
    h.UI.setEdgeMode('follow');
    assert.equal(h.Settings.isEnabled('concrete-frozen-back-left.png'), false);
});
