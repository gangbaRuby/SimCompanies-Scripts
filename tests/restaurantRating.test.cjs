const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '../src/features/executiveBoardroom.js'), 'utf8');
const start = code.indexOf('const RESTAURANT_RATING_PER_CMO_POINT');
const end = code.indexOf('let executiveSettings', start);
const metrics = code.indexOf('function formatMetrics(');
const next = code.indexOf('function currentMetrics(', metrics);
assert.ok(start >= 0 && end > start && metrics > end && next > metrics);
const api = vm.runInNewContext(code.slice(start, end) + code.slice(metrics, next) +
    '\n({ formatRestaurantRating, formatMetrics })', {
    readBaseNumbers: () => ({ baseSalesVal: 17, baseAdminVal: 0.2 })
});

test('餐馆评级按游戏的三位小数显示，低点数不截断', () => {
    assert.equal(api.formatRestaurantRating(0, 1), '+0.008');
    assert.equal(api.formatRestaurantRating(0, 72), '+0.540');
    assert.equal(api.formatRestaurantRating(17, 72), '+0.880');
    assert.equal(api.formatRestaurantRating(-1, 0), '-0.020');
});

test('最优摆放与面板使用相同的餐馆系数，销售和管理不变', () => {
    for (let points = 0; points <= 120; points++) {
        const result = api.formatMetrics(25, points, 0);
        assert.equal(result.restaurantText, api.formatRestaurantRating(17, points));
        assert.equal(result.salesText, (17 + Math.floor(points / 3)).toFixed(1) + '%');
        assert.equal(result.adminText, '15.00%');
    }
});
