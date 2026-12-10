const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '../src/features/resourceMarketHandler.js'), 'utf8')
    .replace(/^import .*;\r?\n/gm, '');
const routerSource = fs.readFileSync(path.join(__dirname, '../src/features/pageObserver.js'), 'utf8');
const compatibilitySource = ['src/constants/buildingMap.js', 'src/features/constantsData.js']
    .map(name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8')
        .replace(/^import .*;\r?\n/gm, '').replace(/export (const|function) /g, '$1 ')).join('\n');
const compatibility = vm.runInNewContext(compatibilitySource + '\n({ normalizeBuildingKind, normalizeConstantsBuildingIds });');
const legacyCodes = [...'abcdefghijklmnopqrsx1234567890AB CDEFGHLMTO PQRSWYtuvyzI'.replaceAll(' ', '')];

function constantsFixture(legacy = false) {
    const key = id => legacy ? legacyCodes[id - 1] : id;
    const sales = { 4: [102], 18: [117], 22: [53, 54], 31: [11], 32: [91], 33: [24],
        37: [3, 124], 38: [60], 49: [146], 50: [67, 144, 150], 53: [153], 54: [151, 155] };
    if (!legacy) { delete sales[18]; delete sales[32]; }
    const salaries = Object.fromEntries(legacyCodes.map((_, index) => [key(index + 1), 1]));
    salaries[key(50)] = .7; salaries[key(22)] = 1.1; salaries[key(37)] = .4;
    return { sourceSchema: legacy ? 'split-bundle-v1' : 'split-bundle-buildings-v2',
        timestamp: '2026-12-08T00:00:00Z',
        data: { SALES: Object.fromEntries(Object.entries(sales).map(([id, ids]) => [key(Number(id)), ids])), AVERAGE_SALARY: 100 },
        buildingsSalaryModifier: salaries, constantsResources: { 150: { dbLetter: 150, producedAt: key(51) }, 53: { dbLetter: 53, producedAt: key(21) } } };
}

// 只模拟模块使用的 DOM 接口；Observer 和 Worker 可手动推进，覆盖返回顺序与缓存渲染。
function harness({ profit = true, message = false, cached = true, resourceId = 150, auto = false, buildings = [] } = {}) {
    const h = { now: 0, nextId: 0, frames: new Map(), timers: new Map(), observers: [], jobs: [], requests: [],
        settings: { marketProfit: profit, marketMessageIcon: message }, store: new Map() };
    class Element {
        constructor(tag) {
            this.tagName = tag.toUpperCase(); this.children = []; this.parentElement = null;
            this.attrs = new Map(); this.style = {}; this.dataset = {}; this.handlers = new Map();
            this.value = ''; this.id = ''; this._html = ''; this.nodeType = 1;
            const classes = new Set();
            this.classList = { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) };
        }
        get isConnected() { return this === h.document || !!this.parentElement?.isConnected; }
        get offsetParent() { return this.isConnected ? this.parentElement : null; }
        get firstElementChild() { return this.children[0] || null; }
        get nextElementSibling() { const a = this.parentElement?.children || []; return a[a.indexOf(this) + 1] || null; }
        get previousElementSibling() { const a = this.parentElement?.children || []; return a[a.indexOf(this) - 1] || null; }
        get textContent() { return this._html + this.children.map(node => node.textContent).join(''); }
        set textContent(text) { this.innerHTML = String(text); }
        get innerHTML() { return this._html; }
        set innerHTML(text) { for (const child of this.children) child.parentElement = null; this.children = []; this._html = text; }
        setAttribute(name, value) { this.attrs.set(name, String(value)); if (name === 'id') this.id = String(value); }
        getAttribute(name) { return name === 'id' ? this.id || null : this.attrs.get(name) ?? null; }
        hasAttribute(name) { return this.getAttribute(name) !== null; }
        removeAttribute(name) { this.attrs.delete(name); }
        appendChild(node) { node.remove(); node.parentElement = this; this.children.push(node); return node; }
        insertBefore(node, next) { node.remove(); node.parentElement = this; this.children.splice(this.children.indexOf(next), 0, node); return node; }
        remove() { if (this.parentElement) { const a = this.parentElement.children; a.splice(a.indexOf(this), 1); this.parentElement = null; } }
        contains(node) { return node === this || this.children.some(child => child.contains(node)); }
        matches(selector) {
            const tag = selector.match(/^[a-z]+/i)?.[0];
            if (tag && this.tagName !== tag.toUpperCase()) return false;
            const id = selector.match(/#([\w-]+)/)?.[1];
            if (id && this.id !== id) return false;
            const cls = selector.match(/\.([\w-]+)/)?.[1];
            if (cls && !this.classList.contains(cls)) return false;
            if (selector.includes(':first-child') && this.parentElement?.children[0] !== this) return false;
            for (const match of selector.matchAll(/\[([\w-]+)(?:(\*?=)"([^"]*)")?\]/g)) {
                const value = this.getAttribute(match[1]);
                if (value === null || match[2] === '=' && value !== match[3] || match[2] === '*=' && !value.includes(match[3])) return false;
            }
            return true;
        }
        querySelectorAll(selector) {
            const parts = selector.trim().split(/\s+/);
            const all = [];
            const visit = node => { for (const child of node.children) { all.push(child); visit(child); } };
            visit(this);
            return all.filter(node => {
                if (!node.matches(parts.at(-1))) return false;
                let ancestor = node.parentElement;
                for (let i = parts.length - 2; i >= 0; i--) {
                    while (ancestor && !ancestor.matches(parts[i])) ancestor = ancestor.parentElement;
                    if (!ancestor) return false;
                    ancestor = ancestor.parentElement;
                }
                return true;
            });
        }
        querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
        closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector) || null; }
        addEventListener(type, handler) { if (!this.handlers.has(type)) this.handlers.set(type, new Set()); this.handlers.get(type).add(handler); }
        removeEventListener(type, handler) { this.handlers.get(type)?.delete(handler); }
        scrollIntoView() {}
    }
    h.el = tag => new Element(tag);
    h.document = h.el('document');
    h.document.head = h.document.appendChild(h.el('head'));
    h.document.body = h.document.appendChild(h.el('body'));
    h.document.createElement = h.el;
    h.document.getElementById = id => h.document.querySelector('#' + id);
    h.location = {};
    h.navigate = url => { const parsed = new URL(url, 'https://www.simcompanies.com'); h.location.href = parsed.href; h.location.pathname = parsed.pathname; };
    h.navigate('/market/resource/' + resourceId + '/');
    h.makeRow = (quality = 0, price = 100) => {
        const row = h.el('tr');
        row.setAttribute('aria-label', 'market order, price $' + price + ', quantity 1000, quality ' + quality + ', offered by company Test');
        const seller = row.appendChild(h.el('td'));
        const company = seller.appendChild(h.el('section')).appendChild(h.el('div'));
        const link = company.appendChild(h.el('a')); link.setAttribute('href', '/company/0/Test/');
        company.appendChild(h.el('div')).appendChild(h.el('span')).textContent = 'Test';
        for (let i = 0; i < 3; i++) row.appendChild(h.el('td'));
        return row;
    };
    h.mount = () => {
        const root = h.el('main');
        const form = root.appendChild(h.el('div')).appendChild(h.el('div')).appendChild(h.el('form'));
        const input = form.appendChild(h.el('input')); input.setAttribute('name', 'quantity'); input.value = '0';
        const tbody = root.appendChild(h.el('table')).appendChild(h.el('tbody'));
        const row = tbody.appendChild(h.makeRow());
        return { root, form, input, tbody, row };
    };
    h.view = h.mount(); h.document.body.appendChild(h.view.root);
    h.store.set('SC_PageActions_Settings', JSON.stringify(h.settings));
    h.store.set('SimcompaniesConstantsData', JSON.stringify(constantsFixture()));
    if (auto) h.store.set('sc_building_level_mode', 'auto');
    h.cache = () => h.store.set('SimcompaniesRetailCalculation_0', JSON.stringify({economyState: 0, saleBonus: 0, adminBonus: 0, salesModifier: 0, recreationBonus: 0, buildings}));
    if (cached) h.cache();
    const timer = (callback, delay = 0, repeat = false) => { const id = ++h.nextId; h.timers.set(id, {callback, at: h.now + delay, delay, repeat}); return id; };
    class Observer {
        constructor(callback) { this.callback = callback; this.target = null; h.observers.push(this); }
        observe(target, options) { this.target = target; this.options = options; }
        disconnect() { this.target = null; }
    }
    class Worker {
        constructor() { h.worker = this; }
        postMessage(job) { h.jobs.push(structuredClone(job)); }
    }
    const enabled = key => h.settings[key] !== false;
    h.fetchOriginal = async () => { throw new Error('不应主动请求网络'); };
    h.context = vm.createContext({ document: h.document, location: h.location, console,
        window: { innerWidth: 1280, isPageModuleEnabled: enabled, fetch(...args) {
            h.requests.push({url: args[0], method: args[1]?.method});
            return h.fetchOriginal(...args);
        } },
        isPageModuleEnabled: enabled,
        localStorage: { getItem: key => h.store.get(key) ?? null, setItem: (key, value) => h.store.set(key, value) },
        state: {SCXXCS: 0, PROFIT_PER_BUILDING_LEVEL: 370, RETAIL_ADJUSTMENT: {}},
        normalizeBuildingKind: compatibility.normalizeBuildingKind,
        Date: class extends Date { static now() { return h.now; } },
        DM: () => false, registerExportInfo() {}, executiveCustomButton: {show() {}},
        Blob: class {}, URL: {createObjectURL: () => 'blob:test'}, Worker, MutationObserver: Observer,
        XMLHttpRequest: class extends EventTarget {
            open(method, url) { this.method = method; this.url = url; }
            send(body) { this.sentBody = body; h.requests.push({url: this.url, method: this.method}); }
        },
        requestAnimationFrame: callback => { const id = ++h.nextId; h.frames.set(id, callback); return id; },
        cancelAnimationFrame: id => h.frames.delete(id),
        setTimeout: (callback, delay) => timer(callback, delay), clearTimeout: id => h.timers.delete(id),
        setInterval: (callback, delay) => timer(callback, delay, true), clearInterval: id => h.timers.delete(id)
    });
    vm.runInContext('(function () {' + source + '})();', h.context);
    h.module = h.context.window.SC_Modules.ResourceMarketHandler;
    h.flush = () => {
        for (let count = 0; h.frames.size; count++) {
            assert.ok(count < 20, '帧回调不应形成循环');
            const callbacks = [...h.frames.values()]; h.frames.clear();
            callbacks.forEach(callback => callback());
        }
    };
    h.advance = delta => {
        const end = h.now + delta;
        while (true) {
            const entry = [...h.timers].filter(([, value]) => value.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
            if (!entry) break;
            const [id, value] = entry; h.now = value.at; h.timers.delete(id);
            if (value.repeat) h.timers.set(id, {...value, at: h.now + value.delay});
            value.callback();
        }
        h.now = end; h.flush();
    };
    h.notify = (target, {type = 'childList', addedNodes = [], removedNodes = [], attributeName} = {}) => {
        for (const observer of [...h.observers]) {
            if (!observer.target || !(observer.target === target || observer.options.subtree && observer.target.contains(target))) continue;
            if (type === 'attributes' && (!observer.options.attributes || !observer.options.attributeFilter.includes(attributeName))) continue;
            observer.callback([{target, type, addedNodes, removedNodes, attributeName}]);
        }
        h.flush();
    };
    h.reply = (index = h.jobs.length - 1) => {
        h.worker.onmessage({data: h.jobs[index].orders.map(order => ({rowId: order.rowId, maxProfit: order.quality + 1, selltime: 3600}))});
        h.advance(80);
    };
    h.init = () => { h.module.init(h.location.pathname.match(/resource\/(\d+)/)[1]); h.flush(); };
    h.router = () => { vm.runInContext(routerSource, h.context); h.advance(0); };
    h.profits = () => h.document.querySelectorAll('td.auto-profit-info');
    return h;
}

function autoSelectHarness({ lowerQuality = false, currentQuality = 0 } = {}) {
    const h = harness();
    h.settings.autoSelectBestMarketRow = true;
    h.store.set('SC_PageActions_Settings', JSON.stringify(h.settings));
    const dropdown = h.view.form.appendChild(h.el('div'));
    const button = dropdown.appendChild(h.el('button')); button.id = 'quality-selection';
    h.qualitySpan = button.appendChild(h.el('span')); h.qualitySpan.textContent = String(currentQuality);
    button.click = () => {};
    const menu = dropdown.appendChild(h.el('ul')); menu.classList.add('dropdown-menu');
    h.allOption = menu.appendChild(h.el('li')).appendChild(h.el('a')); h.allOption.textContent = 'All';
    h.allOption.click = () => { h.qualitySpan.textContent = '0'; };
    const option = menu.appendChild(h.el('li')).appendChild(h.el('a')); option.textContent = '8';
    option.click = () => { h.qualitySpan.textContent = '8'; };
    h.clicks = [];
    let orderId = 0;
    const root = {stateNode: {}};
    root.stateNode.current = root;
    h.makeSelectableRow = quality => {
        const row = h.makeRow(quality);
        row.gameOrderId = ++orderId;
        row.__reactFiber$test = {return: {memoizedProps: {get order() { return h.orderFor(row); }}, return: root}};
        row.focus = () => {};
        row.click = () => { h.clicks.push(row); h.view.input.value = '1000'; };
        return row;
    };
    h.view.row.remove();
    h.view.row = h.view.tbody.appendChild(h.makeSelectableRow(8));
    if (lowerQuality) h.lowerRow = h.view.tbody.appendChild(h.makeSelectableRow(0));
    // 模拟表格已提交的 React props。需要错开原生数据和 DOM 更新时间的用例可分别指定这两个值。
    h.orderFor = row => {
        const [, price, units, q] = row.getAttribute('aria-label').match(/price \$([\d.]+), quantity (\d+), quality (\d+)/);
        return {id: row.gameOrderId, kind: h.orderKind ?? 150,
            seller: {id: h.sellerIdFor?.(row) ?? 6002108 + row.gameOrderId},
            price: Number(price), quantity: Number(units), quantityConsideringDecay: Number(units), quality: Number(q)};
    };
    const book = {
        resourceConstant: {dbLetter: 150},
        get quantity() { return h.nativeQuantity ?? Number(h.view.input.value); },
        get limitQuality() { return Number(h.qualitySpan.textContent); },
        get resourceData() { return h.gameOrders ?? h.view.tbody.querySelectorAll('tr[aria-label]').map(h.orderFor); },
        get ordersToConsider() { return this.resourceData.filter(order => order.quality >= this.limitQuality).sort((a, b) => a.price - b.price); },
        onOrderSelected(quantity) { h.view.input.value = String(quantity); if (h.nativeQuantity != null) h.nativeQuantity = quantity; }
    };
    h.book = book;
    h.view.tbody.__reactFiber$test = {return: {memoizedProps: book, return: root}};
    h.take = async (quantity, amountBought, maxPrice = 100) => {
        h.view.input.value = String(quantity);
        h.fetchOriginal = async () => ({ok: true, clone: () => ({json: async () => ({amountBought})})});
        await h.context.window.fetch('/api/v2/market-order/take/', {
            method: 'POST', body: JSON.stringify({resource: 150, quantity, quality: book.limitQuality, maxPrice})
        });
        await new Promise(setImmediate); // 让 fetch 克隆体读完，再推进模拟的 React 更新和时钟。
        h.view.input.value = String(quantity - amountBought);
    };
    return h;
}

test('按订单语义及公司链接识别表格，不依赖 CSS 名称或 div 层数', () => {
    const h = harness(); h.init(); h.reply();
    assert.equal(h.profits().length, 1);
    assert.match(h.profits()[0].textContent, /3600\.00/);
});

test('缓存渲染的高品质新行无需市场 GET 即可计算', () => {
    const h = harness(); h.init(); h.reply();
    const row = h.view.tbody.appendChild(h.makeRow(8));
    h.notify(h.view.tbody, {addedNodes: [row]}); h.reply();
    assert.equal(h.profits().length, 2);
    assert.match(row.querySelector('td.auto-profit-info').textContent, /32400\.00/);
});

test('替换 tbody 后恢复利润，并拒绝旧表格的 Worker 结果', () => {
    const h = harness(); h.init();
    const old = h.view.tbody;
    const tbody = h.el('tbody'); const row = tbody.appendChild(h.makeRow(8));
    old.parentElement.appendChild(tbody); const table = old.parentElement; old.remove();
    h.notify(table, {addedNodes: [tbody], removedNodes: [old]});
    h.reply(0); assert.equal(h.profits().length, 0);
    h.reply(1); assert.match(row.querySelector('td.auto-profit-info').textContent, /32400\.00/);
});

test('单元格重建时复用有效结果恢复显示，不重复派发 Worker', () => {
    const h = harness(); h.init(); h.reply();
    const td = h.view.row.querySelector('td.auto-profit-info'); td.remove();
    h.notify(h.view.row, {removedNodes: [td]});
    assert.equal(h.profits().length, 1);
    assert.equal(h.jobs.length, 1);
});

test('清空利润列内部或文字后恢复显示，不重复计算', () => {
    const h = harness(); h.init(); h.reply();
    const td = h.profits()[0];
    const old = td.querySelector('span'); td.innerHTML = '';
    h.notify(td, {removedNodes: [old]});
    assert.match(td.textContent, /3600\.00/);
    const span = td.querySelector('span'); span.textContent = '';
    h.notify(span, {removedNodes: [{nodeType: 3}]});
    assert.match(td.textContent, /3600\.00/);
    assert.equal(h.jobs.length, 1);
});

test('订单原地更新会重新计算，旧在途结果不会覆盖新订单', () => {
    const h = harness(); h.init();
    h.view.row.setAttribute('aria-label', h.makeRow(8).getAttribute('aria-label'));
    h.notify(h.view.row, {type: 'attributes', attributeName: 'aria-label'});
    h.reply(0); assert.equal(h.profits().length, 0);
    h.reply(1); assert.match(h.profits()[0].textContent, /32400\.00/);
});

test('购买后只移除 DOM 行，也会更新空列表且不主动发 GET', () => {
    const h = harness(); h.init(); h.reply();
    h.view.row.remove(); h.notify(h.view.tbody, {removedNodes: [h.view.row]});
    assert.equal(h.profits().length, 0);
    assert.match(h.document.getElementById('sc-sim-content').innerHTML, /暂无订单数据/);
    assert.equal(h.jobs.length, 1);
});

test('游戏保留原订单时不擅自移除行、不重复计算', () => {
    const h = harness(); h.init(); h.reply();
    h.notify(h.view.tbody, {addedNodes: [h.el('tr')]});
    assert.equal(h.view.row.isConnected, true);
    assert.equal(h.jobs.length, 1);
});

test('空表格恢复缓存订单后继续计算', () => {
    const h = harness(); h.init(); h.reply();
    h.view.row.remove(); h.notify(h.view.tbody, {removedNodes: [h.view.row]});
    const next = h.view.tbody.appendChild(h.makeRow(10));
    h.notify(h.view.tbody, {addedNodes: [next]}); h.reply();
    assert.equal(h.profits().length, 1);
    assert.match(h.profits()[0].textContent, /39600\.00/);
});

test('切换商品先初始化后替换页面时，恢复新表格和唯一面板', () => {
    const h = harness(); h.init(); h.reply();
    h.navigate('/market/resource/151/'); h.init();
    const old = h.view; h.view = h.mount(); old.root.remove(); h.document.body.appendChild(h.view.root);
    h.notify(h.document.body, {removedNodes: [old.root], addedNodes: [h.view.root]}); h.reply();
    assert.equal(h.profits().length, 1);
    assert.equal(h.document.querySelectorAll('#sc-sim-content').length, 1);
    assert.equal(h.jobs.at(-1).orders[0].resourceId, '151');
});

test('替换为空 tbody 时清除旧汇总，缓存订单稍后出现可恢复', () => {
    const h = harness(); h.init(); h.reply();
    const old = h.view.tbody; const table = old.parentElement;
    const tbody = table.appendChild(h.el('tbody')); old.remove();
    h.notify(table, {removedNodes: [old], addedNodes: [tbody]});
    assert.match(h.document.getElementById('sc-sim-content').innerHTML, /暂无订单数据/);
    const placeholder = tbody.appendChild(h.el('tr'));
    const row = tbody.appendChild(h.makeRow(8));
    h.notify(tbody, {addedNodes: [placeholder, row]}); h.reply();
    assert.match(row.querySelector('td.auto-profit-info').textContent, /32400\.00/);
    assert.equal(h.document.querySelectorAll('#sc-sim-content').length, 1);
});

test('数量输入框被替换后解除旧绑定，并绑定新输入框', () => {
    const h = harness(); h.init(); h.reply();
    const old = h.view.input; old.remove();
    const next = h.view.form.appendChild(h.el('input')); next.setAttribute('name', 'quantity');
    h.notify(h.view.form, {removedNodes: [old], addedNodes: [next]});
    assert.equal(old.handlers.get('input')?.size, 0);
    assert.equal(next.handlers.get('input')?.size, 1);
    assert.equal([...h.timers.values()].filter(timer => timer.repeat).length, 1);
});

test('重复初始化和离页清理不累积 Observer、输入监听及定时器', () => {
    const h = harness(); h.init(); h.reply(); h.init(); h.reply();
    assert.equal(h.observers.filter(observer => observer.target).length, 2);
    assert.equal(h.view.input.handlers.get('input').size, 1);
    assert.equal(h.document.handlers.get('click').size, 1);
    assert.equal(h.document.handlers.get('keydown').size, 1);
    h.module.destroy();
    assert.equal(h.observers.filter(observer => observer.target).length, 0);
    assert.equal(h.view.input.handlers.get('input').size, 0);
    assert.equal(h.document.handlers.get('click').size, 0);
    assert.equal(h.document.handlers.get('keydown').size, 0);
    assert.equal(h.frames.size, 0); assert.equal(h.timers.size, 0);
    assert.equal(h.profits().length, 0);
    assert.equal(h.view.row.style.outline, '');
    assert.equal(h.view.row.style.outlineOffset, '');
    assert.equal(h.view.row.style.boxShadow, '');
    h.reply(); assert.equal(h.profits().length, 0);
});

test('切到非零售商品后，旧 Worker 回包不重新绑定输入或启动定时器', () => {
    const h = harness(); h.init();
    h.navigate('/market/resource/1/'); h.init();
    assert.equal(h.view.input.handlers.get('input')?.size, 0);
    assert.equal(h.timers.size, 0);

    h.reply(0);
    assert.equal(h.view.input.handlers.get('input')?.size, 0);
    assert.equal(h.timers.size, 0);
    assert.equal(h.frames.size, 0);
    assert.equal(h.profits().length, 0);
});

test('自动切品质后直接复用缓存订单，无需 API 时间戳变化也会选中', () => {
    const h = autoSelectHarness(); h.init(); h.reply();
    h.advance(1200);
    assert.equal(h.qualitySpan.textContent, '8');
    assert.equal(h.clicks.length, 1);
    assert.equal(h.clicks[0], h.view.row);
    assert.equal(h.store.has('market_all_0_150'), false);
    h.advance(1000);
    assert.equal(h.clicks.length, 1);
});

test('自动选中等待筛选及全部当前行计算完成，不点击旧列表或只算完一部分的列表', () => {
    const h = autoSelectHarness({lowerQuality: true}); h.init(); h.reply(); h.advance(700);
    assert.equal(h.qualitySpan.textContent, '8');
    h.store.set('market_all_0_150', JSON.stringify({timestamp: 1}));
    h.advance(1800);
    assert.equal(h.clicks.length, 0);

    const previous = h.view.tbody; const table = previous.parentElement; previous.remove();
    const tbody = table.appendChild(h.el('tbody'));
    const first = tbody.appendChild(h.makeSelectableRow(8));
    const best = tbody.appendChild(h.makeSelectableRow(10));
    const menu = h.document.getElementById('quality-selection').parentElement.querySelector('.dropdown-menu');
    const option = menu.appendChild(h.el('li')).appendChild(h.el('a'));
    option.textContent = '10';
    option.click = () => { h.qualitySpan.textContent = '10'; };
    const clickBest = best.click;
    best.click = () => { assert.equal(h.qualitySpan.textContent, '10'); clickBest(); };
    h.notify(table, {removedNodes: [previous], addedNodes: [tbody]});
    h.advance(600);
    assert.equal(h.clicks.length, 0);
    const job = h.jobs.at(-1);
    h.worker.onmessage({data: [{rowId: job.orders[0].rowId, maxProfit: 9, selltime: 3600}]});
    h.advance(600);
    assert.ok(first.__profitData);
    assert.equal(h.clicks.length, 0);
    h.reply(); h.advance(1600);
    assert.equal(h.qualitySpan.textContent, '10');
    assert.equal(h.clicks.length, 0);
    first.remove(); h.notify(tbody, {removedNodes: [first]}); h.advance(600);
    assert.equal(h.clicks.length, 1);
    assert.equal(h.clicks[0], best);
});

test('品质已匹配时继续直接选中最佳订单', () => {
    const h = autoSelectHarness({currentQuality: 8}); h.init(); h.reply(); h.advance(700);
    assert.equal(h.clicks.length, 1);
    assert.equal(h.clicks[0], h.view.row);
});

test('自动选中后出现更高时利润订单会替换选择', () => {
    const h = autoSelectHarness(); h.init(); h.reply(); h.advance(1200);
    assert.equal(h.clicks.length, 1);
    assert.equal(h.view.input.value, '1000');
    const better = h.makeSelectableRow(8);
    better.setAttribute('aria-label', better.getAttribute('aria-label').replace('$100', '$80'));
    h.view.tbody.appendChild(better);
    h.notify(h.view.tbody, {addedNodes: [better]});
    const job = h.jobs.at(-1);
    h.worker.onmessage({data: [{rowId: job.orders[0].rowId, maxProfit: 20, selltime: 3600}]});
    h.advance(1800);
    assert.equal(h.clicks.length, 2);
    assert.equal(h.clicks[1], better);
    h.advance(2000);
    assert.equal(h.clicks.length, 2);
});

test('新高利润订单必须先完成品质切换，再点击订单', () => {
    const h = autoSelectHarness({currentQuality: 8});
    const events = [];
    const button = h.document.getElementById('quality-selection');
    button.click = () => events.push('open-quality-menu');
    const menu = button.parentElement.querySelector('.dropdown-menu');
    const option10 = menu.appendChild(h.el('li')).appendChild(h.el('a'));
    option10.textContent = '10';
    option10.click = () => {
        events.push('quality-10-selected');
        h.qualitySpan.textContent = '10';
        h.view.row.remove();
        h.notify(h.view.tbody, {removedNodes: [h.view.row]});
    };
    h.init(); h.reply(); h.advance(1200);
    events.length = 0;
    const better = h.view.tbody.appendChild(h.makeSelectableRow(10));
    better.setAttribute('aria-label', better.getAttribute('aria-label').replace('$100', '$80'));
    better.click = () => { events.push('order-clicked'); h.clicks.push(better); h.view.input.value = '1000'; };
    h.notify(h.view.tbody, {addedNodes: [better]});
    const job = h.jobs.at(-1);
    h.worker.onmessage({data: [{rowId: job.orders[0].rowId, maxProfit: 20, selltime: 3600}]});
    h.advance(1800);
    assert.deepEqual(events, ['open-quality-menu', 'quality-10-selected', 'order-clicked']);
    assert.equal(h.qualitySpan.textContent, '10');
    assert.equal(h.clicks.length, 2);
});

test('自动选择不替换为相同或更低利润的新订单', () => {
    const h = autoSelectHarness({currentQuality: 8}); h.init(); h.reply(); h.advance(1200);
    for (const profit of [9, 4]) {
        const next = h.makeSelectableRow(8);
        next.setAttribute('aria-label', next.getAttribute('aria-label').replace('$100', '$' + (100 + profit)));
        h.view.tbody.appendChild(next); h.notify(h.view.tbody, {addedNodes: [next]});
        h.worker.onmessage({data: [{rowId: h.jobs.at(-1).orders[0].rowId, maxProfit: profit, selltime: 3600}]});
        h.advance(1600);
        assert.equal(h.clicks.length, 1);
    }
});

test('等待全部当前新订单计算完成再替换，不点击先返回的次优结果', () => {
    const h = autoSelectHarness({currentQuality: 8}); h.init(); h.reply(); h.advance(1200);
    const next = h.view.tbody.appendChild(h.makeSelectableRow(8));
    const best = h.view.tbody.appendChild(h.makeSelectableRow(8));
    next.setAttribute('aria-label', next.getAttribute('aria-label').replace('$100', '$90'));
    best.setAttribute('aria-label', best.getAttribute('aria-label').replace('$100', '$80'));
    h.notify(h.view.tbody, {addedNodes: [next, best]});
    const job = h.jobs.at(-1);
    h.worker.onmessage({data: [{rowId: job.orders[0].rowId, maxProfit: 10, selltime: 3600}]});
    h.advance(1600);
    assert.equal(h.clicks.length, 1);
    h.worker.onmessage({data: [{rowId: job.orders[1].rowId, maxProfit: 20, selltime: 3600}]});
    h.advance(1600);
    assert.equal(h.clicks.length, 2);
    assert.equal(h.clicks[1], best);
});

for (const action of ['input', 'click', 'keydown', 'button']) {
    test('更优订单等待点击期间，手动操作 ' + action + ' 取消替换', () => {
        const h = autoSelectHarness({currentQuality: 8}); h.init(); h.reply(); h.advance(1200);
        const better = h.view.tbody.appendChild(h.makeSelectableRow(8));
        better.setAttribute('aria-label', better.getAttribute('aria-label').replace('$100', '$80'));
        h.notify(h.view.tbody, {addedNodes: [better]});
        h.worker.onmessage({data: [{rowId: h.jobs.at(-1).orders[0].rowId, maxProfit: 20, selltime: 3600}]});
        h.advance(100);
        if (action === 'input') {
            h.view.input.value = '333';
            for (const handler of h.view.input.handlers.get('input')) handler({isTrusted: true});
        } else if (action === 'button') {
            const button = h.view.form.appendChild(h.el('button'));
            const icon = button.appendChild(h.el('span'));
            for (const handler of h.view.form.handlers.get('click')) handler({target: icon, isTrusted: true});
            h.view.input.value = '333';
        } else {
            // 游戏的订单 onKeyDown 不限制按键，方向键也可能选中当前订单。
            for (const handler of h.document.handlers.get(action)) handler({type: action, key: 'ArrowDown', target: h.view.row, isTrusted: true});
        }
        h.flush(); h.advance(1800);
        assert.equal(h.clicks.length, 1);
        assert.equal(h.view.input.value, action === 'input' || action === 'button' ? '333' : '1000');
    });
}

test('手动数量在等待切品质选单时不会被自动选择覆盖', () => {
    const h = autoSelectHarness({lowerQuality: true}); h.init(); h.reply(); h.advance(700);
    h.view.input.value = '333';
    for (const handler of h.view.input.handlers.get('input')) handler({isTrusted: true});
    h.lowerRow.remove(); h.notify(h.view.tbody, {removedNodes: [h.lowerRow]});
    h.advance(2000);
    assert.equal(h.clicks.length, 0);
    assert.equal(h.view.input.value, '333');
});

test('切到更高品质且缓存渲染更优订单时仍可替换自动选择', () => {
    const h = autoSelectHarness({currentQuality: 8}); h.init(); h.reply(); h.advance(1200);
    const menu = h.document.getElementById('quality-selection').parentElement.querySelector('.dropdown-menu');
    const option = menu.appendChild(h.el('li')).appendChild(h.el('a')); option.textContent = '10';
    option.click = () => {
        h.qualitySpan.textContent = '10';
        h.view.row.remove(); h.notify(h.view.tbody, {removedNodes: [h.view.row]});
    };
    const better = h.view.tbody.appendChild(h.makeSelectableRow(10));
    h.notify(h.view.tbody, {addedNodes: [better]}); h.reply(); h.advance(1800);
    assert.equal(h.clicks.length, 2);
    assert.equal(h.clicks[1], better);
    assert.equal(h.qualitySpan.textContent, '10');
});

test('更优订单等待点击期间关闭功能会取消替换', () => {
    const h = autoSelectHarness({currentQuality: 8}); h.init(); h.reply(); h.advance(1200);
    const better = h.view.tbody.appendChild(h.makeSelectableRow(8));
    better.setAttribute('aria-label', better.getAttribute('aria-label').replace('$100', '$80'));
    h.notify(h.view.tbody, {addedNodes: [better]});
    h.worker.onmessage({data: [{rowId: h.jobs.at(-1).orders[0].rowId, maxProfit: 20, selltime: 3600}]});
    h.advance(100);
    h.settings.autoSelectBestMarketRow = false;
    h.store.set('SC_PageActions_Settings', JSON.stringify(h.settings));
    h.advance(2000);
    assert.equal(h.clicks.length, 1);
});

test('自动选择遇到 React 重建后，仍可更新为更优订单', () => {
    const h = autoSelectHarness({currentQuality: 8}); h.init(); h.reply(); h.advance(1200);
    const old = h.view.tbody; const table = old.parentElement; old.remove();
    const tbody = table.appendChild(h.el('tbody'));
    const row = tbody.appendChild(h.makeSelectableRow(8));
    row.setAttribute('aria-label', row.getAttribute('aria-label').replace('$100', '$80'));
    h.view.tbody = tbody;
    h.notify(table, {removedNodes: [old], addedNodes: [tbody]});
    h.worker.onmessage({data: [{rowId: h.jobs.at(-1).orders[0].rowId, maxProfit: 20, selltime: 3600}]});
    h.advance(1800);
    assert.equal(h.clicks.length, 2);
    assert.equal(h.clicks[1], row);
    assert.equal(h.document.handlers.get('click').size, 1);
});

test('等待自动选中期间切换商品会取消等待和点击', () => {
    const h = autoSelectHarness({lowerQuality: true}); h.init(); h.reply(); h.advance(700);
    assert.equal(h.qualitySpan.textContent, '8');
    h.navigate('/market/resource/1/'); h.init(); h.advance(22000);
    assert.equal(h.clicks.length, 0);
    assert.equal(h.timers.size, 0);
});

test('等待期间关闭自动选中后不点击已就绪的订单', () => {
    const h = autoSelectHarness({lowerQuality: true}); h.init(); h.reply(); h.advance(700);
    h.settings.autoSelectBestMarketRow = false;
    h.store.set('SC_PageActions_Settings', JSON.stringify(h.settings));
    h.lowerRow.remove(); h.notify(h.view.tbody, {removedNodes: [h.lowerRow]}); h.advance(1000);
    assert.equal(h.clicks.length, 0);
    assert.equal([...h.timers.values()].filter(timer => !timer.repeat).length, 0);
});

test('筛选后的列表一直未就绪时，自动选中等待会超时结束', () => {
    const h = autoSelectHarness({lowerQuality: true}); h.init(); h.reply(); h.advance(22000);
    assert.equal(h.clicks.length, 0);
    assert.equal([...h.timers.values()].filter(timer => !timer.repeat).length, 0);
});

test('购买回包尚未到达时，数量框先归零和利润重算不能再次点旧单', async () => {
    const h = autoSelectHarness({currentQuality: 8});
    h.init(); h.reply(); h.advance(1500);
    assert.deepEqual(h.clicks, [h.view.row]);
    let respond;
    h.fetchOriginal = () => new Promise(resolve => { respond = resolve; });
    const purchase = h.context.window.fetch('/api/v2/market-order/take/', {
        method: 'POST', body: JSON.stringify({resource: 150, quantity: 1000, quality: 8, maxPrice: 100})
    });

    h.view.input.value = '0';
    const other = h.view.tbody.appendChild(h.makeSelectableRow(8));
    other.setAttribute('aria-label', other.getAttribute('aria-label').replace('$100', '$180'));
    h.notify(h.view.tbody, {addedNodes: [other]}); h.reply(); h.advance(3000);
    const beforeResponse = {clicks: h.clicks.length, quantity: h.view.input.value};
    respond({ok: true, clone: () => ({json: async () => ({amountBought: 1000})})});
    await purchase; await new Promise(setImmediate);
    assert.deepEqual(beforeResponse, {clicks: 1, quantity: '0'});
});

test('无关卖单先撤掉，等待成交行更新后才按新订单的数量预填', async () => {
    const h = autoSelectHarness({currentQuality: 8});
    const bought = h.view.row;
    const withdrawn = h.view.tbody.appendChild(h.makeSelectableRow(8));
    withdrawn.setAttribute('aria-label', withdrawn.getAttribute('aria-label').replace('$100', '$150'));
    h.init(); h.reply(); h.advance(1500);
    assert.deepEqual(h.clicks, [bought]);
    h.fetchOriginal = async () => ({ok: true, clone: () => ({json: async () => ({amountBought: 1000})})});
    await h.context.window.fetch('/api/v2/market-order/take/', {
        method: 'POST', body: JSON.stringify({resource: 150, quantity: 1000, quality: 8, maxPrice: 100})
    });
    await new Promise(setImmediate);
    h.view.input.value = '0';
    withdrawn.remove(); h.notify(h.view.tbody, {removedNodes: [withdrawn]});
    h.advance(25000);
    const whileStale = {clicks: h.clicks.length, quantity: h.view.input.value};

    bought.remove();
    const next = h.view.tbody.appendChild(h.makeSelectableRow(8));
    next.setAttribute('aria-label', next.getAttribute('aria-label').replace('quantity 1000', 'quantity 37'));
    next.click = () => { h.clicks.push(next); h.view.input.value = '37'; };
    h.notify(h.view.tbody, {addedNodes: [next], removedNodes: [bought]});
    h.reply(); h.advance(2500);
    assert.deepEqual({
        whileStale, clicks: h.clicks.length, selectedNext: h.clicks.at(-1) === next, quantity: h.view.input.value
    }, {
        whileStale: {clicks: 1, quantity: '0'}, clicks: 2, selectedNext: true, quantity: '37'
    });
});

test('一次买入两家卖单，第一家消失时不预填，第二家扣量后才选剩余数量', async () => {
    const h = autoSelectHarness({currentQuality: 8});
    const first = h.view.row;
    const second = h.view.tbody.appendChild(h.makeSelectableRow(8));
    second.setAttribute('aria-label', second.getAttribute('aria-label').replace('$100', '$101').replace('Test', 'Second'));
    // 此场景第一单会全部成交；余下仅第二单，游戏点行预填的就是它当时的余量。
    second.click = () => {
        h.clicks.push(second);
        h.view.input.value = second.getAttribute('aria-label').match(/quantity (\d+)/)[1];
    };
    h.view.input.value = '1300';
    h.init(); h.reply(); h.advance(1200);
    h.fetchOriginal = async () => ({ok: true, clone: () => ({json: async () => ({amountBought: 1300})})});
    await h.context.window.fetch('/api/v2/market-order/take/', {
        method: 'POST', body: JSON.stringify({resource: 150, quantity: 1300, quality: 8, maxPrice: 101})
    });
    await new Promise(setImmediate);

    h.view.input.value = '0';
    first.remove();
    h.notify(h.view.tbody, {removedNodes: [first]});
    h.advance(3500);
    const beforeSecondUpdate = {clicks: h.clicks.length, quantity: h.view.input.value};
    second.setAttribute('aria-label', second.getAttribute('aria-label').replace('quantity 1000', 'quantity 700'));
    h.notify(second, {type: 'attributes', attributeName: 'aria-label'});
    h.reply(); h.advance(2000);
    assert.deepEqual({beforeSecondUpdate, clicks: h.clicks.length, quantity: h.view.input.value}, {
        beforeSecondUpdate: {clicks: 0, quantity: '0'}, clicks: 1, quantity: '700'
    });
});

test('旧单直接从列表移除时，用 trade 卖家匹配而不是把成交记录 ID 当订单 ID', async () => {
    const h = autoSelectHarness({currentQuality: 8});
    const first = h.view.row;
    const second = h.view.tbody.appendChild(h.makeSelectableRow(8));
    h.orderKind = 125; // trades.kind 是商品 kind，不是页面路由的资源 ID（本例为 150）。
    h.sellerIdFor = row => row === second ? 6002108 : 6002107;
    first.gameOrderId = 9001;
    second.gameOrderId = 9002;
    first.setAttribute('aria-label', first.getAttribute('aria-label').replace('$100', '$27').replace('quality 8', 'quality 0'));
    second.setAttribute('aria-label', second.getAttribute('aria-label').replace('$100', '$28').replace('quality 8', 'quality 0').replace('Test', 'Second'));
    h.qualitySpan.textContent = '0';
    h.view.input.value = '629';
    h.init(); h.reply();
    h.fetchOriginal = async () => ({ok: true, clone: () => ({json: async () => ({
        amountBought: 629,
        trades: [{id: 421230358, kind: 125, quantity: 629, price: 28, quality: 0, seller: 6002108}]
    })})});
    await h.context.window.fetch('/api/v2/market-order/take/', {
        method: 'POST', body: JSON.stringify({resource: 150, quantity: 629, quality: 0, maxPrice: 28})
    });
    await new Promise(setImmediate);
    h.view.input.value = '0';
    const firstOrder = h.orderFor(first);
    h.gameOrders = [firstOrder];
    second.remove();
    h.notify(h.view.tbody, {removedNodes: [second]});
    h.reply(); h.advance(3000);
    assert.equal(h.clicks.length, 1, '成交记录 id 与市场订单 id 不同，旧行移除后仍应继续选剩余订单');
    assert.equal(h.clicks[0], first);
    assert.equal(h.view.input.value, '1000');
});

test('无法匹配卖家的 trades 保持暂停，不退回按订单顺序推算', async () => {
    for (const trades of [[{id: 999999999, kind: 125, quantity: 100, price: 100, quality: 8, seller: 999999999}], null]) {
        const h = autoSelectHarness({currentQuality: 8});
        h.orderKind = 125;
        h.view.input.value = '100';
        h.init(); h.reply();
        h.fetchOriginal = async () => ({ok: true, clone: () => ({json: async () => ({amountBought: 100, trades})})});
        await h.context.window.fetch('/api/v2/market-order/take/', {
            method: 'POST', body: JSON.stringify({resource: 150, quantity: 100, quality: 8, maxPrice: 100})
        });
        h.view.input.value = '0';
        await new Promise(setImmediate);
        h.advance(25000);
        assert.equal(h.clicks.length, 0);
        assert.equal(h.view.input.value, '0');
        h.view.row.click();
        assert.equal(h.view.input.value, '1000', '插件保持暂停，但玩家仍可手动选单');
    }
});

test('XHR 买入后，列表、成交扣量和购买框分开更新时只按最终数量选一次', () => {
    const h = autoSelectHarness({currentQuality: 8});
    const row = h.view.row;
    row.click = () => { h.clicks.push(row); h.view.input.value = String(h.orderFor(row).quantity); };
    const xhr = new h.context.XMLHttpRequest();
    xhr.open('POST', '/api/v2/market-order/take/');
    h.view.input.value = '100';
    h.init(); h.reply(); h.advance(1000);
    const order = h.orderFor(row);
    h.gameOrders = [order];
    xhr.send(JSON.stringify({resource: 150, quantity: 100, quality: 8, maxPrice: 100}));
    h.view.input.value = '0';
    h.advance(1500);
    assert.deepEqual(h.clicks, []);

    xhr.status = 200; xhr.responseType = 'json'; xhr.response = {amountBought: 100};
    xhr.dispatchEvent(new Event('loadend'));
    order.quantityConsideringDecay = 900; // 游戏的自然衰减也会改变可见数量
    h.advance(1500);
    assert.equal(h.qualitySpan.textContent, '8', '仅衰减不能作为成交凭据');
    order.quantity = 900;
    h.nativeQuantity = 100;
    h.advance(1500);
    assert.equal(h.qualitySpan.textContent, '8', '原生购买状态仍是提交前的数量');
    h.nativeQuantity = 0;
    h.advance(2500);
    assert.deepEqual(h.clicks, [], '订单数据已更新，但旧行仍显示 1000');
    assert.equal(h.view.input.value, '0');

    row.setAttribute('aria-label', row.getAttribute('aria-label').replace('quantity 1000', 'quantity 900'));
    h.notify(row, {type: 'attributes', attributeName: 'aria-label'}); h.reply(); h.advance(2500);
    assert.deepEqual(h.clicks, [row]);
    assert.equal(h.qualitySpan.textContent, '8');
    assert.equal(h.view.input.value, '900');
});

test('同一卖单连续手动买两次，一次扣量不足以恢复预填', async () => {
    const h = autoSelectHarness({currentQuality: 8});
    h.view.input.value = '100';
    h.init(); h.reply();
    await h.take(100, 100);
    await h.take(100, 100);
    const row = h.view.row;
    const update = (from, to) => {
        row.setAttribute('aria-label', row.getAttribute('aria-label').replace('quantity ' + from, 'quantity ' + to));
        h.notify(row, {type: 'attributes', attributeName: 'aria-label'}); h.reply(); h.advance(2500);
    };
    update(1000, 900);
    assert.deepEqual(h.clicks, []);
    assert.equal(h.view.input.value, '0');
    update(900, 800);
    assert.deepEqual(h.clicks, [row]);
});

test('返回同一商品仍核对原订单 ID，其他商品可照常选单', async () => {
    const h = autoSelectHarness({currentQuality: 8});
    const bought = h.view.row;
    h.init(); h.reply(); h.advance(1000);
    await h.take(1000, 1000);
    h.navigate('/market/resource/53/'); h.init(); h.reply(); h.advance(1000);
    assert.equal(h.clicks.length, 2);

    h.view.input.value = '0';
    h.navigate('/market/resource/150/'); h.init(); h.reply(); h.advance(22000);
    assert.equal(h.clicks.length, 2);
    const replacement = h.view.tbody.appendChild(h.makeSelectableRow(8));
    const oldOrder = h.orderFor(bought);
    bought.remove();
    h.gameOrders = [oldOrder, h.orderFor(replacement)];
    h.notify(h.view.tbody, {removedNodes: [bought], addedNodes: [replacement]}); h.reply(); h.advance(2500);
    assert.equal(h.clicks.length, 2, '原单在游戏订单簿内，只是没有显示在表格里');
    h.gameOrders = [h.orderFor(replacement)]; // 同卖家、同价、同量的新 ID 可以选
    h.advance(2500);
    assert.equal(h.clicks.length, 3);
    assert.equal(h.clicks.at(-1), replacement);
});

test('无法确认成交的响应保持手动购买，明确未成交的请求可恢复', async () => {
    for (const [result, expected] of [[{}, 0], [{amountBought: 0}, 1]]) {
        const h = autoSelectHarness({currentQuality: 8});
        h.view.input.value = '100';
        h.init(); h.reply();
        h.fetchOriginal = async () => ({ok: true, clone: () => ({json: async () => result})});
        await h.context.window.fetch('/api/v2/market-order/take/', {
            method: 'POST', body: JSON.stringify({resource: 150, quantity: 100, quality: 8, maxPrice: 100})
        });
        h.view.input.value = '0'; await new Promise(setImmediate); h.advance(25000);
        assert.equal(h.clicks.length, expected);
        assert.equal(h.profits().length, 1);
        if (!expected) {
            h.view.row.click();
            assert.equal(h.view.input.value, '1000');
        }
    }
});

test('购买成功后短等，完全没变的旧列表允许重选一次，但不自动购买', async () => {
    const h = autoSelectHarness({currentQuality: 8}); h.init();
    await h.take(100, 100);
    h.reply();
    h.advance(800);
    assert.equal(h.qualitySpan.textContent, '8', '确认买单扣量前保留当前筛选');
    assert.equal(h.clicks.length, 0);
    h.advance(2200);
    assert.deepEqual(h.clicks, [h.view.row]);
    assert.equal(h.view.input.value, '1000');
    h.advance(30000);
    assert.equal(h.clicks.length, 1, '玩家未再购买时不重复点行');
    assert.deepEqual(h.requests.map(request => request.method), ['POST']);
});

for (const transport of ['fetch', 'XHR']) {
    test(transport + ' 重选旧单后，玩家购买报 priceUnavailable 才等待游戏刷新恢复', async () => {
        const h = autoSelectHarness({currentQuality: 8}); h.init();
        await h.take(1000, 1000); h.reply(); h.advance(3000);
        assert.equal(h.clicks.length, 1);
        assert.equal(h.view.input.value, '1000');
        if (transport === 'fetch') {
            h.fetchOriginal = async () => ({ok: false, status: 400,
                clone: () => ({json: async () => ({priceUnavailable: true})})});
            await h.context.window.fetch('/api/v2/market-order/take/', {
                method: 'POST', body: JSON.stringify({resource: 150, quantity: 1000, quality: 8, maxPrice: 100})
            });
        } else {
            const xhr = new h.context.XMLHttpRequest();
            xhr.open('POST', '/api/v2/market-order/take/');
            xhr.send(JSON.stringify({resource: 150, quantity: 1000, quality: 8, maxPrice: 100}));
            xhr.status = 400; xhr.responseType = 'json'; xhr.response = {priceUnavailable: true};
            xhr.dispatchEvent(new Event('loadend'));
        }
        assert.equal(h.view.input.value, '0', '游戏错误后不保留旧的自动预填');
        h.advance(10000);
        assert.equal(h.clicks.length, 1, '错误回包本身不意味着订单簿刷新完成');
        const old = h.view.row;
        old.remove();
        const next = h.view.tbody.appendChild(h.makeSelectableRow(8));
        next.setAttribute('aria-label', next.getAttribute('aria-label').replace('quantity 1000', 'quantity 37'));
        next.click = () => { h.clicks.push(next); h.view.input.value = '37'; };
        h.notify(h.view.tbody, {removedNodes: [old], addedNodes: [next]});
        h.reply(); h.advance(3000);
        assert.deepEqual(h.clicks, [old, next]);
        assert.equal(h.view.input.value, '37');
        assert.deepEqual(h.requests.map(request => request.method), ['POST', 'POST'], '插件不请求市场，也不自动购买');
    });
}

test('旧单重选后延迟移除，先通过游戏回调清空数量，再选新单', async () => {
    const h = autoSelectHarness({currentQuality: 8}); h.init();
    await h.take(1000, 1000); h.reply(); h.advance(3000);
    const old = h.view.row;
    assert.equal(h.view.input.value, '1000');
    let resetCount = 0;
    const reset = h.book.onOrderSelected;
    h.book.onOrderSelected = (...args) => { resetCount++; reset(...args); };
    old.remove();
    const next = h.view.tbody.appendChild(h.makeSelectableRow(8));
    next.setAttribute('aria-label', next.getAttribute('aria-label').replace('quantity 1000', 'quantity 37'));
    next.click = () => { h.clicks.push(next); h.view.input.value = '37'; };
    h.notify(h.view.tbody, {removedNodes: [old], addedNodes: [next]});
    assert.equal(h.view.input.value, '0');
    assert.equal(resetCount, 1);
    h.reply(); h.advance(3000);
    assert.deepEqual(h.clicks, [old, next]);
    assert.equal(h.view.input.value, '37');
});

test('旧单重选后 React 先扣量、DOM 后更新时，清空旧数量并等待新行', async () => {
    const h = autoSelectHarness({currentQuality: 8}); h.init();
    await h.take(100, 100); h.reply(); h.advance(3000);
    h.gameOrders = [{...h.orderFor(h.view.row), quantity: 900, quantityConsideringDecay: 900}];
    h.advance(2500);
    assert.equal(h.view.input.value, '0');
    assert.equal(h.clicks.length, 1);
    h.view.row.setAttribute('aria-label', h.view.row.getAttribute('aria-label').replace('quantity 1000', 'quantity 900'));
    h.view.row.click = () => { h.clicks.push(h.view.row); h.view.input.value = '900'; };
    h.notify(h.view.row, {type: 'attributes', attributeName: 'aria-label'}); h.reply(); h.advance(2500);
    assert.equal(h.clicks.length, 2);
    assert.equal(h.view.input.value, '900');
});

test('旧单重选后分批更新，不把撤销预填当作全部成交订单已经更新', async () => {
    const h = autoSelectHarness({currentQuality: 8});
    const first = h.view.row;
    const second = h.view.tbody.appendChild(h.makeSelectableRow(8));
    second.setAttribute('aria-label', second.getAttribute('aria-label').replace('$100', '$101'));
    h.init();
    await h.take(1300, 1300, 101); h.reply(); h.advance(3000);
    assert.equal(h.clicks.length, 1);
    first.remove(); h.notify(h.view.tbody, {removedNodes: [first]}); h.advance(3000);
    assert.equal(h.view.input.value, '0');
    assert.equal(h.clicks.length, 1);
    second.setAttribute('aria-label', second.getAttribute('aria-label').replace('quantity 1000', 'quantity 700'));
    second.click = () => { h.clicks.push(second); h.view.input.value = '700'; };
    h.notify(second, {type: 'attributes', attributeName: 'aria-label'}); h.reply(); h.advance(3000);
    assert.equal(h.clicks.length, 2);
    assert.equal(h.view.input.value, '700');
});

for (const action of ['input', 'click', 'button']) {
    test('旧单重选后玩家手动 ' + action + '，迟到更新不清空手动数量', async () => {
        const h = autoSelectHarness({currentQuality: 8}); h.init();
        await h.take(1000, 1000); h.reply(); h.advance(3000);
        if (action === 'input') {
            h.view.input.value = '1000'; // 即使玩家输入值碰巧与预填相同，也要放弃数量所有权。
            for (const handler of h.view.input.handlers.get('input')) handler({isTrusted: true});
        } else if (action === 'click') {
            for (const handler of h.document.handlers.get('click')) handler({target: h.view.row, isTrusted: true});
        } else {
            const button = h.view.form.appendChild(h.el('button')); button.type = 'button';
            for (const handler of h.view.form.handlers.get('click')) handler({target: button, isTrusted: true});
        }
        h.view.row.remove(); h.notify(h.view.tbody, {removedNodes: [h.view.row]}); h.advance(3000);
        assert.equal(h.view.input.value, '1000');
        assert.equal(h.clicks.length, 1);
    });
}

test('旧单重选后的购买仍在途，迟到订单更新不会清空正在提交的数量', async () => {
    const h = autoSelectHarness({currentQuality: 8}); h.init();
    await h.take(1000, 1000); h.reply(); h.advance(3000);
    let respond;
    h.fetchOriginal = () => new Promise(resolve => { respond = resolve; });
    const purchase = h.context.window.fetch('/api/v2/market-order/take/', {
        method: 'POST', body: JSON.stringify({resource: 150, quantity: 1000, quality: 8, maxPrice: 100})
    });
    h.view.row.remove(); h.notify(h.view.tbody, {removedNodes: [h.view.row]}); h.advance(3000);
    assert.equal(h.view.input.value, '1000');
    assert.equal(h.clicks.length, 1);
    respond({ok: true, clone: () => ({json: async () => ({amountBought: 0})})});
    await purchase; await new Promise(setImmediate);
});

test('部分成交一直没更新，也不覆盖剩余数量或重新选单', async () => {
    const h = autoSelectHarness({currentQuality: 8}); h.init();
    await h.take(1000, 100); h.reply(); h.advance(30000);
    assert.equal(h.view.input.value, '900');
    assert.equal(h.clicks.length, 0);
});

test('页面数字先归零但 React 购买状态未完成时，超时也不能重选', async () => {
    const h = autoSelectHarness({currentQuality: 8}); h.init();
    await h.take(1000, 1000); h.nativeQuantity = 1000;
    h.reply(); h.advance(5000);
    assert.equal(h.clicks.length, 0);
    h.nativeQuantity = 0; h.advance(3000);
    assert.equal(h.clicks.length, 1);
});

test('购买后手动操作、关闭开关或离开页面，取消旧列表的延迟重选', async () => {
    for (const action of ['manual', 'disable', 'leave']) {
        const h = autoSelectHarness({currentQuality: 8}); h.init();
        await h.take(1000, 1000); h.reply();
        if (action === 'manual') {
            for (const handler of h.view.input.handlers.get('input')) handler({isTrusted: true});
        } else if (action === 'disable') {
            h.settings.autoSelectBestMarketRow = false;
            h.store.set('SC_PageActions_Settings', JSON.stringify(h.settings));
        } else {
            h.navigate('/market/resource/1/'); h.init();
        }
        h.advance(30000);
        assert.equal(h.clicks.length, 0, action);
    }
});

test('买完 Q10 后等待全部品质生效，改选剩余订单中时利润最高的 Q3', async () => {
    const h = autoSelectHarness({currentQuality: 10});
    h.view.row.remove();
    const bought = h.view.tbody.appendChild(h.makeSelectableRow(10));
    const other = h.view.tbody.appendChild(h.makeSelectableRow(10));
    other.setAttribute('aria-label', other.getAttribute('aria-label').replace('$100', '$120'));
    h.init();
    const [first, second] = h.jobs.at(-1).orders;
    h.worker.onmessage({data: [
        {rowId: first.rowId, maxProfit: 30, selltime: 3600},
        {rowId: second.rowId, maxProfit: 5, selltime: 3600}
    ]});
    h.advance(1000);
    assert.deepEqual(h.clicks, [bought]);

    const menu = h.allOption.closest('ul');
    const dropdown = menu.parentElement;
    menu.remove(); // 购买后菜单慢于表格更新
    h.allOption.textContent = '所有品質';
    const lowOption = menu.appendChild(h.el('li')).appendChild(h.el('a'));
    lowOption.textContent = '3';
    lowOption.click = () => { h.qualitySpan.textContent = '3'; };
    const low = h.makeSelectableRow(3);
    const clickLow = low.click;
    low.click = () => { assert.equal(h.qualitySpan.textContent, '3'); clickLow(); };
    h.allOption.click = () => {
        h.qualitySpan.textContent = '0';
        h.view.tbody.appendChild(low);
        h.notify(h.view.tbody, {addedNodes: [low]});
    };

    await h.take(1000, 1000);
    bought.remove();
    h.view.input.value = '0';
    h.notify(h.view.tbody, {removedNodes: [bought]});
    h.advance(1200);
    assert.equal(h.clicks.length, 1, '切回全部品质前不能先点剩余的 Q10');

    dropdown.appendChild(menu);
    h.advance(1000);
    assert.equal(h.qualitySpan.textContent, '0');
    assert.equal(h.clicks.length, 1, '等待新出现的 Q3 算完利润');
    const [order] = h.jobs.at(-1).orders;
    assert.equal(order.quality, 3);
    h.worker.onmessage({data: [{rowId: order.rowId, maxProfit: 12, selltime: 3600}]});
    h.advance(2000);
    assert.deepEqual(h.clicks, [bought, low]);
});

test('购买时已经是全部品质，不重复打开菜单', async () => {
    const h = autoSelectHarness();
    h.view.row.setAttribute('aria-label', h.makeRow(0).getAttribute('aria-label'));
    h.init();
    let opened = 0;
    h.document.getElementById('quality-selection').click = () => { opened++; };
    await h.take(1000, 1000);
    h.reply(); h.advance(3000);
    assert.equal(opened, 0);
    assert.equal(h.clicks.length, 1);
});

test('自动选中后购买但旧订单未更新，增加更优新行也不会绕过购买保护', async () => {
    const h = autoSelectHarness({currentQuality: 8}); h.init(); h.reply(); h.advance(1200);
    assert.equal(h.clicks.length, 1);
    await h.take(1000, 1000);
    h.view.input.value = '0';
    const better = h.view.tbody.appendChild(h.makeSelectableRow(8));
    better.setAttribute('aria-label', better.getAttribute('aria-label').replace('$100', '$80'));
    h.notify(h.view.tbody, {addedNodes: [better]});
    h.worker.onmessage({data: [{rowId: h.jobs.at(-1).orders[0].rowId, maxProfit: 20, selltime: 3600}]});
    h.advance(1800);
    assert.equal(h.clicks.length, 1);
    assert.equal(h.view.input.value, '0');
});

test('部分成交有剩余购买数量时，更优新单不覆盖剩余数量', async () => {
    const h = autoSelectHarness({currentQuality: 8}); h.init(); h.reply(); h.advance(1200);
    await h.take(1000, 100);
    h.view.input.value = '900';
    h.view.row.setAttribute('aria-label', h.view.row.getAttribute('aria-label').replace('quantity 1000', 'quantity 900'));
    const better = h.view.tbody.appendChild(h.makeSelectableRow(8));
    better.setAttribute('aria-label', better.getAttribute('aria-label').replace('$100', '$80'));
    h.notify(h.view.tbody, {addedNodes: [better]});
    h.worker.onmessage({data: h.jobs.at(-1).orders.map(order => ({rowId: order.rowId, maxProfit: 20, selltime: 3600}))});
    h.advance(1800);
    assert.equal(h.clicks.length, 1);
    assert.equal(h.view.input.value, '900');
});

test('卖单部分售出，余量扣足且购买框归零后可恢复自动选中', async () => {
    const h = autoSelectHarness({currentQuality: 8}); h.init();
    await h.take(100, 100);
    h.reply();
    h.advance(1200);
    assert.equal(h.clicks.length, 0);

    h.view.row.setAttribute('aria-label', h.view.row.getAttribute('aria-label').replace('quantity 1000', 'quantity 900'));
    h.notify(h.view.row, {type: 'attributes', attributeName: 'aria-label'});
    assert.equal(h.jobs.length, 2);
    h.reply(1);
    h.advance(1200);
    assert.equal(h.clicks.length, 1);
    h.advance(2000);
    assert.equal(h.clicks.length, 1);
});

test('带数量、品质和 hash 的链接正常初始化，离开再返回可恢复', () => {
    const h = harness(); h.navigate('/zh-cn/market/resource/150/?quantity=100&quality=8#orders'); h.router(); h.reply();
    assert.equal(h.profits().length, 1);
    h.navigate('/zh-cn/landscape/'); h.notify(h.document.body);
    assert.equal(h.profits().length, 0);
    h.navigate('/zh-cn/market/resource/150/'); h.notify(h.document.body); h.reply();
    assert.equal(h.profits().length, 1);
});

test('关闭时利润但保留私信图标，只保留私信功能', () => {
    const h = harness({message: true}); h.init(); h.reply();
    h.settings.marketProfit = false; h.store.set('SC_PageActions_Settings', JSON.stringify(h.settings));
    h.notify(h.document.body);
    assert.equal(h.profits().length, 0);
    assert.equal(h.document.querySelectorAll('a[data-sc-market-message-icon]').length, 1);
    assert.equal([...h.timers.values()].filter(timer => timer.repeat).length, 0);
});

test('所有开关关闭时不注入 UI、不启动页面 Observer 或计算', () => {
    const h = harness({profit: false}); h.init();
    assert.equal(h.jobs.length, 0); assert.equal(h.profits().length, 0);
    assert.equal(h.observers.filter(observer => observer.target).length, 0);
});

test('领域缓存暂缺不标记订单，后续 DOM 变化可重试', () => {
    const h = harness({cached: false}); h.init();
    assert.equal(h.jobs.length, 0);
    assert.equal(h.view.row.hasAttribute('data-profit-calculated'), false);
    h.cache(); h.notify(h.view.tbody, {addedNodes: [h.el('tr')]}); h.reply();
    assert.equal(h.profits().length, 1);
});

for (const legacy of [false, true]) {
    for (const shop of [
        { name: '树', resourceId: 150, kind: 50, oldKind: 'u', salary: .7 },
        { name: '车行', resourceId: 53, kind: 22, oldKind: '2', salary: 1.1 }
    ]) {
        test(`${legacy ? '升级旧缓存' : '数字常量'}下${shop.name}的工资、自动等级和重绘恢复一致`, () => {
            const h = harness({ resourceId: shop.resourceId, auto: true, buildings: [
                { kind: shop.kind, size: 3 }, { kind: shop.oldKind, size: 5 },
                { kind: 2, size: 99 }, { kind: 51, size: 99 }
            ] });
            const constants = constantsFixture(legacy);
            h.store.set('SimcompaniesConstantsData', JSON.stringify(legacy
                ? compatibility.normalizeConstantsBuildingIds(constants) : constants));
            h.init(); h.reply();
            assert.equal(h.jobs[0].shared.buildingKind, String(shop.kind));
            assert.equal(h.jobs[0].shared.wages, 100 * shop.salary);
            assert.equal(h.document.getElementById('sc-building-level').value, '8');
            const row = h.view.tbody.appendChild(h.makeRow(8));
            h.notify(h.view.tbody, { addedNodes: [row] }); h.reply();
            assert.equal(h.jobs.at(-1).shared.wages, 100 * shop.salary);
            const td = row.querySelector('td.auto-profit-info'); td.remove();
            h.notify(row, { removedNodes: [td] });
            assert.equal(h.jobs.length, 2);
            assert.match(row.querySelector('td.auto-profit-info').textContent, /32400\.00/);
            assert.equal(h.document.getElementById('sc-building-level').value, '8');
        });
    }
}

test('传统零售入口继续排除餐馆及销售办公室专属商品', () => {
    for (const resourceId of [117, 91]) {
        const h = harness({ resourceId });
        h.store.set('SimcompaniesConstantsData', JSON.stringify(compatibility.normalizeConstantsBuildingIds(constantsFixture(true))));
        h.init();
        assert.equal(h.jobs.length, 0);
        assert.equal(h.profits().length, 0);
        assert.equal(h.observers.filter(observer => observer.target).length, 0);
    }
});

test('基础缓存缺失或损坏后重建，无需 DOM 变化或刷新也会初始化', () => {
    for (const raw of [null, '{invalid']) {
        const h = harness();
        if (raw === null) h.store.delete('SimcompaniesConstantsData');
        else h.store.set('SimcompaniesConstantsData', raw);
        h.init();
        assert.equal(h.jobs.length, 0);
        h.store.set('SimcompaniesConstantsData', JSON.stringify(constantsFixture()));
        h.advance(500); h.reply();
        assert.equal(h.profits().length, 1);
        assert.equal(h.jobs[0].shared.buildingKind, '50');
        assert.equal(h.jobs[0].shared.wages, 70);
        assert.equal([...h.timers.values()].filter(timer => !timer.repeat).length, 0);
    }
});

test('领域缓存异步就绪后无需 DOM 变化即可计算，等待任务在离页后清理', () => {
    const h = harness({ cached: false }); h.init();
    assert.equal(h.jobs.length, 0);
    h.cache(); h.advance(500); h.reply();
    assert.equal(h.profits().length, 1);
    const waiting = harness({ cached: false }); waiting.init(); waiting.module.destroy();
    waiting.cache(); waiting.advance(1000);
    assert.equal(waiting.jobs.length, 0);
    assert.equal(waiting.timers.size, 0);
});

test('等待缓存期间替换表格后，重试绑定当前表格', () => {
    const h = harness({ cached: false }); h.init();
    const old = h.view.tbody; const table = old.parentElement;
    const tbody = table.appendChild(h.el('tbody')); tbody.appendChild(h.makeRow(8)); old.remove();
    h.notify(table, { addedNodes: [tbody], removedNodes: [old] });
    h.cache(); h.advance(500);
    assert.equal(h.jobs.length, 1); h.reply();
    assert.match(h.profits()[0].textContent, /32400\.00/);
});

test('计算数据更新后的 DOM 重绘重新计算，并拒绝旧参数的在途结果', () => {
    const h = harness(); h.init();
    const constants = constantsFixture(); constants.buildingsSalaryModifier[50] = .9;
    h.store.set('SimcompaniesConstantsData', JSON.stringify(constants));
    h.notify(h.view.row, { addedNodes: [h.el('td')] });
    assert.equal(h.jobs.length, 2);
    assert.equal(h.jobs[1].shared.wages, 90);
    h.reply(0); assert.equal(h.profits().length, 0);
    h.reply(1); assert.equal(h.profits().length, 1);
});
