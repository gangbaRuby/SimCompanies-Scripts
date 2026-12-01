const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const entry = fs.readFileSync(path.join(__dirname, '../src/index.js'), 'utf8');
const start = entry.indexOf('    // 模块23：Snipboard图片预览');
const end = entry.indexOf('    // 模块24：聊天输入框自动扩大', start);
assert.ok(start >= 0 && end > start, '应从入口提取真实 Snipboard 模块');
const source = entry.slice(start, end);

function harness() {
    const h = { enabled: true, containers: [], observers: [], timers: new Map(), styles: new Map(), now: 0 };
    let nextTimer = 0;
    h.room = (href = 'https://snipboard.io/sample.jpg') => {
        const room = { images: [], links: [], querySelectorAll() { return this.links; } };
        room.addLink = url => {
            const attrs = new Map([['href', url]]);
            const link = { nodeType: 1, tagName: 'A', href: url, querySelectorAll: () => [],
                getAttribute: key => attrs.get(key), setAttribute: (key, value) => attrs.set(key, value),
                parentNode: { insertBefore: image => room.images.push(image) } };
            room.links.push(link);
            return link;
        };
        if (href) room.addLink(href);
        return room;
    };
    h.document = {
        querySelectorAll: selector => selector.includes('css-xo2rg1') ? h.containers : [],
        getElementById: id => h.styles.get(id),
        createElement: () => ({ style: {}, setAttribute() {}, addEventListener() {} }),
        head: { appendChild: element => h.styles.set(element.id, element) },
        addEventListener() {}, removeEventListener() {}
    };
    class MutationObserver {
        constructor(callback) { this.callback = callback; this.targets = new Set(); h.observers.push(this); }
        observe(target) { this.targets.add(target); }
        disconnect() { this.targets.clear(); }
    }
    h.location = { href: 'https://www.simcompanies.com/zh/chat/1/' };
    h.module = vm.runInNewContext(source, {
        window: { isPageModuleEnabled: () => h.enabled, addEventListener() {} },
        document: h.document, location: h.location, history: { state: null }, MutationObserver, DM: () => false,
        setTimeout(callback, delay = 0) {
            const id = ++nextTimer;
            h.timers.set(id, { callback, at: h.now + delay });
            return id;
        },
        clearTimeout: id => h.timers.delete(id)
    });
    h.advance = milliseconds => {
        const until = h.now + milliseconds;
        let iterations = 0;
        while (true) {
            const next = [...h.timers].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
            if (!next) break;
            assert.ok(++iterations < 100, '初始化不应持续轮询');
            h.now = next[1].at;
            h.timers.delete(next[0]);
            next[1].callback();
        }
        h.now = until;
    };
    h.mutate = (target = h.document, addedNodes = []) => {
        for (const observer of [...h.observers]) {
            if (observer.targets.has(h.document) || observer.targets.has(target)) {
                observer.callback([{ target, addedNodes }]);
            }
        }
    };
    h.messageObservers = () => h.observers.filter(observer =>
        observer.targets.size > 0 && !observer.targets.has(h.document));
    return h;
}

test('已存在的聊天消息只生成一份缩略图，保留图片地址转换', () => {
    const h = harness();
    const room = h.room('http://snipboard.io/sample');
    h.containers = [room];
    h.advance(500);
    assert.equal(room.images.length, 1);
    assert.equal(room.images[0].src, 'https://snipboard.io/sample.jpg');
    h.module.init();
    h.mutate();
    h.advance(500);
    assert.equal(room.images.length, 1);
    assert.equal(h.messageObservers().length, 1);
});

test('刷新后容器延迟出现，无需切换 URL 即可显示已有图片', () => {
    const h = harness();
    h.advance(1500);
    assert.equal(h.messageObservers().length, 0);
    const room = h.room();
    h.containers = [room];
    h.mutate();
    h.advance(500);
    assert.equal(room.images.length, 1);
    assert.equal(h.messageObservers().length, 1);
});

test('容器先出现、消息后加载时处理直接新增的图片链接', () => {
    const h = harness();
    const room = h.room(null);
    h.containers = [room];
    h.advance(500);
    const link = room.addLink('https://snipboard.io/later.png');
    h.mutate(room, [link]);
    h.advance(500);
    assert.equal(room.images.length, 1);
    assert.equal(room.images[0].src, 'https://snipboard.io/later.png');
});

test('同 URL 下 React 替换聊天容器后重扫并释放旧监听', () => {
    const h = harness();
    h.containers = [h.room()];
    h.advance(500);
    const previous = h.messageObservers()[0];
    const replacement = h.room();
    h.containers = [replacement];
    h.mutate();
    h.advance(500);
    assert.equal(replacement.images.length, 1);
    assert.equal(previous.targets.size, 0);
    assert.deepEqual([...h.messageObservers()[0].targets], [replacement]);
});

test('新增或移除聊天室窗口后覆盖当前全部容器且不重复插图', () => {
    const h = harness();
    const first = h.room();
    h.containers = [first];
    h.advance(500);
    const second = h.room();
    h.containers.push(second);
    h.mutate();
    h.advance(500);
    assert.equal(first.images.length, 1);
    assert.equal(second.images.length, 1);
    assert.equal(h.messageObservers()[0].targets.size, 2);
    h.containers = [second];
    h.mutate();
    h.advance(500);
    assert.deepEqual([...h.messageObservers()[0].targets], [second]);
    assert.equal(second.images.length, 1);
});

test('快速 SPA 切换复用单一定时器，离开后断开消息监听', () => {
    const h = harness();
    h.advance(100);
    h.location.href += 'second/';
    h.mutate();
    h.advance(50);
    h.location.href += 'third/';
    h.mutate();
    assert.equal(h.timers.size, 1);
    const room = h.room();
    h.containers = [room];
    h.advance(1000);
    assert.equal(room.images.length, 1);
    h.containers = [];
    h.location.href = 'https://www.simcompanies.com/landscape/';
    h.mutate();
    assert.equal(h.messageObservers().length, 0);
    h.advance(1000);
    assert.equal(h.timers.size, 0);
});

test('关闭开关取消待初始化任务，同页重新开启可恢复图片', () => {
    const h = harness();
    const room = h.room();
    h.containers = [room];
    h.enabled = false;
    h.mutate();
    h.advance(1000);
    assert.equal(room.images.length, 0);
    assert.equal(h.messageObservers().length, 0);
    assert.equal(h.timers.size, 0);
    h.enabled = true;
    h.mutate();
    h.advance(500);
    assert.equal(room.images.length, 1);
    h.enabled = false;
    h.mutate();
    assert.equal(h.messageObservers().length, 0);
});

test('连续 DOM 变化合并初始化，稳定后不保留轮询或重复监听', () => {
    const h = harness();
    const room = h.room();
    h.containers = [room];
    h.advance(1000);
    const observers = h.observers.length;
    for (let i = 0; i < 20; i++) h.mutate();
    assert.ok(h.timers.size <= 1);
    h.advance(1000);
    assert.equal(h.timers.size, 0);
    assert.equal(h.observers.length, observers);
    assert.equal(h.messageObservers().length, 1);
    assert.equal(room.images.length, 1);
});
