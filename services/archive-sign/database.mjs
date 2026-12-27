export function firestore(db) {
  return {
    run: (fn) =>
      db.runTransaction((t) =>
        fn({
          get: async (path) => (await t.get(db.doc(path))).data(),
          set: (path, row) => t.set(db.doc(path), row),
          update: (path, row) => t.update(db.doc(path), row),
          create: (path, row) => t.create(db.doc(path), row),
        }),
      ),
    list: async (studio) =>
      (
        await db
          .collection("archiveSignDocs")
          .where("studio", "==", studio)
          .get()
      ).docs.map((d) => d.data()),
  };
}
export function memory(seed) {
  let data = structuredClone(seed),
    queue = Promise.resolve();
  return {
    run(fn) {
      const op = queue.then(async () => {
        const copy = structuredClone(data);
        const value = await fn({
          get: async (k) => structuredClone(copy[k]),
          set: (k, v) => (copy[k] = v),
          update: (k, v) => Object.assign(copy[k], v),
          create: (k, v) => {
            if (copy[k]) throw Error("충돌");
            copy[k] = v;
          },
        });
        data = structuredClone(copy);
        return value;
      });
      queue = op.catch(() => {});
      return op;
    },
    list: async (studio) =>
      structuredClone(
        Object.entries(data)
          .filter(
            ([k, v]) => k.startsWith("archiveSignDocs/") && v.studio === studio,
          )
          .map(([, v]) => v),
      ),
  };
}
