// Run with: node --test
// Checks the "Behavior to keep" rules in CLAUDE.md. No real translation service is ever called.
'use strict';
const {test, describe} = require('node:test');
const assert = require('node:assert/strict');
const {openChat, httpError, shownText, isTranslated, linksIn} = require('./fake-page.js');

const MINUTE = 60 * 1000;

// A service that knows exactly these texts. Anything else sent to it fails the request.
const knows = (phrases, source = 'de') => text => {
    if (!(text in phrases)) throw new Error(`unexpected text: ${text}`);
    return {text: phrases[text], source};
};
const offline = () => { throw new TypeError('Failed to fetch'); };

describe('rider names', () => {
    test("the sender's name is sent as a placeholder and restored", async () => {
        const chat = await openChat({services: {google: knows({'Hallo': 'Hello', 'ZQX0 ist stark': 'ZQX0 is strong'})}});
        await chat.post('Waltraud Berg', 'Hallo');
        const chunk = await chat.post('Someone Else', 'Waltraud ist stark');
        assert.deepEqual(chat.sent(), ['Hallo', 'ZQX0 ist stark']);
        assert.equal(shownText(chunk), 'Waltraud is strong');
    });

    test('a nearby rider who has not chatted is protected too', async () => {
        const chat = await openChat({
            nearby: ['Friedhelm Vogel'],
            services: {google: knows({'wo ist ZQX0 ZQX1?': 'where is ZQX0 ZQX1?'})},
        });
        const chunk = await chat.post('Anna', 'wo ist Friedhelm Vogel?');
        assert.deepEqual(chat.sent(), ['wo ist ZQX0 ZQX1?']);
        assert.equal(shownText(chunk), 'where is Friedhelm Vogel?');
    });

    // Each of these names is learned from the rider's own first message.
    for (const [kind, rider, message, sent] of [
        ['two-letter', 'Bo Lindqvist', 'Bo ist stark', 'ZQX0 ist stark'],
        ['two-letter possessive', 'Bo Lindqvist', "Bo's Rad", "ZQX0's Rad"],
        ['two-character Japanese', '\u7530\u4e2d', '\u7530\u4e2d ist stark', 'ZQX0 ist stark'],
        ['ending in digits', 'Klaus77', 'Klaus77 ist stark', 'ZQX0 ist stark'],
        ['ending in digits, written in lower case', 'Klaus77', 'klaus77 ist stark', 'ZQX0 ist stark'],
        ['ending in digits, written without them', 'Klaus77', 'Klaus ist stark', 'ZQX0 ist stark'],
        ['starting with a digit', '4Bo', '4bo ist stark', 'ZQX0 ist stark'],
    ]) {
        test(`a name is protected: ${kind}`, async () => {
            const chat = await openChat({services: {google: text => ({text: `translated ${text}`, source: 'de'})}});
            await chat.post(rider, 'hallo zusammen');
            const chunk = await chat.post('Anna', message);
            assert.equal(chat.sent().at(-1), sent);
            assert.equal(shownText(chunk), `translated ${message}`);
        });
    }

    test('short everyday words are still translated when they are also part of a name', async () => {
        const chat = await openChat({
            nearby: [['Carlos', 'De La Cruz'], ['Bo', 'Lindqvist'], ['Team', '2024']],
            services: {google: text => ({text: `translated ${text}`, source: 'es'})},
        });
        await chat.post('Anna', 'De nada');         // "De" is only part of a surname
        await chat.post('Anna', 'bo que va');       // lower case: not taken for the rider Bo
        await chat.post('Anna', 'listo para 2024'); // a number is not a name
        assert.deepEqual(chat.sent(), ['De nada', 'bo que va', 'listo para 2024']);
    });

    test('a possessive name is protected', async () => {
        const chat = await openChat({services: {google: knows({"ZQX0's Rad ist neu": "ZQX0's bike is new"})}});
        const chunk = await chat.post('Anna', "Jonnie's Rad ist neu");
        assert.deepEqual(chat.sent(), ["ZQX0's Rad ist neu"]);
        assert.equal(shownText(chunk), "Jonnie's bike is new");
    });

    test('a word saved as "Never translate" is protected', async () => {
        const chat = await openChat({
            prefs: {target: 'en', keep: ['Kudos']},
            services: {google: knows({'ZQX0 an alle': 'ZQX0 to all'})},
        });
        const chunk = await chat.post('Anna', 'Kudos an alle');
        assert.deepEqual(chat.sent(), ['ZQX0 an alle']);
        assert.equal(shownText(chunk), 'Kudos to all');
    });

    test('names stay in place when the translation reorders them', async () => {
        const chat = await openChat({services: {google: knows({'ZQX0 jagt ZQX1': 'zqx 1 is chased by zqx 0'})}});
        const chunk = await chat.post('Anna', 'Sereena jagt Jonnie');
        assert.equal(shownText(chunk), 'Jonnie is chased by Sereena');
    });

    test('a message that is only names is not sent', async () => {
        const chat = await openChat();
        const chunk = await chat.post('Anna', 'Sereena, Jonnie!');
        assert.deepEqual(chat.sent(), []);
        assert.equal(shownText(chunk), 'Sereena, Jonnie!');
    });

    test('if the service loses a placeholder, the name is restored and still never sent', async () => {
        const chat = await openChat({services: {google: knows({
            'gut gemacht ZQX0 weiter so': 'well done keep it up',
            'gut gemacht': 'well done',
            'weiter so': 'keep it up',
        })}});
        const chunk = await chat.post('Anna', 'gut gemacht Sereena weiter so');
        assert.equal(shownText(chunk), 'well done Sereena keep it up');
        assert.ok(chat.sent().every(text => !/sereena/i.test(text)), `sent: ${chat.sent().join(' | ')}`);
    });
});

describe('what is sent', () => {
    test('Google gets only the message text and languages', async () => {
        const chat = await openChat({services: {google: knows({'guten Morgen': 'good morning'})}});
        await chat.post('Anna', 'guten Morgen');
        assert.deepEqual(chat.requests, [{
            service: 'google',
            text: 'guten Morgen',
            params: {client: 'gtx', dt: 't', sl: 'auto', tl: 'en', q: 'guten Morgen'},
            options: undefined,
        }]);
    });

    test('MyMemory gets only the message text and languages', async () => {
        const chat = await openChat({services: {google: offline, mymemory: knows({'guten Morgen': 'good morning'})}});
        await chat.post('Anna', 'guten Morgen');
        assert.deepEqual(chat.requests[1], {
            service: 'mymemory',
            text: 'guten Morgen',
            params: {q: 'guten Morgen', langpair: 'autodetect|en'},
            options: undefined,
        });
    });

    test('nothing is sent when translation is off', async () => {
        const chat = await openChat({prefs: {target: 'off'}});
        const chunk = await chat.post('Anna', 'guten Morgen');
        assert.deepEqual(chat.sent(), []);
        assert.equal(shownText(chunk), 'guten Morgen');
    });

    test("nothing is sent from Sauce's other windows", async () => {
        const chat = await openChat({pathname: '/pages/watching.html', messages: [{from: 'Anna', text: 'guten Morgen'}]});
        assert.deepEqual(chat.sent(), []);
    });
});

describe('web addresses', () => {
    test('are not sent, and come back as links', async () => {
        const chat = await openChat({services: {google: knows({
            'schau ZQU0, oder ZQU1.': 'look at ZQU0, or ZQU1.',
        })}});
        const chunk = await chat.post('Anna', 'schau https://zwift.com/events?id=7, oder www.sauce.llc.');
        assert.deepEqual(chat.sent(), ['schau ZQU0, oder ZQU1.']);
        assert.equal(shownText(chunk), 'look at https://zwift.com/events?id=7, or www.sauce.llc.');
        assert.deepEqual(linksIn(chunk), [
            {text: 'https://zwift.com/events?id=7', href: 'https://zwift.com/events?id=7'},
            {text: 'www.sauce.llc', href: 'https://www.sauce.llc/'},
        ]);
    });

    test('are marked to open outside Sauce', async () => {
        const chat = await openChat();
        const chunk = await chat.post('Anna', 'https://zwift.com/');
        assert.ok(chunk.querySelector('a.s4z-link').attributes.has('external'));
    });

    test('a message that is only an address becomes a link without being sent', async () => {
        const chat = await openChat();
        const chunk = await chat.post('Anna', 'https://zwift.com/');
        assert.deepEqual(chat.sent(), []);
        assert.deepEqual(linksIn(chunk), [{text: 'https://zwift.com/', href: 'https://zwift.com/'}]);
    });

    test('an address the service drops is added back', async () => {
        const chat = await openChat({services: {google: knows({'schau ZQU0': 'look'})}});
        const chunk = await chat.post('Anna', 'schau https://zwift.com/');
        assert.equal(shownText(chunk), 'look https://zwift.com/');
        assert.equal(linksIn(chunk).length, 1);
    });
});

describe('translation services', () => {
    test('Google is asked first, and MyMemory is left alone when Google answers', async () => {
        const chat = await openChat({services: {google: knows({'guten Morgen': 'good morning'})}});
        const chunk = await chat.post('Anna', 'guten Morgen');
        assert.deepEqual(chat.servicesCalled(), ['google']);
        assert.equal(shownText(chunk), 'good morning');
    });

    for (const [how, google] of [['refuses', () => httpError(429)], ['cannot be reached', offline]]) {
        test(`MyMemory translates when Google ${how}, and names and addresses stay hidden from it`, async () => {
            const chat = await openChat({services: {
                google,
                mymemory: knows({'ZQX0 schau ZQU0': 'ZQX0 look ZQU0'}),
            }});
            const chunk = await chat.post('Anna', 'Sereena schau https://zwift.com/');
            assert.deepEqual(chat.servicesCalled(), ['google', 'mymemory']);
            assert.deepEqual(chat.sent(), ['ZQX0 schau ZQU0', 'ZQX0 schau ZQU0']);
            assert.equal(shownText(chunk), 'Sereena look https://zwift.com/');
        });
    }

    test('after a failure Google is rested, then asked first again', async () => {
        let googleUp = false;
        const chat = await openChat({services: {
            google: text => googleUp ? {text: `google ${text}`, source: 'de'} : httpError(429),
            mymemory: text => ({text: `mymemory ${text}`, source: 'de'}),
        }});
        await chat.post('Anna', 'eins');
        googleUp = true;
        await chat.advance(4 * MINUTE);
        await chat.post('Anna', 'zwei');
        await chat.advance(2 * MINUTE);
        const chunk = await chat.post('Anna', 'drei');
        assert.deepEqual(chat.servicesCalled(), ['google', 'mymemory', 'mymemory', 'google']);
        assert.equal(shownText(chunk), 'google drei');
    });

    const quotaUsedUp = () => ({raw: {
        responseStatus: 429,
        responseDetails: 'YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY',
        responseData: {translatedText: 'YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY'},
    }});
    for (const [how, mymemory] of [['cannot be reached', offline], ['is out of quota', quotaUsedUp]]) {
        test(`the original message stays when Google fails and MyMemory ${how}`, async () => {
            const chat = await openChat({services: {google: offline, mymemory}});
            const chunk = await chat.post('Anna', 'Sereena schau https://zwift.com/');
            assert.deepEqual(chat.servicesCalled(), ['google', 'mymemory']);
            assert.equal(shownText(chunk), 'Sereena schau https://zwift.com/');
            assert.equal(isTranslated(chunk), false);
            assert.equal(linksIn(chunk).length, 1);
        });
    }

    test('a message already in your language is left alone', async () => {
        const chat = await openChat({services: {google: () => ({text: 'nice work', source: 'en'})}});
        const chunk = await chat.post('Anna', 'nice wrk');
        assert.equal(shownText(chunk), 'nice wrk');
        assert.equal(isTranslated(chunk), false);
    });
});

describe('clicking a message', () => {
    const services = {google: knows({'schau ZQU0': 'look ZQU0'})};

    test('switches to the original and back without another request', async () => {
        const chat = await openChat({services});
        const chunk = await chat.post('Anna', 'schau https://zwift.com/');
        assert.equal(shownText(chunk), 'look https://zwift.com/');
        await chat.click(chunk);
        assert.equal(shownText(chunk), 'schau https://zwift.com/');
        assert.equal(linksIn(chunk).length, 1);
        await chat.click(chunk);
        assert.equal(shownText(chunk), 'look https://zwift.com/');
        assert.equal(chat.requests.length, 1);
    });

    test('clicking a link in it does not switch', async () => {
        const chat = await openChat({services});
        const chunk = await chat.post('Anna', 'schau https://zwift.com/');
        await chat.click(chunk.querySelector('a.s4z-link'));
        assert.equal(shownText(chunk), 'look https://zwift.com/');
    });
});

describe('waiting for the list of nearby riders', () => {
    const google = text => ({text: text.replace('wo ist', 'where is'), source: 'de'});
    const messages = [{from: 'Anna', text: 'wo ist Friedhelm?'}];
    const friedhelm = [{athlete: {sanitizedName: ['Friedhelm', 'Vogel']}}];

    test('a nearby name in a message already on screen at startup is protected', async () => {
        const chat = await openChat({nearby: ['Friedhelm Vogel'], services: {google}, messages});
        assert.deepEqual(chat.sent(), ['wo ist ZQX0?']);
        assert.equal(shownText(chat.chunks[0]), 'where is Friedhelm?');
    });

    test('also when the window starts out hidden', async () => {
        const chat = await openChat({nearby: ['Friedhelm Vogel'], services: {google}, messages, hidden: true});
        assert.deepEqual(chat.sent(), ['wo ist ZQX0?']);
    });

    test('nothing is sent until a slow list arrives', async () => {
        let arrive;
        const nearby = () => new Promise(resolve => { arrive = resolve; });
        const chat = await openChat({nearby, services: {google}, messages});
        assert.deepEqual(chat.sent(), []);
        arrive(friedhelm);
        await chat.advance(0);
        assert.deepEqual(chat.sent(), ['wo ist ZQX0?']);
    });

    test('the list is asked for again soon if Sauce is not ready', async () => {
        let ready = false;
        const nearby = async () => {
            if (!ready) throw new Error('not ready');
            return friedhelm;
        };
        const chat = await openChat({nearby, services: {google}, messages});
        assert.deepEqual(chat.sent(), []);
        ready = true;
        await chat.advance(3000);
        assert.deepEqual(chat.sent(), ['wo ist ZQX0?']);
    });

    test('messages are translated anyway if the list never arrives', async () => {
        const chat = await openChat({nearby: () => new Promise(() => {}), services: {google},
            messages: [{from: 'Anna', text: 'wo ist das Ziel?'}]});
        await chat.advance(15 * 1000);
        assert.equal(shownText(chat.chunks[0]), 'where is das Ziel?');
    });

    test('a fresh list is loaded when translation is turned on', async () => {
        const chat = await openChat({prefs: {target: 'off'}, nearby: ['Friedhelm Vogel'], services: {google}, messages});
        await chat.advance(MINUTE);
        assert.deepEqual(chat.sent(), []);
        await chat.changePrefs({target: 'en'});
        assert.deepEqual(chat.sent(), ['wo ist ZQX0?']);
    });
});
