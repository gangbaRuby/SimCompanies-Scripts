const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const script = text => text.replace(/^import .*;$/gm, '').replace(/export (const|function) /g, '$1 ');
const buildingMap = script(read('src/constants/buildingMap.js'));
const quietConsole = { warn() {}, error() {}, log() {} };

function load(source, expose, globals = {}) {
    const context = vm.createContext({ console: quietConsole, URL, ...globals });
    vm.runInContext(buildingMap + '\n' + script(source) + '\nglobalThis.api = ' + expose + ';', context);
    return context.api;
}

function storage(initial = {}) {
    const items = new Map(Object.entries(initial));
    return { getItem: key => items.get(key) ?? null, setItem: (key, value) => items.set(key, String(value)),
        removeItem: key => items.delete(key) };
}

// 54 类建筑在旧协议中的顺序，对应新协议 1–54；覆盖旧数字字符与新 ID 的冲突。
const legacyCodes = [...'abcdefghijklmnopqrsx1234567890AB CDEFGHLMTO PQRSWYtuvyzI'.replaceAll(' ', '')];
assert.equal(legacyCodes.length, 54);
const shopIds = [4, 18, 22, 31, 32, 33, 37, 38, 49, 50, 53, 54];

function fixture(legacy = false) {
    const code = id => legacy ? JSON.stringify(legacyCodes[id - 1]) : String(id);
    const sales = shopIds.map(id => `${code(id)}: [${id + 100}]`).join(', ');
    const buildings = legacyCodes.map((_, index) => {
        const id = index + 1;
        return `${code(id)}: { dbLetter: ${code(id)}, sincePhase: 0, images: [], ` +
            `levelImages: [{ level: 1, image: "images/buildings/test-${id}.png" }], salaryModifier: ${id / 10} }`;
    }).join(', ');
    return `const wage = 345, qualityWeight = .3, sales = {${sales}}, config = {
        AVERAGE_SALARY: wage, SALES: sales, RETAIL_MODELING_QUALITY_WEIGHT: qualityWeight };
        const buildings = {${buildings}};
        const products = {1: {dbLetter: 1, producedAt: ${code(35)}, image: "images/resources/power.png"},
            150: {dbLetter: 150, producedAt: ${code(51)}, producedFrom: [], image: "images/resources/tree.png"}};`;
}

function constantsApi(main = fixture(), game = '') {
    const calls = [];
    const url = 'https://www.simcompanies.com/static/bundle/assets/index-test.js';
    const api = load(read('src/features/constantsData.js'),
        '{ constantsData, normalizeConstantsBuildingIds, CONSTANTS_SCHEMA_VERSION }', {
            document: { querySelector: () => ({ src: url }) },
            window: { __SC_Network: { requestRaw: async requested => {
                calls.push(requested);
                return requested === url ? main : game;
            } } }
        });
    return { ...api, calls };
}

test('名称与 kind 读取区分旧数字字符、新数字 ID 和当前翻译键', () => {
    const api = load('', '{ BUILDING_NAMES, getBuildingName, normalizeBuildingKind }');
    assert.equal(Object.keys(api.BUILDING_NAMES).length, 54);
    legacyCodes.forEach((code, index) => {
        assert.equal(api.normalizeBuildingKind(code), index + 1);
        assert.equal(api.normalizeBuildingKind(index + 1), index + 1);
        assert.ok(api.getBuildingName(index + 1));
    });
    assert.equal(api.normalizeBuildingKind('3'), 23);
    assert.equal(api.normalizeBuildingKind(3), 3);
    assert.equal(api.getBuildingName('be-bl-3'), '化学实验室');
    assert.equal(api.getBuildingName('2'), '畜牧实验室');
    assert.equal(api.getBuildingName(22), '车行');
    assert.notEqual(api.normalizeBuildingKind('I'), api.normalizeBuildingKind('i'));
    for (const value of [null, undefined, false, '', 'unknown', {}, 0, 55, 1.5]) {
        assert.equal(api.normalizeBuildingKind(value), null);
    }
});

for (const legacy of [false, true]) {
    test(`${legacy ? '旧字符' : '新数字'} bundle 提取全部工资并排除餐馆及销售办公室`, async () => {
        const api = constantsApi(fixture(legacy));
        const result = await api.constantsData.initialize();
        assert.equal(Object.keys(result.buildingsSalaryModifier).length, 54);
        assert.equal(result.buildingsSalaryModifier[3], .3);
        assert.equal(result.buildingsSalaryModifier[23], 2.3);
        assert.equal(result.buildingsSalaryModifier[54], 5.4);
        assert.deepEqual(Object.keys(result.data.SALES).map(Number), [4, 22, 31, 33, 37, 38, 49, 50, 53, 54]);
        assert.equal(result.data.AVERAGE_SALARY, 345);
        assert.equal(result.constantsResources[1].dbLetter, 1);
        assert.equal(result.constantsResources[1].producedAt, 35);
        assert.equal(result.constantsResources[150].dbLetter, 150);
        assert.equal(result.constantsResources[150].producedAt, 51);
        assert.equal(result.sourceSchema, api.CONSTANTS_SCHEMA_VERSION);
    });
}

test('继续从主包定位 GamePages 分包，未提取完整工资时拒绝写入', async () => {
    const api = constantsApi('const chunk = "GamePages-test.js";', fixture());
    await api.constantsData.initialize();
    assert.equal(api.calls.length, 2);
    assert.equal(api.calls[1], 'https://www.simcompanies.com/static/bundle/assets/GamePages-test.js');
    const broken = constantsApi(fixture().replace('salaryModifier: 5.4', 'missingSalary: 5.4'));
    await assert.rejects(broken.constantsData.initialize(), /建筑基础数据不完整/);
});

test('升级旧常量缓存保留时间、资源 ID 和零工资，不修改原对象', () => {
    const api = constantsApi();
    const old = { sourceSchema: 'split-bundle-v1', timestamp: '2026-12-07T01:00:00Z',
        data: { SALES: Object.fromEntries(shopIds.map(id => [legacyCodes[id - 1], [id + 100]])), AVERAGE_SALARY: 345 },
        buildingsSalaryModifier: Object.fromEntries(legacyCodes.map((code, index) => [code, index])),
        constantsResources: { 1: { dbLetter: 1, producedAt: 'E' }, 53: { dbLetter: 53, producedAt: '1' } } };
    const before = JSON.stringify(old);
    const migrated = api.normalizeConstantsBuildingIds(old);
    assert.equal(migrated.timestamp, old.timestamp);
    assert.equal(migrated.buildingsSalaryModifier[1], 0);
    assert.equal(migrated.constantsResources[53].producedAt, 21);
    assert.equal(migrated.constantsResources[53].dbLetter, 53);
    assert.deepEqual(plain(migrated.data.SALES[22]), [122]);
    assert.equal(JSON.stringify(old), before);
    assert.throws(() => api.normalizeConstantsBuildingIds({ ...old, buildingsSalaryModifier: {} }), /建筑基础数据不完整/);
});

test('自动更新先衔接可用旧缓存，移除零工资损坏缓存并触发重建', async () => {
    const api = constantsApi();
    const complete = plain(await api.constantsData.initialize());
    const old = { ...complete, sourceSchema: 'split-bundle-v1', timestamp: new Date().toISOString() };
    for (const broken of [false, true]) {
        const cache = storage({ SimcompaniesConstantsData: JSON.stringify(broken ? { ...old, buildingsSalaryModifier: {} } : old) });
        let requests = 0;
        const updater = load(read('src/features/autoUpdaters.js'), 'ConstantsAutoUpdater', {
            localStorage: cache, CONSTANTS_SCHEMA_VERSION: api.CONSTANTS_SCHEMA_VERSION,
            normalizeConstantsBuildingIds: api.normalizeConstantsBuildingIds,
            constantsData: { initialize() { requests++; return new Promise(() => {}); } },
            Storage: { save: (_, value) => cache.setItem('SimcompaniesConstantsData', JSON.stringify(value)) }
        });
        updater.checkAndUpdate();
        assert.equal(requests, 1);
        const saved = cache.getItem('SimcompaniesConstantsData');
        if (broken) assert.equal(saved, null);
        else assert.equal(JSON.parse(saved).sourceSchema, api.CONSTANTS_SCHEMA_VERSION);
    }
});

test('学院、银行计算兼容两种快照，并保留升级、购买和停车位置规则', () => {
    const source = read('src/core/requestHooks.js');
    const start = source.indexOf('    const uc =');
    const end = source.indexOf('    // 捕获并处理数据', start);
    const api = load(source.slice(start, end), '{ processBuildings }');
    const result = api.processBuildings([
        { kind: 52, size: 5 }, { kind: 'y', size: 10, busy: { expanding: true } },
        { kind: 52, size: 8, purchasedRecently: true }, { kind: 14, size: 3 },
        { kind: 'n', size: 2, position: 'l0' }, { kind: 13, size: 99 }
    ]);
    assert.deepEqual(plain(result), { active: 5, slots: 14, bankLevel: 3 });
});

test('COO 计算不会把新 ID 3/4/5 误作休闲建筑，旧数字快照仍排除', () => {
    const source = read('src/index.js');
    const start = source.indexOf('        const BASE_WAGES =');
    const end = source.indexOf('        function showCOOCalcModal()', start);
    const api = load(source.slice(start, end), '{ getAdministrationStats, getAdminFeeBreakdown, BASE_WAGES }');
    assert.equal(Object.keys(api.BASE_WAGES).length, 54);
    const buildings = [{ kind: 3, size: 2 }, { kind: 4, size: 3 }, { kind: 'd', size: 1 },
        { kind: 43, size: 4, robotsSpecialization: 0 }, { kind: 14, size: 10 },
        { kind: 23, size: 20 }, { kind: '3', size: 20 }, { kind: 52, size: 5 },
        { kind: 37, size: 99, position: 'P' }];
    const stats = api.getAdministrationStats(buildings);
    assert.equal(stats.totalBuildingLevel, 15);
    assert.equal(stats.overheadRate, 14 / 170);
    const groups = api.getAdminFeeBreakdown(buildings, stats);
    assert.equal(groups.length, 3);
    const hardware = groups.find(group => group.kind === 4);
    assert.equal(hardware.name, '五金商店');
    assert.equal(hardware.count, 2);
    assert.equal(hardware.totalLevel, 4);
    assert.equal(hardware.fee, 172.5 * 4 * 24 * stats.overheadRate);
    assert.equal(groups.find(group => group.kind === 43).fee, 103.5 * 4 * 24 * .97 * stats.overheadRate);
});

test('交易所自动等级合并同类新旧快照，当前对象键 4 仍代表五金商店', () => {
    const source = read('src/features/resourceMarketHandler.js');
    const start = source.indexOf('        function getCapturedBuildingLevel(');
    const end = source.indexOf('        function getBuildingLevelState()', start);
    const api = load('const currentRealmId = 0;\n' + source.slice(start, end), '{ getCapturedBuildingLevel }', {
        localStorage: storage({ SimcompaniesRetailCalculation_0: JSON.stringify({ buildings: [
            { kind: 4, size: 3 }, { kind: 'd', size: 2 }, { kind: '4', size: 99 }, { kind: 43, size: 9 }
        ] }) })
    });
    assert.deepEqual(plain(api.getCapturedBuildingLevel('4')), { available: true, level: 5, count: 2 });
});

test('餐馆按实例 ID 查找，旧 r 与新 18 不影响品质设置的建筑编号', () => {
    const source = read('src/features/restaurantStockReminder.js');
    const start = source.indexOf('    function findRestaurant(');
    const end = source.indexOf('    function dishName(', start);
    assert.ok(start >= 0 && end > start, '应提取餐馆建筑查找函数');
    const api = load(source.slice(start, end), '{ findRestaurant }');
    const buildings = [{ id: 100, kind: 18 }, { id: 200, kind: 'r' }, { id: 300, kind: 19 }];
    assert.equal(api.findRestaurant(buildings, '100'), buildings[0]);
    assert.equal(api.findRestaurant(buildings, '200'), buildings[1]);
    assert.equal(api.findRestaurant(buildings, '300'), null);
});

test('销售办公室读取当前楼及全部大楼时兼容新旧快照', async () => {
    const source = read('src/features/salesOfficeHelper.js');
    const start = source.indexOf('async function loadSalesData(');
    const end = source.indexOf('    const seenBuildings = new Set();', start);
    const api = load('const route = "/b/100/", ownerRealm = 0;\n' + source.slice(start, end) +
        '    return offices;\n}\n', '{ loadSalesData }', {
        getData: async () => ({ authCompany: { companyId: 7, realmId: 0 } }),
        localStorage: storage({ SimcompaniesRetailCalculation_0: JSON.stringify({ companyId: 7, buildings: [
            { id: 100, kind: 32 }, { id: 200, kind: 'B' }, { id: 300, kind: 33 }
        ] }) })
    });
    assert.deepEqual(plain((await api.loadSalesData({}, false, false)).map(building => building.id)), [100]);
    assert.deepEqual(plain((await api.loadSalesData({}, true, false)).map(building => building.id)), [100, 200]);
});

function emojiApi(recent) {
    const cache = storage(recent === undefined ? {} : { SC_EmojiPicker_Recent: JSON.stringify(recent) });
    const source = read('src/features/chatEmojiPicker.js').replace('    setTimeout(start, 300);',
        '    globalThis.emojiApi = { parseEmojiData, getRecentCodes, rememberRecent };');
    const api = load(source, 'emojiApi', { registerExportInfo() {}, resourceIdNameMap: {}, localStorage: cache,
        location: { origin: 'https://www.simcompanies.com', href: 'https://www.simcompanies.com/chat/1/' }, window: {} });
    return { ...api, cache };
}

for (const legacy of [false, true]) {
    test(`表情选择器解析${legacy ? '旧字符' : '新数字'}建筑，不混入数字产品`, () => {
        const api = emojiApi();
        const parsed = api.parseEmojiData(fixture(legacy));
        assert.equal(parsed.buildings.length, 54);
        assert.equal(parsed.buildings[0].code, ':bd-1:');
        assert.equal(parsed.buildings[21].name, '车行');
        assert.equal(parsed.buildings[21].code, ':bd-22:');
        assert.ok(parsed.buildings[21].image.endsWith('/images/buildings/test-22.png'));
        assert.deepEqual(plain(parsed.resources.map(item => item.code)), [':re-1:', ':re-150:']);
    });
}

test('最近使用的旧建筑表情升级一次，之后新 ID 2 保持畜牧实验室', () => {
    const api = emojiApi([':bd-2:', ':bd-P:', ':re-2:', '😀', ':bd-2:']);
    assert.deepEqual(plain(api.getRecentCodes()), [':bd-22:', ':bd-43:', ':re-2:', '😀']);
    api.rememberRecent(':bd-2:');
    const stored = JSON.parse(api.cache.getItem('SC_EmojiPicker_Recent'));
    assert.equal(stored.version, 2);
    assert.deepEqual(stored.codes, [':bd-2:', ':bd-22:', ':bd-43:', ':re-2:', '😀']);
    assert.deepEqual(plain(api.getRecentCodes()), stored.codes);
});

test('地图完整识别多位数字 ID，正确排除银行学院休闲建筑并清除旧高亮', () => {
    const links = [3, 4, 14, 23, 24, 25, 43, 52].map(kind => {
        const span = { tagName: 'SPAN', textContent: 'lvl 3', style: { backgroundColor: '' }, dataset: {} };
        span.parentElement = { children: [span] };
        return { className: `native test-building-${kind} other`, href: `/b/${kind}/`, span, querySelectorAll: () => [span] };
    });
    const timers = [];
    const window = { isPageModuleEnabled: () => true };
    load(read('src/features/landscapeIdleBuildingHighlight.js'), 'LandscapeIdleBuildingHighlight', {
        window, getRealmIdFromLink: () => 0, location: { href: 'https://www.simcompanies.com/landscape/' },
        localStorage: storage(), setTimeout: callback => timers.push(callback),
        document: { querySelectorAll: selector => selector === '[data-sc-landscape-highlight]'
            ? links.map(link => link.span).filter(span => span.dataset.scLandscapeHighlight) : links }
    });
    const highlight = () => { window.SC_Modules.LandscapeIdleBuildingHighlight.init(); timers.shift()(); };
    highlight();
    assert.deepEqual(links.filter(link => link.span.dataset.scLandscapeHighlight).map(link => Number(link.href.split('/')[2])), [3, 4, 43]);
    highlight();
    assert.equal(links.filter(link => link.span.dataset.scLandscapeHighlight).length, 3);
    window.isPageModuleEnabled = () => false;
    highlight();
    assert.ok(links.every(link => !link.span.dataset.scLandscapeHighlight && link.span.style.backgroundColor === ''));
});
