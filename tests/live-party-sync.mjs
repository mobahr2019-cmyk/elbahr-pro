// Live check of the party-balance sync path against the real Firestore project,
// using a throwaway test account that owns its own shops/{uid} namespace.
// Everything this script writes is deleted again at the end.
//
//   node tests/live-party-sync.mjs
//
// It exists because the in-memory harness says the balance does reach the cloud,
// while the verifier saw balance 0 with no updatedAt in the real database. This
// runs the same engine functions against the real SDK, real rules and real
// Firestore, so the difference shows up.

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
const { getFirebaseInstances } = await import('../src/utils/firebaseSync.js');
const { initializeApp, getApps } = await import('firebase/app');
const { getFirestore, getDoc, doc, collection, getDocs, deleteDoc } = await import('firebase/firestore');
const { createInitialState, addTransaction } = await import('../src/data/accountingEngine.js');
const {
  extractRecordMutations,
  enqueueMutations,
  flushSyncQueue,
  getSyncQueue,
  getConflicts
} = await import('../src/utils/syncEngineV2.js');
const { getOrCreateDeviceCode } = await import('../src/utils/licensing.js');

const stamp = Date.now();
const username = `instincttest${stamp}`;
const password = `Tt${stamp}!Aa9`;

const log = (...args) => console.log(...args);

async function main() {
  const account = await registerCloudAccount({ username, password });
  log('test account uid:', account.uid);
  log('device code:', getOrCreateDeviceCode());

  const app = getApps().find((a) => a.name === 'hesabati-cloud') || initializeApp(DEFAULT_FIREBASE_CONFIG, 'hesabati-cloud');
  const db = getFirestore(app);
  const uid = account.uid;

  let state = createInitialState();
  state.account = { username, uid, cloud: true };

  const commit = async (nextRaw, label) => {
    const { stampedNext, mutations } = extractRecordMutations(state, nextRaw);
    state = stampedNext;
    enqueueMutations(uid, mutations);
    const result = await flushSyncQueue(uid, () => {});
    log(`  [${label}] mutations=${mutations.length} flushed=${result.flushed} remaining=${getSyncQueue(uid).length} error=${result.error?.message || 'none'}`);
    if (result.conflicts?.length) log(`  [${label}] conflicts logged: ${result.conflicts.length}`);
    return result;
  };

  log('\n1) create a customer with balance 0');
  await commit(
    {
      ...state,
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
    },
    'party'
  );
  let snap = await getDoc(doc(db, 'shops', uid, 'parties', 'party_credit'));
  log('   cloud party after create:', snap.exists() ? JSON.stringify(snap.data()) : 'MISSING');

  log('\n2) 200 credit sale for that customer');
  await commit(
    addTransaction(state, {
      type: 'income',
      amount: 200,
      paymentMethod: 'credit',
      partyId: 'party_credit',
      dateKey: '2026-12-16',
      title: 'شحن آجل'
    }),
    'sale'
  );
  log('   local party balance:', state.parties.find((p) => p.id === 'party_credit')?.balance);

  snap = await getDoc(doc(db, 'shops', uid, 'parties', 'party_credit'));
  const cloud = snap.exists() ? snap.data() : null;
  log('   cloud party after sale:', cloud ? JSON.stringify({ balance: cloud.balance, clientUpdatedAt: cloud.clientUpdatedAt, lastEditorDeviceId: cloud.lastEditorDeviceId, hasUpdatedAt: Boolean(cloud.updatedAt) }) : 'MISSING');

  const txSnap = await getDocs(collection(db, 'shops', uid, 'transactions'));
  log('   cloud transactions:', txSnap.size);

  log('\n3) conflicts on this device:', getConflicts().length);

  log('\n4) cleanup');
  for (const col of ['parties', 'transactions', 'conflicts', 'vaults', 'products', 'employees', 'batches', 'damages']) {
    const all = await getDocs(collection(db, 'shops', uid, col));
    for (const d of all.docs) await deleteDoc(d.ref);
    if (all.size) log(`   deleted ${all.size} docs from ${col}`);
  }
  const meta = await getDoc(doc(db, 'shops', uid));
  if (meta.exists()) {
    await deleteDoc(doc(db, 'shops', uid));
    log('   deleted shops meta doc');
  }
  await logoutCloudAccount();
  log('done');
}

main().catch((err) => {
  console.error('FAILED:', err?.message || err);
  process.exitCode = 1;
});
