import { normalizeBuildingKind } from '../constants/buildingMap.js';
import { DM } from '../utils/ui.js';
import { state } from '../core/state.js';
import { executiveCustomButton } from './executiveBoardroom.js';
import { registerExportInfo } from '../core/exportInfo.js';

const BUILDING_LEVEL_KEY = 'sc_building_level';
const BUILDING_HOURS_KEY = 'sc_building_hours';
const BUILDING_LEVEL_MODE_KEY = 'sc_building_level_mode';

registerExportInfo({
    name: '交易所计算参数',
    scope: 'global',
    backup: true,
    keys: [BUILDING_LEVEL_KEY, BUILDING_HOURS_KEY, BUILDING_LEVEL_MODE_KEY]
});

const { SCXXCS, PROFIT_PER_BUILDING_LEVEL, RETAIL_ADJUSTMENT } = state;

const MESSAGE_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 512 512" style="display:block;width:14px;height:14px;" aria-hidden="true" focusable="false" data-prefix="fas" data-icon="envelope" class="css-0" role="img" xmlns="http://www.w3.org/2000/svg"><path fill="currentColor" d="M48 64C21.5 64 0 85.5 0 112c0 15.1 7.1 29.3 19.2 38.4L236.8 313.6c11.4 8.5 27 8.5 38.4 0L492.8 150.4c12.1-9.1 19.2-23.3 19.2-38.4c0-26.5-21.5-48-48-48H48zM0 176V384c0 35.3 28.7 64 64 64H448c35.3 0 64-28.7 64-64V176L294.4 339.2c-22.8 17.1-54 17.1-76.8 0L0 176z"></path></svg>`;

    const ResourceMarketHandler = (function () {
        let currentResourceId = null;
        let currentRealmId = null;
        let rowIdCounter = 0;
        const pendingRows = new Map(); // rowId -> { row, signature }
        let summaryDisplay = null; // 用于展示2400h模拟结果的绿色面板
        let calcTimer = null; // 用于限流
        let _autoSelectTimer = null; // 自动选中最佳订单行的定时器
        let _pendingAutoSelect = null; // { targetQuality, startTime } 品质切换后等待当前订单计算完成再选中
        let _pendingAutoSelectPollTimer = null; // 等待当前列表就绪的轮询定时器
        let _globalObserver = null; // 全局 MutationObserver（跨 init 调用复用防泄漏）
        let _tableObserver = null; // 表格行变化 MutationObserver
        let _messageIconObserver = null; // 私信图标注入 MutationObserver
        let _quantityCheckInterval = null; // 数量输入框脏检查定时器ID
        let _formClickHandler = null; // 表单按钮点击处理函数引用
        let _initDone = false; // 标记是否已成功初始化，避免 observer 反复执行 tryInit
        let _activeTbody = null;
        let _activeForm = null;
        let _quantityInput = null;
        let _inputForm = null;
        let _domRefreshFrame = null;
        let _rowRefreshFrame = null;
        let _messageIconFrame = null;
        let _formClickTimer = null;
        let _qualitySelectTimer = null;
        let _scrollTimer = null;
        let _dataRetryTimer = null;
        let _calculationSignature = null;
        // 留下尚未核实的购买凭据。SPA 返回同一商品可能仍展示旧缓存，切页时只停用页面任务。
        const pendingTakes = new Set();
        let _pageGeneration = 0;
        let _staleAutoSelection = null; // 旧列表重选的数量只在同一订单簿内有效，迟到更新时撤销。
        let _lastAutoSelectedSignature = null;
        let _autoSelectedProfit = null; // 非空表示当前选择仍由插件管理，可替换成更高利润订单

        function isCurrentMarketPage() {
            const match = location.pathname.match(/\/market\/resource\/(\d+)\/?$/);
            return !!match && match[1] === String(currentResourceId);
        }

        function isMarketProfitEnabled() {
            return typeof window.isPageModuleEnabled !== 'function' || window.isPageModuleEnabled('marketProfit');
        }

        function isAutoSelectEnabled() {
            try {
                const config = JSON.parse(localStorage.getItem('SC_PageActions_Settings') || '{}');
                return config['autoSelectBestMarketRow'] === true;
            } catch {
                return false;
            }
        }

        function getRowSignature(row) {
            return JSON.stringify([currentResourceId, currentRealmId, _calculationSignature, row.getAttribute('aria-label')]);
        }

        function currentTakes() {
            const takes = [];
            for (const take of pendingTakes) {
                if (take.resourceId !== currentResourceId) continue;
                // 同页重建表格时领域链接可能暂缺，首次读到后固定归属。
                if (take.realmId == null) take.realmId = currentRealmId;
                if (currentRealmId == null || take.realmId === currentRealmId) takes.push(take);
            }
            return takes;
        }

        function committedMarketProps(element, matches) {
            const key = Object.keys(element).find(k => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
            const host = key && element[key];
            for (const start of [host, host?.alternate]) {
                let props = null;
                for (let node = start; node; node = node.return) {
                    if (!props && matches(node.memoizedProps)) props = node.memoizedProps;
                    if (!node.return && node.stateNode?.current === node && props) return props;
                }
            }
            return null;
        }

        // resourceData 不受品质筛选和表格行数限制；ordersToConsider 始终是购买顺序，手机倒序仅用于显示。
        function readMarketBook() {
            const tables = _activeTbody?.isConnected ? [_activeTbody] : document.querySelectorAll('tbody');
            for (const table of tables) {
                const book = committedMarketProps(table, props => props?.resourceConstant?.dbLetter === Number(currentResourceId) &&
                    Array.isArray(props.resourceData) && Array.isArray(props.ordersToConsider));
                if (book) return book;
            }
            return null;
        }

        function getMarketBookSignature(book) {
            if (!book || book.resourceData.some(order => !Number.isSafeInteger(order?.id) ||
                !Number.isFinite(order.price) || !Number.isSafeInteger(order.quality ?? 0) ||
                !Number.isSafeInteger(order.quantity) || !Number.isSafeInteger(order.quantityConsideringDecay))) return null;
            return JSON.stringify(book.resourceData.map(order => [order.id, order.price, order.quality ?? 0,
                order.quantity, order.quantityConsideringDecay]));
        }

        function abandonStaleRetry() {
            _staleAutoSelection = null;
            for (const take of currentTakes()) {
                take.retryAllowed = false;
                take.manual = true;
            }
        }

        // 同时重置游戏的数量、金额和高亮；只撤销插件仍持有的数量，不改玩家后来输入的值。
        function clearOwnedQuantity(book, quantity) {
            const input = document.querySelector('input[name="quantity"]');
            if (!input || quantity <= 0 || book?.quantity !== quantity || Number(input.value) !== quantity ||
                typeof book.onOrderSelected !== 'function') return false;
            book.onOrderSelected(0, 0, undefined, 0, {});
            return true;
        }

        function reconcileStaleSelection() {
            const selected = _staleAutoSelection;
            if (!selected) return false;
            const book = readMarketBook();
            if (!book) return true;
            if (getMarketBookSignature(book) === selected.bookSignature &&
                book.limitQuality === selected.quality && _activeForm === selected.form) return false;
            _staleAutoSelection = null;
            selected.take.retryAllowed = false;
            cancelAutoSelection();
            if (_activeForm === selected.form) clearOwnedQuantity(book, selected.quantity);
            return true;
        }

        function getStaleRetryTake(takes, book) {
            const take = takes.length === 1 && takes[0];
            return take?.retryAllowed && !take.retryUsed && take.remainder === 0 && take.formSettled &&
                Date.now() >= take.retryAt && take.bookSignature === getMarketBookSignature(book) &&
                typeof book?.onOrderSelected === 'function' && rowsMatchMarketBook(book) ? take : null;
        }

        function rowsMatchMarketBook(book) {
            if (!_activeTbody?.isConnected) return false;
            const orders = new Map(book.ordersToConsider.map(order => [order?.id, order]));
            for (const row of _activeTbody.querySelectorAll('tr[aria-label]')) {
                if (row.offsetParent === null) continue;
                const props = committedMarketProps(row, props => props?.order?.id != null);
                const order = orders.get(props?.order.id);
                const shown = extractNumbersFromAriaLabel(row.getAttribute('aria-label'));
                // 行点击按 ID 累计扫单。旧行或旧数量仍在屏幕上时，不把购买框交给它。
                if (!order || !shown || shown.quantity !== order.quantityConsideringDecay ||
                    shown.quality !== (order.quality ?? 0) || !Number.isFinite(order.price) ||
                    Math.abs(shown.price - order.price) > 0.0005) return false;
            }
            return true;
        }

        function hasPendingTakeRows(takes = currentTakes(), checkDisplayed = false) {
            if (!takes.length) return false;
            if (takes.some(take => (!take.fills && !take.refreshing) || take.realmId !== currentRealmId)) return true;
            const book = readMarketBook();
            const input = document.querySelector('input[name="quantity"]');
            if (!book || !input || book.limitQuality !== getSelectedQuality() ||
                !Number.isSafeInteger(book.quantity) || book.quantity !== Number(input.value)) return true;

            const bookSignature = getMarketBookSignature(book);
            for (const take of takes) {
                if (take.bookSignature !== bookSignature) take.retryAllowed = false;
                if (book.quantity === take.remainder) take.formSettled = true;
            }
            if (book.quantity !== 0 || takes.some(take => !take.formSettled ||
                (take.refreshing && take.bookSignature === bookSignature))) return true;

            const limits = new Map();
            for (const take of takes) {
                for (const {id, quantity, available, bought} of take.fills || []) {
                    // 手动连续买同一卖单时，两次成交不能共用一次扣量作为证明。
                    const prior = limits.get(id);
                    limits.set(id, {
                        raw: Math.min(quantity, prior?.raw ?? quantity) - bought,
                        left: Math.min(available, prior?.left ?? available) - bought
                    });
                }
            }
            for (const order of book.resourceData) {
                if (!Number.isSafeInteger(order?.id)) return true;
                const limit = limits.get(order.id);
                if (limit && (!Number.isSafeInteger(order.quantity) || !Number.isSafeInteger(order.quantityConsideringDecay) ||
                    order.quantity > limit.raw || order.quantityConsideringDecay > limit.left)) {
                    return !getStaleRetryTake(takes, book);
                }
            }
            return checkDisplayed && !rowsMatchMarketBook(book);
        }

        // 基础/领域缓存可能正在异步重建，只在缺数据时重试，不主动请求市场。
        function scheduleDataRetry(retry) {
            if (_dataRetryTimer !== null) return;
            _dataRetryTimer = setTimeout(() => {
                _dataRetryTimer = null;
                if (isCurrentMarketPage() && isMarketProfitEnabled()) retry();
            }, 500);
        }

        function readConstantsData() {
            try {
                const raw = localStorage.getItem('SimcompaniesConstantsData');
                return raw ? JSON.parse(raw) : null;
            } catch {
                return null;
            }
        }

        function getManualBuildingLevel() {
            const storedLevel = localStorage.getItem(BUILDING_LEVEL_KEY);
            return storedLevel !== null ? Math.max(1, parseInt(storedLevel) || 1) : 100;
        }

        function getBuildingLevelMode() {
            return localStorage.getItem(BUILDING_LEVEL_MODE_KEY) === 'auto' ? 'auto' : 'manual';
        }

        function getBuildingKindForResource(SCD) {
            const resource = parseInt(currentResourceId, 10);
            const sales = SCD?.data?.SALES;
            if (!Number.isFinite(resource) || !sales || typeof sales !== 'object') return null;
            for (const [kind, ids] of Object.entries(sales)) {
                if (Array.isArray(ids) && ids.some(id => Number(id) === resource)) return kind;
            }
            return null;
        }

        function getCapturedBuildingLevel(buildingKind) {
            if (!buildingKind || currentRealmId === null || currentRealmId === undefined) {
                return { available: false, level: 0, count: 0 };
            }
            try {
                const raw = localStorage.getItem(`SimcompaniesRetailCalculation_${currentRealmId}`);
                const buildings = raw ? JSON.parse(raw)?.buildings : null;
                if (!Array.isArray(buildings)) return { available: false, level: 0, count: 0 };

                let totalLevel = 0;
                let count = 0;
                for (const building of buildings) {
                    if (normalizeBuildingKind(building?.kind) !== Number(buildingKind)) continue;
                    const level = Number(building?.size);
                    if (!Number.isFinite(level) || level <= 0) continue;
                    totalLevel += level;
                    count++;
                }
                const normalizedLevel = Math.floor(totalLevel + Number.EPSILON);
                return {
                    available: count > 0 && normalizedLevel >= 1,
                    level: normalizedLevel,
                    count
                };
            } catch {
                return { available: false, level: 0, count: 0 };
            }
        }

        function getBuildingLevelState() {
            const mode = getBuildingLevelMode();
            const manualLevel = getManualBuildingLevel();
            if (mode !== 'auto') {
                return {
                    mode,
                    manualLevel,
                    capturedLevel: 0,
                    capturedCount: 0,
                    capturedAvailable: false,
                    effectiveLevel: manualLevel
                };
            }
            const buildingKind = getBuildingKindForResource(readConstantsData());
            const captured = getCapturedBuildingLevel(buildingKind);
            return {
                mode,
                manualLevel,
                capturedLevel: captured.level,
                capturedCount: captured.count,
                capturedAvailable: captured.available,
                effectiveLevel: captured.available ? captured.level : manualLevel
            };
        }

        function syncBuildingLevelControl(state = getBuildingLevelState(), options = {}) {
            const levelInput = document.getElementById('sc-building-level');
            const modeSelect = document.getElementById('sc-building-level-mode-select');
            if (!levelInput || !modeSelect) return state;

            modeSelect.value = state.mode;
            modeSelect.setAttribute('aria-label', '建筑等级来源');
            if (state.mode === 'auto') {
                modeSelect.title = state.capturedAvailable
                    ? `自动：已按当前领域 ${state.capturedCount} 栋同类建筑计算，总等级 ${state.capturedLevel}`
                    : `自动等级暂不可用，已使用你填写的等级 ${state.manualLevel}`;
                levelInput.readOnly = state.capturedAvailable;
                levelInput.title = state.capturedAvailable
                    ? '自动计算的同类建筑总等级'
                    : `自动等级暂不可用，当前使用手动等级 ${state.manualLevel}`;
            } else {
                modeSelect.title = '手动：使用你填写的建筑等级';
                levelInput.readOnly = false;
                levelInput.title = '手动填写的建筑等级';
            }

            if (!(options.preserveFocusedInput && document.activeElement === levelInput)) {
                levelInput.value = String(state.effectiveLevel);
            }
            return state;
        }

        // Worker 代码 —— 批量处理版本：一次接收所有行，共享数据只传一次
        const workerCode = `
        self.onmessage = function(e) {
        const { orders, shared, SCD, SRC, SCXXCS, PROFIT_PER_BUILDING_LEVEL, RETAIL_ADJUSTMENT } = e.data;
        if (!orders || !orders.length) { self.postMessage([]); return; }

        const lwe = SCD.retailInfo;
        const zn = SCD.data;

        const Ul = (overhead, skillCOO) => {
            const r = overhead || 1;
            return r - (r - 1) * skillCOO / 100;
        };
        const wv = (e, t, r) => {
            return r === null ? lwe[e][t] : lwe[e][t].quality[r];
        };
        const Upt = (e, t, r, n) => t + (e + n) / r;
        const Hpt = (e, t, r, n, a) => {
            const o = (n + e) / ((t - a) * (t - a));
            return e - (r - t) * (r - t) * o;
        };
        const qpt = (e, t, r, n, a = 1) => a * ((n - t) * 3600) / (e + r);
        const Bpt = (e, t, r, n, a, o) => {
            const g = RETAIL_ADJUSTMENT[e] ?? 1;
            const s = Math.min(Math.max(2 - n, 0), 2),
                  l = Math.max(0.9, s / 2 + 0.5),
                  c = r / 12;
            const d = PROFIT_PER_BUILDING_LEVEL *
                (t.buildingLevelsNeededPerUnitPerHour * t.modeledUnitsSoldAnHour + 1) *
                g *
                (s / 2 * (1 + c * zn.RETAIL_MODELING_QUALITY_WEIGHT)) +
                (t.modeledStoreWages ?? 0) * SCXXCS;
            const h = t.modeledUnitsSoldAnHour * l;
            const p = Upt(d, t.modeledProductionCostPerUnit, h, t.modeledStoreWages ?? 0);
            const m = Hpt(d, p, o, t.modeledStoreWages ?? 0, t.modeledProductionCostPerUnit);
            return qpt(m, t.modeledProductionCostPerUnit, t.modeledStoreWages ?? 0, o, a);
        };
        const zL = (buildingKind, modeledData, quantity, salesModifier, price, qOverride, saturation, acc, size, weather) => {
            const u = Bpt(buildingKind, modeledData, qOverride, saturation, quantity, price);
            if (u <= 0) return NaN;
            const d = u / acc / size;
            let p = d - d * salesModifier / 100;
            return weather && (p /= weather.sellingSpeedMultiplier), p
        };

        // 预计算共享值（主线程已算好传入）
        const acceleration = SRC.acceleration;
        const economyState = shared.economyState;
        const v = shared.v;
        const b = shared.b;
        const wages = shared.wages;
        const buildingKind = shared.buildingKind;
        const weather = shared.weather;
        const size = 1;

        const results = [];

        for (const order of orders) {
            const { rowId, price, quantity, quality, resourceId } = order;

            // 根据 MP-?% 调整进货成本价
            let costPrice = price;
            if (shared.mpPercent != null && shared.mpPercent !== 0 && isFinite(shared.mpPercent)) {
                if (shared.mpPercent >= 0) {
                    costPrice = price * (1 - shared.mpPercent / 100);
                } else {
                    costPrice = price + shared.mpPercent;
                }
            }

            // 饱和度：资源150（树）按品质区分，其余统一
            let saturation;
            if (parseInt(resourceId) === 150 && quality !== undefined) {
                saturation = shared.saturationByQuality ? shared.saturationByQuality[quality] : shared.saturation;
            } else {
                saturation = shared.saturation;
            }

            const forceQuality = (parseInt(resourceId) === 150) ? quality : undefined;

            let currentPrice = price,
                maxProfit = -Infinity,
                selltime;

            while (currentPrice > 0) {
                const modeledData = wv(economyState, resourceId, forceQuality ?? null);
                const w = zL(
                    buildingKind,
                    modeledData,
                    quantity,
                    v,
                    currentPrice,
                    forceQuality === void 0 ? quality : 0,
                    saturation,
                    acceleration,
                    size,
                    weather
                );
                const revenue = currentPrice * quantity;
                const wagesTotal = Math.ceil(w * wages * acceleration * b / 3600);
                const secondsToFinish = w;
                const profit = (!secondsToFinish || secondsToFinish <= 0)
                    ? NaN
                    : (revenue - costPrice * quantity - wagesTotal) / secondsToFinish;

                if (!secondsToFinish || secondsToFinish <= 0) break;
                if (profit > maxProfit) {
                    maxProfit = profit;
                    selltime = secondsToFinish;
                }
                if (currentPrice < 8) {
                    currentPrice = Math.round((currentPrice + 0.01) * 100) / 100;
                } else if (currentPrice < 2001) {
                    currentPrice = Math.round((currentPrice + 0.1) * 10) / 10;
                } else {
                    currentPrice = Math.round(currentPrice + 1);
                }
            }

            results.push({ rowId, maxProfit, selltime });
        }

        self.postMessage(results);
        };
        `;
        const profitWorker = new Worker(URL.createObjectURL(new Blob([workerCode], { type: 'application/javascript' })));

        const allProfitSpans = new Set();
        let isShowingProfit = true;

        // 清理定时器和监听器（切换物品时调用）
        function cleanupInputListeners() {
            if (_quantityCheckInterval) {
                clearInterval(_quantityCheckInterval);
                _quantityCheckInterval = null;
            }
            if (_quantityInput) {
                _quantityInput.removeEventListener('input', debouncedUpdate);
                _quantityInput.removeAttribute('data-calc-listener');
            }
            if (_inputForm && _formClickHandler) {
                _inputForm.removeEventListener('click', _formClickHandler);
            }
            document.removeEventListener('click', onManualOrderSelection, true);
            document.removeEventListener('keydown', onManualOrderSelection, true);
            clearTimeout(_formClickTimer);
            _formClickTimer = null;
            _quantityInput = null;
            _inputForm = null;
            _formClickHandler = null;
        }

        // 专门用于监听顶部输入框
        function attachInputListener() {
            const input = document.querySelector('input[name="quantity"]');

            if (input && input !== _quantityInput) {
                cleanupInputListeners();
                _quantityInput = input;
                input.setAttribute('data-calc-listener', 'true');

                // 1. 保留原有的手动输入监听
                input.addEventListener('input', debouncedUpdate);
                document.addEventListener('click', onManualOrderSelection, true);
                document.addEventListener('keydown', onManualOrderSelection, true);

                // 2. 针对“自动填入”：使用定时器进行“脏检查”
                // 每 500ms 检查一次输入框的值是否变化
                let lastValue = input.value;
                _quantityCheckInterval = setInterval(() => {
                    if (input.value !== lastValue) {
                        lastValue = input.value;
                        updateGlobalSimulation();
                    } else if (pendingTakes.size && !_pendingAutoSelect && _autoSelectTimer === null &&
                        currentTakes().length && isAutoSelectEnabled()) {
                        // 未展示的卖单和 React 表单可能稍后提交，而可见行与输入文字都没有变化。
                        scheduleAutoSelection();
                    }
                }, 500);

                // 3. 针对游戏内的“快速按钮” (例如 Max/Half 按钮)
                // 游戏中的按钮通常在 input 的父级或兄弟级
                const parentForm = input.closest('form');
                if (parentForm) {
                    _inputForm = parentForm;
                    _formClickHandler = (e) => {
                        // 如果点击了按钮，延迟一会等待值更新后执行计算
                        const button = e.target.closest?.('button');
                        if (button) {
                            if (e.isTrusted && button.type !== 'submit') abandonStaleRetry();
                            if (e.isTrusted && button.id !== 'quality-selection') cancelAutoSelection();
                            clearTimeout(_formClickTimer);
                            _formClickTimer = setTimeout(updateGlobalSimulation, 50);
                        }
                    };
                    parentForm.addEventListener('click', _formClickHandler);
                }
            }
        }

        // 辅助函数：将小时数转换为 "1h 20m" 或 "45m" 格式
        function formatDuration(totalHours) {
            if (!totalHours || totalHours <= 0) return "0m";
            const h = Math.floor(totalHours);
            const m = Math.round((totalHours - h) * 60);

            if (h === 0) return `${m}m`;
            if (m === 0) return `${h}h`;
            return `${h}h ${m}m`;
        }

        function cancelAutoSelection() {
            clearTimeout(_autoSelectTimer);
            clearTimeout(_qualitySelectTimer);
            clearTimeout(_pendingAutoSelectPollTimer);
            _autoSelectTimer = _qualitySelectTimer = _pendingAutoSelectPollTimer = null;
            _pendingAutoSelect = null;
            _lastAutoSelectedSignature = null;
            _autoSelectedProfit = null;
        }

        function onManualOrderSelection(event) {
            if (!event.isTrusted) return;
            const row = event.target.closest?.('tr[aria-label]');
            if (row?.closest('tbody') === _activeTbody) {
                abandonStaleRetry();
                cancelAutoSelection();
            }
        }

        function debouncedUpdate(event) {
            if (event?.isTrusted) {
                abandonStaleRetry();
                // 玩家亲自改写数量后，仍核实卖单，但不再等待已被手动替换的剩余数量。
                for (const take of currentTakes()) if (take.fills) take.formSettled = true;
                cancelAutoSelection();
            }
            if (calcTimer) cancelAnimationFrame(calcTimer);
            calcTimer = requestAnimationFrame(() => {
                calcTimer = null;
                updateGlobalSimulation();
            });
        }

        // 当前所有可见订单就绪后再比较，避免先完成的一部分结果抢先选中。
        function findReadyBestRow(minimumQuality) {
            if (!_activeTbody?.isConnected) return null;
            const rows = [..._activeTbody.querySelectorAll('tr[aria-label]')].filter(row => row.offsetParent !== null);
            let bestRow = null, bestProfit = 0;
            for (const row of rows) {
                const data = extractNumbersFromAriaLabel(row.getAttribute('aria-label'));
                if (!data || data.quality < minimumQuality || !row.__profitData ||
                    row.__scMarketSignature !== getRowSignature(row) || pendingRows.has(row.__scMarketPendingId)) return null;
                if (row.__profitData.profit > bestProfit) {
                    bestProfit = row.__profitData.profit;
                    bestRow = row;
                }
            }
            return bestRow;
        }

        function getSelectedQuality() {
            const text = document.getElementById('quality-selection')?.querySelector('span')?.textContent?.trim() || '';
            return parseInt(text, 10);
        }

        function canAutoSelectRow(row) {
            const quantity = parseFloat(document.querySelector('input[name="quantity"]')?.value) || 0;
            return row && (quantity <= 0 || _autoSelectedProfit !== null) &&
                getRowSignature(row) !== _lastAutoSelectedSignature &&
                (_autoSelectedProfit === null || row.__profitData.profit > _autoSelectedProfit);
        }

        function scheduleAutoSelection() {
            clearTimeout(_autoSelectTimer);
            _autoSelectTimer = null;
            if (!isAutoSelectEnabled()) {
                abandonStaleRetry();
                cancelAutoSelection();
                return;
            }
            if (reconcileStaleSelection()) return;
            if (_pendingAutoSelect) return;
            const quality = getSelectedQuality();
            if (!Number.isFinite(quality)) return;
            const takes = currentTakes();
            if (hasPendingTakeRows(takes)) return;
            if (quality > 0 && takes.some(take => take.reviewAll)) {
                beginQualitySelection(0);
                return;
            }
            const bestRow = findReadyBestRow(quality);
            if (canAutoSelectRow(bestRow)) {
                _autoSelectTimer = setTimeout(() => {
                    _autoSelectTimer = null;
                    if (_pendingAutoSelect) return;
                    const currentQuality = getSelectedQuality();
                    if (!Number.isFinite(currentQuality)) return;
                    const currentBest = findReadyBestRow(currentQuality);
                    if (canAutoSelectRow(currentBest)) autoSelectBestRow(currentBest);
                }, 600);
            }
        }

        function beginQualitySelection(targetQuality) {
            if (_pendingAutoSelect?.targetQuality === targetQuality) return;
            const pending = { targetQuality, startTime: Date.now() };
            _pendingAutoSelect = pending;
            clearTimeout(_qualitySelectTimer);
            let openedButton = null;
            const trySelectQuality = () => {
                if (_pendingAutoSelect !== pending) return;
                if (!isCurrentMarketPage() || !isMarketProfitEnabled() || !isAutoSelectEnabled() ||
                    Date.now() - pending.startTime > 20000) {
                    _pendingAutoSelect = null;
                    return;
                }
                const button = document.getElementById('quality-selection');
                if (button && button !== openedButton) {
                    if (getSelectedQuality() === targetQuality) {
                        _startPendingAutoSelectPoll();
                        return;
                    }
                    openedButton = button;
                    if (button.getAttribute('aria-expanded') !== 'true') button.click();
                } else if (button) {
                    const items = button.parentElement?.querySelectorAll('.dropdown-menu li a') ?? [];
                    for (const item of items) {
                        const label = item.textContent?.trim();
                        if (!label) continue;
                        const quality = Number(label);
                        // 游戏从品质 0 开始列选项，只有首项「全部」会翻译成文字。
                        const isAll = item === items[0] && Number.isNaN(quality);
                        if (quality === targetQuality || (targetQuality === 0 && isAll)) {
                            item.click();
                            _pendingAutoSelectPollTimer = setTimeout(_startPendingAutoSelectPoll, 300);
                            return;
                        }
                    }
                }
                _qualitySelectTimer = setTimeout(trySelectQuality, 100);
            };
            trySelectQuality();
        }

        // 自动选中最佳利润行：先匹配品质，再点击行
        // 品质不同时切换品质，等待当前列表筛选及利润计算完成，不要求游戏重新请求市场。
        function autoSelectBestRow(bestRow) {
            const takes = currentTakes();
            if (reconcileStaleSelection()) return;
            if (!isCurrentMarketPage() || !isMarketProfitEnabled() || !isAutoSelectEnabled() ||
                !bestRow.isConnected || bestRow.closest('tbody') !== _activeTbody ||
                !bestRow.__profitData || bestRow.__scMarketSignature !== getRowSignature(bestRow) ||
                hasPendingTakeRows(takes, true)) return;
            if (!canAutoSelectRow(bestRow)) return;
            const labelData = extractNumbersFromAriaLabel(bestRow.getAttribute('aria-label'));
            if (!labelData) return;
            const targetQuality = labelData.quality;

            const currentQuality = getSelectedQuality();
            if (isNaN(currentQuality)) return;
            if (takes.some(take => take.reviewAll)) {
                if (currentQuality !== 0) {
                    beginQualitySelection(0);
                    return;
                }
                for (const take of takes) take.reviewAll = false;
            }

            if (currentQuality !== targetQuality) {
                beginQualitySelection(targetQuality);
                return;
            }

            _lastAutoSelectedSignature = getRowSignature(bestRow);
            _autoSelectedProfit = bestRow.__profitData.profit;
            const book = readMarketBook();
            const retryTake = getStaleRetryTake(takes, book);
            if (retryTake) {
                const rowProps = committedMarketProps(bestRow, props => props?.order?.id != null);
                let quantity = 0;
                const selectedIndex = book.ordersToConsider.findIndex(order => order.id === rowProps?.order.id);
                if (selectedIndex < 0) return;
                for (const order of book.ordersToConsider.slice(0, selectedIndex + 1)) quantity += order.quantityConsideringDecay;
                retryTake.retryUsed = true;
                _staleAutoSelection = { take: retryTake, bookSignature: getMarketBookSignature(book),
                    quality: currentQuality, quantity, form: _activeForm };
            }
            // 等待菜单或延迟点击期间仍要重新核实，不能在第一次看见表格变化时丢掉凭据。
            if (!retryTake) for (const take of takes) pendingTakes.delete(take);
            bestRow.focus();
            bestRow.click();
        }

        // 同时支持新请求与游戏缓存直接渲染，列表未就绪时短暂重试。
        function _startPendingAutoSelectPoll() {
            if (_pendingAutoSelectPollTimer) clearTimeout(_pendingAutoSelectPollTimer);
            _pendingAutoSelectPollTimer = null;
            if (!_pendingAutoSelect) return;

            const MAX_WAIT = 20000;
            if (!isCurrentMarketPage() || !isMarketProfitEnabled() || !isAutoSelectEnabled() ||
                Date.now() - _pendingAutoSelect.startTime > MAX_WAIT) {
                _pendingAutoSelect = null;
                return;
            }

            const pending = _pendingAutoSelect;
            _tryClickBestRow();
            if (_pendingAutoSelect === pending) {
                _pendingAutoSelectPollTimer = setTimeout(_startPendingAutoSelectPoll, 500);
            }
        }

        // 品质筛选是最低品质；等待低品质旧行移除、全部可见订单计算完成后再选。
        function _tryClickBestRow() {
            if (!_pendingAutoSelect) return;
            const curQ = getSelectedQuality();
            if (curQ !== _pendingAutoSelect.targetQuality) return;
            if (hasPendingTakeRows()) return;
            const bestRow = findReadyBestRow(_pendingAutoSelect.targetQuality);
            if (bestRow) {
                _pendingAutoSelect = null;
                // 当前筛选是最低品质，重算后的最佳行可能需要再次提高筛选品质。
                autoSelectBestRow(bestRow);
            }
        }

        function updateGlobalSimulation() {
            if (!isCurrentMarketPage() || !isMarketProfitEnabled()) return;
            const tbody = findValidTbody();
            if (!summaryDisplay) return;

            // 1. 获取输入框的值
            const inputElement = document.querySelector('input[name="quantity"]');
            const userWantedQty = inputElement ? (parseFloat(inputElement.value) || 0) : 0;
            const isSimulationMode = userWantedQty > 0;
            scheduleAutoSelection();

            // 2. 获取原始数据（先不筛选 >0，也不排序）
            // 我们只获取已经计算完成的行
            let rawRows = [];
            tbody?.querySelectorAll('tr[data-profit-calculated]').forEach(row => {
                if (row.offsetParent !== null && row.__profitData) {
                    rawRows.push({
                        row: row,
                        profit: row.__profitData.profit, // 单位: $/s (可能是负数)
                        time: row.__profitData.time      // 单位: s
                    });
                }
            });

            // 如果连一行数据都没有，显示空状态
            if (rawRows.length === 0) {
                const simContent = document.getElementById('sc-sim-content');
                if (simContent?.textContent === '暂无订单数据') return;
                if (simContent) simContent.innerHTML = `<div style="color:${DM() ? '#888' : '#777'};font-size:12px;text-align:center;padding:8px;">暂无订单数据</div>`;
                return;
            }

            const buildingLevelState = syncBuildingLevelControl(getBuildingLevelState(), { preserveFocusedInput: true });

            // ============================================
            // 核心计算分流
            // ============================================

            let avgProfitPerHour = 0;
            let totalProfitVal = 0;
            let totalTimeSeconds = 0;
            let isFull = false;     // 状态：是否满足/是否充满
            let displayTitle = "";
            let borderColor = "";
            let coveredCount = 0;   // 买了多少单

            // 用于展示的状态文本
            let statusText = "";
            const bldLevel = buildingLevelState.effectiveLevel;

            if (isSimulationMode) {
                // === 模式 A：真实扫货模拟 (修正：强制 价格升序 + 品质降序) ===
                // 1. 预提取所有行的数据，并转换为数值对象
                const processedRows = rawRows.map(item => {
                    const data = extractNumbersFromAriaLabel(item.row.getAttribute('aria-label'));
                    return {
                        row: item.row,
                        profit: item.profit, // $/s
                        time: item.time,     // s
                        price: data?.price || 0,
                        quantity: data?.quantity || 0,
                        quality: data?.quality || 0
                    };
                });

                // 2. 核心：模拟游戏市场真实排序逻辑
                // 价格越低越靠前；价格相同时，品质(Q)越高越靠前
                processedRows.sort((a, b) => {
                    if (a.price !== b.price) return a.price - b.price;
                    return b.quality - a.quality;
                });

                let remainingQty = userWantedQty;
                totalProfitVal = 0;   // 重置外部定义的累加变量
                totalTimeSeconds = 0;
                coveredCount = 0;

                // 3. 按正确逻辑顺序开始扫货
                for (const item of processedRows) {
                    if (remainingQty <= 0) break;
                    if (item.quantity <= 0) continue;

                    const takeQty = Math.min(remainingQty, item.quantity);
                    const ratio = takeQty / item.quantity;

                    // 累加利润：单秒利润 * 该单据实际卖出所需的总秒数 * 购买比例
                    totalProfitVal += (item.profit * item.time) * ratio;
                    // 累加时间
                    totalTimeSeconds += item.time * ratio;

                    remainingQty -= takeQty;
                    coveredCount++;
                }

                const totalHours = totalTimeSeconds / 3600;
                avgProfitPerHour = totalHours > 0 ? (totalProfitVal / totalHours) : 0;

                // 状态判定
                isFull = remainingQty <= 0.01;

                displayTitle = `购买${userWantedQty.toLocaleString()}个 - 扫货模拟`;
                borderColor = DM() ? "#FFC107" : "#B8860B";

                if (isFull) {
                    // statusText = "✅ 数量满足";
                } else {
                    const bought = userWantedQty - remainingQty;
                    statusText = `⚠️缺货(仅买到${Math.floor(bought).toLocaleString()})`;
                }

                // 清除所有行的高亮（因为这是模拟模式，不需要像 B 模式那样高亮单行）
                rawRows.forEach(item => {
                    item.row.style.outline = "none";
                    item.row.style.boxShadow = "none";
                    item.row.style.backgroundColor = "";
                });
            } else {
                // === 模式 B：2400h 最优解 (原来的逻辑) ===

                // 1. 过滤掉负利润 (只找赚钱的)
                const profitableRows = rawRows.filter(r => r.profit > 0);

                if (profitableRows.length === 0) {
                    const simContent = document.getElementById('sc-sim-content');
                    if (simContent) simContent.innerHTML = '<div style="color: #ff9800; font-size: 13px; text-align: center;">⚠️ 无正利润订单</div>';
                    return;
                }

                // 2. 排序：利润高的在前
                profitableRows.sort((a, b) => b.profit - a.profit);

                // 3. 高亮第一名
                rawRows.forEach(item => {
                    // 先清除所有
                    item.row.style.outline = "none";
                    item.row.style.boxShadow = "none";
                    item.row.style.backgroundColor = "";
                });
                // 再高亮最佳
                const best = profitableRows[0];
                if (best) {
                    const dG = DM();
                    best.row.style.outline = `2px dashed ${dG ? '#FFC107' : '#B8860B'}`;
                    best.row.style.outlineOffset = "-2px";
                    best.row.style.boxShadow = `inset 0 0 8px ${dG ? 'rgba(255, 193, 7, 0.35)' : 'rgba(184, 134, 11, 0.25)'}`;
                    best.row.style.backgroundColor = dG ? 'rgba(255, 193, 7, 0.07)' : 'rgba(184, 134, 11, 0.05)';

                }

                // 4. 读取建筑等级和运行时长设置（等级整数≥1，时长可小数）
                const storedHours = localStorage.getItem(BUILDING_HOURS_KEY);
                const bldHours = storedHours !== null ? Math.max(0, parseFloat(storedHours) || 0) : 24;
                const targetSeconds = bldLevel * bldHours * 3600;
                let remainingTime = targetSeconds; // 秒
                let usedTime = 0;

                for (const order of profitableRows) {
                    if (remainingTime <= 0) break;

                    const takeTime = Math.min(order.time, remainingTime);

                    totalProfitVal += (order.profit * takeTime);
                    usedTime += takeTime;
                    remainingTime -= takeTime;
                }

                totalTimeSeconds = usedTime;
                const totalHours = totalTimeSeconds / 3600;

                avgProfitPerHour = totalHours > 0 ? (totalProfitVal / totalHours) : 0;
                isFull = totalHours >= (bldLevel * bldHours - 0.1);

                displayTitle = `${bldLevel}级建筑运行${bldHours}H正时利`;
                borderColor = isFull ? "#4CAF50" : "#ff9800"; // 绿或橙

                // // 格式化时间字符串
                // const timeStr = formatDuration(totalHours);
                // statusText = isFull ? "货源充足" : `仅覆盖 ${timeStr}`;
            }

            // 5. 渲染 UI
            const avgStr = avgProfitPerHour.toFixed(2);
            const totalProfitK = (totalProfitVal / 1000).toFixed(1);
            const durationStr = formatDuration(totalTimeSeconds / 3600);
            const bldRunHours = totalTimeSeconds / 3600 / bldLevel;
            const bldRunStr = formatDuration(bldRunHours);


            // 读取当前 MP 设置用于展示
            const mpInputEl = document.getElementById('sc-mp-input');
            const curMp = mpInputEl ? (parseFloat(mpInputEl.value) || 0) : 0;

            const renderUI = () => {
                const simContent = document.getElementById('sc-sim-content');
                if (!simContent) return;
                // summaryDisplay.style.borderLeft = `4px solid ${borderColor}`;
                const d7r = DM();
                const isNarrowR = window.innerWidth <= 576;

                // MP 标记文本
                let mpBadgeHtml = '';
                if (curMp !== 0) {
                    const mpLabel = curMp > 0 ? `MP-${curMp}%` : `MP-${Math.abs(curMp)}`;
                    mpBadgeHtml = `<div style="background: ${d7r ? '#3a2a5e' : '#ede7f6'}; color: ${d7r ? '#b39ddb' : '#5e35b1'}; padding: ${isNarrowR ? '1px 4px' : '2px 6px'}; border-radius: 4px;">${mpLabel} </div>`;
                }

                // 经济周期标记文本
                let periodBadgeHtml = '';
                const economySelectEl2 = document.getElementById('sc-economy-select');
                const economyVal = economySelectEl2 ? economySelectEl2.value : '';
                if (economyVal !== '') {
                    const periodNames = { '0': '萧条', '1': '平缓', '2': '景气' };
                    const periodName = periodNames[economyVal] || economyVal;
                    periodBadgeHtml = `<div style="background: ${d7r ? '#3a2a1e' : '#fff3cd'}; color: ${d7r ? '#f0c040' : '#856404'}; padding: ${isNarrowR ? '1px 4px' : '2px 6px'}; border-radius: 4px;">周期:${periodName}</div>`;
                }

                simContent.innerHTML = `
                    <div style="font-family: sans-serif; display: flex; flex-direction: column; gap: ${isNarrowR ? '2px' : '8px'}; font-size: ${isNarrowR ? '11px' : ''};">
                        <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid ${d7r ? '#444' : '#ddd'}; padding-bottom: ${isNarrowR ? '0px' : '6px'}; font-size: 14px;">
                            <span style="color: ${d7r ? '#aaa' : '#777'};">${displayTitle}<span id="sc-info-tip" title="自动更新数据有延迟，左下可手动更新&#10;显示均为1级建筑" onclick="event.stopPropagation();var ex=document.getElementById('sc-info-popup');if(ex){ex.remove();return;}var t=this;var isD=window.getComputedStyle(document.body).backgroundColor.match(/\d+/g);isD=isD&&isD.map(Number).reduce(function(a,b){return a+b},0)<380;var d=document.createElement('div');d.id='sc-info-popup';d.textContent='自动更新数据有延迟，左下可手动更新 | 显示均为1级建筑';d.style.cssText='position:absolute;top:100%;left:0;margin-top:4px;padding:5px 10px;background:'+(isD?'#333':'#fff')+';color:'+(isD?'#eee':'#333')+';border:1px solid '+(isD?'#555':'#bbb')+';border-radius:4px;font-size:11px;font-weight:normal;white-space:nowrap;z-index:9999;box-shadow:0 2px 8px rgba(0,0,0,.35);';t.parentElement.style.position='relative';t.parentElement.appendChild(d);" style="display:inline-flex;align-items:center;justify-content:center;cursor:pointer;margin-left:5px;width:16px;height:16px;min-width:16px;font-size:10px;font-weight:bold;line-height:1;color:${d7r ? '#bbb' : '#555'};background:${d7r ? '#444' : '#e8e8e8'};border:1px solid ${d7r ? '#555' : '#bbb'};border-radius:50%;vertical-align:middle;user-select:none;flex-shrink:0;">?</span></span>
                            <span style="font-weight: bold; color: ${borderColor};">$${avgStr}<span style="font-weight:normal;">/h</span></span>
                        </div>

                        <div style="display: flex; flex-wrap: wrap; gap: ${isNarrowR ? '2px' : '6px'};">
                            ${statusText ? `<div style="background: ${d7r ? '#333' : '#e8e8e8'}; color: ${d7r ? '#ccc' : '#555'}; padding: ${isNarrowR ? '1px 4px' : '2px 6px'}; border-radius: 4px;">${statusText}</div>` : ''}

                            <div style="background: ${d7r ? '#333' : '#e8e8e8'}; color: ${d7r ? '#ccc' : '#555'}; padding: ${isNarrowR ? '1px 4px' : '2px 6px'}; border-radius: 4px;">
                                总利: $${totalProfitK}k
                            </div>

                            <div style="background: ${d7r ? '#333' : '#e8e8e8'}; color: ${d7r ? '#ccc' : '#555'}; padding: ${isNarrowR ? '1px 4px' : '2px 6px'}; border-radius: 4px;">
                                ${bldLevel}级建筑可运行: ${bldRunStr}
                            </div>
                            ${mpBadgeHtml}${periodBadgeHtml}
                        </div>
                    </div>`;
            };
            renderUI();
        }

        // 主回调处理 —— 批量结果 + debounce 模拟更新
        let _simDebounceTimer = null;
        const scheduleSimUpdate = () => {
            if (_simDebounceTimer) clearTimeout(_simDebounceTimer);
            _simDebounceTimer = setTimeout(() => {
                _simDebounceTimer = null;
                updateGlobalSimulation();
            }, 80);
        };

        profitWorker.onmessage = function (e) {
            const results = e.data;
            if (!Array.isArray(results) || !isCurrentMarketPage() || !isMarketProfitEnabled()) return;

            let hasCurrentResult = false;
            for (const item of results) {
                const { rowId, maxProfit, selltime } = item;
                const pending = pendingRows.get(rowId);
                if (!pending) continue;
                pendingRows.delete(rowId);
                const { row, signature } = pending;
                if (!row.isConnected || row.closest('tbody') !== _activeTbody ||
                    row.__scMarketPendingId !== rowId || getRowSignature(row) !== signature) continue;
                delete row.__scMarketPendingId;

                row.__profitData = { profit: maxProfit, time: selltime };
                renderRowProfit(row, maxProfit, selltime);
                hasCurrentResult = true;
            }

            // 旧任务全部失效时，不再唤起已清理的输入监听和模拟更新。
            if (!hasCurrentResult) return;
            attachInputListener();
            scheduleSimUpdate();
        };

        function renderRowProfit(row, maxProfit, selltime) {
            const hours = Math.floor(selltime / 3600);
            const minutes = Math.ceil((selltime % 3600) / 60);
            const timeStr = `${hours > 0 ? `${hours}h ` : ''}${minutes}m`;
            const profitStr = (maxProfit * 3600).toFixed(2);

            let td = row.querySelector('td.auto-profit-info');
            if (!td) {
                td = document.createElement('td');
                td.classList.add('auto-profit-info');
                row.appendChild(td);
            }
            let span = td.querySelector('span');
            if (!span) {
                span = document.createElement('span');
                const d7s = DM();
                span.style.cssText = `display: inline-block; min-width: 30px; color: ${d7s ? 'white' : '#333'}; background: ${d7s ? '#555' : '#e0e0e0'}; border-radius: 2px; white-space: nowrap;`;

                td.appendChild(span);

                // 窄屏时收缩价格列宽度
                if (window.innerWidth <= 576) {
                    const priceTd = td.previousElementSibling;
                    if (priceTd) {
                        const priceDiv = priceTd.querySelector('div');
                        if (priceDiv) priceDiv.style.minWidth = '10px';
                    }
                }
            }

            // 构建显示文案：窄屏用紧凑图标，-Infinity 显示"卖不了"
            const isNarrow = window.innerWidth <= 576;
            const isInfinity = !isFinite(maxProfit * 3600);
            const profitLabel = isInfinity ? '卖不了'
                : isNarrow ? (maxProfit >= 0 ? `💰${profitStr}` : `⚠️${profitStr}`)
                    : (maxProfit >= 0 ? `时利润:${profitStr}` : `⚠️时利润:${profitStr}`);
            span.dataset.p = profitLabel;
            span.dataset.t = `用时:${timeStr}`;
            const text = isShowingProfit ? span.dataset.p : span.dataset.t;
            if (span.textContent !== text) span.textContent = text;

            allProfitSpans.add(span);
            // 定期清理 Set 中已脱离 DOM 的 span，防止内存泄漏
            if (allProfitSpans.size > 200) {
                for (const s of allProfitSpans) {
                    if (!s.isConnected) allProfitSpans.delete(s);
                }
            }
        }

        function findValidTbody() {
            return [...document.querySelectorAll('tbody')].find(tbody =>
                [...tbody.querySelectorAll('tr[aria-label]')].some(row =>
                    row.children.length >= 4 && row.querySelector('a[href*="/company/"]') &&
                    extractNumbersFromAriaLabel(row.getAttribute('aria-label'))
                )
            ) || (_activeTbody?.isConnected ? _activeTbody : null);
        }

        function extractNumbersFromAriaLabel(label) {
            if (!label || typeof label !== 'string') return null;
            let match;
            const regexEN = /^market order, price \$?([\d,.]+), quantity ([\d,.]+), quality (\d+), offered by company/i;
            const regexSC = /^由.*公司提供的市场订单：价格\$?([\d,.]+)，数量([\d,.]+)，质量(\d+)/;
            const regexTC = /^由.*公司提供的市場訂單：價格\$?([\d,.]+)，數量([\d,.]+)，品質(\d+)/;

            if (match = label.match(regexEN)) {
                return { price: parseFloat(match[1].replace(/,/g, '')), quantity: parseFloat(match[2].replace(/,/g, '')), quality: parseInt(match[3]) };
            } else if (match = label.match(regexSC)) {
                return { price: parseFloat(match[1].replace(/,/g, '')), quantity: parseFloat(match[2].replace(/,/g, '')), quality: parseInt(match[3]) };
            } else if (match = label.match(regexTC)) {
                return { price: parseFloat(match[1].replace(/,/g, '')), quantity: parseFloat(match[2].replace(/,/g, '')), quality: parseInt(match[3]) };
            }
            return null;
        }

        function extractRealmIdOnce(tbody) {
            if (currentRealmId) return;
            const link = tbody.querySelector('a[href*="/company/"]');
            const match = link?.getAttribute('href')?.match(/\/company\/(\d+)\//);
            if (match) {
                currentRealmId = match[1];
            }
        }

        function injectMessageIcon(row) {
            if (row.hasAttribute('data-sc-message-added')) return;
            const link = row.querySelector('td:first-child a[href*="/company/"]');
            if (!link || !link.parentElement) return;

            const nameEl = link.nextElementSibling?.querySelector('span')
                || link.parentElement.querySelector('div span, span');
            const companyName = nameEl?.textContent?.trim();
            if (!companyName) return;

            const messageLink = document.createElement('a');
            messageLink.href = `https://www.simcompanies.com/zh-cn/messages/${encodeURIComponent(companyName)}`;
            messageLink.target = '_blank';
            messageLink.rel = 'noopener';
            messageLink.title = '给公司发私信';
            messageLink.style.cssText = `display:inline-flex; align-items:center; justify-content:center; width:18px; height:18px; margin-right:3px; color:inherit; vertical-align:middle; flex-shrink:0; line-height:1; text-decoration:none;`;
            messageLink.innerHTML = MESSAGE_ICON_SVG;
            messageLink.setAttribute('data-sc-market-message-icon', 'true');
            messageLink.addEventListener('click', (e) => e.stopPropagation());

            link.parentElement.insertBefore(messageLink, link);
            row.setAttribute('data-sc-message-added', 'true');
        }

        const isMarketMessageIconEnabled = () => {
            try {
                const cfg = JSON.parse(localStorage.getItem('SC_PageActions_Settings') || '{}');
                return cfg['marketMessageIcon'] === true;
            } catch (e) {
                return false;
            }
        };

        const stopMessageIconWatch = () => {
            if (_messageIconFrame !== null) cancelAnimationFrame(_messageIconFrame);
            _messageIconFrame = null;
            if (_messageIconObserver) {
                _messageIconObserver.disconnect();
                _messageIconObserver = null;
            }
            document.querySelectorAll('tr[data-sc-message-added]').forEach(row => {
                row.querySelectorAll('a[data-sc-market-message-icon]').forEach(a => a.remove());
                row.removeAttribute('data-sc-message-added');
            });
        };

        const startMessageIconWatch = () => {
            stopMessageIconWatch();
            if (!isMarketMessageIconEnabled()) return;

            const injectMessageIconStyles = () => {
                if (document.getElementById('sc-market-message-icon-style')) return;
                const style = document.createElement('style');
                style.id = 'sc-market-message-icon-style';
                style.textContent = `
                    a[data-sc-market-message-icon] {
                        display: inline-flex !important;
                        align-items: center !important;
                        justify-content: center !important;
                        width: 18px !important;
                        height: 18px !important;
                        margin: 0 3px 0 0 !important;
                        color: inherit !important;
                        vertical-align: middle !important;
                        line-height: 1 !important;
                        text-decoration: none !important;
                        align-self: center !important;
                        flex: 0 0 auto !important;
                    }
                    a[data-sc-market-message-icon] svg {
                        display: block !important;
                        width: 14px !important;
                        height: 14px !important;
                        margin: 0 !important;
                    }
                `;
                document.head.appendChild(style);
            };
            injectMessageIconStyles();

            const injectRows = () => {
                if (!/\/market\/resource\/\d+/.test(location.pathname) || !isMarketMessageIconEnabled()) {
                    stopMessageIconWatch();
                    return;
                }
                const tbody = findValidTbody();
                if (tbody) tbody.querySelectorAll('tr').forEach(injectMessageIcon);
            };

            injectRows();
            _messageIconObserver = new MutationObserver(() => {
                if (_messageIconFrame !== null) return;
                _messageIconFrame = requestAnimationFrame(() => {
                    _messageIconFrame = null;
                    injectRows();
                });
            });
            _messageIconObserver.observe(document.body, { childList: true, subtree: true });
        };

        // 预计算共享值（同一资源页所有行共用），避免 Worker 内重复计算
        function buildSharedContext(SCD, SRC, currentResourceId) {
            const resource = parseInt(currentResourceId);
            const zn = SCD.data;
            const pageActionsConfig = JSON.parse(localStorage.getItem('SC_PageActions_Settings') || '{}');
            const isCustomEnabled = pageActionsConfig['executiveCustomToggle'] === true;

            // 经济周期覆盖
            const economySelectEl = document.getElementById('sc-economy-select');
            const economyState = (economySelectEl && economySelectEl.value !== '')
                ? parseInt(economySelectEl.value)
                : SRC.economyState;

            // 高管加成（支持自定义覆盖）
            let skillCMO, skillCOO;
            if (isCustomEnabled) {
                const bonusKey = `R${currentRealmId}-SC-Saved-Bonuses`;
                try {
                    const SSB = JSON.parse(localStorage.getItem(bonusKey));
                    if (SSB) {
                        skillCMO = SSB.saleBonus;
                        skillCOO = SSB.adminBonus;
                    } else {
                        skillCMO = SRC.saleBonus;
                        skillCOO = SRC.adminBonus;
                    }
                } catch { skillCMO = SRC.saleBonus; skillCOO = SRC.adminBonus; }
            } else {
                skillCMO = SRC.saleBonus;
                skillCOO = SRC.adminBonus;
            }

            const salesModifierWithRecreationBonus = SRC.salesModifier + SRC.recreationBonus;

            // 建筑类型 & 工资
            const buildingKind = Object.entries(zn.SALES).find(([, ids]) =>
                ids.includes(resource)
            )?.[0];
            const salaryModifier = SCD.buildingsSalaryModifier?.[buildingKind];
            const wages = (zn.AVERAGE_SALARY || 0) * (salaryModifier || 1);

            // 饱和度和按品质区分的饱和度（仅资源150=树需要）
            const list = SRC.ResourcesRetailInfo || [];
            let saturation, saturationByQuality;
            if (resource === 150) {
                saturationByQuality = {};
                for (const item of list) {
                    if (item.dbLetter === 150 && item.quality != null) {
                        saturationByQuality[item.quality] = item.saturation;
                    }
                }
                // 默认取 Q0
                saturation = saturationByQuality[0];
            } else {
                const m = list.find(item => item.dbLetter === resource);
                saturation = m?.saturation;
            }

            // 天气（仅夏季物品）
            const resourceDetail = SCD.constantsResources?.[resource];
            const weather = (resourceDetail && resourceDetail.retailSeason === 'Summer')
                ? SRC.sellingSpeedMultiplier : undefined;

            const v = salesModifierWithRecreationBonus + skillCMO;
            const b = (() => {
                const r = SRC.administration || 1;
                return r - (r - 1) * skillCOO / 100;
            })();

            // MP-?% 输入框的值
            const mpInputEl = document.getElementById('sc-mp-input');
            const mpPercent = mpInputEl ? (parseFloat(mpInputEl.value) || 0) : 0;

            return {
                economyState, buildingKind, wages,
                saturation, saturationByQuality, weather,
                v, b, mpPercent
            };
        }

        function clearRowProfit(row) {
            pendingRows.delete(row.__scMarketPendingId);
            delete row.__scMarketPendingId;
            delete row.__scMarketSignature;
            if (row.__profitData) {
                row.style.outline = '';
                row.style.outlineOffset = '';
                row.style.boxShadow = '';
                row.style.backgroundColor = '';
            }
            row.__profitData = null;
            row.removeAttribute('data-profit-calculated');
            row.querySelectorAll('td.auto-profit-info').forEach(td => {
                td.querySelectorAll('span').forEach(span => allProfitSpans.delete(span));
                td.remove();
            });
        }

        async function processNewRows(tbody, forceReset = false) {
            if (!isCurrentMarketPage() || !isMarketProfitEnabled() ||
                !tbody.isConnected || tbody !== _activeTbody) return;
            reconcileStaleSelection();
            if (forceReset) {
                tbody.querySelectorAll('tr').forEach(clearRowProfit);
                allProfitSpans.clear();
                // 清理 pendingRows 中残留的条目（Worker 再回来时 rowId 已失效）
                pendingRows.clear();
            }

            const SCD = readConstantsData();
            if (!SCD?.data?.SALES) {
                scheduleDataRetry(() => processNewRows(tbody));
                return;
            }
            let SRC, shared;
            try {
                SRC = JSON.parse(localStorage.getItem('SimcompaniesRetailCalculation_' + currentRealmId));
                if (!SRC) {
                    scheduleDataRetry(() => processNewRows(tbody));
                    return;
                }
                shared = buildSharedContext(SCD, SRC, currentResourceId);
            } catch {
                scheduleDataRetry(() => processNewRows(tbody));
                return;
            }
            clearTimeout(_dataRetryTimer);
            _dataRetryTimer = null;
            // DOM 重绘可复用同一订单，但基础模型、工资或高管参数变化后必须重算。
            _calculationSignature = JSON.stringify([SCD.sourceSchema, SCD.timestamp, shared, SRC.acceleration]);

            // 订单可能从游戏缓存渲染，不依赖新市场请求；清理已移除行的在途任务。
            for (const [rid, { row }] of pendingRows) {
                if (!row.isConnected || row.closest('tbody') !== tbody) pendingRows.delete(rid);
            }
            const rows = Array.from(tbody.querySelectorAll('tr'));

            const orders = [];
            for (const row of rows) {
                const data = extractNumbersFromAriaLabel(row.getAttribute('aria-label'));
                if (!data) {
                    if (row.hasAttribute('data-profit-calculated')) clearRowProfit(row);
                    continue;
                }
                const signature = getRowSignature(row);
                if (row.__scMarketSignature === signature) {
                    if (row.__profitData) {
                        renderRowProfit(row, row.__profitData.profit, row.__profitData.time);
                        continue;
                    }
                    if (pendingRows.has(row.__scMarketPendingId)) continue;
                }
                clearRowProfit(row);

                const rowId = rowIdCounter++;
                row.__scMarketSignature = signature;
                row.__scMarketPendingId = rowId;
                pendingRows.set(rowId, { row, signature });
                row.setAttribute('data-profit-calculated', '1');
                orders.push({ rowId, price: data.price, quantity: data.quantity, quality: data.quality, resourceId: currentResourceId });
            }

            // 有订单才发送，避免空消息开销
            if (orders.length > 0) {
                profitWorker.postMessage({
                    orders,
                    shared,
                    SCD,
                    SRC,
                    SCXXCS,
                    PROFIT_PER_BUILDING_LEVEL,
                    RETAIL_ADJUSTMENT
                });
            }

            // 重算模拟结果
            updateGlobalSimulation();
        }

        // ===== 监听购买成功（market-order/take POST），等待现有订单列表更新 =====
        (function () {
            const TAKE_URL = '/api/v2/market-order/take/';

            function startTake(body) {
                if (!isCurrentMarketPage() || !isMarketProfitEnabled() || !isAutoSelectEnabled()) return null;
                let request;
                if (typeof body === 'string') {
                    try { request = JSON.parse(body); } catch { }
                    if (request?.resource != null && Number(request.resource) !== Number(currentResourceId)) return null;
                }
                const earlier = currentTakes();
                if (earlier.some(take => take.unconfirmed)) return null;
                const book = readMarketBook();
                const retry = _staleAutoSelection;
                const isStaleRetry = retry && retry.quantity === book?.quantity &&
                    retry.bookSignature === getMarketBookSignature(book);
                if (isStaleRetry) pendingTakes.delete(retry.take);
                _staleAutoSelection = null;
                const take = { resourceId: currentResourceId, realmId: currentRealmId,
                    bookSignature: getMarketBookSignature(book), isStaleRetry: !!isStaleRetry, pageGeneration: _pageGeneration };
                pendingTakes.add(take);
                cancelAutoSelection();
                if (request?.quantity > 0 && request.quantity === book?.quantity) {
                    // 手动提交下一笔时，此前已回包的购买框剩余量已被新提交替代。
                    for (const prior of earlier) if (prior.fills) prior.formSettled = true;
                }
                const orders = book?.ordersToConsider.map(order => order && ({
                    id: order.id, kind: order.kind != null && Number.isSafeInteger(Number(order.kind)) ? Number(order.kind) : null,
                    seller: order.seller?.id != null && Number.isSafeInteger(Number(order.seller.id))
                        ? Number(order.seller.id) : null,
                    quality: order.quality, price: order.price,
                    quantity: order.quantity, available: order.quantityConsideringDecay
                }));
                return { take, request, requested: book?.quantity, orders };
            }

            function fillsFromTrades(orders, trades, bought) {
                if (trades === undefined) return undefined;
                if (!Array.isArray(trades)) return null;
                if (!Number.isSafeInteger(bought) || bought <= 0 || trades.length === 0) return null;
                const remaining = new Map(orders?.filter(Boolean).map(order => [order.id, order.available]) ?? []);
                const grouped = new Map();
                let total = 0;
                for (const trade of trades) {
                    const quantity = Number(trade?.quantity);
                    const price = Number(trade?.price);
                    const quality = Number(trade?.quality ?? 0);
                    const kind = trade?.kind == null ? null : Number(trade.kind);
                    const seller = trade?.seller == null ? null : Number(trade.seller);
                    if (!Number.isSafeInteger(Number(trade?.id)) || !Number.isSafeInteger(quantity) || quantity <= 0 ||
                        !Number.isFinite(price) || !Number.isSafeInteger(quality) ||
                        (trade?.kind != null && !Number.isSafeInteger(kind)) ||
                        (seller !== null && !Number.isSafeInteger(seller))) return null;

                    // trades[].id 标识成交记录；订单行要用卖家及商品成交属性匹配。
                    const candidates = (orders || []).filter(order => order &&
                        (seller === null || order.seller === seller) &&
                        (kind === null || order.kind === null || order.kind === kind) &&
                        Math.abs(price - order.price) <= 0.0005 && quality === (order.quality ?? 0) &&
                        Number.isSafeInteger(remaining.get(order.id)) && remaining.get(order.id) > 0);
                    if (!candidates.length || (seller === null && candidates.length !== 1)) return null;

                    let left = quantity;
                    for (const order of candidates) {
                        const available = remaining.get(order.id);
                        const units = Math.min(left, available);
                        if (!units) continue;
                        const prior = grouped.get(order.id);
                        grouped.set(order.id, { order, bought: (prior?.bought ?? 0) + units });
                        remaining.set(order.id, available - units);
                        left -= units;
                        if (!left) break;
                    }
                    if (left) return null;
                    total += quantity;
                }
                if (total !== bought) return null;
                return [...grouped.values()].map(({order, bought: units}) => ({
                    id: order.id,
                    quantity: order.quantity,
                    available: order.available,
                    bought: units
                }));
            }

            function finishTake(snapshot, body, result, priceUnavailable = false) {
                const {take, orders, requested} = snapshot;
                if (!pendingTakes.has(take)) return;
                let request = snapshot.request;
                if (!request && typeof body === 'string') {
                    try { request = JSON.parse(body); } catch { }
                }
                const bought = Number(result?.amountBought);
                if (priceUnavailable && take.isStaleRetry) {
                    // 玩家重买触发游戏原生刷新。撤销本次旧预填，等原生订单簿变化；不另发 GET。
                    take.refreshing = true;
                    take.remainder = 0;
                    take.reviewAll = true;
                    if (!take.manual && isCurrentMarketPage() && currentTakes().includes(take)) {
                        clearOwnedQuantity(readMarketBook(), requested);
                        scheduleAutoSelection();
                    }
                    return;
                }
                if (bought === 0 || (request?.resource != null && Number(request.resource) !== Number(take.resourceId))) {
                    pendingTakes.delete(take);
                    if (isCurrentMarketPage() && take.resourceId === currentResourceId && take.realmId === currentRealmId) scheduleAutoSelection();
                    return;
                }
                // 优先用服务端 trades 的成交属性匹配购买前快照；旧版本没有 trades 时才按提交顺序推算。
                // trades 存在但无法核对时，不回退到推算，避免把成交归到错误卖单。
                take.unconfirmed = true;
                if (!orders || Number(request?.resource) !== Number(take.resourceId) ||
                    !Number.isSafeInteger(requested) || request.quantity !== requested ||
                    !Number.isSafeInteger(bought) || bought <= 0 || bought > requested ||
                    !Number.isSafeInteger(request.quality) || !Number.isFinite(request.maxPrice)) return;
                let fills = fillsFromTrades(orders, result?.trades, bought);
                if (fills === null) return;
                if (fills === undefined) {
                    fills = [];
                    let left = bought;
                    for (const order of orders) {
                        if (!order || !Number.isFinite(order.price) || !Number.isSafeInteger(order.quality ?? 0)) return;
                        if ((order.quality ?? 0) < request.quality || order.price > request.maxPrice) continue;
                        const {id, quantity, available} = order;
                        if (!Number.isSafeInteger(id) || !Number.isSafeInteger(quantity) ||
                            !Number.isSafeInteger(available) || available < 0 || available > quantity) return;
                        if (!available) continue;
                        const units = Math.min(left, available);
                        fills.push({id, quantity, available, bought: units});
                        left -= units;
                        if (!left) break;
                    }
                    if (left) return;
                }
                take.unconfirmed = false;
                take.fills = fills;
                take.remainder = requested - bought;
                take.reviewAll = true;
                take.retryAt = Date.now() + 1000;
                take.retryAllowed = !take.manual && take.pageGeneration === _pageGeneration && !!take.bookSignature;
                if (isCurrentMarketPage() && currentTakes().includes(take)) scheduleAutoSelection();
            }

            // fetch 与 XHR 均在发出 POST 时上锁。只有明确拒绝或成交为零才撤掉该次凭据。
            function isTake(method, url) {
                return method?.toUpperCase() === 'POST' && String(url).split(/[?#]/, 1)[0].endsWith(TAKE_URL);
            }

            const origFetch = window.fetch;
            window.fetch = async function (input, init) {
                const snapshot = isTake(init?.method ?? input?.method, input?.url ?? input) ? startTake(init?.body) : null;
                if (!snapshot) return origFetch.apply(this, arguments);
                let body = init?.body;
                if (body == null && typeof input?.clone === 'function') {
                    try { body = input.clone().text().catch(() => null); } catch { }
                }
                let response;
                try {
                    response = await origFetch.apply(this, arguments);
                } catch (error) {
                    snapshot.take.unconfirmed = true;
                    throw error;
                }
                if (response.ok) {
                    try {
                        Promise.all([body, response.clone().json()]).then(([payload, result]) => finishTake(snapshot, payload, result))
                            .catch(() => { snapshot.take.unconfirmed = true; });
                    } catch { snapshot.take.unconfirmed = true; }
                } else {
                    let result;
                    try { result = await response.clone().json(); } catch { }
                    finishTake(snapshot, null, response.status >= 400 && response.status < 500 ? {amountBought: 0} : undefined,
                        result?.priceUnavailable === true);
                }
                return response;
            };

            const takeRequests = new WeakSet();
            const origOpen = XMLHttpRequest.prototype.open;
            const origSend = XMLHttpRequest.prototype.send;
            XMLHttpRequest.prototype.open = function (method, url) {
                const result = origOpen.apply(this, arguments);
                if (isTake(method, url)) takeRequests.add(this);
                else takeRequests.delete(this);
                return result;
            };
            XMLHttpRequest.prototype.send = function (body) {
                const snapshot = takeRequests.delete(this) ? startTake(body) : null;
                if (!snapshot) return origSend.apply(this, arguments);
                const onEnd = () => {
                    let result;
                    try { result = this.responseType === 'json' ? this.response : JSON.parse(this.responseText); } catch { }
                    const outcome = this.status >= 200 && this.status < 300 ? result
                        : this.status >= 400 && this.status < 500 ? {amountBought: 0} : undefined;
                    finishTake(snapshot, body, outcome, result?.priceUnavailable === true);
                };
                this.addEventListener('loadend', onEnd, { once: true });
                try {
                    return origSend.apply(this, arguments);
                } catch (error) {
                    this.removeEventListener('loadend', onEnd);
                    finishTake(snapshot, body, {amountBought: 0});
                    throw error;
                }
            };
        })();

        function destroy() {
            _pageGeneration++;
            clearTimeout(_autoSelectTimer);
            _autoSelectTimer = null;
            clearTimeout(_simDebounceTimer);
            _simDebounceTimer = null;
            clearTimeout(_qualitySelectTimer);
            _qualitySelectTimer = null;
            clearTimeout(_scrollTimer);
            _scrollTimer = null;
            clearTimeout(_dataRetryTimer);
            _dataRetryTimer = null;
            _calculationSignature = null;
            clearTimeout(window._scMpInputTimer);
            window._scMpInputTimer = null;
            for (const frame of [calcTimer, _domRefreshFrame, _rowRefreshFrame]) {
                if (frame !== null) cancelAnimationFrame(frame);
            }
            calcTimer = _domRefreshFrame = _rowRefreshFrame = null;
            if (_pendingAutoSelectPollTimer) {
                clearTimeout(_pendingAutoSelectPollTimer);
                _pendingAutoSelectPollTimer = null;
            }
            _pendingAutoSelect = null;
            _staleAutoSelection = null;
            // 没有识别出领域的记录只属于这次页面，不能带到另一个领域。
            for (const take of pendingTakes) if (take.realmId == null) pendingTakes.delete(take);
            // 未更新的购买凭据仍保留，但旧列表重选只允许发生在原购买页面内。
            for (const take of currentTakes()) take.retryAllowed = false;
            _lastAutoSelectedSignature = null;
            _autoSelectedProfit = null;
            cleanupInputListeners();

            if (_globalObserver) {
                _globalObserver.disconnect();
                _globalObserver = null;
            }
            if (_tableObserver) {
                _tableObserver.disconnect();
                _tableObserver = null;
            }
            stopMessageIconWatch();

            _initDone = false;
            _activeTbody?.querySelectorAll('tr').forEach(clearRowProfit);
            pendingRows.clear();
            allProfitSpans.clear();
            _activeForm?.removeAttribute('data-market-calc-initialized');
            _activeTbody = _activeForm = null;
            summaryDisplay?.remove();
            summaryDisplay = null;
            currentResourceId = currentRealmId = null;
        }

        return {
            destroy,
            init(resourceId) {
                destroy();
                // ---- 新页面初始化 ----
                currentResourceId = resourceId;
                currentRealmId = null;
                const marketProfitEnabled = isMarketProfitEnabled();
                if (!isCurrentMarketPage()) return;
                if (!marketProfitEnabled && !isMarketMessageIconEnabled()) return;
                startMessageIconWatch();
                if (!marketProfitEnabled) return;

                // 最新版可能先移除损坏的基础缓存，等待原有更新任务就绪后恢复初始化。
                const SCD = readConstantsData();
                if (!SCD?.data?.SALES) {
                    scheduleDataRetry(() => ResourceMarketHandler.init(resourceId));
                    return;
                }

                // 如果不是零售商品，直接退出，不设置任何监听，不注入任何 UI
                if (getBuildingKindForResource(SCD) === null) {
                    return;
                }

                const tryInit = () => {
                    if (!isCurrentMarketPage() || !isMarketProfitEnabled()) return;

                    const tbody = findValidTbody();
                    const form = document.querySelector('input[name="quantity"]')?.closest('form');

                    // 1. 基础检查
                    if (!tbody || !form) {
                        if (!tbody) updateGlobalSimulation();
                        return;
                    }

                    if (_initDone && tbody === _activeTbody && form === _activeForm &&
                        summaryDisplay?.isConnected && summaryDisplay.querySelector('#sc-sim-content')) {
                        attachInputListener();
                        return;
                    }

                    if (_tableObserver) _tableObserver.disconnect();
                    if (_rowRefreshFrame !== null) cancelAnimationFrame(_rowRefreshFrame);
                    _rowRefreshFrame = null;
                    pendingRows.clear();
                    allProfitSpans.clear();
                    clearTimeout(_dataRetryTimer);
                    _dataRetryTimer = null;
                    if (form !== _activeForm || !summaryDisplay?.querySelector('#sc-sim-content')) {
                        cleanupInputListeners();
                        _activeForm?.removeAttribute('data-market-calc-initialized');
                        summaryDisplay?.remove();
                        summaryDisplay = null;
                    }
                    _activeTbody = tbody;
                    _activeForm = form;
                    currentRealmId = null;
                    // 3. 提取 Realm ID
                    extractRealmIdOnce(tbody);

                    // 4. 插入 UI 元素 — 通过 DOM 层级向上查找容器，避免依赖固定 CSS 类名
                    const formParent = form.parentElement;
                    const container = formParent?.parentElement?.parentElement;

                    if (!container) return;
                    if (!summaryDisplay?.isConnected) {
                        // 扫货模拟面板：固定头部（提示+按钮）+ 动态结果区
                        const d7 = DM();
                        const isNarrow7 = window.innerWidth <= 576;
                        summaryDisplay = document.createElement('div');
                        // padding-left: 面板内容与左边框的间距；margin-bottom: 与下方表格的间距；border-left: 绿色标识线
                        summaryDisplay.style.cssText = `background: ${d7 ? '#222' : '#f9f9f9'}; padding: 0 0 0 ${isNarrow7 ? '6px' : '12px'}; border-radius: 4px; margin-bottom: ${isNarrow7 ? '0px' : '10px'}; border-left: ${isNarrow7 ? '3px' : '4px'} solid #4CAF50; min-height: ${isNarrow7 ? '0' : '40px'}; color: ${d7 ? '#efefef' : '#333'};`;
                        summaryDisplay.dataset.customNotice = 'true';

                        // 固定头部行
                        const infoHeader = document.createElement('div');
                        infoHeader.style.cssText = `display: flex; flex-wrap: wrap; align-items: center; gap: ${isNarrow7 ? '2px' : '8px'}; margin-bottom: ${isNarrow7 ? '0px' : '8px'}; border-bottom: 1px solid ${d7 ? '#444' : '#ddd'};`;

                        const toggleBtn = document.createElement('button');
                        toggleBtn.type = 'button';
                        toggleBtn.id = 'sc-custom-toggle-wrapper';
                        const btnBorderColor = d7 ? '#555' : '#bbb';
                        const btnFgColor = d7 ? '#aaa' : '#666';
                        toggleBtn.style.cssText = `font-size: 11px; color: ${btnFgColor}; background: none; border: 1px solid ${btnBorderColor}; border-radius: 3px; padding: 1px 6px; cursor: pointer; white-space: nowrap;`;
                        const refreshToggleUI = () => {
                            const config = JSON.parse(localStorage.getItem('SC_PageActions_Settings') || '{}');
                            const isEnabled = config['executiveCustomToggle'] !== undefined ? config['executiveCustomToggle'] : false;
                            toggleBtn.textContent = `自定义：${isEnabled ? '开' : '关'}`;
                            toggleBtn.style.color = isEnabled ? '#4CAF50' : btnFgColor;
                            toggleBtn.style.borderColor = isEnabled ? '#4CAF50' : btnBorderColor;
                        };
                        refreshToggleUI();
                        toggleBtn.onclick = (e) => {
                            e.preventDefault();
                            const config = JSON.parse(localStorage.getItem('SC_PageActions_Settings') || '{}');
                            config['executiveCustomToggle'] = !(config['executiveCustomToggle'] === true);
                            localStorage.setItem('SC_PageActions_Settings', JSON.stringify(config));
                            refreshToggleUI();
                            const tbody = findValidTbody();
                            if (tbody) requestAnimationFrame(() => processNewRows(tbody, true));
                        };

                        const btnSettings = document.createElement('button');
                        btnSettings.type = 'button';
                        btnSettings.textContent = "自定义数据";
                        btnSettings.style.cssText = `font-size: 11px; color: ${btnFgColor}; background: none; border: 1px solid #673ab7; border-radius: 3px; padding: 1px 6px; cursor: pointer; white-space: nowrap;`;
                        btnSettings.onclick = (e) => {
                            e.preventDefault();
                            if (typeof executiveCustomButton !== 'undefined') executiveCustomButton.show();
                        };

                        // MP-?% 输入区域：整体不可换行（标签+输入框+%号+快捷按钮）
                        // 切换商品时确保旧值不残留
                        const oldMpInput = document.getElementById('sc-mp-input');
                        if (oldMpInput) oldMpInput.value = '0';

                        const mpGroup = document.createElement('span');
                        mpGroup.style.cssText = `display: inline-flex; align-items: center; gap: 1px; white-space: nowrap;`;

                        const mpLabel = document.createElement('span');
                        mpLabel.textContent = 'MP-';
                        mpLabel.style.cssText = `font-size: 12px; font-weight: bold; color: ${d7 ? '#ffb74d' : '#e65100'};`;

                        const mpInput = document.createElement('input');
                        mpInput.id = 'sc-mp-input';
                        mpInput.type = 'number';
                        mpInput.step = '0.01';
                        mpInput.value = '0';
                        mpInput.placeholder = '?';
                        mpInput.title = '模拟扫货成本：≥0为MP-?%，负数=直接减价。改后实时重算。';
                        mpInput.style.cssText = `font-size: 11px; color: ${d7 ? '#efefef' : '#333'}; background: ${d7 ? '#333' : '#fff'}; border: 1px solid ${d7 ? '#555' : '#bbb'}; border-radius: 3px; padding: 1px 2px; width: 36px; text-align: center;`;
                        mpInput.addEventListener('input', () => {
                            const currentTbody = findValidTbody();
                            if (currentTbody) {
                                clearTimeout(window._scMpInputTimer);
                                window._scMpInputTimer = setTimeout(() => {
                                    requestAnimationFrame(() => processNewRows(currentTbody, true));
                                }, 250);
                            }
                        });

                        const mpPct = document.createElement('span');
                        mpPct.textContent = '%';
                        mpPct.style.cssText = `font-size: 11px; color: ${d7 ? '#aaa' : '#666'};`;

                        const mpQuickBtn = document.createElement('button');
                        mpQuickBtn.type = 'button';
                        mpQuickBtn.textContent = '4%';
                        mpQuickBtn.title = '快捷填入 MP-4%';
                        mpQuickBtn.style.cssText = `font-size: 12px; color: ${d7 ? '#efefef' : '#333'}; background: ${d7 ? '#444' : '#e0e0e0'}; border: 1px solid ${d7 ? '#555' : '#bbb'}; border-radius: 3px; padding: 1px 5px; cursor: pointer;`;
                        mpQuickBtn.addEventListener('click', (e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            mpInput.value = '4';
                            mpInput.dispatchEvent(new Event('input', { bubbles: true }));
                        });
                        const mpClearBtn = document.createElement('button');
                        mpClearBtn.type = 'button';
                        mpClearBtn.textContent = '清空';
                        mpClearBtn.title = '清空 MP 值';
                        mpClearBtn.style.cssText = `font-size: 12px; color: ${d7 ? '#efefef' : '#333'}; background: ${d7 ? '#444' : '#e0e0e0'}; border: 1px solid ${d7 ? '#555' : '#bbb'}; border-radius: 3px; padding: 1px 5px; cursor: pointer;`;
                        mpClearBtn.addEventListener('click', (e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            mpInput.value = '0';
                            mpInput.dispatchEvent(new Event('input', { bubbles: true }));
                        });

                        mpGroup.appendChild(mpLabel);
                        mpGroup.appendChild(mpInput);
                        mpGroup.appendChild(mpPct);
                        mpGroup.appendChild(mpQuickBtn);
                        mpGroup.appendChild(mpClearBtn);

                        // --- 新增：高级设置容器（经济周期 + 建筑等级/时长）---
                        const extraControls = document.createElement('span');
                        extraControls.id = 'sc-extra-controls';
                        extraControls.style.cssText = `display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap;`;

                        // 周期下拉框
                        const economyLabel = document.createElement('span');
                        economyLabel.textContent = '周期:';
                        economyLabel.style.cssText = `font-size: 11px; color: ${d7 ? '#aaa' : '#666'};`;
                        extraControls.appendChild(economyLabel);

                        const economySelect = document.createElement('select');
                        economySelect.id = 'sc-economy-select';
                        economySelect.style.cssText = `font-size: 11px; color: ${d7 ? '#efefef' : '#333'}; background: ${d7 ? '#333' : '#fff'}; border: 1px solid ${d7 ? '#555' : '#bbb'}; border-radius: 3px; padding: 1px 2px;`;
                        economySelect.innerHTML = `
                            <option value="">当前</option>
                            <option value="0">萧条</option>
                            <option value="1">平缓</option>
                            <option value="2">景气</option>
                        `;
                        economySelect.addEventListener('change', () => {
                            const currentTbody2 = findValidTbody();
                            if (currentTbody2) {
                                requestAnimationFrame(() => processNewRows(currentTbody2, true));
                            }
                        });
                        extraControls.appendChild(economySelect);

                        // 建筑等级输入框
                        const buildingLevelInput = document.createElement('input');
                        buildingLevelInput.id = 'sc-building-level';
                        buildingLevelInput.type = 'number';
                        buildingLevelInput.min = '1';
                        buildingLevelInput.step = '1';
                        buildingLevelInput.value = localStorage.getItem(BUILDING_LEVEL_KEY) || '100';
                        buildingLevelInput.title = '建筑等级';
                        buildingLevelInput.style.cssText = `font-size: 11px; color: ${d7 ? '#efefef' : '#333'}; background: ${d7 ? '#333' : '#fff'}; border: 1px solid ${d7 ? '#555' : '#bbb'}; border-radius: 3px; padding: 1px 2px; width: 36px; text-align: center;`;
                        buildingLevelInput.addEventListener('input', () => {
                            const raw = parseInt(buildingLevelInput.value);
                            const v = (raw >= 1 && Number.isFinite(raw)) ? raw : 1;
                            localStorage.setItem(BUILDING_LEVEL_KEY, v);
                            updateGlobalSimulation();
                        });
                        buildingLevelInput.addEventListener('change', () => {
                            const raw = parseInt(buildingLevelInput.value);
                            const v = (raw >= 1 && Number.isFinite(raw)) ? raw : 1;
                            localStorage.setItem(BUILDING_LEVEL_KEY, v);
                            updateGlobalSimulation();
                        });
                        extraControls.appendChild(buildingLevelInput);

                        const bldLabel1 = document.createElement('span');
                        bldLabel1.textContent = '级建筑运行';
                        bldLabel1.style.cssText = `font-size: 11px; color: ${d7 ? '#aaa' : '#666'}; white-space: nowrap;`;
                        extraControls.appendChild(bldLabel1);

                        // 建筑运行时长输入框
                        const buildingHoursInput = document.createElement('input');
                        buildingHoursInput.id = 'sc-building-hours';
                        buildingHoursInput.type = 'number';
                        buildingHoursInput.min = '0';
                        buildingHoursInput.step = '0.01';
                        buildingHoursInput.value = localStorage.getItem(BUILDING_HOURS_KEY) || '24';
                        buildingHoursInput.title = '运行时长（小时）';
                        buildingHoursInput.style.cssText = `font-size: 11px; color: ${d7 ? '#efefef' : '#333'}; background: ${d7 ? '#333' : '#fff'}; border: 1px solid ${d7 ? '#555' : '#bbb'}; border-radius: 3px; padding: 1px 2px; width: 36px; text-align: center;`;
                        buildingHoursInput.addEventListener('input', () => {
                            const raw = parseFloat(buildingHoursInput.value);
                            const v = (raw > 0 && Number.isFinite(raw)) ? Math.round(raw * 100) / 100 : 0;
                            localStorage.setItem(BUILDING_HOURS_KEY, v);
                            updateGlobalSimulation();
                        });
                        buildingHoursInput.addEventListener('change', () => {
                            const raw = parseFloat(buildingHoursInput.value);
                            const v = (raw > 0 && Number.isFinite(raw)) ? Math.round(raw * 100) / 100 : 0;
                            localStorage.setItem(BUILDING_HOURS_KEY, v);
                            updateGlobalSimulation();
                        });
                        extraControls.appendChild(buildingHoursInput);

                        const bldLabel2 = document.createElement('span');
                        bldLabel2.textContent = 'H';
                        bldLabel2.style.cssText = `font-size: 11px; color: ${d7 ? '#aaa' : '#666'};`;
                        extraControls.appendChild(bldLabel2);

                        const buildingLevelModeSelect = document.createElement('select');
                        buildingLevelModeSelect.id = 'sc-building-level-mode-select';
                        buildingLevelModeSelect.title = '建筑等级来源';
                        buildingLevelModeSelect.innerHTML = `
                            <option value="manual">手动</option>
                            <option value="auto">自动</option>
                        `;
                        buildingLevelModeSelect.style.cssText = `font-size: 11px; color: ${d7 ? '#efefef' : '#333'}; background: ${d7 ? '#333' : '#fff'}; border: 1px solid ${d7 ? '#555' : '#bbb'}; border-radius: 3px; padding: 1px 1px; width: 46px;`;
                        buildingLevelModeSelect.addEventListener('change', () => {
                            localStorage.setItem(BUILDING_LEVEL_MODE_KEY, buildingLevelModeSelect.value);
                            syncBuildingLevelControl();
                            updateGlobalSimulation();
                        });
                        extraControls.appendChild(buildingLevelModeSelect);

                        // --- 小屏视图切换：把基本控件包一层，与 extraControls 互斥显示 ---
                        const basicGroup = document.createElement('span');
                        basicGroup.id = 'sc-basic-group';
                        basicGroup.style.cssText = `display: inline-flex; align-items: center; gap: ${isNarrow7 ? '2px' : '8px'}; flex-wrap: wrap;`;
                        basicGroup.appendChild(toggleBtn);
                        basicGroup.appendChild(btnSettings);
                        basicGroup.appendChild(mpGroup);

                        // --- 切换按钮（仅小屏可见）---
                        const toggleExtraBtn = document.createElement('button');
                        toggleExtraBtn.type = 'button';
                        toggleExtraBtn.textContent = '⇆';
                        toggleExtraBtn.title = '切换高级设置（经济周期/建筑等级）';
                        toggleExtraBtn.style.cssText = `font-size: 12px; color: ${d7 ? '#efefef' : '#333'}; background: ${d7 ? '#444' : '#e0e0e0'}; border: 1px solid ${d7 ? '#555' : '#bbb'}; border-radius: 3px; padding: 1px 5px; cursor: pointer; display: ${isNarrow7 ? 'inline-block' : 'none'}; flex-shrink: 0;`;

                        // 小屏默认：基本可见，高级隐藏
                        if (isNarrow7) {
                            extraControls.style.display = 'none';
                        }

                        toggleExtraBtn.addEventListener('click', (e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            const bg = document.getElementById('sc-basic-group');
                            const ec = document.getElementById('sc-extra-controls');
                            if (!bg || !ec) return;
                            const showingBasic = bg.style.display !== 'none';
                            if (showingBasic) {
                                bg.style.display = 'none';
                                ec.style.display = 'inline-flex';
                                toggleExtraBtn.textContent = '↩';
                                toggleExtraBtn.title = '返回基本设置';
                            } else {
                                bg.style.display = 'inline-flex';
                                ec.style.display = 'none';
                                toggleExtraBtn.textContent = '⇆';
                                toggleExtraBtn.title = '切换高级设置（经济周期/建筑等级）';
                            }
                        });

                        infoHeader.appendChild(basicGroup);
                        infoHeader.appendChild(extraControls);
                        infoHeader.appendChild(toggleExtraBtn);
                        summaryDisplay.appendChild(infoHeader);

                        // 动态结果区（由 renderUI 填充）
                        const simContent = document.createElement('div');
                        simContent.id = 'sc-sim-content';
                        simContent.innerHTML = `<div style="color:${d7 ? '#888' : '#777'};font-size:12px;text-align:center;padding:8px;">等待数据加载…</div>`;
                        summaryDisplay.appendChild(simContent);

                        container.appendChild(summaryDisplay);
                        syncBuildingLevelControl();

                        // 小屏幕：通过窗口宽度判断，≤991px 为小屏，需要滚动到表格底部
                        if (window.innerWidth <= 991) {
                            clearTimeout(_scrollTimer);
                            _scrollTimer = setTimeout(() => {
                                if (!isCurrentMarketPage() || tbody !== _activeTbody || !tbody.isConnected) return;
                                const rows = tbody.querySelectorAll('tr');
                                const lastRow = rows[rows.length - 1];
                                if (lastRow) lastRow.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                            }, 200);
                        }

                        // 标记已完成注入
                        form.setAttribute('data-market-calc-initialized', 'true');
                    }

                    // 5. 标记初始化完成（必须在 processNewRows 之前设置，避免重复调用）
                    _initDone = true;

                    // 6. 初始执行：此时确认为零售，直接处理
                    processNewRows(tbody);
                    attachInputListener();

                    // 同时处理原生订单行增删、单元格重建及原地更新，忽略自身利润列写入。
                    _tableObserver = new MutationObserver(mutations => {
                        const nativeChange = mutations.some(mutation => {
                            if (mutation.type === 'attributes') return true;
                            const row = mutation.target.closest?.('tr');
                            // React 可能只移除插件列或清空其中的文字；复用有效结果恢复。
                            if (row?.__profitData && row.__scMarketSignature === getRowSignature(row) &&
                                !row.querySelector('td.auto-profit-info span')?.textContent) return true;
                            if (mutation.target.closest?.('td.auto-profit-info')) return false;
                            return [...mutation.addedNodes, ...mutation.removedNodes].some(node =>
                                node.nodeType !== 1 || !node.matches('td.auto-profit-info'));
                        });
                        if (!nativeChange || _rowRefreshFrame !== null) return;
                        _rowRefreshFrame = requestAnimationFrame(() => {
                            _rowRefreshFrame = null;
                            processNewRows(tbody);
                        });
                    });
                    _tableObserver.observe(tbody, {
                        childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label']
                    });
                };

                // 初始化后仍守护宿主节点；仅在失效时重新查找，不扫描每条聊天/UI 更新。
                _globalObserver = new MutationObserver(() => {
                    if (!isCurrentMarketPage()) {
                        destroy();
                        return;
                    }
                    if (!isMarketProfitEnabled()) {
                        const resourceId = currentResourceId;
                        destroy();
                        if (isMarketMessageIconEnabled()) ResourceMarketHandler.init(resourceId);
                        return;
                    }
                    if (_activeTbody?.isConnected && _activeForm?.isConnected &&
                        _quantityInput?.isConnected && summaryDisplay?.isConnected &&
                        summaryDisplay.querySelector('#sc-sim-content')) return;
                    if (_domRefreshFrame !== null) return;
                    _domRefreshFrame = requestAnimationFrame(() => {
                        _domRefreshFrame = null;
                        tryInit();
                    });
                });
                _globalObserver.observe(document.body, { childList: true, subtree: true });
                tryInit();
            }
        };

    })();

window.SC_Modules = window.SC_Modules || {};
window.SC_Modules.ResourceMarketHandler = ResourceMarketHandler;
