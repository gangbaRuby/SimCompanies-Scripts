const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

// 使用实际实现，测试无需浏览器或联网。
function part(file, from, to) {
    const source = fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');
    const start = source.indexOf(from);
    const end = source.indexOf(to, start);
    assert.ok(start >= 0 && end > start, from);
    return source.slice(start, end);
}
const core = 'core/restaurantStatsStore.js';
const view = 'features/restaurantStats.js';
const api = vm.runInNewContext([
    part(core, 'const RESTAURANT_CYCLE_MS', 'const DB_NAME'),
    part(core, 'const numericId', 'function watchCycle'),
    part(core, 'function normalizeRunMenu', 'export async function saveRestaurantRuns'),
    part(view, 'const ratio =', 'function renderSummary'),
    part(view, 'function csvField', 'async function downloadCsv'),
    part(core, 'function nextCheckAt', 'export async function nextRestaurantRead'),
    '({ normalizeSettlement, finances, csvField, csvRow, planRestaurantRead })'
].join('\n'));
const settle = (run, old) => api.normalizeSettlement({ name: '测试餐馆', buildingId: 1 }, run, '1', 100, 200, old);
const metrics = row => Object.fromEntries(api.finances(row));

test('退回的食材不重复增加利润，按营业周期和结算成本计算收益', () => {
    const row = settle({ revenue: 60000, foodTaken: 50000, foodReturned: 15000,
        foodConsumed: 35000, cogs: 35000, wages: 13000, rating: 0, newRating: 0.5, occupancy: 0.75 });
    assert.equal(row.profit, 12000);
    assert.equal(row.ratingChange, 0.5);
    assert.equal(row.occupancy, 75);
    assert.equal(metrics(row)['退回金额占比'], 30);
    assert.equal(metrics(row)['每小时利润'], 1000);
    assert.equal(metrics(row)['成本利润率'], 25);
});

test('空数据不作零收入，零收入和亏损可以归档，零分母不计算', () => {
    assert.equal(settle({ wages: 500, cogs: 100 }).profit, null);
    assert.equal(settle({ revenue: 0, wages: 500, foodConsumed: 100 }).profit, -600);
    const row = settle({ revenue: 0, wages: 0, cogs: 0, foodTaken: 0, foodReturned: 0 });
    assert.equal(row.profit, 0);
    assert.equal(metrics(row)['退回金额占比'], null);
    assert.equal(metrics(row)['成本利润率'], null);
});

test('缺字段时保留同轮原文和菜单，旧记录不会推算缺失的成本', () => {
    const menu = { goodService: false, items: [{ kind: 117, serving: 'TOP', avgQuality: 0, amount: 2 }], dropped: [] };
    const row = settle({ review: '这杯饮料很特别。', menu, revenue: 100, wages: 10, cogs: 30 });
    const partial = settle({ menu: null, wages: 10 }, row);
    assert.equal(partial.review, row.review);
    assert.equal(partial.menu.items[0].avgQuality, 0);
    assert.equal(partial.profit, 60);
    assert.equal(metrics({ profit: 60 })['成本利润率'], null);
});

test('缺货列表省略、为 null 或为空时保留已供应菜品，不根据零品质或零数量推断缺货', () => {
    const items = [{ kind: 117, serving: 'BOTTOM', avgQuality: 0, amount: 0 }];
    for (const extra of [{}, { dropped: null }, { dropped: [] }]) {
        const { menu } = settle({ menu: { items, goodService: false, ...extra } });
        assert.equal(menu.items.length, 1);
        assert.equal(menu.items[0].avgQuality, 0);
        assert.equal(menu.items[0].amount, 0);
        assert.equal(menu.dropped.length, 0);
        assert.equal(menu.goodService, false);
    }
});

test('保留明确返回的缺货菜品，错误格式不覆盖同轮已保存的菜单', () => {
    const row = settle({ menu: { items: [], dropped: [{ kind: 129, serving: 'TOP' }], goodService: true } });
    assert.equal(row.menu.items.length, 0);
    assert.equal(row.menu.dropped[0].kind, 129);
    assert.equal(row.menu.goodService, true);
    for (const menu of [{ dropped: [] }, { items: [], dropped: {} }, { items: [], dropped: [null] }]) {
        assert.equal(settle({ menu }, row).menu, row.menu);
        assert.equal(settle({ menu }).menu, null);
    }
});

test('最近结算与运营互斥，进入历史时重置运营视图并保留餐馆筛选', () => {
    const { showHistory, resetFilters } = vm.runInNewContext(
        part(view, 'function resetFilters', 'function dateRange') + '\n({ showHistory, resetFilters })',
        { refreshView() {} }
    );
    const state = { statusView: true, detailKey: '7:42', offset: 30, restaurant: {}, from: {}, through: {} };
    showHistory(state, 7);
    assert.equal(state.history, true);
    assert.equal(state.statusView, false);
    assert.equal(state.detailKey, null);
    assert.equal(state.offset, 0);
    assert.equal(state.restaurant.value, '7');
    resetFilters(state);
    assert.equal(state.history, false);
    assert.equal(state.statusView, false);
    assert.equal(state.restaurant.value, '');

    const css = fs.readFileSync(path.join(__dirname, '../src/index.js'), 'utf8');
    assert.match(css, /\.sc-restaurant-status-view > \.sc-restaurant-table-wrap\s*\{\s*display: none/);
    assert.match(css, /\.sc-restaurant-status-view > \.sc-restaurant-summaries[^{}]*\{\s*display: block/);
    assert.match(css, /\.sc-restaurant-history \.sc-restaurant-overview-only\s*\{\s*display: none/);
});

test('餐馆收益统计接入页面功能开关并默认关闭', () => {
    const config = fs.readFileSync(path.join(__dirname, '../src/features/pageModuleConfig.js'), 'utf8');
    const stats = fs.readFileSync(path.join(__dirname, '../src/features/restaurantStats.js'), 'utf8');
    const observer = fs.readFileSync(path.join(__dirname, '../src/features/pageObserver.js'), 'utf8');
    const index = fs.readFileSync(path.join(__dirname, '../src/index.js'), 'utf8');
    assert.match(config, /isPageModuleEnabled = \(key, defaultEnabled = true\)/);
    assert.match(stats, /window\.isPageModuleEnabled\(MODULE_KEY, false\)/);
    assert.match(stats, /setEnabled: refreshEnabled/);
    assert.match(observer, /window\.isPageModuleEnabled\('restaurantStats', false\)/);
    assert.match(index, /key: 'restaurantStats', label: '餐馆收益统计', defaultEnabled: false/);
    assert.match(index, /window\.SC_Modules\?\.restaurantStats\?\.setEnabled\?\./);
});

test('首次点击默认关闭的餐馆开关即可启用，后续点击与已保存状态一致', () => {
    let stored = JSON.stringify({ restaurantStock: false });
    const calls = [];
    const window = { SC_Modules: { restaurantStats: { setEnabled() {
        calls.push(window.isPageModuleEnabled('restaurantStats', false));
    } } } };
    const context = {
        window, registerExportInfo() {},
        localStorage: {
            getItem: () => stored,
            setItem(key, value) {
                assert.equal(key, 'SC_PageActions_Settings');
                stored = value;
            }
        },
        document: { createElement: () => ({ dataset: {}, style: {}, closest: () => null }) },
        refreshPageActionToggles() {}, refreshRestaurantStatsEntry() {},
        closeRestaurantMenu() {}, content: {}
    };
    const toggle = vm.runInNewContext([
        part('features/pageModuleConfig.js', '(function ()', '})();') + '})();',
        part('index.js', 'const createPageActionToggle =', '// 聊天输入框扩大高度配置'),
        "createPageActionToggle('restaurantStats', '餐馆收益统计', false)"
    ].join('\n'), context);
    assert.match(toggle.textContent, /已禁用/);
    assert.equal(window.isPageModuleEnabled('restaurantStats', false), false);
    assert.equal(window.isPageModuleEnabled('autoPricing'), true);
    for (const enabled of [true, false, true]) {
        toggle.onclick({ stopPropagation() {} });
        assert.deepEqual(JSON.parse(stored), { restaurantStock: false, restaurantStats: enabled });
    }
    assert.deepEqual(calls, [true, false, true]);
});

test('关闭期间只保留当前公司的最新建筑目录，重新开启不补存营业记录', async () => {
    let enabled = false;
    const writes = [];
    const context = {
        window: { isPageModuleEnabled: () => enabled, addEventListener() {} },
        subscribeRestaurantCapture(fn) { context.receive = fn; },
        refreshRestaurantCapture() {}, clearTimeout, refresh() {},
        destroy() {}, destroyPage() {}, getPageBuildingId: () => null,
        saveRestaurantBuildings: async (scope, data) => { writes.push([scope, data]); },
        saveRestaurantRuns: async () => { writes.push('runs'); },
        nextRestaurantRead: async () => ({ wakeAt: Infinity })
    };
    const api = vm.runInNewContext([
        part(view, 'const ownerScope =', 'function element('),
        part(view, 'function refreshEnabled()', 'function createView('),
        '({ refreshEnabled, wait: () => work })'
    ].join('\n'), context);
    const first = { realmId: 0, companyId: 1 };
    const owner = { realmId: 0, companyId: 2 };
    context.receive({ type: 'identity', owner: first });
    context.receive({ type: 'buildings', owner: first, data: [1] });
    context.receive({ type: 'identity', owner });
    enabled = true;
    api.refreshEnabled();
    await api.wait();
    assert.deepEqual(writes, []);
    enabled = false;
    api.refreshEnabled();
    context.receive({ type: 'buildings', owner, data: [2] });
    context.receive({ type: 'buildings', owner, data: [3] });
    context.receive({ type: 'runsEnd', owner, data: [{}] });
    await api.wait();
    assert.deepEqual(writes, []);
    enabled = true;
    api.refreshEnabled();
    api.refreshEnabled();
    await api.wait();
    assert.deepEqual(writes, [['0:2:', [3]]]);

    // 在异步队列开始处理目录前关闭并重新打开，不能丢失该目录或重复保存。
    context.receive({ type: 'buildings', owner, data: [4] });
    enabled = false;
    api.refreshEnabled();
    enabled = true;
    api.refreshEnabled();
    await api.wait();
    assert.deepEqual(writes, [['0:2:', [3]], ['0:2:', [4]]]);
});

test('结算先于建筑快照更新时保留店名，不把状态不明的餐馆当成未营业', () => {
    const render = vm.runInNewContext(part(view, 'function renderSummary', 'function detailsButton') +
        '\nrenderSummary', {
        element: (tag, text) => ({
            text, children: [],
            get childElementCount() { return this.children.length; },
            append(node) { this.children.push(node); },
            prepend(node) { this.children.unshift(node); }
        })
    });
    const item = { name: '餐馆 A', latest: { startedAt: 100 }, snapshot: { startedAt: 100, requestedAt: 110 } };
    assert.deepEqual(render({}, item, 200).children.map(node => node.text), ['餐馆 A', '暂无运营信息']);
    item.snapshot.startedAt = null;
    assert.deepEqual(render({}, item, 200).children.map(node => node.text), ['餐馆 A', '未营业']);
});

test('收支明细使用当轮取用和退回金额，实际消耗与利润所用结算成本各自保留', () => {
    const row = settle({ revenue: 1000, wages: 100, foodTaken: 600, foodReturned: 150, foodConsumed: 450, cogs: 460 });
    const details = metrics(row);
    assert.equal(details['取用食材'], 600);
    assert.equal(details['退回食材'], 150);
    assert.equal(details['实际食材成本'], 450);
    assert.equal(row.profit, 440);
    assert.equal(metrics(settle({ cogs: 460 }))['实际食材成本'], 460);
});

test('CSV 中的原文保留引号并阻止公式执行，负数收益仍可计算', () => {
    assert.equal(api.csvField('=1,"2"'), '"\'=1,""2"""');
    assert.equal(api.csvField(-10), '"-10"');
    for (const text of ['-32.5%', ' +1', '\t@x', '\n=1', '-2+2']) {
        assert.equal(api.csvField(text), '"\'' + text + '"');
    }
});

test('亏损结算导出 17 列，成本利润率为可计算的负百分比，评价不变', () => {
    const row = settle({ menuPrice: 100, revenue: 900, cogs: 1000, wages: 250, foodTaken: 1400,
        foodConsumed: 1000, foodReturned: 400, rating: 0.25, newRating: 1.125, occupancy: 0.4,
        review: '测试评语' });
    const fields = api.csvRow(row).split(',');
    assert.equal(fields.length, 17);
    assert.deepEqual(fields.slice(2, 9), ['"100"', '"-350"', '"0.875"', '"40%"', '"0.25"',
        '"1.125"', '"测试评语"']);
    assert.deepEqual(fields.slice(-3), ['"250"', '"-29.166667"', '"-28%"']);
    assert.equal(api.csvRow(settle({})).split(',').at(-1), '""');
});

const restaurant = (buildingId, extra) => ({ active: true, buildingId, cycles: [], ...extra });
const now = 100_000_000;
const interval = 300_000;
const cycle = (due, attempts = 0) => ({
    startedAt: due - 43_200_000 - 30_000, retryAt: 0, attempts
});

test('首次补读要求真实目录，跳过已有数据、空占位、已尝试、游戏正在读取和已拆除餐馆', () => {
    const items = [restaurant(1, { latest: {} }), restaurant(2, { openRun: {} }),
        restaurant(3, { historyEmpty: true }), restaurant(4, { initialReadAt: now - interval }),
        restaurant(5, { active: false }), restaurant(6), restaurant(7)];
    const skip = new Set([6]);
    const times = new Map(items.map(item => [item.buildingId, now + 5000]));
    assert.equal(api.planRestaurantRead(items, skip, 0, null, now).wakeAt, Infinity);
    const plan = api.planRestaurantRead(items, skip, 0, times, now);
    assert.equal(plan.candidate.buildingId, 7);
    assert.equal(plan.wakeAt, now + 5000);
    assert.equal(api.planRestaurantRead(items, skip, now + interval, times, now).wakeAt, now + interval);
});

test('新餐馆独立等待，旧缓存中的餐馆不能替本页真实目录领取请求', () => {
    const items = [restaurant(1), restaurant(2), restaurant(3)];
    const times = new Map([[2, now + 5000], [3, now + 1000]]);
    const plan = api.planRestaurantRead(items, new Set(), 0, times, now);
    assert.equal(plan.candidate.buildingId, 3);
    assert.equal(plan.wakeAt, now + 1000);
    times.delete(3);
    assert.equal(api.planRestaurantRead(items, new Set(), 0, times, now).wakeAt, now + 5000);
});

test('保留下一次结算的读取机会，空占位不妨碍正常结算，旧周期不追加第三次读取', () => {
    const skip = new Set();
    const first = restaurant(1);
    const times = new Map([[1, 0], [4, 0]]);
    for (const due of [now - 10, now, now + interval - 1]) {
        const dueSoon = restaurant(2, { historyEmpty: true, initialReadAt: now - interval, cycles: [cycle(due)] });
        const plan = api.planRestaurantRead([first, dueSoon], skip, 0, times, now);
        assert.equal(plan.candidate.buildingId, 2);
        assert.equal(plan.wakeAt, due);
    }
    const later = restaurant(3, { cycles: [cycle(now + interval)] });
    assert.equal(api.planRestaurantRead([first, later], skip, 0, times, now).candidate, first);
    const exhausted = restaurant(4, { cycles: [cycle(now, 2)] });
    assert.equal(api.planRestaurantRead([exhausted], skip, 0, times, now).wakeAt, Infinity);
});
