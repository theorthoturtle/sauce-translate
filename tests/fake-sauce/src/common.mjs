// Stands in for Sauce's own src/common.mjs, which the mod imports. fake-page.js sets the data for each test.
export const state = {nearby: async () => [], athletes: {}};

export const rpc = {
    getNearbyData: () => state.nearby(),
    getAthlete: async id => state.athletes[id] ?? null,
};

export const initNationFlags = async () => ({flags: {276: 'deps/flags/de.png'}});
