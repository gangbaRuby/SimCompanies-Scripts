# 建筑数字 ID 兼容维护说明

游戏在 `DMfEgczc → CGLwWlfl` 更新中，将 54 类建筑的字符编码迁移为数字 ID 1–54。建筑成本、工资系数和产品归属保持不变；产品自身的 `dbLetter`、仓库资源 `kind` 和建筑实例 `id` 没有因此改号。

## 来源与转换边界

- `src/constants/buildingMap.js` 保存当前 `be-bl-<数字 ID>` 中文名称，并提供 `normalizeBuildingKind()` 读取 API `kind` 和旧建筑快照。旧字符串 `"3"` 对应神庙 23，数字 `3` 对应化学实验室；必须在转换前保留原始类型。
- 当前 DOM 的 `test-building-43`、`SALES` 对象的字符串键 `"4"`、翻译键 `be-bl-3` 和新版聊天标签 `:bd-2:` 使用当前数字 ID，不能当作旧快照字符串转换。
- 常量提取按 `dbLetter` 的字面量类型区分旧字符串与新数字。工资必须在该 `dbLetter` 自己的对象内读取；表情解析不得跨越下一条 `dbLetter`。
- `SALES` 将旧键转换后移除餐馆 18 和销售办公室 32，保持传统零售范围。`RETAIL_ADJUSTMENT` 的 2.28 系数对应销售办公室 32。

## 调用链与影响范围

1. `index.js → ConstantsAutoUpdater → constantsData → 主 index bundle + 动态定位的 GamePages bundle → Storage`：输出数字建筑键的工资、零售清单和产品 `producedAt`，供交易所、入库合同、市场处理、仓库零售、定价和反推收购价使用。
2. `requestHooks → 原有建筑 GET 响应 → 学院 52 / 银行 14 统计 → 原领域缓存 → 高管加成`：保留升级、购买和位置判断，不新增请求或改变公司/领域边界。
3. `pageObserver → SC_Modules → RestaurantStockReminder / salesOfficeHelper / LandscapeIdleBuildingHighlight → 原有 DOM/异步任务`：分别识别餐馆 18、销售办公室 32 和完整数字地图 class；地图排除银行、学院及休闲建筑 23/24/25。
4. `index.js 的 COO 模块 → 原建筑快照 → 数字工资表与管理费明细`：旧快照在读取时转换；工资金额、机器人倍率和原管理费用公式不变。
5. `chatEmojiPicker 启动副作用 → 原有面板与 bundle 解析 → 数字建筑标签`：名称复用共享映射，产品与建筑表情分别解析。

功能注册、`pageObserver` 路由、功能开关、Worker 消息、Observer、计时器和离页清理继续由原模块负责。本次仅调整数据识别；地图重新处理和关闭时先移除已有高亮，避免原有错误标记残留。

## 缓存衔接

- 基础缓存版本为 `split-bundle-buildings-v2`。启动检查可将完整的 `split-bundle-v1` 数据同步转换后继续使用，同时触发原有基础数据刷新。
- 工资缺失等损坏缓存不再供后续计算使用，等待原有更新任务重建。转换不改原时间戳，不修改资源 ID，也不迁移用户交易规则或建筑实例设置。
- 建筑快照保持原存储格式，各读取边界兼容旧字符串与新数字。
- `SC_EmojiPicker_Recent` 沿用原键，新写入格式为 `{version: 2, codes: [...]}`；原数组中的建筑标签只按旧协议转换一次，资源及其他表情保留。

## 验证

运行 `node --test tests/*.test.cjs` 和 `npm run check`。`tests/buildingIds.test.cjs` 覆盖数字冲突、新旧 bundle、分包定位、工资缺失、缓存升级、学院银行、COO、交易所等级、表情和地图高亮。真实游戏页面还需检查换楼、离页返回、React 重绘、开关、桌面/手机及深浅主题；未操作浏览器时不得声称已完成这些实测。
