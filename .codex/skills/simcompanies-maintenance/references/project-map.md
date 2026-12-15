# 项目地图

## 入口与路由

- `src/header.js`：Userscript 元数据。
- `src/index.js`：入口导入、遗留启动/UI、全局面板、自动更新器启动和其余兼容逻辑。
- `src/features/pageObserver.js`：SPA URL 检测，并通过 `window.SC_Modules` 分发功能。
- `src/features/pageModuleConfig.js`：页面功能开关状态辅助方法。

## 共享服务

- `src/core/state.js`：共享常量和版本状态。
- `src/core/network.js`：带重试的请求辅助方法。
- `src/core/storage.js`：区服识别与作用域存储键辅助方法。
- `src/core/requestHooks.js`：游戏请求拦截与缓存更新。
- `src/core/exportInfo.js`：排错信息导出注册、收集与下载。
- `src/features/dataStorage.js`：常量和区服数据持久化。
- `src/utils/ui.js`、`src/utils/uiComponents.js`：共享 UI 和开关辅助方法。

## 功能归属

- `incomingContractsHandler.js`：传入合同、MP、Worker、市场缓存、高价规则和接受确认。
- `resourceMarketHandler.js`：资源市场计算和控件。
- `outgoingContractMPHandler.js`：出库销售/合同 MP、VWAP 预设、价格建议和运输利润显示。
- `warehouseRetailProfit.js`：仓库零售利润。
- `reversePurchasePrice.js`：反推收购价插件菜单模块；采用带手机边距的手机优先紧凑布局，手机端参数两列、内容单列，资源按商店分类、按 ID 排序并支持单店折叠、全选和清空，品质使用多选标签，操作栏吸底；复用入库合同页的自定义高管数据入口、支持领域级经济周期覆盖、使用与交易所和合同一致的 CMO 时利润口径、每级时利润在平均价 0.01-10 倍范围内反推、资源×品质批量计算、领域级设置保存、Worker 计算与价格矩阵渲染、不可计算原因区分、表格资源文字显示与聊天格式复制、品质列溢出提醒和单项价格隐藏；可将保留价格合并覆盖 `SC_Contract_HighPrice_Settings` 中矩阵涉及资源品质的单独规则，不修改留空项及未涉及资源；插件菜单入口负责打开可关闭面板。
- `landscapeIdleBuildingHighlight.js`：地图空闲建筑高亮。
- `executivePoachingAlert.js`：地图高管被挖提醒，复用通知、报价与身份响应，按公司/领域缓存核对记录并显示最近的预计离开时间。
- `restaurantStockReminder.js`：餐馆备货提醒（菜单库存、每日消耗、剩余天数预警）。
- `chatMessageBlocker.js`：聊天室全局屏蔽（WebSocket 实时消息按 sender.id 过滤 + 消息组「屏蔽」按钮 + CSS 零高隐藏 + 导入当前领域游戏内黑名单；不改 HTTP 响应以防 fullHistory `r.length<30` 误判；名单全局键 `SC_ChatBlock_List`）。
- `executiveBoardroom.js`：自定义高管数据面板和已保存加成。

## 高风险检查

### 传入合同

检查路由匹配、卡片解析数据、常量/区服缓存、两个 Worker、市场请求完成顺序、Observer 防抖、React 卡片替换、高价计算、捕获阶段接受拦截和路由离开清理。

### 资源市场

检查资源路由、表格替换、数量监听、行 Worker、全局/表格 Observer、自定义高管状态和重复初始化。

### 出库合同

检查销售/合同路由、资源和品质识别、市场/VWAP 缓存、价格输入刷新、MP/VWAP 计算基础、运输利润 Observer 和 SPA 清理。

## 产物规则

`npm run build` 会将 `src/index.js` 打包为 `dist/autoMaxPPHPL_DEV.user.js`。
`npm run release -- "<更新说明>"` 是生成根目录 `autoMaxPPHPL.user.js` 的唯一支持方式；除非明确批准 `--version 1.x.y`，否则只递增补丁版本，使用不含 `(DEV)` 的正式元数据，并追加更新器读取的变更说明尾注。
