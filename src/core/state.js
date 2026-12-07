export const state = {
    hasNewVersion: undefined,
    latestVersion: undefined,
    localVersion: typeof GM_info !== 'undefined' ? GM_info.script.version : '1.35.1',
    SCXXCS: 0,
    PROFIT_PER_BUILDING_LEVEL: 370,
    RETAIL_ADJUSTMENT: {
        32: 2.28
    }
};
