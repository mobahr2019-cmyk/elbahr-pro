// In-memory stand-in for the firebase/firestore module.
//
// It reproduces the two behaviours the sync engine depends on:
//   1. serverTimestamp() resolves to a Timestamp-like object on write.
//   2. A write notifies live listeners BEFORE the write promise settles, the way
//      Firestore's local cache delivers an optimistic snapshot ahead of the server
//      acknowledgement. That ordering is what makes a still-queued local write look
//      like a concurrent edit, so the tests need it to be faithful.
//
// Tests drive failures with __mock.setFailWrites(true) to simulate a dead connection.

const docs = new Map(); // path -> plain object
const writeLog = []; // path per setDoc/commit write, in order
const listeners = []; // {kind: 'doc'|'collection', path, cb}
let failWrites = false;
let failReads = false;

function joinPath(args) {
  return args
    .filter((a) => typeof a === 'string')
    .join('/');
}

function resolveValue(value) {
  if (value && typeof value === 'object' && value.__serverTimestamp) {
    const ms = Date.now();
    return {
      seconds: Math.floor(ms / 1000),
      nanoseconds: (ms % 1000) * 1e6,
      toMillis: () => ms
    };
  }
  if (Array.isArray(value)) return value.map(resolveValue);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value)) out[key] = resolveValue(value[key]);
    return out;
  }
  return value;
}

function docSnapOf(path, data) {
  // Firestore hands document fields back sorted by key, not in insertion order.
  // The sync engine compares payloads with JSON.stringify, so the tests have to
  // keep that behaviour or they would never see the ordering difference at all.
  const sorted = (value) => {
    if (Array.isArray(value)) return value.map(sorted);
    if (value && typeof value === 'object') {
      const out = {};
      for (const key of Object.keys(value).sort()) out[key] = sorted(value[key]);
      return out;
    }
    return value;
  };
  return {
    id: path.split('/').pop(),
    exists: () => data !== undefined,
    data: () => (data === undefined ? undefined : sorted(resolveValue(data)))
  };
}

function collectionSnapOf(colPath) {
  const prefix = `${colPath}/`;
  const entries = [];
  for (const [path, data] of docs.entries()) {
    if (path.startsWith(prefix) && !path.slice(prefix.length).includes('/')) {
      entries.push(docSnapOf(path, data));
    }
  }
  return {
    size: entries.length,
    docs: entries,
    forEach: (cb) => entries.forEach(cb)
  };
}

function emitForWrite(path) {
  for (const listener of [...listeners]) {
    if (listener.kind === 'doc' && listener.path === path) {
      listener.cb(docSnapOf(path, docs.get(path)));
    }
    if (listener.kind === 'collection') {
      const parent = path.split('/').slice(0, -1).join('/');
      if (parent === listener.path) listener.cb(collectionSnapOf(listener.path));
    }
  }
}

export function doc(...args) {
  if (args.length === 1 && args[0] && args[0].path) return args[0];
  return { kind: 'doc', path: joinPath(args) };
}

export function collection(...args) {
  return { kind: 'collection', path: joinPath(args) };
}

export function query(ref) {
  return ref;
}

export function limit(n) {
  return { limit: n };
}

export function serverTimestamp() {
  return { __serverTimestamp: true };
}

export function getFirestore() {
  return { __mockDb: true };
}

export function getDoc(ref) {
  if (failReads) return Promise.reject(Object.assign(new Error('offline'), { code: 'unavailable' }));
  return Promise.resolve(docSnapOf(ref.path, docs.get(ref.path)));
}

export function getDocs(ref) {
  if (failReads) return Promise.reject(Object.assign(new Error('offline'), { code: 'unavailable' }));
  return Promise.resolve(collectionSnapOf(ref.path));
}

export function setDoc(ref, data, options = {}) {
  if (refusePathIncludes && ref.path.includes(refusePathIncludes)) {
    return Promise.reject(Object.assign(new Error('Unsupported field value: undefined'), { code: 'invalid-argument' }));
  }
  if (failWrites) {
    return Promise.reject(Object.assign(new Error('network unavailable'), { code: 'unavailable' }));
  }
  const previous = options.merge ? docs.get(ref.path) || {} : {};
  const body = { ...previous, ...resolveValue(data) };
  docs.set(ref.path, body);
  writeLog.push(ref.path);
  emitForWrite(ref.path);
  return Promise.resolve();
}

export function deleteDoc(ref) {
  if (failWrites) {
    return Promise.reject(Object.assign(new Error('network unavailable'), { code: 'unavailable' }));
  }
  docs.delete(ref.path);
  emitForWrite(ref.path);
  return Promise.resolve();
}

export function writeBatch() {
  const ops = [];
  return {
    set(ref, data, options = {}) {
      ops.push([ref, data, options]);
    },
    delete(ref) {
      ops.push([ref, null, { delete: true }]);
    },
    async commit() {
      for (const [ref, data, options] of ops) {
        if (options.delete) {
          docs.delete(ref.path);
          continue;
        }
        await setDoc(ref, data, options);
      }
    }
  };
}

export function onSnapshot(target, onNext, onError) {
  const entry = { kind: target.kind || 'doc', path: target.path, cb: onNext };
  listeners.push(entry);
  return () => {
    const index = listeners.indexOf(entry);
    if (index >= 0) listeners.splice(index, 1);
  };
}

let refusePathIncludes = '';
export function refuseWriteFor(substring) {
  refusePathIncludes = substring || '';
}

export const __mock = {
  docs,
  writeLog,
  setFailWrites(value) {
    failWrites = value;
  },
  setFailReads(value) {
    failReads = value;
  },
  reset() {
    docs.clear();
    writeLog.length = 0;
    listeners.length = 0;
    failWrites = false;
    failReads = false;
  },
  writesTo(path) {
    return writeLog.filter((p) => p === path).length;
  },
  dumpPaths() {
    return [...docs.keys()].sort();
  }
};
