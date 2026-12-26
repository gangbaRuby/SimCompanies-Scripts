import { normalizeBuildingKind } from '../constants/buildingMap.js';

export const RESTAURANT_CYCLE_MS = 12 * 60 * 60 * 1000;
const SETTLEMENT_GRACE_MS = 30 * 1000;
const REQUEST_INTERVAL_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 2;

const DB_NAME = 'sc-restaurant-stats';
let opening;

function openDatabase() {
    if (opening) return opening;
    opening = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = () => {
            const db = request.result;
            db.createObjectStore('restaurants', { keyPath: ['scope', 'buildingId'] });
            const runs = db.createObjectStore('runs', { keyPath: ['scope', 'buildingId', 'runId'] });
            runs.createIndex('byDate', ['scope', 'endedAt']);
            runs.createIndex('byRestaurantDate', ['scope', 'buildingId', 'endedAt']);
            db.createObjectStore('meta');
        };
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('历史库正在被其他页面使用'));
        request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = () => {
                db.close();
                opening = null;
            };
            resolve(db);
        };
    }).catch(error => {
        opening = null;
        throw error;
    });
    return opening;
}

function resultOf(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function transact(stores, mode, operation) {
    const db = await openDatabase();
    const tx = db.transaction(stores, mode);
    const completed = new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error || new Error('餐馆记录保存失败'));
    });
    try {
        const result = await operation(tx);
        await completed;
        return result;
    } catch (error) {
        try { tx.abort(); } catch { /* 事务可能已经结束。 */ }
        await completed.catch(() => {});
        throw error;
    }
}

const restaurantRange = scope => IDBKeyRange.bound([scope], [scope, []], false, true);
const apiTime = value => typeof value === 'string' ? Date.parse(value) : NaN;
const numericId = value => {
    const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    return Number.isSafeInteger(n) && n > 0 ? n : null;
};
const numberOrNull = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
const settlementId = value => numericId(value)?.toString() ||
    (typeof value === 'string' && value.trim() ? value : null);

function watchCycle(restaurant, startedAt) {
    // 只对建筑列表确认过的开工时间安排补读。
    if (!Number.isFinite(startedAt) || startedAt <= 0 || restaurant.latest?.startedAt >= startedAt) return;
    if (!restaurant.cycles.some(cycle => cycle.startedAt === startedAt)) {
        restaurant.cycles.push({ startedAt, runId: null, attempts: 0, retryAt: 0 });
    }
}

export async function saveRestaurantBuildings(scope, data, requestedAt) {
    return transact(['restaurants', 'meta'], 'readwrite', async tx => {
        const restaurants = tx.objectStore('restaurants');
        const meta = tx.objectStore('meta');
        const key = `directory:${scope}`;
        const previousAt = (await resultOf(meta.get(key))) ?? 0;
        if (requestedAt < previousAt) return null;
        const existing = await resultOf(restaurants.getAll(restaurantRange(scope)));
        const current = new Map(existing.map(item => [item.buildingId, item]));
        const activeIds = new Set();
        for (const building of data) {
            if (normalizeBuildingKind(building?.kind) !== 18) continue;
            const buildingId = numericId(building.id);
            if (!buildingId) continue;
            activeIds.add(buildingId);
            const restaurant = current.get(buildingId) ?? { scope, buildingId, cycles: [], latest: null };
            const name = [building.name, building.customName, building.restaurantProperties?.name]
                .find(value => typeof value === 'string' && value.trim());
            restaurant.active = true;
            restaurant.name = name?.trim() || restaurant.name || `餐馆 #${buildingId}`;
            // 地图快照不能充当某一轮的结算，尤其是自动续营时。
            const props = building.restaurantProperties;
            const busy = building.busy;
            const startedAt = busy?.category === 'o' || (busy?.category == null && busy?.restaurant_open)
                ? apiTime(busy.started) : NaN;
            restaurant.snapshot = {
                startedAt: Number.isFinite(startedAt) ? startedAt : null,
                menuPrice: numberOrNull(props?.menuPrice),
                rating: numberOrNull(props?.rating),
                occupancy: numberOrNull(props?.occupancy),
                requestedAt
            };
            watchCycle(restaurant, startedAt);
            restaurants.put(restaurant);
        }
        for (const restaurant of existing) {
            if (!restaurant.active || activeIds.has(restaurant.buildingId)) continue;
            restaurant.active = false;
            restaurant.cycles = [];
            restaurant.snapshot = restaurant.openRun = null;
            restaurants.put(restaurant);
        }
        meta.put(requestedAt, key);
        return activeIds;
    });
}

function normalizeRunMenu(menu) {
    const droppedItems = menu?.dropped ?? [];
    if (!Array.isArray(menu?.items) || !Array.isArray(droppedItems)) return null;
    const normalizeItem = (item, served) => {
        const kind = numericId(item?.kind);
        if (!kind) return null;
        const result = { kind, serving: ['TOP', 'BOTTOM'].includes(item.serving) ? item.serving : null };
        if (served) {
            result.avgQuality = numberOrNull(item.avgQuality);
            result.amount = numberOrNull(item.amount);
            if (result.avgQuality < 0) result.avgQuality = null;
            if (result.amount < 0) result.amount = null;
        }
        return result;
    };
    const items = menu.items.map(item => normalizeItem(item, true));
    const dropped = droppedItems.map(item => normalizeItem(item, false));
    if (items.includes(null) || dropped.includes(null)) return null;
    return { items, dropped, goodService: typeof menu.goodService === 'boolean' ? menu.goodService : null };
}

function normalizeSettlement(restaurant, run, runId, startedAt, requestedAt, previous) {
    // 只补齐同一条结算记录。开业时的 cogs 是预扣值，不得带入结算。
    const field = key => numberOrNull(run[key]) ?? previous?.[key] ?? null;
    const revenue = field('revenue');
    const foodConsumed = field('foodConsumed');
    const cogs = numberOrNull(run.cogs) ?? numberOrNull(run.foodConsumed) ?? previous?.cogs ?? foodConsumed;
    const wages = field('wages');
    const occupancy = numberOrNull(run.occupancy);
    const rating = field('rating');
    const newRating = field('newRating');
    return {
        scope: restaurant.scope,
        buildingId: restaurant.buildingId,
        runId,
        startedAt,
        endedAt: startedAt + RESTAURANT_CYCLE_MS,
        name: previous?.name ?? restaurant.name,
        menuPrice: numberOrNull(run.menuPrice) ?? previous?.menuPrice ?? null,
        revenue, cogs, wages, foodConsumed,
        foodTaken: field('foodTaken'),
        foodReturned: field('foodReturned'),
        profit: [revenue, cogs, wages].every(Number.isFinite) ? revenue - cogs - wages : previous?.profit ?? null,
        ratingChange: (rating !== null && newRating !== null ? newRating - rating : null) ?? previous?.ratingChange ?? null,
        rating, newRating,
        review: typeof run.review === 'string' ? run.review : previous?.review ?? null,
        // 菜单仅取同一营业记录的快照；缺字段的响应不抹掉已保存的详情。
        menu: normalizeRunMenu(run.menu) ?? previous?.menu ?? null,
        occupancy: (occupancy !== null ? occupancy * 100 : null) ?? previous?.occupancy ?? null,
        requestedAt
    };
}

export async function saveRestaurantRuns(scope, buildingId, data, requestedAt) {
    return transact(['restaurants', 'runs'], 'readwrite', async tx => {
        const restaurants = tx.objectStore('restaurants');
        const runs = tx.objectStore('runs');
        const restaurant = await resultOf(restaurants.get([scope, buildingId]));
        if (!restaurant?.active) return false;
        // 捕获层只传入成功解析的数组。空结果留在目录中，不制造虚假营业记录。
        if (!data.length && !restaurant.latest && !restaurant.openRun) restaurant.historyEmpty = true;
        for (const run of data) {
            const runId = settlementId(run?.id);
            const startedAt = apiTime(run?.datetime);
            if (!runId || !Number.isFinite(startedAt) || startedAt <= 0) continue;
            if (run.resolved === false) {
                if (restaurant.latest?.startedAt >= startedAt || restaurant.openRun?.startedAt > startedAt) continue;
                const cycle = restaurant.cycles.find(cycle => cycle.startedAt === startedAt);
                if (cycle) cycle.runId = runId;
                const old = restaurant.openRun?.runId === runId ? restaurant.openRun : null;
                if (!old || old.requestedAt <= requestedAt) {
                    restaurant.openRun = {
                        startedAt, runId, requestedAt,
                        menuPrice: numberOrNull(run.menuPrice) ?? old?.menuPrice ?? null,
                        foodTaken: numberOrNull(run.foodTaken) ?? old?.foodTaken ?? null,
                        wages: numberOrNull(run.wages) ?? old?.wages ?? null
                    };
                }
                continue;
            }
            if (run.resolved !== true) continue;
            const previous = await resultOf(runs.get([scope, buildingId, runId]));
            const record = previous?.requestedAt > requestedAt
                ? previous
                : normalizeSettlement(restaurant, run, runId, startedAt, requestedAt, previous);
            if (record !== previous) runs.put(record);
            if (restaurant.openRun?.startedAt <= record.startedAt || restaurant.openRun?.runId === runId) {
                restaurant.openRun = null;
            }
            restaurant.cycles = restaurant.cycles.filter(cycle =>
                cycle.runId !== runId && cycle.startedAt !== record.startedAt);
            if (!restaurant.latest || restaurant.latest.startedAt < record.startedAt ||
                restaurant.latest.runId === runId) restaurant.latest = record;
        }
        if (restaurant.latest || restaurant.openRun) delete restaurant.historyEmpty;
        restaurants.put(restaurant);
        return true;
    });
}

export function listRestaurants(scope) {
    return transact(['restaurants'], 'readonly', tx =>
        resultOf(tx.objectStore('restaurants').getAll(restaurantRange(scope))));
}

export function readRestaurantHistory(scope, buildingId, from, through, offset = 0, limit = Infinity) {
    return transact(['runs'], 'readonly', tx => new Promise((resolve, reject) => {
        const index = tx.objectStore('runs').index(buildingId ? 'byRestaurantDate' : 'byDate');
        const prefix = buildingId ? [scope, buildingId] : [scope];
        const range = IDBKeyRange.bound([...prefix, from], [...prefix, through]);
        const request = index.openCursor(range, 'prev');
        const rows = [];
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor || rows.length >= limit) {
                resolve(rows);
            } else if (offset) {
                cursor.advance(offset);
                offset = 0;
            } else {
                rows.push(cursor.value);
                cursor.continue();
            }
        };
    }));
}

function nextCheckAt(cycle) {
    return Math.max(cycle.startedAt + RESTAURANT_CYCLE_MS + SETTLEMENT_GRACE_MS, cycle.retryAt);
}

function planRestaurantRead(items, excluded, notBefore, initialReadTimes, now) {
    let settlement;
    let settlementAt = Infinity;
    let initial;
    let firstAt = Infinity;
    for (const restaurant of items) {
        if (!restaurant.active || excluded.has(restaurant.buildingId)) continue;
        for (const cycle of restaurant.cycles) {
            if (cycle.attempts >= MAX_ATTEMPTS) continue;
            const at = nextCheckAt(cycle);
            if (at < settlementAt) {
                settlementAt = at;
                settlement = restaurant;
            }
        }
        const readyAt = initialReadTimes?.get(restaurant.buildingId) ?? Infinity;
        if (readyAt < firstAt && !restaurant.latest && !restaurant.openRun && !restaurant.historyEmpty &&
            !restaurant.initialReadAt && !restaurant.cycles.some(cycle => cycle.attempts > 0)) {
            initial = restaurant;
            firstAt = readyAt;
        }
    }
    // 首次补读不能挤占已到期或下一个限流间隔内将要到期的结算。
    const initialAt = Math.max(notBefore, firstAt, now);
    if (initial && initialAt + REQUEST_INTERVAL_MS <= settlementAt) {
        return { candidate: initial, wakeAt: initialAt };
    }
    return { candidate: settlement, wakeAt: Math.max(notBefore, settlementAt) };
}

export async function nextRestaurantRead(scope, excluded, canClaim = null, initialReadTimes = null) {
    return transact(['restaurants', 'meta'], canClaim ? 'readwrite' : 'readonly', async tx => {
        const restaurants = tx.objectStore('restaurants');
        const meta = tx.objectStore('meta');
        const items = await resultOf(restaurants.getAll(restaurantRange(scope)));
        const notBefore = (await resultOf(meta.get('nextRequestAt'))) ?? 0;
        const now = Date.now();
        const { candidate, wakeAt } = planRestaurantRead(items, excluded, notBefore, initialReadTimes, now);
        if (wakeAt > now || !canClaim?.(candidate?.buildingId)) return { wakeAt };
        // 在跨标签共享的限流事务里领取一次机会。失败不等于空历史，也不反复重试首次请求。
        if (!candidate.latest && !candidate.openRun && !candidate.historyEmpty && !candidate.initialReadAt) {
            candidate.initialReadAt = now;
        }
        for (const cycle of candidate.cycles) {
            if (cycle.attempts < MAX_ATTEMPTS && nextCheckAt(cycle) <= now) {
                cycle.attempts += 1;
                cycle.retryAt = now + REQUEST_INTERVAL_MS;
            }
        }
        restaurants.put(candidate);
        meta.put(now + REQUEST_INTERVAL_MS, 'nextRequestAt');
        return { buildingId: candidate.buildingId };
    });
}

export function delayRestaurantReads(until) {
    return transact(['meta'], 'readwrite', async tx => {
        const meta = tx.objectStore('meta');
        const previous = (await resultOf(meta.get('nextRequestAt'))) ?? 0;
        if (until > previous) meta.put(until, 'nextRequestAt');
    });
}
