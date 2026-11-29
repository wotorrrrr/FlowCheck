// 本机存储。全部在 IndexedDB 里，不出设备，不联网。
// 三张表：
//   shots   看过的图（一条 = 一次解析记录，含缩略图和完整配方）
//   boards  图板
//   kv      主题、等宽开关这类小设置

const NAME = 'flowcheck';
const VER = 1;

let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('shots')) {
        const s = db.createObjectStore('shots', { keyPath: 'id' });
        s.createIndex('addedAt', 'addedAt');
        s.createIndex('boardId', 'boardId');
      }
      if (!db.objectStoreNames.contains('boards')) {
        db.createObjectStore('boards', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('kv')) {
        db.createObjectStore('kv', { keyPath: 'k' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    try { out = fn(s); } catch (e) { reject(e); return; }
    t.oncomplete = () => resolve(out && out.result !== undefined ? out.result : out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const db = {
  async allShots() {
    const db = await open();
    return new Promise((res, rej) => {
      const r = db.transaction('shots').objectStore('shots').getAll();
      r.onsuccess = () => res((r.result || []).sort((a, b) => b.addedAt - a.addedAt));
      r.onerror = () => rej(r.error);
    });
  },
  async putShot(s) { const d = await open(); return reqP(d.transaction('shots', 'readwrite').objectStore('shots').put(s)); },
  async delShot(id) { const d = await open(); return reqP(d.transaction('shots', 'readwrite').objectStore('shots').delete(id)); },
  async clearShots() { const d = await open(); return reqP(d.transaction('shots', 'readwrite').objectStore('shots').clear()); },

  async allBoards() {
    const d = await open();
    return reqP(d.transaction('boards').objectStore('boards').getAll()).then((l) => (l || []).sort((a, b) => a.createdAt - b.createdAt));
  },
  async putBoard(b) { const d = await open(); return reqP(d.transaction('boards', 'readwrite').objectStore('boards').put(b)); },
  async delBoard(id) {
    const d = await open();
    await reqP(d.transaction('boards', 'readwrite').objectStore('boards').delete(id));
    // 板里的图不删，只解除归属
    const shots = await this.allShots();
    for (const s of shots) if (s.boardId === id) { s.boardId = null; await this.putShot(s); }
  },

  async get(k, dflt = null) {
    const d = await open();
    const row = await reqP(d.transaction('kv').objectStore('kv').get(k));
    return row ? row.v : dflt;
  },
  async set(k, v) { const d = await open(); return reqP(d.transaction('kv', 'readwrite').objectStore('kv').put({ k, v })); },

  async usage() {
    const shots = await this.allShots();
    let bytes = 0;
    for (const s of shots) if (s.thumb && s.thumb.size) bytes += s.thumb.size;
    return { count: shots.length, bytes };
  },
  async clearThumbs() {
    const shots = await this.allShots();
    for (const s of shots) { s.thumb = null; await this.putShot(s); }
  },
};

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
