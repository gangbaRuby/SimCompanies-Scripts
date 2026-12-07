import { normalizeBuildingKind } from '../constants/buildingMap.js';


export const CONSTANTS_SCHEMA_VERSION = 'split-bundle-buildings-v2';

// 升级旧常量缓存与旧 bundle 的建筑字段；产品 dbLetter 和资源 ID 保持原值。
export function normalizeConstantsBuildingIds(constants) {
    if (!constants || typeof constants !== 'object') throw new Error('基础数据无法读取');
    const remap = table => {
        if (!table || typeof table !== 'object' || Array.isArray(table)) throw new Error('建筑数据缺失');
        const legacy = Object.keys(table).some(key => !/^[0-9]+$/.test(key));
        return Object.fromEntries(Object.entries(table).map(([key, value]) => {
            const id = legacy ? normalizeBuildingKind(key) : normalizeBuildingKind(Number(key));
            if (id === null) throw new Error('建筑类型无法识别');
            return [id, value];
        }));
    };
    const sales = remap(constants.data?.SALES);
    delete sales[18];
    delete sales[32];
    const salaries = remap(constants.buildingsSalaryModifier);
    if (Object.keys(salaries).length !== 54 || !Object.values(salaries).every(value => Number.isFinite(value) && value >= 0) ||
        Object.keys(sales).length !== 10 || !Object.values(sales).every(Array.isArray)) {
        throw new Error('建筑基础数据不完整，请重新更新基础数据');
    }
    const resources = constants.constantsResources;
    if (!resources || typeof resources !== 'object') throw new Error('物品基础数据缺失');
    const normalizedResources = Object.fromEntries(Object.entries(resources).map(([key, resource]) => {
        if (!resource || resource.producedAt == null) return [key, resource];
        const producedAt = normalizeBuildingKind(resource.producedAt);
        if (producedAt === null) throw new Error('物品生产建筑无法识别');
        return [key, { ...resource, producedAt }];
    }));
    return { ...constants, sourceSchema: CONSTANTS_SCHEMA_VERSION, data: { ...constants.data, SALES: sales },
        buildingsSalaryModifier: salaries, constantsResources: normalizedResources };
}

export const constantsData = (() => {
    // 私有变量存储处理后的内容
    let _processedData = null;

    // 获取并处理数据的逻辑
    const init = async () => {
        const Network = window.__SC_Network;
        try {
            const scriptTag = document.querySelector(
                'script[type="module"][crossorigin][src^="https://www.simcompanies.com/static/bundle/assets/index-"][src$=".js"]'
            );
            if (!scriptTag) throw new Error('未找到基本数据文件');

            // 正式版会将游戏常量懒加载到 GamePages 分包，需要与主包一并解析。
            const mainBundle = await Network.requestRaw(scriptTag.src);
            const gameChunkName = mainBundle.match(/GamePages-[A-Za-z0-9_-]+\.js/)?.[0];
            const gameBundle = gameChunkName
                ? await Network.requestRaw(new URL(gameChunkName, scriptTag.src).href)
                : '';
            const rawContent = mainBundle + '\n' + gameBundle;

            // 空数据
            const data = {};

            // 需要提取core的数据键列表
            const targetKeys = [
                'AVERAGE_SALARY',
                'SALES',
                'RETAIL_MODELING_QUALITY_WEIGHT'
            ];

            // 提取变量值（支持数字 / 布尔 / 对象）
            const extractValue = (variableName) => {
                const escapedVar = variableName.replace('$', '\\$');
                const varRegex = new RegExp(`[,{\\s]${escapedVar}\\s*=\\s*([^,;\\n\\r]+)`);
                const match = rawContent.match(varRegex);
                if (!match) {
                    console.warn(`变量未找到: ${variableName}`);
                    return null;
                }

                try {
                    const value = match[1].trim();
                    if (value.startsWith('{')) {
                        const objectRegex = new RegExp(`[,{\\s]${escapedVar}\\s*=\\s*(\\{[^}]*\\})`);
                        const matchAgain = rawContent.match(objectRegex);
                        if (matchAgain) {
                            return JSON.parse(matchAgain[1]
                                .replace(/([{,]\s*|\{\s*)([^\s":,{}]+)(?=\s*:)/g, '$1"$2"')
                                .replace(/:(\s*)\.(\d+)/g, ':$10.$2')
                            );
                        }
                    }
                    return JSON.parse(value.replace(/^\.(\d+)/, '0.$1'));
                } catch {
                    return match[1].trim();
                }
            };


            // 遍历 targetKeys，从 rawContent 中提取变量名并解析值
            targetKeys.forEach(key => {
                const keyMatch = rawContent.match(
                    new RegExp(`\\b${key}\\s*:\\s*([\\w$]+)`, 'm')
                );

                if (keyMatch) {
                    const varName = keyMatch[1];
                    data[key] = extractValue(varName);
                } else {
                    console.warn(`${key} 未找到`);
                }
            });

            // 按 dbLetter 所在的建筑对象读取工资，避免把相邻建筑或产品的数字编码混在一起。
            function extractSalaryModifiers(str) {
                const result = {};
                const dbLetterRegex = /dbLetter\s*:\s*(?:"([A-Za-z0-9])"|([0-9]+))\s*,/g;
                let match;
                while ((match = dbLetterRegex.exec(str)) !== null) {
                    const id = normalizeBuildingKind(match[1] ?? Number(match[2]));
                    if (id === null) continue;
                    const start = str.lastIndexOf('{', match.index);
                    if (start < 0) continue;
                    let depth = 0;
                    for (let index = start; index < str.length; index++) {
                        if (str[index] === '{') depth++;
                        else if (str[index] === '}') depth--;
                        if (depth !== 0) continue;
                        const salary = str.slice(start, index + 1).match(/salaryModifier\s*:\s*([.0-9]+)/);
                        if (salary) result[id] = Number(salary[1]);
                        break;
                    }
                }
                return result;
            }
            const buildingsSalaryModifier = extractSalaryModifiers(rawContent);

            // 提取物品不同周期的基本参数
            const extractJSONData = (str) => {
                // 匹配形如 "0: JSON.parse('...')" 或者 "0: JSON.parse(...)" 形式
                const regex = /(\d+):\s*JSON\.parse\((['"])(.*?)\2\)/g;
                const retailInfo = {};

                // 使用 matchAll 进行全局匹配
                for (const match of str.matchAll(regex)) {
                    const index = match[1];          // 捕获数字索引（0、1、2）
                    const jsonData = match[3];       // 获取 JSON.parse() 中的内容
                    // console.log('周期：' + index + '， 内容：' + jsonData);

                    try {
                        // 直接解析 JSON 内容
                        const parsedData = JSON.parse(jsonData);
                        // 将解析结果存入 retailInfo
                        retailInfo[index] = parsedData;
                    } catch (error) {
                        console.error("JSON 解析错误：", error, "数据：", jsonData);
                    }
                }

                return retailInfo;
            }
            const retailInfo = extractJSONData(rawContent);

            //提取物品基本数据
            const extractMntFromRaw = (str) => {
                const assignPattern = /(\w+)\s*=\s*{/g;
                let match;

                while ((match = assignPattern.exec(rawContent)) !== null) {
                    const startIndex = match.index + match[0].indexOf('{');
                    let braceCount = 1;
                    let endIndex = startIndex + 1;

                    while (braceCount > 0 && endIndex < rawContent.length) {
                        const char = rawContent[endIndex];
                        if (char === '{') braceCount++;
                        else if (char === '}') braceCount--;
                        endIndex++;
                    }

                    if (braceCount === 0) {
                        const objectString = rawContent.slice(startIndex, endIndex);
                        try {
                            const obj = eval('(' + objectString + ')');
                            if (
                                obj[1] && obj[1].dbLetter !== undefined &&
                                obj[150] && obj[150].producedFrom &&
                                obj[150].image?.includes("tree.png")
                            ) {
                                return obj;
                            }
                        } catch (e) { }
                    }
                }

                return null;
            }
            const constantsResources = JSON.parse(JSON.stringify(extractMntFromRaw(rawContent)));

            return normalizeConstantsBuildingIds({
                sourceSchema: CONSTANTS_SCHEMA_VERSION,
                data: data,
                buildingsSalaryModifier: buildingsSalaryModifier,
                retailInfo: retailInfo,
                constantsResources: constantsResources,
                timestamp: new Date().toISOString()
            });

        } catch (error) {
            console.error('初始化失败:', error);
            throw error;
        }
    };

    // 返回可访问处理结果的接口
    return {
        initialize: init,
        getData: () => _processedData
    };
})();
