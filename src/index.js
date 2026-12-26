import './core/requestHooks.js';
import './features/autoRefresh.js';
import './features/paQuestAnswers.js';
import './features/pageObserver.js';
import './features/landscapeIdleBuildingHighlight.js';
import './features/restaurantStockReminder.js';
import './features/restaurantStats.js';
import './features/buildingUpgradeMaterialCopy.js';
import './features/salesOfficeHelper.js';
import './features/buildingAuctionLevelFilter.js';
import './features/formerExecutivesModule.js';
import './features/executiveTrainingModule.js';
import './features/outgoingContractMPHandler.js';
import './features/resourceMarketHandler.js';
import './features/incomingContractsHandler.js';
import './features/marketInterceptor.js';
import './features/warehouseRetailProfit.js';
import './features/chatAccessibility.js';
import './features/chatMessageBlocker.js';
import './features/chatEmojiPicker.js';
import './features/chatHistoryScroll.js';
import './features/executiveBoardroom.js';
import './features/reversePurchasePrice.js';
import { Network } from './core/network.js';
import { state } from './core/state.js';
import { constantsData } from './features/constantsData.js';
import { RegionData } from './features/regionData.js';
import { Storage } from './features/dataStorage.js';
import { ConstantsAutoUpdater, RegionAutoUpdater } from './features/autoUpdaters.js';
import { resourceIdNameMap } from './constants/resourceMap.js';
import { getBuildingName, normalizeBuildingKind } from './constants/buildingMap.js';
import './features/pageModuleConfig.js';
import { getRealmIdFromLink, getScopedKey } from './core/storage.js';
import { isDarkMode, DM, theme, showToast } from './utils/ui.js';
import { createGlobalCustomToggle } from './utils/uiComponents.js';
import { registerExportInfo, downloadExportData, downloadSettingsData, parseSettingsFile, applySettingsData, encodeSettingsNoteHigh, decodeSettingsNote } from './core/exportInfo.js';
(function () {
    'use strict';
    let hasNewVersion = false;
    let latestVersion = null;
    let { localVersion, SCXXCS, PROFIT_PER_BUILDING_LEVEL, RETAIL_ADJUSTMENT } = state;

    registerExportInfo({
        name: '面板与全局设置',
        scope: 'global',
        backup: true,
        keys: ['SC_PanelPosition', 'mp_inputPercent', 'sc_autoMaxPPHPL_ignored_version']
    });

    registerExportInfo({
        name: '库存/合同/市场计算结果',
        scope: 'realm',
        keys: (realmId) => {
            if (realmId === null) return [];
            try {
                const raw = localStorage.getItem(`SimcompaniesRetailCalculation_${realmId}`);
                const src = raw ? JSON.parse(raw) : null;
                const companyId = src && src.companyId;
                if (companyId == null) return [];
                return [
                    `wareHouse-${companyId}`,
                    `contractsOutgoing-${companyId}`,
                    `contractsIncoming-${companyId}`,
                    `marketOrders-${companyId}`
                ];
            } catch (e) {
                return [];
            }
        }
    });



    // ======================
    // 计算用到的函数
    // ======================
    let zn, lwe; //使用SimcompaniesConstantsData内数据
    let size, acceleration, economyState, resource,
        salesModifierWithRecreationBonus, skillCMO, skillCOO,
        saturation, administrationOverhead, wages,
        buildingKind, forceQuality, cogs, quality, quantity
    const Ul = (overhead, skillCOO) => {
        const r = overhead || 1;
        return r - (r - 1) * skillCOO / 100;
    };
    const wv = (e, t, r) => {
        return r === null ? lwe[e][t] : lwe[e][t].quality[r]
    }
    const Upt = (e, t, r, n) => t + (e + n) / r;
    const Hpt = (e, t, r, n, a) => {
        const o = (n + e) / ((t - a) * (t - a));
        return e - (r - t) * (r - t) * o;
    };
    const qpt = (e, t, r, n, a = 1) => a * ((n - t) * 3600) / (e + r);
    const Bpt = (e, t, r, n, a, o) => {
        const g = RETAIL_ADJUSTMENT[e] ?? 1;
        const s = Math.min(Math.max(2 - n, 0), 2), l = Math.max(0.9, s / 2 + 0.5), c = r / 12;
        const d = PROFIT_PER_BUILDING_LEVEL * (t.buildingLevelsNeededPerUnitPerHour * t.modeledUnitsSoldAnHour + 1) * g * (s / 2 * (1 + c * zn.RETAIL_MODELING_QUALITY_WEIGHT)) + (t.modeledStoreWages ?? 0) * SCXXCS;
        // console.log(`t.buildingLevelsNeededPerUnitPerHour:${t.buildingLevelsNeededPerUnitPerHour}, t.modeledUnitsSoldAnHour:${t.modeledUnitsSoldAnHour}, t.modeledStoreWages:${t.modeledStoreWages} , s:${s} , c:${c}, g:${g}`)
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

    // ======================

    // ======================
    // 全局按钮：高管自定义开关
    // ======================

    // 映射表已抽离至 src/constants/resourceMap.js

    // 模块1：网络请求模块 (已抽离至 src/core/network.js)
    window.__SC_Network = Network;

    // 模块2：领域数据模块 (已抽离至 src/features/regionData.js)

    // ======================
    // 模块2-1 和 模块2-2 (Fetch Hooks) 已抽离至 src/core/requestHooks.js
    // 模块3：基本数据模块 (已抽离至 src/features/constantsData.js)
    // 模块4：数据存储模块 (已抽离至 src/features/dataStorage.js)
    // ======================
    // 模块5：界面模块
    // ======================
    const PanelUI = (() => {
        let panelElement = null;
        const statusElements = {};
        let needsPositionRecalc = true; // 页面刷新后/拖拽后首次打开面板时重新计算位置
        let intendedLeft = null;   // 用户拖拽/存储的预期 left（窗口缩放时据此贴边，不保存）
        let intendedBottom = null; // 用户拖拽/存储的预期 bottom

        const typeDisplayNames = {
            r1: 'R1数据',
            r2: 'R2数据',
            challenge: '挑战领域',
            constants: '基本数据'
        };

        // 插入样式（使用CSS变量，在面板首次打开时由refreshPanelTheme动态更新）
        const injectStyles = () => {
            const style = document.createElement('style');
            style.id = 'sc-panel-dynamic-styles';
            style.textContent = `
            .SimcompaniesRetailCalculation-mini-panel {
                position: fixed;
                z-index: 9999;
                font-family: Arial, sans-serif;
            }
            .SimcompaniesRetailCalculation-trigger-btn {
                width: 32px;
                height: 32px;
                background: #4CAF50;
                border-radius: 50%;
                border: none;
                cursor: pointer;
                box-shadow: 0 2px 5px rgba(0,0,0,0.2);
                display: flex;
                align-items: center;
                justify-content: center;
                color: white;
                font-size: 18px;
                user-select: none;
                -webkit-user-select: none;
                line-height: 1;
            }
            .SimcompaniesRetailCalculation-panel-content {
                display: none;
                position: absolute;
                bottom: 40px;
                left: 0;
                background: var(--sc-panel-bg, rgba(40,40,40,0.95));
                border-radius: 4px;
                padding: 8px;
                min-width: min(260px, calc(100vw - 26px));
                max-width: calc(100vw - 20px);
                max-height: calc(100vh - 100px);
                overflow-y: auto;
                box-shadow: 0 2px 8px rgba(0,0,0,0.3);
                color: var(--sc-panel-fg, #efefef);
            }
            .SimcompaniesRetailCalculation-data-row {
                margin: 6px 0;
                font-size: 13px;
                display: flex;
                justify-content: space-between;
                align-items: center;
            }
            .SimcompaniesRetailCalculation-region-label {
                color: var(--sc-panel-label, #BDBDBD);
                min-width: 70px;
            }
            .SimcompaniesRetailCalculation-region-status {
                font-family: monospace;
                margin-left: 10px;
                text-align: right;
                flex-grow: 1;
            }
            .SimcompaniesRetailCalculation-btn-group {
                margin-top: 8px;
                display: grid;
                gap: 6px;
            }
            .SimcompaniesRetailCalculation-action-btn {
                background: #2196F3;
                border: none;
                color: white;
                padding: 6px 10px;
                border-radius: 3px;
                cursor: pointer;
                font-size: 12px;
                white-space: nowrap;
            }
            .SimcompaniesRetailCalculation-action-btn:focus:not(:focus-visible) {
                outline: none;
            }
            .SimcompaniesRetailCalculation-action-btn:disabled {
                background: #607D8B;
                cursor: not-allowed;
            }
            .SimcompaniesRetailCalculation-no-data { color: #f44336; }
            .SimcompaniesRetailCalculation-has-data { color: #4CAF50; }

            /* 1. 默认状态：隐藏二级菜单 */
            #secondary-menu-container {
                display: none;
            }

            /* 2. 联动逻辑：当 content 拥有 show-settings 类时 */
            /* 隐藏一级菜单 */
            .SimcompaniesRetailCalculation-panel-content.show-settings #main-menu-container {
                display: none;
            }

            /* 显示二级菜单 */
            .SimcompaniesRetailCalculation-panel-content.show-settings #secondary-menu-container {
                display: block;
            }

            /* 3. 备份设置面板：show-backup 时隐藏主/二级菜单，显示备份面板 */
            #backup-menu-container {
                display: none;
            }

            .SimcompaniesRetailCalculation-panel-content.show-backup #main-menu-container {
                display: none;
            }

            .SimcompaniesRetailCalculation-panel-content.show-backup #secondary-menu-container {
                display: none;
            }

            .SimcompaniesRetailCalculation-panel-content.show-backup #backup-menu-container {
                display: flex;
                flex-direction: column;
                gap: 8px;
            }

            #sc-restaurant-stats-menu {
                display: none;
            }
            .show-restaurant-stats #main-menu-container,
            .show-restaurant-stats #secondary-menu-container,
            .show-restaurant-stats #backup-menu-container,
            .show-restaurant-stats .sc-panel-info {
                display: none;
            }
            .show-restaurant-stats #sc-restaurant-stats-menu {
                display: flex;
                flex-direction: column;
                gap: 8px;
                width: min(580px, calc(100vw - 40px));
                font-size: 12px;
            }
            .sc-restaurant-page-panel {
                display: flex;
                flex-direction: column;
                gap: 8px;
                min-width: 0;
                max-width: 100%;
                box-sizing: border-box;
                margin-top: 10px;
                padding: 8px 10px;
                border-top: 1px dashed rgba(128, 128, 128, .5);
                border-bottom: 1px dashed rgba(128, 128, 128, .5);
                font-size: 12px;
                line-height: 1.6;
                --sc-restaurant-input-bg: transparent;
            }
            .sc-restaurant-stats .sc-restaurant-actions {
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                gap: 6px;
            }
            .sc-restaurant-stats .sc-restaurant-history-only {
                display: none;
            }
            .sc-restaurant-stats.sc-restaurant-history .sc-restaurant-history-only {
                display: flex;
            }
            .sc-restaurant-stats.sc-restaurant-history .sc-restaurant-overview-only {
                display: none;
            }
            .sc-restaurant-stats :is(select, input) {
                min-width: 0;
                max-width: 100%;
                background: var(--sc-restaurant-input-bg, var(--sc-panel-bg, transparent));
                color: inherit;
                border: 1px solid GrayText;
                border-radius: 3px;
                padding: 4px;
                font: inherit;
            }
            .sc-restaurant-stats .sc-restaurant-table-wrap {
                min-width: 0;
                max-width: 100%;
                overflow-x: auto;
            }
            .sc-restaurant-stats table {
                width: 100%;
                border-collapse: collapse;
                text-align: right;
                color: inherit;
            }
            .sc-restaurant-stats :is(th, td) {
                padding: 5px;
                border-bottom: 1px solid rgba(128, 128, 128, .35);
                white-space: nowrap;
                font-variant-numeric: tabular-nums;
            }
            .sc-restaurant-stats :is(th, td):first-child,
            .sc-restaurant-stats > .sc-restaurant-table-wrap :is(th, td):nth-child(2) {
                text-align: left;
            }
            /* 页面可能单独给 th 设置左对齐。结算表逐列对齐，不影响详情里的菜单。 */
            .sc-restaurant-stats > .sc-restaurant-table-wrap :is(th, td):nth-child(n+3) {
                text-align: right;
            }
            .sc-restaurant-stats > .sc-restaurant-table-wrap :is(th, td):last-child {
                text-align: center;
            }
            .sc-restaurant-stats .sc-restaurant-table-wrap th {
                background-color: rgba(128, 128, 128, .10);
                font-weight: 600;
            }
            .sc-restaurant-stats .sc-restaurant-name {
                max-width: 140px;
                overflow: hidden;
                text-overflow: ellipsis;
            }
            .sc-restaurant-stats .sc-restaurant-history-link {
                max-width: 130px;
                overflow: hidden;
                text-overflow: ellipsis;
                color: inherit;
                border: 0;
                padding: 0;
                background: transparent;
                text-decoration: underline;
                cursor: pointer;
                font: inherit;
                vertical-align: middle;
                white-space: nowrap;
            }
            .sc-restaurant-stats .sc-restaurant-status:empty {
                display: none;
            }
            .sc-restaurant-stats .sc-restaurant-detail {
                container: sc-restaurant-detail / inline-size;
                min-width: 0;
                padding: 8px;
                border: 1px solid rgba(128, 128, 128, .35);
                border-radius: 3px;
                overflow-wrap: anywhere;
                text-align: left;
                font-variant-numeric: tabular-nums;
            }
            .sc-restaurant-stats .sc-restaurant-detail.sc-collapsed {
                display: none;
            }
            .sc-restaurant-stats .sc-restaurant-detail > .sc-restaurant-actions {
                justify-content: space-between;
            }
            .sc-restaurant-stats .sc-restaurant-detail p {
                margin: 6px 0;
                white-space: pre-wrap;
            }
            .sc-restaurant-stats .sc-restaurant-score > span {
                white-space: nowrap;
            }
            .sc-restaurant-stats .sc-restaurant-score-arrow {
                font-family: Arial, sans-serif;
                vertical-align: .14em;
            }
            .sc-restaurant-stats .sc-restaurant-detail :is(th, td):nth-child(2) {
                text-align: center;
            }
            .sc-restaurant-stats .sc-restaurant-detail :is(th, td):last-child {
                text-align: right;
            }
            .sc-restaurant-stats .sc-restaurant-detail-metrics {
                display: flex;
                flex-wrap: wrap;
                gap: 4px 12px;
            }
            .sc-restaurant-stats .sc-restaurant-detail-metrics span {
                white-space: nowrap;
            }
            .sc-restaurant-stats > .sc-restaurant-summaries {
                display: none;
            }
            .sc-restaurant-stats.sc-restaurant-status-view > .sc-restaurant-table-wrap {
                display: none;
            }
            .sc-restaurant-stats.sc-restaurant-status-view > .sc-restaurant-summaries:not(:empty) {
                display: block;
            }
            .sc-restaurant-stats .sc-restaurant-summary {
                display: flex;
                flex-wrap: wrap;
                gap: 0 8px;
                padding: 2px 5px;
                overflow-wrap: anywhere;
                line-height: 1.6;
            }
            .sc-restaurant-stats .sc-restaurant-finances {
                display: grid;
                grid-template-columns: repeat(2, minmax(0, 1fr));
                gap: 4px 20px;
                margin: 8px 0 12px;
            }
            @container sc-restaurant-detail (max-width: 359px) {
                .sc-restaurant-stats .sc-restaurant-finances {
                    grid-template-columns: 1fr;
                }
            }
            @container sc-restaurant-detail (min-width: 700px) {
                .sc-restaurant-stats .sc-restaurant-finances {
                    grid-template-columns: repeat(4, minmax(0, 1fr));
                }
            }
            .sc-restaurant-stats .sc-restaurant-finances div {
                display: flex;
                flex-wrap: wrap;
                align-items: baseline;
                gap: 0 6px;
                border-bottom: 1px solid rgba(128,128,128,.2);
            }
            .sc-restaurant-stats .sc-restaurant-finances dd {
                margin: 0 0 0 auto;
                text-align: right;
            }

            /* 4. 子设置收起：带详细设置的功能开关仅在功能开启时展示设置内容 */
            .sc-toggle-item > .sc-toggle-sub.sc-collapsed {
                display: none;
            }
            .sc-page-module-disabled {
                display: none !important;
            }
        `;
            document.head.appendChild(style);
        };

        // 饱和度表格功能
        const showSaturationTable = () => {
            const realmId = getRealmIdFromLink();
            if (realmId === null) return alert("未识别到 realmId！");

            const dataStr = localStorage.getItem(`SimcompaniesRetailCalculation_${realmId}`);
            if (!dataStr) return alert(`没有找到领域 ${realmId} 数据，请先更新！`);

            const data = JSON.parse(dataStr);
            // 调用提取出的显示模块
            SaturationDisplay.toggle(data);
        };

        // 自定义运行时长开关按钮的初始化逻辑
        const initAutoAmountToggle = () => {
            const btn = document.getElementById('auto-amount-toggle-btn');
            if (!btn) return;

            // 确保函数已挂载到 window，否则不执行
            if (typeof window.isAutoAmountEnabled !== 'function') {
                btn.textContent = '自定义运行时长: (加载中...)';
                btn.style.backgroundColor = '#607D8B';
                return;
            }

            const updateToggleBtn = () => {
                const isEnabled = window.isAutoAmountEnabled();
                btn.textContent = isEnabled ? '自定义运行时长: 🟢 已启用' : '自定义运行时长: 🔴 已禁用';
                btn.style.backgroundColor = isEnabled ? '#4CAF50' : '#f44336';
            };

            updateToggleBtn();

            // 重新绑定事件，确保使用 window 上的函数
            btn.onclick = () => {
                if (typeof window.isAutoAmountEnabled === 'function' &&
                    typeof window.saveAutoAmountEnabled === 'function' &&
                    typeof window.initAutoAmountButtons === 'function') {

                    const isCurrentlyEnabled = window.isAutoAmountEnabled();
                    const newEnabledState = !isCurrentlyEnabled;

                    window.saveAutoAmountEnabled(newEnabledState);
                    window.initAutoAmountButtons(true);
                    updateToggleBtn();
                } else {
                    alert('错误：自定义运行时长控制函数未找到！');
                }
            };
        };

        // 刷新所有 PageAction 开关按钮的状态
        const refreshPageActionToggles = () => {
            if (!panelElement) return;
            const configKey = 'SC_PageActions_Settings';

            // 获取当前真实的存储数据
            let config = {};
            try {
                config = JSON.parse(localStorage.getItem(configKey)) || {};
            } catch (e) { config = {}; }

            // 找到所有带有特定标识的按钮
            const toggles = panelElement.querySelectorAll('.page-action-toggle');
            toggles.forEach(btn => {
                const key = btn.dataset.key;
                const label = btn.dataset.label;
                if (!key || !label) return;

                // 判定逻辑：读取按钮上存储的默认值，只有明确为 false 时才关闭
                const defaultEnabled = btn.dataset.defaultEnabled !== 'false';
                const isEnabled = config[key] !== undefined ? config[key] !== false : defaultEnabled;

                btn.textContent = `${label}: ${isEnabled ? '🟢 已启用' : '🔴 已禁用'}`;
                btn.style.backgroundColor = isEnabled ? '#4CAF50' : '#f44336';
            });
        };

        // --- 面板拖拽位置存储相关 ---
        const PANEL_POS_KEY = 'SC_PanelPosition';
        const getSavedPos = () => {
            try {
                const raw = localStorage.getItem(PANEL_POS_KEY);
                if (raw) return JSON.parse(raw);
            } catch (e) { /* ignore */ }
            return null;
        };
        const savePos = (left, bottom) => {
            try { localStorage.setItem(PANEL_POS_KEY, JSON.stringify({ left, bottom })); } catch (e) { /* ignore */ }
        };

        // 还原按钮到默认位置（油猴菜单保底操作）
        const resetPanelPosition = () => {
            localStorage.removeItem(PANEL_POS_KEY);
            intendedLeft = 10;
            intendedBottom = 55;
            if (panelElement) {
                const vw = window.innerWidth;
                const vh = window.innerHeight;
                const btnW = panelElement.offsetWidth || 32;
                const btnH = panelElement.offsetHeight || 32;
                const intendedTop = vh - intendedBottom - btnH;
                const left = Math.max(0, Math.min(vw - btnW, intendedLeft));
                const top = Math.max(0, Math.min(vh - btnH, intendedTop));
                panelElement.style.left = left + 'px';
                panelElement.style.bottom = (vh - top - btnH) + 'px';
                panelElement.style.top = 'auto';
            }
        };

        // 面板展开位置自动适配视口（每次打开时调用，先重置再计算）
        const adjustPanelPosition = (contentEl) => {
            // 重置所有位置样式
            contentEl.style.top = ''; contentEl.style.bottom = '';
            contentEl.style.left = ''; contentEl.style.right = '';
            contentEl.style.maxHeight = ''; contentEl.style.maxWidth = '';
            contentEl.style.overflowY = '';
            void contentEl.offsetHeight;

            const triggerEl = panelElement.querySelector('.SimcompaniesRetailCalculation-trigger-btn');
            if (!triggerEl) return;
            const margin = 10;
            const vw = window.innerWidth;
            const vh = window.innerHeight;
            const triggerRect = triggerEl.getBoundingClientRect();
            const triggerH = triggerRect.height;

            // ---- 1. 自适应面板尺寸 ----
            // 内容不能挡按钮：上方空间 = 按钮顶部到视口顶；下方空间 = 视口底到按钮底
            const availTop = triggerRect.top - margin;
            const availBottom = vh - triggerRect.bottom - margin;
            const availLeft = triggerRect.left - margin;
            const availRight = vw - triggerRect.right - margin;

            contentEl.style.maxHeight = Math.max(availTop, availBottom, 100) + 'px';
            contentEl.style.overflowY = 'auto';
            contentEl.style.maxWidth = Math.max(triggerRect.width + Math.max(availLeft, availRight), vw - margin * 2, 260) + 'px';

            // ---- 2. 垂直定位：选择空间更大的一侧，紧贴按钮 ----
            const gap = triggerH; // 内容紧贴按钮边缘
            contentEl.style.top = 'auto';
            contentEl.style.bottom = gap + 'px';
            void contentEl.offsetHeight;
            let rect = contentEl.getBoundingClientRect();
            const neededH = Math.min(rect.height, parseFloat(contentEl.style.maxHeight));

            if (rect.top < margin && availBottom >= neededH) {
                // 上方出界，下方有空间 → 向下展开
                contentEl.style.bottom = 'auto';
                contentEl.style.top = gap + 'px';
            } else if (availTop < neededH && availBottom >= neededH) {
                // 上方空间不够但下方够 → 向下展开
                contentEl.style.bottom = 'auto';
                contentEl.style.top = gap + 'px';
            } else {
                // 默认向上展开
                contentEl.style.top = 'auto';
                contentEl.style.bottom = gap + 'px';
            }

            // ---- 3. 水平定位：哪边空间大就朝哪边展开，紧贴按钮 ----
            const panelRect = panelElement.getBoundingClientRect();

            // 按钮在右半屏 → 面板向左展开（right 对齐）；按钮在左半屏 → 向右展开（left 对齐）
            const btnCenterX = triggerRect.left + triggerRect.width / 2;
            if (btnCenterX > vw / 2) {
                // 按钮偏右 → 面板向左展开，内容右边缘对齐按钮右边缘
                contentEl.style.left = 'auto';
                contentEl.style.right = (panelRect.right - triggerRect.right) + 'px';
            } else {
                // 按钮偏左 → 面板向右展开，内容左边缘对齐按钮左边缘
                contentEl.style.right = 'auto';
                contentEl.style.left = (triggerRect.left - panelRect.left) + 'px';
            }

            // ---- 4. 最终边界检查 ----
            void contentEl.offsetHeight;
            rect = contentEl.getBoundingClientRect();
            if (rect.left < margin) { contentEl.style.left = margin + 'px'; contentEl.style.right = 'auto'; }
            if (rect.right > vw - margin) { contentEl.style.right = (vw - rect.right) + 'px'; contentEl.style.left = 'auto'; }
            if (rect.top < margin) { contentEl.style.bottom = 'auto'; contentEl.style.top = margin + 'px'; }
        };

        // 创建界面元素
        const createPanel = () => {
            const panel = document.createElement('div');
            panel.className = 'SimcompaniesRetailCalculation-mini-panel';

            // 触发器按钮（可拖拽）
            const trigger = document.createElement('button');
            trigger.className = 'SimcompaniesRetailCalculation-trigger-btn';
            trigger.textContent = '≡';

            // --- 拖拽逻辑（长按1秒启动 + 鼠标 + 触摸） ---
            let dragState = null;
            let longPressTimer = null;
            const clearLongPress = () => { if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; } };

            const getClientPos = (e) => {
                if (e.touches) return { x: e.touches[0].clientX, y: e.touches[0].clientY };
                return { x: e.clientX, y: e.clientY };
            };
            const getPanelBounds = () => {
                const w = panel.offsetWidth || 40;
                const h = panel.offsetHeight || 40;
                return { w, h };
            };
            const clampPosition = (left, top) => {
                const { w, h } = getPanelBounds();
                const viewport = window.visualViewport;
                const visibleTop = viewport?.offsetTop || 0;
                const visibleBottom = visibleTop + (viewport?.height || window.innerHeight);
                return {
                    left: Math.max(0, Math.min(window.innerWidth - w, left)),
                    top: Math.max(visibleTop, Math.min(visibleBottom - h, top))
                };
            };
            const saveDragPosition = () => {
                const rect = panel.getBoundingClientRect();
                const viewport = window.visualViewport;
                const visibleBottom = (viewport?.offsetTop || 0) + (viewport?.height || window.innerHeight);
                intendedLeft = Math.round(rect.left);
                intendedBottom = Math.round(visibleBottom - rect.bottom);
                savePos(intendedLeft, intendedBottom);
            };

            // 根据预期位置 + 当前视口边界自动贴边（不保存，保留用户原始位置）
            const applyClampedPosition = () => {
                if (intendedLeft === null || !panel) return;
                const vw = window.innerWidth;
                const vh = window.innerHeight;
                const viewport = window.visualViewport;
                const visibleTop = viewport?.offsetTop || 0;
                const visibleBottom = visibleTop + (viewport?.height || vh);
                const btnW = panel.offsetWidth || 32;
                const btnH = panel.offsetHeight || 32;
                const intendedTop = visibleBottom - intendedBottom - btnH;
                const left = Math.max(0, Math.min(vw - btnW, intendedLeft));
                const top = Math.max(visibleTop, Math.min(visibleBottom - btnH, intendedTop));
                panel.style.left = left + 'px';
                panel.style.bottom = (vh - top - btnH) + 'px';
                panel.style.top = 'auto';
            };

            // 恢复上次拖拽位置（或默认位置），并贴边
            const savedPos = getSavedPos();
            if (savedPos) {
                intendedLeft = savedPos.left;
                intendedBottom = savedPos.bottom;
            } else {
                intendedLeft = 10;
                intendedBottom = 55;
            }
            applyClampedPosition();

            window.addEventListener('resize', applyClampedPosition);
            window.visualViewport?.addEventListener('resize', applyClampedPosition);
            window.visualViewport?.addEventListener('scroll', applyClampedPosition);

            const onDragStart = (e) => {
                // 鼠标：只响应左键
                if (e.button !== undefined && e.button !== 0) return;
                const isTouch = !!e.touches;
                const pos = getClientPos(e);
                const rect = panel.getBoundingClientRect();
                const state = {
                    startX: pos.x, startY: pos.y,
                    origLeft: rect.left, origTop: rect.top,
                    isDragging: false,
                    readyToDrag: !isTouch // 鼠标立即生效，触摸需等长按
                };
                dragState = state;

                if (isTouch) {
                    // 触摸：长按 0.5 秒后进入拖拽模式
                    clearLongPress();
                    longPressTimer = setTimeout(() => {
                        state.readyToDrag = true;
                        longPressTimer = null;
                    }, 500);
                }
                // 不 preventDefault，让 click 事件能正常触发
            };
            const onDragMove = (e) => {
                if (!dragState) return;
                const pos = getClientPos(e);
                const dx = pos.x - dragState.startX;
                const dy = pos.y - dragState.startY;

                // 还没进入就绪状态：移动超过阈值则取消（触摸时为防止长按后误触）
                if (!dragState.readyToDrag) {
                    if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
                        clearLongPress();
                        dragState = null;
                    }
                    return;
                }

                // 已就绪：进入拖拽状态
                dragState.isDragging = true;
                let newLeft = dragState.origLeft + dx;
                let newTop = dragState.origTop + dy;
                const clamped = clampPosition(newLeft, newTop);
                panel.style.left = clamped.left + 'px';
                panel.style.top = clamped.top + 'px';
                panel.style.bottom = 'auto';
                if (e.cancelable) e.preventDefault();
            };
            const onDragEnd = () => {
                clearLongPress();
                if (!dragState) return;
                if (dragState.isDragging) {
                    const rect = panel.getBoundingClientRect();
                    const clamped = clampPosition(rect.left, rect.top);
                    panel.style.left = clamped.left + 'px';
                    panel.style.top = clamped.top + 'px';
                    saveDragPosition();
                    // 如果面板正展开着，拖拽后重新计算内容位置
                    if (content.style.display === 'block') {
                        setTimeout(() => adjustPanelPosition(content), 50);
                    } else {
                        // 面板关闭时拖拽了按钮，下次打开需要重新计算位置
                        needsPositionRecalc = true;
                    }
                    // 标记本次拖拽，防止 click 触发面板切换
                    trigger.dataset.dragged = 'true';
                    setTimeout(() => { trigger.dataset.dragged = 'false'; }, 100);
                }
                dragState = null;
            };

            // 鼠标事件（立即拖拽）
            trigger.addEventListener('mousedown', onDragStart);
            document.addEventListener('mousemove', onDragMove);
            document.addEventListener('mouseup', onDragEnd);

            // 触摸事件（长按1秒后拖拽）
            trigger.addEventListener('touchstart', onDragStart, { passive: true });
            document.addEventListener('touchmove', onDragMove, { passive: false });
            document.addEventListener('touchend', onDragEnd);

            // 防止移动端长按弹出上下文菜单
            trigger.addEventListener('contextmenu', (e) => { e.preventDefault(); });

            // 点击时区分拖拽和点击
            trigger.addEventListener('click', (e) => {
                if (trigger.dataset.dragged === 'true') {
                    e.stopPropagation();
                    return;
                }
                togglePanel(e);
            });

            // 内容面板
            const content = document.createElement('div');
            content.className = 'SimcompaniesRetailCalculation-panel-content';

            // 状态显示行
            const createStatusRow = (type) => {
                const row = document.createElement('div');
                row.className = 'SimcompaniesRetailCalculation-data-row';

                const label = document.createElement('span');
                label.className = 'SimcompaniesRetailCalculation-region-label';
                // 使用映射后的显示名称
                label.textContent = `${typeDisplayNames[type]}：`;

                const status = document.createElement('span');
                status.className = 'SimcompaniesRetailCalculation-region-status';
                statusElements[type] = status;

                row.append(label, status);
                return row;
            };

            // --- 新增：定义切换函数 ---
            const switchMenu = (isSettings) => {
                content.classList.toggle('show-settings', isSettings);
                if (isSettings) {
                    initAutoAmountToggle();
                    refreshPageActionToggles();
                }
            };

            // 备份插件设置面板切换（show-backup）
            const switchBackupMenu = (isBackup) => {
                content.classList.toggle('show-backup', isBackup);
                if (isBackup) generateCloudText(); // 打开时自动生成备份文本
            };

            // 面板位置自动适配视口（定义已移至 PanelUI 顶层作用域）
            const mainMenu = document.createElement('div');
            mainMenu.id = 'main-menu-container';
            const secondaryMenu = document.createElement('div');
            secondaryMenu.id = 'secondary-menu-container';
            const restaurantMenu = document.createElement('div');
            restaurantMenu.id = 'sc-restaurant-stats-menu';

            // 操作按钮
            const createActionButton = (text, type) => {
                const btn = document.createElement('button');
                btn.className = 'SimcompaniesRetailCalculation-action-btn';
                btn.textContent = text;
                btn.dataset.actionType = type;
                return btn;
            };

            const refreshRestaurantStatsEntry = (enabled) => {
                const entry = panelElement?.querySelector('[data-sc-restaurant-stats-entry]');
                if (entry) entry.classList.toggle('sc-page-module-disabled', !enabled);
            };

            // PageAction操作按钮
            const createPageActionToggle = (key, label, defaultEnabled = true) => {
                const btn = document.createElement('button');
                btn.className = 'SimcompaniesRetailCalculation-action-btn page-action-toggle';

                // 必须绑定这些数据，以便刷新函数能识别按钮用途
                btn.dataset.key = key;
                btn.dataset.label = label;
                btn.dataset.defaultEnabled = defaultEnabled ? 'true' : 'false';

                const updateUI = () => {
                    refreshPageActionToggles(); // 触发全局刷新
                };

                btn.onclick = (e) => {
                    e.stopPropagation(); // 防止冒泡触发面板关闭

                    const configKey = 'SC_PageActions_Settings';
                    const stored = localStorage.getItem(configKey) || '{}';
                    let config = {};
                    try { config = JSON.parse(stored); } catch (e) { }

                    // 收益统计首次点击时还没有保存值，按设置页显示的默认状态切换。
                    const newState = key === 'restaurantStats' && config[key] === undefined
                        ? !defaultEnabled : config[key] === false;
                    config[key] = newState;

                    localStorage.setItem(configKey, JSON.stringify(config));
                    updateUI(); // 保存后立即同步 UI
                    // 带详细设置的开关：仅在功能开启时展示子设置内容（点击后同步显隐）
                    const subWrap = btn.closest('.sc-toggle-item');
                    if (subWrap) {
                        const subEl = subWrap.querySelector(':scope > .sc-toggle-sub');
                        if (subEl) subEl.classList.toggle('sc-collapsed', !newState);
                    }
                    if (key === 'autoPricing' && typeof window.refreshAutoPricingButtons === 'function') {
                        window.refreshAutoPricingButtons();
                        if (newState && /\/b\/\d+(?:\/retail\/[^\/?#]+)?\/?(?:[?#].*)?$/.test(location.href) && typeof window.initAutoPricing === 'function') {
                            window.initAutoPricing();
                        }
                    }
                    if (key === 'salesOfficeHelper') {
                        window.SC_Modules?.salesOfficeHelper?.init();
                    }
                    if (key === 'executivePoachingAlert') {
                        window.SC_Modules?.executivePoachingAlert?.init();
                    }
                    if (key === 'outgoingMP') {
                        window.SC_Modules?.outgoingContractMPHandler?.init();
                    }
                    if (key === 'chatInputExpander' && typeof window.scChatInputExpanderApplyStyles === 'function') {
                        window.scChatInputExpanderApplyStyles();
                    }
                    if (typeof window.scChatEmojiPickerRefresh === 'function') {
                        window.scChatEmojiPickerRefresh();
                    }
                    if (typeof window.scChatAccessibilityRefresh === 'function') {
                        window.scChatAccessibilityRefresh();
                    }
                    if (typeof window.scChatBlockRefresh === 'function') {
                        window.scChatBlockRefresh();
                    }
                    if (key === 'chatHistoryScroll') {
                        window.SC_Modules?.chatHistoryScroll?.refresh();
                    }
                    if (key === 'restaurantStats') {
                        if (!newState) closeRestaurantMenu(content);
                        refreshRestaurantStatsEntry(newState);
                        window.SC_Modules?.restaurantStats?.setEnabled?.();
                    }
                };

                // 初始状态下手动更新一次文字，避免显示空白
                const initialConfig = JSON.parse(localStorage.getItem('SC_PageActions_Settings') || '{}');
                const isEnabled = initialConfig[key] !== undefined ? initialConfig[key] !== false : defaultEnabled;
                btn.textContent = `${label}: ${isEnabled ? '🟢 已启用' : '🔴 已禁用'}`;
                btn.style.backgroundColor = isEnabled ? '#4CAF50' : '#f44336';

                return btn;
            };

            // 聊天输入框扩大高度配置（桌面/移动端分开存储，预留后续分别调整）
            const CHAT_INPUT_HEIGHT_KEY = {
                desktop: 'chatInputExpanderHeight',
                mobile: 'chatInputExpanderHeightMobile',
            };
            const CHAT_INPUT_HEIGHT_DEFAULTS = { desktop: 130, mobile: 90 };
            const CHAT_INPUT_HEIGHT_RANGE = { min: 40 };

            const readChatInputHeight = (key, fallback) => {
                try {
                    const config = JSON.parse(localStorage.getItem('SC_PageActions_Settings') || '{}');
                    const value = parseInt(config[key], 10);
                    return isFinite(value) ? value : fallback;
                } catch (e) {
                    return fallback;
                }
            };

            const createChatInputHeightControls = () => {
                const row = document.createElement('div');
                row.className = 'sc-chat-input-height-row';
                row.style.cssText = 'display:grid;grid-template-columns:auto 64px auto;gap:6px;align-items:center;margin-top:6px;font-size:12px;color:var(--sc-panel-fg,#efefef);';

                const makeInput = (label, key, fallback) => {
                    const labelSpan = document.createElement('span');
                    labelSpan.textContent = label;
                    labelSpan.style.cssText = 'white-space:nowrap;line-height:24px;';
                    const input = document.createElement('input');
                    input.type = 'number';
                    input.min = CHAT_INPUT_HEIGHT_RANGE.min;
                    input.step = 10;
                    input.value = readChatInputHeight(key, fallback);
                    input.style.cssText = 'width:100%;height:24px;box-sizing:border-box;padding:2px 4px;border:1px solid #666;border-radius:3px;background:rgba(255,255,255,0.08);color:inherit;font-size:12px;';
                    const unit = document.createElement('span');
                    unit.textContent = 'px';
                    unit.style.cssText = 'line-height:24px;';
                    row.append(labelSpan, input, unit);
                    return input;
                };

                const desktopInput = makeInput('桌面端高度:', CHAT_INPUT_HEIGHT_KEY.desktop, CHAT_INPUT_HEIGHT_DEFAULTS.desktop);
                const mobileInput = makeInput('移动端高度:', CHAT_INPUT_HEIGHT_KEY.mobile, CHAT_INPUT_HEIGHT_DEFAULTS.mobile);

                const clampHeight = (value, fallback) => {
                    const n = parseInt(value, 10);
                    if (!isFinite(n)) return fallback;
                    return Math.max(CHAT_INPUT_HEIGHT_RANGE.min, n);
                };

                // 按钮短暂变换文字作为操作反馈，随后恢复
                const flashButton = (btn, activeText, activeColor, idleText, idleColor) => {
                    if (btn._flashTimer) clearTimeout(btn._flashTimer);
                    btn.textContent = activeText;
                    btn.style.backgroundColor = activeColor;
                    btn._flashTimer = setTimeout(() => {
                        btn.textContent = idleText;
                        btn.style.backgroundColor = idleColor;
                    }, 1500);
                };

                const applyBtn = document.createElement('button');
                applyBtn.className = 'SimcompaniesRetailCalculation-action-btn';
                applyBtn.textContent = '应用';
                applyBtn.style.cssText = 'flex:1;background:#2196F3;color:white;border:none;padding:4px 8px;border-radius:3px;cursor:pointer;font-size:12px;';
                applyBtn.onclick = (e) => {
                    e.stopPropagation();
                    const configKey = 'SC_PageActions_Settings';
                    let config = {};
                    try { config = JSON.parse(localStorage.getItem(configKey)) || {}; } catch (err) { config = {}; }
                    config[CHAT_INPUT_HEIGHT_KEY.desktop] = clampHeight(desktopInput.value, CHAT_INPUT_HEIGHT_DEFAULTS.desktop);
                    config[CHAT_INPUT_HEIGHT_KEY.mobile] = clampHeight(mobileInput.value, CHAT_INPUT_HEIGHT_DEFAULTS.mobile);
                    localStorage.setItem(configKey, JSON.stringify(config));
                    desktopInput.value = config[CHAT_INPUT_HEIGHT_KEY.desktop];
                    mobileInput.value = config[CHAT_INPUT_HEIGHT_KEY.mobile];
                    if (typeof window.scChatInputExpanderApplyStyles === 'function') {
                        window.scChatInputExpanderApplyStyles();
                    }
                    flashButton(applyBtn, '✓ 已应用', '#4CAF50', '应用', '#2196F3');
                };

                const resetBtn = document.createElement('button');
                resetBtn.className = 'SimcompaniesRetailCalculation-action-btn';
                resetBtn.textContent = '重置';
                resetBtn.style.cssText = 'flex:1;background:#607D8B;color:white;border:none;padding:4px 8px;border-radius:3px;cursor:pointer;font-size:12px;';
                resetBtn.onclick = (e) => {
                    e.stopPropagation();
                    const configKey = 'SC_PageActions_Settings';
                    let config = {};
                    try { config = JSON.parse(localStorage.getItem(configKey)) || {}; } catch (err) { config = {}; }
                    delete config[CHAT_INPUT_HEIGHT_KEY.desktop];
                    delete config[CHAT_INPUT_HEIGHT_KEY.mobile];
                    localStorage.setItem(configKey, JSON.stringify(config));
                    desktopInput.value = CHAT_INPUT_HEIGHT_DEFAULTS.desktop;
                    mobileInput.value = CHAT_INPUT_HEIGHT_DEFAULTS.mobile;
                    if (typeof window.scChatInputExpanderApplyStyles === 'function') {
                        window.scChatInputExpanderApplyStyles();
                    }
                    flashButton(resetBtn, '✓ 已重置', '#4CAF50', '重置', '#607D8B');
                };

                const actionRow = document.createElement('div');
                actionRow.style.cssText = 'display:flex;gap:6px;grid-column:1 / -1;margin-top:2px;';
                actionRow.append(applyBtn, resetBtn);
                row.appendChild(actionRow);
                return row;
            };

            const createRetailStoreButtonControls = () => {
                const box = document.createElement('div');
                box.className = 'sc-retail-store-button-controls';
                box.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px 12px;margin-top:6px;font-size:12px;color:var(--sc-panel-fg,#efefef);';
                const options = [
                    ['autoPricingHourlyButton', '最大时利润'],
                    ['autoPricingTotalButton', '最大总利润'],
                    ['autoPricingUnitCostInput', '假设单位成本'],
                ];
                let config = {};
                try { config = JSON.parse(localStorage.getItem('SC_PageActions_Settings') || '{}'); } catch (err) { config = {}; }

                options.forEach(([key, label]) => {
                    const row = document.createElement('label');
                    row.style.cssText = 'display:flex;align-items:center;gap:4px;white-space:nowrap;cursor:pointer;';
                    const checkbox = document.createElement('input');
                    checkbox.type = 'checkbox';
                    checkbox.checked = config[key] !== false;
                    checkbox.dataset.retailStoreButtonKey = key;
                    checkbox.addEventListener('change', () => {
                        let current = {};
                        try { current = JSON.parse(localStorage.getItem('SC_PageActions_Settings') || '{}'); } catch (err) { current = {}; }
                        current[key] = checkbox.checked;
                        localStorage.setItem('SC_PageActions_Settings', JSON.stringify(current));
                        if (typeof window.refreshAutoPricingButtons === 'function') {
                            window.refreshAutoPricingButtons();
                        }
                    });
                    const text = document.createElement('span');
                    text.textContent = label;
                    row.append(checkbox, text);
                    box.appendChild(row);
                });
                return box;
            };
            // ---------- 聊天室全局屏蔽：名单管理入口 + 居中弹层 ----------
            const chatBlockRefreshEntryCount = () => {
                const el = document.getElementById('sc-chatblock-count');
                if (!el) return;
                const names = (typeof window.scChatBlockList === 'function') ? window.scChatBlockList() : [];
                el.textContent = `已屏蔽 ${names.length} 人`;
            };

            const createChatBlockManageControls = () => {
                const box = document.createElement('div');
                box.className = 'sc-chatblock-entry';
                box.style.cssText = 'display:flex;align-items:center;gap:6px;margin-top:6px;';
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'SimcompaniesRetailCalculation-action-btn';
                btn.textContent = '⚙️ 管理屏蔽名单';
                btn.style.cssText = 'flex:1;background:#607D8B;color:white;border:none;padding:4px 8px;border-radius:3px;cursor:pointer;font-size:12px;white-space:nowrap;';
                btn.onclick = (e) => { e.stopPropagation(); showChatBlockModal(); };
                const count = document.createElement('span');
                count.id = 'sc-chatblock-count';
                count.style.cssText = 'font-size:12px;color:var(--sc-panel-fg,#efefef);white-space:nowrap;';
                box.append(btn, count);
                chatBlockRefreshEntryCount();
                return box;
            };

            // 居中弹层（宽度/高度随视口收缩：width:min(420px, 100vw-24px)、max-height:min(600px, 100vh-32px)）
            // 添加屏蔽统一走聊天消息上的「屏蔽」按钮（按玩家唯一 ID）；此处仅管理/删除名单
            const showChatBlockModal = () => {
                if (document.getElementById('sc-chatblock-modal')) return;

                // 深浅色色板（与既有弹层一致）
                const dark = DM();
                const C = {
                    bg: dark ? '#1e1e1e' : '#ffffff',
                    bg2: dark ? '#2c2c2c' : '#f5f5f5',
                    fg: dark ? '#efefef' : '#333333',
                    fg2: dark ? '#cccccc' : '#555555',
                    fg3: dark ? '#aaaaaa' : '#777777',
                    border: dark ? '#555555' : '#cccccc',
                    border2: dark ? '#444444' : '#dddddd'
                };

                const prevBodyOverflow = document.body.style.overflow;
                document.body.style.overflow = 'hidden';

                const overlay = document.createElement('div');
                overlay.id = 'sc-chatblock-modal';
                overlay.style.cssText = 'position:fixed;top:0;left:0;width:100vw;height:100vh;background:rgba(0,0,0,0.55);z-index:99999;display:flex;justify-content:center;align-items:center;';

                const dialog = document.createElement('div');
                dialog.style.cssText = `background:${C.bg};color:${C.fg};width:min(420px, calc(100vw - 24px));max-height:min(600px, calc(100vh - 32px));border:1px solid ${C.border};border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,0.45);display:flex;flex-direction:column;overflow:hidden;font-family:sans-serif;box-sizing:border-box;`;

                // 头部（标题 + 关闭）
                const header = document.createElement('div');
                header.style.cssText = `display:flex;justify-content:space-between;align-items:center;padding:10px 14px;border-bottom:1px solid ${C.border};flex:none;`;
                const title = document.createElement('span');
                title.textContent = '聊天室全局屏蔽名单';
                title.style.cssText = 'font-size:14px;font-weight:bold;';
                const closeBtn = document.createElement('button');
                closeBtn.type = 'button';
                closeBtn.textContent = '✕';
                closeBtn.setAttribute('aria-label', '关闭');
                closeBtn.style.cssText = `background:none;border:none;color:${C.fg2};font-size:18px;cursor:pointer;line-height:1;padding:2px 8px;`;
                header.append(title, closeBtn);

                // 内容体（可滚动）
                const body = document.createElement('div');
                body.style.cssText = 'padding:12px 14px;overflow-y:auto;display:flex;flex-direction:column;gap:8px;';

                const hint = document.createElement('div');
                hint.style.cssText = `font-size:11px;color:${C.fg3};line-height:1.5;`;
                hint.textContent = '点击聊天消息上的「屏蔽」按钮可按玩家唯一 ID 屏蔽该用户；此处管理已屏蔽名单。';

                const listLabel = document.createElement('div');
                listLabel.textContent = '当前屏蔽名单';
                listLabel.style.cssText = `font-size:12px;color:${C.fg2};font-weight:bold;`;

                const list = document.createElement('div');
                list.style.cssText = `max-height:300px;overflow-y:auto;border:1px solid ${C.border2};border-radius:6px;background:${C.bg2};padding:2px 8px;`;

                // 状态行（删除等操作反馈，不使用 toast）
                const status = document.createElement('div');
                status.style.cssText = 'font-size:12px;min-height:16px;line-height:1.4;';
                const setStatus = (msg, ok) => {
                    status.textContent = msg || '';
                    status.style.color = ok ? '#4CAF50' : '#f44336';
                };

                const renderList = () => {
                    const entries = (typeof window.scChatBlockList === 'function') ? window.scChatBlockList() : [];
                    list.innerHTML = '';
                    if (entries.length === 0) {
                        const empty = document.createElement('div');
                        empty.textContent = '暂无屏蔽名单：去聊天室消息上点击「屏蔽」按钮添加。';
                        empty.style.cssText = `font-size:12px;color:${C.fg3};padding:8px 2px;`;
                        list.appendChild(empty);
                        return;
                    }
                    entries.forEach((entry, idx) => {
                        const row = document.createElement('div');
                        row.style.cssText = 'display:flex;align-items:center;gap:8px;padding:5px 2px;';
                        if (idx !== entries.length - 1) row.style.borderBottom = `1px solid ${C.border2}`;
                        const info = document.createElement('div');
                        info.style.cssText = 'flex:1;min-width:0;';
                        const nameEl = document.createElement('div');
                        nameEl.textContent = entry.name || ('#' + entry.id);
                        nameEl.title = entry.name || ('#' + entry.id);
                        nameEl.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;';
                        const metaEl = document.createElement('div');
                        const realmTxt = (entry.realmId != null) ? ` · R${entry.realmId}` : '';
                        metaEl.textContent = `ID ${entry.id}${realmTxt}`;
                        metaEl.style.cssText = `font-size:11px;color:${C.fg3};`;
                        info.append(nameEl, metaEl);
                        const delBtn = document.createElement('button');
                        delBtn.type = 'button';
                        delBtn.textContent = '删除';
                        delBtn.className = 'SimcompaniesRetailCalculation-action-btn';
                        delBtn.style.cssText = 'flex:none;background:#f44336;color:white;border:none;padding:3px 10px;border-radius:3px;cursor:pointer;font-size:12px;white-space:nowrap;';
                        delBtn.onclick = () => {
                            if (typeof window.scChatBlockRemoveById === 'function') window.scChatBlockRemoveById(entry.id);
                            setStatus(`已解除屏蔽：${entry.name || ('#' + entry.id)}`, true);
                            renderList();
                            chatBlockRefreshEntryCount();
                        };
                        row.append(info, delBtn);
                        list.appendChild(row);
                    });
                };

                // 导入当前领域游戏内黑名单（/api/v2/contacts/ 的 ignoringCompanies）
                const importBtn = document.createElement('button');
                importBtn.type = 'button';
                importBtn.className = 'SimcompaniesRetailCalculation-action-btn';
                importBtn.textContent = '导入账号已屏蔽公司';
                importBtn.title = '把游戏内账号已屏蔽的公司合并进插件屏蔽名单（按公司唯一 ID）';
                importBtn.style.cssText = 'align-self:flex-start;background:#607D8B;color:white;border:none;padding:4px 10px;border-radius:3px;cursor:pointer;font-size:12px;';
                importBtn.onclick = async () => {
                    if (importBtn.dataset.busy) return;
                    importBtn.dataset.busy = '1';
                    importBtn.disabled = true;
                    setStatus('正在读取游戏内黑名单...', true);
                    try {
                        const res = (typeof window.scChatBlockImportFromGame === 'function')
                            ? await window.scChatBlockImportFromGame()
                            : { ok: false, error: '导入函数未加载' };
                        if (res && res.ok) {
                            setStatus(`已导入 ${res.added} 人${res.duplicate ? `（${res.duplicate} 个已在名单中）` : ''}`, true);
                            renderList();
                            chatBlockRefreshEntryCount();
                            if (typeof window.scChatBlockRefresh === 'function') window.scChatBlockRefresh();
                        } else {
                            setStatus((res && res.error) ? `导入失败：${res.error}` : '导入失败', false);
                        }
                    } catch (err) {
                        setStatus('导入失败：' + ((err && err.message) ? err.message : err), false);
                    } finally {
                        delete importBtn.dataset.busy;
                        importBtn.disabled = false;
                    }
                };

                body.append(hint, listLabel, list, status, importBtn);
                dialog.append(header, body);
                overlay.appendChild(dialog);
                document.body.appendChild(overlay);

                const onKeyDown = (ev) => { if (ev.key === 'Escape') closeModal(); };
                const closeModal = () => {
                    document.body.style.overflow = prevBodyOverflow;
                    document.removeEventListener('keydown', onKeyDown);
                    overlay.remove();
                    chatBlockRefreshEntryCount();
                };

                closeBtn.onclick = closeModal;
                overlay.addEventListener('click', (ev) => { if (ev.target === overlay) closeModal(); });
                document.addEventListener('keydown', onKeyDown);

                renderList();
                chatBlockRefreshEntryCount();
            };
            mainMenu.append(
                createStatusRow('r1'),
                createStatusRow('r2'),
                createStatusRow('challenge'),
                createStatusRow('constants')
            );

            const btnGroup = document.createElement('div');
            btnGroup.className = 'SimcompaniesRetailCalculation-btn-group';
            btnGroup.append(
                createActionButton('更新领域数据', 'region'),
                createActionButton('更新基本数据', 'constants'),
                (() => {
                    const btn = document.createElement('button');
                    btn.className = 'SimcompaniesRetailCalculation-action-btn';
                    btn.textContent = '当前领域天气和饱和度表';
                    btn.onclick = showSaturationTable;
                    return btn;
                })(),
                (() => {
                    const btn = createActionButton('反推收购价', 'reversePurchasePrice');
                    btn.onclick = (e) => {
                        e.stopPropagation();
                        const module = window.SC_Modules?.reversePurchasePrice;
                        if (typeof module?.openTemporaryPage !== 'function') {
                            btn.textContent = '反推收购价（未加载）';
                            return;
                        }
                        module.openTemporaryPage();
                    };
                    return btn;
                })(),
                (() => {
                    const btn = createActionButton('餐馆收益统计', 'restaurantStats');
                    btn.dataset.scRestaurantStatsEntry = '';
                    const enabled = typeof window.isPageModuleEnabled === 'function' &&
                        window.isPageModuleEnabled('restaurantStats', false);
                    btn.classList.toggle('sc-page-module-disabled', !enabled);
                    btn.onclick = (e) => {
                        e.stopPropagation();
                        if (typeof window.isPageModuleEnabled === 'function' &&
                            !window.isPageModuleEnabled('restaurantStats', false)) return;
                        const stats = window.SC_Modules?.restaurantStats;
                        if (!stats) return;
                        content.classList.add('show-restaurant-stats');
                        stats.init(restaurantMenu, () => {
                            closeRestaurantMenu(content);
                            adjustPanelPosition(content);
                            btn.focus();
                        });
                        adjustPanelPosition(content);
                    };
                    return btn;
                })(),
                // createActionButton('MP-?%', 'mpShow'), // 2026-08 暂时隐藏：改为"备份插件设置"
                (() => {
                    const btn = document.createElement('button');
                    btn.className = 'SimcompaniesRetailCalculation-action-btn';
                    btn.textContent = '备份插件设置';
                    btn.onclick = () => switchBackupMenu(true);
                    return btn;
                })(),
                createActionButton('计算当前冰淇淋剩余量', 'calculateDecay'),
                (() => {
                    const btn = document.createElement('button');
                    btn.className = 'SimcompaniesRetailCalculation-action-btn';
                    btn.textContent = '⚙️ 功能开关设置';
                    btn.style.backgroundColor = '#607D8B';
                    btn.onclick = () => switchMenu(true);
                    return btn;
                })(),
                (() => {
                    const btn = document.createElement('button');
                    btn.className = 'SimcompaniesRetailCalculation-action-btn';

                    const win = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

                    // 初始状态（默认未安装）
                    btn.textContent = 'SC图片替换管理 (检测中...)';
                    btn.style.backgroundColor = '#546E7A';

                    let retry = 0;
                    const maxRetry = 20; // 最多等 20 次（约10秒）

                    const timer = setInterval(() => {
                        if (typeof win.SCobg_TogglePanel === 'function') {
                            clearInterval(timer);

                            btn.textContent = 'SC图片替换管理';
                            btn.style.backgroundColor = '#9C27B0';
                            btn.onclick = () => win.SCobg_TogglePanel();
                        } else if (retry++ > maxRetry) {
                            clearInterval(timer);

                            btn.textContent = 'SC图片替换管理 (未安装)';
                            btn.onclick = () => {
                                if (confirm('检测到未安装图片替换脚本，是否前往安装？')) {
                                    window.open('https://sc.22-7.top/scripts/oldBuildingsGraphic.user.js', '_blank');
                                }
                            };
                        }
                    }, 500);

                    return btn;
                })()
            );
            content.appendChild(btnGroup);

            // --- 新增：填充二级菜单内容 ---
            const secBtnGroup = document.createElement('div');
            secBtnGroup.className = 'SimcompaniesRetailCalculation-btn-group';

            const backBtn = document.createElement('button');
            backBtn.className = 'SimcompaniesRetailCalculation-action-btn';
            backBtn.textContent = '⬅ 返回';
            backBtn.style.backgroundColor = '#E91E63';
            backBtn.onclick = () => switchMenu(false);

            secBtnGroup.append(backBtn);
            // 分页渲染：所有开关项
            const toggleItems = [
                {
                    type: 'factory', fn: () => {
                        const b = document.createElement('button');
                        b.className = 'SimcompaniesRetailCalculation-action-btn';
                        b.id = 'auto-amount-toggle-btn';
                        const refreshState = () => {
                            try {
                                const enabled = typeof window.isAutoAmountEnabled === 'function' && window.isAutoAmountEnabled();
                                b.textContent = enabled ? '自定义运行时长: 🟢 已启用' : '自定义运行时长: 🔴 已禁用';
                                b.style.backgroundColor = enabled ? '#4CAF50' : '#f44336';
                            } catch (e) { b.textContent = '自定义运行时长: (加载中...)'; b.style.backgroundColor = '#607D8B'; }
                        };
                        refreshState();
                        b.onclick = (ev) => {
                            ev.stopPropagation();
                            if (typeof window.isAutoAmountEnabled !== 'function') return;
                            window.saveAutoAmountEnabled(!window.isAutoAmountEnabled());
                            window.initAutoAmountButtons(true);
                            refreshState();
                        };
                        return b;
                    }
                },
                { type: 'toggle', key: 'autoPricing', label: '零售商店内按钮', subContent: createRetailStoreButtonControls },
                { type: 'toggle', key: 'marketProfit', label: '交易所计算时利润' },
                { type: 'toggle', key: 'marketMessageIcon', label: '交易所私信图标', defaultEnabled: false },
                { type: 'toggle', key: 'contractProfit', label: '合同计算时利润' },
                { type: 'toggle', key: 'executiveHistory', label: '显示高管培训记录' },
                { type: 'toggle', key: 'formerExecEnhance', label: '前任高管更多信息' },
                { type: 'toggle', key: 'outgoingMP', label: '出库合同MP-?%' },
                { type: 'toggle', key: 'autoSelectBestMarketRow', label: '交易所自动选中高亮订单(测试中)', defaultEnabled: false },
                { type: 'toggle', key: 'warehouseProfit', label: '仓库时利润计算' },
                { type: 'toggle', key: 'chatAccessibility', label: '聊天室色弱辅助', defaultEnabled: false },
                { type: 'toggle', key: 'chatBlock', label: '聊天室全局屏蔽', defaultEnabled: false, subContent: createChatBlockManageControls },
                { type: 'toggle', key: 'landscapeHighlight', label: '地图空闲建筑高亮' },
                { type: 'toggle', key: 'executivePoachingAlert', label: '地图高管被挖提醒' },
                { type: 'toggle', key: 'restaurantStats', label: '餐馆收益统计', defaultEnabled: false },
                { type: 'toggle', key: 'restaurantStock', label: '餐馆备货提醒' },
                { type: 'toggle', key: 'buildingUpgradeMaterialCopy', label: '复制升级所需建材' },
                { type: 'toggle', key: 'salesOfficeHelper', label: '销售办公室优化（测试中）' },
                { type: 'toggle', key: 'paQuestAnswers', label: 'PA任务答案', defaultEnabled: true },
                { type: 'toggle', key: 'snipboardPreview', label: 'Snipboard图片预览', defaultEnabled: true },
                { type: 'toggle', key: 'chatInputExpander', label: '聊天输入框固定高度（测试）', defaultEnabled: true, subContent: createChatInputHeightControls },
                { type: 'toggle', key: 'chatEmojiPicker', label: '聊天表情选择器', defaultEnabled: true },
                { type: 'toggle', key: 'chatHistoryScroll', label: '上滚加载聊天历史' },
            ];
            const ITEMS_PER_PAGE = 5;
            let currentPage = 0;
            const totalPages = Math.ceil(toggleItems.length / ITEMS_PER_PAGE);
            function renderPage(page) {
                secBtnGroup.querySelectorAll('.sc-toggle-item, .sc-page-controls').forEach(el => el.remove());
                const startIdx = page * ITEMS_PER_PAGE;
                const endIdx = Math.min(startIdx + ITEMS_PER_PAGE, toggleItems.length);
                for (let i = startIdx; i < endIdx; i++) {
                    const item = toggleItems[i];
                    let el;
                    if (item.type === 'factory') { el = item.fn(); }
                    else { el = createPageActionToggle(item.key, item.label, item.defaultEnabled !== false); }
                    if (item.subContent) {
                        const wrap = document.createElement('div');
                        wrap.className = 'sc-toggle-item';
                        wrap.style.cssText = 'display:flex;flex-direction:column;';
                        const sub = document.createElement('div');
                        sub.className = 'sc-toggle-sub';
                        sub.appendChild(item.subContent());
                        wrap.append(el, sub);
                        // 带详细设置的开关：仅在功能开启时展示子设置内容
                        let subConfig = {};
                        try { subConfig = JSON.parse(localStorage.getItem('SC_PageActions_Settings') || '{}'); } catch (err) { subConfig = {}; }
                        const defaultEnabled = item.defaultEnabled !== false;
                        const isEnabled = subConfig[item.key] !== undefined ? subConfig[item.key] !== false : defaultEnabled;
                        sub.classList.toggle('sc-collapsed', !isEnabled);
                        el = wrap;
                    } else {
                        el.classList.add('sc-toggle-item');
                    }
                    secBtnGroup.appendChild(el);
                }
                const controls = document.createElement('div');
                controls.className = 'sc-page-controls';
                controls.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:6px;margin-top:6px;';
                const prevBtn = document.createElement('button');
                prevBtn.className = 'SimcompaniesRetailCalculation-action-btn';
                prevBtn.textContent = '◀ 上一页';
                prevBtn.style.cssText = `background:${page === 0 ? '#607D8B' : '#2196F3'};color:white;border:none;padding:4px 8px;border-radius:3px;cursor:${page === 0 ? 'not-allowed' : 'pointer'};font-size:11px;flex:1;`;
                prevBtn.disabled = page === 0;
                prevBtn.onclick = (e) => { e.stopPropagation(); if (page > 0) { currentPage = page - 1; renderPage(currentPage); } };
                const pageInfo = document.createElement('span');
                pageInfo.textContent = `${page + 1} / ${totalPages}`;
                pageInfo.style.cssText = 'font-size:12px;color:var(--sc-panel-fg,#efefef);white-space:nowrap;';
                const nextBtn = document.createElement('button');
                nextBtn.className = 'SimcompaniesRetailCalculation-action-btn';
                nextBtn.textContent = '下一页 ▶';
                nextBtn.style.cssText = `background:${page >= totalPages - 1 ? '#607D8B' : '#2196F3'};color:white;border:none;padding:4px 8px;border-radius:3px;cursor:${page >= totalPages - 1 ? 'not-allowed' : 'pointer'};font-size:11px;flex:1;`;
                nextBtn.disabled = page >= totalPages - 1;
                nextBtn.onclick = (e) => { e.stopPropagation(); if (page < totalPages - 1) { currentPage = page + 1; renderPage(currentPage); } };
                controls.appendChild(prevBtn);
                controls.appendChild(pageInfo);
                controls.appendChild(nextBtn);
                secBtnGroup.appendChild(controls);
            }
            secondaryMenu.appendChild(secBtnGroup);
            renderPage(0);

            // 插件信息区块（初始用默认暗色，首次打开面板时refreshPanelTheme更新为正确主题色）
            const info = document.createElement('div');
            info.className = 'sc-panel-info';
            info.style.cssText = `margin-top:10px;padding:8px;font-size:12px;line-height:1.5;color:#ccc;border-top:1px solid #555;`;

            const version = GM_info?.script?.version || '未知版本';
            // 云端备注备份中继：作者公司在各领域的对应主页与公司 id
            const CLOUD_RELAY = {
                0: { id: '3417230', url: 'https://www.simcompanies.com/zh-cn/company/0/Rabbit-House/', name: 'Rabbit-House' },
                1: { id: '3419562', url: 'https://www.simcompanies.com/zh-cn/company/1/Hettich/', name: 'Hettich' }
            };
            const cloudRelayInfo = CLOUD_RELAY[getRealmIdFromLink()] || null;

            info.innerHTML = `
                作者：<a href="https://www.simcompanies.com/zh-cn/company/0/Rabbit-House/" target="_blank" class="sc-info-link">Rabbit House</a> <span id="sc-feedback-export" style="cursor:pointer;">反馈请说明问题</span><br>
                反馈群：798670333 <br>
                源码：<a href="https://github.com/gangbaRuby/SimCompanies-Scripts" target="_blank" class="sc-info-link">GitHub</a> ⭐🙇<br>
                版本：<span id="script-version">${version}</span>
            `;

            // 在“反馈请说明问题”上连续点击 3 次触发排错数据导出
            let feedbackClickCount = 0;
            let feedbackClickTimer = null;
            const feedbackExportEl = info.querySelector('#sc-feedback-export');
            if (feedbackExportEl) {
                feedbackExportEl.addEventListener('click', (e) => {
                    e.stopPropagation();
                    feedbackClickCount += 1;
                    clearTimeout(feedbackClickTimer);
                    feedbackClickTimer = setTimeout(() => { feedbackClickCount = 0; }, 1200);
                    if (feedbackClickCount < 3) return;
                    feedbackClickCount = 0;
                    if (!confirm('是否要导出当前领域数据？')) return;
                    try {
                        downloadExportData();
                        showToast('排错数据已导出', 'success');
                    } catch (err) {
                        console.error('导出排错数据失败', err);
                        showToast('导出失败，请查看控制台', 'error');
                    }
                });
            }

            // 备份插件设置面板：本地备份 + 云端备注备份
            const backupMenu = document.createElement('div');
            backupMenu.id = 'backup-menu-container';
            // 注意：不要设内联 display，否则会覆盖 CSS 的 display:none 默认隐藏
            const backupStatusEl = document.createElement('div');
            backupStatusEl.id = 'sc-backup-status';
            backupStatusEl.style.cssText = 'font-size:11px;opacity:.85;min-height:14px;white-space:pre-wrap;';
            backupMenu.innerHTML = `
                <button id="sc-backup-back" class="SimcompaniesRetailCalculation-action-btn" style="background:#E91E63;">⬅ 返回</button>
                <div style="font-weight:bold;border-bottom:1px solid rgba(128,128,128,.3);padding-bottom:2px;">本地备份</div>
                <div style="font-size:11px;opacity:.8;">把插件设置保存成文件，需要时导入恢复。</div>
                <div style="display:flex;gap:6px;">
                    <button id="sc-export-settings" class="SimcompaniesRetailCalculation-action-btn" style="background:#2196F3;">导出设置</button>
                    <button id="sc-import-settings" class="SimcompaniesRetailCalculation-action-btn" style="background:#4CAF50;">导入设置</button>
                    <input id="sc-import-settings-file" type="file" accept="application/json,.json" style="display:none;">
                </div>
                <div style="font-weight:bold;border-bottom:1px solid rgba(128,128,128,.3);padding-bottom:2px;">云端备注备份</div>
                <div style="font-size:11px;opacity:.8;">复制文本 - 去写入 - 在备注中粘贴保存</div>
                <div style="display:flex;gap:6px;">
                    <button id="sc-cloud-export" class="SimcompaniesRetailCalculation-action-btn" style="background:#9C27B0;">去写入</button>
                    <button id="sc-cloud-import" class="SimcompaniesRetailCalculation-action-btn" style="background:#FF9800;">从备注导入</button>
                </div>
                <div style="display:flex;gap:6px;align-items:center;">
                    <input id="sc-cloud-text" type="text" readonly style="flex:1;font-size:11px;padding:2px 4px;background:transparent;border:1px solid rgba(128,128,128,.35);border-radius:3px;white-space:nowrap;overflow-x:auto;" placeholder="（点「去写入」后这里显示备份文本）">
                    <button id="sc-cloud-copy" class="SimcompaniesRetailCalculation-action-btn" style="background:#607D8B;">复制</button>
                </div>
            `;
            backupMenu.appendChild(backupStatusEl);
            backupMenu.querySelector('#sc-backup-back').onclick = () => switchBackupMenu(false);

            const setBackupStatus = (msg, isError) => {
                backupStatusEl.textContent = msg;
                backupStatusEl.style.color = isError ? '#f44' : 'var(--sc-panel-label,#BDBDBD)';
            };

            // 本地备份：导出/导入
            const exportSettingsEl = backupMenu.querySelector('#sc-export-settings');
            if (exportSettingsEl) {
                exportSettingsEl.addEventListener('click', (e) => {
                    e.stopPropagation();
                    try {
                        downloadSettingsData();
                        showToast('设置已导出', 'success');
                    } catch (err) {
                        console.error('导出设置失败', err);
                        setBackupStatus('导出失败，请查看控制台', true);
                    }
                });
            }
            const importSettingsEl = backupMenu.querySelector('#sc-import-settings');
            const importFileEl = backupMenu.querySelector('#sc-import-settings-file');
            if (importSettingsEl && importFileEl) {
                importSettingsEl.addEventListener('click', (e) => {
                    e.stopPropagation();
                    importFileEl.click();
                });
                importFileEl.addEventListener('change', () => {
                    const file = importFileEl.files && importFileEl.files[0];
                    importFileEl.value = '';
                    if (!file) return;
                    parseSettingsFile(file, (err, data) => {
                        if (err) {
                            console.error('导入设置失败', err);
                            setBackupStatus('导入失败：文件格式不正确', true);
                            return;
                        }
                        if (!confirm('导入将覆盖现有插件设置（两个领域），是否继续？')) return;
                        try {
                            const count = applySettingsData(data);
                            showToast(`设置已导入（${count} 项），部分设置刷新页面后生效`, 'success');
                        } catch (e2) {
                            console.error('导入设置失败', e2);
                            setBackupStatus('导入失败，请查看控制台', true);
                        }
                    });
                });
            }

            // 去写入：仅跳转到作者公司主页（复制由下方"复制"按钮完成）
            const cloudExportEl = backupMenu.querySelector('#sc-cloud-export');
            const cloudImportEl = backupMenu.querySelector('#sc-cloud-import');
            const cloudTextEl = backupMenu.querySelector('#sc-cloud-text');
            const cloudCopyEl = backupMenu.querySelector('#sc-cloud-copy');
            if (cloudExportEl) {
                cloudExportEl.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const relay = CLOUD_RELAY[getRealmIdFromLink()] || null;
                    if (!relay) {
                        setBackupStatus('无法识别当前领域，请刷新游戏页面后重试', true);
                        return;
                    }
                    location.href = relay.url;
                });
            }
            // 打开备份面板时自动生成备份文本（高压缩，必要时自动降级）
            function generateCloudText() {
                if (!cloudTextEl) return;
                let text;
                try {
                    text = encodeSettingsNoteHigh().text;
                } catch (err) {
                    console.error('生成云端备份文本失败', err);
                    setBackupStatus('生成备份文本失败，请查看控制台', true);
                    return;
                }
                const limit = 1900;
                if (text.length > limit) {
                    setBackupStatus(`备份超长（${text.length} 字符 > ${limit}），请精简配置后重试`, true);
                }
                cloudTextEl.value = text;
            }
            // 复制：复制已生成的备份文本（错误显示在状态行）
            if (cloudCopyEl && cloudTextEl) {
                cloudCopyEl.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const v = cloudTextEl.value;
                    if (!v) {
                        setBackupStatus('备份文本未生成，请重试', true);
                        return;
                    }
                    const copied = () => setBackupStatus('已复制，请在作者公司主页备注框粘贴保存');
                    const fail = () => setBackupStatus('自动复制失败，请手动选中下方文本复制', true);
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        navigator.clipboard.writeText(v).then(copied).catch(fail);
                    } else {
                        try {
                            cloudTextEl.select();
                            if (document.execCommand('copy')) copied();
                            else fail();
                        } catch (e2) { fail(); }
                    }
                });
            }
            if (cloudImportEl) {
                cloudImportEl.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    const relay = CLOUD_RELAY[getRealmIdFromLink()] || null;
                    if (!relay) {
                        setBackupStatus('无法识别当前领域，请刷新游戏页面后重试', true);
                        return;
                    }
                    const relayId = relay.id;
                    try {
                        const network = window.__SC_Network;
                        let data;
                        if (network && typeof network.requestJson === 'function') {
                            data = await network.requestJson(`/api/v2/companies/me/note/${relayId}/`);
                        } else {
                            const url = `/api/v2/companies/me/note/${relayId}/`;
                            const res = await fetch(url, Network.getRequestOptions(url));
                            if (!res.ok) throw new Error(`HTTP ${res.status}`);
                            data = await res.json();
                        }
                        const note = data && typeof data.note === 'string' ? data.note : '';
                        if (!note) {
                            setBackupStatus('备注为空：请先在当前领域作者公司主页的备注框粘贴保存备份文本', true);
                            return;
                        }
                        const parsed = decodeSettingsNote(note);
                        if (!confirm('导入将覆盖现有插件设置（两个领域），是否继续？')) return;
                        const count = applySettingsData(parsed);
                        setBackupStatus(`设置已从备注导入（${count} 项）`);
                    } catch (err) {
                        console.error('从备注导入失败', err);
                        const msg = err && err.message ? err.message : '备注不存在或内容无效';
                        setBackupStatus(`导入失败：${msg}`, true);
                    }
                });
            }

            // 轮询检测 hasNewVersion
            let checkTimer = setInterval(() => {
                console.log(hasNewVersion)
                if (hasNewVersion === true) {
                    // 更新DOM
                    const verNode = document.getElementById("script-version");
                    if (verNode) {
                        verNode.innerHTML = `${version} <a href="https://sc.22-7.top/scripts/autoMaxPPHPL.user.js" span style="color:#ff6;">（发现新版本：${latestVersion}）</span>`;
                    }
                    clearInterval(checkTimer); // 停止轮询
                } else if (hasNewVersion === false) {
                    // 未发现新版本 → 停止轮询
                    clearInterval(checkTimer);
                }
                // 如果是 undefined，则继续轮询
            }, 500);

            mainMenu.appendChild(btnGroup);
            content.append(mainMenu, secondaryMenu, backupMenu, restaurantMenu, info);
            panel.append(trigger, content);
            return panel;
        };

        // 切换面板可见性
        let panelThemeInited = false;
        const refreshPanelTheme = () => {
            const d = DM();
            const root = document.documentElement;
            root.style.setProperty('--sc-panel-bg', d ? 'rgba(40,40,40,0.95)' : 'rgba(255,255,255,0.98)');
            root.style.setProperty('--sc-panel-fg', d ? '#efefef' : '#333');
            root.style.setProperty('--sc-panel-label', d ? '#BDBDBD' : '#666');
            // 更新信息区和链接色（首次打开面板时DM()才准确）
            const linkColor = d ? '#6cf' : '#2196F3';
            document.querySelectorAll('.sc-info-link').forEach(a => { a.style.color = linkColor; });
            const infoDiv = panelElement?.querySelector('.SimcompaniesRetailCalculation-panel-content > div:last-child');
            if (infoDiv) {
                infoDiv.style.cssText = `margin-top:10px;padding:8px;font-size:12px;line-height:1.5;color:${d ? '#ccc' : '#666'};border-top:1px solid ${d ? '#555' : '#ddd'};`;
            }
            panelThemeInited = true;
        };

        const closeRestaurantMenu = (content) => {
            if (!content.classList.contains('show-restaurant-stats')) return;
            window.SC_Modules?.restaurantStats?.destroy();
            content.classList.remove('show-restaurant-stats');
            needsPositionRecalc = true;
        };

        const togglePanel = (e) => {
            e.stopPropagation();
            const content = panelElement.querySelector('.SimcompaniesRetailCalculation-panel-content');
            const isCurrentlyVisible = content.style.display === 'block';

            if (isCurrentlyVisible) {
                closeRestaurantMenu(content);
                content.style.display = 'none';
                return;
            }

            // 先显示但隐藏，计算好位置后再可见，避免闪现
            content.style.display = 'block';
            content.style.visibility = 'hidden';

            if (!panelThemeInited) refreshPanelTheme();
            content.classList.remove('show-settings');
            refreshStatus();
            initAutoAmountToggle();
            refreshPageActionToggles();

            // 自动调整展开方向（仅页面刷新后首次/拖拽后首次）
            if (needsPositionRecalc) {
                adjustPanelPosition(content);
                needsPositionRecalc = false;
            }

            // 位置计算完毕，显示面板
            content.style.visibility = 'visible';
        };

        // 刷新状态显示
        const refreshStatus = () => {
            ['r1', 'r2', 'challenge', 'constants'].forEach(type => {
                const { text, className } = Storage.getFormattedStatus(type);
                statusElements[type].textContent = text;
                statusElements[type].className = `SimcompaniesRetailCalculation-region-status ${className}`;
            });
        };

        const MpPanel = (() => {
            let inputPercent = (() => {
                const val = localStorage.getItem('mp_inputPercent');
                return val === null ? 2.5 : parseFloat(val);
            })();

            // 监听url变化，自动更新面板内容和标题
            function addUrlChangeListener(callback) {
                let lastUrl = location.href;
                new MutationObserver(() => {
                    const url = location.href;
                    if (url !== lastUrl) {
                        lastUrl = url;
                        callback(url);
                    }
                }).observe(document, { subtree: true, childList: true });
            }

            // 获取当前资源ID（路径中提取）
            function getCurrentResourceId() {
                const url = location.pathname;
                const match = url.match(/\/market\/resource\/(\d+)(\/|$)/);
                return match ? match[1] : null;
            }

            // 监听调用
            addUrlChangeListener(() => {
                updateContent('请点击计算');
                const titleEl = document.querySelector('#mp-floating-box div:first-child div');
                if (titleEl) {
                    titleEl.textContent = `MP-?% - 点合同时利润降序，点卖家跳转私信`;
                }
            });

            function renderResultTable(results) {
                if (!Array.isArray(results) || results.length === 0) {
                    return '<p>无数据</p>';
                }
                const headers = ['卖家', '市场价', '品质', '数量', '合同价', '合同时利润'];
                let html = '<table border="1" cellpadding="4" cellspacing="0" style="border-collapse:collapse; width: 100%;">';
                // 普通表头，不带sticky样式
                html += '<thead><tr>' + headers.map((h, i) => `<th class="th-${i}">${h}</th>`).join('') + '</tr></thead>';
                html += '<tbody>';
                for (const row of results) {
                    html += '<tr>' +
                        `<td style="max-width:120px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
                    <a href="https://www.simcompanies.com/zh-cn/messages/${encodeURIComponent(row.seller)}" target="_blank"
                       style="color: inherit; text-decoration: none; display: inline-block; width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
                       ${row.seller}
                    </a>
                 </td>` +
                        `<td>${row.marketPrice}</td>` +
                        `<td>${row.quality}</td>` +
                        `<td>${row.saleAmout}</td>` +
                        `<td>${row.contractPrice.toFixed(2)}</td>` +
                        `<td>${row.contractMaxProfit}</td>` +
                        '</tr>';
                }
                html += '</tbody></table>';
                return html;
            }

            // 插入表格后调用此函数绑定样式和排序事件
            function enableTableFeatures() {
                const table = document.querySelector('#mp-table-container table');
                if (!table) return;

                const profitTh = table.querySelector('thead th.th-5');
                if (!profitTh) return;

                let ascending = false; // 默认降序
                profitTh.style.cursor = 'pointer';

                profitTh.onclick = () => {
                    const tbody = table.querySelector('tbody');
                    const rows = Array.from(tbody.querySelectorAll('tr'));

                    rows.sort((a, b) => {
                        const aVal = parseFloat(a.cells[5].textContent) || 0;
                        const bVal = parseFloat(b.cells[5].textContent) || 0;
                        return ascending ? aVal - bVal : bVal - aVal;
                    });

                    rows.forEach(row => tbody.appendChild(row));
                    ascending = !ascending;
                };
            }

            // 面板显示和初始化
            function showPanel() {
                let box = document.getElementById('mp-floating-box');
                if (box) {
                    box.style.display = box.style.display === 'none' ? 'block' : 'none';
                    updateContent('点击“计算”开始计算');
                    return;
                }

                const dMp = DM();
                box = document.createElement('div');
                box.id = 'mp-floating-box';
                box.style.cssText = `
                position: fixed;
                left: min(25px, 5vw);
                top: 50px;
                width: min(450px, 90vw);
                max-height: 70vh;
                background: ${dMp ? '#222' : '#fff'};
                color: ${dMp ? '#eee' : '#333'};
                padding: 12px;
                border-radius: 6px;
                box-shadow: 0 0 15px rgba(0,0,0,0.3);
                z-index: 9998;
                overflow: hidden;
                font-family: "Segoe UI", Tahoma, Geneva, Verdana, sans-serif;
                font-size: 14px;
                white-space: normal;
                word-break: break-word;
                user-select: none;
                display: flex;
                flex-direction: column;
                border: 1px solid ${dMp ? '#444' : '#ddd'};
              `;
                // header
                const header = document.createElement('div');
                header.style.cssText = `
                cursor: move;
                padding: 6px 10px;
                background: ${dMp ? '#111' : '#f0f0f0'};
                border-radius: 6px 6px 0 0;
                font-weight: bold;
                user-select: none;
                display: flex;
                align-items: center;
                justify-content: space-between;
                color: ${dMp ? '#eee' : '#333'};
              `;
                const title = document.createElement('div');
                title.textContent = `MP-?% - 点合同时利润降序，点公司跳转私信`;
                header.appendChild(title);

                const closeBtn = document.createElement('span');
                closeBtn.textContent = '✖';
                closeBtn.title = '关闭';
                closeBtn.style.cssText = `
                cursor: pointer;
                font-weight: bold;
                color: ${dMp ? '#aaa' : '#888'};
                user-select: none;
                margin-left: 10px;
              `;
                closeBtn.onmouseenter = () => (closeBtn.style.color = dMp ? '#fff' : '#333');
                closeBtn.onmouseleave = () => (closeBtn.style.color = dMp ? '#aaa' : '#888');
                closeBtn.onclick = () => (box.style.display = 'none');
                header.appendChild(closeBtn);
                box.appendChild(header);

                // 输入区
                const inputWrapper = document.createElement('div');
                inputWrapper.style.cssText = `display: flex; align-items: center; gap: 8px; margin: 10px 0; color: ${dMp ? '#eee' : '#333'}; font-weight: bold;`;

                inputWrapper.innerHTML = `
                <span style="flex: 0 0 auto;">MP-</span>
                <input id="mp-percent-input" type="number" min="0" step="0.1" value="${inputPercent}" style="background: ${dMp ? '#2c3e50' : '#e8f0fe'}; color: ${dMp ? '#fff' : '#333'}; width: 40px; border: 1px solid ${dMp ? '#555' : '#bbb'};">
                <span style="flex: 0 0 auto;">% 输入负数为直接减去</span>
                <button id="mp-calc-btn" style="background: #2196F3; color: white; flex: 0 0 auto; margin-left: 12px; cursor: pointer;">计算</button>
              `;
                box.appendChild(inputWrapper);

                // 提示区
                const content = document.createElement('div');
                content.id = 'mp-floating-content';
                content.style.cssText = `
                  flex-shrink: 0;
                  height: 28px;
                  line-height: 28px;
                  overflow: hidden;
                  margin-top: 8px;
                  color: ${dMp ? '#eee' : '#333'};
                  white-space: nowrap;
                  text-overflow: ellipsis;
                `;
                box.appendChild(content);

                // 表格容器
                const tableContainer = document.createElement('div');
                tableContainer.id = 'mp-table-container';
                tableContainer.style.cssText = `
                  flex-grow: 1;
                  margin-top: 8px;
                  max-height: 320px;  /* 你可以调节这个高度 */
                  overflow-y: auto;
                `;
                box.appendChild(tableContainer);

                document.body.appendChild(box);

                // 表格样式：固定第一列，其他列自适应
                const style = document.createElement('style');
                style.textContent = `
                    #mp-table-container table {
                        width: 100%;
                        table-layout: fixed;
                        word-break: break-word;
                    }
                    #mp-table-container table th:first-child,
                    #mp-table-container table td:first-child {
                        width: auto;
                        min-width: 50px;
                        text-align: center;
                    }
                    #mp-floating-box div {
                        flex-wrap: wrap;   /* 小屏幕自动换行 */
                    }
                    #mp-floating-box input,
                    #mp-floating-box button,
                    #mp-floating-box span {
                        flex-shrink: 1;    /* 缩小避免撑出 */
                    }
                `;
                document.head.appendChild(style);

                // 计算按钮事件
                const calcBtn = document.getElementById('mp-calc-btn');
                const percentInput = document.getElementById('mp-percent-input');

                calcBtn.addEventListener('click', async () => {
                    calcBtn.disabled = true;
                    inputPercent = parseFloat(percentInput.value) || 0;
                    localStorage.setItem('mp_inputPercent', inputPercent);

                    const realm = getRealmIdFromLink();
                    const resourceId = getCurrentResourceId();
                    const name = resourceIdNameMap[resourceId] || `未知(${resourceId})`;
                    if (realm === null || resourceId === null) {
                        updateContent('无法确定 realmId 或 resourceId');
                        calcBtn.disabled = false;
                        return;
                    }

                    const raw = localStorage.getItem(`market_${realm}_${resourceId}`);
                    if (!raw) {
                        updateContent('无市场数据，无法计算');
                        calcBtn.disabled = false;
                        return;
                    }

                    let data;
                    try {
                        const parsed = JSON.parse(raw);
                        // 新格式: { timestamp: ..., data: [...] }
                        // 旧格式: [...] (直接数组，兼容处理)
                        data = Array.isArray(parsed) ? parsed : parsed.data;
                    } catch {
                        updateContent('市场数据解析错误');
                        calcBtn.disabled = false;
                        return;
                    }

                    updateContent('计算中，请稍候...');
                    document.getElementById('mp-table-container').innerHTML = ''; // 清空表格区域

                    try {
                        if (!window.MarketInterceptor || !window.MarketInterceptor.calculateProfit) {
                            updateContent('计算服务未准备好');
                            calcBtn.disabled = false;
                            return;
                        }
                        const result = await window.MarketInterceptor.calculateProfit(inputPercent, data, getRealmIdFromLink());
                        updateContent(`计算完成,当前产品为：${name}`);
                        document.getElementById('mp-table-container').innerHTML = renderResultTable(result);
                        enableTableFeatures();
                    } catch (e) {
                        updateContent('计算发生错误');
                        console.error(e);
                    } finally {
                        calcBtn.disabled = false;
                    }
                });

                updateContent('请输入参数，点击计算');

                dragElement(box, header);
            }

            function updateContent(text) {
                const content = document.getElementById('mp-floating-content');
                if (!content) return;
                content.textContent = text;
            }

            // 外部调用入口
            return {
                showPanel
            };
        })();

        // 拖拽函数，复制自已有代码
        const dragElement = (elmnt, dragHandle) => {
            let pos1 = 0, pos2 = 0, pos3 = 0, pos4 = 0;
            dragHandle.onmousedown = dragMouseDown;

            function dragMouseDown(e) {
                e.preventDefault();
                pos3 = e.clientX;
                pos4 = e.clientY;
                document.onmouseup = closeDragElement;
                document.onmousemove = elementDrag;
            }

            function elementDrag(e) {
                e.preventDefault();
                pos1 = pos3 - e.clientX;
                pos2 = pos4 - e.clientY;
                pos3 = e.clientX;
                pos4 = e.clientY;

                let newTop = elmnt.offsetTop - pos2;
                let newLeft = elmnt.offsetLeft - pos1;

                newTop = Math.max(0, Math.min(window.innerHeight - elmnt.offsetHeight, newTop));
                newLeft = Math.max(0, Math.min(window.innerWidth - elmnt.offsetWidth, newLeft));

                elmnt.style.top = newTop + 'px';
                elmnt.style.left = newLeft + 'px';
            }

            function closeDragElement() {
                document.onmouseup = null;
                document.onmousemove = null;
            }
        };

        // 处理数据更新
        const handleUpdate = async (type) => {
            // 1. 获取按钮引用
            const button = panelElement.querySelector(`[data-action-type="${type}"]`);
            if (!button) return;

            // 特殊 UI 分流（不涉及加载状态的）
            // if (type === 'mpShow') return MpPanel.showPanel(); // 2026-08 暂时注释：MP-?% 按钮已隐藏，功能停用

            // 3. 定义功能配置映射
            const updateConfigs = {
                'region': {
                    action: async () => {
                        return await RegionData.fetchFullRegionData();
                    },
                    statusKey: 'r1',
                    failText: '领域更新失败'
                },
                'constants': {
                    action: async () => await constantsData.initialize(),
                    statusKey: 'constants',
                    failText: '基础更新失败'
                },
                'calculateDecay': {
                    action: async () => await window.calculateAll(),
                    onSuccess: () => {
                        const wasOpen = document.getElementById('decayDataPanel')?.style.display !== 'none';
                        wasOpen ? DecayResultViewer.show() : DecayResultViewer.toggle();
                    }
                }
            };

            const config = updateConfigs[type];
            if (!config) return;

            // 4. 执行标准化异步流程
            const originalText = button.textContent;
            try {
                button.disabled = true;
                button.textContent = type === 'calculateDecay' ? '计算中...' : '更新中...';

                const result = await config.action();

                // 如果有保存逻辑且不是计算操作
                if (result && type !== 'calculateDecay') {
                    Storage.save(type, result);
                }

                // 执行成功后的回调（如刷新 UI）
                if (config.onSuccess) {
                    config.onSuccess();
                } else {
                    refreshStatus();
                }

            } catch (error) {
                console.error(`${type}操作失败:`, error);
                // 如果配置了状态栏，则显示失败状态
                if (config.statusKey && statusElements[config.statusKey]) {
                    const el = statusElements[config.statusKey];
                    el.textContent = '更新失败';
                    el.className = 'SimcompaniesRetailCalculation-region-status SimcompaniesRetailCalculation-no-data';
                }
            } finally {
                button.disabled = false;
                button.textContent = originalText; // 自动恢复原始文字
            }
        };

        return {
            init() {
                injectStyles();
                panelElement = createPanel();
                document.body.appendChild(panelElement);

                // 事件委托处理按钮点击
                panelElement.addEventListener('click', (e) => {
                    if (e.target.closest('[data-action-type]')) {
                        const type = e.target.dataset.actionType;
                        handleUpdate(type);
                    }
                });

                // 点击外部关闭面板
                document.addEventListener('click', (e) => {
                    // 菜单动作可能已移除按钮，使用点击发生时的传播路径。
                    if (!e.composedPath().includes(panelElement)) {
                        const content = panelElement.querySelector('.SimcompaniesRetailCalculation-panel-content');
                        closeRestaurantMenu(content);
                        content.style.display = 'none';
                    }
                });
                window.addEventListener('pagehide', () =>
                    closeRestaurantMenu(panelElement.querySelector('.SimcompaniesRetailCalculation-panel-content')));

                // 初始状态刷新
                refreshStatus();
            },
            initAutoAmountToggle: initAutoAmountToggle,
            resetPanelPosition: resetPanelPosition
        };
    })();

    // 初始化界面
    PanelUI.init();

    // 油猴菜单：还原按钮默认位置（保底操作）
    const registerMenu = typeof GM_registerMenuCommand === 'function'
        ? GM_registerMenuCommand
        : (typeof GM !== 'undefined' && GM.registerMenuCommand ? GM.registerMenuCommand.bind(GM) : null);
    if (registerMenu) {
        registerMenu('还原按钮默认位置', () => PanelUI.resetPanelPosition());
    }

    // ======================
    // 模块5-1：自定义运行时长 (已抽离至 src/features/autoRefresh.js)
    // ======================
    // 模块5-2：饱和度表格
    // ======================
    const SaturationDisplay = (() => {
        let saturationTableElement = null;

        const isNarrowViewport = () => window.innerWidth <= 480;

        // 构建表格内容
        const createTable = (list) => {
            const d = DM();
            const isNarrow = isNarrowViewport();
            const cellPadding = isNarrow ? '4px 5px' : '4px 8px';
            const table = document.createElement("table");
            table.style.cssText = `border-collapse:collapse;margin:10px 0;background:${d ? '#333' : '#f9f9f9'};color:${d ? 'white' : '#333'};font-size:${isNarrow ? 12 : 13}px;width:auto;table-layout:auto;white-space:nowrap;`;

            const thead = document.createElement("thead");
            const headerRow = document.createElement("tr");
            ["物品", "质量", "饱和度"].forEach(text => {
                const th = document.createElement("th");
                th.textContent = text;
                th.style.cssText = `border:1px solid ${d ? '#666' : '#ccc'};padding:${cellPadding};text-align:center;vertical-align:middle;white-space:nowrap;`;
                headerRow.appendChild(th);
            });
            thead.appendChild(headerRow);
            table.appendChild(thead);

            const tbody = document.createElement("tbody");
            list.forEach(item => {
                const row = document.createElement("tr");
                const name = resourceIdNameMap[item.dbLetter] || `未知(${item.dbLetter})`;
                [name, item.quality ?? "-", String(item.saturation)].forEach(text => {
                    const td = document.createElement("td");
                    td.textContent = text;
                    td.style.cssText = `border:1px solid ${d ? '#666' : '#ccc'};padding:${cellPadding};text-align:center;vertical-align:middle;white-space:nowrap;`;
                    row.appendChild(td);
                });
                tbody.appendChild(row);
            });
            table.appendChild(tbody);
            return table;
        };

        return {
            toggle(data, onClose) {
                if (saturationTableElement) {
                    saturationTableElement.remove();
                    saturationTableElement = null;
                    return;
                }

                const d = DM();
                const isNarrow = isNarrowViewport();
                const containerPadding = isNarrow ? 8 : 12;
                const containerMaxHeight = isNarrow ? '320px' : '400px';
                const titleFont = isNarrow ? 13 : 14;
                const subFont = isNarrow ? 12 : 13;
                const list = data.ResourcesRetailInfo;
                const weatherMultiplier = data.sellingSpeedMultiplier.sellingSpeedMultiplier;
                const weatherData = data.sellingSpeedMultiplier || {};
                const weatherUntilRaw = weatherData.Until || weatherData.until || weatherData.weatherUntil ||
                    (data.weatherUntil && (data.weatherUntil.Until || data.weatherUntil.until));
                const weatherUntilDate = weatherUntilRaw ? new Date(weatherUntilRaw) : null;
                const weatherUntilText = weatherUntilDate && !isNaN(weatherUntilDate.getTime())
                    ? weatherUntilDate.toLocaleString([], {
                        year: 'numeric',
                        month: '2-digit',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: false
                    })
                    : '未知';

                // 1. 创建容器
                saturationTableElement = document.createElement("div");
                saturationTableElement.style.cssText = `
                position:fixed; left:10px; top:50px; z-index:9998; box-sizing:border-box;
                background:${d ? '#2c2c2c' : '#fff'}; color:${d ? '#fff' : '#333'}; padding:${containerPadding}px;
                border-radius:8px; max-height:${containerMaxHeight}; overflow:auto;
                width:max-content; max-width: calc(100vw - 20px);
                box-shadow:0 4px 15px rgba(0,0,0,0.5); font-family:Arial, sans-serif;
            `;

                // 2. 创建头部信息
                const headerInfo = document.createElement("div");
                headerInfo.style.paddingRight = '26px';
                headerInfo.style.overflowWrap = 'anywhere';
                headerInfo.innerHTML = `
                <div style="margin-bottom:6px; font-size:${titleFont}px; font-weight:bold; color:${d ? '#f1c40f' : '#b8860b'};">天气速度加成: ${weatherMultiplier}</div>
                <div style="margin-bottom:6px; font-size:${subFont}px; color:${d ? '#ddd' : '#666'};">下次变更时间: ${weatherUntilText}</div>
                <div style="margin-bottom:6px; font-size:${subFont}px; color:${d ? '#ddd' : '#666'};">查询历史饱和度: <a href="https://sc.22-7.top/marketsaturation" target="_blank" style="color:#3498db; text-decoration:underline;">点击查看</a></div>
            `;

                // 3. 关闭按钮
                const closeBtn = document.createElement("button");
                closeBtn.textContent = "×";
                closeBtn.style.cssText = `
                position:absolute; top:6px; right:6px; background:#e74c3c; color:white;
                border:none; border-radius:50%; width:24px; height:24px; cursor:pointer;
            `;
                closeBtn.onclick = () => {
                    saturationTableElement.remove();
                    saturationTableElement = null;
                    if (onClose) onClose();
                };

                // 4. 组装
                saturationTableElement.appendChild(closeBtn);
                saturationTableElement.appendChild(headerInfo);
                saturationTableElement.appendChild(createTable(list));

                document.body.appendChild(saturationTableElement);
            }
        };
    })();

    // 模块5-3：PAGE_ACTIONS 专用配置管理 (已抽离至 src/features/pageModuleConfig.js)

    // ======================
    // 模块6：商店内的最大时利润 本模块只使用了SimcompaniesConstantsData
    // ======================
    (function () {
        const RETAIL_BUTTON_HIDDEN_CLASS = 'sc-retail-store-button-hidden';
        const LEGACY_RETAIL_CARD_SELECTOR = 'div[style="overflow: visible;"]';
        const NEW_RETAIL_ROW_SELECTOR = 'div[class*="test-resource-row-"]:not(.row)';
        const NEW_RETAIL_PRICE_SELECTOR = 'input[name="price"][id^="retail-price-"]';
        const RETAIL_DECAY_TICK_MINUTES = 4;
        let retailPricingTargetSequence = 0;

        function getRetailStoreButtonConfig() {
            let config = {};
            try { config = JSON.parse(localStorage.getItem('SC_PageActions_Settings') || '{}'); } catch (e) { config = {}; }
            return {
                enabled: typeof window.isPageModuleEnabled === 'function' ? window.isPageModuleEnabled('autoPricing') : true,
                hourly: config.autoPricingHourlyButton !== false,
                total: config.autoPricingTotalButton !== false,
                unitCost: config.autoPricingUnitCostInput !== false,
            };
        }

        function ensureRetailStoreButtonStyles() {
            if (document.getElementById('sc-retail-store-button-settings-style')) return;
            const style = document.createElement('style');
            style.id = 'sc-retail-store-button-settings-style';
            style.textContent = `
                .${RETAIL_BUTTON_HIDDEN_CLASS}{display:none !important;}
                .sc-retail-pricing-native{
                    flex:1 0 100%;
                    width:100%;
                    display:grid;
                    gap:6px;
                    margin-top:2px;
                }
                .sc-retail-pricing-native .sc-retail-store-button-row{
                    display:grid;
                    grid-template-columns:repeat(auto-fit,minmax(120px,1fr));
                    gap:6px;
                    width:100%;
                }
                .sc-retail-pricing-native .auto-profit-display{
                    min-height:42px;
                    padding:0;
                    color:var(--sc-retail-text);
                    background:transparent;
                    border:0;
                    font-weight:normal;
                }
                .sc-retail-pricing-native .sc-retail-pricing-metrics{
                    display:grid;
                    grid-template-columns:repeat(auto-fit,minmax(130px,1fr));
                    gap:6px;
                }
                .sc-retail-pricing-metric{
                    display:flex;
                    min-width:0;
                    flex-direction:column;
                    justify-content:center;
                    gap:2px;
                    padding:5px 9px;
                    border:1px solid var(--sc-retail-border);
                    border-radius:3px;
                    background:var(--sc-retail-surface);
                }
                .sc-retail-pricing-metric span{
                    color:var(--sc-retail-muted);
                    font-size:11px;
                    line-height:1.2;
                }
                .sc-retail-pricing-metric strong{
                    overflow:hidden;
                    color:var(--sc-retail-positive);
                    font-size:14px;
                    font-variant-numeric:tabular-nums;
                    line-height:1.25;
                    text-overflow:ellipsis;
                    white-space:nowrap;
                }
                .sc-retail-pricing-metric strong.is-negative{
                    color:var(--sc-retail-negative);
                }
                .sc-retail-pricing-native .sc-retail-status-message{
                    display:flex;
                    min-height:34px;
                    align-items:center;
                    justify-content:center;
                    padding:5px 9px;
                    border:1px solid var(--sc-retail-border);
                    border-radius:3px;
                    background:var(--sc-retail-surface);
                    font-size:12px;
                    text-align:center;
                }
                .sc-retail-pricing-native .sc-retail-status-empty{
                    display:none !important;
                }
                .sc-retail-pricing-native .sc-retail-status-message.is-busy{
                    color:var(--sc-retail-busy);
                    border-color:color-mix(in srgb,var(--sc-retail-busy) 55%,transparent);
                }
                .sc-retail-pricing-native .sc-retail-status-message.is-error{
                    color:var(--sc-retail-negative);
                    border-color:color-mix(in srgb,var(--sc-retail-negative) 55%,transparent);
                }
                .sc-retail-pricing-native .sc-retail-status-message.is-success{
                    color:var(--sc-retail-positive);
                    border-color:color-mix(in srgb,var(--sc-retail-positive) 55%,transparent);
                }
                .sc-retail-cost-field{
                    display:grid;
                    grid-template-columns:minmax(100px,1fr) minmax(120px,170px);
                    align-items:center;
                    gap:8px;
                    min-width:0;
                    color:var(--sc-retail-muted);
                    font-size:12px;
                }
                .sc-retail-cost-field > span{
                    min-width:0;
                    overflow:hidden;
                    text-overflow:ellipsis;
                    white-space:nowrap;
                }
                .sc-retail-cost-field .custom-unit-cost-input{
                    min-width:0;
                }
                @media (max-width:420px){
                    .sc-retail-pricing-native .sc-retail-store-button-row{
                        grid-template-columns:1fr;
                    }
                    .sc-retail-cost-field{
                        grid-template-columns:1fr;
                        gap:4px;
                    }
                }
            `;
            document.head.appendChild(style);
        }

        function refreshAutoPricingButtons() {
            ensureRetailStoreButtonStyles();
            const config = getRetailStoreButtonConfig();
            document.querySelectorAll('[data-auto-pricing-added]').forEach(card => {
                const btnContainer = card.querySelector('.sc-retail-store-button-container');
                const btnHourly = card.querySelector('.btn-max-hourly-profit');
                const btnTotal = card.querySelector('.btn-max-total-profit');
                const customCostInput = card.querySelector('.custom-unit-cost-input');
                const costField = card.querySelector('.sc-retail-cost-field');
                const profitDisplay = card.querySelector('.auto-profit-display');
                if (btnHourly) btnHourly.classList.toggle(RETAIL_BUTTON_HIDDEN_CLASS, !config.enabled || !config.hourly);
                if (btnTotal) btnTotal.classList.toggle(RETAIL_BUTTON_HIDDEN_CLASS, !config.enabled || !config.total);
                if (customCostInput) customCostInput.classList.toggle(RETAIL_BUTTON_HIDDEN_CLASS, !config.enabled || !config.unitCost);
                if (costField) costField.classList.toggle(RETAIL_BUTTON_HIDDEN_CLASS, !config.enabled || !config.unitCost);
                if (btnContainer) btnContainer.classList.toggle(RETAIL_BUTTON_HIDDEN_CLASS, !config.enabled || (!config.hourly && !config.total));
                if (profitDisplay) profitDisplay.classList.toggle(RETAIL_BUTTON_HIDDEN_CLASS, !config.enabled || (!config.hourly && !config.total));
            });
        }

        window.refreshAutoPricingButtons = refreshAutoPricingButtons;

        // setInput: 输入并触发 input 事件
        function setInput(inputNode, value, count = 3) {
            let lastValue = inputNode.value;
            inputNode.value = value;
            let event = new Event("input", { bubbles: true });
            event.simulated = true;
            if (inputNode._valueTracker) inputNode._valueTracker.setValue(lastValue);
            inputNode.dispatchEvent(event);
            if (count >= 0) return setInput(inputNode, value, --count);
        }

        // 获取 React 组件
        function findReactComponent(element) {
            // 动态匹配所有可能的 React 内部属性
            const reactKeys = Object.keys(element).filter(key =>
                key.startsWith('__reactInternalInstance') ||
                key.startsWith('__reactFiber')
            );

            for (const key of reactKeys) {
                let fiberNode = element[key];
                while (fiberNode) {
                    if (fiberNode.stateNode?.updateProfitPerUnit) {
                        return fiberNode.stateNode;
                    }
                    fiberNode = fiberNode.return;
                }
            }
            return null;
        }

        // 旧版卡片内也可能出现 test-resource-row-*，只有 retail-price-* 输入框才是新版。
        function isExplicitNewRetailPricingInput(priceInput) {
            return Boolean(priceInput?.id?.startsWith('retail-price-'));
        }

        function getRetailPricingHost(priceInput) {
            if (!priceInput) return null;
            const legacyHost = priceInput.closest(LEGACY_RETAIL_CARD_SELECTOR);
            const newHost = priceInput.closest(NEW_RETAIL_ROW_SELECTOR);
            if (isExplicitNewRetailPricingInput(priceInput) && !findReactComponent(priceInput)) {
                return newHost || legacyHost;
            }
            return legacyHost || newHost;
        }

        function isNewRetailPricingHost(priceInput, host) {
            if (!host || !isExplicitNewRetailPricingInput(priceInput)) return false;
            return !findReactComponent(priceInput);
        }

        function getRetailPricingTargetKey(priceInput, host) {
            const inputId = priceInput.id || '';
            if (!host.dataset.scRetailPricingTarget || host.dataset.scRetailPricingInputId !== inputId) {
                const targetLabel = priceInput.id || 'sc-retail-price-target';
                host.dataset.scRetailPricingTarget = `${targetLabel}-${++retailPricingTargetSequence}`;
                host.dataset.scRetailPricingInputId = inputId;
            }
            return host.dataset.scRetailPricingTarget;
        }

        function findPricingInputByTargetKey(targetKey) {
            if (!targetKey) return null;
            const byId = document.getElementById(targetKey);
            if (byId?.matches('input[name="price"]')) return byId;
            const host = Array.from(document.querySelectorAll('[data-sc-retail-pricing-target]'))
                .find(node => node.dataset.scRetailPricingTarget === targetKey);
            return host?.querySelector('input[name="price"]') || null;
        }

        function findFunctionalRetailFiber(element) {
            const reactKeys = Object.keys(element).filter(key =>
                key.startsWith('__reactInternalInstance') ||
                key.startsWith('__reactFiber')
            );
            for (const key of reactKeys) {
                let fiberNode = element[key];
                while (fiberNode) {
                    const props = fiberNode.memoizedProps;
                    if (
                        props &&
                        props.resource?.dbLetter !== undefined &&
                        props.buildingKind !== undefined &&
                        props.size !== undefined
                    ) {
                        return fiberNode;
                    }
                    fiberNode = fiberNode.return;
                }
            }
            return null;
        }

        function parseExplicitRetailQuantity(rawValue) {
            const normalized = String(rawValue ?? '').replace(/\s/g, '');
            let numericText = normalized;
            if (/^\d{1,3}(?:,\d{3})+$/.test(numericText)) {
                numericText = numericText.replace(/,/g, '');
            } else if (/^\d+,\d+$/.test(numericText)) {
                numericText = numericText.replace(',', '.');
            }
            if (!/^\d+(?:\.\d+)?$/.test(numericText)) return null;
            const quantity = Math.floor(Number(numericText));
            return Number.isFinite(quantity) && quantity > 0 ? quantity : null;
        }

        function parseRetailDurationSeconds(rawValue) {
            const text = String(rawValue ?? '').trim().toLowerCase();
            if (!text) return null;

            let match = /^(\d+):([0-5]\d):([0-5]\d)$/.exec(text);
            if (match) {
                return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
            }

            match = /^(\d+)(min|s)$/.exec(text);
            if (match) {
                return match[2] === 'min' ? Number(match[1]) * 60 : Number(match[1]);
            }

            const count = parseInt(text, 10);
            if (Number.isNaN(count)) return null;
            if (text.endsWith('hr')) return count * 3600;
            if (text.endsWith('m')) return count * 60;
            if (text.endsWith('s')) return count;

            const clockMatch = text.match(/(am|pm)$/);
            if (!clockMatch) return null;
            const minuteMatch = text.match(/:(\d{2})(?:am|pm)$/);
            const minutes = minuteMatch ? parseInt(minuteMatch[1], 10) : 0;
            const now = new Date();
            const target = new Date(now);
            target.setMinutes(minutes);
            target.setSeconds(0, 0);
            if (clockMatch[1] === 'pm') {
                target.setHours(count === 12 ? 12 : (count + 12) % 24);
            } else {
                target.setHours(count === 12 ? 24 : count % 24);
            }
            let targetTime = target.getTime();
            if (targetTime < now.getTime()) targetTime += 24 * 60 * 60 * 1000;
            return (targetTime - now.getTime()) / 1000;
        }

        function getRetailModel(retailInfo, economyState, resourceId, forceQuality) {
            const economyData = retailInfo?.[economyState] ?? retailInfo?.[String(economyState)];
            const resourceModel = economyData?.[resourceId];
            if (!resourceModel) return null;
            if (forceQuality === null || forceQuality === undefined) return resourceModel;
            return resourceModel.quality?.[forceQuality] || null;
        }

        function getRetailStacks(props, constantsResources, now) {
            const resourceId = props.resource?.dbLetter;
            const decay = Number(constantsResources?.[resourceId]?.decay ?? 0);
            return (props.resources || [])
                .filter(stack => !stack.blocked)
                .filter(stack => String(stack.kind) === String(resourceId))
                .filter(stack => props.forceQuality === undefined || stack.quality === props.forceQuality)
                .map(stack => {
                    let amountConsideringDecay = Number(stack.amount) || 0;
                    if (decay > 0 && stack.datetime) {
                        const elapsedHours = Math.round(
                            Math.abs(now - Date.parse(stack.datetime)) / (1000 * 60) / RETAIL_DECAY_TICK_MINUTES
                        ) * RETAIL_DECAY_TICK_MINUTES / 60;
                        amountConsideringDecay = Math.floor(amountConsideringDecay * Math.pow(1 - decay, elapsedHours));
                    }
                    return { ...stack, amountConsideringDecay };
                })
                .sort((a, b) => b.quality - a.quality);
        }

        function getRetailCostState(stacks, quantity) {
            let remaining = quantity;
            let qualityTotal = 0;
            let cogs = 0;
            for (const stack of stacks) {
                const amount = Math.min(remaining, stack.amountConsideringDecay);
                if (amount <= 0) continue;
                const costTotal = Object.values(stack.cost || {})
                    .reduce((sum, value) => sum + (typeof value === 'number' ? value : 0), 0);
                const unitCost = stack.amountConsideringDecay > 0 ? costTotal / stack.amountConsideringDecay : 0;
                cogs += amount * unitCost;
                qualityTotal += amount * stack.quality;
                remaining -= amount;
            }
            if (remaining > 0) {
                const available = quantity - remaining;
                if (available > 0) {
                    const scale = quantity / available;
                    cogs *= scale;
                    qualityTotal *= scale;
                }
            }
            return {
                cogs,
                quality: quantity > 0 ? qualityTotal / quantity : 0,
                missing: remaining
            };
        }

        function calculateRetailSellSeconds(buildingKind, modeledData, quantity, salesModifier, price, quality, saturation, acceleration, size, weather, qualityWeight) {
            if (!modeledData) return NaN;
            const retailAdjustment = RETAIL_ADJUSTMENT[buildingKind] ?? 1;
            const saturationFactor = Math.min(Math.max(2 - saturation, 0), 2);
            const speedFactor = Math.max(0.9, saturationFactor / 2 + 0.5);
            const qualityFactor = saturationFactor / 2 *
                (1 + (quality / 12) * (qualityWeight || 0));
            const fixedCost = PROFIT_PER_BUILDING_LEVEL *
                (modeledData.buildingLevelsNeededPerUnitPerHour * modeledData.modeledUnitsSoldAnHour + 1) *
                retailAdjustment *
                qualityFactor +
                (modeledData.modeledStoreWages ?? 0) * SCXXCS;
            const unitsSold = modeledData.modeledUnitsSoldAnHour * speedFactor;
            const productionCost = modeledData.modeledProductionCostPerUnit +
                (fixedCost + (modeledData.modeledStoreWages ?? 0)) / unitsSold;
            const overhead = (modeledData.modeledStoreWages ?? 0) / Math.pow(productionCost - modeledData.modeledProductionCostPerUnit, 2);
            const adjusted = fixedCost -
                (price - productionCost) * (price - productionCost) * overhead;
            const seconds = quantity * ((price - modeledData.modeledProductionCostPerUnit) * 3600) /
                (adjusted + (modeledData.modeledStoreWages ?? 0));
            if (!Number.isFinite(seconds) || seconds <= 0) return NaN;
            let duration = seconds / acceleration / size;
            duration -= duration * salesModifier / 100;
            if (weather?.sellingSpeedMultiplier) duration /= weather.sellingSpeedMultiplier;
            return duration;
        }

        function calculateRetailQuantityFromDuration(durationSeconds, currentPrice, props, stacks, constantsData) {
            const forceQuality = props.forceQuality ?? null;
            const modeledData = getRetailModel(constantsData?.retailInfo, props.economyState, props.resource?.dbLetter, forceQuality);
            if (!modeledData?.modeledUnitsSoldAnHour || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return null;

            const averagePrice = Number(props.averagePrice) || 0;
            const price = Number(currentPrice) || averagePrice;
            if (!price) return null;

            const salesModifier = (props.salesModifierWithRecreationBonus || 0) + Math.floor((props.skillCMO || 0) / 3);
            const weather = props.resource?.retailSeason === 'Summer' ? props.weather : undefined;
            const estimateUnits = Math.ceil(modeledData.modeledUnitsSoldAnHour * durationSeconds / 3600);
            const estimateSeconds = quality => calculateRetailSellSeconds(
                props.buildingKind,
                modeledData,
                estimateUnits,
                salesModifier,
                price,
                props.forceQuality === undefined ? quality : 0,
                props.saturation,
                props.acceleration,
                props.size,
                weather,
                constantsData?.data?.RETAIL_MODELING_QUALITY_WEIGHT
            );
            const minQuality = stacks.length > 0 ? Math.min(...stacks.map(stack => stack.quality)) : 0;
            const maxQuality = stacks.length > 0 ? Math.max(...stacks.map(stack => stack.quality)) : 12;
            const minSeconds = estimateSeconds(minQuality);
            const maxSeconds = estimateSeconds(maxQuality);
            if (!Number.isFinite(minSeconds) || !Number.isFinite(maxSeconds)) return null;

            let low = Math.floor(durationSeconds * estimateUnits / minSeconds);
            let high = Math.floor(durationSeconds * estimateUnits / maxSeconds);
            if (minQuality === maxQuality) return low;
            if ((stacks[0]?.amountConsideringDecay || 0) >= high) return high;

            let best = low;
            for (let i = 0; low <= high && i < 13; i++) {
                const candidate = Math.floor((low + high) / 2);
                let remaining = candidate;
                let qualityTotal = 0;
                let counted = 0;
                for (const stack of stacks) {
                    const amount = Math.min(remaining, stack.amountConsideringDecay);
                    qualityTotal += amount * stack.quality;
                    counted += amount;
                    remaining -= amount;
                }
                const weightedQuality = counted > 0 ? qualityTotal / counted : 0;
                const seconds = estimateSeconds(weightedQuality);
                if (!Number.isFinite(seconds)) return null;
                const remainder = durationSeconds - seconds * candidate / estimateUnits;
                if (remainder < 0) {
                    best = low;
                    break;
                }
                if (remainder < maxSeconds / estimateUnits) {
                    best = candidate;
                    break;
                }
                if (remainder > 0) low = candidate + 1;
                else high = candidate - 1;
            }
            return best;
        }

        function resolveRetailPricingComponent(priceInput) {
            const legacyComponent = findReactComponent(priceInput);
            if (legacyComponent) {
                return { kind: 'legacy', props: legacyComponent.props, state: legacyComponent.state };
            }

            const host = getRetailPricingHost(priceInput);
            const fiberNode = findFunctionalRetailFiber(priceInput);
            if (!host || !fiberNode?.memoizedProps) return null;

            let constantsData = null;
            try {
                constantsData = JSON.parse(localStorage.getItem('SimcompaniesConstantsData') || 'null');
            } catch (e) { /* 基础数据损坏时仍允许显式数量计算 */ }

            const props = fiberNode.memoizedProps;
            const quantityInput = host.querySelector('input[name="quantity"]');
            const rawQuantity = quantityInput?.value ?? '';
            const stacks = getRetailStacks(props, constantsData?.constantsResources, Date.now());
            let quantity = parseExplicitRetailQuantity(rawQuantity);
            if (quantity === null) {
                const durationSeconds = parseRetailDurationSeconds(rawQuantity);
                quantity = calculateRetailQuantityFromDuration(
                    durationSeconds,
                    priceInput.value,
                    props,
                    stacks,
                    constantsData
                );
            }

            const costState = Number.isFinite(quantity) && quantity > 0
                ? getRetailCostState(stacks, quantity)
                : { cogs: null, quality: null, missing: 0 };
            return {
                kind: 'functional',
                props,
                state: {
                    cogs: costState.cogs,
                    quality: costState.quality,
                    quantity
                }
            };
        }



        const workerCode = `
        self.onmessage = function(e) {
        const { lwe, zn, size, acceleration, economyState, resource, salesModifierWithRecreationBonus,
            skillCMO, skillCOO, saturation, administrationOverhead, wages, buildingKind, forceQuality, weather,
            v, b,
            cogs, quality, quantity, targetKey, retryCount,
            SCXXCS, PROFIT_PER_BUILDING_LEVEL, RETAIL_ADJUSTMENT,
            calcMode} = e.data;

        // Utility functions defined inside to use local lwe and zn
        const wv = (e, t, r) => {
            const resource = lwe?.[e]?.[t];
            if (!resource) return null;
            return r === null ? resource : resource.quality?.[r];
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

        // Initial debug log

        // profit calculation loop
        let currentPrice = Math.floor(cogs / quantity) || 1;
        let bestPrice = currentPrice;
        let maxProfit = -Infinity;
        let _, w, revenue, wagesTotal, secondsToFinish = 0


        while (currentPrice > 0) {
            const modeledData = wv(economyState, resource.dbLetter, (_ = forceQuality) != null ? _ : null);
            if (!modeledData) {
                self.postMessage({
                    error: '未找到资源 ' + resource.dbLetter + ' 的零售模型（经济周期 ' + economyState + '），请更新基础数据',
                    targetKey,
                    retryCount,
                    calcMode
                });
                return;
            }
            w = zL(buildingKind, modeledData, parseFloat(quantity), v, currentPrice, forceQuality === void 0 ? quality : 0, saturation, acceleration, size, resource.retailSeason === "Summer" ? weather : void 0);

            revenue = currentPrice * quantity;
            wagesTotal = Math.ceil(w * wages * acceleration * b / 60 / 60);
            secondsToFinish = w;

            if (!secondsToFinish || secondsToFinish <= 0) break;

            let profit = revenue - cogs - wagesTotal;
            if (calcMode === 'hourly') {
                profit = profit / secondsToFinish;
            }

            if (profit > maxProfit) {
                maxProfit = profit;
                bestPrice = currentPrice;
            }

            if (currentPrice < 8) {
                currentPrice = Math.round((currentPrice + 0.01) * 100) / 100;
            } else if (currentPrice < 2001) {
                currentPrice = Math.round((currentPrice + 0.1) * 10) / 10;
            } else {
                currentPrice = Math.round(currentPrice + 1);
            }
        }

        const finalW = zL(
            buildingKind,
            wv(economyState, resource.dbLetter, forceQuality ?? null),
            parseFloat(quantity),
            v,
            bestPrice, // 使用找到的最佳价格
            forceQuality === undefined ? quality : 0,
            saturation,
            acceleration,
            size,
            resource.retailSeason === "Summer" ? weather : undefined
        );

        // 计算对应的工资总额
        const calculatedWages = Math.ceil(finalW * wages * acceleration * b / 3600);

        // 发送结果，带上 calculatedWages, calcMode, finalTotalProfit, finalW
        self.postMessage({
            bestPrice: bestPrice,
            maxProfit: maxProfit,
            calculatedWages: calculatedWages,
            targetKey: targetKey,
            quantity: parseFloat(quantity),
            retryCount: retryCount,
            calcMode: calcMode,
            finalTotalProfit: (bestPrice * parseFloat(quantity)) - cogs - calculatedWages,
            finalW: finalW
        });

    };
    `;

        const profitWorker = new Worker(URL.createObjectURL(new Blob([workerCode], { type: 'application/javascript' })));

        function triggerCalculation(comp, targetKey, retryCount = 0, calcMode = 'hourly') {
            if (localStorage.getItem('SimcompaniesConstantsData') == null) {
                showToast("请先点击左下角更新基础数据", 'error');
                return;
            }

            const lweData = JSON.parse(localStorage.getItem("SimcompaniesConstantsData")).retailInfo;
            const znData = JSON.parse(localStorage.getItem("SimcompaniesConstantsData")).data;

            // 解构 Props
            const {
                size, acceleration, economyState, resource, salesModifierWithRecreationBonus,
                skillCMO, skillCOO, saturation, administrationOverhead, wages, buildingKind, forceQuality, weather
            } = comp.props;

            // 解构 State
            const { cogs: originalCogs, quality, quantity } = comp.state;
            const quantityValue = Number(quantity);

            const priceInput = findPricingInputByTargetKey(targetKey);
            const cardEl = getRetailPricingHost(priceInput);
            const customCostEl = cardEl?.querySelector('.custom-unit-cost-input');
            const customUnitCostVal = getRetailStoreButtonConfig().unitCost && customCostEl ? (parseFloat(customCostEl.value) || 0) : 0;
            const cogs = customUnitCostVal > 0 ? customUnitCostVal * quantityValue : Number(originalCogs);
            if (!Number.isFinite(quantityValue) || quantityValue <= 0 || !Number.isFinite(cogs)) return;

            // 在主线程预计算 Worker 无法访问的函数结果
            // ⚠️ 这里直接使用了父作用域中的 Ul 函数
            const vVal = salesModifierWithRecreationBonus + Math.floor(skillCMO / 3);
            const bVal = Ul(administrationOverhead, skillCOO);

            profitWorker.postMessage({
                lwe: lweData, zn: znData,
                size, acceleration, economyState, resource,
                wages, buildingKind, forceQuality, weather,
                v: vVal, b: bVal, // 传入预计算结果
                skillCMO, skillCOO, saturation, // 备用
                cogs, quality, quantity: quantityValue,
                targetKey,
                retryCount: retryCount,
                SCXXCS, PROFIT_PER_BUILDING_LEVEL, RETAIL_ADJUSTMENT,
                calcMode: calcMode
            });
        }

        // 注册 Worker 异步回调 (处理结果和校验)
        profitWorker.onmessage = (event) => {
            if (event.data?.error) {
                const priceInput = findPricingInputByTargetKey(event.data.targetKey);
                const card = getRetailPricingHost(priceInput);
                const profitDisplay = card?.querySelector('.auto-profit-display');
                const btnHourly = card?.querySelector('.btn-max-hourly-profit');
                const btnTotal = card?.querySelector('.btn-max-total-profit');
                if (profitDisplay) {
                    updateRetailStatus(profitDisplay, event.data.error, 'error', DM());
                }
                if (btnHourly) {
                    btnHourly.textContent = '最大时利润';
                    btnHourly.disabled = false;
                }
                if (btnTotal) {
                    btnTotal.textContent = '最大总利润';
                    btnTotal.disabled = false;
                }
                return;
            }
            // 1. 接收 Worker 返回的数据 (包括计算出的预计工资 calculatedWages)
            const {
                bestPrice, calculatedWages, targetKey, quantity: calculationQuantity,
                retryCount, calcMode, finalTotalProfit, finalW
            } = event.data;
            const mode = calcMode || 'hourly';

            const priceInput = findPricingInputByTargetKey(targetKey);
            const card = getRetailPricingHost(priceInput);
            if (!card || !priceInput) return;
            const btnHourly = card.querySelector('.btn-max-hourly-profit');
            const btnTotal = card.querySelector('.btn-max-total-profit');
            const profitDisplay = card.querySelector('.auto-profit-display');

            if (!priceInput || !profitDisplay) return;

            // 2. 重新获取新旧 UI 的组件快照
            const comp = resolveRetailPricingComponent(priceInput);
            if (!comp) return;
            const size = comp.props.size || 1; // 修正：在回调中获取 size

            // 3. 设置价格 (触发 React State 异步更新)
            setInput(priceInput, bestPrice.toFixed(2));

            // 4. 更新显示 UI
            const hourlyProfit = finalW > 0 ? ((finalTotalProfit / finalW) / size * 3600) : 0;
            updateRetailProfitResult(profitDisplay, finalTotalProfit, hourlyProfit, DM());

            if (btnHourly) {
                btnHourly.textContent = '最大时利润';
                btnHourly.disabled = false;
            }
            if (btnTotal) {
                btnTotal.textContent = '最大总利润';
                btnTotal.disabled = false;
            }

            // 5. 异步校验 (等待 React State 更新)
            setTimeout(() => {
                const currentPriceInput = findPricingInputByTargetKey(targetKey) || priceInput;
                const currentCard = getRetailPricingHost(currentPriceInput);
                const updatedComp = resolveRetailPricingComponent(currentPriceInput);
                if (!updatedComp) return;

                const actualWages = updatedComp.state.wagesTotal;
                const quantityChanged = updatedComp.kind === 'functional' &&
                    Number.isFinite(calculationQuantity) &&
                    Number.isFinite(updatedComp.state.quantity) &&
                    Math.abs(updatedComp.state.quantity - calculationQuantity) > 0.5;
                const wagesChanged = updatedComp.kind === 'legacy' &&
                    Number.isFinite(actualWages) &&
                    Math.abs(calculatedWages - actualWages) > 1;

                if (quantityChanged || wagesChanged) {
                    if (retryCount < 5) {
                        updateRetailStatus(profitDisplay, '修正数量中...', 'busy', DM());

                        // ⚠️ 优先使用 card.doAutoCalc 调用以传递 mode 参数
                        if (typeof currentCard?.doAutoCalc === "function") {
                            currentCard.doAutoCalc(updatedComp, retryCount + 1, mode);
                        } else if (typeof triggerCalculation === "function") {
                            triggerCalculation(updatedComp, targetKey, retryCount + 1, mode);
                        } else {
                            // console.error("triggerCalculation 函数未定义，请确保它在作用域内。");
                        }
                    } else {
                        const nativeStatus = profitDisplay.classList.contains('sc-retail-pricing-status');
                        updateRetailStatus(profitDisplay, '计算偏差过大', 'error', DM());
                        if (!nativeStatus) {
                            showToast("利润计算偏差：建议手动输入具体数量或更新基础数据,依然报错请联系Rabbit House", 'error');
                        }
                    }
                }
            }, comp.kind === 'functional' ? 180 : 100); // 等待 React 更新价格/数量

        };

        function findNativeRetailActionButton(host) {
            const group = host.querySelector('div[role="group"][aria-labelledby^="retail-by-time-"]');
            if (!group) return null;
            const buttons = Array.from(group.querySelectorAll('button'));
            return buttons.find(button => button.textContent.trim().toUpperCase() === 'MAX') ||
                buttons[buttons.length - 1] ||
                null;
        }

        function createRetailPricingButton(label, className, nativeButton) {
            const button = nativeButton ? nativeButton.cloneNode(true) : document.createElement('button');
            button.type = 'button';
            button.className = nativeButton ? `${nativeButton.className} ${className}` : `btn btn-secondary ${className}`;
            button.textContent = label;
            button.disabled = false;
            button.removeAttribute('id');
            button.removeAttribute('aria-label');
            button.removeAttribute('aria-haspopup');
            button.removeAttribute('aria-expanded');
            button.removeAttribute('aria-pressed');
            button.removeAttribute('aria-disabled');
            button.style.textTransform = 'none';
            button.style.whiteSpace = 'nowrap';
            button.style.width = '100%';
            button.style.minWidth = '0';
            return button;
        }

        function getNewRetailPanelMount(priceInput, host) {
            const quantityInput = host.querySelector('input[name="quantity"]');
            if (quantityInput) {
                let quantityPriceRow = priceInput.parentElement;
                while (
                    quantityPriceRow &&
                    quantityPriceRow !== host &&
                    !quantityPriceRow.contains(quantityInput)
                ) {
                    quantityPriceRow = quantityPriceRow.parentElement;
                }
                if (quantityPriceRow && quantityPriceRow !== host) {
                    quantityPriceRow.style.flexWrap = 'wrap';
                    return quantityPriceRow;
                }
            }

            let priceField = null;
            if (priceInput.id) {
                const label = Array.from(host.querySelectorAll('label[for]'))
                    .find(node => node.htmlFor === priceInput.id);
                priceField = label?.closest('div') || null;
            }
            priceField ||= priceInput.parentElement?.parentElement?.parentElement || null;
            const quantityPriceRow = priceField?.parentElement || null;
            return quantityPriceRow || priceField || host;
        }

        function createNewRetailCostInput(priceInput, targetKey) {
            const input = priceInput.cloneNode(false);
            input.id = `${targetKey}-unit-cost`;
            input.name = 'sc-retail-unit-cost';
            input.type = 'number';
            input.value = '';
            input.placeholder = '假设单位成本';
            input.min = '0';
            input.step = '0.01';
            input.autocomplete = 'off';
            input.className = `${priceInput.className || ''} custom-unit-cost-input`.trim();
            Array.from(input.attributes).forEach(attribute => {
                if (attribute.name.startsWith('aria-')) input.removeAttribute(attribute.name);
            });
            input.removeAttribute('aria-invalid');
            input.removeAttribute('aria-describedby');
            input.style.width = '100%';
            input.style.boxSizing = 'border-box';
            return input;
        }

        function formatRetailProfit(value) {
            const number = Number(value);
            if (!Number.isFinite(number)) return '-';
            return number.toLocaleString('zh-CN', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2
            });
        }

        function updateRetailStatus(display, message, type = 'idle', dark = false) {
            if (!display) return;
            if (display.classList.contains('sc-retail-pricing-status')) {
                display.classList.remove('sc-retail-pricing-metrics', 'is-idle', 'is-busy', 'is-error', 'is-success');
                display.classList.add('sc-retail-status-message', `is-${type}`);
                display.classList.toggle('sc-retail-status-empty', type === 'idle' || type === 'busy');
                display.textContent = message;
                return;
            }
            display.textContent = message;
            display.style.background = type === 'error' ? '#f44336' : type === 'success' ? '#4CAF50' : type === 'busy' ? '#2196F3' : (dark ? '#555' : '#e0e0e0');
            display.style.color = type === 'idle' ? (dark ? '#fff' : '#333') : 'white';
            display.style.fontWeight = type === 'idle' ? 'normal' : 'bold';
        }

        function updateRetailProfitResult(display, totalProfit, hourlyProfit, dark = false) {
            if (!display) return;
            if (display.classList.contains('sc-retail-pricing-status')) {
                display.classList.remove(
                    'sc-retail-status-message',
                    'sc-retail-status-empty',
                    'is-idle',
                    'is-busy',
                    'is-error',
                    'is-success'
                );
                display.classList.add('sc-retail-pricing-metrics', 'is-success');
                display.innerHTML = `
                    <div class="sc-retail-pricing-metric">
                        <span>总利润</span>
                        <strong${totalProfit < 0 ? ' class="is-negative"' : ''}>${formatRetailProfit(totalProfit)}</strong>
                    </div>
                    <div class="sc-retail-pricing-metric">
                        <span>每级时利润</span>
                        <strong${hourlyProfit < 0 ? ' class="is-negative"' : ''}>${formatRetailProfit(hourlyProfit)}</strong>
                    </div>
                `;
                return;
            }
            display.innerHTML = `
                <div>总利润: ${totalProfit.toFixed(2)}</div>
                <div style="margin-top:2px;">每级时利润: ${hourlyProfit.toFixed(2)}</div>
            `;
            display.style.background = '#4CAF50';
            display.style.color = 'white';
            display.style.fontWeight = 'bold';
        }

        // 主功能
        function initAutoPricing() {
            try {
                const buttonConfig = getRetailStoreButtonConfig();
                if (!buttonConfig.enabled) {
                    refreshAutoPricingButtons();
                    return;
                }
                ensureRetailStoreButtonStyles();

                const processedHosts = new Set();
                document.querySelectorAll('input[name="price"]').forEach((priceInput, index) => {
                    const card = getRetailPricingHost(priceInput);
                    if (!card || processedHosts.has(card)) return;
                    processedHosts.add(card);

                    const existingPanel = card.querySelector('.sc-retail-store-button-container');
                    const inputId = priceInput.id || '';
                    if (
                        card.dataset.autoPricingAdded &&
                        existingPanel &&
                        card.dataset.scRetailPricingInputId === inputId
                    ) {
                        return;
                    }
                    if (existingPanel) {
                        existingPanel.remove();
                    }
                    if (card.dataset.autoPricingAdded) delete card.dataset.autoPricingAdded;

                    const isNewUI = isNewRetailPricingHost(priceInput, card);
                    const targetKey = getRetailPricingTargetKey(priceInput, card);
                    const nativeButton = isNewUI ? findNativeRetailActionButton(card) : null;
                    const btnContainer = document.createElement('div');
                    btnContainer.className = `sc-retail-store-button-container${isNewUI ? ' sc-retail-pricing-native' : ''}`;
                    btnContainer.dataset.layout = isNewUI ? 'native' : 'legacy';
                    if (!isNewUI) {
                        btnContainer.style = 'display:flex;flex-direction:column;gap:4px;margin-top:5px;';
                    }

                    const buttonRow = document.createElement('div');
                    buttonRow.className = 'sc-retail-store-button-row';
                    if (!isNewUI) {
                        buttonRow.style = 'display:flex;flex-direction:column;gap:4px;width:100%;';
                    }

                    const btnHourly = createRetailPricingButton('最大时利润', 'btn-max-hourly-profit', nativeButton);
                    const btnTotal = createRetailPricingButton('最大总利润', 'btn-max-total-profit', nativeButton);
                    if (!isNewUI) {
                        btnHourly.style.cssText = 'background:#2196F3;color:white;border:none;padding:5px 10px;border-radius:4px;cursor:pointer;font-size:13px;width:100%;';
                        btnTotal.style.cssText = 'background:#e91e63;color:white;border:none;padding:5px 10px;border-radius:4px;cursor:pointer;font-size:13px;width:100%;';
                    }
                    buttonRow.appendChild(btnHourly);
                    buttonRow.appendChild(btnTotal);

                    const d = DM();
                    const profitDisplay = document.createElement('div');
                    profitDisplay.className = `auto-profit-display${isNewUI ? ' sc-retail-pricing-status sc-retail-status-message is-idle sc-retail-status-empty' : ''}`;
                    profitDisplay.textContent = isNewUI ? '' : '等待计算...';
                    if (isNewUI) {
                        const surface = d ? 'rgba(0,0,0,.18)' : 'rgba(0,0,0,.035)';
                        const border = d ? 'rgba(255,255,255,.17)' : 'rgba(0,0,0,.16)';
                        const muted = d ? 'rgba(255,255,255,.62)' : 'rgba(0,0,0,.56)';
                        btnContainer.style.setProperty('--sc-retail-surface', surface);
                        btnContainer.style.setProperty('--sc-retail-border', border);
                        btnContainer.style.setProperty('--sc-retail-muted', muted);
                        btnContainer.style.setProperty('--sc-retail-text', d ? '#f1f1f1' : '#242424');
                        btnContainer.style.setProperty('--sc-retail-positive', d ? '#79d68a' : '#2e7d3a');
                        btnContainer.style.setProperty('--sc-retail-negative', d ? '#ff8a80' : '#b42318');
                        btnContainer.style.setProperty('--sc-retail-busy', d ? '#74b7ff' : '#1769aa');
                    } else {
                        profitDisplay.style = `font-size:14px;color:${d ? '#fff' : '#333'};background:${d ? '#555' : '#e0e0e0'};padding:4px 8px;text-align:center;border-radius:4px;`;
                    }

                    const customCostInput = isNewUI
                        ? createNewRetailCostInput(priceInput, targetKey)
                        : document.createElement('input');
                    if (!isNewUI) {
                        customCostInput.type = 'number';
                        customCostInput.className = 'custom-unit-cost-input';
                        customCostInput.placeholder = '假设单位成本';
                        customCostInput.min = '0';
                        customCostInput.step = '0.01';
                        customCostInput.style = `width:100%;padding:4px 8px;border:1px solid ${d ? '#555' : '#bbb'};border-radius:4px;background:${d ? '#333' : '#fff'};color:${d ? '#fff' : '#333'};font-size:13px;box-sizing:border-box;`;
                    }
                    let costField = null;
                    if (isNewUI) {
                        costField = document.createElement('label');
                        costField.className = 'sc-retail-cost-field';
                        const costLabel = document.createElement('span');
                        costLabel.textContent = '假设单位成本';
                        costField.append(costLabel, customCostInput);
                    }

                    btnContainer.appendChild(buttonRow);
                    btnContainer.appendChild(profitDisplay);
                    btnContainer.appendChild(costField || customCostInput);
                    btnHourly.classList.toggle(RETAIL_BUTTON_HIDDEN_CLASS, !buttonConfig.hourly);
                    btnTotal.classList.toggle(RETAIL_BUTTON_HIDDEN_CLASS, !buttonConfig.total);
                    customCostInput.classList.toggle(RETAIL_BUTTON_HIDDEN_CLASS, !buttonConfig.unitCost);
                    costField?.classList.toggle(RETAIL_BUTTON_HIDDEN_CLASS, !buttonConfig.unitCost);
                    btnContainer.classList.toggle(RETAIL_BUTTON_HIDDEN_CLASS, !buttonConfig.hourly && !buttonConfig.total);
                    profitDisplay.classList.toggle(RETAIL_BUTTON_HIDDEN_CLASS, !buttonConfig.hourly && !buttonConfig.total);

                    const resetButtons = () => {
                        btnHourly.textContent = '最大时利润';
                        btnHourly.disabled = false;
                        btnTotal.textContent = '最大总利润';
                        btnTotal.disabled = false;
                    };

                    const setStatus = (message, type = 'idle') => {
                        updateRetailStatus(profitDisplay, message, type, d);
                    };

                    // 记录最新目标，供 Worker 返回和数量修正重试共用。
                    const startCalc = (targetComp, retryIdx = 0, mode = 'hourly') => {
                        const latestComp = resolveRetailPricingComponent(priceInput) || targetComp;
                        if (!latestComp) {
                            setStatus('未找到零售计算数据，请刷新页面后重试', 'error');
                            resetButtons();
                            return;
                        }

                        const rawConstants = localStorage.getItem('SimcompaniesConstantsData');
                        if (!rawConstants) {
                            setStatus('请先在插件菜单更新基础数据', 'error');
                            resetButtons();
                            return;
                        }

                        let constantsData;
                        try {
                            constantsData = JSON.parse(rawConstants);
                        } catch (e) {
                            setStatus('基础数据损坏，请重新更新基础数据', 'error');
                            resetButtons();
                            return;
                        }

                        if (retryIdx === 0) {
                            if (mode === 'hourly') {
                                btnHourly.textContent = '计算中...';
                                btnHourly.disabled = true;
                            } else {
                                btnTotal.textContent = '计算中...';
                                btnTotal.disabled = true;
                            }
                        } else if (mode === 'hourly') {
                            btnHourly.textContent = '修正中...';
                            btnHourly.disabled = true;
                        } else {
                            btnTotal.textContent = '修正中...';
                            btnTotal.disabled = true;
                        }
                        setStatus(retryIdx > 0 ? `修正中(${retryIdx})...` : '计算中...', 'busy');

                        const {
                            size, acceleration, economyState, resource, salesModifierWithRecreationBonus,
                            skillCMO, skillCOO, saturation, administrationOverhead, wages, buildingKind, forceQuality, weather = null
                        } = latestComp.props;
                        const { cogs: originalCogs, quality, quantity } = latestComp.state;
                        const quantityValue = Number(quantity);
                        const customUnitCost = getRetailStoreButtonConfig().unitCost ? (parseFloat(customCostInput.value) || 0) : 0;
                        const cogs = customUnitCost > 0 ? customUnitCost * quantityValue : Number(originalCogs);
                        if (!Number.isFinite(quantityValue) || quantityValue <= 0 || !Number.isFinite(cogs)) {
                            setStatus('请先输入有效数量和库存成本', 'error');
                            resetButtons();
                            return;
                        }

                        const v = (salesModifierWithRecreationBonus || 0) + Math.floor((skillCMO || 0) / 3);
                        const b = Ul(administrationOverhead, skillCOO);

                        profitWorker.postMessage({
                            lwe: constantsData.retailInfo, zn: constantsData.data,
                            size, acceleration, economyState, resource, salesModifierWithRecreationBonus,
                            skillCMO, skillCOO, saturation, administrationOverhead, wages, buildingKind, forceQuality, weather,
                            v, b, cogs, quality, quantity: quantityValue,
                            targetKey,
                            retryCount: retryIdx,
                            SCXXCS, PROFIT_PER_BUILDING_LEVEL, RETAIL_ADJUSTMENT,
                            calcMode: mode
                        });
                    };

                    btnHourly.onclick = (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        startCalc(null, 0, 'hourly');
                    };
                    btnTotal.onclick = (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        startCalc(null, 0, 'total');
                    };

                    card.doAutoCalc = startCalc;
                    if (isNewUI) {
                        getNewRetailPanelMount(priceInput, card).appendChild(btnContainer);
                    } else {
                        priceInput.parentNode.insertBefore(btnContainer, priceInput.nextSibling);
                    }
                    card.dataset.autoPricingAdded = 'true';
                });
                refreshAutoPricingButtons();
            } catch (err) {
                console.warn('[零售定价] 初始化失败', err);
            }
        }

        window.initAutoPricing = initAutoPricing;

        // 启动观察器，只在商品卡片变化时运行自动定价逻辑
        function observeCardsForAutoPricing() {
            // 防抖计时器
            let debounceTimer;
            let lateCheckTimer; // 延迟二次检查，捕获 React 异步渲染的卡片

            // 目标容器 - 改为更具体的容器选择器（如果能确定的话）
            const targetNode = document.body; // 或者更具体的容器如 '#shop-container'

            // 优化后的观察器配置
            const observer = new MutationObserver((mutationsList) => {
                // 使用防抖避免频繁触发
                clearTimeout(debounceTimer);
                clearTimeout(lateCheckTimer);
                debounceTimer = setTimeout(() => {
                    const hasRelevantChanges = mutationsList.some(mutation => {
                        if (mutation.type !== 'childList') return false;
                        const hasAddedCard = mutation.addedNodes.length > 0 &&
                            Array.from(mutation.addedNodes).some(node => {
                                return node.nodeType === 1 &&
                                    (
                                        node.matches(`${LEGACY_RETAIL_CARD_SELECTOR}, ${NEW_RETAIL_ROW_SELECTOR}, ${NEW_RETAIL_PRICE_SELECTOR}`) ||
                                        node.querySelector(`${LEGACY_RETAIL_CARD_SELECTOR}, ${NEW_RETAIL_ROW_SELECTOR}, ${NEW_RETAIL_PRICE_SELECTOR}`)
                                    );
                            });
                        if (hasAddedCard) return true;

                        const target = mutation.target.nodeType === 1
                            ? mutation.target
                            : mutation.target.parentElement;
                        const host = target?.closest?.(`${LEGACY_RETAIL_CARD_SELECTOR}, ${NEW_RETAIL_ROW_SELECTOR}`);
                        return Boolean(
                            host &&
                            host.querySelector('input[name="price"]') &&
                            !host.querySelector('.sc-retail-store-button-container')
                        );
                    });

                    if (hasRelevantChanges) {
                        initAutoPricing();
                        // 追加延迟二次检查：React 组件可能分批次渲染，
                        // 首次检查时部分卡片可能尚未挂载到 DOM
                        lateCheckTimer = setTimeout(() => {
                            initAutoPricing();
                        }, 500);
                    }
                }, 100); // 100ms防抖延迟
            });

            // 优化观察配置
            observer.observe(targetNode, {
                childList: true,   // 观察直接子节点的添加/删除
                subtree: true,     // 观察所有后代节点
                attributes: false, // 不需要观察属性变化
                characterData: false // 不需要观察文本变化
            });

            // 初始执行 + 轮询双保险
            function ensureInputsLoaded() {
                let tries = 0;
                const timer = setInterval(() => {
                    const inputs = document.querySelectorAll('input[name="price"]');
                    if (inputs.length > 0 || tries > 50) { // 最多等5秒
                        clearInterval(timer);
                        if (inputs.length > 0) {
                            initAutoPricing();
                        }
                    }
                    tries++;
                }, 100);
            }

            requestAnimationFrame(() => {
                ensureInputsLoaded(); // 启动轮询检测
            });
        }

        if (typeof window.isPageModuleEnabled === 'function' && window.isPageModuleEnabled('autoPricing')) {
            observeCardsForAutoPricing();
        }
    })();

    // ======================
    // 模块7：交易所计算时利润 使用SimcompaniesRetailCalculation_{realmId} SimcompaniesConstantsData

    // ======================
    // 模块8：合同计算时利润 使用SimcompaniesRetailCalculation_{realmId} SimcompaniesConstantsData
    // ======================

    // ======================
    // 模块9：判断当前页面 (已抽离至 src/features/pageObserver.js，依赖桥接)
    // ======================
    // 模块10：自动或定时更新数据 SimcompaniesConstantsData SimcompaniesRetailCalculation超过一小时就更新
    // 只在打开新标签页和切换领域是才会判断时间更新 更新数据无锁
    // ======================
    // 使用 MutationObserver 监听 DOM 变化并提取 realmId


    // ConstantsAutoUpdater 和 RegionAutoUpdater 已抽离至 src/features/autoUpdaters.js
    // 首先执行 ConstantsAutoUpdater 的检查和更新
    ConstantsAutoUpdater.checkAndUpdate();

    // 然后执行 RegionAutoUpdater 的检查和更新
    setTimeout(() => {
        RegionAutoUpdater.checkAndUpdate(getRealmIdFromLink());
    }, 3000);

    // 每分钟检查一次领域数据是否需要更新（不需要时只做本地时间判断，不发请求）
    const regionUpdateTimer = setInterval(() => {
        RegionAutoUpdater.checkAndUpdate(getRealmIdFromLink());
    }, 60 * 1000);
    window.addEventListener('pagehide', () => clearInterval(regionUpdateTimer), { once: true });

    // ======================
    // 模块11：计算预测剩余量
    // ======================
    (function () {

        // 计算入口函数（可被按钮触发调用）
        async function calculateAllDecayResources() {
            try {
                const realmId = getRealmIdFromLink();
                const regionKey = `SimcompaniesRetailCalculation_${realmId}`;
                const SRC = JSON.parse(localStorage.getItem(regionKey));
                if (!SRC || !SRC.companyId) {
                    console.warn("[库存模块] 未找到 companyId，无法发起请求");
                    return;
                }

                const url = `https://www.simcompanies.com/api/v3/resources/${SRC.companyId}/`;
                const response = await fetch(url, Network.getRequestOptions(url));
                const data = await response.json();
                const now = Date.now();

                const workerCode = `
                self.onmessage = function(e) {
                  const { data, now, companyId } = e.data;

                  function fo(entry, t) {
                    const n = Date.parse(entry.datetime);
                    const a = Math.abs(t - n);
                    const o = Math.round(a / (1e3 * 60) / 4) * 4 / 60;
                    return Math.floor(entry.amount * Math.pow(1 - 0.05, o));
                  }

                  function alignTimeToOriginalSeconds(originalTimeStr, nowTimestamp) {
                    const originalDate = new Date(originalTimeStr);
                    const nowDate = new Date(nowTimestamp);
                    const originalSeconds = originalDate.getSeconds();
                    const originalMilliseconds = originalDate.getMilliseconds();
                    const alignedDate = new Date(nowDate);
                    alignedDate.setSeconds(originalSeconds, originalMilliseconds);
                    if (alignedDate.getTime() > nowTimestamp) {
                      alignedDate.setMinutes(alignedDate.getMinutes() - 1);
                    }
                    return alignedDate.getTime();
                  }

                  function formatLocalDateSimple(date) {
                    const pad = (n) => String(n).padStart(2, '0');
                    return \`\${pad(date.getMonth() + 1)}-\${pad(date.getDate())} \${pad(date.getHours())}:\${pad(date.getMinutes())}:\${pad(Math.floor(date.getSeconds()))}\`;
                  }

                  function calculate(entry) {
                    const decayTime = Date.parse(entry.datetime);
                    const quantity = entry.amount;
                    const totalCost = Object.values(entry.cost || {}).reduce((sum, v) => sum + (typeof v === 'number' ? v : 0), 0);
                    let lastAmount = fo(entry, now);
                    const results = [];
                    let currentTime = alignTimeToOriginalSeconds(entry.datetime, now);

                    for (; currentTime < decayTime + 8760 * 60 * 60 * 1000; currentTime += 1000) {
                      const diff = Math.abs(currentTime - decayTime);
                      const cycleCount = Math.round(diff / (1000 * 60) / 4) * 4 / 60;
                      const amount = Math.floor(quantity * Math.pow(1 - 0.05, cycleCount));
                      if (amount !== lastAmount) {
                        const dateStr = formatLocalDateSimple(new Date(currentTime));
                        const unitCost = amount === 0 ? Infinity : Number((totalCost / amount).toFixed(3));
                        results.push({
                          time: dateStr,
                          amount,
                          unitCost
                        });
                        lastAmount = amount;
                        if (amount === 0) break;
                      }
                    }

                    return {
                      kind: entry.kind,
                      quality: entry.quality,
                      result: results
                    };
                  }

                  const output = {};
                  for (const entry of data) {
                    if ([153, 154].includes(entry.kind)) {
                      if (!output[entry.kind]) output[entry.kind] = {};
                      if (!output[entry.kind][entry.quality]) {
                        output[entry.kind][entry.quality] = calculate(entry);
                      }
                    }
                  }

                  self.postMessage({ companyId, output });
                };
              `;

                const blob = new Blob([workerCode], { type: 'application/javascript' });
                const worker = new Worker(URL.createObjectURL(blob));

                worker.onmessage = function (e) {
                    const { companyId, output } = e.data;
                    const key = `wareHouse-${companyId}`;
                    localStorage.setItem(key, JSON.stringify(output));
                    window.dispatchEvent(new Event('warehouse-updated'));
                    //console.log(`[📦资源剩余量已计算] ${key}`, output);
                };

                worker.postMessage({ data, now, companyId: SRC.companyId });

            } catch (e) {
                console.error("[库存模块] 处理失败：", e);
            }
        }

        async function calculateContractsOutgoing() {
            try {
                const realmId = getRealmIdFromLink();
                const regionKey = `SimcompaniesRetailCalculation_${realmId}`;
                const SRC = JSON.parse(localStorage.getItem(regionKey));
                if (!SRC || !SRC.companyId) {
                    console.warn("[合同模块] 未找到 companyId，无法发起请求");
                    return;
                }

                const url = `https://www.simcompanies.com/api/v2/contracts-outgoing/`;
                const response = await fetch(url, Network.getRequestOptions(url));
                const data = await response.json();
                const now = Date.now();

                const workerCode = `
                self.onmessage = function(e) {
                  const { data, now, companyId } = e.data;

                  function fo(entry, t) {
                    const n = Date.parse(entry.datetime);
                    const a = Math.abs(t - n);
                    const o = Math.round(a / (1e3 * 60) / 4) * 4 / 60;
                    return Math.floor(entry.quantity * Math.pow(1 - 0.05, o));
                  }

                  function alignTimeToOriginalSeconds(originalTimeStr, nowTimestamp) {
                    const originalDate = new Date(originalTimeStr);
                    const nowDate = new Date(nowTimestamp);
                    const originalSeconds = originalDate.getSeconds();
                    const originalMilliseconds = originalDate.getMilliseconds();
                    const alignedDate = new Date(nowDate);
                    alignedDate.setSeconds(originalSeconds, originalMilliseconds);
                    if (alignedDate.getTime() > nowTimestamp) {
                      alignedDate.setMinutes(alignedDate.getMinutes() - 1);
                    }
                    return alignedDate.getTime();
                  }

                  function formatLocalDateSimple(date) {
                    const pad = (n) => String(n).padStart(2, '0');
                    return \`\${pad(date.getMonth() + 1)}-\${pad(date.getDate())} \${pad(date.getHours())}:\${pad(date.getMinutes())}:\${pad(Math.floor(date.getSeconds()))}\`;
                  }

                  function calculate(entry) {
                    const decayTime = Date.parse(entry.datetime);
                    const quantity = entry.quantity;
                    let lastAmount = fo(entry, now);
                    const results = [];
                    let currentTime = alignTimeToOriginalSeconds(entry.datetime, now);

                    for (; currentTime < decayTime + 8760 * 60 * 60 * 1000; currentTime += 1000) {
                      const diff = Math.abs(currentTime - decayTime);
                      const cycleCount = Math.round(diff / (1000 * 60) / 4) * 4 / 60;
                      const amount = Math.floor(quantity * Math.pow(1 - 0.05, cycleCount));
                      if (amount !== lastAmount) {
                        const dateStr = formatLocalDateSimple(new Date(currentTime));
                        results.push({
                          time: dateStr,
                          amount,
                        });
                        lastAmount = amount;
                        if (amount === 0) break;
                      }
                    }

                    return {
                      kind: entry.kind,
                      buyer: entry.buyer.company,
                      quality: entry.quality,
                      quantity: entry.quantity,
                      price: entry.price,
                      datetime: entry.datetime,
                      rawTime: decayTime,
                      result: results
                    };
                  }

                  const output = {};
                  for (const entry of data) {
                    if ([153, 154].includes(entry.kind) && entry.datetime) {
                        if (!output[entry.kind]) output[entry.kind] = {};
                        if (!output[entry.kind][entry.buyer.company]) output[entry.kind][entry.buyer.company] = [];
                        output[entry.kind][entry.buyer.company].push(calculate(entry));
                    }
                  }

                  self.postMessage({ companyId, output });
                };
              `;

                const blob = new Blob([workerCode], { type: 'application/javascript' });
                const worker = new Worker(URL.createObjectURL(blob));

                worker.onmessage = function (e) {
                    const { companyId, output } = e.data;
                    const key = `contractsOutgoing-${companyId}`;
                    localStorage.setItem(key, JSON.stringify(output));
                    window.dispatchEvent(new Event('contractsOutgoing-updated'));
                    //console.log(`[📦合同剩余量已计算] ${key}`, output);
                };

                worker.postMessage({ data, now, companyId: SRC.companyId });

            } catch (e) {
                console.error("[合同模块] 处理失败：", e);
            }
        }

        async function calculateContractsIncoming() {
            try {
                const realmId = getRealmIdFromLink();
                const regionKey = `SimcompaniesRetailCalculation_${realmId}`;
                const SRC = JSON.parse(localStorage.getItem(regionKey));
                if (!SRC || !SRC.companyId) {
                    console.warn("[合同模块] 未找到 companyId，无法发起请求");
                    return;
                }

                const url = `https://www.simcompanies.com/api/v2/contracts-incoming/`;
                const response = await fetch(url, Network.getRequestOptions(url));
                const json = await response.json();
                const data = json.incomingContracts;
                const now = Date.now();

                const workerCode = `
                self.onmessage = function(e) {
                  const { data, now, companyId } = e.data;

                  function fo(entry, t) {
                    const n = Date.parse(entry.datetime);
                    const a = Math.abs(t - n);
                    const o = Math.round(a / (1e3 * 60) / 4) * 4 / 60;
                    return Math.floor(entry.quantity * Math.pow(1 - 0.05, o));
                  }

                  function alignTimeToOriginalSeconds(originalTimeStr, nowTimestamp) {
                    const originalDate = new Date(originalTimeStr);
                    const nowDate = new Date(nowTimestamp);
                    const originalSeconds = originalDate.getSeconds();
                    const originalMilliseconds = originalDate.getMilliseconds();
                    const alignedDate = new Date(nowDate);
                    alignedDate.setSeconds(originalSeconds, originalMilliseconds);
                    if (alignedDate.getTime() > nowTimestamp) {
                      alignedDate.setMinutes(alignedDate.getMinutes() - 1);
                    }
                    return alignedDate.getTime();
                  }

                  function formatLocalDateSimple(date) {
                    const pad = (n) => String(n).padStart(2, '0');
                    return \`\${pad(date.getMonth() + 1)}-\${pad(date.getDate())} \${pad(date.getHours())}:\${pad(date.getMinutes())}:\${pad(Math.floor(date.getSeconds()))}\`;
                  }

                  function calculate(entry) {
                    const decayTime = Date.parse(entry.datetime);
                    const quantity = entry.quantity;
                    let lastAmount = fo(entry, now);
                    const results = [];
                    let currentTime = alignTimeToOriginalSeconds(entry.datetime, now);

                    for (; currentTime < decayTime + 8760 * 60 * 60 * 1000; currentTime += 1000) {
                      const diff = Math.abs(currentTime - decayTime);
                      const cycleCount = Math.round(diff / (1000 * 60) / 4) * 4 / 60;
                      const amount = Math.floor(quantity * Math.pow(1 - 0.05, cycleCount));
                      if (amount !== lastAmount) {
                        const dateStr = formatLocalDateSimple(new Date(currentTime));
                        results.push({
                          time: dateStr,
                          amount,
                        });
                        lastAmount = amount;
                        if (amount === 0) break;
                      }
                    }

                    return {
                        kind: entry.kind,
                        seller: entry.seller.company,
                        quality: entry.quality,
                        quantity: entry.quantity,
                        price: entry.price,
                        datetime: entry.datetime,
                        rawTime: decayTime,
                        result: results
                      };
                  }

                  const output = {};
                  for (const entry of data) {
                    if ([153, 154].includes(entry.kind) && entry.datetime) {
                        if (!output[entry.kind]) output[entry.kind] = {};
                        if (!output[entry.kind][entry.buyer.company]) output[entry.kind][entry.buyer.company] = [];
                        output[entry.kind][entry.buyer.company].push(calculate(entry));
                    }
                  }

                  self.postMessage({ companyId, output });
                };
              `;

                const blob = new Blob([workerCode], { type: 'application/javascript' });
                const worker = new Worker(URL.createObjectURL(blob));

                worker.onmessage = function (e) {
                    const { companyId, output } = e.data;
                    const key = `contractsIncoming-${companyId}`;
                    localStorage.setItem(key, JSON.stringify(output));
                    window.dispatchEvent(new Event('contractsIncoming-updated'));
                };

                worker.postMessage({ data, now, companyId: SRC.companyId });

            } catch (e) {
                console.error("[合同模块] 处理失败：", e);
            }
        }

        async function calculateMarket() {
            try {
                const realmId = getRealmIdFromLink();
                const regionKey = `SimcompaniesRetailCalculation_${realmId}`;
                const SRC = JSON.parse(localStorage.getItem(regionKey));
                if (!SRC || !SRC.companyId) {
                    console.warn("[市场模块] 未找到 companyId，无法发起请求");
                    return;
                }

                const url = `https://www.simcompanies.com/api/v2/companies/${SRC.companyId}/market-orders/`;
                const response = await fetch(url, Network.getRequestOptions(url));
                const data = await response.json();
                const now = Date.now();

                const workerCode = `
                self.onmessage = function(e) {
                  const { data, now, companyId } = e.data;

                  function fo(entry, t) {
                    const n = Date.parse(entry.datetimeDecayUpdated);
                    const a = Math.abs(t - n);
                    const o = Math.round(a / (1e3 * 60) / 4) * 4 / 60;
                    return Math.floor(entry.quantity * Math.pow(1 - 0.05, o));
                  }

                  function alignTimeToOriginalSeconds(originalTimeStr, nowTimestamp) {
                    const originalDate = new Date(originalTimeStr);
                    const nowDate = new Date(nowTimestamp);
                    const originalSeconds = originalDate.getSeconds();
                    const originalMilliseconds = originalDate.getMilliseconds();
                    const alignedDate = new Date(nowDate);
                    alignedDate.setSeconds(originalSeconds, originalMilliseconds);
                    if (alignedDate.getTime() > nowTimestamp) {
                      alignedDate.setMinutes(alignedDate.getMinutes() - 1);
                    }
                    return alignedDate.getTime();
                  }

                  function formatLocalDateSimple(date) {
                    const pad = (n) => String(n).padStart(2, '0');
                    return \`\${pad(date.getMonth() + 1)}-\${pad(date.getDate())} \${pad(date.getHours())}:\${pad(date.getMinutes())}:\${pad(Math.floor(date.getSeconds()))}\`;
                  }

                  function calculate(entry) {
                    const decayTime = Date.parse(entry.datetimeDecayUpdated);
                    const quantity = entry.quantity;
                    let lastAmount = fo(entry, now);
                    const results = [];
                    let currentTime = alignTimeToOriginalSeconds(entry.datetimeDecayUpdated, now);

                    for (; currentTime < decayTime + 8760 * 60 * 60 * 1000; currentTime += 1000) {
                      const diff = Math.abs(currentTime - decayTime);
                      const cycleCount = Math.round(diff / (1000 * 60) / 4) * 4 / 60;
                      const amount = Math.floor(quantity * Math.pow(1 - 0.05, cycleCount));
                      if (amount !== lastAmount) {
                        const dateStr = formatLocalDateSimple(new Date(currentTime));
                        results.push({
                          time: dateStr,
                          amount,
                        });
                        lastAmount = amount;
                        if (amount === 0) break;
                      }
                    }

                    return {
                      kind: entry.kind,
                      quality: entry.quality,
                      price: entry.price,
                      result: results
                    };
                  }

                  const output = {};
                  for (const entry of data) {
                    if ([153, 154].includes(entry.kind) && entry.datetimeDecayUpdated) {
                      if (!output[entry.kind]) output[entry.kind] = {};
                      if (!output[entry.kind][entry.quality]) output[entry.kind][entry.quality] = {};
                      if (!output[entry.kind][entry.quality][entry.price]) {
                        output[entry.kind][entry.quality][entry.price] = calculate(entry);
                      }
                    }
                  }

                  self.postMessage({ companyId, output });
                };
              `;

                const blob = new Blob([workerCode], { type: 'application/javascript' });
                const worker = new Worker(URL.createObjectURL(blob));

                worker.onmessage = function (e) {
                    const { companyId, output } = e.data;
                    const key = `marketOrders-${companyId}`;
                    localStorage.setItem(key, JSON.stringify(output));
                    window.dispatchEvent(new Event('marketOrders-updated'));
                    //console.log(`[📦市场剩余量已计算] ${key}`, output);
                };

                worker.postMessage({ data, now, companyId: SRC.companyId });

            } catch (e) {
                console.error("[市场模块] 处理失败：", e);
            }
        }

        async function calculateAll() {
            await calculateAllDecayResources();
            await calculateContractsOutgoing();
            await calculateContractsIncoming();
            await calculateMarket();
        }

        // 暴露到 window 供外部按钮调用
        window.calculateAll = calculateAll;
    })();

    // ======================
    // 模块12：展示预测剩余量
    // ======================
    const DecayResultViewer = (() => {
        let container, header, content;

        const KIND_NAMES = {
            153: '巧克力冰淇凌',
            154: '苹果冰淇凌',
        };

        const getCurrentCompanyData = () => {
            const realmId = getRealmIdFromLink();
            const regionKey = `SimcompaniesRetailCalculation_${realmId}`;
            const SRC = JSON.parse(localStorage.getItem(regionKey));
            if (!SRC || !SRC.companyId) {
                console.warn("[资源模块] 未找到 companyId，无法展示资源面板");
                return { inventory: [], market: [], contract: [] };
            }

            const inventoryKey = `wareHouse-${SRC.companyId}`;
            const marketKey = `marketOrders-${SRC.companyId}`;
            const contractsOutgoingKey = `contractsOutgoing-${SRC.companyId}`;
            const contractsIncomingKey = `contractsIncoming-${SRC.companyId}`;

            const inventory = [];
            const market = [];
            let contractsOutgoing = {};
            let contractsIncoming = {};

            const rawInventory = localStorage.getItem(inventoryKey);
            if (rawInventory) {
                try {
                    const obj = JSON.parse(rawInventory);
                    for (const kind in obj) {
                        for (const quality in obj[kind]) {
                            inventory.push(obj[kind][quality]);
                        }
                    }
                } catch (e) {
                    console.warn('解析库存数据失败', e);
                }
            }

            const rawMarket = localStorage.getItem(marketKey);
            if (rawMarket) {
                try {
                    const obj = JSON.parse(rawMarket);
                    for (const kind in obj) {
                        for (const quality in obj[kind]) {
                            for (const price in obj[kind][quality]) {
                                market.push(obj[kind][quality][price]);
                            }
                        }
                    }
                } catch (e) {
                    console.warn('解析市场数据失败', e);
                }
            }

            const rawContractsOutgoing = localStorage.getItem(contractsOutgoingKey);
            if (rawContractsOutgoing) {
                try {
                    contractsOutgoing = JSON.parse(rawContractsOutgoing);
                } catch (e) {
                    console.warn('解析出库合同数据失败', e);
                }
            }

            const rawContractsIncoming = localStorage.getItem(contractsIncomingKey);
            if (rawContractsIncoming) {
                try {
                    contractsIncoming = JSON.parse(rawContractsIncoming);
                } catch (e) {
                    console.warn('解析入库合同数据失败', e);
                }
            }

            return { inventory, market, contractsOutgoing, contractsIncoming };
        };

        const getDataFromStorage = () => {
            const data = getCurrentCompanyData();

            return data;
        };

        const formatSimpleDate = (dateStr) => {
            const d = new Date(dateStr);
            const pad = (n) => String(n).padStart(2, '0');
            return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
        };

        const createToggleSection = (title, contentElement, isOpen = true) => {
            const d12t = DM();
            const section = document.createElement("div");
            section.style.marginBottom = '8px';

            const header = document.createElement("div");
            header.textContent = (isOpen ? '▼ ' : '▶ ') + title;
            header.style.cssText = `cursor:pointer;font-weight:bold;padding:6px;background:${d12t ? '#444' : '#e8e8e8'};border-radius:4px;user-select:none;color:${d12t ? 'white' : '#333'};`;
            header.addEventListener("click", () => {
                const isHidden = contentElement.style.display === "none";
                contentElement.style.display = isHidden ? "block" : "none";
                header.textContent = (isHidden ? '▼ ' : '▶ ') + title;
            });

            section.appendChild(header);
            section.appendChild(contentElement);
            contentElement.style.display = isOpen ? "block" : "none";
            return section;
        };

        const renderResult = () => {
            const data = getDataFromStorage();
            content.innerHTML = ''; // 清空内容

            content.appendChild(makeInventorySection("📦 库存数据", data.inventory));
            content.appendChild(makecontractsOutgoingSection("📦 出库合同", data.contractsOutgoing));
            content.appendChild(makeContractsIncomingSection("📦 入库合同", data.contractsIncoming));
            content.appendChild(makeMarketSection("📦 市场订单", data.market));
        };

        function makeInventorySection(label, items) {
            const containerDiv = document.createElement("div");
            if (items.length === 0) {
                const msg = document.createElement("div");
                msg.textContent = "暂无数据。";
                msg.style.padding = "5px 10px";
                containerDiv.appendChild(msg);
                return createToggleSection(label, containerDiv, false);
            }

            const groupedByKind = {};
            items.forEach(item => {
                if (!groupedByKind[item.kind]) groupedByKind[item.kind] = [];
                groupedByKind[item.kind].push(item);
            });

            for (const kind in groupedByKind) {
                const kindName = KIND_NAMES[kind] || `种类 ${kind}`;
                const kindContent = document.createElement("div");
                kindContent.style.paddingLeft = "12px";

                const groupedByQuality = {};
                groupedByKind[kind].forEach(item => {
                    if (!groupedByQuality[item.quality]) groupedByQuality[item.quality] = [];
                    groupedByQuality[item.quality].push(item);
                });

                for (const quality in groupedByQuality) {
                    const qualityContent = document.createElement("div");
                    qualityContent.style.paddingLeft = "16px";

                    const headerRow = document.createElement('div');
                    headerRow.style.fontWeight = 'bold';
                    headerRow.style.display = 'flex';
                    headerRow.style.gap = '16px';
                    headerRow.style.padding = '2px 0';
                    headerRow.innerHTML = `<div style="flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">剩余量</div><div style="flex:1.3; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">达成时间</div><div style="flex:0.8; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">单位成本</div>`;
                    qualityContent.appendChild(headerRow);

                    const allDecayArrays = groupedByQuality[quality].flatMap(i => i.futureDecayArray || i.result || []);

                    if (allDecayArrays.length === 0) {
                        const row = document.createElement("div");
                        row.style.display = "flex";
                        row.style.gap = "16px";
                        row.style.padding = "1px 0";
                        row.innerHTML = `
                            <div style="flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">已全部衰减</div>
                            <div style="flex:1.3; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">-</div>
                            <div style="flex:0.8; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">∞</div>
                        `;
                        qualityContent.appendChild(row);
                    } else {
                        allDecayArrays.forEach(({ amount, time, unitCost }) => {
                            const row = document.createElement("div");
                            row.style.display = "flex";
                            row.style.gap = "16px";
                            row.style.padding = "1px 0";
                            row.innerHTML = `
                                <div style="flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${amount}</div>
                                <div style="flex:1.3; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${time}</div>
                                <div style="flex:0.8; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${unitCost === Infinity
                                    ? '∞'
                                    : (typeof unitCost === 'number' ? unitCost.toFixed(3) : '∞')
                                }</div>
                            `;
                            qualityContent.appendChild(row);
                        });
                    }

                    kindContent.appendChild(createToggleSection(`品质 ${quality}`, qualityContent, false));
                }

                containerDiv.appendChild(createToggleSection(kindName, kindContent, true));
            }

            return createToggleSection(label, containerDiv, true);
        }

        function makecontractsOutgoingSection(label, contractsData) {
            const container = document.createElement("div");

            if (!contractsData || Object.keys(contractsData).length === 0) {
                const msg = document.createElement("div");
                msg.textContent = "暂无数据。";
                msg.style.padding = "5px 10px";
                container.appendChild(msg);
                return createToggleSection(label, container, false);
            }

            for (const kind in contractsData) {
                const kindName = KIND_NAMES[kind] || `种类 ${kind}`;
                const kindContent = document.createElement("div");
                kindContent.style.paddingLeft = "12px";

                for (const buyer in contractsData[kind]) {
                    const buyerContent = document.createElement("div");
                    buyerContent.style.paddingLeft = "16px";

                    const sortedContracts = contractsData[kind][buyer].slice().sort((a, b) => {
                        return Date.parse(a.datetime) - Date.parse(b.datetime);
                    });

                    sortedContracts.forEach((contract, idx) => {
                        const contractContent = document.createElement("div");
                        contractContent.style.paddingLeft = "16px";
                        contractContent.style.marginBottom = "4px";

                        const headerRow = document.createElement('div');
                        headerRow.style.fontWeight = 'bold';
                        headerRow.style.display = 'flex';
                        headerRow.style.gap = '12px';
                        headerRow.style.padding = '2px 0';
                        headerRow.innerHTML = `
                            <div style="flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">剩余量</div>
                            <div style="flex:1.5; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">达成时间</div>
                        `;
                        contractContent.appendChild(headerRow);

                        if (!contract.result || contract.result.length === 0) {
                            const row = document.createElement("div");
                            row.textContent = "已全部衰减";
                            row.style.padding = "2px 0 2px 10px";
                            contractContent.appendChild(row);
                        } else {
                            contract.result.forEach(({ amount, time }) => {
                                const row = document.createElement("div");
                                row.style.display = "flex";
                                row.style.gap = "12px";
                                row.style.padding = "1px 0";
                                row.innerHTML = `
                                    <div style="flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${amount}</div>
                                    <div style="flex:1.5; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${time}</div>
                                `;
                                contractContent.appendChild(row);
                            });
                        }

                        buyerContent.appendChild(createToggleSection(
                            `品质 Q${contract.quality}｜数量 ${contract.quantity}｜单价 $${contract.price}｜发出 ${new Date(contract.datetime).toLocaleString(undefined, {
                                month: '2-digit',
                                day: '2-digit',
                                hour: '2-digit',
                                minute: '2-digit',
                            })}`,
                            contractContent,
                            false
                        ));
                    });

                    kindContent.appendChild(createToggleSection(`买方公司 ${buyer}`, buyerContent, true));
                }

                container.appendChild(createToggleSection(kindName, kindContent, true));
            }

            return createToggleSection(label, container, true);
        }

        function makeContractsIncomingSection(label, contractsData) {
            const container = document.createElement("div");

            if (!contractsData || Object.keys(contractsData).length === 0) {
                const msg = document.createElement("div");
                msg.textContent = "暂无数据。";
                msg.style.padding = "5px 10px";
                container.appendChild(msg);
                return createToggleSection(label, container, false);
            }

            for (const kind in contractsData) {
                const kindName = KIND_NAMES[kind] || `种类 ${kind}`;
                const kindContent = document.createElement("div");
                kindContent.style.paddingLeft = "12px";

                for (const seller in contractsData[kind]) {
                    const sellerContent = document.createElement("div");
                    sellerContent.style.paddingLeft = "16px";

                    const sortedContracts = contractsData[kind][seller].slice().sort((a, b) => {
                        return Date.parse(a.datetime) - Date.parse(b.datetime);
                    });

                    sortedContracts.forEach((contract, idx) => {
                        const contractContent = document.createElement("div");
                        contractContent.style.paddingLeft = "16px";
                        contractContent.style.marginBottom = "4px";

                        const headerRow = document.createElement('div');
                        headerRow.style.fontWeight = 'bold';
                        headerRow.style.display = 'flex';
                        headerRow.style.gap = '12px';
                        headerRow.style.padding = '2px 0';
                        headerRow.innerHTML = `
                            <div style="flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">剩余量</div>
                            <div style="flex:1.5; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">达成时间</div>
                        `;
                        contractContent.appendChild(headerRow);

                        if (!contract.result || contract.result.length === 0) {
                            const row = document.createElement("div");
                            row.textContent = "已全部衰减";
                            row.style.padding = "2px 0 2px 10px";
                            contractContent.appendChild(row);
                        } else {
                            contract.result.forEach(({ amount, time }) => {
                                const row = document.createElement("div");
                                row.style.display = "flex";
                                row.style.gap = "12px";
                                row.style.padding = "1px 0";
                                row.innerHTML = `
                                    <div style="flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${amount}</div>
                                    <div style="flex:1.5; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${time}</div>
                                `;
                                contractContent.appendChild(row);
                            });
                        }

                        sellerContent.appendChild(createToggleSection(
                            `品质 Q${contract.quality}｜数量 ${contract.quantity}｜单价 $${contract.price}｜发出 ${new Date(contract.datetime).toLocaleString(undefined, {
                                month: '2-digit',
                                day: '2-digit',
                                hour: '2-digit',
                                minute: '2-digit',
                            })}`,
                            contractContent,
                            false
                        ));
                    });

                    kindContent.appendChild(createToggleSection(`卖方公司 ${seller}`, sellerContent, true));
                }

                container.appendChild(createToggleSection(kindName, kindContent, true));
            }

            return createToggleSection(label, container, true);
        }

        function makeMarketSection(label, items) {
            const containerDiv = document.createElement("div");
            if (items.length === 0) {
                const msg = document.createElement("div");
                msg.textContent = "暂无数据。";
                msg.style.padding = "5px 10px";
                containerDiv.appendChild(msg);
                return createToggleSection(label, containerDiv, false);
            }

            const groupedByKind = {};
            items.forEach(item => {
                if (!groupedByKind[item.kind]) groupedByKind[item.kind] = [];
                groupedByKind[item.kind].push(item);
            });

            for (const kind in groupedByKind) {
                const kindName = KIND_NAMES[kind] || `种类 ${kind}`;
                const kindContent = document.createElement("div");
                kindContent.style.paddingLeft = "12px";

                const groupedByQuality = {};
                groupedByKind[kind].forEach(item => {
                    if (!groupedByQuality[item.quality]) groupedByQuality[item.quality] = [];
                    groupedByQuality[item.quality].push(item);
                });

                for (const quality in groupedByQuality) {
                    const qualityContent = document.createElement("div");
                    qualityContent.style.paddingLeft = "16px";

                    const groupedByPrice = {};
                    groupedByQuality[quality].forEach(item => {
                        if (!groupedByPrice[item.price]) groupedByPrice[item.price] = [];
                        groupedByPrice[item.price].push(item);
                    });

                    for (const price in groupedByPrice) {
                        const priceContent = document.createElement("div");
                        priceContent.style.paddingLeft = "16px";

                        const headerRow = document.createElement('div');
                        headerRow.style.fontWeight = 'bold';
                        headerRow.style.display = 'flex';
                        headerRow.style.gap = '16px';
                        headerRow.style.padding = '2px 0';
                        headerRow.innerHTML = `<div style="flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">剩余量</div><div style="flex:1.3; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">达成时间</div>`;
                        priceContent.appendChild(headerRow);

                        const allDecayArrays = groupedByPrice[price].flatMap(i => i.result || []);

                        if (allDecayArrays.length === 0) {
                            const row = document.createElement("div");
                            row.style.display = "flex";
                            row.style.gap = "16px";
                            row.style.padding = "1px 0";
                            row.innerHTML = `
                                <div style="flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">已全部衰减</div>
                                <div style="flex:1.3; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">-</div>
                            `;
                            priceContent.appendChild(row);
                        } else {
                            allDecayArrays.forEach(({ amount, time }) => {
                                const row = document.createElement("div");
                                row.style.display = "flex";
                                row.style.gap = "16px";
                                row.style.padding = "1px 0";
                                row.innerHTML = `
                                    <div style="flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${amount}</div>
                                    <div style="flex:1.3; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${time}</div>
                                `;
                                priceContent.appendChild(row);
                            });
                        }

                        qualityContent.appendChild(createToggleSection(`单价 $${price}`, priceContent, false));
                    }

                    kindContent.appendChild(createToggleSection(`品质 ${quality}`, qualityContent, false));
                }

                containerDiv.appendChild(createToggleSection(kindName, kindContent, true));
            }

            return createToggleSection(label, containerDiv, true);
        }

        const init = () => {
            const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
            let resizer;
            const d12 = DM();

            container = document.createElement("div");
            container.id = 'decayDataPanel';
            container.style.cssText = `
                position: fixed;
                left: ${isMobile ? '5vw' : 'calc(100% - 510px)'};
                top: ${isMobile ? '20px' : 'calc(100vh - 60px - 300px)'};
                width: ${isMobile ? '80vw' : '500px'};
                height: ${isMobile ? '50vh' : '350px'};
                max-height: 80%;
                overflow: hidden;
                background: ${d12 ? '#222' : '#fff'};
                color: ${d12 ? 'white' : '#333'};
                padding: 10px;
                z-index: 9998;
                border-radius: 6px;
                font-size: clamp(12px, 1.5vw, 16px);
                box-shadow: 0 0 10px rgba(0,0,0,0.5);
                user-select: none;
                display: flex;
                flex-direction: column;
            `;

            // 标题栏：拖动区域
            header = document.createElement('div');
            const headerTitle = document.createElement('span');
            headerTitle.textContent = '未来衰减量 ▾';
            header.appendChild(headerTitle);

            // 折叠逻辑
            let isCollapsed = false;
            let lastKnownHeight = isMobile ? '50vh' : '350px';
            header.addEventListener('click', (e) => {
                if (e.target === calcBtn || e.target === closeBtn) return;

                isCollapsed = !isCollapsed;

                if (isCollapsed) {
                    content.style.display = 'none';
                    container.style.height = `${header.offsetHeight + 2}px`;
                    if (resizer) resizer.style.display = 'none';
                } else {
                    content.style.display = 'block';
                    container.style.height = lastKnownHeight;
                    if (resizer) resizer.style.display = 'block';
                    content.style.height = `calc(100% - ${header.offsetHeight}px)`;
                }

                headerTitle.textContent = isCollapsed ? '未来衰减量 ▸' : '未来衰减量 ▾';
            });
            header.style.cssText = `
                background: ${d12 ? '#444' : '#e0e0e0'};
                padding: 8px 10px;
                font-weight: bold;
                border-top-left-radius: 6px;
                border-top-right-radius: 6px;
                flex-shrink: 0;
                position: relative;
                color: ${d12 ? 'white' : '#333'};
                ${isMobile ? '' : 'cursor: move;'}
            `;

            const calcBtn = document.createElement('button');
            calcBtn.textContent = '🔄';
            calcBtn.title = '重新计算资源剩余量';
            calcBtn.style.cssText = `
                float: right;
                margin-right: 6px;
                background: transparent;
                border: none;
                color: ${d12 ? 'white' : '#333'};
                font-size: 16px;
                cursor: pointer;
                user-select: none;
            `;
            calcBtn.onclick = async () => {
                calcBtn.disabled = true;
                calcBtn.textContent = '⏳';
                try {
                    await window.calculateAll();
                    DecayResultViewer.show();
                } catch (e) {
                    console.error("资源计算失败", e);
                } finally {
                    calcBtn.disabled = false;
                    calcBtn.textContent = '🔄';
                }
            };
            header.appendChild(calcBtn);

            const closeBtn = document.createElement('button');
            closeBtn.textContent = '×';
            closeBtn.title = '关闭面板';
            closeBtn.style.cssText = `
                position: absolute;
                right: 8px;
                top: 6px;
                background: transparent;
                border: none;
                color: ${d12 ? 'white' : '#333'};
                font-size: 16px;
                cursor: pointer;
                user-select: none;
            `;
            closeBtn.onclick = () => { container.style.display = 'none'; };
            header.appendChild(closeBtn);

            content = document.createElement('div');
            content.style.cssText = `
                flex: 1 1 auto;
                overflow: auto;
                padding: 10px;
            `;

            container.appendChild(header);
            container.appendChild(content);
            document.body.appendChild(container);

            renderResult();

            if (!isMobile) {
                let isDragging = false, startX, startY, startLeft, startTop;

                header.addEventListener('mousedown', (e) => {
                    if (e.target === closeBtn) return;
                    isDragging = true;
                    startX = e.clientX;
                    startY = e.clientY;
                    const rect = container.getBoundingClientRect();
                    startLeft = rect.left;
                    startTop = rect.top;
                    e.preventDefault();
                });

                window.addEventListener('mouseup', () => {
                    isDragging = false;
                });

                window.addEventListener('mousemove', (e) => {
                    if (!isDragging) return;
                    let newLeft = startLeft + (e.clientX - startX);
                    let newTop = startTop + (e.clientY - startY);

                    newLeft = Math.min(Math.max(newLeft, 0), window.innerWidth - container.offsetWidth);
                    newTop = Math.min(Math.max(newTop, 0), window.innerHeight - container.offsetHeight);

                    container.style.left = newLeft + 'px';
                    container.style.top = newTop + 'px';
                    container.style.bottom = 'auto';
                });

                resizer = document.createElement('div');
                resizer.style.cssText = `
                    width: 14px;
                    height: 14px;
                    background: transparent;
                    position: absolute;
                    right: 2px;
                    bottom: 2px;
                    cursor: se-resize;
                    user-select: none;
                    z-index: 9998;
                `;
                container.appendChild(resizer);

                let isResizing = false;
                let startWidth, startHeight, startPageX, startPageY;

                resizer.addEventListener('mousedown', (e) => {
                    isResizing = true;
                    startWidth = container.offsetWidth;
                    startHeight = container.offsetHeight;
                    startPageX = e.pageX;
                    startPageY = e.pageY;
                    e.preventDefault();
                    e.stopPropagation();
                });

                window.addEventListener('mousemove', (e) => {
                    if (!isResizing) return;
                    let newWidth = startWidth + (e.pageX - startPageX);
                    let newHeight = startHeight + (e.pageY - startPageY);

                    newWidth = Math.max(newWidth, 250);
                    newHeight = Math.max(newHeight, 150);

                    newWidth = Math.min(newWidth, window.innerWidth - container.getBoundingClientRect().left);
                    newHeight = Math.min(newHeight, window.innerHeight - container.getBoundingClientRect().top);

                    container.style.width = newWidth + 'px';
                    container.style.height = newHeight + 'px';
                    content.style.height = `calc(100% - ${header.offsetHeight}px)`;
                });

                window.addEventListener('mouseup', () => {
                    if (isResizing) {
                        lastKnownHeight = container.style.height;
                        isResizing = false;
                    }
                });
            }
            if (isMobile) {
                let isDragging = false, startX, startY, startLeft, startTop;

                header.addEventListener('touchstart', (e) => {
                    if (e.target === closeBtn) return;
                    const touch = e.touches[0];
                    isDragging = true;
                    startX = touch.clientX;
                    startY = touch.clientY;
                    const rect = container.getBoundingClientRect();
                    startLeft = rect.left;
                    startTop = rect.top;
                }, { passive: true });

                window.addEventListener('touchend', () => {
                    isDragging = false;
                });

                window.addEventListener('touchmove', (e) => {
                    if (!isDragging) return;
                    const touch = e.touches[0];
                    let newLeft = startLeft + (touch.clientX - startX);
                    let newTop = startTop + (touch.clientY - startY);

                    newLeft = Math.min(Math.max(newLeft, 0), window.innerWidth - container.offsetWidth);
                    newTop = Math.min(Math.max(newTop, 0), window.innerHeight - container.offsetHeight);

                    container.style.left = newLeft + 'px';
                    container.style.top = newTop + 'px';
                    container.style.bottom = 'auto';
                }, { passive: true });
            }
        };

        window.addEventListener('warehouse-updated', () => {
            if (container && container.style.display !== 'none') {
                renderResult();
            }
        });

        window.addEventListener('marketOrders-updated', () => {
            if (container && container.style.display !== 'none') {
                renderResult();
            }
        });

        window.addEventListener('contractsOutgoing-updated', () => {
            if (container && container.style.display !== 'none') {
                renderResult();
            }
        });

        window.addEventListener('contractsIncoming-updated', () => {
            if (container && container.style.display !== 'none') {
                renderResult();
            }
        });

        return {
            show() {
                if (!container) init();
                else container.style.display = "flex";
                renderResult();
            },
            hide() {
                if (container) container.style.display = "none";
            },
            toggle() {
                if (!container || container.style.display === "none") this.show();
                else this.hide();
            }
        };
    })();

    // ======================
    // 模块14：显示挖人培训历史记录
    // ======================
    // 模块14：高管培训提醒与解析 (已抽离至 src/features/executiveTrainingModule.js)

    // ======================
    // 模块15：前任高管详细信息展示
    // ======================
    // 模块15：前任高管详细信息展示 (已抽离至 src/features/formerExecutivesModule.js)

    // ======================
    // 模块17：COO收益计算
    // ======================
    (function () {
        // 当前数字建筑 ID → 基本时薪；金额沿用原表。
        const BASE_WAGES = {
            30: 759, 21: 448.5, 22: 379.5, 23: 0, 24: 0, 25: 0,
            26: 241.5, 27: 586.5, 28: 724.5, 29: 759,
            31: 345, 1: 552, 2: 414, 32: 586.5, 33: 172.5,
            3: 414, 34: 621, 4: 172.5, 35: 414, 5: 414,
            36: 138, 6: 448.5, 37: 138, 7: 345, 38: 310.5,
            8: 586.5, 54: 241.5, 9: 379.5, 10: 448.5, 11: 379.5,
            39: 379.5, 12: 517.5, 40: 276, 13: 655.5, 14: 0,
            42: 517.5, 15: 379.5, 43: 103.5, 16: 448.5, 17: 517.5,
            44: 276, 45: 483, 18: 586.5, 46: 310.5, 19: 586.5,
            41: 138, 49: 207, 50: 241.5, 51: 79.35, 47: 345,
            20: 483, 48: 414, 52: 0, 53: 241.5
        };

        const ADMIN_OVERHEAD_EXCLUDED_KINDS = new Set([23, 24, 25, 14]);

        function escapeHtml(value) {
            return String(value).replace(/[&<>"']/g, char => ({
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                '"': '&quot;',
                "'": '&#39;'
            })[char]);
        }

        function getBuildingsData() {
            const realmId = typeof getRealmIdFromLink === 'function' ? getRealmIdFromLink() : null;
            if (realmId === null) return [];
            const key = `SimcompaniesRetailCalculation_${realmId}`;
            try {
                const raw = localStorage.getItem(key);
                if (!raw) return [];
                const data = JSON.parse(raw);
                return data.buildings || [];
            } catch (e) {
                return [];
            }
        }

        function getSRCData() {
            const realmId = typeof getRealmIdFromLink === 'function' ? getRealmIdFromLink() : null;
            if (realmId === null) return null;
            const key = `SimcompaniesRetailCalculation_${realmId}`;
            try {
                const raw = localStorage.getItem(key);
                if (!raw) return null;
                return JSON.parse(raw);
            } catch (e) {
                return null;
            }
        }

        // 管理费用比例 = (参与管理费计算的建筑总等级 - 1) / 170
        function getAdministrationStats(buildings) {
            let totalBuildingLevel = 0;
            for (const building of buildings || []) {
                if (String(building.position) === 'P') continue;
                if (ADMIN_OVERHEAD_EXCLUDED_KINDS.has(normalizeBuildingKind(building.kind))) continue;
                const level = Number(building.size);
                if (Number.isFinite(level) && level > 0) totalBuildingLevel += level;
            }
            const overheadRate = Math.max(0, (totalBuildingLevel - 1) / 170);
            return {
                totalBuildingLevel,
                overheadRate,
                administrationOverhead: 1 + overheadRate
            };
        }

        // 按建筑种类合并24小时管理费，同一种建筑汇总总等级和机器人建筑等级
        function getAdminFeeBreakdown(buildings, adminStats) {
            if (!buildings || buildings.length === 0 || !adminStats) return [];
            const overheadRate = adminStats.overheadRate;
            if (overheadRate <= 0) return [];
            const groups = new Map();

            for (const b of buildings) {
                // P 位置（如停车场/装饰）不产生管理费，其余位置均计入
                if (String(b.position) === 'P') continue;
                const kind = normalizeBuildingKind(b.kind);
                const baseWage = BASE_WAGES[kind];
                if (baseWage === undefined || baseWage === 0) continue;
                const level = Number(b.size);
                if (!Number.isFinite(level) || level <= 0) continue;
                // 机器人：robotsSpecialization 为数字则表示安装了机器人，减少3%管理费即 *0.97
                const robotMultiplier = (typeof b.robotsSpecialization === 'number') ? 0.97 : 1;
                const fee = baseWage * level * 24 * robotMultiplier * overheadRate;
                let group = groups.get(kind);
                if (!group) {
                    group = {
                        kind,
                        name: getBuildingName(kind, `建筑 ${b.kind}`),
                        count: 0,
                        totalLevel: 0,
                        robotLevel: 0,
                        fee: 0
                    };
                    groups.set(kind, group);
                }
                group.count += 1;
                group.totalLevel += level;
                group.fee += fee;
                if (robotMultiplier < 1) group.robotLevel += level;
            }

            return Array.from(groups.values())
                .sort((a, b) => b.fee - a.fee || a.name.localeCompare(b.name));
        }

        function showCOOCalcModal() {
            // 清理旧弹窗
            const existing = document.getElementById('sc-coo-calc-overlay');
            if (existing) existing.remove();

            const buildings = getBuildingsData();
            const SRC = getSRCData();

            if (!buildings || buildings.length === 0) {
                alert('未找到建筑数据，请先在游戏中打开任意页面以触发建筑数据捕获，或手动更新领域数据。');
                return;
            }
            if (!SRC) {
                alert('未找到领域数据，请先更新领域数据（左下角按钮）。');
                return;
            }

            const adminStats = getAdministrationStats(buildings);
            const feeGroups = getAdminFeeBreakdown(buildings, adminStats);
            const totalFee = feeGroups.reduce((sum, group) => sum + group.fee, 0);
            const paidBuildingCount = feeGroups.reduce((sum, group) => sum + group.count, 0);
            const totalBuildingLevel = feeGroups.reduce((sum, group) => sum + group.totalLevel, 0);
            const defaultCOO = SRC.adminBonus || 0;
            const formatMoney = value => '$' + (Number(value) || 0).toLocaleString(undefined, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2
            });
            const detailRowsHtml = feeGroups.length > 0
                ? feeGroups.map(group => {
                    return `
                        <div class="sc-coo-detail-row" data-building-fee="${group.fee}">
                            <div class="sc-coo-building-cell">
                                <span class="sc-coo-detail-name">${escapeHtml(group.name)} <span class="sc-coo-detail-count">×${group.count}</span></span>
                            </div>
                            <div class="sc-coo-level-cell">
                                <span class="sc-coo-level-total">${group.totalLevel}级</span>
                                ${group.robotLevel > 0 ? `<span class="sc-coo-level-robot">机器人 ${group.robotLevel}级</span>` : ''}
                            </div>
                            <div class="sc-coo-money-cell sc-coo-base-cell">
                                <span class="sc-coo-money-label">费用</span>
                                <strong>${formatMoney(group.fee)}</strong>
                            </div>
                            <div class="sc-coo-money-cell sc-coo-saved-cell">
                                <span class="sc-coo-money-label">节省</span>
                                <strong data-coo-saved>${formatMoney(0)}</strong>
                            </div>
                            <div class="sc-coo-money-cell sc-coo-remain-cell">
                                <span class="sc-coo-money-label">实际</span>
                                <strong data-coo-remain>${formatMoney(group.fee)}</strong>
                            </div>
                        </div>
                    `;
                }).join('')
                : '<div class="sc-coo-detail-empty">当前建筑不产生管理费</div>';
            const detailTotalHtml = `
                <div class="sc-coo-total-row">
                    <div class="sc-coo-building-cell sc-coo-total-label">合计</div>
                    <div class="sc-coo-level-cell">
                        <span class="sc-coo-level-total">${totalBuildingLevel}级</span>
                    </div>
                    <div class="sc-coo-money-cell sc-coo-base-cell">
                        <span class="sc-coo-money-label">费用</span>
                        <strong>${formatMoney(totalFee)}</strong>
                    </div>
                    <div class="sc-coo-money-cell sc-coo-saved-cell">
                        <span class="sc-coo-money-label">节省</span>
                        <strong data-total-coo-saved>${formatMoney(0)}</strong>
                    </div>
                    <div class="sc-coo-money-cell sc-coo-remain-cell">
                        <span class="sc-coo-money-label">实际</span>
                        <strong data-total-coo-remain>${formatMoney(totalFee)}</strong>
                    </div>
                </div>
            `;

            const d17 = DM();
            const bg = d17 ? '#1e1e1e' : '#fff';
            const fg = d17 ? '#efefef' : '#333';
            const fg2 = d17 ? '#ccc' : '#555';
            const border = d17 ? '#555' : '#ccc';
            const inputBg = d17 ? '#333' : '#f5f5f5';
            const inputFg = d17 ? '#efefef' : '#333';

            // 锁定背景滚动
            const origOverflow = document.body.style.overflow;
            document.body.style.overflow = 'hidden';

            const overlay = document.createElement('div');
            overlay.id = 'sc-coo-calc-overlay';
            overlay.style.cssText = `
                position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
                background: rgba(0,0,0,0.5); z-index: 99999;
                display: flex; justify-content: center; align-items: center;
                opacity: 0; transition: opacity 0.2s;
            `;

            const modal = document.createElement('div');
            modal.className = 'sc-coo-modal';
            modal.style.cssText = `
                background: ${bg}; color: ${fg}; border-radius: 12px;
                max-height: 85vh; overflow-y: auto;
                padding: 24px; box-shadow: 0 10px 30px rgba(0,0,0,0.3);
                font-family: sans-serif; transform: scale(0.95);
            `;

            modal.innerHTML = `
                <style>
                    .sc-coo-modal {
                        width: min(440px, 92vw);
                        box-sizing: border-box;
                        transition: transform 0.2s;
                    }
                    @media (min-width: 720px) {
                        .sc-coo-modal {
                            width: min(720px, 94vw);
                        }
                    }
                    .sc-coo-building-details {
                        margin: 0 0 16px;
                        padding: 12px;
                        border: 1px solid ${border};
                        border-radius: 8px;
                        background: ${d17 ? '#252525' : '#fafafa'};
                        --sc-coo-detail-grid: minmax(120px, 1.35fr) 82px minmax(100px, 1fr) minmax(90px, 0.9fr) minmax(90px, 0.9fr);
                    }
                    .sc-coo-detail-header {
                        display: flex;
                        justify-content: space-between;
                        align-items: baseline;
                        flex-wrap: wrap;
                        gap: 8px;
                        margin-bottom: 8px;
                        color: ${fg};
                        font-size: 13px;
                    }
                    .sc-coo-detail-header span {
                        color: ${fg2};
                        font-size: 11px;
                        font-weight: normal;
                    }
                    .sc-coo-table-head,
                    .sc-coo-detail-row {
                        display: grid;
                        grid-template-columns: var(--sc-coo-detail-grid);
                        gap: 8px;
                        align-items: center;
                    }
                    .sc-coo-table-head {
                        position: sticky;
                        top: 0;
                        z-index: 2;
                        padding: 5px 4px 7px;
                        border-bottom: 1px solid ${border};
                        background: ${d17 ? '#252525' : '#fafafa'};
                        color: ${fg2};
                        font-size: 11px;
                        text-align: right;
                    }
                    .sc-coo-table-head > :first-child {
                        text-align: left;
                    }
                    .sc-coo-detail-scroll {
                        max-height: clamp(190px, 32vh, 320px);
                        overflow-y: auto;
                        overscroll-behavior-y: auto;
                        scrollbar-gutter: stable;
                        -webkit-overflow-scrolling: touch;
                    }
                    .sc-coo-detail-row {
                        padding: 9px 4px;
                        border-bottom: 1px solid ${border};
                        font-variant-numeric: tabular-nums;
                    }
                    .sc-coo-detail-row:last-child {
                        border-bottom: 0;
                    }
                    .sc-coo-detail-row:nth-child(even) {
                        background: rgba(127, 127, 127, 0.06);
                    }
                    .sc-coo-building-cell {
                        min-width: 0;
                        text-align: left;
                    }
                    .sc-coo-detail-name {
                        color: ${fg};
                        font-size: 14px;
                        font-weight: bold;
                        overflow-wrap: anywhere;
                    }
                    .sc-coo-detail-count {
                        color: ${fg2};
                        font-size: 11px;
                        font-weight: normal;
                    }
                    .sc-coo-level-cell {
                        display: flex;
                        min-height: 34px;
                        flex-direction: column;
                        align-items: flex-end;
                        justify-content: center;
                        gap: 1px;
                        text-align: right;
                    }
                    .sc-coo-level-total {
                        color: ${fg};
                        font-size: 14px;
                        font-weight: bold;
                        white-space: nowrap;
                    }
                    .sc-coo-level-robot {
                        color: ${fg2};
                        font-size: 12px;
                        line-height: 1.25;
                        white-space: nowrap;
                    }
                    .sc-coo-money-cell {
                        display: flex;
                        min-width: 0;
                        flex-direction: column;
                        align-items: flex-end;
                        gap: 1px;
                        color: ${fg};
                        font-size: 14px;
                        font-variant-numeric: tabular-nums;
                        white-space: nowrap;
                    }
                    .sc-coo-money-cell strong {
                        color: ${fg};
                        font-weight: bold;
                    }
                    .sc-coo-base-cell strong {
                        color: #2196F3;
                    }
                    .sc-coo-money-label {
                        display: none;
                        color: ${fg2};
                        font-size: 11px;
                        font-weight: normal;
                    }
                    .sc-coo-total-row {
                        position: sticky;
                        bottom: 0;
                        z-index: 2;
                        display: grid;
                        grid-template-columns: var(--sc-coo-detail-grid);
                        align-items: center;
                        gap: 8px;
                        margin-top: 2px;
                        padding: 10px 4px 3px;
                        border-top: 2px solid ${border};
                        background: ${d17 ? '#252525' : '#fafafa'};
                        color: ${fg};
                        font-size: 14px;
                        font-weight: bold;
                        font-variant-numeric: tabular-nums;
                    }
                    .sc-coo-total-label {
                        font-size: 14px;
                    }
                    .sc-coo-detail-empty {
                        color: ${fg2};
                        font-size: 11px;
                        line-height: 1.55;
                    }
                    .sc-coo-detail-empty {
                        padding: 12px 4px;
                    }
                    @media (max-width: 640px) {
                        .sc-coo-modal {
                            padding: 18px;
                        }
                        .sc-coo-building-details {
                            padding: 10px;
                        }
                        .sc-coo-detail-header span {
                            flex: 1 1 100%;
                        }
                        .sc-coo-detail-scroll {
                            max-height: clamp(220px, 42vh, 360px);
                        }
                        .sc-coo-table-head {
                            display: none;
                        }
                        .sc-coo-detail-row,
                        .sc-coo-total-row {
                            grid-template-columns: repeat(2, minmax(0, 1fr));
                            grid-template-areas:
                                "building fee"
                                "level level"
                                "saved saved"
                                "remain remain";
                            gap: 5px 10px;
                        }
                        .sc-coo-detail-row {
                            padding: 10px 2px;
                        }
                        .sc-coo-building-cell {
                            grid-area: building;
                            align-self: center;
                        }
                        .sc-coo-level-cell {
                            grid-area: level;
                            min-height: 0;
                            flex-direction: row;
                            flex-wrap: wrap;
                            align-items: baseline;
                            justify-content: flex-start;
                            gap: 3px 8px;
                            text-align: left;
                        }
                        .sc-coo-base-cell {
                            grid-area: fee;
                        }
                        .sc-coo-saved-cell {
                            grid-area: saved;
                        }
                        .sc-coo-remain-cell {
                            grid-area: remain;
                        }
                        .sc-coo-money-cell {
                            flex-direction: row;
                            flex-wrap: wrap;
                            align-items: baseline;
                            gap: 4px;
                            font-size: 13px;
                        }
                        .sc-coo-money-cell strong {
                            min-width: 0;
                            white-space: normal;
                            overflow-wrap: anywhere;
                        }
                        .sc-coo-saved-cell {
                            justify-content: space-between;
                        }
                        .sc-coo-remain-cell {
                            justify-content: space-between;
                        }
                        .sc-coo-base-cell {
                            justify-content: flex-end;
                        }
                        .sc-coo-money-label {
                            display: inline;
                        }
                        .sc-coo-total-row {
                            padding: 10px 2px 3px;
                            font-size: 13px;
                        }
                        .sc-coo-total-row .sc-coo-level-cell {
                            grid-area: level;
                        }
                    }
                </style>

                <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:2px solid ${border}; padding-bottom:12px; margin-bottom:16px;">
                    <h3 style="margin:0; font-size:18px;">💰COO收益计算</h3>
                    <button id="sc-coo-close" style="background:none; border:none; font-size:24px; cursor:pointer; color:${d17 ? '#aaa' : '#999'}; line-height:1;">&times;</button>
                </div>

                <div style="margin-bottom:16px;">
                    <label style="font-size:14px; font-weight:bold; display:block; margin-bottom:6px;">COO有效点数</label>
                    <input id="sc-coo-input" type="number" min="0" step="1" value="${defaultCOO}"
                        style="width:100%; padding:10px; border:1px solid ${border}; border-radius:6px;
                        background:${inputBg}; color:${inputFg}; font-size:16px; box-sizing:border-box;">
                </div>

                <div id="sc-coo-building-details" class="sc-coo-building-details">
                    <div class="sc-coo-detail-header">
                        <strong>建筑管理费明细</strong>
                        <span>管理费用 ${(adminStats.overheadRate * 100).toFixed(2)}% · 总建筑等级 ${adminStats.totalBuildingLevel} · 计费建筑 ${paidBuildingCount} / ${buildings.length} 栋 · ${feeGroups.length} 种</span>
                    </div>
                    <div class="sc-coo-detail-scroll">
                        <div class="sc-coo-table-head">
                            <span>建筑</span>
                            <span>总等级</span>
                            <span>24h管理费</span>
                            <span>COO节省</span>
                            <span>实际</span>
                        </div>
                        <div class="sc-coo-detail-list">${detailRowsHtml}</div>
                        ${detailTotalHtml}
                    </div>
                </div>

                <div style="margin-top:16px; font-size:12px; color:${d17 ? '#888' : '#999'}; text-align:center;">
                    计算公式：某建筑管理费 = 一级基本工资*等级*24h*机器人*管理费用 | COO节省的管理费 = 建筑管理费总和 * COO有效点数%
                </div>
            `;

            overlay.appendChild(modal);
            document.body.appendChild(overlay);

            // 动画入场
            requestAnimationFrame(() => {
                overlay.style.opacity = '1';
                modal.style.transform = 'scale(1)';
            });

            // 更新结果函数
            const updateResult = () => {
                const cooPoints = parseFloat(document.getElementById('sc-coo-input')?.value) || 0;
                const savedFee = totalFee * (cooPoints / 100);
                const remainFee = totalFee - savedFee;
                document.querySelectorAll('.sc-coo-detail-row').forEach(row => {
                    const baseFee = Number(row.getAttribute('data-building-fee')) || 0;
                    const groupSaved = baseFee * (cooPoints / 100);
                    const groupRemain = baseFee - groupSaved;
                    const groupSavedEl = row.querySelector('[data-coo-saved]');
                    const groupRemainEl = row.querySelector('[data-coo-remain]');
                    if (groupSavedEl) groupSavedEl.textContent = formatMoney(groupSaved);
                    if (groupRemainEl) groupRemainEl.textContent = formatMoney(groupRemain);
                });
                const totalSavedEl = document.querySelector('[data-total-coo-saved]');
                const totalRemainEl = document.querySelector('[data-total-coo-remain]');
                if (totalSavedEl) totalSavedEl.textContent = formatMoney(savedFee);
                if (totalRemainEl) totalRemainEl.textContent = formatMoney(remainFee);
            };

            // 绑定输入事件
            document.getElementById('sc-coo-input').addEventListener('input', updateResult);
            updateResult(); // 初始计算

            // 关闭逻辑
            const closeModal = () => {
                overlay.style.opacity = '0';
                modal.style.transform = 'scale(0.95)';
                setTimeout(() => {
                    overlay.remove();
                    document.body.style.overflow = origOverflow;
                    document.removeEventListener('keydown', handleEsc);
                }, 200);
            };

            overlay.onclick = (e) => { if (e.target === overlay) closeModal(); };
            document.getElementById('sc-coo-close').onclick = closeModal;
            const handleEsc = (e) => { if (e.key === 'Escape') closeModal(); };
            document.addEventListener('keydown', handleEsc);
        }

        // --- 注入按钮到高管页面 ---
        function injectCOOButton() {
            // 查找目标容器
            const h3 = document.querySelector('.css-6zujxw h3');
            if (!h3) return;
            // 防止重复注入
            if (document.getElementById('sc-coo-calc-btn')) return;

            const btn = document.createElement('button');
            btn.id = 'sc-coo-calc-btn';
            btn.textContent = 'COO收益计算';
            btn.style.cssText = `
                margin-left: 12px; padding: 4px 12px; background: #2196F3; color: white;
                border: none; border-radius: 4px; cursor: pointer; font-size: 12px;
                font-weight: bold; vertical-align: middle; transition: all 0.2s;
            `;
            btn.onmouseenter = () => btn.style.backgroundColor = '#1976d2';
            btn.onmouseleave = () => btn.style.backgroundColor = '#2196F3';
            btn.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                showCOOCalcModal();
            };

            h3.appendChild(btn);
        }

        // --- 页面监听与初始化（MutationObserver，与模块16一致） ---
        function isExecPage() {
            return /\/headquarters\/executives\/?$/.test(location.href);
        }

        const observer = new MutationObserver(() => {
            if (isExecPage()) injectCOOButton();
        });

        function init() {
            if (typeof window.isPageModuleEnabled === 'function' && !window.isPageModuleEnabled('cooProfit')) return;
            observer.observe(document.body, { childList: true, subtree: true });
            if (isExecPage()) injectCOOButton();
        }

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', init);
        } else {
            init();
        }
    })();

    // ======================
    // 模块18：出库合同MP-?%
    // ======================
    // 模块18：出库合同/市场 MP% 计算与快捷按钮注入 (已抽离至 src/features/outgoingContractMPHandler.js)


    // ======================
    // 模块21：地图空闲建筑高亮
    // ======================
    // 模块21：地图空闲建筑高亮 (已抽离至 src/features/landscapeIdleBuildingHighlight.js)
    // 模块22：PA任务答案辅助 (已抽离至 src/features/paQuestAnswers.js)
    // ======================
    // 模块23：Snipboard图片预览
    // ======================
    (function () {
        'use strict';

        var MODULE_KEY = 'snipboardPreview';
        var HISTORY_KEY = 'sc-snipboard-lightbox';
        var activeLightbox = null;
        var closingPageUrl = null;
        if (history.state?.[HISTORY_KEY]) {
            var initialHistoryState = Object.assign({}, history.state);
            delete initialHistoryState[HISTORY_KEY];
            history.replaceState(initialHistoryState, '', location.href);
        }

        function isEnabled() {
            return window.isPageModuleEnabled ? window.isPageModuleEnabled(MODULE_KEY) : true;
        }

        // 动态注入样式，只在小屏幕媒体查询下生效以优化小屏幕布局，大屏幕保持原样
        function injectStyles() {
            var styleId = 'sc-snipboard-preview-style';
            var existingStyle = document.getElementById(styleId);
            var isDark = typeof DM === 'function' ? DM() : false;
            var styleText = `
                .sc-snipboard-preview-img {
                    display: block !important;
                    max-width: 180px !important;
                    max-height: 180px !important;
                    width: 100% !important;
                    height: auto !important;
                    object-fit: cover !important;
                    box-sizing: border-box !important;
                    border-radius: 4px;
                    border: 1px solid ${isDark ? '#444' : '#ddd'} !important;
                    box-shadow: ${isDark ? '0 2px 8px rgba(0,0,0,0.5)' : '0 2px 8px rgba(0,0,0,0.15)'} !important;
                    margin-top: 8px !important;
                }
            `;
            if (existingStyle) {
                existingStyle.textContent = styleText;
            } else {
                var style = document.createElement('style');
                style.id = styleId;
                style.textContent = styleText;
                document.head.appendChild(style);
            }
        }

        // 查找聊天容器（与模块20相同逻辑）
        function findChatContainers() {
            var byClass = document.querySelectorAll('div.css-xo2rg1.e1llepen2');
            if (byClass.length > 0) return byClass;
            return document.querySelectorAll('div[style*="column-reverse"][style*="overflow"]');
        }

        // 判断链接是否为图片URL
        function isImageUrl(href) {
            return /\.(jpg|jpeg|png|gif|webp|bmp)(\?.*)?$/i.test(href);
        }

        // 处理单个链接
        function processLink(link) {
            var href = link.getAttribute('href');
            if (!href) return;

            // 只处理 snipboard.io 链接
            if (!href.includes('snipboard.io')) return;

            // 避免重复处理
            if (link.getAttribute('data-snipboard-processed') === '1') return;

            var imgUrl = href;
            // 确保使用 https 协议，消除浏览器的混合内容（Mixed Content）警告
            if (imgUrl.indexOf('http://') === 0) {
                imgUrl = imgUrl.replace('http://', 'https://');
            }
            // 如果URL不以图片格式结尾，添加 .jpg（snipboard默认）
            if (!isImageUrl(imgUrl)) {
                imgUrl = imgUrl.replace(/\/?$/, '.jpg');
            }

            link.setAttribute('data-snipboard-processed', '1');

            var img = document.createElement('img');
            img.src = imgUrl;
            img.className = 'sc-snipboard-preview-img';
            img.style.maxWidth = '100%';
            img.style.maxHeight = '100%';
            img.style.height = 'auto';
            img.setAttribute('data-sc-original-src', imgUrl);
            img.addEventListener('click', function (e) {
                e.preventDefault();
                e.stopPropagation();
                if (isEnabled()) showLightbox(imgUrl);
            });

            // 在链接后面插入图片
            link.parentNode.insertBefore(img, link.nextSibling);
        }

        // 显示图片放大灯箱
        function showLightbox(url) {
            if (activeLightbox || closingPageUrl) return;
            var pageUrl = location.href;
            var historyToken = null;
            try {
                historyToken = 'sc-' + Date.now() + '-' + Math.random().toString(36).slice(2);
                // 保留游戏 Router 的 usr/key/idx 等状态，只增加本模块的临时标记。
                history.pushState(Object.assign({}, history.state, { [HISTORY_KEY]: historyToken }), '', pageUrl);
            } catch (err) {
                historyToken = null;
            }
            var overlay = document.createElement('div');
            overlay.className = 'sc-snipboard-lightbox';
            overlay.setAttribute('role', 'dialog');
            overlay.setAttribute('aria-label', '图片预览');
            overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.8);z-index:99999;display:flex;justify-content:center;align-items:center;cursor:pointer;overflow:hidden;';

            var closeBtn = document.createElement('span');
            closeBtn.textContent = '×';
            closeBtn.style.cssText = 'position:fixed;top:16px;right:24px;font-size:36px;color:#fff;cursor:pointer;z-index:100000;line-height:1;font-family:sans-serif;user-select:none;';
            closeBtn.addEventListener('click', function (e) {
                e.stopPropagation();
                closeLightbox();
            });

            var closed = false;
            function closeLightbox(fromHistory) {
                if (closed) return;
                closed = true;
                overlay.style.opacity = '0';
                overlay.style.pointerEvents = 'none';
                setTimeout(function () { overlay.remove(); }, 200);
                document.removeEventListener('keydown', onKeyDown);
                activeLightbox = null;
                if (fromHistory !== true && historyToken && location.href === pageUrl &&
                    history.state?.[HISTORY_KEY] === historyToken) {
                    closingPageUrl = pageUrl;
                    history.back();
                }
            }

            function onKeyDown(e) {
                if (e.key === 'Escape') closeLightbox();
            }

            overlay.addEventListener('click', closeLightbox);
            document.addEventListener('keydown', onKeyDown);
            activeLightbox = { close: closeLightbox, pageUrl: pageUrl, historyToken: historyToken };

            var viewport = document.createElement('div');
            viewport.style.cssText = 'width:90vw;height:90vh;display:flex;align-items:center;justify-content:center;overflow:hidden;cursor:default;';

            var img = document.createElement('img');
            img.src = url;
            img.style.cssText = 'max-width:100%;max-height:100%;border-radius:4px;box-shadow:0 0 20px rgba(0,0,0,0.5);cursor:zoom-in;touch-action:none;transition:opacity 0.2s,transform 0.12s ease-out;user-select:none;-webkit-user-drag:none;';
            img.style.opacity = '0';
            img.addEventListener('load', function () { img.style.opacity = '1'; });

            var scale = 1;
            var offsetX = 0;
            var offsetY = 0;
            var dragStart = null;
            var activePointers = new Map();
            var pinchStart = null;
            var lastTouchTap = null;

            function clampOffsets() {
                var maxX = Math.max(0, (img.clientWidth * scale - viewport.clientWidth) / 2);
                var maxY = Math.max(0, (img.clientHeight * scale - viewport.clientHeight) / 2);
                offsetX = Math.max(-maxX, Math.min(maxX, offsetX));
                offsetY = Math.max(-maxY, Math.min(maxY, offsetY));
            }

            function updateTransform() {
                if (scale === 1) {
                    offsetX = 0;
                    offsetY = 0;
                } else {
                    clampOffsets();
                }
                img.style.transform = `translate(${offsetX}px, ${offsetY}px) scale(${scale})`;
                img.style.cursor = scale > 1 ? (dragStart ? 'grabbing' : 'grab') : 'zoom-in';
            }

            function setScale(nextScale) {
                scale = Math.max(1, Math.min(3, nextScale));
                updateTransform();
            }

            viewport.addEventListener('wheel', function (e) {
                if (e.target !== img) return;
                e.preventDefault();
                setScale(scale + (e.deltaY < 0 ? 0.25 : -0.25));
            }, { passive: false });

            viewport.addEventListener('pointerdown', function (e) {
                activePointers.set(e.pointerId, {
                    x: e.clientX,
                    y: e.clientY,
                    startedOnImage: e.target === img
                });
                viewport.setPointerCapture(e.pointerId);

                if (e.pointerType === 'mouse' && e.button !== 0) return;

                if (activePointers.size === 2) {
                    var points = Array.from(activePointers.values());
                    lastTouchTap = null;
                    pinchStart = {
                        distance: Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y),
                        scale: scale
                    };
                    if (!points[0].startedOnImage || !points[1].startedOnImage) {
                        pinchStart = null;
                    }
                    dragStart = null;
                    updateTransform();
                    return;
                }

                if (scale <= 1 || !e.target || e.target !== img) return;
                dragStart = { x: e.clientX, y: e.clientY, offsetX: offsetX, offsetY: offsetY };
                updateTransform();
            });

            viewport.addEventListener('pointermove', function (e) {
                var pointer = activePointers.get(e.pointerId);
                if (!pointer) return;
                activePointers.set(e.pointerId, {
                    x: e.clientX,
                    y: e.clientY,
                    startedOnImage: pointer.startedOnImage
                });

                if (pinchStart && activePointers.size === 2) {
                    var points = Array.from(activePointers.values());
                    var distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
                    if (pinchStart.distance > 0) {
                        setScale(pinchStart.scale * distance / pinchStart.distance);
                    }
                    return;
                }

                if (!dragStart) return;
                offsetX = dragStart.offsetX + e.clientX - dragStart.x;
                offsetY = dragStart.offsetY + e.clientY - dragStart.y;
                updateTransform();
            });

            viewport.addEventListener('pointerup', function (e) {
                var wasDragging = dragStart && (Math.abs(e.clientX - dragStart.x) > 8 || Math.abs(e.clientY - dragStart.y) > 8);
                var wasPinching = pinchStart !== null;
                var pointer = activePointers.get(e.pointerId);
                var startedOnImage = pointer && pointer.startedOnImage;
                dragStart = null;
                activePointers.delete(e.pointerId);
                if (activePointers.size < 2) pinchStart = null;
                updateTransform();

                if (e.pointerType === 'mouse' && e.button !== 0) return;
                if (wasDragging || wasPinching) {
                    lastTouchTap = null;
                    return;
                }
                if (!startedOnImage) {
                    closeLightbox();
                    return;
                }

                if (e.pointerType === 'mouse') {
                    setScale(scale > 1 ? 1 : 2);
                } else if (e.pointerType === 'touch') {
                    var now = Date.now();
                    if (lastTouchTap && now - lastTouchTap < 300) {
                        setScale(scale > 1 ? 1 : 2);
                        lastTouchTap = null;
                    } else {
                        lastTouchTap = now;
                    }
                }
            });

            viewport.addEventListener('pointercancel', function (e) {
                dragStart = null;
                activePointers.delete(e.pointerId);
                if (activePointers.size < 2) pinchStart = null;
                lastTouchTap = null;
                updateTransform();
            });

            viewport.addEventListener('click', function (e) { e.stopPropagation(); });

            overlay.appendChild(closeBtn);
            viewport.appendChild(img);
            overlay.appendChild(viewport);
            document.body.appendChild(overlay);
            overlay.style.opacity = '0';
            overlay.style.transition = 'opacity 0.2s';
            requestAnimationFrame(function () { overlay.style.opacity = '1'; });
        }

        // 浏览器/Android 返回键只消费当前图片的历史项，不拦截正常页面返回。
        window.addEventListener('popstate', function (event) {
            var lightbox = activeLightbox;
            if (lightbox && event.state?.[HISTORY_KEY] !== lightbox.historyToken) {
                lightbox.close(true);
            } else if (closingPageUrl) {
                closingPageUrl = null;
            }
            // 前进或重载到已关闭的临时项时，不复活图片，也不保留失效标记。
            if (!activeLightbox && history.state?.[HISTORY_KEY]) {
                var state = Object.assign({}, history.state);
                delete state[HISTORY_KEY];
                history.replaceState(state, '', location.href);
            }
        });

        // 扫描容器中的 snipboard 链接
        function scanContainer(container) {
            if (!isEnabled()) return;
            var links = container.querySelectorAll('a[href*="snipboard.io"]');
            for (var i = 0; i < links.length; i++) {
                processLink(links[i]);
            }
        }

        // 扫描所有聊天容器
        function scanAll() {
            if (!isEnabled()) return;
            var containers = findChatContainers();
            for (var i = 0; i < containers.length; i++) {
                scanContainer(containers[i]);
            }
        }

        // 初始化
        var observer = null;
        var observedContainers = [];
        var initTimer = null;

        function destroy() {
            if (observer) { observer.disconnect(); observer = null; }
            observedContainers = [];
            if (initTimer !== null) { clearTimeout(initTimer); initTimer = null; }
        }

        function scheduleInit(delay) {
            if (initTimer !== null) return;
            initTimer = setTimeout(function () {
                initTimer = null;
                init();
            }, delay);
        }

        function init() {
            if (!isEnabled()) { destroy(); return; }
            var containers = Array.from(findChatContainers());
            // 刷新时容器可能尚未挂载；同 URL 下 React 也可能替换或新增聊天窗口。
            if (containers.length === observedContainers.length && containers.every(function (container, index) {
                return container === observedContainers[index];
            })) return;
            destroy();
            if (containers.length === 0) return;
            observedContainers = containers;

            // 注入或更新样式配置
            injectStyles();

            // 扫描现有内容
            scanAll();

            // 监听变化
            observer = new MutationObserver(function (mutations) {
                if (!isEnabled()) return;
                for (var mi = 0; mi < mutations.length; mi++) {
                    var m = mutations[mi];
                    for (var ni = 0; ni < m.addedNodes.length; ni++) {
                        var n = m.addedNodes[ni];
                        if (n.nodeType === 1) {
                            // 查找新增节点中的 snipboard 链接
                            var links = n.querySelectorAll ? n.querySelectorAll('a[href*="snipboard.io"]') : [];
                            for (var li = 0; li < links.length; li++) {
                                processLink(links[li]);
                            }
                            // 如果新增节点本身是链接
                            if (n.tagName === 'A' && n.href && n.href.indexOf('snipboard.io') !== -1) {
                                processLink(n);
                            }
                        }
                    }
                }
            });

            // 观察聊天容器
            for (var i = 0; i < containers.length; i++) {
                observer.observe(containers[i], { childList: true, subtree: true });
            }
        }

        // SPA 导航监听
        var lastUrl = location.href;
        new MutationObserver(function () {
            if (activeLightbox && (!isEnabled() || activeLightbox.pageUrl !== location.href)) {
                activeLightbox.close();
            }
            if (lastUrl !== location.href) {
                lastUrl = location.href;
                destroy();
                if (isEnabled()) scheduleInit(300);
            } else if (!isEnabled()) {
                destroy();
            } else {
                // 沿用现有文档监听补挂载，不增加常驻轮询；普通消息不会重建监听。
                scheduleInit(100);
            }
        }).observe(document, { subtree: true, childList: true });

        // 延迟启动
        scheduleInit(500);

        return { init, destroy };
    })();

    // ======================
    // 模块24：聊天输入框固定高度
    // ======================
    (function () {
        'use strict';

        var MODULE_KEY = 'chatInputExpander';
        var activeSession = null;
        var discoveryObserver = null;
        var KEYBOARD_HEIGHT_DELTA = 60;
        var restingLayoutHeight = window.innerHeight;
        var restingViewportHeight = window.visualViewport?.height || window.innerHeight;

        function isEnabled() {
            return typeof window.isPageModuleEnabled === 'function' ? window.isPageModuleEnabled(MODULE_KEY) : true;
        }

        // 动态注入样式，支持浅色和深色模式，且通过媒体查询实现响应式布局
        function injectStyles() {
            var styleId = 'sc-chat-input-expander-style';
            var existingStyle = document.getElementById(styleId);
            var isDark = typeof DM === 'function' ? DM() : false;

            // 读取自定义扩大高度（桌面/移动端分开存储），未设置时沿用默认值
            var desktopHeight = readCustomHeight('chatInputExpanderHeight', 130);
            var mobileHeight = readCustomHeight('chatInputExpanderHeightMobile', 90);

            // 依据深浅色模式采用不同的蓝色阴影透明度以保证视觉高级感
            var shadowColor = isDark ? 'rgba(33, 150, 243, 0.5)' : 'rgba(33, 150, 243, 0.3)';
            var styleText = `
                /* 只过渡视觉状态；textarea 高度必须即时重绘，避免新聊天室首次聚焦时丢背景。 */
                .sc-chat-textarea-transition {
                    transition: box-shadow 0.2s, border-color 0.2s !important;
                }

                /* 聊天输入框的固定展开状态（默认桌面端/平板） */
                .sc-chat-textarea-focused {
                    height: var(--sc-chat-input-height, ${desktopHeight}px) !important;
                    top: 0px !important;
                    bottom: 0px !important;
                    border-color: #2196F3 !important;
                    box-shadow: 0 0 10px ${shadowColor} !important;
                }
                /* 使输入框紧邻的前置高亮渲染 div 的高度同步拉伸，防止文本输入层级错位导致输入法定位失灵被覆盖 */
                .sc-chat-wrap-focused > div {
                    height: var(--sc-chat-input-height, ${desktopHeight}px) !important;
                    min-height: var(--sc-chat-input-height, ${desktopHeight}px) !important;
                }
                .sc-chat-input-group-focused {
                    height: var(--sc-chat-input-height, ${desktopHeight}px) !important;
                }
                /* 发送按钮容器高度扩大，并利用 vertical-align 靠底对齐，保持原有 table-cell 布局不被破坏 */
                .sc-chat-btn-focused {
                    height: var(--sc-chat-input-height, ${desktopHeight}px) !important;
                    vertical-align: bottom !important;
                }
                .sc-chat-outer-focused {
                    height: calc(var(--sc-chat-input-height, ${desktopHeight}px) + 8px) !important;
                    flex-shrink: 0;
                }
                /* 手机限制页面外壳；无外壳时限制聊天室，保留原生 flex 排布。 */
                .sc-chat-room-constrained {
                    max-height: var(--sc-chat-room-max-height) !important;
                    box-sizing: border-box;
                }

                /* 移动端/小屏幕适配：防止弹出的虚拟键盘和过大输入框遮挡全部屏幕 */
                @media (max-width: 767px) {
                    .sc-chat-textarea-focused {
                        height: var(--sc-chat-input-height, ${mobileHeight}px) !important;
                    }
                    .sc-chat-wrap-focused > div {
                        height: var(--sc-chat-input-height, ${mobileHeight}px) !important;
                        min-height: var(--sc-chat-input-height, ${mobileHeight}px) !important;
                    }
                    .sc-chat-input-group-focused {
                        height: var(--sc-chat-input-height, ${mobileHeight}px) !important;
                    }
                    .sc-chat-btn-focused {
                        height: var(--sc-chat-input-height, ${mobileHeight}px) !important;
                    }
                    .sc-chat-outer-focused {
                        height: calc(var(--sc-chat-input-height, ${mobileHeight}px) + 8px) !important;
                    }
                }
            `;

            if (existingStyle) {
                existingStyle.textContent = styleText;
            } else {
                var style = document.createElement('style');
                style.id = styleId;
                style.textContent = styleText;
                document.head.appendChild(style);
            }
        }

        function ensureStyles() {
            // 聚焦和“回复”会高频触发，已有样式表直接复用；整表重写会让 textarea 背景在首帧重绘时丢失。
            if (!document.getElementById('sc-chat-input-expander-style')) injectStyles();
        }

        // 读取自定义扩大高度（px），非法值回退默认，仅保留最小下限防止塌陷
        function readCustomHeight(key, fallback) {
            try {
                var cfg = JSON.parse(localStorage.getItem('SC_PageActions_Settings') || '{}');
                var value = parseInt(cfg[key], 10);
                if (!isFinite(value)) return fallback;
                return Math.max(40, value);
            } catch (e) {
                return fallback;
            }
        }

        // 识别聊天输入框（通过 DOM 结构与聊天室特有特征判定，不依赖文本内容）
        function isChatInput(el) {
            if (!el || el.tagName !== 'TEXTAREA') return false;

            // 1. 必须位于 input-group 容器中
            var inputGroup = el.closest('.input-group');
            if (!inputGroup) return false;

            // 2. 向上寻找祖先节点，直到找到包含聊天记录容器的公共祖先（不限制层数以确保 100% 兼容）
            var isInsideChat = false;
            var cur = el.parentElement;
            while (cur && cur !== document.body) {
                if (cur.classList.contains('e1llepen1') ||
                    cur.querySelector('.e1llepen2') ||
                    cur.querySelector('div[style*="column-reverse"]')) {
                    isInsideChat = true;
                    break;
                }
                cur = cur.parentElement;
            }

            // console.log('[SC-ChatInputExpander] 检测输入框焦点:', el, '判定是否为聊天框:', isInsideChat);
            return isInsideChat;
        }

        // 动态定位关联的容器节点
        function findContainers(textarea) {
            var inputGroup = textarea.closest('.input-group');
            var btnContainer = inputGroup ? inputGroup.querySelector('.input-group-btn') : null;
            var outerContainer = null;

            // 1. 向上寻找整个聊天窗的容器（参考模块23检测逻辑）
            var chatRoom = textarea.closest('.e1llepen1');
            if (!chatRoom) {
                var cur = textarea.parentElement;
                while (cur && cur !== document.body) {
                    if (cur.querySelector('.e1llepen2') || cur.querySelector('div[style*="column-reverse"]')) {
                        chatRoom = cur;
                        break;
                    }
                    cur = cur.parentElement;
                }
            }

            // 2. 输入框的最外层包装容器必然是聊天窗 chatRoom 的直接子节点
            if (chatRoom) {
                var cur = textarea.parentElement;
                while (cur && cur !== chatRoom) {
                    if (cur.parentElement === chatRoom) {
                        outerContainer = cur;
                        break;
                    }
                    cur = cur.parentElement;
                }
            }

            // 3. 兜底保护：若上述算法未定位到，则降级使用 inputGroup 往上两层
            if (!outerContainer && inputGroup) {
                outerContainer = inputGroup.parentElement;
                if (outerContainer && outerContainer.style.width === '100%') {
                    outerContainer = outerContainer.parentElement;
                }
            }

            /*
            console.log('[SC-ChatInputExpander] 定位到的容器:', {
                inputGroup: inputGroup,
                btnContainer: btnContainer,
                outerContainer: outerContainer
            });
            */

            // 消息区是输入区的兄弟项；新版游戏的滚动容器外还有一层 flex 包装。
            var messageArea = chatRoom && Array.from(chatRoom.children).find(function (child) {
                return child !== outerContainer && (child.matches('.e1llepen2, div[style*="column-reverse"]') ||
                    child.querySelector('.e1llepen2, div[style*="column-reverse"]'));
            });
            // 原生页面外壳包含主内容与底部菜单；只限制中间聊天室会留下侧栏/导航遮挡。
            var pageShell = chatRoom;
            while (pageShell && pageShell !== document.body) {
                var shellStyle = getComputedStyle(pageShell);
                var mainContent = Array.from(pageShell.children).find(function (child) {
                    return child !== chatRoom && child.contains(chatRoom);
                });
                var mainStyle = mainContent && getComputedStyle(mainContent);
                // 游戏在键盘激活时可能尚未挂载或主动隐藏菜单，仍可由主内容的 flex/滚动结构识别外壳。
                if (shellStyle.display === 'flex' && shellStyle.flexDirection === 'column' &&
                    ((pageShell.querySelector('#menu-chat') && pageShell.querySelector('#menu-map')) ||
                        (mainStyle?.overflowY === 'auto' && Number(mainStyle.flexGrow) > 0))) break;
                pageShell = pageShell.parentElement;
            }
            return {
                chatRoom: chatRoom,
                pageShell: pageShell !== document.body ? pageShell : null,
                messageArea: messageArea,
                inputGroup: inputGroup,
                btnContainer: btnContainer,
                outerContainer: outerContainer
            };
        }

        function ensureChatInputSession() {
            if (!isEnabled() || activeSession?.textarea?.isConnected) return;
            var textareas = document.querySelectorAll('textarea');
            for (var i = 0; i < textareas.length; i++) {
                if (isChatInput(textareas[i])) {
                    expandInput(textareas[i]);
                    return;
                }
            }
        }

        function observeMutationTarget(observer, target, options) {
            if (observer && target && target.nodeType === 1 && target.isConnected) {
                observer.observe(target, options);
            }
        }

        // 初始化模块，并在聊天输入框尚未渲染时等待 React 挂载。
        function init() {
            if (!isEnabled()) return;
            injectStyles();
            if (!discoveryObserver && document.body) {
                discoveryObserver = new MutationObserver(function () {
                    ensureChatInputSession();
                });
                observeMutationTarget(discoveryObserver, document.body, { childList: true, subtree: true });
            }
            ensureChatInputSession();
        }

        // 停止当前聊天室的布局跟踪；关闭开关、离开页面或 React 移除节点时调用。
        function stopTracking() {
            var session = activeSession;
            if (!session) return;
            if (session.frame !== null) cancelAnimationFrame(session.frame);
            clearTimeout(session.settleTimer);
            session.frame = null;
            session.settleTimer = null;
            session.resizeObserver?.disconnect();
            session.viewport?.removeEventListener('resize', requestLayout);
            session.viewport?.removeEventListener('scroll', requestLayout);
            window.removeEventListener('resize', requestLayout);
            window.removeEventListener('orientationchange', requestLayout);
            session.listening = false;
        }

        function setLayoutProperty(element, name, value) {
            // ResizeObserver 会观察自身引起的布局变化；相同值不重复写入，避免反馈循环。
            if (element.style.getPropertyValue(name) !== value) element.style.setProperty(name, value);
        }

        function clearLayoutConstraint(element) {
            if (!element) return;
            if (element.classList.contains('sc-chat-room-constrained')) element.classList.remove('sc-chat-room-constrained');
            if (element.style.getPropertyValue('--sc-chat-room-max-height')) element.style.removeProperty('--sc-chat-room-max-height');
        }

        function getViewportMetrics() {
            var viewport = window.visualViewport;
            var height = viewport?.height || window.innerHeight;
            var top = viewport?.offsetTop || 0;
            return {
                layoutHeight: window.innerHeight,
                height: height,
                top: top,
                bottom: top + height
            };
        }

        function refreshRestingViewport() {
            var active = document.activeElement;
            if (activeSession || active?.matches('textarea, input, [contenteditable="true"]')) return;
            var metrics = getViewportMetrics();
            restingLayoutHeight = metrics.layoutHeight;
            restingViewportHeight = metrics.height;
        }

        function getMobileLayoutMode(session, metrics) {
            // 浏览器已经缩短布局视口时，原生 100% 高度会自行适配；再改外壳会造成双重收缩。
            if (session.initialLayoutHeight - metrics.layoutHeight > KEYBOARD_HEIGHT_DELTA) return 'native';
            // 只有 visualViewport 缩小时，才需要把游戏外壳贴到键盘上沿。
            if (session.initialViewportHeight - metrics.height > KEYBOARD_HEIGHT_DELTA) return 'shell';
            return 'input-only';
        }

        function observeRoomChildren(session) {
            var room = session.containers.chatRoom;
            if (!room || !session.resizeObserver) return;
            var children = new Set(room.children);
            session.observedChildren.forEach(function (child) {
                if (!children.has(child) && child?.isConnected) session.resizeObserver.unobserve(child);
            });
            children.forEach(function (child) {
                if (child?.isConnected && !session.observedChildren.has(child)) session.resizeObserver.observe(child);
            });
            session.observedChildren = children;
        }

        function applyExpandedClasses(session) {
            var textarea = session.textarea;
            var containers = session.containers;
            textarea.classList.add('sc-chat-textarea-transition');
            textarea.classList.add('sc-chat-textarea-focused');
            if (session.parent) session.parent.classList.add('sc-chat-wrap-focused');
            if (containers.inputGroup) containers.inputGroup.classList.add('sc-chat-input-group-focused');
            if (containers.btnContainer) containers.btnContainer.classList.add('sc-chat-btn-focused');
            if (containers.outerContainer) containers.outerContainer.classList.add('sc-chat-outer-focused');
            session.expanded = true;
        }

        function installLayoutObservers(session) {
            if (session.layoutObserversInstalled) return;
            session.layoutObserversInstalled = true;
            if (typeof ResizeObserver === 'function') session.resizeObserver = new ResizeObserver(queueLayout);
            var ancestor = session.containers.chatRoom;
            while (ancestor) {
                if (ancestor.isConnected) session.resizeObserver?.observe(ancestor);
                if (ancestor !== document.body && ancestor.isConnected) {
                    observeMutationTarget(session.observer, ancestor, { attributes: true, attributeFilter: ['class', 'style'] });
                }
                ancestor = ancestor.parentElement;
            }
            observeRoomChildren(session);
        }

        function renderLayout(session, metrics) {
            var desired = readCustomHeight(session.mobile ? 'chatInputExpanderHeightMobile' : 'chatInputExpanderHeight',
                session.mobile ? 90 : 130);
            var outer = session.containers.outerContainer || session.containers.inputGroup;
            if (!outer) return;
            var room = session.containers.chatRoom;
            var shell = session.containers.pageShell;
            var top = metrics.top + 8;
            var bottom = metrics.bottom - 8;
            var available = metrics.height - 24;

            if (session.mobile) {
                if (session.mobileLayout === 'shell' && shell?.isConnected) {
                    var shellTop = shell.getBoundingClientRect().top;
                    // 外壳底边直接贴合可见视口，保留小数尺寸，避免菜单下方出现细条。
                    setLayoutProperty(shell, '--sc-chat-room-max-height', Math.max(0, metrics.bottom - shellTop) + 'px');
                    if (!shell.classList.contains('sc-chat-room-constrained')) shell.classList.add('sc-chat-room-constrained');
                    clearLayoutConstraint(room);
                } else if (session.mobileLayout === 'shell' && room?.isConnected) {
                    // 页面外壳未识别时限制聊天室本身，避免固定高度输入区被键盘遮挡。
                    var roomTop = room.getBoundingClientRect().top;
                    setLayoutProperty(room, '--sc-chat-room-max-height', Math.max(0, metrics.bottom - roomTop - 8) + 'px');
                    if (!room.classList.contains('sc-chat-room-constrained')) room.classList.add('sc-chat-room-constrained');
                    clearLayoutConstraint(shell);
                } else {
                    clearLayoutConstraint(shell);
                    clearLayoutConstraint(room);
                }
            } else {
                clearLayoutConstraint(shell);
            }

            if (room?.isConnected) {
                var roomTop = room.getBoundingClientRect().top;
                if (!session.mobile) {
                    setLayoutProperty(room, '--sc-chat-room-max-height', Math.max(0, Math.floor(bottom - roomTop)) + 'px');
                    if (!room.classList.contains('sc-chat-room-constrained')) room.classList.add('sc-chat-room-constrained');
                }
                var roomRect = room.getBoundingClientRect();
                var messageArea = session.containers.messageArea;
                var contentTop = messageArea?.isConnected ? messageArea.getBoundingClientRect().top : roomRect.top;
                // 扣除标题/置顶区和至少两行消息，避免展开后的输入区覆盖消息。
                available = Math.min(bottom, roomRect.bottom) - Math.max(top, contentTop) - 8 - 48;
            }

            var fitted = Math.min(desired, Math.max(40, Math.floor(available)));
            setLayoutProperty(outer, '--sc-chat-input-height', fitted + 'px');
        }

        function updateLayout() {
            var session = activeSession;
            if (!session) return;
            session.frame = null;
            if (!isEnabled() || !session.textarea.isConnected || session.url !== location.href) {
                collapseAll();
                return;
            }
            if (!session.listening) return;

            session.mobile = window.matchMedia('(max-width: 767px)').matches;
            var metrics = getViewportMetrics();
            if (!session.expanded) {
                applyExpandedClasses(session);
                installLayoutObservers(session);
            }
            session.mobileLayout = session.mobile ? getMobileLayoutMode(session, metrics) : 'room';
            renderLayout(session, metrics);
        }

        function queueLayout() {
            if (activeSession?.listening) {
                if (activeSession.frame !== null) return;
                activeSession.frame = requestAnimationFrame(updateLayout);
            }
        }

        function requestLayout() {
            if (!activeSession?.listening) return;
            queueLayout();
            clearTimeout(activeSession.settleTimer);
            // 复核键盘动画后的布局；更晚的游戏重排由 ResizeObserver 继续跟踪。
            activeSession.settleTimer = setTimeout(function () { queueLayout(); }, 250);
        }

        function startTracking(textarea, containers) {
            if (!document.body || !textarea.isConnected) return;
            activeSession = {
                textarea: textarea, containers: containers, parent: textarea.parentElement,
                viewport: window.visualViewport, url: location.href,
                initialLayoutHeight: restingLayoutHeight, initialViewportHeight: restingViewportHeight,
                mobile: window.matchMedia('(max-width: 767px)').matches,
                expanded: false, mobileLayout: 'none',
                frame: null, settleTimer: null, listening: true, observer: null,
                resizeObserver: null, observedChildren: new Set(), layoutObserversInstalled: false
            };
            var session = activeSession;
            session.viewport?.addEventListener('resize', requestLayout);
            session.viewport?.addEventListener('scroll', requestLayout);
            window.addEventListener('resize', requestLayout);
            window.addEventListener('orientationchange', requestLayout);
            // React 移除节点不一定触发 focusout，保留引用以清理所有原容器。
            session.observer = new MutationObserver(records => {
                if (activeSession !== session) return;
                if (!textarea.isConnected || session.url !== location.href) {
                    cleanupSession(session);
                    if (session.url === location.href) ensureChatInputSession();
                    return;
                }
                if (!session.listening) return;
                var currentContainers = session.containers;
                if (textarea.parentElement !== session.parent ||
                    (currentContainers.chatRoom && !currentContainers.chatRoom.contains(textarea))) {
                    expandInput(textarea);
                    return;
                }
                if (records.some(record => record.type === 'attributes' ||
                    record.target.contains(textarea) || currentContainers.chatRoom?.contains(record.target))) {
                    var nextContainers = findContainers(textarea);
                    if (nextContainers.chatRoom !== currentContainers.chatRoom ||
                        nextContainers.outerContainer !== currentContainers.outerContainer ||
                        nextContainers.inputGroup !== currentContainers.inputGroup ||
                        nextContainers.btnContainer !== currentContainers.btnContainer ||
                        nextContainers.pageShell !== currentContainers.pageShell) {
                        expandInput(textarea);
                        return;
                    }
                    currentContainers.messageArea = nextContainers.messageArea;
                    if (session.layoutObserversInstalled) observeRoomChildren(session);
                    queueLayout();
                }
            });
            if (!document.body?.isConnected) {
                collapseContainers(textarea);
                return;
            }
            observeMutationTarget(session.observer, document.body, { childList: true, subtree: true });
            queueLayout();
        }

        function cleanupSession(session) {
            if (!session) return;
            var textarea = session.textarea;
            var containers = session.containers || {};
            if (activeSession === session) {
                stopTracking();
                activeSession = null;
            }
            session.observer?.disconnect();
            clearLayoutConstraint(containers.pageShell);
            clearLayoutConstraint(containers.chatRoom);
            textarea?.classList.remove('sc-chat-textarea-transition', 'sc-chat-textarea-focused');
            session.parent?.classList.remove('sc-chat-wrap-focused');
            containers.inputGroup?.classList.remove('sc-chat-input-group-focused');
            containers.btnContainer?.classList.remove('sc-chat-btn-focused');
            containers.outerContainer?.classList.remove('sc-chat-outer-focused');
            var outer = containers.outerContainer || containers.inputGroup;
            outer?.style.removeProperty('--sc-chat-input-height');
        }

        // 收缩单个输入框关联的所有容器
        function collapseContainers(textarea) {
            var session = activeSession?.textarea === textarea ? activeSession : null;
            var containers = session ? session.containers : findContainers(textarea);
            if (session) {
                stopTracking();
                session.observer?.disconnect();
                clearLayoutConstraint(containers.pageShell);
                clearLayoutConstraint(containers.chatRoom);
                activeSession = null;
            }
            textarea.classList.remove('sc-chat-textarea-transition');
            textarea.classList.remove('sc-chat-textarea-focused');

            var parent = session ? session.parent : textarea.parentElement;
            if (parent) {
                parent.classList.remove('sc-chat-wrap-focused');
            }

            if (containers.inputGroup) {
                containers.inputGroup.classList.remove('sc-chat-input-group-focused');
            }
            if (containers.btnContainer) {
                containers.btnContainer.classList.remove('sc-chat-btn-focused');
            }
            if (containers.outerContainer) {
                containers.outerContainer.classList.remove('sc-chat-outer-focused');
            }
            var outer = containers.outerContainer || containers.inputGroup;
            if (outer) {
                outer.style.removeProperty('--sc-chat-input-height');
            }
        }

        // 收缩所有已展开的聊天输入框
        function collapseAll() {
            if (activeSession) collapseContainers(activeSession.textarea);
            var expanded = document.querySelectorAll('.sc-chat-textarea-focused');
            for (var i = 0; i < expanded.length; i++) {
                collapseContainers(expanded[i]);
            }
        }

        // 利用全局事件代理监听焦点，避免 React 重新渲染页面导致绑定失效。
        // 固定高度模式下，焦点只负责触发布局复核，不再控制展开/收缩。
        function expandInput(target) {
            if (!isEnabled()) return;
            if (target?.isConnected && isChatInput(target)) {
                collapseAll();
                ensureStyles();
                var containers = findContainers(target);
                startTracking(target, containers);
            }
        }
        document.addEventListener('focusin', function (e) {
            expandInput(e.target);
        });

        document.addEventListener('focusout', function (e) {
            var target = e.target;
            if (isChatInput(target) && activeSession?.textarea === target) requestLayout();
        });

        window.addEventListener('resize', refreshRestingViewport);
        window.visualViewport?.addEventListener('resize', refreshRestingViewport);
        window.addEventListener('orientationchange', refreshRestingViewport);

        // 立即初始化以注入样式
        init();

        // 供设置面板在修改自定义高度后立即重新生成样式
        window.scChatInputExpanderApplyStyles = function () {
            if (!isEnabled()) {
                discoveryObserver?.disconnect();
                discoveryObserver = null;
                collapseAll();
                return;
            }
            init();
            injectStyles();
            var activeEl = document.activeElement;
            if (activeSession?.textarea?.isConnected) {
                queueLayout();
            } else if (isChatInput(activeEl)) {
                expandInput(activeEl);
            } else {
                ensureChatInputSession();
            }
        };
    })();

    // ======================
    // 检测更新模块
    // ======================
    const UPDATE_IGNORE_KEY = 'sc_autoMaxPPHPL_ignored_version';

    function compareVersions(v1, v2) {
        const a = v1.split('.').map(Number);
        const b = v2.split('.').map(Number);
        const len = Math.max(a.length, b.length);
        for (let i = 0; i < len; i++) {
            const num1 = a[i] || 0;
            const num2 = b[i] || 0;
            if (num1 > num2) return 1;
            if (num1 < num2) return -1;
        }
        return 0;
    }

    function showUpdateToast(version, changelog, downloadUrl) {
        const dUp = DM();
        // 1. 注入样式
        const style = document.createElement('style');
        style.textContent = `
            .sc-update-toast {
                position: fixed; top: -80px; left: 50%; transform: translateX(-50%);
                z-index: 10001; background: #2196F3; color: white;
                padding: 10px 20px; border-radius: 50px; cursor: pointer;
                box-shadow: 0 4px 15px rgba(0,0,0,0.2);
                transition: all 0.4s cubic-bezier(0.165, 0.84, 0.44, 1);
                max-width: 90vw; width: max-content;
                font-family: sans-serif; box-sizing: border-box;
            }
            .sc-update-toast.show { top: 20px; }

            /* 多个脚本同时提示时，后出现的弹窗向下错开，避免叠在一起 */
            .sc-update-toast-autoMaxPPHPL.show ~ .sc-update-toast.show,
            .sc-update-toast.show ~ .sc-update-toast-autoMaxPPHPL.show { top: 80px; }

            /* 展开后的卡片样式 */
            .sc-update-toast.expanded {
                border-radius: 12px; padding: 20px; width: 400px;
                background: ${dUp ? '#1e1e1e' : '#ffffff'}; color: ${dUp ? '#efefef' : '#333'}; cursor: default;
                border-top: 5px solid #2196F3;
            }

            .sc-update-header {
                margin: 0; font-size: 14px; font-weight: bold;
                display: flex; align-items: center; justify-content: center; gap: 8px;
            }
            .sc-update-toast.expanded .sc-update-header {
                color: #2196F3; font-size: 18px; justify-content: flex-start;
            }

            /* 右上角关闭按钮 */
            .sc-update-close {
                position: absolute; top: 10px; right: 12px;
                display: none; cursor: pointer; font-size: 20px; color: ${dUp ? '#aaa' : '#999'};
                line-height: 1; padding: 5px;
            }
            .sc-update-toast.expanded .sc-update-close { display: block; }
            .sc-update-close:hover { color: ${dUp ? '#ccc' : '#333'}; }

            /* 内容区域 */
            .sc-update-body {
                max-height: 0; opacity: 0; transition: all 0.3s ease; overflow: hidden;
            }
            .sc-update-toast.expanded .sc-update-body {
                max-height: 400px; opacity: 1; margin-top: 15px;
            }

            .sc-changelog-box {
                background: ${dUp ? '#2a2a2a' : '#f5f7f9'}; padding: 12px; border-radius: 6px;
                margin: 10px 0; color: ${dUp ? '#ccc' : '#555'}; font-size: 13px;
                border-left: 3px solid ${dUp ? '#555' : '#ddd'}; max-height: 150px; overflow-y: auto;
            }

            /* 底部按钮区域 */
            .sc-update-actions {
                display: flex; justify-content: space-between; align-items: center; margin-top: 20px;
            }
            .sc-btn { padding: 8px 16px; border-radius: 6px; border: none; cursor: pointer; font-size: 12px; font-weight: bold; }
            .sc-btn-primary { background: #2196F3; color: white; }
            .sc-btn-link { background: transparent; color: ${dUp ? '#aaa' : '#999'}; text-decoration: underline; padding: 8px 0; }
            .sc-btn-link:hover { color: ${dUp ? '#ccc' : '#666'}; }
        `;
        document.head.appendChild(style);

        // 2. HTML 结构
        const toast = document.createElement('div');
        toast.className = 'sc-update-toast sc-update-toast-autoMaxPPHPL';
        toast.innerHTML = `
            <div class="sc-update-close" id="sc-autoMax-close" title="暂时关闭">&times;</div>
            <div class="sc-update-header" id="sc-autoMax-title">自动计算最大时利润插件 发现新版本 v${version} (点击查看)</div>
            <div class="sc-update-body">
                <p style="margin:0; font-weight:bold;">更新日志：</p>
                <div class="sc-changelog-box">${changelog.replace(/\n/g, '<br>') || '修复已知问题，优化性能。'}</div>
                <p style="font-size: 11px; color: ${dUp ? '#aaa' : '#999'}; margin: 10px 0;">
                    提示：忽略后将不再提示此版本。
                </p>
                <div class="sc-update-actions">
                    <button class="sc-btn sc-btn-link" id="sc-autoMax-ignore-forever">忽略此次更新</button>
                    <button class="sc-btn sc-btn-primary" id="sc-autoMax-confirm">前往更新</button>
                </div>
            </div>
        `;
        document.body.appendChild(toast);

        // 3. 入场
        setTimeout(() => toast.classList.add('show'), 100);

        // 4. 交互逻辑

        // 点击展开
        toast.onclick = (e) => {
            if (!toast.classList.contains('expanded')) {
                toast.classList.add('expanded');
                toast.querySelector('#sc-autoMax-title').innerHTML = `自动计算最大时利润插件 新版本：v${version}`;
            }
        };

        // 右上角关闭：仅仅是本次消失
        toast.querySelector('#sc-autoMax-close').onclick = (e) => {
            e.stopPropagation();
            toast.classList.remove('show');
            setTimeout(() => toast.remove(), 400);
        };

        // 左下角：忽略此版本
        toast.querySelector('#sc-autoMax-ignore-forever').onclick = (e) => {
            e.stopPropagation();
            localStorage.setItem(UPDATE_IGNORE_KEY, version);
            toast.classList.remove('show');
            setTimeout(() => toast.remove(), 400);
        };

        // 右下角：去更新
        toast.querySelector('#sc-autoMax-confirm').onclick = (e) => {
            e.stopPropagation();
            window.open(downloadUrl, '_blank');
            toast.classList.remove('show');
            setTimeout(() => toast.remove(), 400);
        };
    }

    function checkUpdate() {
        const scriptUrl = 'https://sc.22-7.top/scripts/autoMaxPPHPL.user.js?t=' + Date.now();
        const downloadUrl = 'https://sc.22-7.top/scripts/autoMaxPPHPL.user.js';
        // @changelog    修复因用时太短导致的工资计算误差提前中断时利润遍历问题

        fetch(scriptUrl)
            .then(res => res.text())
            .then(remoteText => {
                const matchVersion = remoteText.match(/^\s*\/\/\s*@version\s+([0-9.]+)/m);
                const matchChange = remoteText.match(/^\s*\/\/\s*@changelog\s+(.+)/m);
                if (!matchVersion) return;

                latestVersion = matchVersion[1]; // 确保全局变量被更新

                const changeLog = matchChange ? matchChange[1] : '';

                // 1. 首先进行版本比较
                const isNewer = compareVersions(latestVersion, localVersion) > 0;

                // 2. 只有确实有新版本时，才将 hasNewVersion 设为 true
                if (isNewer) {
                    hasNewVersion = true; // 恢复你的原有逻辑
                    console.log(`📢 发现新版本 v${latestVersion}`);

                    // 3. 检查是否被用户手动忽略过
                    const ignoredVersion = localStorage.getItem(UPDATE_IGNORE_KEY);
                    if (ignoredVersion && compareVersions(ignoredVersion, latestVersion) >= 0) {
                        console.log(`[Update] 用户已忽略此版本，不弹出 UI 提示`);
                        return;
                    }

                    // 4. 如果没有被忽略，则弹出 UI 提示
                    showUpdateToast(latestVersion, changeLog, downloadUrl);
                } else {
                    hasNewVersion = false;
                    console.log("✅ 当前已是最新版本");
                }
            })
            .catch(err => {
                console.error('检查更新失败', err);
                hasNewVersion = false; // 失败时默认为 false
            });
    }

    // 延迟执行，避开页面初始加载高峰
    setTimeout(checkUpdate, 3000);
})();
