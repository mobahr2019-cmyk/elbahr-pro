// Sync-engine integrity tests. Run with:
//   node --import ./tests/register-hooks.mjs tests/sync.test.mjs
//
// Covers the three things that broke trust in the V2 build:
//   1. phantom conflict entries on ordinary single-device writes
//   2. hasShopData() calling a real shop empty
//   3. the offline queue surviving a failed connection and a reload without duplicates

import { installEnv, storage, simulateReload } from './lib/env.mjs';

installEnv();

const { __mock } = await import('./mocks/firebase-firestore.mjs');
const { onSnapshot, collection, getFirestore } = await import('./mocks/firebase-firestore.mjs');
const { createInitialState, hasShopData } = await import('../src/data/accountingEngine.js');
const {
  SYNC_COLLECTIONS,
  extractRecordMutations,
  enqueueMutations,
  flushSyncQueue,
  mergeRemoteCollection,
  getConflicts,
  clearAllConflicts,
  getSyncQueue
} = await import('../src/utils/syncEngineV2.js');
const { getOrCreateDeviceCode } = await import('../src/utils/licensing.js');

// Order-insensitive signature of a record payload, for comparing two versions.
function payloadSignature(record) {
  const walk = (value) => {
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object') {
      const out = {};
      for (const key of Object.keys(value).sort()) {
        if (value[key] === undefined) continue;
        if (['updatedAt', 'clientUpdatedAt', 'baseUpdatedAt', 'lastEditorDeviceId'].includes(key)) continue;
        out[key] = walk(value[key]);
      }
      if (!out.deleted) delete out.deleted;
      return out;
    }
    return value;
  };
  return JSON.stringify(walk(record || {}));
}

const db = getFirestore();
const UID = 'uid_test_shop';
let failures = 0;
let conflictsSeen = 0;

function check(name, condition, detail = '') {
  if (condition) {
    console.log(`PASS  ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL  ${name}${detail ? `  -> ${detail}` : ''}`);
  }
}

function section(title) {
  console.log(`\n== ${title}`);
}

// Fresh local storage and empty cloud for every scenario.
function resetWorld() {
  storage.clear();
  __mock.reset();
  clearAllConflicts();
  conflictsSeen = 0;
}

// Mirrors App.jsx commitState: stamp, persist, publish the new local state, then
// enqueue and flush. Publishing before the flush matters: the app renders the new
// state first, so the optimistic snapshot is merged against the state that already
// holds the record being written.
async function commit(localState, nextRaw, publish) {
  const { stampedNext, mutations } = extractRecordMutations(localState, nextRaw);
  storage.setItem('hesabati_pro_data_v1', JSON.stringify(stampedNext));
  if (publish) publish(stampedNext);
  enqueueMutations(UID, mutations);
  const result = await flushSyncQueue(UID, () => {});
  return { state: stampedNext, result };
}

// Mirrors App.jsx onCollectionSnapshot: merge the live snapshot into local state.
function wireSnapshots(getLocal, setLocal) {
  for (const col of SYNC_COLLECTIONS) {
    onSnapshot(collection(db, 'shops', UID, col), (snap) => {
      const docs = [];
      snap.forEach((docSnap) => docs.push({ ...docSnap.data(), id: docSnap.id }));
      const local = getLocal();
      const { mergedList, changed, newConflicts } = mergeRemoteCollection(
        col,
        local[col],
        docs,
        UID,
        getOrCreateDeviceCode()
      );
      conflictsSeen += newConflicts.length;
      if (!changed) return;
      if ((col === 'vaults' || col === 'employees') && mergedList.length === 0) return;
      const next = {
        ...local,
        [col]: mergedList,
        updatedAt: Math.max(Number(local.updatedAt) || 0, ...mergedList.map((r) => Number(r.updatedAt) || 0))
      };
      storage.setItem('hesabati_pro_data_v1', JSON.stringify(next));
      setLocal(next);
    });
  }
}

// ---------------------------------------------------------------- scenario 1
section('1. eleven ordinary single-device writes must not create conflicts');
resetWorld();
{
  let local = createInitialState();
  local.account = { username: 'tester', uid: UID, cloud: true };
  wireSnapshots(
    () => local,
    (next) => {
      local = next;
    }
  );

  for (let i = 0; i < 11; i += 1) {
    const nextRaw = {
      ...local,
      parties: [
        ...local.parties,
        {
          id: `party_${i}`,
          name: `عميل ${i}`,
          type: 'customer',
          phone: '01000000000',
          balance: 0,
          createdAt: new Date().toISOString()
        }
      ]
    };
    const { state, result } = await commit(local, nextRaw, (published) => {
      local = published;
    });
    local = state;
    if (result.error) console.log(`      (write error on ${i}: ${result.error.message})`);
  }

  const conflicts = getConflicts();
  check('11 writes produced zero conflict entries', conflicts.length === 0, `got ${conflicts.length}`);
  check('no phantom conflicts reached the snapshot handler', conflictsSeen === 0, `got ${conflictsSeen}`);
  check(
    'each party exists exactly once in the cloud',
    __mock.dumpPaths().filter((p) => p.startsWith(`shops/${UID}/parties/`)).length === 11,
    __mock.dumpPaths().join(',')
  );
  const duplicateWrites = __mock.dumpPaths().filter((p) => __mock.writesTo(p) !== 1);
  check('no record was written twice', duplicateWrites.length === 0, duplicateWrites.join(','));
}

// ---------------------------------------------------------------- scenario 2
section('2. a genuine two-device conflict must still be logged once');
resetWorld();
{
  let local = createInitialState();
  local.account = { username: 'tester', uid: UID, cloud: true };
  local.parties = [
    {
      id: 'party_x',
      name: 'عميل',
      type: 'customer',
      phone: '01000000000',
      balance: 0,
      createdAt: new Date().toISOString()
    }
  ];
  const { stampedNext } = extractRecordMutations(createInitialState(), local);
  local = stampedNext;

  const remoteDoc = {
    ...local.parties[0],
    name: 'عميل (تعديل من جهاز تاني)',
    balance: 250,
    lastEditorDeviceId: 'DEV_OTHER_DEVICE',
    clientUpdatedAt: Date.now() + 5000,
    baseUpdatedAt: 0
  };
  const { newConflicts } = mergeRemoteCollection('parties', local.parties, [remoteDoc], UID, getOrCreateDeviceCode());
  const conflicts = getConflicts();
  check('one conflict logged', conflicts.length === 1, `got ${conflicts.length}`);
  check('conflict is reported to the caller', newConflicts.length === 1, `got ${newConflicts.length}`);
  check(
    'winner and loser payloads really differ',
    conflicts[0] ? payloadSignature(conflicts[0].winner) !== payloadSignature(conflicts[0].loser) : false
  );
}

// ---------------------------------------------------------------- scenario 3
section('3. hasShopData must see a shop that holds only non-default content');
{
  const fresh = createInitialState();
  check('a brand new shop is still empty', hasShopData(fresh) === false);

  const cases = [
    ['a renamed shop', { settings: { shopName: 'محل البحر للموبايلات' } }],
    ['a changed currency', { settings: { currency: 'ر.س' } }],
    ['a monthly goal set by the owner', { settings: { monthlyGoal: 40000 } }],
    [
      'a custom vault at zero balance',
      {
        vaults: [
          ...createInitialState().vaults,
          { id: 'v_instapay', name: 'انستاباي', type: 'wallet', balance: 0, createdAt: new Date().toISOString() }
        ]
      }
    ],
    ['a custom employee', { employees: [{ id: 'emp_1', name: 'محمد', role: 'كاشير', active: true }] }],
    ['a renamed default vault', { vaults: [{ ...createInitialState().vaults[0], name: 'خزنة الكاش' }, ...createInitialState().vaults.slice(1)] }]
  ];

  for (const [label, patch] of cases) {
    const state = {
      ...createInitialState(),
      ...patch,
      settings: { ...createInitialState().settings, ...(patch.settings || {}) }
    };
    check(label, hasShopData(state) === true);
  }

  const onlyTheme = createInitialState();
  onlyTheme.settings = { ...onlyTheme.settings, theme: 'dark-ocean' };
  check('a theme change alone does not count as shop data', hasShopData(onlyTheme) === false);
}

// ---------------------------------------------------------------- scenario 4
section('4. offline queue: 10 movements survive a dead connection and a reload');
resetWorld();
{
  let local = createInitialState();
  local.account = { username: 'tester', uid: UID, cloud: true };
  wireSnapshots(
    () => local,
    (next) => {
      local = next;
    }
  );

  __mock.setFailWrites(true);
  for (let i = 0; i < 10; i += 1) {
    const nextRaw = {
      ...local,
      transactions: [
        ...local.transactions,
        {
          id: `tx_${i}`,
          kind: 'income',
          amount: 100 + i,
          date: '2026-12-16',
          createdAt: new Date().toISOString()
        }
      ]
    };
    const { state } = await commit(local, nextRaw, (published) => {
      local = published;
    });
    local = state;
  }

  check('all 10 stay queued while writes fail', getSyncQueue(UID).length === 10, `queued ${getSyncQueue(UID).length}`);
  check('nothing reached the cloud', __mock.writesTo(`shops/${UID}/transactions/tx_0`) === 0);

  simulateReload();
  check('queue survives a reload', getSyncQueue(UID).length === 10, `queued ${getSyncQueue(UID).length}`);

  __mock.setFailWrites(false);
  const flushResult = await flushSyncQueue(UID, () => {});
  check('10 flushed after the connection returns', flushResult.flushed === 10, `flushed ${flushResult.flushed}`);
  check('queue is empty afterwards', getSyncQueue(UID).length === 0, `queued ${getSyncQueue(UID).length}`);

  const transactionPaths = __mock.dumpPaths().filter((p) => p.startsWith(`shops/${UID}/transactions/`));
  check('exactly 10 transactions in the cloud', transactionPaths.length === 10, `got ${transactionPaths.length}`);
  const writtenTwice = transactionPaths.filter((p) => __mock.writesTo(p) !== 1);
  check('none written more than once', writtenTwice.length === 0, writtenTwice.join(','));

  const second = await flushSyncQueue(UID, () => {});
  check('a second flush sends nothing', second.flushed === 0, `flushed ${second.flushed}`);
  check(
    'still exactly 10 writes total',
    transactionPaths.every((p) => __mock.writesTo(p) === 1),
    'a record was written again'
  );
}

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILING`}`);
process.exitCode = failures === 0 ? 0 : 1;
