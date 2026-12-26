import { RegionData } from '../features/regionData.js';
import { getRealmIdFromLink } from './storage.js';

const restaurantListeners = new Set();
let refreshRestaurantContext = () => null;

export function refreshRestaurantCapture() {
    return refreshRestaurantContext();
}

export function subscribeRestaurantCapture(listener) {
    restaurantListeners.add(listener);
}

function notifyRestaurants(event) {
    for (const listener of restaurantListeners) {
        try { listener(event); } catch { /* 统计功能不能中断游戏请求。 */ }
    }
}

// 首屏通知可能早于地图挂载。只公开已经过代次、领域和公司校验的身份。
// undefined 表示本页尚未观察到身份查询，null 表示查询中或身份已失效。
let capturedIdentity;
const identityListeners = new Set();

export function getCapturedIdentity() {
    return capturedIdentity;
}

export function subscribeCapturedIdentity(listener) {
    identityListeners.add(listener);
    return () => identityListeners.delete(listener);
}

function publishIdentity(owner) {
    capturedIdentity = owner;
    for (const listener of identityListeners) {
        try { listener(owner); } catch { /* 消费方异常不影响原有领域数据捕获。 */ }
    }
}

// 仅消费已有响应；不发请求、不续期完整缓存、不接管主动更新或失败备用流程。
// 明确无高管时使用零加成；首次计算数据在内存收齐后保存，不把残缺响应当作零值。
export function installRegionDataCapture({ onBuildings } = {}) {
    const marker = '__scRegionDataCaptureInstalled';
    if (window[marker]) return;
    window[marker] = true;

    let sequence = 0;
    let identity = null;
    let identityEpoch = 0;
    let lastIdentitySequence = 0;
    let pendingRestaurantBuildings = null;
    const pendingRestaurantRuns = new Map();
    let lastRestaurantBuildingsOrder = 0;
    let restaurantOwner = null;
    let restaurantBuildingsLoaded = false;
    const latestChallengeStarts = new Map();
    let pendingData = null;
    const pendingSwitches = new Set();
    const lastApplied = new Map();
    const xhrRequests = new WeakMap();
    const validRealm = realm => realm === 0 || realm === 1 || realm === 2;
    const validId = id => Number.isSafeInteger(id) && id > 0;
    const object = value => value && typeof value === 'object' && !Array.isArray(value);

    function readCache(realmId) {
        if (!validRealm(realmId)) return null;
        try {
            const data = JSON.parse(localStorage.getItem(`SimcompaniesRetailCalculation_${realmId}`));
            return object(data) ? data : null;
        } catch { return null; }
    }

    function initialized(data, realmId) {
        return data?.realmId === realmId && validId(data.companyId) &&
            typeof data.company === 'string' && (data.timestamp === null ||
                (typeof data.timestamp === 'string' && Number.isFinite(Date.parse(data.timestamp)))) &&
            ['salesModifier', 'acceleration', 'recreationBonus', 'administration', 'adminBonus', 'saleBonus']
                .every(key => Number.isFinite(data[key])) && data.economyState != null &&
            Array.isArray(data.ResourcesRetailInfo) && object(data.sellingSpeedMultiplier);
    }

    function readIdentity() {
        // 页面公司链接和持久化缓存不能证明本次登录身份。
        // 身份仅来自本页已完成的 auth/sync 响应，查询或切换期间不猜测。
        return pendingSwitches.size === 0 ? identity : null;
    }

    function sameRestaurantOwner(a, b) {
        return a === b || !!(a && b && a.realmId === b.realmId &&
            a.companyId === b.companyId && a.challengeStart === b.challengeStart);
    }

    function setRestaurantOwner(owner) {
        if (sameRestaurantOwner(owner, restaurantOwner)) return;
        restaurantOwner = owner;
        restaurantBuildingsLoaded = false;
        notifyRestaurants({ type: 'identity', owner });
    }

    refreshRestaurantContext = () => {
        let owner = readIdentity();
        // 已观察到身份查询或切换后，等待本次结果，不恢复切换前的缓存身份。
        if (!owner && lastIdentitySequence !== 0) {
            setRestaurantOwner(null);
            return null;
        }
        const realmId = owner?.realmId ?? getRealmIdFromLink();
        const cached = readCache(realmId);
        const challengeStart = typeof cached?.challengeStart === 'string' && Number.isFinite(Date.parse(cached.challengeStart))
            ? new Date(cached.challengeStart).toISOString() : null;
        if (!owner && cached?.realmId === realmId && validRealm(realmId) && validId(cached.companyId) &&
            typeof cached.company === 'string' && cached.company.trim() && (realmId !== 2 || challengeStart)) {
            // 仅餐馆统计复用既有公司缓存；领域计算的 readIdentity/merge 校验保持原样。
            owner = { realmId, companyId: cached.companyId, company: cached.company, challengeStart };
        }
        setRestaurantOwner(owner);
        if (owner && !restaurantBuildingsLoaded && cached?.realmId === owner.realmId &&
            cached.companyId === owner.companyId && (owner.realmId !== 2 || challengeStart === owner.challengeStart) &&
            Array.isArray(cached.buildings) && !cached.buildings.some(building =>
                building?.companyId != null && Number(building.companyId) !== owner.companyId)) {
            restaurantBuildingsLoaded = true;
            // 缓存没有独立的建筑时间戳，以 0 初始化，不能覆盖已保存的较新建筑响应。
            notifyRestaurants({ type: 'buildings', owner, data: cached.buildings, requestedAt: 0, cached: true });
        }
        return restaurantOwner;
    };

    function classify(input, method) {
        try {
            const raw = typeof input === 'string' ? input : input?.url || input?.href;
            const url = new URL(raw, location.href);
            if (url.origin !== location.origin) return null;
            const path = url.pathname;
            const verb = String(method || input?.method || 'GET').toUpperCase();
            const route = fields => ({ ...fields, path: path.replace(/\/$/, '') });
            let match;
            if (verb === 'POST' && (match = path.match(/^\/api\/v1\/realm\/(\d+)\/sync\/?$/))) {
                return route({ type: 'sync', realmId: Number(match[1]) });
            }
            if (verb === 'POST' && /^\/api\/v1\/challenges\/restart\/?$/.test(path)) {
                return route({ type: 'restart', realmId: 2 });
            }
            if (verb !== 'GET') return null;
            if (/^\/api\/v3\/companies\/auth-data\/?$/.test(path)) return route({ type: 'auth' });
            if (/^\/api\/v2\/companies\/me\/buildings\/?$/.test(path)) return route({ type: 'buildings' });
            if ((match = path.match(/^\/api\/v2\/companies\/buildings\/(\d+)\/restaurant-runs\/?$/)) &&
                validId(Number(match[1]))) {
                return route({ type: 'restaurantRuns', buildingId: Number(match[1]) });
            }
            if ((match = path.match(/^\/api\/v3\/companies-by-company\/([012])\/[^/]+\/?$/))) {
                return route({ type: 'company', realmId: Number(match[1]) });
            }
            if ((match = path.match(/^\/api\/v3\/companies\/(me|\d+)\/executives\/?$/))) {
                return route({ type: 'executives', companyId: match[1] === 'me' ? null : Number(match[1]) });
            }
            if ((match = path.match(/^\/api\/v4\/([012])\/resources-retail-info\/?$/))) {
                return route({ type: 'retail', realmId: Number(match[1]) });
            }
            if ((match = path.match(/^\/api\/v2\/weather\/([012])\/?$/))) {
                return route({ type: 'weather', realmId: Number(match[1]) });
            }
        } catch { /* 非 URL 请求不参与截取。 */ }
        return null;
    }

    function beginRequest(input, method) {
        const route = classify(input, method);
        if (!route) return null;
        const order = ++sequence;
        const duringSwitch = pendingSwitches.size > 0;
        // auth 也可能揭示换账号/领域，发出时立即暂停依赖身份的写入。
        if (route.type === 'sync' || route.type === 'auth' || route.type === 'restart') {
            identity = null;
            publishIdentity(null);
            pendingData = null;
            pendingRestaurantBuildings = null;
            pendingRestaurantRuns.clear();
            identityEpoch++;
            lastIdentitySequence = order;
            setRestaurantOwner(null);
        }
        if (route.type === 'sync' || route.type === 'restart') {
            pendingSwitches.add(order);
            RegionData.setUpdateSuspended(true);
        }
        const owner = readIdentity();
        const realmId = route.realmId ?? owner?.realmId;
        const request = { ...route, order, epoch: identityEpoch, owner, duringSwitch,
            // 完整刷新已保存更新快照时，不再用更早发出的局部响应覆盖它。
            cacheTimestamp: readCache(realmId)?.timestamp,
            authTimestamps: route.type === 'auth' ? [0, 1, 2].map(realm => readCache(realm)?.timestamp) : null };
        if (route.type === 'buildings' || route.type === 'restaurantRuns') {
            request.requestedAt = Date.now();
            request.restaurantOwner = refreshRestaurantContext();
        }
        if (route.type === 'restaurantRuns') {
            if (request.restaurantOwner) startRestaurantRuns(request, request.restaurantOwner);
            else if (canWaitForRestaurantIdentity(request)) pendingRestaurantRuns.set(order, { request });
        }
        return request;
    }

    function merge(request, realmId, fields, companyId = null) {
        if (!validRealm(realmId)) return;
        const owner = request.type === 'auth' ? identity : request.owner;
        const ownsRealm = owner?.realmId === realmId && request.epoch === identityEpoch;
        // 挑战重开可能保留公司 ID，因此还必须绑定本次 challengeStart。
        if (realmId === 2 && (!ownsRealm || !owner.challengeStart)) return;
        const data = readCache(realmId);
        if (realmId === 2 && data?.companyId === owner.companyId &&
            Date.parse(data.challengeStart) > Date.parse(owner.challengeStart)) return;
        const timestamp = request.type === 'auth' ? request.authTimestamps[realmId] : request.cacheTimestamp;
        if (data?.timestamp !== timestamp) {
            pendingData = null;
            return;
        }
        const sameCompany = data?.realmId === realmId && data.companyId === (companyId ?? owner?.companyId);
        const sameAttempt = realmId !== 2 || (sameCompany && data.challengeStart === owner.challengeStart);
        const zeroBonuses = ownsRealm && owner.executivesUnavailable ? { adminBonus: 0, saleBonus: 0 } : {};
        if (realmId === 2) zeroBonuses.recreationBonus = 0;
        const patch = Object.fromEntries(Object.entries({ ...fields, ...(sameCompany ? zeroBonuses : {}) })
            .filter(([, value]) => value !== undefined));
        if (!Object.keys(patch).length) return;
        // 无高管不构成缺失；允许补齐旧缓存中没有写出的零加成。
        const ready = initialized({ ...data, ...(sameCompany ? zeroBonuses : {}) }, realmId) && sameAttempt &&
            (companyId === null || sameCompany);
        if (!ready) {
            // 只为明确无高管的公司收集首次数据。普通领域换账号仍交给原有完整更新。
            if (!ownsRealm || !owner.executivesUnavailable ||
                (realmId !== 2 && validId(data?.companyId) && !sameCompany)) return;
            if (!pendingData) pendingData = {
                realmId, companyId: owner.companyId, company: owner.company,
                ...(realmId === 2 ? { challengeStart: owner.challengeStart } : {}),
                ...zeroBonuses,
                // 尚无完整更新时间；原更新器将 null 视为过期，不推迟主动更新。
                timestamp: null
            };
            const key = `${realmId}:${owner.companyId}:${request.type}`;
            if ((lastApplied.get(key) || 0) > request.order) return;
            Object.assign(pendingData, patch, zeroBonuses);
            lastApplied.set(key, request.order);
            if (!initialized(pendingData, realmId)) return;
            // 同一公司/挑战才保留建筑等附加字段；跨挑战不继承上一轮数据。
            const existing = sameCompany && sameAttempt ? data : {};
            const complete = { ...existing, ...pendingData };
            if (typeof existing.timestamp === 'string' && Number.isFinite(Date.parse(existing.timestamp))) {
                complete.timestamp = existing.timestamp;
            }
            localStorage.setItem(`SimcompaniesRetailCalculation_${realmId}`, JSON.stringify(complete));
            pendingData = null;
            return;
        }
        const key = `${realmId}:${data.companyId}:${request.type}`;
        if ((lastApplied.get(key) || 0) > request.order) return;
        // 原 timestamp、建筑、仓库及其余字段完整保留，局部截取不冒充完整刷新。
        localStorage.setItem(`SimcompaniesRetailCalculation_${realmId}`, JSON.stringify({ ...data, ...patch }));
        lastApplied.set(key, request.order);
    }

    function receiveRestaurantBuildings(request, data, owner) {
        if (!owner || request.epoch !== identityEpoch || request.duringSwitch ||
            request.order < lastRestaurantBuildingsOrder) return;
        if (request.restaurantOwner && !sameRestaurantOwner(request.restaurantOwner, owner)) return;
        if (data.some(building => building?.companyId != null && Number(building.companyId) !== owner.companyId)) return;
        lastRestaurantBuildingsOrder = request.order;
        restaurantBuildingsLoaded = true;
        notifyRestaurants({ type: 'buildings', owner, data, requestedAt: request.requestedAt });
    }

    function canWaitForRestaurantIdentity(request) {
        return request.epoch === identityEpoch && !request.duringSwitch &&
            lastIdentitySequence !== 0 && request.order > lastIdentitySequence;
    }

    function startRestaurantRuns(request, owner) {
        const { buildingId, order } = request;
        notifyRestaurants({ type: 'runsStart', owner, buildingId, order });
    }

    function receiveRestaurantRuns(request, data, owner) {
        const { buildingId, order, requestedAt } = request;
        notifyRestaurants({ type: 'runsEnd', owner, buildingId, order, requestedAt, data });
    }

    function handleResponse(request, data) {
        try {
            if (request.type === 'auth' || request.type === 'sync') {
                const auth = data?.authCompany;
                if (request.order !== lastIdentitySequence || request.epoch !== identityEpoch ||
                    request.duringSwitch || pendingSwitches.size > 0) return;
                if (!validRealm(auth?.realmId) || !validId(auth.companyId) ||
                    typeof auth.company !== 'string' || !auth.company) return;
                if (request.type === 'sync' && auth.realmId !== request.realmId) return;
                const challengeStart = typeof auth.challengeStart === 'string' && Number.isFinite(Date.parse(auth.challengeStart))
                    ? new Date(auth.challengeStart).toISOString() : null;
                if (auth.realmId === 2 && !challengeStart) return;
                if (auth.realmId === 2) {
                    const cached = readCache(2);
                    const latest = Math.max(latestChallengeStarts.get(auth.companyId) || 0,
                        cached?.companyId === auth.companyId ? Date.parse(cached.challengeStart) || 0 : 0);
                    if (Date.parse(challengeStart) < latest) return;
                    latestChallengeStarts.set(auth.companyId, Date.parse(challengeStart));
                }
                identity = { realmId: auth.realmId, companyId: auth.companyId, company: auth.company, challengeStart,
                    executivesUnavailable: auth.realmId === 2 || data.levelInfo?.capabilities?.executives === false };
                lastIdentitySequence = request.order;
                publishIdentity(identity);
                refreshRestaurantContext();
                if (pendingRestaurantBuildings) {
                    const pending = pendingRestaurantBuildings;
                    pendingRestaurantBuildings = null;
                    receiveRestaurantBuildings(pending.request, pending.data, identity);
                }
                for (const { request: pending, data } of pendingRestaurantRuns.values()) {
                    if (pending.finished) receiveRestaurantRuns(pending, data, identity);
                    else startRestaurantRuns(pending, identity);
                }
                pendingRestaurantRuns.clear();
                // sync 仅用于隔离切换中的响应，不扩大此次数据截取范围。
                if (request.type === 'sync') return;
                merge(request, auth.realmId, {
                    company: auth.company,
                    salesModifier: Number.isFinite(auth.salesModifier) ? auth.salesModifier : undefined,
                    economyState: Number.isInteger(data.temporals?.economyState) ? data.temporals.economyState : undefined,
                    acceleration: Number.isFinite(data.levelInfo?.acceleration?.multiplier)
                        ? data.levelInfo.acceleration.multiplier : undefined
                }, auth.companyId);
            } else if (request.type === 'buildings') {
                if (!Array.isArray(data)) return;
                const owner = refreshRestaurantContext();
                if (owner) {
                    receiveRestaurantBuildings(request, data, owner);
                } else if (canWaitForRestaurantIdentity(request) &&
                    request.order > (pendingRestaurantBuildings?.request.order ?? 0)) {
                    // 建筑列表与本页身份同时加载时，等身份成功确认后交给统计模块。
                    pendingRestaurantBuildings = { request, data };
                }
                onBuildings?.(data);
            } else if (request.type === 'company') {
                const info = data?.companyPublicInfo;
                const owner = request.owner;
                if (!owner || request.epoch !== identityEpoch || owner.realmId !== request.realmId ||
                    info?.id !== owner.companyId ||
                    (info.realmId != null && info.realmId !== request.realmId)) return;
                merge(request, request.realmId, {
                    recreationBonus: Number.isFinite(data.infrastructure?.recreationBonus) ? data.infrastructure.recreationBonus : undefined,
                    administration: Number.isFinite(data.infrastructure?.administrationOverhead) ? data.infrastructure.administrationOverhead : undefined
                }, owner.companyId);
            } else if (request.type === 'executives') {
                const owner = request.owner;
                if (!owner || request.epoch !== identityEpoch ||
                    (request.companyId !== null && request.companyId !== owner.companyId)) return;
                const list = data?.executives;
                if (owner.executivesUnavailable) return;
                if (!Array.isArray(list)) return;
                const employed = list.filter(exec => exec?.currentWorkHistory != null);
                // 数字 ID URL 已限定公司，响应若另带 employerId 仍须一致。
                if (employed.some(exec => exec.currentWorkHistory.employerId != null &&
                    exec.currentWorkHistory.employerId !== owner.companyId)) return;
                // me 没有 URL 身份证明：包括其他标签页切换登录态在内，必须逐项核对雇主。
                // 空列表/无雇主标识无法证明归属，保留旧值交给原有完整更新。
                if (request.companyId === null && (!employed.length ||
                    employed.some(exec => exec.currentWorkHistory.employerId !== owner.companyId))) return;
                const bonuses = RegionData.getExecutiveBonusesFromResponse(data, owner.realmId);
                if (bonuses) merge(request, owner.realmId, bonuses, owner.companyId);
            } else if (request.type === 'retail') {
                if (!Array.isArray(data) || !data.length || data.some(item => !object(item) ||
                    !Number.isInteger(item.dbLetter) || !Number.isFinite(item.averagePrice) ||
                    !Number.isFinite(item.saturation) ||
                    (item.quality != null && !Number.isInteger(item.quality)))) return;
                merge(request, request.realmId, {
                    ResourcesRetailInfo: data.map(({ quality, dbLetter, averagePrice, saturation }) =>
                        ({ quality, dbLetter, averagePrice, saturation }))
                });
            } else if (request.type === 'weather') {
                if (!object(data) || !Number.isFinite(Date.parse(data.until)) ||
                    !Number.isFinite(data.sellingSpeedMultiplier) || data.sellingSpeedMultiplier <= 0 ||
                    (data.realm != null && data.realm !== request.realmId)) return;
                merge(request, request.realmId, {
                    sellingSpeedMultiplier: { Until: data.until, sellingSpeedMultiplier: data.sellingSpeedMultiplier }
                });
            }
        } catch { /* 解析或存储失败不影响游戏及原有更新器。 */ }
    }

    function matchesResponse(request, responseUrl) {
        try {
            if (!responseUrl) return false;
            const url = new URL(responseUrl, location.href);
            return url.origin === location.origin && url.pathname.replace(/\/$/, '') === request.path;
        } catch { return false; }
    }

    function finishRequest(request, data) {
        if (!request || request.finished) return;
        request.finished = true;
        if (pendingSwitches.delete(request.order)) {
            RegionData.setUpdateSuspended(pendingSwitches.size > 0);
        }
        if (request.type === 'restaurantRuns') {
            if (request.epoch !== identityEpoch || request.duringSwitch) return;
            const owner = refreshRestaurantContext();
            if (owner && (!request.restaurantOwner || sameRestaurantOwner(owner, request.restaurantOwner))) {
                receiveRestaurantRuns(request, data, owner);
            } else if (pendingRestaurantRuns.has(request.order)) {
                if (Array.isArray(data)) pendingRestaurantRuns.get(request.order).data = data;
                else pendingRestaurantRuns.delete(request.order);
            }
        } else if (data !== undefined) handleResponse(request, data);
    }

    const originalFetch = window.fetch;
    window.fetch = function (...args) {
        let request = null;
        try { request = beginRequest(args[0], args[1]?.method); } catch { /* 原请求照常执行。 */ }
        let pending;
        try { pending = originalFetch.apply(this, args); }
        catch (error) { finishRequest(request); throw error; }
        if (!request) return pending;
        return pending.then(response => {
            if (response.ok && matchesResponse(request, response.url)) {
                try { response.clone().json().then(data => finishRequest(request, data), () => finishRequest(request)); }
                catch { finishRequest(request); }
            } else finishRequest(request);
            return response;
        }, error => { finishRequest(request); throw error; });
    };

    const originalOpen = window.XMLHttpRequest.prototype.open;
    const originalSend = window.XMLHttpRequest.prototype.send;
    window.XMLHttpRequest.prototype.open = function (method, url, ...rest) {
        xhrRequests.get(this)?.cleanup?.();
        const result = originalOpen.call(this, method, url, ...rest);
        xhrRequests.set(this, { method, url });
        return result;
    };
    window.XMLHttpRequest.prototype.send = function (...args) {
        const entry = xhrRequests.get(this);
        let request = null;
        try { if (entry && !entry.cleanup) request = beginRequest(entry.url, entry.method); } catch { /* 原请求照常执行。 */ }
        if (request) {
            const cleanup = () => {
                for (const type of ['load', 'error', 'abort', 'timeout', 'loadend']) this.removeEventListener(type, onEnd);
                entry.cleanup = null;
                finishRequest(request);
            };
            const onEnd = event => {
                try {
                    if (event.type === 'load' && xhrRequests.get(this) === entry &&
                        this.status >= 200 && this.status < 300 && matchesResponse(request, this.responseURL)) {
                        if (this.responseType === 'json') finishRequest(request, this.response);
                        else if (!this.responseType || this.responseType === 'text') finishRequest(request, JSON.parse(this.responseText));
                    }
                } catch { /* 不读取不支持的响应类型，不修改响应。 */ }
                finally { cleanup(); }
            };
            entry.cleanup = cleanup;
            for (const type of ['load', 'error', 'abort', 'timeout', 'loadend']) this.addEventListener(type, onEnd);
        }
        try { return originalSend.apply(this, args); }
        catch (error) { entry?.cleanup?.(); throw error; }
    };
    // 与既有请求 Hook 一样属于整页生命周期；SPA 切页继续捕获，页面销毁时由浏览器释放。
    // 无额外定时器/DOM Observer；XHR 元数据使用弱引用，重复安装由 marker 阻止。
}
