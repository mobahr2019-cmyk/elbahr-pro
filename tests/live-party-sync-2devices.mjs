// Two-device check against the real Firestore project: the customer is created by
// one device, then a second device (different device code, state loaded from the
// cloud) records the credit sale. This is the shape the verifier's test took, and
// it exercises the pre-write conflict guard that can drop a queued edit.
//
//   node --import ./tests/register-ext.mjs tests/live-party-sync-2devices.mjs

class LocalStorageMock {
  constructor() {
    this.map = new Map();
  }
  getItem(k) {
    return this.map.has(k) ? this.map.get(k) : null;
  }
  setItem(k, v) {
    this.map.set(k, String(v));
  }
  removeItem(k) {
    this.map.delete(k);
  }
  clear() {
    this.map.clear();
  }
}

globalThis.localStorage = new LocalStorageMock();
if (typeof globalThis.navigator === 'undefined') globalThis.navigator = { onLine: true };

const { registerCloudAccount, logoutCloudAccount, DEFAULT_FIREBASE_CONFIG } = await import('../src/utils/firebaseSync.js');
const { initializeApp, getApps } = await import('firebase/app');
const { getFirestore, getDoc, doc, collection, getDocs, deleteDoc } = await import('firebase/firestore');
const { createInitialState, addTransaction } = await import('../src/data/accountingEngine.js');
const {
  extractRecordMutations,
  enqueueMutations,
  flushSyncQueue,
  getSyncQueue,
  getConflicts,
  fetchRemoteShopForLogin
} = await import('../src/utils/syncEngineV2.js');
const { getOrCreateDeviceCode } = await import('../src/utils/licensing.js');

const stamp = Date.now();
const username = `instincttest2d${stamp}`;
const password = `Tt${stamp}!Aa9`;
const log = (...a) => console.log(...a);

async function main() {
  const account = await registerCloudAccount({ username, password });
  const uid = account.uid;
  const app = getApps().find((a) => a.name === 'hesabati-cloud') || initializeApp(DEFAULT_FIREBASE_CONFIG, 'hesabati-cloud');
  const db = getFirestore(app);
  log('test account uid:', uid);

  let state = createInitialState();
  state.account = { username, uid, cloud: true };
  const commit = async (nextRaw, label) => {
    const { stampedNext, mutations } = extractRecordMutations(state, nextRaw);
    state = stampedNext;
    enqueueMutations(uid, mutations);
    const result = await flushSyncQueue(uid, () => {});
    log(`  [${label}] device=${getOrCreateDeviceCode()} mutations=${mutations.length} flushed=${result.flushed} remaining=${getSyncQueue(uid).length} conflicts=${result.conflicts?.length || 0} err=${result.error?.message || 'none'}`);
    return result;
  };

  log('\nDEVICE A: create the customer');
  await commit(
    {
      ...state,
      parties: [
        { id: 'party_credit', name: 'عميل آجل', type: 'customer', role: 'customer', phone: '01000000000', balance: 0, createdAt: new Date().toISOString() }
      ]
    },
    'party@A'
  );
  let snap = await getDoc(doc(db, 'shops', uid, 'parties', 'party_credit'));
  log('  cloud party:', snap.exists() ? JSON.stringify({ balance: snap.data().balance, editor: snap.data().lastEditorDeviceId }) : 'MISSING');

  log('\nDEVICE B: new device code, state loaded from the cloud');
  localStorage.clear();
  getOrCreateDeviceCode();
  const remote = await fetchRemoteShopForLogin(uid);
  state = { ...remote.remoteState, account: { username, uid, cloud: true } };
  log('  device B code:', getOrCreateDeviceCode());
  log('  party loaded on B:', JSON.stringify(state.parties.map((p) => ({ id: p.id, balance: p.balance, updatedAt: p.updatedAt }))));

  log('\nDEVICE B: 200 credit sale');
  await commit(
    addTransaction(state, {
      type: 'income',
      amount: 200,
      paymentMethod: 'credit',
      partyId: 'party_credit',
      dateKey: '2026-12-16',
      title: 'شحن آجل'
    }),
    'sale@B'
  );
  log('  local party on B:', state.parties.find((p) => p.id === 'party_credit')?.balance);
  snap = await getDoc(doc(db, 'shops', uid, 'parties', 'party_credit'));
  const cloud = snap.exists() ? snap.data() : null;
  log('  cloud party after sale:', cloud ? JSON.stringify({ balance: cloud.balance, editor: cloud.lastEditorDeviceId, hasUpdatedAt: Boolean(cloud.updatedAt) }) : 'MISSING');
  log('  conflicts on B:', getConflicts().length, getConflicts().map((c) => `${c.col}/${c.recordId} ${c.winnerSide}`).join(', '));

  log('\ncleanup');
  for (const col of ['parties', 'transactions', 'conflicts', 'vaults', 'products', 'employees', 'batches', 'damages']) {
    const all = await getDocs(collection(db, 'shops', uid, col));
    for (const d of all.docs) await deleteDoc(d.ref);
  }
  if ((await getDoc(doc(db, 'shops', uid))).exists()) await deleteDoc(doc(db, 'shops', uid));
  await logoutCloudAccount();
  log('done');
}

main().catch((e) => {
  console.error('FAILED:', e?.message || e);
  process.exitCode = 1;
});
