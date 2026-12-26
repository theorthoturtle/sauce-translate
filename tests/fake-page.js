/*
 * Loads the real, unmodified chat-translate.js into a small stand-in for Sauce's chat page.
 * It covers only the parts of the browser that the mod's message handling uses, and throws on a
 * selector it doesn't know, so a gap shows up as an error. There is no title bar, so the menus are not covered.
 * Nothing here can reach the network: the mod only ever sees the fake fetch below.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {pathToFileURL} = require('node:url');

const MOD_FILE = path.join(__dirname, '..', 'chat-translate.js');
const FAKE_SAUCE = pathToFileURL(path.join(__dirname, 'fake-sauce') + path.sep);
const script = new vm.Script(fs.readFileSync(MOD_FILE, 'utf8'), {
    filename: MOD_FILE,
    // Lets the mod's own import() load tests/fake-sauce/src/common.mjs.
    importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
});

// ---------- Page elements ----------
class FakeNode {
    static ELEMENT_NODE = 1;
    static TEXT_NODE = 3;
    parentNode = null;
    get isConnected() {
        let n = this;
        while (n.parentNode) n = n.parentNode;
        return n.isRoot === true;
    }
    contains(other) {
        for (let n = other; n; n = n.parentNode) {
            if (n === this) return true;
        }
        return false;
    }
}

class FakeText extends FakeNode {
    nodeType = FakeNode.TEXT_NODE;
    constructor(text) {
        super();
        this.textContent = String(text);
    }
}

// Matches one element against e.g. "a.s4z-link" or "#content".
function matchesSimple(el, simple) {
    const m = simple.match(/^([a-z]+)?((?:[.#][\w-]+)*)$/);
    if (!m) throw new Error(`fake page: unsupported selector "${simple}"`);
    return (!m[1] || el.tagName === m[1].toUpperCase()) && (m[2].match(/[.#][\w-]+/g) || [])
        .every(p => p[0] === '#' ? el.id === p.slice(1) : el.classList.contains(p.slice(1)));
}

// Supports descendant (" ") and child (" > ") selectors.
function matches(el, selector) {
    const parts = selector.trim().split(/\s+/);
    if (!matchesSimple(el, parts.pop())) return false;
    if (!parts.length) return true;
    const child = parts.at(-1) === '>';
    if (child) parts.pop();
    const rest = parts.join(' ');
    for (let p = el.parentNode; p; p = p.parentNode) {
        if (matches(p, rest)) return true;
        if (child) break;
    }
    return false;
}

class FakeElement extends FakeNode {
    nodeType = FakeNode.ELEMENT_NODE;
    childNodes = [];
    attributes = new Map();
    dataset = {};
    id = '';
    constructor(page, tag, className = '', ...children) {
        super();
        this.page = page;
        this.tagName = tag.toUpperCase();
        this.className = className;
        this.append(...children);
    }
    get classList() {
        const names = () => this.className.split(/\s+/).filter(Boolean);
        const set = list => { this.className = list.join(' '); };
        return {
            contains: c => names().includes(c),
            add: (...cs) => set([...new Set([...names(), ...cs])]),
            remove: (...cs) => set(names().filter(c => !cs.includes(c))),
            toggle(c, on) { on ? this.add(c) : this.remove(c); },
        };
    }
    get textContent() { return this.childNodes.map(n => n.textContent).join(''); }
    set textContent(text) { this.replaceChildren(String(text)); }
    append(...items) {
        const nodes = items.map(x => x instanceof FakeNode ? x : new FakeText(x));
        for (const n of nodes) n.parentNode = this;
        this.childNodes.push(...nodes);
        if (nodes.length) this.page.notifyAdded(this, nodes);
    }
    replaceChildren(...items) {
        for (const n of this.childNodes) n.parentNode = null;
        this.childNodes = [];
        this.append(...items);
    }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    removeAttribute(name) {
        this.attributes.delete(name);
        if (name === 'title') this.title = '';
    }
    matches(selector) { return matches(this, selector); }
    closest(selector) {
        for (let n = this; n; n = n.parentNode) {
            if (n.matches(selector)) return n;
        }
        return null;
    }
    querySelectorAll(selector) {
        return this.childNodes.filter(n => n instanceof FakeElement)
            .flatMap(n => [...(n.matches(selector) ? [n] : []), ...n.querySelectorAll(selector)]);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
}

// ---------- Translation services ----------
const jsonResponse = data => ({ok: true, status: 200, json: async () => data});

/** What a service handler returns to fail with an HTTP status. */
const httpError = status => ({httpStatus: status});

function fakeFetch(requests, services) {
    return async (address, options) => {
        const url = new URL(address);
        const params = Object.fromEntries(url.searchParams);
        const service = {
            'translate.googleapis.com': 'google',
            'api.mymemory.translated.net': 'mymemory',
        }[url.hostname];
        if (!service) throw new Error(`fake fetch: unexpected address ${address}`);
        const request = {service, text: params.q, params, options};
        requests.push(request);
        const handler = services[service];
        if (!handler) throw new Error(`fake fetch: this test did not expect a request to ${service}`);
        const result = await handler(request.text);
        if (result.httpStatus) return {ok: false, status: result.httpStatus};
        if (result.raw) return jsonResponse(result.raw);
        return jsonResponse(service === 'google' ?
            [[[result.text, request.text]], null, result.source] :
            {responseStatus: 200, responseData: {translatedText: result.text, detectedLanguage: result.source}});
    };
}

// ---------- The page ----------
/**
 * Opens a chat page with the mod running.
 *   services  {google, mymemory}: each gets the text sent and returns {text, source}, httpError(n),
 *             {raw: body}, or throws. A service left out fails if it is called.
 *   messages  messages already on the page at startup: {from, text}
 *   nearby    names of nearby riders ('First Last' or ['First', 'Last']), or a function returning a promise of what Sauce would answer
 *   prefs     saved settings
 *   hidden    whether the window is hidden
 */
async function openChat({services = {}, messages = [], nearby = [], prefs = {target: 'en'},
    pathname = '/pages/chat.html', hidden = false} = {}) {
    const sauce = await import(new URL('src/common.mjs', FAKE_SAUCE));
    sauce.state.nearby = typeof nearby === 'function' ? nearby :
        async () => nearby.map(name => ({athlete: {sanitizedName: Array.isArray(name) ? name : name.split(' ')}}));

    const observers = [];
    const listeners = [];
    const windowListeners = [];
    const requests = [];
    const logs = [];
    let now = Date.parse('2026-01-01T12:00:00Z');
    let timers = [];

    const page = {
        notifyAdded(parent, addedNodes) {
            for (const {target, callback} of observers) {
                if (target.contains(parent)) queueMicrotask(() => callback([{addedNodes}]));
            }
        },
    };
    const el = (...args) => new FakeElement(page, ...args);
    const content = el('div');
    content.id = 'content';
    const document = el('document', '', el('body', '', content));
    Object.assign(document, {
        isRoot: true,
        readyState: 'complete',
        hidden,
        createElement: tag => el(tag),
        createTextNode: text => new FakeText(text),
        addEventListener: (type, fn) => listeners.push({type, fn}),
    });

    function addMessage({from, text}) {
        const chunk = el('div', 'chunk', text);
        const entry = el('div', 'entry',
            el('div', 'header', el('span', 'name', from)),
            el('div', 'message', chunk));
        entry.dataset.from = '1';
        content.append(entry);
        return chunk;
    }

    const chunks = messages.map(addMessage);

    const sandbox = {
        document,
        location: {pathname, href: new URL('chat.html', FAKE_SAUCE).href},
        navigator: {language: 'en-US'},
        localStorage: {
            data: {'s4z-chat-translate-v1': JSON.stringify(prefs)},
            getItem(k) { return this.data[k] ?? null; },
            setItem(k, v) { this.data[k] = String(v); },
        },
        Node: FakeNode,
        MutationObserver: class {
            constructor(callback) { this.callback = callback; }
            observe(target) { observers.push({target, callback: this.callback}); }
        },
        Date: class extends Date { static now() { return now; } },
        setTimeout: (fn, ms) => {
            const timer = {fn, at: now + ms};
            timers.push(timer);
            return timer;
        },
        clearTimeout: timer => { timers = timers.filter(t => t !== timer); },
        fetch: fakeFetch(requests, services),
        console: {
            warn: (...args) => logs.push(args),
            error: (...args) => logs.push(args),
        },
        URL,
        addEventListener: (type, fn) => windowListeners.push({type, fn}),
    };
    sandbox.window = sandbox;
    script.runInNewContext(sandbox);

    // Lets everything the mod has started run to completion.
    const settle = async () => {
        for (let i = 0; i < 50; i++) await new Promise(setImmediate);
    };
    await settle();

    return {
        requests,
        logs,
        chunks,
        /** The text of every request, in order. */
        sent: () => requests.map(r => r.text),
        /** The services called, in order. */
        servicesCalled: () => requests.map(r => r.service),
        /** A rider posts a message. Resolves to its element once the mod is done with it. */
        async post(from, text) {
            const chunk = addMessage({from, text});
            await settle();
            return chunk;
        },
        async click(target) {
            for (const {type, fn} of listeners) {
                if (type === 'click') fn({target, stopPropagation() {}});
            }
            await settle();
        },
        /** Saves settings the way another open Chat window would. */
        async changePrefs(next) {
            const key = 's4z-chat-translate-v1';
            sandbox.localStorage.setItem(key, JSON.stringify(next));
            for (const {type, fn} of windowListeners) {
                if (type === 'storage') fn({key});
            }
            await settle();
        },
        /** Moves the mod's clock forward and runs the timers that come due. */
        async advance(ms) {
            now += ms;
            const due = timers.filter(t => t.at <= now);
            timers = timers.filter(t => t.at > now);
            for (const t of due) t.fn();
            await settle();
        },
    };
}

/** A message's text as the rider sees it, without the flag and language badge. */
function shownText(chunk) {
    return chunk.childNodes
        .filter(n => !(n instanceof FakeElement && n.classList.contains('s4z-tr-badge')))
        .map(n => n.textContent).join('').trim();
}

const isTranslated = chunk => !!chunk.querySelector('.s4z-tr-badge');
const linksIn = chunk => chunk.querySelectorAll('a.s4z-link').map(a => ({text: a.textContent, href: a.href}));

module.exports = {openChat, httpError, shownText, isTranslated, linksIn};
