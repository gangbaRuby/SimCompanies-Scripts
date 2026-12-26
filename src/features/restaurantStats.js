import './pageModuleConfig.js';
import { Network } from '../core/network.js';
import { resourceIdNameMap } from '../constants/resourceMap.js';
import { subscribeRestaurantCapture, refreshRestaurantCapture } from '../core/regionDataCapture.js';
import { findRestaurantMenuContainer, getRestaurantPageSlot } from '../utils/restaurantPageSections.js';
import {
    saveRestaurantBuildings, saveRestaurantRuns, listRestaurants, readRestaurantHistory,
    nextRestaurantRead, delayRestaurantReads, RESTAURANT_CYCLE_MS
} from '../core/restaurantStatsStore.js';

const ownerScope = owner => owner && [owner.realmId, owner.companyId, owner.challengeStart || ''].join(':');
const MAX_TIMER_DELAY = 2 ** 31 - 1;
const READ_TIMEOUT_MS = 20_000;
const PAGE_SIZE = 30;
const PASSIVE_READ_TIMEOUT_MS = 45_000;
const INITIAL_READ_GRACE_MS = 5_000;
const MODULE_KEY = 'restaurantStats';
const HEADINGS = ['餐馆名称', '菜单价', '利润', '评分变化', '上座率'];
const TABLE_HEADINGS = ['结算时间', ...HEADINGS, '操作'];
const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const signed = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
const displayTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' });

let scope = null;
let lastScope = null;
let directoryScope = null;
let pendingBuildings = null;
let initialReadTimes = new Map();
let work = Promise.resolve();
let sequence = 0;
let captureGeneration = 0;
let timer;
let activeRead;
let suspended = false;
let storageFailed = false;
let accessDenied = false;
let readiness = '';
const pendingResponses = [];
const naturalReads = new Map();
const views = new Set();
let menuView = null;
let pageView = null;
let pageWatchTimer = null;
let pageTurn = 0;

function isEnabled() {
    return typeof window.isPageModuleEnabled === 'function' &&
        window.isPageModuleEnabled(MODULE_KEY, false);
}

function stopTimer() {
    clearTimeout(timer);
    timer = null;
    sequence += 1;
}

function schedule() {
    stopTimer();
    if (!isEnabled() || !scope || scope !== directoryScope || suspended || activeRead || accessDenied) return;
    const owner = scope;
    const turn = sequence;
    const isCurrent = () => isEnabled() && turn === sequence && scope === owner &&
        !suspended && !activeRead && !accessDenied;
    void work.then(async () => {
        if (!isCurrent()) return;
        const now = Date.now();
        const excluded = new Set();
        let naturalWake = Infinity;
        for (const [order, read] of naturalReads) {
            if (read.expiresAt <= now) {
                naturalReads.delete(order);
            } else {
                excluded.add(read.buildingId);
                naturalWake = Math.min(naturalWake, read.expiresAt);
            }
        }
        const { wakeAt } = await nextRestaurantRead(owner, excluded, null, initialReadTimes);
        if (!isCurrent()) return;
        const when = Math.min(wakeAt, naturalWake);
        if (!Number.isFinite(when)) return;
        timer = setTimeout(() => void claimAndRead(), Math.min(MAX_TIMER_DELAY, Math.max(0, when - Date.now())));

        async function claimAndRead() {
            try {
                if (!isCurrent()) return;
                const { buildingId } = await nextRestaurantRead(owner, excluded,
                    id => isCurrent() && ![...naturalReads.values()].some(read => read.buildingId === id), initialReadTimes);
                if (buildingId && isCurrent()) await readRuns(buildingId);
            } catch {
                storageFailed = true;
                refresh();
                return;
            }
            if (isCurrent()) {
                schedule();
            }
        }
    }).catch(() => {
        if (!isCurrent()) return;
        storageFailed = true;
        refresh();
    });
}

async function readRuns(buildingId) {
    if (!isEnabled()) return;
    const controller = new AbortController();
    activeRead = controller;
    const timeout = setTimeout(() => controller.abort(), READ_TIMEOUT_MS);
    const url = '/api/v2/companies/buildings/' + buildingId + '/restaurant-runs/';
    const owner = scope;
    try {
        // 主动 GET 也经同一捕获路径入库。浏览器仍正常接收响应。
        const response = await fetch(url, Network.getRequestOptions(url, { signal: controller.signal, cache: 'no-store' }));
        if (scope !== owner || suspended) return;
        if (response.status === 401 || response.status === 403) {
            accessDenied = true;
            readiness = '营业记录暂时无法补读。打开餐馆后可读取游戏加载的记录。';
        } else if (response.status === 429) {
            const retryAfter = response.headers.get('Retry-After');
            const delay = retryAfter && Number.isFinite(Number(retryAfter))
                ? Date.now() + Number(retryAfter) * 1000
                : Date.parse(retryAfter || '');
            await delayRestaurantReads(Math.max(Date.now() + 5 * 60_000, delay || 0));
            readiness = '游戏限制了读取频率，稍后打开餐馆可查看记录。';
        } else if (!response.ok) {
            readiness = '营业记录暂时无法补读。';
        } else {
            // 读到响应体结束再释放本次读取，超时也覆盖读取响应体的过程。
            await response.arrayBuffer();
        }
    } catch {
        if (scope === owner && !suspended && !controller.signal.aborted) readiness = '营业记录暂时无法补读。';
    } finally {
        clearTimeout(timeout);
        activeRead = null;
        refresh();
        schedule();
    }
}

function handleRestaurantCapture(event) {
    if (event.type === 'identity') {
        captureGeneration += 1;
        pendingBuildings = null;
        scope = ownerScope(event.owner);
        directoryScope = null;
        initialReadTimes.clear();
        if (scope && scope !== lastScope) {
            lastScope = scope;
            storageFailed = false;
            for (const state of views) resetFilters(state);
        }
        naturalReads.clear();
        pendingResponses.length = 0;
        accessDenied = false;
        readiness = '';
        activeRead?.abort();
        refresh();
        schedule();
        return;
    }
    const owner = ownerScope(event.owner);
    if (scope !== owner) return;
    // 捕获层不重复通知相同目录。保留最新目录直到处理完成，快速关开后可由新一轮接手。
    const enabled = isEnabled();
    const generation = captureGeneration;
    if (event.type === 'buildings') pendingBuildings = { event, generation: enabled ? generation : null };
    if (!enabled) return;
    const isCurrent = () => scope === owner && generation === captureGeneration;
    if (event.type === 'runsStart') {
        naturalReads.set(event.order, { buildingId: event.buildingId, expiresAt: Date.now() + PASSIVE_READ_TIMEOUT_MS });
        schedule();
        return;
    }
    work = work.then(async () => {
        if (!isCurrent()) return;
        if (event.type === 'buildings') {
            const activeIds = await saveRestaurantBuildings(owner, event.data, event.requestedAt);
            if (isCurrent()) {
                if (pendingBuildings?.event === event) pendingBuildings = null;
                directoryScope = owner;
                // 每家餐馆首次出现在本页真实目录时，给游戏自己的请求留出时间。重复目录不延后。
                if (activeIds && !event.cached) {
                    const readyAt = Date.now() + INITIAL_READ_GRACE_MS;
                    initialReadTimes = new Map(Array.from(activeIds, id => [id, initialReadTimes.get(id) ?? readyAt]));
                }
                for (const entry of pendingResponses.splice(0)) {
                    if (!isCurrent()) return;
                    const saved = await saveRestaurantRuns(owner, entry.buildingId, entry.data, entry.requestedAt);
                    if (!isCurrent()) return;
                    if (!saved && event.cached) pendingResponses.push(entry);
                }
            }
        } else if (Array.isArray(event.data)) {
            const saved = await saveRestaurantRuns(owner, event.buildingId, event.data, event.requestedAt);
            if (isCurrent() && saved) {
                readiness = '';
                accessDenied = false;
            } else if (isCurrent() && !initialReadTimes.has(event.buildingId)) {
                // 新餐馆可能还不在旧缓存中，保留先到的响应，等下一份真实目录核对归属。
                pendingResponses.push(event);
            }
        }
        if (isCurrent()) storageFailed = false;
    }).catch(() => {
        if (isCurrent()) storageFailed = true;
    }).finally(() => {
        if (event.type === 'runsEnd') naturalReads.delete(event.order);
        refresh();
        schedule();
    });
}
subscribeRestaurantCapture(handleRestaurantCapture);
if (isEnabled()) refreshRestaurantCapture();

window.addEventListener('pagehide', () => {
    suspended = true;
    stopTimer();
    activeRead?.abort();
    destroy();
    destroyPage();
});
window.addEventListener('pageshow', () => {
    suspended = false;
    refreshEnabled();
});

function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
}

function action(label, handler) {
    const button = element('button', label, 'SimcompaniesRetailCalculation-action-btn');
    button.type = 'button';
    button.onclick = handler;
    return button;
}

function resetFilters(state) {
    state.history = false;
    state.statusView = false;
    state.offset = 0;
    state.detailKey = null;
    state.restaurant.value = '';
    state.from.value = state.through.value = '';
}

function showHistory(state, buildingId) {
    resetFilters(state);
    state.history = true;
    state.restaurant.value = buildingId ? String(buildingId) : '';
    refreshView(state);
}

function dateRange(state) {
    const from = state.from.value ? new Date(state.from.value + 'T00:00:00') : null;
    const through = state.through.value ? new Date(state.through.value + 'T00:00:00') : null;
    if (through) through.setDate(through.getDate() + 1);
    return [from?.getTime() ?? 0, through ? through.getTime() - 1 : 8.64e15];
}

function setRestaurantOptions(state, restaurants) {
    const selected = state.restaurant.value;
    const options = restaurants.map(item => new Option(item.name, String(item.buildingId)));
    state.restaurant.replaceChildren(new Option('全部餐馆', ''), ...options);
    state.restaurant.value = options.some(option => option.value === selected) ? selected : '';
}

const detailKey = record => record.buildingId + ':' + record.runId;
const settlementTime = record => Number.isFinite(record.endedAt) ? displayTime.format(record.endedAt) : '时间未记录';

const money = value => Number.isFinite(value)
    ? (value < 0 ? '−' : '') + '$' + decimal.format(Math.abs(value)) : '—';
const percent = value => Number.isFinite(value) ? decimal.format(value) + '%' : '—';
const ratio = (value, total) => Number.isFinite(value) && total > 0 ? value / total * 100 : null;

function finances(record) {
    const { revenue, cogs, wages, profit, foodTaken, foodReturned } = record;
    const cost = Number.isFinite(cogs) && Number.isFinite(wages) ? cogs + wages : null;
    const hourly = Number.isFinite(profit) ? profit / (RESTAURANT_CYCLE_MS / 3600000) : null;
    return [
        ['营业收入', revenue], ['取用食材', foodTaken], ['实际食材成本', record.foodConsumed ?? cogs],
        ['退回食材', foodReturned], ['退回金额占比', ratio(foodReturned, foodTaken), true],
        ['工资', wages], ['每小时利润', hourly], ['成本利润率', ratio(profit, cost), true]
    ];
}

function renderSummary(state, item, now) {
    const cell = element('div', '', 'sc-restaurant-summary');
    const { latest, snapshot, openRun } = item;
    const started = Math.max(snapshot?.startedAt || 0, openRun?.startedAt || 0);
    const inProgress = started > (latest?.startedAt ?? 0);
    const due = inProgress ? started + RESTAURANT_CYCLE_MS : 0;
    const waiting = (item.cycles || []).some(cycle => cycle.startedAt + RESTAURANT_CYCLE_MS <= now);
    if (inProgress && due > now) {
        const current = openRun?.startedAt === started ? openRun : null;
        const parts = ['营业中', '预计 ' + displayTime.format(due) + ' 结算'];
        if (Number.isFinite(current?.menuPrice)) parts.push('本轮菜单价 ' + money(current.menuPrice));
        if (Number.isFinite(current?.foodTaken)) parts.push('取用食材 ' + money(current.foodTaken));
        if (Number.isFinite(current?.wages)) parts.push('工资 ' + money(current.wages));
        if (waiting) parts.push('上一轮等待结算');
        cell.append(element('div', parts.join(' · ')));
        state.nextEnd = Math.min(state.nextEnd, due);
    } else if (waiting || inProgress) {
        cell.append(element('div', '等待结算'));
    } else if (snapshot && !snapshot.startedAt && snapshot.requestedAt) {
        cell.append(element('div', '未营业'));
    }
    // 快照只作提示，避免把上一轮的上座率和当前设置的售价混入同一笔收益。
    if (snapshot && (!latest || (waiting && snapshot.requestedAt > latest.requestedAt))) {
        const parts = [];
        if (Number.isFinite(snapshot.rating)) parts.push('评分 ' + decimal.format(snapshot.rating));
        if (Number.isFinite(snapshot.occupancy)) parts.push('上座率 ' + percent(snapshot.occupancy * 100));
        if (Number.isFinite(snapshot.menuPrice) && openRun?.menuPrice == null) {
            parts.push('菜单设置 ' + money(snapshot.menuPrice));
        }
        if (parts.length) cell.append(element('div', '建筑信息 · ' + parts.join(' · ')));
    }
    // 结算可能早于建筑快照更新，运营视图仍需保留这家店，不推断它是否已再次开业。
    if (!cell.childElementCount) cell.append(element('div', '暂无运营信息'));
    cell.prepend(element('strong', item.name));
    return cell;
}

function detailsButton(state, record) {
    const details = element('button', '详情', 'sc-restaurant-history-link');
    details.type = 'button';
    details.setAttribute('aria-label', '查看 ' + record.name + ' ' + settlementTime(record) + ' 的营业详情');
    details.onclick = () => {
        state.detailKey = detailKey(record);
        renderRunDetails(state, record);
        state.detail.scrollIntoView({ block: 'nearest' });
    };
    return details;
}

function renderRunDetails(state, record) {
    state.detail.classList.toggle('sc-collapsed', !record);
    state.detail.replaceChildren();
    if (!record) return;
    const header = element('div', '', 'sc-restaurant-actions');
    header.append(element('strong', record.name + ' · ' + settlementTime(record)),
        action('收起详情', () => { state.detailKey = null; renderRunDetails(state, null); }));
    const rating = Number.isFinite(record.rating) ? decimal.format(record.rating) : '—';
    const newRating = Number.isFinite(record.newRating) ? decimal.format(record.newRating) : '—';
    const change = Number.isFinite(record.ratingChange) ? signed.format(record.ratingChange) : '—';
    const score = element('p', '', 'sc-restaurant-score');
    const scores = element('span');
    scores.append(rating + ' ', element('span', '→', 'sc-restaurant-score-arrow'), ' ' + newRating);
    score.append(element('strong', '评分：'), scores, element('span', '（变化 ' + change + '）'));
    const review = element('p', '', 'sc-restaurant-review');
    review.append(element('strong', '评语：'), record.review || '本次评价未记录。');
    state.detail.append(header, score, review);
    const price = Number.isFinite(record.menuPrice) ? '$' + decimal.format(record.menuPrice) : '—';
    const profit = Number.isFinite(record.profit) ? (record.profit < 0 ? '−' : '') + '$' + decimal.format(Math.abs(record.profit)) : '—';
    const occupancy = Number.isFinite(record.occupancy) ? decimal.format(record.occupancy) + '%' : '—';
    const metrics = element('p', '', 'sc-restaurant-detail-metrics');
    metrics.append(...['菜单价：' + price, '利润：' + profit, '上座率：' + occupancy]
        .map(value => element('span', value)));
    const costs = element('dl', '', 'sc-restaurant-finances');
    for (const [label, value, isPercent] of finances(record)) {
        if (!Number.isFinite(value)) continue;
        const pair = element('div');
        if (label === '成本利润率') pair.title = '利润 ÷（实际食材成本 + 工资）';
        pair.append(element('dt', label), element('dd', isPercent ? percent(value) : money(value)));
        costs.append(pair);
    }
    state.detail.append(metrics);
    if (costs.childElementCount) state.detail.append(costs);
    state.detail.append(element('strong', '本次菜单'));
    const menu = record.menu;
    if (!menu) {
        state.detail.append(element('p', '本次菜单未记录。'));
        return;
    }
    if (menu.items.length || menu.dropped.length) {
        const wrap = element('div', '', 'sc-restaurant-table-wrap');
        const table = element('table');
        table.setAttribute('aria-label', '本次营业菜单');
        table.createTHead().insertRow().append(...['菜品', '供应方式', '平均品质']
            .map(label => element('th', label)));
        const body = table.createTBody();
        for (const [items, served] of [[menu.items, true], [menu.dropped, false]]) {
            for (const item of items) {
                const row = body.insertRow();
                const serving = item.serving === 'TOP' ? '优先高品质' : item.serving === 'BOTTOM' ? '优先低品质' : '—';
                const name = resourceIdNameMap[item.kind] || '菜品 #' + item.kind;
                const quality = served && Number.isFinite(item.avgQuality) ? 'Q' + decimal.format(item.avgQuality) : '—';
                row.append(element('td', served ? name : name + '（缺货）'), element('td', serving), element('td', quality));
            }
        }
        wrap.append(table);
        state.detail.append(wrap);
    } else state.detail.append(element('p', '本次未供应菜品。'));
    state.detail.append(element('p', menu.goodService === true ? '本轮聘请了专业人士'
        : menu.goodService === false ? '本轮未聘请专业人士' : '本轮服务情况未记录。'));
}

function renderRows(state, rows) {
    const result = [];
    const summaries = [];
    const now = Date.now();
    state.nextEnd = Infinity;
    let selected = null;
    for (const item of rows) {
        const { name, buildingId } = item;
        const row = element('tr');
        const record = state.history ? item : item.latest;
        const time = element('td', record ? settlementTime(record) : '—');
        if (Number.isFinite(record?.endedAt)) time.title = new Date(record.endedAt).toISOString();
        const title = element('td', '', 'sc-restaurant-name');
        title.title = name;
        if (state.history) title.textContent = name;
        else {
            const link = element('button', name, 'sc-restaurant-history-link');
            link.type = 'button';
            link.onclick = () => showHistory(state, buildingId);
            title.append(link);
        }
        row.append(time, title);
        if (record) {
            if (detailKey(record) === state.detailKey) selected = record;
            row.append(...[money(record.menuPrice), money(record.profit),
                Number.isFinite(record.ratingChange) ? signed.format(record.ratingChange) : '—',
                percent(record.occupancy)].map(value => element('td', value)));
            const actions = element('td');
            actions.append(detailsButton(state, record));
            row.append(actions);
        } else {
            const empty = element('td', item.historyEmpty ? '暂无营业记录' : '尚无已结算收益');
            empty.colSpan = TABLE_HEADINGS.length - 2;
            row.append(empty);
        }
        result.push(row);
        if (!state.history) summaries.push(renderSummary(state, item, now));
    }
    state.body.replaceChildren(...result);
    state.summaries.replaceChildren(...summaries);
    if (Number.isFinite(state.nextEnd)) {
        state.endTimer = setTimeout(() => refreshView(state), Math.min(MAX_TIMER_DELAY, Math.max(0, state.nextEnd - Date.now())));
    }
    if (!selected) state.detailKey = null;
    renderRunDetails(state, selected || null);
}

function refresh() {
    for (const state of views) refreshView(state);
    if (pageWatchTimer !== null) void syncPage();
}

function refreshView(state) {
    clearTimeout(state.endTimer);
    const owner = scope;
    const token = ++state.token;
    const current = () => views.has(state) && token === state.token && scope === owner;
    void (async () => {
        state.root.classList.toggle('sc-restaurant-history', state.history);
        state.root.classList.toggle('sc-restaurant-status-view', state.statusView && !state.history);
        state.heading.textContent = state.history ? '营业历史'
            : state.statusView ? '当前餐馆运营情况' : '餐馆收益统计';
        state.toggleView.textContent = state.statusView ? '最近结算' : '当前餐馆运营情况';
        state.toggleView.setAttribute('aria-pressed', String(state.statusView));
        state.head.replaceChildren(...TABLE_HEADINGS.map(label => element('th', label)));
        state.status.textContent = '';
        state.exportButton.disabled = true;
        state.prev.disabled = state.next.disabled = true;
        if (!owner) {
            state.body.replaceChildren();
            state.summaries.replaceChildren();
            state.detailKey = null;
            renderRunDetails(state, null);
            state.status.textContent = '等待游戏加载当前公司。';
            return;
        }
        const restaurants = (await listRestaurants(owner)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        if (!current()) return;
        setRestaurantOptions(state, restaurants);
        const [from, through] = dateRange(state);
        if (!(from <= through)) {
            state.body.replaceChildren();
            state.summaries.replaceChildren();
            state.detailKey = null;
            renderRunDetails(state, null);
            state.status.textContent = '开始日期应早于或等于结束日期。';
            return;
        }
        const rows = state.history
            ? await readRestaurantHistory(owner, Number(state.restaurant.value), from, through, state.offset, PAGE_SIZE + 1)
            : restaurants.filter(item => item.active);
        if (!current()) return;
        state.prev.disabled = state.offset === 0;
        state.next.disabled = rows.length <= PAGE_SIZE;
        renderRows(state, state.history ? rows.slice(0, PAGE_SIZE) : rows);
        state.exportButton.disabled = state.history ? !rows.length : !restaurants.some(item => item.latest);
        state.status.textContent = storageFailed ? '餐馆记录暂时无法保存。' : readiness;
        if (!state.status.textContent && !rows.length) {
            if (state.history) state.status.textContent = '这段时间还没有营业记录。';
            else state.status.textContent = directoryScope === owner ? '当前公司没有餐馆。'
                : '还没有餐馆数据。进入游戏地图后可读取餐馆列表。';
        } else if (!state.status.textContent && !state.history && rows.every(item => !item.latest) &&
            rows.some(item => !item.openRun && !item.historyEmpty && (item.initialReadAt || !initialReadTimes.has(item.buildingId)))) {
            state.status.textContent = '打开餐馆后可读取近期营业记录。';
        }
    })().catch(() => {
        if (!current()) return;
        state.body.replaceChildren();
        state.summaries.replaceChildren();
        state.detailKey = null;
        renderRunDetails(state, null);
        state.status.textContent = '暂时无法读取餐馆记录。';
    });
}

function csvField(value, isPercent = false) {
    if (typeof value === 'string' && (/^\s*[=+@-]/.test(value) || /^[\t\r\n]/.test(value))) value = "'" + value;
    // 只有本地计算的有限数值才附加百分号，餐馆名、评语等文本仍按原规则防公式。
    if (isPercent && Number.isFinite(value)) value += '%';
    return '"' + String(value ?? '').replaceAll('"', '""') + '"';
}

function csvRow(record) {
    const round = value => Number.isFinite(value) ? Number(value.toFixed(6)) : null;
    const endedAt = Number.isFinite(record.endedAt) ? new Date(record.endedAt).toISOString() : null;
    return [
        csvField(endedAt), csvField(record.name), csvField(record.menuPrice), csvField(record.profit),
        csvField(round(record.ratingChange)), csvField(round(record.occupancy), true),
        csvField(record.rating), csvField(record.newRating), csvField(record.review),
        ...finances(record).map(([, value, isPercent]) => csvField(round(value), isPercent))
    ].join(',');
}

async function downloadCsv(state) {
    const owner = scope;
    const [from, through] = state.history ? dateRange(state) : [0, 8.64e15];
    const buildingId = state.history ? Number(state.restaurant.value) : 0;
    if (!owner || from > through) return;
    try {
        const rows = await readRestaurantHistory(owner, buildingId, from, through);
        if (!views.has(state) || scope !== owner || !rows.length) return;
        const lines = [['结算时间（UTC）', ...HEADINGS, '营业前评分', '营业后评分', '顾客评价',
            ...finances({}).map(([label]) => label)].join(',')];
        for (const record of rows) lines.push(csvRow(record));
        const url = URL.createObjectURL(new Blob(['\uFEFF', lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
        const link = element('a');
        link.href = url;
        link.download = '餐馆收益-' + new Date().toISOString().slice(0, 10) + '.csv';
        state.root.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
        if (views.has(state) && scope === owner) state.status.textContent = '导出餐馆记录失败。';
    }
}

function init(root, onBack) {
    if (!isEnabled()) return;
    if (menuView?.root === root && root.contains(menuView.heading)) return;
    destroy();
    menuView = createView(root, onBack);
    refreshRestaurantCapture();
    refreshView(menuView);
}

function refreshEnabled() {
    if (!isEnabled()) {
        captureGeneration += 1;
        stopTimer();
        activeRead?.abort();
        naturalReads.clear();
        pendingResponses.length = 0;
        destroy();
        destroyPage();
        return;
    }
    refreshRestaurantCapture();
    if (pendingBuildings && pendingBuildings.generation !== captureGeneration) {
        handleRestaurantCapture(pendingBuildings.event);
    }
    schedule();
    if (getPageBuildingId()) initPage();
}

function createView(root, onBack) {
    const state = { root, history: false, statusView: false, offset: 0, token: 0, detailKey: null };
    views.add(state);
    root.classList.add('sc-restaurant-stats');
    const header = element('div', '', 'sc-restaurant-actions');
    const back = action('返回', () => {
        if (state.history) {
            resetFilters(state);
            refreshView(state);
        } else onBack?.();
    });
    if (!onBack) back.classList.add('sc-restaurant-history-only');
    state.heading = element('strong', '餐馆收益统计');
    state.toggleView = action('当前餐馆运营情况', () => {
        if (state.history) return;
        state.statusView = !state.statusView;
        state.detailKey = null;
        renderRunDetails(state, null);
        refreshView(state);
    });
    state.toggleView.classList.add('sc-restaurant-overview-only');
    state.toggleView.setAttribute('aria-pressed', 'false');
    state.exportButton = action('导出 CSV', () => void downloadCsv(state));
    header.append(back, state.heading, state.toggleView,
        action('全部历史', () => showHistory(state)), state.exportButton);

    const filters = element('div', '', 'sc-restaurant-actions sc-restaurant-history-only');
    state.restaurant = element('select');
    state.restaurant.setAttribute('aria-label', '筛选餐馆');
    state.from = element('input');
    state.through = element('input');
    for (const [input, label] of [[state.from, '开始日期'], [state.through, '结束日期']]) {
        input.type = 'date';
        input.setAttribute('aria-label', label);
    }
    for (const input of [state.restaurant, state.from, state.through]) {
        input.onchange = () => { state.offset = 0; state.detailKey = null; refreshView(state); };
    }
    filters.append(state.restaurant, state.from, state.through);

    const tableWrap = element('div', '', 'sc-restaurant-table-wrap');
    const table = element('table');
    state.head = table.createTHead().insertRow();
    state.body = table.createTBody();
    tableWrap.append(table);

    state.summaries = element('div', '', 'sc-restaurant-summaries');
    state.summaries.setAttribute('aria-label', '当前营业状态');
    state.detail = element('section', '', 'sc-restaurant-detail sc-collapsed');
    state.detail.setAttribute('aria-label', '本次营业详情');
    state.status = element('div', '', 'sc-restaurant-status');
    state.status.setAttribute('role', 'status');
    const pages = element('div', '', 'sc-restaurant-actions sc-restaurant-history-only');
    state.prev = action('上一页', () => { state.offset = Math.max(0, state.offset - PAGE_SIZE); state.detailKey = null; refreshView(state); });
    state.next = action('下一页', () => { state.offset += PAGE_SIZE; state.detailKey = null; refreshView(state); });
    pages.append(state.prev, state.next);
    root.replaceChildren(header, filters, tableWrap, state.summaries, state.detail, state.status, pages);
    return state;
}

function destroyView(state) {
    if (!state) return;
    clearTimeout(state.endTimer);
    views.delete(state);
    state.token += 1;
    state.root.replaceChildren();
    state.root.classList.remove('sc-restaurant-history', 'sc-restaurant-status-view', 'sc-restaurant-stats');
}

function destroy() {
    destroyView(menuView);
    menuView = null;
}

function getPageBuildingId() {
    return location.pathname.match(/\/b\/(\d+)\/?$/)?.[1] || null;
}

function removePageView() {
    if (!pageView) return;
    const root = pageView.root;
    destroyView(pageView);
    pageView = null;
    root.remove();
}

async function syncPage() {
    const turn = ++pageTurn;
    const buildingId = getPageBuildingId();
    const owner = scope;
    const current = () => isEnabled() && pageWatchTimer !== null && turn === pageTurn &&
        scope === owner && getPageBuildingId() === buildingId && !suspended;
    if (!buildingId || !owner || suspended) {
        removePageView();
        return;
    }
    try {
        await work;
        if (!current()) return;
        const restaurants = await listRestaurants(owner);
        if (!current()) return;
        const restaurant = restaurants.find(item => item.active && String(item.buildingId) === buildingId);
        const container = restaurant && findRestaurantMenuContainer();
        if (!container) {
            removePageView();
            return;
        }
        const slot = getRestaurantPageSlot(container, 'earnings');
        if (pageView?.buildingId === buildingId && pageView.owner === owner &&
            pageView.root.parentElement === slot && slot.isConnected && pageView.root.contains(pageView.heading)) return;
        removePageView();
        const root = element('section', '', 'sc-restaurant-page-panel');
        root.setAttribute('aria-label', '餐馆收益');
        slot.append(root);
        pageView = createView(root);
        pageView.buildingId = buildingId;
        pageView.owner = owner;
        refreshView(pageView);
    } catch {
        if (current() && pageView) pageView.status.textContent = '暂时无法读取餐馆记录。';
    }
}

function initPage() {
    if (!isEnabled() || !getPageBuildingId()) {
        if (!isEnabled()) destroyPage();
        return;
    }
    if (pageWatchTimer === null) pageWatchTimer = setInterval(() => void syncPage(), 1200);
    refreshRestaurantCapture();
    void syncPage();
}

function destroyPage() {
    clearInterval(pageWatchTimer);
    pageWatchTimer = null;
    pageTurn += 1;
    removePageView();
}

window.SC_Modules = window.SC_Modules || {};
window.SC_Modules.restaurantStats = { init, destroy, initPage, destroyPage, setEnabled: refreshEnabled };
