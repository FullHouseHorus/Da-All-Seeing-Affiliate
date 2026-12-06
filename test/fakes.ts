/**
 * In-memory fake Mongoose models for tests. The real code only needs a
 * small slice of the Mongoose API (find/findOne/findById/save/updateMany/
 * create + $inc updates), so the fakes implement exactly that against
 * plain arrays. No MongoDB required.
 */

export interface FakeDoc {
  _id: string;
  [key: string]: any;
}

let counter = 0;

function matches(doc: any, filter: any): boolean {
  for (const [key, value] of Object.entries(filter || {})) {
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      if ("$in" in (value as any)) {
        if (!(value as any).$in.map(String).includes(String(doc[key]))) return false;
      } else if (JSON.stringify(doc[key]) !== JSON.stringify(value)) {
        return false;
      }
    } else if (String(doc[key]) !== String(value)) {
      return false;
    }
  }
  return true;
}

function applyUpdate(doc: any, update: any): void {
  if (!update) return;
  if (update.$inc) {
    for (const [key, value] of Object.entries(update.$inc)) {
      doc[key] = (doc[key] || 0) + (value as number);
    }
  }
  if (update.$set) Object.assign(doc, update.$set);
  // Mongoose treats a plain-object update as $set.
  for (const [key, value] of Object.entries(update)) {
    if (key !== "$inc" && key !== "$set") doc[key] = value;
  }
}

class FakeQuery {
  constructor(private rows: any[]) {}
  sort(): this {
    return this;
  }
  limit(): this {
    return this;
  }
  skip(): this {
    return this;
  }
  then(onFulfilled: any, onRejected: any): Promise<any> {
    return Promise.resolve(this.rows).then(onFulfilled, onRejected);
  }
  catch(onRejected: any): Promise<any> {
    return Promise.resolve(this.rows).catch(onRejected);
  }
}

export function makeModel(store: FakeDoc[]): any {
  class FakeModel {
    static _store = store;
    _id: string;
    [key: string]: any;

    constructor(data: any = {}) {
      Object.assign(this, data);
      counter += 1;
      // Valid 24-hex-char ObjectId shape, so code that validates ids
      // (e.g. confirmManualPayout) behaves the same against fakes as
      // against real Mongo documents.
      this._id = data._id || counter.toString(16).padStart(24, "0");
      if (!this.createdAt) this.createdAt = new Date();
    }

    async save(): Promise<this> {
      const i = store.findIndex((d) => d._id === this._id);
      if (i >= 0) store[i] = this as any;
      else store.push(this as any);
      return this;
    }

    toObject(): any {
      return { ...this };
    }

    static find(filter: any = {}): FakeQuery {
      return new FakeQuery(store.filter((d) => matches(d, filter)));
    }

    static async findOne(filter: any = {}): Promise<any> {
      return store.find((d) => matches(d, filter)) || null;
    }

    static async findById(id: string): Promise<any> {
      return store.find((d) => String(d._id) === String(id)) || null;
    }

    static async findByIdAndUpdate(id: string, update: any, _opts: any = {}): Promise<any> {
      const doc = store.find((d) => String(d._id) === String(id));
      if (!doc) return null;
      applyUpdate(doc, update);
      return doc;
    }

    static async findOneAndUpdate(filter: any, update: any, _opts: any = {}): Promise<any> {
      const doc = store.find((d) => matches(d, filter));
      if (!doc) return null;
      applyUpdate(doc, update);
      return doc;
    }

    static async updateMany(filter: any, update: any): Promise<{ modifiedCount: number }> {
      const rows = store.filter((d) => matches(d, filter));
      for (const doc of rows) applyUpdate(doc, update);
      return { modifiedCount: rows.length };
    }

    static async create(data: any): Promise<any> {
      const doc = new FakeModel(data);
      await doc.save();
      return doc;
    }

    static async aggregate(): Promise<any[]> {
      return [];
    }
  }
  return FakeModel;
}

export const commissionStore: FakeDoc[] = [];
export const linkStore: FakeDoc[] = [];
export const userStore: FakeDoc[] = [];
export const referralStore: FakeDoc[] = [];

export function resetAll(): void {
  commissionStore.length = 0;
  linkStore.length = 0;
  userStore.length = 0;
  referralStore.length = 0;
}
