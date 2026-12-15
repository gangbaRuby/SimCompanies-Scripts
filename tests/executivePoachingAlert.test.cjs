const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../src/features/executivePoachingAlert.js'), 'utf8')
    .replace(/^import .*;$/gm, '').replace(/^export function /gm, 'function ');
const offers = '/api/v3/companies/executives/hostile-offers/';
const notifications = '/api/v2/companies/73/game-notifications/';
const notice = { id: 91, notificationKind: 'EXECUTIVE_OFFER', read: true };

function fixture(storage = new Map()) {
    const calls = [];
    const timers = new Set();
    let identity;
    let publish;
    const context = vm.createContext({
        URL, AbortController, location: new URL('https://www.simcompanies.com/headquarters/executives/'),
        document: { getElementById: () => null },
        window: {
            isPageModuleEnabled: () => true,
            __SC_Network: { getRequestOptions: (url, options) => options },
            fetch: async url => {
                calls.push(url);
                return { ok: true, json: async () => ({ offers: [] }) };
            }
        },
        registerExportInfo() {},
        getScopedKey: (name, realm) => 'R' + realm + '-' + name,
        getCapturedIdentity: () => identity,
        subscribeCapturedIdentity(listener) { publish = listener; },
        localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
        setTimeout(fn, ms) {
            const timer = { fn, ms };
            timers.add(timer);
            return timer;
        },
        clearTimeout: timer => timers.delete(timer)
    });
    vm.runInContext(source, context);
    return {
        calls, storage,
        start: (url, method = 'GET') => context.capturePoachingRequest(url, method),
        identify(companyId, realmId = 0) {
            identity = companyId ? { companyId, realmId } : null;
            publish(identity);
        },
        async settle() {
            for (const timer of [...timers]) {
                if (timer.ms > 1000 || !timers.delete(timer)) continue;
                timer.fn();
            }
            await new Promise(resolve => setImmediate(resolve));
        }
    };
}

test('首屏通知先到，身份确认后合并核对，刷新后复用已确认的空列表', async () => {
    const h = fixture();
    h.identify(null);
    h.start(notifications)?.({ notifications: [notice, { ...notice, id: 92 }] }, true);
    await h.settle();
    assert.deepEqual(h.calls, []);
    h.identify(73);
    await h.settle();
    assert.deepEqual(h.calls, [offers]);
    const next = fixture(h.storage);
    next.identify(73);
    next.start(notifications)([notice], true);
    await next.settle();
    assert.deepEqual(next.calls, []);
});

test('确认了其他公司，或等待期间又切换了身份，丢弃旧通知', async () => {
    const h = fixture();
    h.identify(null);
    const late = h.start(notifications);
    h.start(notifications)?.([notice], true);
    h.identify(74);
    await h.settle();
    h.identify(null);
    h.identify(73);
    late?.([notice], true);
    await h.settle();
    assert.deepEqual(h.calls, []);
    assert.equal(h.storage.size, 0);
});

test('首屏通知和游戏报价同时在途，复用先返回的游戏列表', async () => {
    const h = fixture();
    h.identify(null);
    const list = h.start(offers);
    h.start(notifications)?.([notice], true);
    list?.({ offers: [{ id: 17, status: 's' }] }, true);
    h.identify(73);
    await h.settle();
    assert.deepEqual(h.calls, []);
    const cache = JSON.parse(h.storage.get('R0-sc-executive-poaching-73'));
    assert.equal(cache.offers[0].id, '17');
    h.start(notifications)([notice], true);
    await h.settle();
    assert.deepEqual(h.calls, []);
});
