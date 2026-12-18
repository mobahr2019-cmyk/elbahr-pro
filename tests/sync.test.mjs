// Sync-engine integrity tests. Run with:
//   node --import ./tests/register-hooks.mjs tests/sync.test.mjs
//
// Covers the three things that broke trust in the V2 build:
//   1. phantom conflict entries on ordinary single-device writes
//   2. hasShopData() calling a real shop empty
//   3. the offline queue surviving a failed connection and a reload without duplicates

import { installEnv, storage, simulateReload } from './lib/env.mjs';

installEnv();

const { __mock, refuseWriteFor } = await import('./mocks/firebase-firestore.mjs');
const { onSnapshot, collection, getFirestore } = await import('./mocks/firebase-firestore.mjs');
const { createInitialState, hasShopData, addTransaction } = await import('../src/data/accountingEngine.js');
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

// ---------------------------------------------------------------- scenario 5
section('5. a credit sale must carry the customer balance into the cloud');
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

  const withParty = {
    ...local,
    parties: [
      {
        id: 'party_credit',
        name: 'عميل آجل',
        type: 'customer',
        role: 'customer',
        phone: '01000000000',
        balance: 0,
        createdAt: new Date().toISOString()
      }
    ]
  };
  let step = extractRecordMutations(local, withParty);
  local = step.stampedNext;
  enqueueMutations(UID, step.mutations);
  await flushSyncQueue(UID, () => {});

  const saleState = addTransaction(local, {
    type: 'income',
    amount: 200,
    paymentMethod: 'credit',
    partyId: 'party_credit',
    dateKey: '2026-12-16',
    title: 'شحن آجل'
  });

  step = extractRecordMutations(local, saleState);
  local = step.stampedNext;
  enqueueMutations(UID, step.mutations);
  const flush = await flushSyncQueue(UID, () => {});

  const localParty = local.parties.find((p) => p.id === 'party_credit');
  check('local customer balance is 200 pounds (20000 piastres)', Number(localParty?.balance) === 20000, String(localParty?.balance));
  check('queue is empty after the flush', getSyncQueue(UID).length === 0, `queued ${getSyncQueue(UID).length}`);
  check('flush reported no error', !flush.error, flush.error?.message || '');

  const cloudParty = __mock.docs.get(`shops/${UID}/parties/party_credit`);
  check('cloud party document exists', Boolean(cloudParty), 'missing');
  check('cloud party balance is 20000 piastres', Number(cloudParty?.balance) === 20000, String(cloudParty?.balance));
  check('cloud party carries an updatedAt', Boolean(cloudParty?.updatedAt), 'no updatedAt');

  // A second device loading the same shop from the cloud
  const secondDeviceParties = [];
  const remoteDocs = [];
  for (const [path, data] of __mock.docs.entries()) {
    if (path.startsWith(`shops/${UID}/parties/`)) remoteDocs.push({ ...data, id: path.split('/').pop() });
  }
  const merged = mergeRemoteCollection('parties', secondDeviceParties, remoteDocs, UID, 'DEV_SECOND');
  const secondParty = merged.mergedList.find((p) => p.id === 'party_credit');
  check('second device sees the same balance', Number(secondParty?.balance) === 20000, String(secondParty?.balance));
}

// ---------------------------------------------------------------- scenario 6
section('6. conflicts written before the fix are retired, new ones stay');
resetWorld();
{
  const { addConflictEntry } = await import('../src/utils/syncEngineV2.js');
  // First read establishes the cutover, exactly as an app load does.
  check('the log starts empty', getConflicts().length === 0);

  const oldEntry = {
    id: 'conf_old',
    col: 'vaults',
    recordId: 'v_cash_main',
    detectedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
    winnerSide: 'remote',
    winner: { id: 'v_cash_main', name: 'خزنة المحل الرئيسية', balance: 2265 },
    loser: { id: 'v_cash_main', name: 'خزنة المحل الرئيسية', balance: 1865 }
  };
  storage.setItem('hesabati_sync_conflicts_v2', JSON.stringify([oldEntry]));
  check('a conflict from before the fix is dropped even though the values differ', getConflicts().length === 0, `got ${getConflicts().length}`);

  const freshEntry = {
    id: 'conf_new',
    col: 'parties',
    recordId: 'party_1',
    detectedAt: new Date(Date.now() + 1000).toISOString(),
    winnerSide: 'local',
    winner: { id: 'party_1', name: 'عميل', balance: 200 },
    loser: { id: 'party_1', name: 'عميل', balance: 0 }
  };
  addConflictEntry(freshEntry);
  check('a genuine conflict after the fix is kept', getConflicts().length === 1, `got ${getConflicts().length}`);
}

// ---------------------------------------------------------------- scenario 7
section('7. licence: server-verified, revocable, expiry and offline grace');
resetWorld();
{
  const { refreshLicense, getStoredLicenseStatus } = await import('../src/utils/licensing.js');
  const { setDoc } = await import('./mocks/firebase-firestore.mjs');
  const code = getOrCreateDeviceCode();
  const licencePath = `licenses/${code}`;

  let status = await refreshLicense();
  check('no licence document means not activated', status.active === false && status.reason === 'not_found', JSON.stringify(status.reason));

  await setDoc({ path: licencePath }, { status: 'active', plan: 'PM', expiresAt: 0, issuedAt: Date.now() });
  status = await refreshLicense();
  check('a permanent licence activates the device', status.active === true, JSON.stringify(status.reason));
  check('the app reads it back from the cache', getStoredLicenseStatus().active === true);

  await setDoc({ path: licencePath }, { status: 'revoked' }, { merge: true });
  status = await refreshLicense();
  check('a revoked licence locks the device on the next check', status.active === false && status.reason === 'revoked', JSON.stringify(status.reason));

  await setDoc({ path: licencePath }, { status: 'active', plan: '1H', expiresAt: Date.now() - 1000, issuedAt: Date.now() - 7200000 }, { merge: true });
  status = await refreshLicense();
  check('an expired licence locks the device', status.active === false && status.reason === 'expired', JSON.stringify(status.reason));

  await setDoc({ path: licencePath }, { status: 'active', plan: '1M', expiresAt: Date.now() + 20 * 86400000, issuedAt: Date.now() }, { merge: true });
  status = await refreshLicense();
  check('a month licence is active while online', status.active === true);

  __mock.setFailReads(true);
  status = await refreshLicense();
  check('offline keeps working on the cached licence', status.active === true && status.offline === true, JSON.stringify({ active: status.active, reason: status.reason }));

  const cacheKey = 'hp_license_v2';
  const cached = JSON.parse(storage.getItem(cacheKey));
  cached.checkedAt = Date.now() - 8 * 86400000;
  storage.setItem(cacheKey, JSON.stringify(cached));
  status = getStoredLicenseStatus();
  check('offline past the grace window asks for a connection', status.active === false && status.reason === 'needs_connection', JSON.stringify(status.reason));
  __mock.setFailReads(false);
}

// ---------------------------------------------------------------- scenario 8
section('8. quick fractional writes then a day close must not log conflicts');
resetWorld();
{
  const { updateTransaction, closeCurrentDay } = await import('../src/data/accountingEngine.js');
  let local = createInitialState();
  local.account = { username: 'tester', uid: UID, cloud: true };
  wireSnapshots(
    () => local,
    (next) => {
      local = next;
    }
  );

  const commit2 = async (nextState) => {
    const { stampedNext, mutations } = extractRecordMutations(local, nextState);
    storage.setItem('hesabati_pro_data_v1', JSON.stringify(stampedNext));
    local = stampedNext;
    enqueueMutations(UID, mutations);
    return flushSyncQueue(UID, () => {});
  };

  const amounts = [0.1, 0.2, 0.1];
  const ids = [];
  for (const amount of amounts) {
    const next = addTransaction(local, {
      type: 'income',
      amount,
      paymentMethod: 'cash',
      vaultId: local.vaults[0].id,
      dateKey: '2026-12-16',
      title: 'دخل صغير'
    });
    ids.push(next.transactions[0].id);
    await commit2(next);
  }

  await commit2(updateTransaction(local, ids[0], { amount: 0.1 }));
  await commit2(updateTransaction(local, ids[1], { amount: 0.2 }));
  await commit2(closeCurrentDay(local, 'قفل اليوم'));

  const conflicts = getConflicts();
  check('no conflict entries after quick fractional writes and a day close', conflicts.length === 0, `got ${conflicts.length}: ${conflicts.map((c) => `${c.col}/${c.recordId}`).slice(0, 5).join(', ')}`);
  check('queue drained', getSyncQueue(UID).length === 0, `queued ${getSyncQueue(UID).length}`);
  const batchDocs = __mock.dumpPaths().filter((p) => p.startsWith(`shops/${UID}/batches/`));
  check('the day-close batch reached the cloud once', batchDocs.length === 1 && __mock.writesTo(batchDocs[0]) === 1, batchDocs.join(','));
}

// ---------------------------------------------------------------- scenario 9
section('9. the cloud conflict collection is actually cleaned, not just hidden');
resetWorld();
{
  const { purgeNoiseConflicts } = await import('../src/utils/syncEngineV2.js');
  const { setDoc } = await import('./mocks/firebase-firestore.mjs');
  getConflicts();

  const stale = {
    id: 'conf_stale',
    col: 'transactions',
    recordId: 'tx_old',
    detectedAt: new Date(Date.now() - 3 * 86400000).toISOString(),
    winner: { id: 'tx_old', amount: 0.1 },
    loser: { id: 'tx_old', amount: 0.2 }
  };
  const phantom = {
    id: 'conf_phantom',
    col: 'transactions',
    recordId: 'tx_same',
    detectedAt: new Date(Date.now() + 1000).toISOString(),
    winner: { id: 'tx_same', amount: 0.1 },
    loser: { id: 'tx_same', amount: 0.1 }
  };
  const genuine = {
    id: 'conf_genuine',
    col: 'transactions',
    recordId: 'tx_real',
    detectedAt: new Date(Date.now() + 1000).toISOString(),
    winner: { id: 'tx_real', amount: 5 },
    loser: { id: 'tx_real', amount: 9 }
  };
  for (const entry of [stale, phantom, genuine]) {
    await setDoc({ path: `shops/${UID}/conflicts/${entry.id}` }, entry);
  }

  const result = await purgeNoiseConflicts(UID);
  const remaining = __mock.dumpPaths().filter((p) => p.includes(`/conflicts/`));
  check('two noise documents were deleted from the cloud', result.deleted === 2, `deleted ${result.deleted}`);
  check('only the genuine conflict document is left', remaining.length === 1 && remaining[0].endsWith('conf_genuine'), remaining.join(','));
}

// ---------------------------------------------------------------- scenario 10
section('10. signed offline licence codes verify without a network');
resetWorld();
{
  const { generateKeyPairSync, sign } = await import('node:crypto');
  const { verifyLicenceToken, activateWithToken, getStoredLicenseStatus } = await import('../src/utils/licensing.js');
  const { LICENCE_PUBLIC_KEY_JWK: shippedKey } = await import('../src/utils/licenceKey.js');
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const publicJwk = publicKey.export({ format: 'jwk' });

  const makeToken = (payload) => {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signature = sign('sha256', Buffer.from(`v1.${body}`), { key: privateKey, dsaEncoding: 'ieee-p1363' });
    return `v1.${body}.${signature.toString('base64url')}`;
  };

  const code = getOrCreateDeviceCode();
  const good = makeToken({ d: code, p: '1M', e: Date.now() + 30 * 86400000, i: Date.now() });

  let res = await verifyLicenceToken(good, code, publicJwk);
  check('a properly signed code verifies', res.valid === true, res.error);

  res = await verifyLicenceToken(good, 'AAAA-BBBB-CCCC-DDDD', publicJwk);
  check('a code for another device is refused', res.valid === false);

  res = await verifyLicenceToken(makeToken({ d: code, p: '1M', e: Date.now() - 1000 }), code, publicJwk);
  check('an expired code is refused', res.valid === false && /صلاحية/.test(res.error || ''), res.error);

  const tokenParts = good.split('.');
  const signature = tokenParts[2];
  const flipped = (signature[10] === 'A' ? 'B' : 'A') + signature.slice(11);
  const tampered = `v1.${tokenParts[1]}.${signature.slice(0, 10)}${flipped}`;
  res = await verifyLicenceToken(tampered, code, publicJwk);
  check('a tampered signature is refused', res.valid === false, res.error);

  res = await verifyLicenceToken(good, code, shippedKey);
  check('a code signed with a different key is refused', res.valid === false, res.error);

  __mock.setFailReads(true);
  const activation = await activateWithToken(good, publicJwk);
  check('activating offline with a signed code works', activation.valid === true, activation.error);
  const status = getStoredLicenseStatus();
  check('the offline licence is active with no network', status.active === true && status.source === 'token', JSON.stringify(status.reason));
  __mock.setFailReads(false);
}

// ---------------------------------------------------------------- scenario 11
section('11. the numbers: profit, today, rounding');
resetWorld();
{
  const { computeProfit, computeDashboardStats, roundMoney, todayDateKey } = await import('../src/data/accountingEngine.js');
  const today = todayDateKey();
  const d = new Date();
  d.setDate(d.getDate() - 1);
  const yesterday = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const state = {
    ...createInitialState(),
    transactions: [
      { id: 't1', type: 'accessory', amount: 65, dateKey: today, monthKey: today.slice(0, 7), items: [{ productId: 'p1', qty: 1, buyPrice: 30, sellPrice: 65 }] },
      { id: 't2', type: 'maintenance', amount: 50, partsCost: 10, dateKey: today, monthKey: today.slice(0, 7) },
      { id: 't3', type: 'expense', amount: 20, dateKey: today, monthKey: today.slice(0, 7) },
      { id: 't4', type: 'income', amount: 100, dateKey: yesterday, monthKey: yesterday.slice(0, 7) }
    ],
    damages: [{ id: 'd1', totalLoss: 5, monthKey: today.slice(0, 7) }]
  };

  const profit = computeProfit(state, 'all');
  check('revenue counts income types only', profit.revenue === 215, String(profit.revenue));
  check('cost of goods comes off', profit.costOfGoods === 30, String(profit.costOfGoods));
  check('parts come off', profit.parts === 10, String(profit.parts));
  check('damages come off', profit.damages === 5, String(profit.damages));
  check('expenses come off', profit.expenses === 20, String(profit.expenses));
  check('profit is revenue minus all four', profit.profit === 150, String(profit.profit));

  const stats = computeDashboardStats(state);
  check('today counts only today movements', stats.todayIncome === 115, String(stats.todayIncome));
  check('today profit deducts cost, parts and expenses', stats.todayProfit === 55, String(stats.todayProfit));

  const fractional = { ...createInitialState(), transactions: [
    { id: 'f1', type: 'income', amount: 10, dateKey: today, monthKey: today.slice(0, 7) },
    { id: 'f2', type: 'income', amount: 20, dateKey: today, monthKey: today.slice(0, 7) }
  ] };
  check('ten piastres plus twenty is thirty', computeDashboardStats(fractional).todayIncome === 30, String(computeDashboardStats(fractional).todayIncome));
  check('roundMoney rounds to whole piastres', roundMoney(0.1 + 0.2) === 0 && roundMoney(30) === 30, String(roundMoney(0.1 + 0.2)));
}

// ---------------------------------------------------------------- scenario 12
section('12. zakat waits for the hawl');
resetWorld();
{
  const { computeZakat, HAWL_MS } = await import('../src/data/accountingEngine.js');
  const base = createInitialState();
  base.settings = { ...base.settings, goldPricePerGram: 4100 };
  base.vaults = [{ id: 'v_cash_main', name: 'خزنة', type: 'cash', balance: 400000, createdAt: new Date().toISOString() }];

  let z = computeZakat(base);
  check('above nisab is eligible', z.eligible === true, String(z.zakatBase));
  check('no hawl yet means nothing due', z.hawlComplete === false && z.zakatDue === 0, JSON.stringify({ complete: z.hawlComplete, due: z.zakatDue }));

  const partial = { ...base, settings: { ...base.settings, zakatHawlStart: Date.now() - 100 * 86400000 } };
  z = computeZakat(partial);
  check('a hawl in progress is not due', z.hawlComplete === false && z.zakatDue === 0);
  check('days remaining are counted', z.hawlDaysRemaining > 200 && z.hawlDaysRemaining < 300, String(z.hawlDaysRemaining));

  const complete = { ...base, settings: { ...base.settings, zakatHawlStart: Date.now() - HAWL_MS - 1000 } };
  z = computeZakat(complete);
  check('a completed hawl makes zakat due', z.hawlComplete === true, JSON.stringify({ complete: z.hawlComplete }));
  check('zakat is 2.5 percent of the base', z.zakatDue === 10000, String(z.zakatDue));

  const poor = { ...base, vaults: [{ id: 'v_cash_main', name: 'خزنة', type: 'cash', balance: 1000, createdAt: new Date().toISOString() }] };
  z = computeZakat(poor);
  check('below nisab means nothing due even with a clock', z.eligible === false && z.zakatDue === 0);
}

// ---------------------------------------------------------------- scenario 13
section('13. a licence needs an explicit plan and an expiry');
resetWorld();
{
  const { refreshLicense } = await import('../src/utils/licensing.js');
  const { setDoc } = await import('./mocks/firebase-firestore.mjs');
  const code = getOrCreateDeviceCode();
  const path = `licenses/${code}`;

  await setDoc({ path }, { status: 'active' });
  let status = await refreshLicense();
  check('a document with only a status grants nothing', status.active === false, JSON.stringify(status.reason));

  await setDoc({ path }, { status: 'active', plan: '1M' }, { merge: true });
  status = await refreshLicense();
  check('a plan with no expiry grants nothing', status.active === false, JSON.stringify(status.reason));

  await setDoc({ path }, { status: 'active', plan: '1M', expiresAt: Date.now() + 86400000 }, { merge: true });
  status = await refreshLicense();
  check('a plan with an expiry activates', status.active === true, JSON.stringify(status.reason));

  await setDoc({ path }, { status: 'active', plan: 'PM', expiresAt: 0 }, { merge: true });
  status = await refreshLicense();
  check('an explicit permanent plan activates', status.active === true, JSON.stringify(status.reason));
}

// ---------------------------------------------------------------- scenario 14
section('14. the piastre migration keeps every sum and runs once');
resetWorld();
{
  const { migrateStateToPiastres, revertPiastresMigration, formatMoney, toMinor } = await import('../src/data/accountingEngine.js');
  const pounds = {
    ...createInitialState(),
    vaults: [{ id: 'v_cash_main', name: 'خزنة', type: 'cash', balance: 1865.4, createdAt: new Date().toISOString() }],
    parties: [{ id: 'p1', name: 'عميل', role: 'customer', balance: 200.15, createdAt: new Date().toISOString() }],
    products: [{ id: 'pr1', name: 'شاحن', qty: 2, buyPrice: 30.5, sellPrice: 65.99, createdAt: new Date().toISOString() }],
    transactions: [{ id: 't1', type: 'accessory', amount: 65.99, partsCost: 0, dateKey: '2026-12-16', monthKey: '2026-12',
      items: [{ productId: 'pr1', qty: 1, buyPrice: 30.5, sellPrice: 65.99 }] }],
    batches: [{ id: 'b1', totalIncome: 65.99, totalExpense: 12.3, netProfit: 53.69, cashSnapshot: 1865.4, banksSnapshot: 0 }],
    damages: [{ id: 'd1', totalLoss: 15.25 }]
  };

  const { state: minor, migrated } = migrateStateToPiastres(pounds);
  check('migration reports that it ran', migrated === true);
  check('vault balance becomes piastres', minor.vaults[0].balance === 186540, String(minor.vaults[0].balance));
  check('party balance becomes piastres', minor.parties[0].balance === 20015, String(minor.parties[0].balance));
  check('product prices become piastres', minor.products[0].buyPrice === 3050 && minor.products[0].sellPrice === 6599);
  check('sale amount and its item prices convert', minor.transactions[0].amount === 6599 && minor.transactions[0].items[0].buyPrice === 3050);
  check('batch totals convert', minor.batches[0].totalIncome === 6599 && minor.batches[0].netProfit === 5369);
  check('damage total converts', minor.damages[0].totalLoss === 1525);

  const sumsBefore = pounds.vaults[0].balance + pounds.parties[0].balance;
  const sumsAfter = (minor.vaults[0].balance + minor.parties[0].balance) / 100;
  check('sums are unchanged to the piastre', Math.abs(sumsBefore - sumsAfter) < 0.0001, `${sumsBefore} vs ${sumsAfter}`);
  check('the shop still reads pounds', formatMoney(minor.vaults[0].balance, '') === '1,865.40', formatMoney(minor.vaults[0].balance, ''));

  const again = migrateStateToPiastres(minor);
  check('running it twice changes nothing', again.migrated === false && again.state.vaults[0].balance === 186540, String(again.state.vaults[0].balance));

  const back = revertPiastresMigration(minor);
  check('the backup path restores the original values', back.reverted === true && Math.abs(back.state.vaults[0].balance - 1865.4) < 0.0001, String(back.state.vaults[0].balance));
  check('toMinor rounds to whole piastres', toMinor(65.99) === 6599 && toMinor(0.1 + 0.2) === 30);
}

// ---------------------------------------------------------------- scenario 15
section('15. old pound documents sync into a migrated shop without mixing units');
resetWorld();
{
  const { migrateStateToPiastres } = await import('../src/data/accountingEngine.js');
  const { mergeRemoteCollection } = await import('../src/utils/syncEngineV2.js');

  const pounds = {
    ...createInitialState(),
    parties: [{ id: 'p1', name: 'عميل', role: 'customer', balance: 200.15, createdAt: new Date().toISOString(), updatedAt: Date.now() }]
  };
  const { state: migrated } = migrateStateToPiastres(pounds);
  check('the local shop is in piastres', migrated.parties[0].balance === 20015, String(migrated.parties[0].balance));

  const legacyDoc = { id: 'p1', name: 'عميل', role: 'customer', balance: 200.15, clientUpdatedAt: Date.now() + 1000 };
  const first = mergeRemoteCollection('parties', migrated.parties, [legacyDoc], UID, 'DEV');
  const firstParty = first.mergedList.find((p) => p.id === 'p1');
  check('an unstamped document is converted once', firstParty.balance === 20015, String(firstParty.balance));

  const stampedDoc = { id: 'p1', name: 'عميل', role: 'customer', balance: 20015, moneyUnit: 'piastres', clientUpdatedAt: Date.now() + 2000 };
  const second = mergeRemoteCollection('parties', first.mergedList, [stampedDoc], UID, 'DEV');
  const secondParty = second.mergedList.find((p) => p.id === 'p1');
  check('a stamped document is not converted again', secondParty.balance === 20015, String(secondParty.balance));

  let local = { ...migrated, account: { username: 't', uid: UID, cloud: true } };
  const nextRaw = { ...local, parties: [{ ...local.parties[0], balance: 25000 }] };
  const step = extractRecordMutations(local, nextRaw);
  local = step.stampedNext;
  enqueueMutations(UID, step.mutations);
  await flushSyncQueue(UID, () => {});
  const cloudParty = __mock.docs.get(`shops/${UID}/parties/p1`);
  check('written documents carry the unit stamp', cloudParty?.moneyUnit === 'piastres', JSON.stringify(cloudParty?.moneyUnit));
  check('the written balance is piastres', cloudParty?.balance === 25000, String(cloudParty?.balance));
}

// ---------------------------------------------------------------- scenario 16
section('16. the repair desk');
resetWorld();
{
  const { createRepair, setRepairStatus, cancelRepair, repairsForStatus, repairWhatsAppMessage } = await import('../src/data/accountingEngine.js');
  let state = {
    ...createInitialState(),
    products: [{ id: 'pr1', name: 'شاشة', qty: 5, buyPrice: 3000, sellPrice: 6000, createdAt: new Date().toISOString() }]
  };

  let threw = false;
  try {
    createRepair(state, { customerPhone: '', device: 'Samsung' });
  } catch {
    threw = true;
  }
  check('a ticket without a customer phone is refused', threw === true);

  state = createRepair(state, {
    customerName: 'أحمد',
    customerPhone: '0100 000 0000',
    device: 'Samsung A52',
    fault: 'شاشة مكسورة',
    quotedPrice: 65,
    parts: [{ productId: 'pr1', qty: 2 }]
  });
  const ticket = state.repairs[0];
  check('the ticket is numbered from one', ticket.ticketNumber === 1, String(ticket.ticketNumber));
  check('the phone is stored as digits', ticket.customerPhone === '01000000000', ticket.customerPhone);
  check('the quoted price is stored in piastres', ticket.quotedPrice === 6500, String(ticket.quotedPrice));
  check('parts come out of stock', state.products[0].qty === 3, String(state.products[0].qty));
  check('parts cost is taken from the buy price', ticket.partsCost === 6000, String(ticket.partsCost));

  state = createRepair(state, { customerPhone: '01111111111', device: 'iPhone 11' });
  check('the next ticket takes the next number', state.repairs[0].ticketNumber === 2, String(state.repairs[0].ticketNumber));

  state = setRepairStatus(state, ticket.id, 'ready');
  check('a ticket can be marked ready', repairsForStatus(state, 'ready').length === 1);
  check('the ready list holds the right ticket', repairsForStatus(state, 'ready')[0].ticketNumber === 1);

  const message = repairWhatsAppMessage(repairsForStatus(state, 'ready')[0], 'محل البحر');
  check('the whatsapp message carries the ticket number', message.includes('#') === false && message.includes('1'), message.slice(0, 60));

  state = cancelRepair(state, ticket.id);
  check('cancelling returns the parts to stock', state.products[0].qty === 5, String(state.products[0].qty));
  check('the cancelled ticket leaves the ready list', repairsForStatus(state, 'ready').length === 0);
}

// ---------------------------------------------------------------- scenario 17
section('17. delivering a ticket books its money exactly once');
resetWorld();
{
  const {
    createRepair, setRepairStatus, cancelRepair, deliverRepair, repairOutstanding, computeProfit
  } = await import('../src/data/accountingEngine.js');
  let state = {
    ...createInitialState(),
    products: [{ id: 'pr1', name: 'شاشة', qty: 5, buyPrice: 3000, sellPrice: 6000, createdAt: new Date().toISOString() }]
  };
  const cashVault = state.vaults[0].id;

  state = createRepair(state, { customerPhone: '01000000000', device: 'Samsung A52', quotedPrice: 300 });
  const plain = state.repairs[0];
  state = deliverRepair(state, plain.id, { vaultId: cashVault });
  let delivered = state.repairs.find((r) => r.id === plain.id);
  check('delivery posts one income movement', state.transactions.length === 1, String(state.transactions.length));
  check('the movement is a maintenance entry', state.transactions[0]?.type === 'maintenance', state.transactions[0]?.type);
  check('the movement carries the agreed price in piastres', state.transactions[0]?.amount === 30000, String(state.transactions[0]?.amount));
  check('the money lands in the chosen vault', state.vaults.find((v) => v.id === cashVault).balance === 30000, String(state.vaults.find((v) => v.id === cashVault).balance));
  check('the ticket is marked delivered and settled', delivered.status === 'delivered' && Boolean(delivered.settlementTxId));
  check('the movement points back at the ticket', state.transactions[0]?.repairId === plain.id);

  const beforeSecond = { tx: state.transactions.length, balance: state.vaults.find((v) => v.id === cashVault).balance };
  state = deliverRepair(state, plain.id, { vaultId: cashVault });
  state = deliverRepair(state, plain.id, { vaultId: cashVault });
  check('delivering twice posts nothing more', state.transactions.length === beforeSecond.tx && state.vaults.find((v) => v.id === cashVault).balance === beforeSecond.balance);

  let backToReadyThrew = false;
  try { setRepairStatus(state, plain.id, 'ready'); } catch { backToReadyThrew = true; }
  check('a delivered ticket cannot go back to ready', backToReadyThrew === true);


  // Parts cost reaches profit, once.
  let withParts = createRepair(state, {
    customerPhone: '01111111111', device: 'iPhone 11', quotedPrice: 65, parts: [{ productId: 'pr1', qty: 2 }]
  });
  const partsTicket = withParts.repairs[0];
  withParts = deliverRepair(withParts, partsTicket.id, { vaultId: cashVault });
  const profit = computeProfit(withParts);
  check('repair revenue is in revenue', profit.revenue === 30000 + 6500, String(profit.revenue));
  check('repair parts cost is subtracted once', profit.parts === 6000, String(profit.parts));
  check('repair profit is price minus parts', profit.profit === 30000 + 6500 - 6000, String(profit.profit));

  // A deposit taken at drop-off is not posted again on delivery.
  let withDeposit = createRepair(withParts, { customerPhone: '01222222222', device: 'Redmi', quotedPrice: 300, deposit: 100 });
  const depositTicket = withDeposit.repairs[0];
  check('the deposit is stored in piastres', depositTicket.deposit === 10000, String(depositTicket.deposit));
  check('only the rest is due at delivery', repairOutstanding(depositTicket) === 20000, String(repairOutstanding(depositTicket)));
  const balanceBeforeDepositDelivery = withDeposit.vaults.find((v) => v.id === cashVault).balance;
  withDeposit = deliverRepair(withDeposit, depositTicket.id, { vaultId: cashVault });
  check('delivery posts only the outstanding balance', withDeposit.transactions[0].amount === 20000, String(withDeposit.transactions[0].amount));
  check('the vault grows by the outstanding balance only', withDeposit.vaults.find((v) => v.id === cashVault).balance === balanceBeforeDepositDelivery + 20000);

  // Fully paid at drop-off: no cash moves on delivery, but the parts cost still counts.
  let fullyPaid = createRepair(withDeposit, { customerPhone: '01333333333', device: 'Oppo', quotedPrice: 300, deposit: 300 });
  const fullyPaidTicket = fullyPaid.repairs[0];
  const balanceBeforeFull = fullyPaid.vaults.find((v) => v.id === cashVault).balance;
  fullyPaid = deliverRepair(fullyPaid, fullyPaidTicket.id, { vaultId: cashVault });
  check('a fully prepaid ticket moves no cash on delivery', fullyPaid.vaults.find((v) => v.id === cashVault).balance === balanceBeforeFull);
  check('a fully prepaid ticket still books its settlement', fullyPaid.repairs.find((r) => r.id === fullyPaidTicket.id).status === 'delivered');

  // Delivery without a usable vault is refused, not silently dropped.
  let noVaultThrew = false;
  try {
    const t = createRepair(fullyPaid, { customerPhone: '01444444444', device: 'Nokia', quotedPrice: 50 });
    deliverRepair(t, t.repairs[0].id, { vaultId: 'nope' });
  } catch { noVaultThrew = true; }
  check('delivery into a missing vault is refused', noVaultThrew === true);
  // A delivered ticket can be cancelled now, and the money it posted is taken back once.
  const beforeCancel = state.vaults.find((v) => v.id === cashVault).balance;
  const deliveredSettlementId = state.repairs.find((r) => r.id === plain.id).settlementTxId;
  state = cancelRepair(state, plain.id);
  const cancelledTicket = state.repairs.find((r) => r.id === plain.id);
  check('a delivered ticket can be cancelled', cancelledTicket.status === 'canceled');
  check('its money is taken back exactly once', state.vaults.find((v) => v.id === cashVault).balance === beforeCancel - 30000, String(state.vaults.find((v) => v.id === cashVault).balance));
  check('the settlement movement is gone', state.transactions.every((t) => t.id !== deliveredSettlementId));
  check('and the ticket records the reversal', cancelledTicket.reversedTxId === deliveredSettlementId);
  let redeliverThrew = false;
  try { setRepairStatus(state, plain.id, 'delivered', { vaultId: cashVault }); } catch { redeliverThrew = true; }
  check('a cancelled delivered ticket cannot be delivered again', redeliverThrew === true);
}

// ---------------------------------------------------------------- scenario 18
section('18. a cancelled ticket stays cancelled');
resetWorld();
{
  const { createRepair, setRepairStatus, cancelRepair } = await import('../src/data/accountingEngine.js');
  let state = {
    ...createInitialState(),
    products: [{ id: 'pr1', name: 'شاشة', qty: 5, buyPrice: 3000, sellPrice: 6000, createdAt: new Date().toISOString() }]
  };
  state = createRepair(state, { customerPhone: '01000000000', device: 'Samsung', quotedPrice: 300, parts: [{ productId: 'pr1', qty: 1 }] });
  const ticket = state.repairs[0];
  state = cancelRepair(state, ticket.id);
  check('cancelling returns the part once', state.products[0].qty === 5, String(state.products[0].qty));

  let reviveThrew = false;
  try { setRepairStatus(state, ticket.id, 'ready'); } catch { reviveThrew = true; }
  check('a cancelled ticket cannot be marked ready', reviveThrew === true);

  let progressThrew = false;
  try { setRepairStatus(state, ticket.id, 'in_progress'); } catch { progressThrew = true; }
  check('a cancelled ticket cannot go back to in progress', progressThrew === true);

  let deliverThrew = false;
  try { setRepairStatus(state, ticket.id, 'delivered', { vaultId: state.vaults[0].id }); } catch { deliverThrew = true; }
  check('a cancelled ticket cannot be delivered', deliverThrew === true);

  state = cancelRepair(state, ticket.id);
  check('cancelling again returns nothing more', state.products[0].qty === 5, String(state.products[0].qty));
  check('the cancelled ticket stays cancelled', state.repairs[0].status === 'canceled');

  // Cancelling through the status path still goes through the stock return.
  state = createRepair(state, { customerPhone: '01111111111', device: 'Oppo', quotedPrice: 100, parts: [{ productId: 'pr1', qty: 2 }] });
  const second = state.repairs[0];
  check('the second ticket took its parts', state.products[0].qty === 3, String(state.products[0].qty));
  state = setRepairStatus(state, second.id, 'canceled');
  check('cancelling by status returns the parts too', state.products[0].qty === 5, String(state.products[0].qty));
}

// ---------------------------------------------------------------- scenario 19
section('19. receipts take one serial number each and never repeat it');
resetWorld();
{
  const { addTransaction, issueReceipt, receiptText, nextReceiptNumber } = await import('../src/data/accountingEngine.js');
  let state = {
    ...createInitialState(),
    products: [{ id: 'pr1', name: 'شاحن', qty: 10, buyPrice: 210, sellPrice: 350, createdAt: new Date().toISOString() }]
  };

  state = addTransaction(state, {
    type: 'accessory', title: 'شاحن', amount: 350, paymentMethod: 'cash',
    items: [{ productId: 'pr1', name: 'شاحن', qty: 1, unitPrice: 350, buyPrice: 210, lineTotal: 350 }]
  });
  const firstSale = state.transactions[0];
  check('a sale stores its line prices in piastres', firstSale.items[0].unitPrice === 35000 && firstSale.items[0].lineTotal === 35000, `${firstSale.items[0].unitPrice}/${firstSale.items[0].lineTotal}`);

  state = issueReceipt(state, firstSale.id);
  const stamped = state.transactions.find((t) => t.id === firstSale.id);
  check('the first receipt is number one', stamped.receiptNumber === 1, String(stamped.receiptNumber));
  check('the receipt records when it was issued', Boolean(stamped.receiptIssuedAt));

  const again = issueReceipt(state, firstSale.id);
  check('issuing the same receipt twice keeps the same number', again.transactions.find((t) => t.id === firstSale.id).receiptNumber === 1);
  check('the second issue changes nothing', again === state || again.transactions.length === state.transactions.length);

  state = addTransaction(state, { type: 'maintenance', title: 'صيانة شاشة', amount: 300, partsCost: 120, maintenanceStatus: 'delivered', paymentMethod: 'cash' });
  const repairTx = state.transactions[0];
  state = issueReceipt(state, repairTx.id);
  check('the next receipt takes the next number', state.transactions.find((t) => t.id === repairTx.id).receiptNumber === 2);
  check('receipt numbers do not repeat', nextReceiptNumber(state) === 3, String(nextReceiptNumber(state)));

  const text = receiptText(state, state.transactions.find((t) => t.id === firstSale.id));
  check('the receipt text carries its number', text.includes('إيصال رقم 1'), text.split('\n').slice(0, 3).join(' | '));
  check('the receipt text shows pounds, not piastres', text.includes('350') && !text.includes('35000'), text);
  const repairText = receiptText(state, state.transactions.find((t) => t.id === repairTx.id));
  check('the customer receipt does not show what the parts cost the shop', repairText.includes('120') === false, repairText);
}

// ---------------------------------------------------------------- scenario 20
section('20. old line prices are converted once, and the day report adds up');
resetWorld();
{
  const {
    addTransaction, closeCurrentDay, dayCloseReportText, migrateItemUnits, revertItemUnitMigration,
    convertCollectionMoney, MONEY_UNIT
  } = await import('../src/data/accountingEngine.js');

  const legacy = { items: [{ name: 'شاحن', qty: 1, unitPrice: 350, lineTotal: 350, buyPrice: 210 }] };
  const converted = convertCollectionMoney('transactions', [legacy], 'toMinor')[0];
  check('an old invoice line is converted on the way in', converted.items[0].unitPrice === 35000 && converted.items[0].buyPrice === 21000, JSON.stringify(converted.items[0]));

  const poundShop = {
    ...createInitialState(),
    moneyUnit: MONEY_UNIT,
    transactions: [{ id: 'tx1', type: 'accessory', amount: 35000, items: [{ name: 'شاحن', qty: 1, unitPrice: 350, lineTotal: 350 }] }]
  };
  const once = migrateItemUnits(poundShop);
  check('the leftover pound line prices are converted', once.migrated === true && once.state.transactions[0].items[0].unitPrice === 35000, String(once.state.transactions[0].items[0].unitPrice));
  const twice = migrateItemUnits(once.state);
  check('the line conversion never runs twice', twice.migrated === false && twice.state.transactions[0].items[0].unitPrice === 35000, String(twice.state.transactions[0].items[0].unitPrice));
  const reverted = revertItemUnitMigration(once.state);
  check('the line conversion is reversible', reverted.reverted === true && reverted.state.transactions[0].items[0].unitPrice === 350, String(reverted.state.transactions[0].items[0].unitPrice));

  let shop = {
    ...createInitialState(),
    products: [{ id: 'pr1', name: 'شاحن', qty: 10, buyPrice: 210, sellPrice: 350, createdAt: new Date().toISOString() }]
  };
  shop = addTransaction(shop, { type: 'accessory', title: 'شاحن', amount: 350, paymentMethod: 'cash', items: [{ productId: 'pr1', name: 'شاحن', qty: 1, unitPrice: 350, buyPrice: 210, lineTotal: 350 }] });
  shop = addTransaction(shop, { type: 'expense', title: 'كهرباء', amount: 100, paymentMethod: 'cash' });
  shop = closeCurrentDay(shop, 'يوم تجريبي');
  const batch = shop.batches[0];
  check('closing the day books income and expense', batch.totalIncome === 35000 && batch.totalExpense === 10000, `${batch.totalIncome}/${batch.totalExpense}`);
  check('the batch is numbered from one', batch.number === 1, String(batch.number));

  const report = dayCloseReportText(shop, batch);
  check('the day report names its batch and date', report.includes('دفعة رقم 1') && report.includes(batch.dateKey), report.split('\n').slice(0, 3).join(' | '));
  check('the day report shows pounds', report.includes('350') && !report.includes('35000'), report);
  check('the day report lists the movements', report.includes('كهرباء') && report.includes('شاحن'), report);
  check('the day report carries the cash snapshot', report.includes('الكاش في الخزنة'), report);
}

// ---------------------------------------------------------------- scenario 21
section('21. who may do what');
resetWorld();
{
  const {
    can, resolveAccessRole, setEmployeeAccess, usersWithPin, CAPABILITIES, createInitialState: fresh
  } = await import('../src/data/accountingEngine.js');
  const { makePinRecord, verifyPin } = await import('../src/utils/users.js');

  check('the owner may do everything', CAPABILITIES.owner.every((c) => can('owner', c)) === true);
  check('a manager may not hand out access', can('manager', 'manage_users') === false && can('manager', 'settings') === false);
  check('a manager still closes the day and sees reports', can('manager', 'close_day') && can('manager', 'view_reports'));
  check('a seller records sales, expenses and repairs', can('seller', 'sales') && can('seller', 'expenses') && can('seller', 'repairs'));
  check('a seller cannot delete or see profit', can('seller', 'delete_movements') === false && can('seller', 'view_profit') === false && can('seller', 'view_reports') === false);
  check('an unknown role may do nothing', can('ghost', 'sales') === false);

  const shop = {
    ...fresh(),
    employees: [
      { id: 'emp_owner', name: 'صاحب المحل', role: 'مدير', active: true },
      { id: 'emp_2', name: 'محمد البائع', role: 'موظف', active: true }
    ]
  };
  check('the first employee is the owner', resolveAccessRole(shop, shop.employees[0]) === 'owner');
  check('everybody else starts as a seller', resolveAccessRole(shop, shop.employees[1]) === 'seller');
  check('a role set by the owner wins', resolveAccessRole({ ...shop, employees: [{ ...shop.employees[1], accessRole: 'manager' }] }, { ...shop.employees[1], accessRole: 'manager' }) === 'manager');

  let threw = false;
  try { setEmployeeAccess(shop, 'emp_2', { accessRole: 'manager' }, 'seller'); } catch { threw = true; }
  check('a seller cannot promote himself', threw === true);

  const promoted = setEmployeeAccess(shop, 'emp_2', { accessRole: 'manager' }, 'owner');
  check('the owner can promote a worker', resolveAccessRole(promoted, promoted.employees[1]) === 'manager');

  let lastOwnerThrew = false;
  try { setEmployeeAccess(shop, 'emp_owner', { accessRole: 'seller' }, 'owner'); } catch { lastOwnerThrew = true; }
  check('the last owner cannot be demoted', lastOwnerThrew === true);

  const record = await makePinRecord('4821');
  check('a PIN is stored as a salted hash, never in the clear', Boolean(record.pinHash) && Boolean(record.pinSalt) && record.pinHash !== '4821');
  check('the right PIN is accepted', (await verifyPin('4821', record)) === true);
  check('a wrong PIN is refused', (await verifyPin('1111', record)) === false);
  let shortPinThrew = false;
  try { await makePinRecord('12'); } catch { shortPinThrew = true; }
  check('a PIN shorter than four digits is refused', shortPinThrew === true);

  const withPin = setEmployeeAccess(shop, 'emp_2', { accessRole: 'seller', pinHash: record.pinHash, pinSalt: record.pinSalt }, 'owner');
  check('a worker with a PIN is on the entry list', usersWithPin(withPin).some((e) => e.id === 'emp_2'));
  check('a worker without a PIN is not gated', usersWithPin(shop).length === 0);

  // The owner now may carry a PIN; recovery with the shop's cloud account is what keeps
  // him from being locked out, and scenario 25 covers that.
  const ownerWithPin = setEmployeeAccess(shop, 'emp_owner', { pinHash: record.pinHash, pinSalt: record.pinSalt }, 'owner');
  check('the owner may carry a PIN', Boolean(ownerWithPin.employees[0].pinHash));
}

// ---------------------------------------------------------------- scenario 22
section('22. a repair only counts as profit after its parts');
resetWorld();
{
  const { createRepair, deliverRepair, computeMonthlyReport, dayCloseReportText, closeCurrentDay, addTransaction } = await import('../src/data/accountingEngine.js');
  let state = {
    ...createInitialState(),
    products: [{ id: 'pr1', name: 'شاشة', qty: 5, buyPrice: 3000, sellPrice: 6000, createdAt: new Date().toISOString() }]
  };
  state = createRepair(state, { customerPhone: '01000000000', device: 'Samsung', quotedPrice: 300, parts: [{ productId: 'pr1', qty: 1 }] });
  state = deliverRepair(state, state.repairs[0].id, { vaultId: state.vaults[0].id });
  const report = computeMonthlyReport(state, 'all');
  check('the repair revenue stays gross', report.maintenanceTotal === 30000, String(report.maintenanceTotal));
  check('the parts cost is reported next to it', report.maintenancePartsCost === 3000, String(report.maintenancePartsCost));
  check('the repair margin is revenue minus parts', report.maintenanceProfit === 27000, String(report.maintenanceProfit));
  check('the overall profit subtracts the parts', report.profit === 27000, String(report.profit));

  state = addTransaction(state, { type: 'income', title: 'دخل', amount: 100, paymentMethod: 'cash' });
  state = closeCurrentDay(state, '');
  const paper = dayCloseReportText(state, state.batches[0]);
  check('the day paper shows the parts cost', paper.includes('تكلفة قطع الغيار'), paper);
}

// ---------------------------------------------------------------- scenario 23
section('23. zakat waits for the hawl');
resetWorld();
{
  const { computeZakat, withHawlClock, HAWL_MS } = await import('../src/data/accountingEngine.js');
  const rich = {
    ...createInitialState(),
    settings: { ...createInitialState().settings, goldPricePerGram: 4100 },
    vaults: [{ id: 'v1', name: 'خزنة', type: 'cash', balance: 100000000, createdAt: new Date().toISOString() }]
  };
  const poor = { ...rich, vaults: [{ id: 'v1', name: 'خزنة', type: 'cash', balance: 1000, createdAt: new Date().toISOString() }] };

  check('the base above the nisab is eligible', computeZakat(rich).eligible === true);
  check('nothing is due the moment the wealth arrives', computeZakat(rich).zakatDue === 0);

  const started = withHawlClock(rich);
  check('the clock starts by itself when the base crosses the nisab', Number(started.settings.zakatHawlStart) > 0);
  const again = withHawlClock(started);
  check('the clock keeps its original start', again.settings.zakatHawlStart === started.settings.zakatHawlStart);
  check('no zakat is due on the first day', computeZakat(started).hawlDueAt > Date.now() && computeZakat(started).zakatDue === 0);
  check('the remaining days are shown', computeZakat(started).hawlDaysRemaining > 300, String(computeZakat(started).hawlDaysRemaining));

  const aYearLater = { ...started, settings: { ...started.settings, zakatHawlStart: Date.now() - HAWL_MS - 1000 } };
  check('after a lunar year the zakat falls due', computeZakat(aYearLater).hawlComplete === true);
  check('the due amount is 2.5% of the base', computeZakat(aYearLater).zakatDue === Math.round(computeZakat(aYearLater).zakatBase * 0.025), String(computeZakat(aYearLater).zakatDue));

  const dropped = withHawlClock({ ...started, vaults: poor.vaults });
  check('the clock clears when the base drops below the nisab', dropped.settings.zakatHawlStart === 0);
}

// ---------------------------------------------------------------- scenario 24
section('24. a ticket names the person who opened it');
resetWorld();
{
  const { createRepair } = await import('../src/data/accountingEngine.js');
  const shop = {
    ...createInitialState(),
    employees: [
      { id: 'emp_owner', name: 'صاحب المحل', role: 'مدير', active: true },
      { id: 'emp_2', name: 'أحمد', role: 'بائع', active: true }
    ]
  };
  const bySeller = createRepair(shop, { customerPhone: '01000000000', device: 'Samsung', employeeId: 'emp_2' });
  check('the ticket carries the employee who opened it', bySeller.repairs[0].employeeId === 'emp_2', bySeller.repairs[0].employeeId);
  check('and his name, so the list reads right', bySeller.repairs[0].employeeName === 'أحمد', bySeller.repairs[0].employeeName);
  const noOne = createRepair(shop, { customerPhone: '01000000000', device: 'Nokia' });
  check('a ticket is never left unattributed', Boolean(noOne.repairs[0].employeeId), noOne.repairs[0].employeeId);
}

// ---------------------------------------------------------------- scenario 25
section('25. the owner can carry a PIN, and the last owner still stands');
resetWorld();
{
  const { createInitialState, resolveAccessRole, setEmployeeAccess, usersWithPin } = await import('../src/data/accountingEngine.js');
  const { makePinRecord, verifyPin } = await import('../src/utils/users.js');
  const shop = {
    ...createInitialState(),
    employees: [
      { id: 'emp_owner', name: 'صاحب المحل', role: 'مدير', active: true },
      { id: 'emp_2', name: 'أحمد', role: 'بائع', active: true }
    ]
  };
  const record = await makePinRecord('7788');
  const locked = setEmployeeAccess(shop, 'emp_owner', { pinHash: record.pinHash, pinSalt: record.pinSalt }, 'owner');
  const owner = locked.employees.find((e) => e.id === 'emp_owner');
  check('the owner may now hold a PIN', Boolean(owner.pinHash));
  check('the owner is on the entry list once he has one', usersWithPin(locked).some((e) => e.id === 'emp_owner'));
  check('his PIN verifies like anyone else', (await verifyPin('7788', owner)) === true);
  check('a wrong PIN is still refused', (await verifyPin('0000', owner)) === false);

  const cleared = setEmployeeAccess(locked, 'emp_owner', { pinHash: '', pinSalt: '' }, 'owner');
  check('recovery can clear the owner PIN', Boolean(cleared.employees.find((e) => e.id === 'emp_owner').pinHash) === false);
  check('with no PIN the owner opens freely', usersWithPin(cleared).length === 0);

  let lastOwnerThrew = false;
  try { setEmployeeAccess(locked, 'emp_owner', { accessRole: 'seller' }, 'owner'); } catch { lastOwnerThrew = true; }
  check('the last owner still cannot be demoted, PIN or no PIN', lastOwnerThrew === true);
  check('the owner role is still the owner role', resolveAccessRole(locked, owner) === 'owner');
}

// ---------------------------------------------------------------- scenario 26
section('26. ready is not money: only a delivered device moves the vault');
resetWorld();
{
  const { createRepair, setRepairStatus, deliverRepair, addTransaction } = await import('../src/data/accountingEngine.js');
  let state = {
    ...createInitialState(),
    products: [{ id: 'pr1', name: 'شاشة', qty: 5, buyPrice: 3000, sellPrice: 6000, createdAt: new Date().toISOString() }]
  };
  const vault = state.vaults[0].id;
  const balance = () => state.vaults.find((v) => v.id === vault).balance;

  state = createRepair(state, { customerPhone: '01000000000', device: 'Samsung A52', quotedPrice: 200 });
  const ticket = state.repairs[0];
  check('opening a ticket moves no money', state.transactions.length === 0 && balance() === 0, `${state.transactions.length}/${balance()}`);

  state = setRepairStatus(state, ticket.id, 'in_progress');
  check('starting work moves no money', state.transactions.length === 0 && balance() === 0);
  state = setRepairStatus(state, ticket.id, 'ready');
  check('marking it ready moves no money', state.transactions.length === 0 && balance() === 0, String(balance()));
  check('the ticket is ready and unsettled', state.repairs[0].status === 'ready' && !state.repairs[0].settlementTxId);

  state = deliverRepair(state, ticket.id, { vaultId: vault });
  check('delivering posts exactly one movement', state.transactions.length === 1, String(state.transactions.length));
  check('the vault takes the agreed price once', balance() === 20000, String(balance()));

  // ready then delivered, in the same order he did it, on a second ticket
  state = createRepair(state, { customerPhone: '01111111111', device: 'Oppo', quotedPrice: 150 });
  const second = state.repairs[0];
  state = setRepairStatus(state, second.id, 'ready');
  check('a second ready ticket still moves nothing', balance() === 20000, String(balance()));
  state = deliverRepair(state, second.id, { vaultId: vault });
  check('ready then delivered posts exactly one more movement', state.transactions.length === 2, String(state.transactions.length));
  check('and the vault grows by exactly that one price', balance() === 35000, String(balance()));

  // the ledger itself refuses an uncollected repair
  let ledgerThrew = false;
  try {
    addTransaction(state, { type: 'maintenance', title: 'صيانة', amount: 200, maintenanceStatus: 'done', paymentMethod: 'cash' });
  } catch { ledgerThrew = true; }
  check('a maintenance movement that is not collected is refused', ledgerThrew === true);
  const collected = addTransaction(state, { type: 'maintenance', title: 'صيانة', amount: 200, maintenanceStatus: 'delivered', paymentMethod: 'cash' });
  check('a collected maintenance movement is accepted', collected.transactions.length === state.transactions.length + 1);
}

// ---------------------------------------------------------------- scenario 27
section('27. an explicit upload tombstones stale copies, but never a colleague card');
resetWorld();
{
  const { uploadLocalStateToV2 } = await import('../src/utils/syncEngineV2.js');
  const { createInitialState } = await import('../src/data/accountingEngine.js');

  // The cloud already holds: an old movement, a colleague's employee card, a vault.
  __mock.docs.set(`shops/${UID}/transactions/tx_stale`, {
    id: 'tx_stale', type: 'income', title: 'حركة قديمة', amount: 20000, createdAt: '2026-12-18T10:00:00.000Z',
    clientUpdatedAt: Date.now() - 5000, deleted: false, moneyUnit: 'piastres'
  });
  __mock.docs.set(`shops/${UID}/employees/emp_habiba`, {
    id: 'emp_habiba', name: 'حبيبة', accessRole: 'seller', active: true, pinHash: 'h', pinSalt: 's',
    clientUpdatedAt: Date.now() - 5000, deleted: false
  });
  __mock.docs.set(`shops/${UID}/vaults/v_cash_main`, {
    id: 'v_cash_main', name: 'خزنة المحل الرئيسية', type: 'cash', balance: 0, clientUpdatedAt: Date.now() - 5000, deleted: false
  });

  // This device knows nothing of that movement or of her card.
  const local = {
    ...createInitialState(),
    transactions: [{ id: 'tx_mine', type: 'income', title: 'حركة جهازي', amount: 5000, createdAt: '2026-12-18T12:00:00.000Z', updatedAt: Date.now() }]
  };
  await uploadLocalStateToV2(UID, local, () => {});

  const stale = __mock.docs.get(`shops/${UID}/transactions/tx_stale`);
  check('the stale cloud movement is tombstoned by an explicit upload', stale?.deleted === true, JSON.stringify(stale?.deleted));
  const mine = __mock.docs.get(`shops/${UID}/transactions/tx_mine`);
  check('the uploading device keeps its own movement', mine?.deleted === false && mine?.id === 'tx_mine', JSON.stringify(mine?.deleted));
  const habiba = __mock.docs.get(`shops/${UID}/employees/emp_habiba`);
  check('a colleague card the device does not have is NOT removed', Boolean(habiba) && habiba.deleted !== true, JSON.stringify(habiba?.deleted));
  check('her card still carries her name and PIN', habiba?.name === 'حبيبة' && Boolean(habiba?.pinHash));
  const vault = __mock.docs.get(`shops/${UID}/vaults/v_cash_main`);
  check('a vault the device does not have is NOT removed', Boolean(vault) && vault.deleted !== true, JSON.stringify(vault?.deleted));

  // A fresh upload into an empty account tombstones nothing.
  const emptyUid = 'uid_fresh_shop';
  await uploadLocalStateToV2(emptyUid, local, () => {});
  const tombstoned = [...__mock.docs.entries()].filter(([path, data]) => path.startsWith(`shops/${emptyUid}/`) && data?.deleted === true);
  check('a fresh upload into an empty account writes no tombstones', tombstoned.length === 0, String(tombstoned.length));
}

// ---------------------------------------------------------------- scenario 28
section('28. a vault balance is what the movements add up to');
resetWorld();
{
  const {
    createInitialState, addTransaction, deleteTransaction, planVaultRecalculation,
    applyVaultRecalculation, derivedVaultBalance, vaultMovementsDelta
  } = await import('../src/data/accountingEngine.js');

  // His own shape: an 80 sale into the bank vault, and the 200 repair into cash, while both
  // vaults were left at zero by a conflict that threw the money away.
  const build = () => {
    let state = createInitialState();
    state = addTransaction(state, {
      type: 'accessory', title: 'سكرينة', amount: 80, paymentMethod: 'cash', vaultId: 'v_bank_main',
      items: [{ productId: 'pr1', name: 'سكرينة', qty: 1, unitPrice: 80, buyPrice: 50, lineTotal: 80 }]
    });
    state = addTransaction(state, {
      type: 'maintenance', title: 'صيانة تابلت - باور', amount: 200, maintenanceStatus: 'delivered',
      paymentMethod: 'cash', vaultId: 'v_cash_main'
    });
    // Simulate the damage: the stored balances are zeroed while the movements stay.
    return { ...state, vaults: state.vaults.map((v) => ({ ...v, balance: 0 })) };
  };

  let state = build();
  const plan = planVaultRecalculation(state);
  const bank = plan.find((r) => r.vaultId === 'v_bank_main');
  const cash = plan.find((r) => r.vaultId === 'v_cash_main');
  check('the plan shows the bank vault from 0 to 80', bank.current === 0 && bank.derived === 8000, `${bank.current}->${bank.derived}`);
  check('the plan shows the cash vault from 0 to 200', cash.current === 0 && cash.derived === 20000, `${cash.current}->${cash.derived}`);
  check('nothing changes until the plan is applied', state.vaults.find((v) => v.id === 'v_bank_main').balance === 0);

  state = applyVaultRecalculation(state);
  check('after the repair the bank vault is exactly 80', state.vaults.find((v) => v.id === 'v_bank_main').balance === 8000, String(state.vaults.find((v) => v.id === 'v_bank_main').balance));

  const repairTx = state.transactions.find((t) => t.type === 'maintenance');
  state = deleteTransaction(state, repairTx.id);
  check('deleting the 200 repair leaves cash at exactly 0', state.vaults.find((v) => v.id === 'v_cash_main').balance === 0, String(state.vaults.find((v) => v.id === 'v_cash_main').balance));
  check('and the bank keeps its 80', state.vaults.find((v) => v.id === 'v_bank_main').balance === 8000);

  // Two devices that disagreed converge once both hold the same movements.
  const deviceA = applyVaultRecalculation(build());
  const deviceB = applyVaultRecalculation({
    ...build(),
    transactions: build().transactions.filter((t) => t.type === 'maintenance')
  });
  check('the two devices disagree while their movement lists differ', deviceA.vaults.find((v) => v.id === 'v_bank_main').balance !== deviceB.vaults.find((v) => v.id === 'v_bank_main').balance);
  const deviceBAfterMerge = applyVaultRecalculation({
    ...deviceB,
    transactions: deviceA.transactions
  });
  check('both devices agree once the movements match', deviceBAfterMerge.vaults.find((v) => v.id === 'v_bank_main').balance === 8000 && deviceBAfterMerge.vaults.find((v) => v.id === 'v_cash_main').balance === 20000);

  // An upload from a device that does not have the movements cannot zero the balance.
  const { uploadLocalStateToV2 } = await import('../src/utils/syncEngineV2.js');
  const cloudUid = 'uid_vault_upload';
  const oldCreatedAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const empty = {
    ...createInitialState(),
    transactions: [],
    vaults: createInitialState().vaults.map((v) => ({ ...v, createdAt: oldCreatedAt, balance: 0 }))
  };
  await uploadLocalStateToV2(cloudUid, empty, () => {});
  const uploadedVault = __mock.docs.get(`shops/${cloudUid}/vaults/v_bank_main`);
  check('a device without the movements writes a balance of zero', uploadedVault?.balance === 0);
  const uploadedStamp = Number(uploadedVault?.clientUpdatedAt);
  check(
    'but its record keeps its own age instead of a fresh "now"',
    uploadedStamp === new Date(oldCreatedAt).getTime(),
    `${uploadedStamp} vs ${new Date(oldCreatedAt).getTime()}`
  );
  check('so it cannot outrank a real vault touched since', uploadedStamp < Date.now() - 30 * 60 * 1000);
  const derivedAfter = derivedVaultBalance(deviceA, deviceA.vaults.find((v) => v.id === 'v_bank_main'));
  check('the device that has the movements still derives 80', derivedAfter === 8000, String(derivedAfter));

  // A vault the owner created with an opening amount keeps it.
  const withCustom = {
    ...createInitialState(),
    vaults: [...createInitialState().vaults, { id: 'v_safe', name: 'خزنة زيادة', type: 'cash', balance: 50000, createdAt: new Date().toISOString() }]
  };
  check('a custom vault keeps its opening amount', derivedVaultBalance(withCustom, withCustom.vaults.find((v) => v.id === 'v_safe')) === 50000);
  check('the movements on it still add up', vaultMovementsDelta(withCustom, 'v_safe') === 0);
}

// ---------------------------------------------------------------- scenario 29
section('29. one refused record cannot stall the queue');
resetWorld();
{
  const { flushSyncQueue, getFailedSyncItems, clearFailedSyncItems, enqueueMutations } = await import('../src/utils/syncEngineV2.js');

  const item = (id, col = 'transactions') => ({
    op: 'upsert',
    col,
    id,
    queueKey: `${col}/${id}`,
    clientUpdatedAt: Date.now(),
    payload: { id, type: 'income', title: `حركة ${id}`, amount: 1000, deleted: false, moneyUnit: 'piastres', baseUpdatedAt: 0 }
  });

  clearFailedSyncItems();
  refuseWriteFor('');
  // five items, the second one refused by the server
  const queue = [item('tx_1'), item('tx_bad'), item('tx_3'), item('tx_4'), item('tx_5')];
  enqueueMutations(UID, queue);
  refuseWriteFor('tx_bad');
  const result = await flushSyncQueue(UID, () => {});
  refuseWriteFor('');

  check('the four valid records are uploaded', ['tx_1', 'tx_3', 'tx_4', 'tx_5'].every((id) => __mock.docs.get(`shops/${UID}/transactions/${id}`)), String(result.flushed));
  check('the refused record is not in the cloud', !__mock.docs.get(`shops/${UID}/transactions/tx_bad`));
  check('the refused record is set aside with its reason', getFailedSyncItems().some((e) => e.id === 'tx_bad' && e.col === 'transactions' && e.reason.includes('invalid-argument')), JSON.stringify(getFailedSyncItems().map((e) => e.reason)));
  check('the queue is empty, so nothing is stuck behind it', result.remaining === 0, String(result.remaining));

  // The meta document must never carry an undefined value: that is what Firestore refused.
  resetWorld();
  const { getOrCreateDeviceCode } = await import('../src/utils/licensing.js');
  getOrCreateDeviceCode();
  enqueueMutations(UID, [
    { op: 'meta', col: null, id: null, clientUpdatedAt: Date.now(), payload: { shopName: 'البحر', settings: { shopName: 'البحر', theme: 'dark-gold' } } }
  ]);
  await flushSyncQueue(UID, () => {});
  const metaDoc = __mock.docs.get(`shops/${UID}`);
  const hasUndefined = Object.values(metaDoc || {}).some((v) => v === undefined);
  check('the shop meta document is written', Boolean(metaDoc));
  check('and carries no undefined value', hasUndefined === false, JSON.stringify(metaDoc));
  check('the licence block carries a real duration instead of undefined', metaDoc?.license === null || typeof metaDoc?.license?.durationId === 'string', JSON.stringify(metaDoc?.license));
}

// ---------------------------------------------------------------- scenario 30
section('30. the back button never leaves the app');
resetWorld();
{
  const { nextBackAction } = await import('../src/utils/backNavigation.js');

  check('at the root with nothing open, back does nothing', nextBackAction({ tabStack: ['home'] }).type === 'none');
  check('an empty stack is still the root', nextBackAction({ tabStack: [] }).type === 'none');
  const back = nextBackAction({ tabStack: ['home', 'debts', 'reports'] });
  check('back walks to the tab he came from', back.type === 'tab' && back.to === 'debts', JSON.stringify(back));
  check('a second back goes one more step, not home', nextBackAction({ tabStack: ['home', 'debts'] }).to === 'home');
  check('an open dialog is closed first', nextBackAction({ tabStack: ['home', 'reports'], hasModal: true }).type === 'modal');
  check('an open inline panel is closed first', nextBackAction({ tabStack: ['home', 'reports'], hasModal: true, hasSheet: true }).type === 'sheet');
  check('a dialog beats a tab move', nextBackAction({ tabStack: ['home', 'reports'], hasModal: true }).type !== 'tab');
}

// ---------------------------------------------------------------- scenario 31
section('31. the owner can correct his own books');
resetWorld();
{
  const {
    createInitialState, addTransaction, deleteTransaction, updateTransaction,
    planTransactionDeletion, computeProfit, derivedVaultBalance, planVaultRecalculation,
    createRepair, deliverRepair, cancelRepair
  } = await import('../src/data/accountingEngine.js');

  // An income movement on a vault that is empty: deleting it must not be refused.
  let state = {
    ...createInitialState(),
    vaults: createInitialState().vaults.map((v) => ({ ...v, balance: 0 }))
  };
  state = addTransaction(state, { type: 'income', title: 'دخل', amount: 200, paymentMethod: 'cash', vaultId: 'v_cash_main' });
  const income = state.transactions[0];
  // simulate the drift: the vault was left at zero
  state = { ...state, vaults: state.vaults.map((v) => ({ ...v, balance: 0 })) };

  const plan = planTransactionDeletion(state, income.id);
  check('the plan shows no vault change, because the vault never held it', plan.rows.length === 0, JSON.stringify(plan.rows));

  state = deleteTransaction(state, income.id);
  check('the delete is allowed even with an empty vault', state.transactions.length === 0);
  const cash = state.vaults.find((v) => v.id === 'v_cash_main');
  check('the vault ends at what its movements say: zero', cash.balance === 0, String(cash.balance));
  check('and the balance still matches the movements', derivedVaultBalance(state, cash) === cash.balance, `${derivedVaultBalance(state, cash)} vs ${cash.balance}`);
  check('the balance review has nothing to correct afterwards', planVaultRecalculation(state).every((row) => !row.differs));

  // Editing an amount moves both the vault and the profit.
  resetWorld();
  let edited = { ...createInitialState() };
  edited = addTransaction(edited, { type: 'income', title: 'دخل', amount: 100, paymentMethod: 'cash', vaultId: 'v_cash_main' });
  const tx = edited.transactions[0];
  check('before the edit the vault holds 100', edited.vaults.find((v) => v.id === 'v_cash_main').balance === 10000);
  edited = updateTransaction(edited, tx.id, { amount: 250 });
  check('the vault follows the new amount', edited.vaults.find((v) => v.id === 'v_cash_main').balance === 25000, String(edited.vaults.find((v) => v.id === 'v_cash_main').balance));
  check('and the profit follows too', computeProfit(edited).revenue === 25000, String(computeProfit(edited).revenue));

  // A delivered ticket cancelled from an empty vault: money back once, ticket closed for good.
  resetWorld();
  let repairs = {
    ...createInitialState(),
    products: [{ id: 'pr1', name: 'شاشة', qty: 5, buyPrice: 3000, sellPrice: 6000, createdAt: new Date().toISOString() }]
  };
  repairs = createRepair(repairs, { customerPhone: '01000000000', device: 'Samsung', quotedPrice: 200, parts: [{ productId: 'pr1', qty: 1 }] });
  const ticket = repairs.repairs[0];
  repairs = deliverRepair(repairs, ticket.id, { vaultId: 'v_cash_main' });
  const settlementId = repairs.repairs[0].settlementTxId;
  check('the delivered ticket posted 200', repairs.vaults.find((v) => v.id === 'v_cash_main').balance === 20000);
  // drift again: the vault reads zero
  repairs = { ...repairs, vaults: repairs.vaults.map((v) => ({ ...v, balance: 0 })) };
  repairs = cancelRepair(repairs, ticket.id);
  check('cancelling a delivered ticket on an empty vault is allowed', repairs.repairs[0].status === 'canceled');
  check('the money is reversed once, back to zero', repairs.vaults.find((v) => v.id === 'v_cash_main').balance === 0, String(repairs.vaults.find((v) => v.id === 'v_cash_main').balance));
  check('the settlement movement is gone', repairs.transactions.every((t) => t.id !== settlementId));
  check('the parts came back to the shelf', repairs.products[0].qty === 5, String(repairs.products[0].qty));
  check('the vault still matches its movements', derivedVaultBalance(repairs, repairs.vaults.find((v) => v.id === 'v_cash_main')) === 0);
  check('the profit no longer counts the repair', computeProfit(repairs).revenue === 0, String(computeProfit(repairs).revenue));
}

// ---------------------------------------------------------------- scenario 32
section('32. one settlement, one reversal, whichever way he does it');
resetWorld();
{
  const {
    createInitialState, createRepair, deliverRepair, cancelRepair, deleteTransaction, planRepairCancellation
  } = await import('../src/data/accountingEngine.js');

  const shopWithTicket = () => {
    let state = createInitialState();
    state = createRepair(state, { customerPhone: '01000000000', device: 'Samsung', quotedPrice: 200 });
    const ticket = state.repairs[0];
    state = deliverRepair(state, ticket.id, { vaultId: 'v_cash_main' });
    return { state, ticketId: ticket.id, settlementId: state.repairs[0].settlementTxId };
  };

  // Order one: delete the movement from the ledger, then cancel the ticket.
  let a = shopWithTicket();
  check('delivery posted 200', a.state.vaults.find((v) => v.id === 'v_cash_main').balance === 20000);
  a.state = deleteTransaction(a.state, a.settlementId);
  check('after the delete the vault is back to zero', a.state.vaults.find((v) => v.id === 'v_cash_main').balance === 0, String(a.state.vaults.find((v) => v.id === 'v_cash_main').balance));
  check('the ticket no longer claims to be settled', a.state.repairs[0].settlementTxId === '' && a.state.repairs[0].reversedTxId === a.settlementId);
  check('and it is ready again, not delivered', a.state.repairs[0].status === 'ready', a.state.repairs[0].status);
  const planAfterDelete = planRepairCancellation(a.state, a.ticketId);
  check('cancelling afterwards has nothing to reverse', planAfterDelete.rows.length === 0 && planAfterDelete.delivered === false);
  a.state = cancelRepair(a.state, a.ticketId);
  check('the cancel does not take the money a second time', a.state.vaults.find((v) => v.id === 'v_cash_main').balance === 0, String(a.state.vaults.find((v) => v.id === 'v_cash_main').balance));
  check('the ticket ends cancelled', a.state.repairs[0].status === 'canceled');

  // Order two: cancel the ticket, then try to delete the movement again.
  let b = shopWithTicket();
  b.state = cancelRepair(b.state, b.ticketId);
  check('cancelling reverses once', b.state.vaults.find((v) => v.id === 'v_cash_main').balance === 0, String(b.state.vaults.find((v) => v.id === 'v_cash_main').balance));
  check('the movement is gone with it', b.state.transactions.every((t) => t.id !== b.settlementId));
  let secondDeleteThrew = false;
  try { b.state = deleteTransaction(b.state, b.settlementId); } catch { secondDeleteThrew = true; }
  check('deleting the same movement afterwards is refused, not silent', secondDeleteThrew === true);
  check('and the vault is untouched', b.state.vaults.find((v) => v.id === 'v_cash_main').balance === 0);

  // Both orders land in exactly the same place.
  check('both orders end with one reversal and an empty cash vault', a.state.vaults.find((v) => v.id === 'v_cash_main').balance === 0 && b.state.vaults.find((v) => v.id === 'v_cash_main').balance === 0);
}

// ---------------------------------------------------------------- scenario 33
section('33. the session is remembered, and the PIN guards a switch');
resetWorld();
{
  const { setSessionUserId, getSessionUserId, clearSessionUserId, markSessionVerified } = await import('../src/utils/users.js');
  clearSessionUserId();
  check('a fresh device has nobody signed in', getSessionUserId() === '');
  setSessionUserId('emp_2');
  check('the signed-in employee is remembered on the device', getSessionUserId() === 'emp_2');
  check('and it survives a launch change, not just the tab', storage.getItem('hesabati_session_user_v1') === 'emp_2');
  markSessionVerified();
  clearSessionUserId();
  check('switching clears the remembered user', getSessionUserId() === '');
}


// ---------------------------------------------------------------- scenario 34
section('34. a stale upload never lands on top of a newer cloud copy');
resetWorld();
{
  const { enqueueMutations, flushSyncQueue, getSyncQueue } = await import('../src/utils/syncEngineV2.js');
  const CLOUD_TS = new Date('2026-12-18T14:48:56.000Z').getTime();
  const STALE_TS = new Date('2026-12-18T02:39:28.000Z').getTime();

  // The other phone queued this ticket at 04:39 and only got online hours later; by then
  // his phone had already cancelled it. The stale copy must not come back.
  const ticketPath = `shops/${UID}/repairs/rep_1`;
  __mock.docs.set(ticketPath, {
    id: 'rep_1',
    status: 'canceled',
    settledAmount: 0,
    settlementTxId: '',
    clientUpdatedAt: CLOUD_TS,
    updatedAt: CLOUD_TS,
    baseUpdatedAt: 0,
    lastEditorDeviceId: 'DEV_SV27',
    moneyUnit: 'piastres',
    deleted: false
  });
  enqueueMutations(UID, [
    {
      op: 'upsert',
      col: 'repairs',
      id: 'rep_1',
      clientUpdatedAt: STALE_TS,
      payload: {
        id: 'rep_1',
        status: 'delivered',
        settledAmount: 20000,
        settlementTxId: 'tx_old',
        updatedAt: STALE_TS,
        baseUpdatedAt: 0,
        lastEditorDeviceId: 'DEV_H692',
        moneyUnit: 'piastres',
        deleted: false
      }
    }
  ]);

  const adopted = [];
  const staleResult = await flushSyncQueue(UID, () => {}, {
    onRemoteNewerWins: (col, id, record) => adopted.push({ col, id, record })
  });

  const survivingTicket = __mock.docs.get(ticketPath);
  check('the newer cloud copy survives the stale upload', survivingTicket?.status === 'canceled', String(survivingTicket?.status));
  check('the stale copy was never written', __mock.writesTo(ticketPath) === 0, String(__mock.writesTo(ticketPath)));
  check('and the money it claimed is not back in the cloud', survivingTicket?.settledAmount === 0, String(survivingTicket?.settledAmount));
  check('the device adopts the cloud version instead', adopted.length === 1 && adopted[0].record.status === 'canceled', JSON.stringify(adopted.map((a) => a.record?.status)));
  check('it is adopted against the right record', adopted[0]?.col === 'repairs' && adopted[0]?.id === 'rep_1');
  check('nothing is logged as a conflict, because nothing was in contest', getConflicts().length === 0, JSON.stringify(getConflicts()));
  check('the stale item is off the queue', getSyncQueue(UID).length === 0, String(getSyncQueue(UID).length));
  check('and the flush says what it adopted', staleResult.adopted === 1, String(staleResult.adopted));

  // The other direction: a genuinely newer local record still overwrites.
  resetWorld();
  const vaultPath = `shops/${UID}/vaults/v_cash_main`;
  __mock.docs.set(vaultPath, {
    id: 'v_cash_main',
    balance: 20000,
    clientUpdatedAt: STALE_TS,
    updatedAt: STALE_TS,
    baseUpdatedAt: 0,
    lastEditorDeviceId: 'DEV_H692',
    moneyUnit: 'piastres',
    deleted: false
  });
  const NEW_TS = Date.now();
  enqueueMutations(UID, [
    {
      op: 'upsert',
      col: 'vaults',
      id: 'v_cash_main',
      clientUpdatedAt: NEW_TS,
      payload: {
        id: 'v_cash_main',
        balance: 0,
        updatedAt: NEW_TS,
        baseUpdatedAt: STALE_TS,
        lastEditorDeviceId: 'DEV_SV27',
        moneyUnit: 'piastres',
        deleted: false
      }
    }
  ]);
  const adoptedNewer = [];
  const newerResult = await flushSyncQueue(UID, () => {}, {
    onRemoteNewerWins: (col, id, record) => adoptedNewer.push({ col, id, record })
  });
  const overwrittenVault = __mock.docs.get(vaultPath);
  check('a genuinely newer local record does overwrite', overwrittenVault?.balance === 0, String(overwrittenVault?.balance));
  check('it was written exactly once', __mock.writesTo(vaultPath) === 1, String(__mock.writesTo(vaultPath)));
  check('nothing was adopted in that direction', adoptedNewer.length === 0 && newerResult.adopted === 0);
  check('and that record left the queue too', getSyncQueue(UID).length === 0);

  // A record that exists only on this device still uploads normally.
  resetWorld();
  enqueueMutations(UID, [
    {
      op: 'upsert',
      col: 'transactions',
      id: 'tx_only_local',
      clientUpdatedAt: Date.now(),
      payload: { id: 'tx_only_local', type: 'income', amount: 8000, deleted: false, baseUpdatedAt: 0, moneyUnit: 'piastres' }
    }
  ]);
  await flushSyncQueue(UID, () => {});
  check('a record the cloud has never seen still uploads', __mock.docs.get(`shops/${UID}/transactions/tx_only_local`)?.amount === 8000);
}


// ---------------------------------------------------------------- scenario 35
section('35. a conflict the engine settles itself never reaches the home screen');
resetWorld();
{
  const {
    enqueueMutations, flushSyncQueue, getSyncQueue, conflictNeedsAttention, conflictsNeedingAttention
  } = await import('../src/utils/syncEngineV2.js');
  const OLD_TS = new Date('2026-12-18T02:39:28.000Z').getTime();
  const BASE = new Date('2026-12-18T02:30:00.000Z').getTime();

  // The engine settles it: two copies, different editors, unrelated bases, one clearly newer.
  const settledPath = `shops/${UID}/vaults/v_cash_main`;
  __mock.docs.set(settledPath, {
    id: 'v_cash_main',
    balance: 20000,
    clientUpdatedAt: OLD_TS,
    updatedAt: OLD_TS,
    baseUpdatedAt: 0,
    lastEditorDeviceId: 'DEV_H692',
    moneyUnit: 'piastres',
    deleted: false
  });
  const NEW_TS = Date.now();
  enqueueMutations(UID, [
    {
      op: 'upsert',
      col: 'vaults',
      id: 'v_cash_main',
      clientUpdatedAt: NEW_TS,
      payload: {
        id: 'v_cash_main',
        balance: 0,
        updatedAt: NEW_TS,
        baseUpdatedAt: 0,
        lastEditorDeviceId: 'DEV_SV27',
        moneyUnit: 'piastres',
        deleted: false
      }
    }
  ]);
  await flushSyncQueue(UID, () => {});
  const settledLog = getConflicts();
  check('the newer copy still wins and is written', __mock.docs.get(settledPath)?.balance === 0);
  check('the quiet log keeps one line for diagnostics', settledLog.length === 1, String(settledLog.length));
  check('but none of it counts as needing him', conflictsNeedingAttention(settledLog).length === 0, JSON.stringify(settledLog.map((c) => c.id)));
  check('so the home badge has nothing to show', conflictNeedsAttention(settledLog[0]) === false);

  // The engine cannot settle it: both devices edited the SAME cloud copy.
  resetWorld();
  const splitPath = `shops/${UID}/repairs/rep_2`;
  __mock.docs.set(splitPath, {
    id: 'rep_2',
    status: 'ready',
    quotedPrice: 20000,
    clientUpdatedAt: OLD_TS,
    updatedAt: OLD_TS,
    baseUpdatedAt: BASE,
    lastEditorDeviceId: 'DEV_H692',
    moneyUnit: 'piastres',
    deleted: false
  });
  const LOCAL_TS = Date.now();
  enqueueMutations(UID, [
    {
      op: 'upsert',
      col: 'repairs',
      id: 'rep_2',
      clientUpdatedAt: LOCAL_TS,
      payload: {
        id: 'rep_2',
        status: 'delivered',
        quotedPrice: 25000,
        updatedAt: LOCAL_TS,
        baseUpdatedAt: BASE,
        lastEditorDeviceId: 'DEV_SV27',
        moneyUnit: 'piastres',
        deleted: false
      }
    }
  ]);
  await flushSyncQueue(UID, () => {});
  const splitLog = getConflicts();
  check('a genuine divergence is still recorded', splitLog.length === 1, String(splitLog.length));
  check('and it is the one case that reaches him', conflictsNeedingAttention(splitLog).length === 1, JSON.stringify(splitLog.map((c) => c.id)));
  check('with both versions kept so he can pick', Boolean(splitLog[0]?.winner && splitLog[0]?.loser));

  // A stale upload is adopted silently: no line at all.
  resetWorld();
  const adoptPath = `shops/${UID}/transactions/tx_9`;
  __mock.docs.set(adoptPath, {
    id: 'tx_9',
    amount: 8000,
    clientUpdatedAt: LOCAL_TS,
    updatedAt: LOCAL_TS,
    baseUpdatedAt: BASE,
    lastEditorDeviceId: 'DEV_SV27',
    moneyUnit: 'piastres',
    deleted: false
  });
  enqueueMutations(UID, [
    {
      op: 'upsert',
      col: 'transactions',
      id: 'tx_9',
      clientUpdatedAt: OLD_TS,
      payload: {
        id: 'tx_9',
        amount: 10000,
        updatedAt: OLD_TS,
        baseUpdatedAt: BASE,
        lastEditorDeviceId: 'DEV_H692',
        moneyUnit: 'piastres',
        deleted: false
      }
    }
  ]);
  await flushSyncQueue(UID, () => {});
  check('an adopted stale upload writes nothing to the log at all', getConflicts().length === 0, String(getConflicts().length));
  check('and leaves the queue empty', getSyncQueue(UID).length === 0);
}


// ---------------------------------------------------------------- scenario 36
section('36. what he types is pounds, and the books hold piastres');
resetWorld();
{
  const {
    createInitialState, moneyFromInput, formatMoney, addTransaction, updateTransaction,
    createRepair, setPartyBalance, partyMovementsDelta, migrateStateToPiastres
  } = await import('../src/data/accountingEngine.js');

  check('typing 100 is 10,000 piastres', moneyFromInput('100') === 10000, String(moneyFromInput('100')));
  check('typing 12.75 is 1,275 piastres', moneyFromInput('12.75') === 1275, String(moneyFromInput('12.75')));
  check('typing 1,000 with a comma still works', moneyFromInput('1,000') === 100000, String(moneyFromInput('1,000')));
  check('an empty box is zero, not a NaN', moneyFromInput('') === 0);
  check('and it reads back as the number he typed', formatMoney(10000, '') === '100' && formatMoney(1275, '') === '12.75', `${formatMoney(10000, '')} / ${formatMoney(1275, '')}`);

  let state = createInitialState();
  const opening = moneyFromInput('100');
  state = { ...state, parties: [{ id: 'party_1', role: 'customer', name: 'عميل', openingBalance: opening, balance: opening, createdAt: new Date().toISOString() }] };
  const party = state.parties[0];
  check('a customer created with 100 holds 10,000 piastres', party.balance === 10000, String(party.balance));
  check('and shows as 100', formatMoney(party.balance, '') === '100');

  let withTx = addTransaction(state, { type: 'income', title: 'دخل', amount: '100', paymentMethod: 'cash', vaultId: 'v_cash_main' });
  check('a movement of 100 stores 10,000 piastres', withTx.transactions[0].amount === 10000, String(withTx.transactions[0].amount));
  check('and the vault moves by 100 pounds', withTx.vaults.find((v) => v.id === 'v_cash_main').balance === 10000);

  const txId = withTx.transactions[0].id;
  const edited = updateTransaction(withTx, txId, { amount: '12.75' });
  check('editing the amount to 12.75 stores 1,275', edited.transactions[0].amount === 1275, String(edited.transactions[0].amount));
  const untouched = updateTransaction(edited, txId, { notes: 'ملاحظة' });
  check('editing something else leaves the amount alone', untouched.transactions[0].amount === 1275, String(untouched.transactions[0].amount));
  check('and the vault follows to 12.75, not 1,275 pounds', untouched.vaults.find((v) => v.id === 'v_cash_main').balance === 1275, String(untouched.vaults.find((v) => v.id === 'v_cash_main').balance));

  let desk = createRepair(createInitialState(), { customerName: 'عميل', customerPhone: '01000000000', device: 'Samsung', quotedPrice: '100', deposit: '12.75' });
  check('a repair quoted 100 stores 10,000', desk.repairs[0].quotedPrice === 10000, String(desk.repairs[0].quotedPrice));
  check('and a deposit of 12.75 stores 1,275', desk.repairs[0].deposit === 1275, String(desk.repairs[0].deposit));

  const deposit = addTransaction(createInitialState(), { type: 'vault_deposit', title: 'إيداع', amount: '100', vaultId: 'v_cash_main' });
  check('a vault deposit of 100 adds 10,000 piastres', deposit.vaults.find((v) => v.id === 'v_cash_main').balance === 10000);
  const paying = addTransaction(
    { ...createInitialState(), parties: [{ id: 'party_1', role: 'customer', name: 'عميل', balance: 10000, openingBalance: 10000, createdAt: new Date().toISOString() }] },
    { type: 'debt_collect', title: 'قبض', amount: '100', partyId: 'party_1', vaultId: 'v_cash_main' }
  );
  check('collecting 100 stores 10,000 on the movement', paying.transactions[0].amount === 10000, String(paying.transactions[0].amount));
  check('and clears the customer to zero', paying.parties[0].balance === 0, String(paying.parties[0].balance));

  const corrected = setPartyBalance(paying, 'party_1', '250.5');
  check('a corrected balance of 250.50 is 25,050 piastres', corrected.parties[0].balance === 25050, String(corrected.parties[0].balance));
  check('and the card stays consistent with its own movements', corrected.parties[0].openingBalance === 25050 - partyMovementsDelta(corrected, 'party_1'), `${corrected.parties[0].openingBalance} vs ${25050 - partyMovementsDelta(corrected, 'party_1')}`);
  check('the movements themselves are untouched by the correction', corrected.transactions[0].amount === 10000);

  // Save, reload, save again: the stored shop is already in piastres and must not move.
  const saved = { ...corrected, moneyUnit: 'piastres' };
  const reloaded = migrateStateToPiastres(saved);
  const savedAgain = migrateStateToPiastres(reloaded.state);
  check('a shop already in piastres is not converted again', reloaded.migrated === false && savedAgain.migrated === false);
  check('so a reload cannot multiply the numbers again', reloaded.state.parties[0].balance === 25050 && savedAgain.state.parties[0].balance === 25050, `${reloaded.state.parties[0].balance} / ${savedAgain.state.parties[0].balance}`);
  check('and the movement amount survives the round trip', savedAgain.state.transactions[0].amount === 10000, String(savedAgain.state.transactions[0].amount));
}

// ---------------------------------------------------------------- scenario 37
section('37. a customer he made by mistake can be removed, and the books stay whole');
resetWorld();
{
  const {
    createInitialState, addTransaction, planPartyRemoval, removeParty, computeProfit, derivedVaultBalance
  } = await import('../src/data/accountingEngine.js');

  const base = () => ({
    ...createInitialState(),
    parties: [
      { id: 'p_empty', role: 'customer', name: 'عميل بالغلط', balance: 10000, openingBalance: 10000, createdAt: new Date().toISOString() },
      { id: 'p_used', role: 'customer', name: 'عميل عليه حركات', balance: 0, openingBalance: 0, createdAt: new Date().toISOString() }
    ]
  });

  let state = base();
  const emptyPlan = planPartyRemoval(state, 'p_empty');
  check('a party with no movements offers a plain delete', emptyPlan.hasMovements === false && emptyPlan.options.join() === 'delete');
  check('and the confirm knows its balance', emptyPlan.balance === 10000, String(emptyPlan.balance));
  state = removeParty(state, 'p_empty');
  check('the empty party is gone', state.parties.every((p) => p.id !== 'p_empty'));
  check('and no money moved', state.transactions.length === 0);

  let used = addTransaction(base(), {
    type: 'accessory', title: 'بيع آجل', amount: '100', paymentMethod: 'credit', partyId: 'p_used'
  });
  const beforeProfit = computeProfit(used);
  const beforeVault = derivedVaultBalance(used, used.vaults.find((v) => v.id === 'v_cash_main'));
  const usedPlan = planPartyRemoval(used, 'p_used');
  check('a party with movements is a different question', usedPlan.hasMovements === true && usedPlan.movementsCount === 1);
  check('and the default answer is archive', removeParty(used, 'p_used').parties.find((p) => p.id === 'p_used').archived === true);
  const archived = removeParty(used, 'p_used', { mode: 'archive' });
  check('the movement survives archiving', archived.transactions.length === 1 && archived.transactions[0].partyId === 'p_used');
  check('the balance on the card survives too', archived.parties.find((p) => p.id === 'p_used').balance === used.parties.find((p) => p.id === 'p_used').balance);
  check('profit is unchanged by archiving', computeProfit(archived).revenue === beforeProfit.revenue && computeProfit(archived).net === beforeProfit.net);
  check('and the vault is unchanged', derivedVaultBalance(archived, archived.vaults.find((v) => v.id === 'v_cash_main')) === beforeVault);

  const unassigned = removeParty(used, 'p_used', { mode: 'unassign' });
  check('the card is gone', unassigned.parties.every((p) => p.id !== 'p_used'));
  check('the movement is still in the ledger', unassigned.transactions.length === 1);
  check('with its amount untouched', unassigned.transactions[0].amount === 10000, String(unassigned.transactions[0].amount));
  check('and no party attached', unassigned.transactions[0].partyId === '');
  check('profit is unchanged by unassigning', computeProfit(unassigned).revenue === beforeProfit.revenue && computeProfit(unassigned).net === beforeProfit.net);
  check('and the vault is unchanged', derivedVaultBalance(unassigned, unassigned.vaults.find((v) => v.id === 'v_cash_main')) === beforeVault);

  let refused = false;
  try { removeParty(used, 'p_used', { mode: 'delete' }); } catch { refused = true; }
  check('deleting a party that has movements is refused outright', refused === true);
}

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILING`}`);
process.exitCode = failures === 0 ? 0 : 1;
