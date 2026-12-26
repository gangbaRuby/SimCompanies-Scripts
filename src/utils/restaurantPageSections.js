const MENU_LABELS = ['菜单', 'Menu', 'Restaurant menu', '菜單'];
const SECTION_NAMES = ['earnings', 'stock'];
const HOST_ATTR = 'data-sc-restaurant-sections';
const SLOT_ATTR = 'data-sc-restaurant-section';

export function findRestaurantMenuContainer() {
    for (const label of document.querySelectorAll('label')) {
        if (!MENU_LABELS.includes(label.textContent?.trim())) continue;
        const container = label.parentElement;
        if (container && container !== document.body) return container;
    }
    return null;
}

// 固定插槽只属于布局工具，各功能只挂载和清理自己的内容，不查询另一功能的节点。
export function getRestaurantPageSlot(container, name) {
    if (!container || !SECTION_NAMES.includes(name)) return null;
    let host = Array.from(container.children).find(node => node.hasAttribute(HOST_ATTR));
    if (!host) {
        host = document.createElement('div');
        host.setAttribute(HOST_ATTR, '');
        host.style.minWidth = '0';
        container.appendChild(host);
    }
    SECTION_NAMES.forEach((section, index) => {
        let slot = Array.from(host.children).find(node => node.getAttribute(SLOT_ATTR) === section);
        if (slot) return;
        slot = document.createElement('div');
        slot.setAttribute(SLOT_ATTR, section);
        slot.style.minWidth = '0';
        host.insertBefore(slot, host.children[index] || null);
    });
    return Array.from(host.children).find(node => node.getAttribute(SLOT_ATTR) === name);
}
