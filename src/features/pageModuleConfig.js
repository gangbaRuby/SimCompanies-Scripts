import { registerExportInfo } from '../core/exportInfo.js';

(function () {
    const PAGE_ACTIONS_CONFIG_KEY = 'SC_PageActions_Settings';

    registerExportInfo({
        name: '页面功能开关设置',
        scope: 'global',
        backup: true,
        keys: [PAGE_ACTIONS_CONFIG_KEY]
    });

    // 将函数定义在外部，或挂载到 window
    window.isPageModuleEnabled = (key, defaultEnabled = true) => {
        try {
            const stored = localStorage.getItem(PAGE_ACTIONS_CONFIG_KEY);
            if (stored === null) return defaultEnabled;
            const config = JSON.parse(stored);
            return config[key] !== undefined ? config[key] !== false : defaultEnabled;
        } catch (e) {
            return defaultEnabled;
        }
    };

    window.savePageModuleEnabled = (key, isEnabled) => {
        try {
            const stored = localStorage.getItem(PAGE_ACTIONS_CONFIG_KEY) || '{}';
            const config = JSON.parse(stored);
            config[key] = isEnabled;
            localStorage.setItem(PAGE_ACTIONS_CONFIG_KEY, JSON.stringify(config));
        } catch (e) {
            console.error('保存配置失败', e);
        }
    };

})();
