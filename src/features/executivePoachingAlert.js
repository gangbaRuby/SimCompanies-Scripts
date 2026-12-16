import { getScopedKey } from '../core/storage.js';
import { registerExportInfo } from '../core/exportInfo.js';
import { getCapturedIdentity, subscribeCapturedIdentity } from '../core/regionDataCapture.js';

const OFFERS_PATH = '/api/v3/companies/executives/hostile-offers/';
const ALERT_ID = 'sc-executive-poaching-alert';
const onMap = () => /\/landscape\/?$/.test(location.pathname);
let session = null;
let sequence = 0;

const pendingOffer = offer => offer?.status === 's' || offer?.status === 'STANDING';
// 高管页按 extended 起算 86400 秒，截止点按设备本地时间显示。
const OFFER_WINDOW_MS = 86400 * 1000;
const CACHE_KEY = 'sc-executive-poaching';
const styleText = `
    #sc-executive-poaching-alert { min-height: 0; pointer-events: none; }
    #sc-executive-poaching-alert > span {
        display: block; clip-path: none; border-radius: 6px; padding-left: 4px;
        white-space: normal; word-break: keep-all; overflow-wrap: anywhere;
    }
    @media (max-width: 339px) {
        #sc-executive-poaching-alert > span { font-size: 13px; }
    }
    /* 原生提示缺席时沿用地图的位置、宽度和手机断点。 */
    #sc-executive-poaching-alert.sc-poaching-fallback {
        position: absolute; bottom: 64px; left: 16px; max-width: calc(100% - 160px);
        font-size: 18px; line-height: 23px;
    }
    .sc-poaching-fallback > span {
        background: Canvas; background: color-mix(in srgb, Canvas 80%, transparent);
        color: CanvasText; padding: 2px 4px;
    }
    @media (max-width: 767px) {
        #sc-executive-poaching-alert.sc-poaching-fallback { bottom: 58px; font-size: 15px; line-height: 20px; }
    }
`;

// 游戏的地图、闲置提示和工具组都是 #page 内容层的直接子节点。
function mapHost() {
    return document.getElementById('page')?.firstElementChild ?? null;
}

function findStore(host) {
    if (!host) return null;
    const key = Object.keys(host).find(name => name.startsWith('__reactFiber$'));
    for (let fiber = host[key]; fiber; fiber = fiber.return) {
        const props = fiber.memoizedProps;
        const store = props?.store || props?.value?.store;
        if (typeof store?.getState === 'function') return store;
    }
    return null;
}

// 首屏通知可能早于地图挂载。若本页未截到登录响应，使用游戏当前的公司状态。
function companyKey(store = findStore(mapHost())) {
    const owner = getCapturedIdentity();
    if (owner === null || owner?.executivesUnavailable) return null;
    const user = store?.getState()?.user;
    const company = owner ?? user?.authCompany;
    if (!company || ![0, 1].includes(company.realmId) || !Number.isSafeInteger(company.companyId) || company.companyId <= 0) return null;
    if (user?.authCompany?.companyId === company.companyId && user.levelInfo?.capabilities?.executives === false) return null;
    return getScopedKey(CACHE_KEY + '-' + company.companyId, company.realmId);
}

registerExportInfo({
    name: '高管被挖提醒记录',
    scope: 'realm',
    match: realmId => new RegExp('^' + getScopedKey(CACHE_KEY, realmId) + '-[0-9]+$')
});

// 存储不可用时仅在当前标签页内复用。只保留核对所需的标识和预计离开时间。
const memory = new Map();
function readCache(key) {
    let record;
    try {
        record = memory.get(key) ?? JSON.parse(localStorage.getItem(key));
    } catch { /* 等待下一份有效列表。 */ }
    if (!Array.isArray(record?.offers) || !Array.isArray(record.checked)) {
        return { checked: [], offers: [], queriedAt: 0 };
    }
    const now = Date.now();
    const queriedAt = Number.isFinite(record.queriedAt) ? record.queriedAt : 0;
    return {
        checked: record.checked.filter(id => typeof id === 'string'),
        queriedAt,
        offers: record.offers.filter(offer => offer && (offer.deadline === null
            ? queriedAt + OFFER_WINDOW_MS > now
            : Number.isFinite(offer.deadline) && offer.deadline > now))
    };
}

function writeCache(key, record) {
    try {
        localStorage.setItem(key, JSON.stringify(record));
        memory.delete(key);
    } catch { memory.set(key, record); }
    if (session?.owner === key) sync(session, true);
}

function summarizeOffer(offer) {
    const start = typeof offer.extended === 'string' ? Date.parse(offer.extended) : NaN;
    return { id: String(offer.id ?? ''), deadline: Number.isFinite(start) ? start + OFFER_WINDOW_MS : null };
}

// 通知和报价归当前公司所有，跨页面保留。只有地图视图随路由销毁。
const enabled = () => window.isPageModuleEnabled?.('executivePoachingAlert') !== false;
let current = null;

function resetCapture() {
    if (!current) return;
    clearTimeout(current.timer);
    clearTimeout(current.timeout);
    current.request?.abort();
    current = null;
}

function captureFor(key) {
    if (current?.key !== key) {
        resetCapture();
        if (key) current = { key, pending: new Map(), native: 0, applied: 0, removed: new Set() };
    }
    return current;
}

function isCurrent(state) {
    return current === state && enabled() && companyKey() === state.key;
}

function noticeKey(item) {
    if (item.id != null) return 'n:' + item.id;
    if (item.offerId != null) return 'o:' + item.offerId;
    if (!Number.isFinite(Date.parse(item.datetime))) return null;
    return 't:' + item.datetime + ':' + (item.executiveId ?? item.executive?.id ?? '');
}

function remember(record, ids) {
    record.checked = [...new Set([...record.checked, ...ids])].slice(-500);
}

function receiveNotices(state, list) {
    if (!isCurrent(state) || !Array.isArray(list)) return;
    const record = readCache(state.key);
    const checked = new Set(record.checked);
    const covered = [];
    for (const item of list) {
        if (item?.notificationKind !== 'EXECUTIVE_OFFER' || item.outdated) continue;
        const id = noticeKey(item);
        if (!id || checked.has(id) || state.pending.has(id)) continue;
        const occurred = Date.parse(item.datetime);
        // 以完整列表的请求开始时间判断覆盖范围，避免迟到的响应吞掉新事件。
        if (occurred <= record.queriedAt || (item.offerId != null &&
            record.offers.some(offer => offer.id === String(item.offerId)))) {
            covered.push(id);
        } else {
            state.pending.set(id, occurred);
        }
    }
    if (covered.length) {
        remember(record, covered);
        writeCache(state.key, record);
    }
    scheduleCheck(state);
}

// 给同一轮页面加载中的原生 GET 留出时间。没有待核对通知时不安排任何请求。
function scheduleCheck(state) {
    if (!state.pending.size || state.native || state.request || state.timer || !isCurrent(state)) return;
    state.timer = setTimeout(() => {
        state.timer = null;
        if (!isCurrent(state) || state.native || state.request) return;
        const record = readCache(state.key);
        for (const id of record.checked) state.pending.delete(id);
        if (state.pending.size) checkNotices(state);
    }, 250);
}

function beginList(state, startedAt = Date.now()) {
    return { order: ++sequence, startedAt, ids: new Set(state.pending.keys()) };
}

function acceptList(state, query, data) {
    if (!isCurrent(state) || query.order < state.applied || !Array.isArray(data?.offers)) return false;
    if (data.offers.some(offer => typeof offer?.status !== 'string')) return false;
    const record = readCache(state.key);
    if (query.startedAt < record.queriedAt) return false;
    state.applied = query.order;
    record.queriedAt = query.startedAt;
    record.offers = data.offers.filter(pendingOffer).map(summarizeOffer)
        .filter(offer => !state.removed.has(offer.id));
    // 请求发出后才收到的通知，按事件时间判断这份列表能否覆盖。
    for (const [id, occurred] of state.pending) {
        if (query.ids.has(id) || !Number.isFinite(occurred) || occurred <= query.startedAt) {
            query.ids.add(id);
            state.pending.delete(id);
        }
    }
    remember(record, query.ids);
    writeCache(state.key, record);
    return true;
}

async function checkNotices(state) {
    const query = beginList(state);
    const controller = new AbortController();
    state.request = controller;
    state.timeout = setTimeout(() => controller.abort(), 12000);
    try {
        const options = window.__SC_Network.getRequestOptions(OFFERS_PATH, {
            signal: controller.signal, cache: 'no-store'
        });
        const response = await window.fetch(OFFERS_PATH, options);
        if (response.ok) acceptList(state, query, await response.json());
    } catch { /* 失败时不写已核对标记，等游戏再次返回这批通知。 */ }
    finally {
        clearTimeout(state.timeout);
        state.request = null;
        for (const id of query.ids) state.pending.delete(id);
        scheduleCheck(state);
    }
}

// 放行或拒绝成功后游戏移除该笔，调查雇主的 PUT 只更新该笔信息。
function captureAction(state, id, method) {
    const receive = (data, ok) => {
        if (!ok || !isCurrent(state)) return;
        const record = readCache(state.key);
        if (method === 'PUT') {
            const offer = data?.offer;
            if (String(offer?.id) !== id || !pendingOffer(offer) || state.removed.has(id)) return;
            const updated = summarizeOffer(offer);
            const previous = record.offers.find(item => item.id === id);
            if (!previous || updated.deadline === null) return;
            previous.deadline = updated.deadline;
        } else {
            // 迟到的旧列表仍能更新其他报价，但不能恢复已经处理的这一笔。
            state.removed.add(id);
            record.offers = record.offers.filter(item => item.id !== id);
        }
        writeCache(state.key, record);
    };
    receive.statusOnly = method !== 'PUT';
    return receive;
}

// 在高管模块的 fetch/XHR 请求发出时登记，所有路由共享，避免地图重复查询。
export function capturePoachingRequest(url, method, signal) {
    if (!url.includes('/hostile-offers') && !url.includes('/game-notifications')) return null;
    if (!enabled() || (signal && signal === current?.request?.signal)) return null;
    const target = new URL(url, location.href);
    if (target.origin !== location.origin) return null;
    const verb = String(method || 'GET').toUpperCase();
    const path = target.pathname.replace(/\/?$/, '/');
    const notices = path.match(/^\/api\/v2\/companies\/(me|\d+)\/game-notifications\/$/);
    const action = path.match(/^\/api\/v3\/companies\/executives\/hostile-offers\/(\d+)\/$/);
    if (!notices && !action && path !== OFFERS_PATH) return null;
    const key = companyKey();
    if (action) {
        if (!key || !['PATCH', 'DELETE', 'PUT'].includes(verb)) return null;
        return captureAction(captureFor(key), action[1], verb);
    }
    if (verb !== 'GET') return null;
    const companyId = notices?.[1];
    const startedAt = Date.now();
    if (key) return captureRead(captureFor(key), companyId, startedAt);
    if (getCapturedIdentity() !== null) return null;
    return deferCapture(companyId, startedAt);
}

function captureRead(state, companyId, startedAt) {
    if (companyId) {
        if (companyId !== 'me' && !state.key.endsWith('-' + companyId)) return null;
        return (data, ok) => {
            if (ok) receiveNotices(state, Array.isArray(data) ? data : data?.notifications);
        };
    }
    const query = beginList(state, startedAt);
    state.native++;
    return (data, ok) => {
        state.native--;
        if (ok) acceptList(state, query, data);
        scheduleCheck(state);
    };
}

// 首屏的通知和报价可能早于身份响应。先按请求顺序登记，身份确认后优先使用游戏列表。
let waiting = [];
function deferCapture(companyId, startedAt) {
    const entry = { companyId, startedAt };
    waiting.push(entry);
    return (data, ok) => {
        if (entry.receive) entry.receive(data, ok);
        else if (waiting.includes(entry)) entry.result = { data, ok };
    };
}

// 与网络拦截器同属文档生命周期。新的身份请求会使上一轮的未决响应失效。
subscribeCapturedIdentity(owner => {
    const batch = waiting;
    waiting = [];
    resetCapture();
    if (session) sync(session, true);
    if (!owner || !batch.length || !enabled()) return;
    const state = captureFor(companyKey());
    if (!state) return;
    for (const entry of batch) {
        entry.receive = captureRead(state, entry.companyId, entry.startedAt);
    }
    // 通知即使没有时间字段，也可用本轮已成功返回的完整列表核对。
    for (const entry of batch.sort((a, b) => Number(!!b.companyId) - Number(!!a.companyId))) {
        if (entry.result) entry.receive?.(entry.result.data, entry.result.ok);
    }
});

function nativeHint(host) {
    const controls = host.querySelector(':scope > [role="group"][aria-label]');
    // React 重建工具组时可能把它放在提醒之后。跳过插件节点，仍从同一个原生兄弟定位。
    let previous = controls?.previousElementSibling;
    if (previous?.id === ALERT_ID) previous = previous.previousElementSibling;
    const candidates = controls ? [previous] : Array.from(host.children);
    return candidates.find(el => {
        if (!el || el.id === ALERT_ID || !el.matches('div, a[href*="/b/"]') || !el.lastElementChild) return false;
        return getComputedStyle(el).position === 'absolute' &&
            getComputedStyle(el.lastElementChild).textOverflow === 'ellipsis';
    });
}

function render(page) {
    if (!page.pending || !page.host) {
        page.node.remove();
        page.resize?.disconnect();
        page.hint = null;
        return;
    }
    const hint = nativeHint(page.host);
    const label = page.node.firstElementChild;
    // 复制当前游戏类名，共用原生定位、主题和媒体查询。独立节点保留原倒计时链接的点击区域。
    const outerClass = hint?.className || 'sc-poaching-fallback';
    const innerClass = hint?.lastElementChild.className || '';
    if (page.node.className !== outerClass) page.node.className = outerClass;
    if (label.className !== innerClass) label.className = innerClass;
    const gap = hint ? hint.offsetHeight + (hint.tagName === 'A' ? 14 : 4) : 0;
    if (page.node.style.marginBottom !== gap + 'px') page.node.style.marginBottom = gap + 'px';
    if (page.hint !== hint) {
        page.resize?.disconnect();
        if (hint) page.resize?.observe(hint);
        page.hint = hint;
    }
    if (page.node.parentElement !== page.host) page.host.append(page.node);
}

function updateDeadline(page) {
    clearTimeout(page.deadlineTimer);
    const now = Date.now();
    const deadline = page.deadlines.find(time => time > now);
    const label = page.node.firstElementChild;
    page.pending = deadline !== undefined || page.hasUndatedOffer;
    if (deadline === undefined) {
        label.textContent = '有高管被挖，待处理';
        return;
    }

    const date = new Date(deadline);
    const midnight = new Date(now).setHours(24, 0, 0, 0);
    const day = deadline >= midnight ? '明天' : '';
    const pad = value => String(value).padStart(2, '0');
    label.textContent = `高管被挖 ${day}${pad(date.getHours())}:${pad(date.getMinutes())}离开`;

    // 只在跨日或最早一笔到期时重新选择时间，后台挂起后按当前时刻跳过已过期的记录。
    page.deadlineTimer = setTimeout(() => {
        if (session !== page || !onMap()) return;
        updateDeadline(page);
        sync(page);
    }, Math.min(midnight, deadline) - now);
}

function sync(page, reload = false) {
    if (session !== page || !onMap()) return;
    const host = mapHost();
    if (host !== page.host) {
        page.unsubscribe?.();
        page.host = host;
        page.store = host && findStore(host);
        page.unsubscribe = page.store?.subscribe?.(() => {
            if (companyKey(page.store) !== page.owner) sync(page);
        });
    }
    const owner = companyKey(page.store);
    if (reload || owner !== page.owner) {
        if (current && current.key !== owner) resetCapture();
        page.owner = owner;
        const offers = owner ? readCache(owner).offers : [];
        page.deadlines = offers.map(offer => offer.deadline).filter(Number.isFinite).sort((a, b) => a - b);
        page.hasUndatedOffer = offers.some(offer => offer.deadline === null);
        updateDeadline(page);
    }
    render(page);
}

function init() {
    if (!enabled()) {
        waiting = [];
        resetCapture();
        return destroy();
    }
    if (!onMap()) return destroy();
    if (session) return;
    const node = document.createElement('div');
    node.id = ALERT_ID;
    node.setAttribute('role', 'status');
    const label = document.createElement('span');
    node.append(label);
    const style = document.createElement('style');
    style.textContent = styleText;
    document.head.append(style);
    const page = { node, style, host: null, owner: null, pending: false, frame: 0 };
    session = page;
    const schedule = () => {
        if (session !== page || page.frame) return;
        page.frame = requestAnimationFrame(() => { page.frame = 0; sync(page); });
    };
    page.observer = new MutationObserver(records => {
        if (mapHost() !== page.host || (page.pending && records.some(({ target }) =>
            target === page.host || target.parentElement === page.host || page.hint?.contains(target)))) schedule();
    });
    page.observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    page.resize = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    page.onVisible = () => {
        if (!document.hidden) sync(page, true);
    };
    page.onStorage = event => {
        if (page.owner && (event.key === page.owner || event.key === null)) sync(page, true);
    };
    window.addEventListener('storage', page.onStorage);
    document.addEventListener('visibilitychange', page.onVisible);
    sync(page);
}

function destroy() {
    const page = session;
    if (!page) return;
    session = null;
    clearTimeout(page.deadlineTimer);
    window.removeEventListener('storage', page.onStorage);
    page.unsubscribe?.();
    page.observer.disconnect();
    page.resize?.disconnect();
    cancelAnimationFrame(page.frame);
    document.removeEventListener('visibilitychange', page.onVisible);
    page.node.remove();
    page.style.remove();
}

window.SC_Modules = window.SC_Modules || {};
window.SC_Modules.executivePoachingAlert = { init, destroy };
