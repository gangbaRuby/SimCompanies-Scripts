const BUILDING_NAME_PREFIX = 'be-bl-';

// 当前翻译键使用数字建筑 ID。旧字符编码只在 API/快照读取边界转换。
export const BUILDING_NAMES = Object.freeze({
    'be-bl-1': '汽车研发所',
    'be-bl-2': '畜牧实验室',
    'be-bl-3': '化学实验室',
    'be-bl-4': '五金商店',
    'be-bl-5': '屠宰场',
    'be-bl-6': '时装设计中心',
    'be-bl-7': '总承包商',
    'be-bl-8': '物理学实验室',
    'be-bl-9': '磨坊',
    'be-bl-10': '烘焙厂',
    'be-bl-11': '食品加工厂',
    'be-bl-12': '发射台',
    'be-bl-13': '中央厨房',
    'be-bl-14': '银行',
    'be-bl-15': '混凝土厂',
    'be-bl-16': '作物研究中心',
    'be-bl-17': '厨房',
    'be-bl-18': '餐馆',
    'be-bl-19': '软件研发院',
    'be-bl-20': '建材厂',
    'be-bl-21': '汽车厂',
    'be-bl-22': '车行',
    'be-bl-23': '神庙',
    'be-bl-24': '公园',
    'be-bl-25': '人工湖',
    'be-bl-26': '饮料工厂',
    'be-bl-27': '航空航天厂',
    'be-bl-28': '航空电子器件厂',
    'be-bl-29': '垂直整合设施',
    'be-bl-30': '机库',
    'be-bl-31': '加油站',
    'be-bl-32': '销售办公室',
    'be-bl-33': '电子产品商店',
    'be-bl-34': '推进器工厂',
    'be-bl-35': '发电厂',
    'be-bl-36': '牧场',
    'be-bl-37': '生鲜商店',
    'be-bl-38': '时装商店',
    'be-bl-39': '电子产品厂',
    'be-bl-40': '矿井',
    'be-bl-41': '时装厂',
    'be-bl-42': '油井',
    'be-bl-43': '农场',
    'be-bl-44': '采石场',
    'be-bl-45': '炼油厂',
    'be-bl-46': '货运站',
    'be-bl-47': '水库',
    'be-bl-48': '材料加工厂',
    'be-bl-49': '万圣节集市',
    'be-bl-50': 'Xmas市场',
    'be-bl-51': '森林苗圃',
    'be-bl-52': '学院',
    'be-bl-53': '沙滩集市',
    'be-bl-54': '春季集市'
});

const LEGACY_BUILDING_IDS = Object.freeze({
    "0": 30,
    "1": 21,
    "2": 22,
    "3": 23,
    "4": 24,
    "5": 25,
    "6": 26,
    "7": 27,
    "8": 28,
    "9": 29,
    "a": 1,
    "b": 2,
    "c": 3,
    "d": 4,
    "e": 5,
    "f": 6,
    "g": 7,
    "h": 8,
    "i": 9,
    "j": 10,
    "k": 11,
    "l": 12,
    "m": 13,
    "n": 14,
    "o": 15,
    "p": 16,
    "q": 17,
    "r": 18,
    "s": 19,
    "x": 20,
    "A": 31,
    "B": 32,
    "C": 33,
    "D": 34,
    "E": 35,
    "F": 36,
    "G": 37,
    "H": 38,
    "L": 39,
    "M": 40,
    "T": 41,
    "O": 42,
    "P": 43,
    "Q": 44,
    "R": 45,
    "S": 46,
    "W": 47,
    "Y": 48,
    "t": 49,
    "u": 50,
    "v": 51,
    "y": 52,
    "z": 53,
    "I": 54
});

// 仅用于 API kind 和旧建筑快照：字符串是旧编码，数字是新 ID。
// DOM、翻译键和新版对象键中的数字字符串应直接按数字读取，不能走此转换。
export function normalizeBuildingKind(kind) {
    if (typeof kind === 'string' && Object.prototype.hasOwnProperty.call(LEGACY_BUILDING_IDS, kind)) {
        return LEGACY_BUILDING_IDS[kind];
    }
    if (typeof kind !== 'number' && (typeof kind !== 'string' || !/^[0-9]+$/.test(kind))) return null;
    const id = Number(kind);
    return Number.isInteger(id) && Object.prototype.hasOwnProperty.call(BUILDING_NAMES, BUILDING_NAME_PREFIX + id)
        ? id : null;
}

// 查询当前数字 ID；例如 be-bl-3/"3"/3 均为化学实验室。
export function getBuildingName(code, fallback = '') {
    if (code === undefined || code === null) return fallback;
    const rawCode = String(code);
    const key = rawCode.startsWith(BUILDING_NAME_PREFIX)
        ? rawCode
        : BUILDING_NAME_PREFIX + rawCode;
    return Object.prototype.hasOwnProperty.call(BUILDING_NAMES, key)
        ? BUILDING_NAMES[key]
        : fallback;
}
